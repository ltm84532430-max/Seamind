use super::git_status::{run_git_raw, run_git_text};
use super::workspace_fs::{canonical_root, resolve_existing, run_blocking, safe_relative_join};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::State;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitUndoEntry {
    pub label: String,
    pub prev_head: Option<String>,
    pub prev_branch: Option<String>,
    pub timestamp: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitUndoInfo {
    pub can_undo: bool,
    pub label: Option<String>,
    pub is_pushed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitActionResult {
    pub ok: bool,
    pub message: String,
    pub requires_confirmation: bool,
}

pub(crate) type UndoStackMap = Arc<Mutex<HashMap<String, Vec<IdeGitUndoEntry>>>>;

#[derive(Default)]
pub struct IdeGitUndoState {
    pub(crate) stacks: UndoStackMap,
}

fn repo_key(root: &Path) -> String {
    root.to_string_lossy().to_lowercase()
}

pub(crate) fn current_head_and_branch(root: &Path) -> (Option<String>, Option<String>) {
    let head = run_git_text(root, &["rev-parse", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let branch = run_git_text(root, &["symbolic-ref", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    (head, branch)
}

pub(crate) fn is_head_pushed(root: &Path) -> bool {
    let Some(head) = run_git_text(root, &["rev-parse", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
    else {
        return false;
    };
    let out = run_git_raw(root, &["branch", "-r", "--contains", &head], None);
    match out {
        Ok(o) if o.status.success() => !String::from_utf8_lossy(&o.stdout).trim().is_empty(),
        _ => false,
    }
}

pub(crate) fn push_undo_snapshot_arc(
    stacks: &UndoStackMap,
    root: &Path,
    label: impl Into<String>,
) {
    let (prev_head, prev_branch) = current_head_and_branch(root);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut map) = stacks.lock() {
        let stack = map.entry(repo_key(root)).or_default();
        stack.push(IdeGitUndoEntry {
            label: label.into(),
            prev_head,
            prev_branch,
            timestamp: ts,
        });
        if stack.len() > 25 {
            stack.remove(0);
        }
    }
}

#[tauri::command]
pub async fn ide_git_stage_paths(root: String, paths: Vec<String>) -> Result<(), String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        if paths.is_empty() {
            run_git_text(&root_path, &["add", "-A"])?;
            return Ok(());
        }
        let clean: Vec<String> = paths.into_iter().map(|p| p.replace('\\', "/")).collect();
        let mut args: Vec<&str> = vec!["add", "--"];
        for p in &clean {
            args.push(p.as_str());
        }
        run_git_text(&root_path, &args)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn ide_git_unstage_paths(root: String, paths: Vec<String>) -> Result<(), String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let has_head = run_git_text(&root_path, &["rev-parse", "--verify", "HEAD"]).is_ok();
        if paths.is_empty() {
            if has_head {
                run_git_text(&root_path, &["reset", "HEAD", "--"])?;
            } else {
                run_git_text(&root_path, &["rm", "-r", "--cached", "."])?;
            }
            return Ok(());
        }
        let clean: Vec<String> = paths.into_iter().map(|p| p.replace('\\', "/")).collect();
        let mut args: Vec<&str> = if has_head {
            vec!["restore", "--staged", "--"]
        } else {
            vec!["rm", "--cached", "--"]
        };
        for p in &clean {
            args.push(p.as_str());
        }
        run_git_text(&root_path, &args)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn ide_git_discard_paths(
    root: String,
    paths: Vec<String>,
    untracked: Option<bool>,
) -> Result<(), String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        if paths.is_empty() {
            return Err("未指定需要丢弃的文件路径。".into());
        }
        let remove_untracked = untracked.unwrap_or(false);
        let mut tracked_paths: Vec<String> = Vec::new();

        for raw in paths {
            let clean = raw.replace('\\', "/");
            if remove_untracked {
                let ls = run_git_text(
                    &root_path,
                    &["ls-files", "--others", "--exclude-standard", "--", &clean],
                )
                .unwrap_or_default();
                if !ls.trim().is_empty() {
                    let target = resolve_existing(&root_path, &clean)?;
                    if target.is_dir() {
                        fs::remove_dir_all(&target)
                            .map_err(|e| format!("删除未跟踪目录失败：{e}"))?;
                    } else {
                        fs::remove_file(&target)
                            .map_err(|e| format!("删除未跟踪文件失败：{e}"))?;
                    }
                    continue;
                }
            }
            tracked_paths.push(clean);
        }

        if !tracked_paths.is_empty() {
            let mut args: Vec<&str> = vec!["checkout", "--"];
            for p in &tracked_paths {
                args.push(p.as_str());
            }
            run_git_text(&root_path, &args)?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn ide_git_apply_patch(
    root: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let mut args = vec!["apply", "--unidiff-zero", "--whitespace=nowarn"];
        if cached {
            args.push("--cached");
        }
        if reverse {
            args.push("-R");
        }
        args.push("-");
        let out = run_git_raw(&root_path, &args, Some(patch.as_bytes()))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "应用局部补丁失败，请刷新差异后重试。".into()
            } else {
                format!("应用局部补丁失败：{err}")
            });
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn ide_git_commit(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    message: String,
    amend: bool,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let trimmed = message.trim();
        if trimmed.is_empty() && !amend {
            return Err("提交说明不能为空。".into());
        }
        push_undo_snapshot_arc(
            &stacks,
            &root_path,
            if amend { "Amend 提交" } else { "提交更改" },
        );
        let mut args = vec!["commit"];
        if amend {
            args.push("--amend");
            if trimmed.is_empty() {
                args.push("--no-edit");
            }
        }
        if !trimmed.is_empty() {
            args.push("-m");
            args.push(trimmed);
        }
        run_git_text(&root_path, &args)
    })
    .await
}

#[tauri::command]
pub async fn ide_git_sync(root: String, action: String) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        match action.as_str() {
            "fetch" => run_git_text(&root_path, &["fetch", "--all", "--prune"]),
            "pull" => run_git_text(&root_path, &["pull", "--ff-only"])
                .or_else(|_| run_git_text(&root_path, &["pull"])),
            "push" => run_git_text(&root_path, &["push"]).or_else(|err| {
                if err.contains("has no upstream branch") {
                    let branch = run_git_text(&root_path, &["symbolic-ref", "--short", "HEAD"])?;
                    let b = branch.trim();
                    run_git_text(&root_path, &["push", "-u", "origin", b])
                } else {
                    Err(err)
                }
            }),
            _ => Err(format!("不支持的同步操作：{action}")),
        }
    })
    .await
}

#[tauri::command]
pub async fn ide_git_session_undo_info(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
) -> Result<IdeGitUndoInfo, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let key = repo_key(&root_path);
        let top = stacks
            .lock()
            .ok()
            .and_then(|map| map.get(&key).and_then(|s| s.last().cloned()));
        match top {
            Some(entry) => Ok(IdeGitUndoInfo {
                can_undo: true,
                label: Some(entry.label),
                is_pushed: is_head_pushed(&root_path),
            }),
            None => Ok(IdeGitUndoInfo {
                can_undo: false,
                label: None,
                is_pushed: false,
            }),
        }
    })
    .await
}

#[tauri::command]
pub async fn ide_git_session_undo(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    force_pushed: Option<bool>,
) -> Result<IdeGitActionResult, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let key = repo_key(&root_path);
        let entry = {
            let map = stacks
                .lock()
                .map_err(|_| "Undo 状态锁异常".to_string())?;
            map.get(&key).and_then(|s| s.last().cloned())
        };
        let Some(entry) = entry else {
            return Ok(IdeGitActionResult {
                ok: false,
                message: "当前会话暂无可撤销的本地 Git 操作。".into(),
                requires_confirmation: false,
            });
        };

        if is_head_pushed(&root_path) && !force_pushed.unwrap_or(false) {
            return Ok(IdeGitActionResult {
                ok: false,
                message: "当前 HEAD 提交已推送至远端，撤销会改写历史，请确认是否继续。".into(),
                requires_confirmation: true,
            });
        }

        if let Some(prev_branch) = &entry.prev_branch {
            let (_, cur_branch) = current_head_and_branch(&root_path);
            if cur_branch.as_deref() != Some(prev_branch.as_str()) {
                let _ = run_git_text(&root_path, &["checkout", prev_branch]);
            }
        }
        if let Some(prev_head) = &entry.prev_head {
            run_git_text(&root_path, &["reset", "--soft", prev_head])?;
        }

        if let Ok(mut map) = stacks.lock() {
            if let Some(stack) = map.get_mut(&key) {
                stack.pop();
            }
        }

        Ok(IdeGitActionResult {
            ok: true,
            message: format!("已撤销「{}」，改动已保留在暂存区。", entry.label),
            requires_confirmation: false,
        })
    })
    .await
}

#[tauri::command]
pub async fn ide_git_resolve_conflict(
    root: String,
    relative_path: String,
    resolved_content: String,
    stage_after: bool,
) -> Result<(), String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let clean = relative_path.replace('\\', "/");
        let target = safe_relative_join(&root_path, &clean)?;
        fs::write(&target, resolved_content.as_bytes())
            .map_err(|e| format!("写入冲突解决结果失败：{e}"))?;
        if stage_after {
            run_git_text(&root_path, &["add", "--", &clean])?;
        }
        Ok(())
    })
    .await
}
