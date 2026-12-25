use super::git_actions::{push_undo_snapshot_arc, IdeGitUndoState};
use super::git_status::{parse_unified_diff, run_git_text, IdeGitParsedDiff};
use super::workspace_fs::{canonical_root, run_blocking};
use serde::Serialize;
use std::sync::Arc;
use tauri::State;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitRefBadge {
    pub name: String,
    pub kind: String, // "head" | "branch" | "remote" | "tag"
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitCommitItem {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub date: String,
    pub relative_date: String,
    pub subject: String,
    pub refs: Vec<IdeGitRefBadge>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitGraphPage {
    pub commits: Vec<IdeGitCommitItem>,
    pub has_more: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitCommitFile {
    pub status: String,
    pub relative_path: String,
    pub old_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitCommitDetail {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub email: String,
    pub date: String,
    pub message: String,
    pub parents: Vec<String>,
    pub files: Vec<IdeGitCommitFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitBranchItem {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub upstream: Option<String>,
    pub short_hash: String,
    pub subject: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitStashItem {
    pub index: usize,
    pub ref_name: String,
    pub message: String,
    pub relative_date: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitBlameLine {
    pub line: usize,
    pub short_hash: String,
    pub author: String,
    pub date: String,
    pub summary: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitWorktreeItem {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub is_main: bool,
}

fn parse_decorate_refs(raw: &str) -> Vec<IdeGitRefBadge> {
    let mut out = Vec::new();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return out;
    }
    for part in trimmed.split(',') {
        let p = part.trim();
        if p.is_empty() {
            continue;
        }
        if let Some(target) = p.strip_prefix("HEAD -> ") {
            out.push(IdeGitRefBadge {
                name: target.trim().to_string(),
                kind: "head".to_string(),
            });
        } else if p == "HEAD" {
            out.push(IdeGitRefBadge {
                name: "HEAD".to_string(),
                kind: "head".to_string(),
            });
        } else if let Some(tag) = p.strip_prefix("tag: ") {
            out.push(IdeGitRefBadge {
                name: tag.trim().to_string(),
                kind: "tag".to_string(),
            });
        } else if p.starts_with("origin/") || p.contains("remotes/") {
            let clean = p.trim_start_matches("remotes/");
            if clean.ends_with("/HEAD") {
                continue;
            }
            out.push(IdeGitRefBadge {
                name: clean.to_string(),
                kind: "remote".to_string(),
            });
        } else {
            out.push(IdeGitRefBadge {
                name: p.to_string(),
                kind: "branch".to_string(),
            });
        }
    }
    out
}

#[tauri::command]
pub async fn ide_git_graph(
    root: String,
    limit: Option<usize>,
    skip: Option<usize>,
    branch_filter: Option<String>,
    search_query: Option<String>,
) -> Result<IdeGitGraphPage, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let cap = limit.unwrap_or(100).clamp(20, 400);
        let offset = skip.unwrap_or(0);
        let fetch_n = cap + 1;

        let max_arg = format!("--max-count={fetch_n}");
        let skip_arg = format!("--skip={offset}");
        let format_arg = "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ai%x1f%ar%x1f%D%x1f%s%x1e";
        let grep_arg = search_query
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|q| format!("--grep={q}"));

        let mut args: Vec<&str> = vec!["log", "--topo-order", &max_arg, &skip_arg, format_arg];
        if let Some(ref g) = grep_arg {
            args.push("--regexp-ignore-case");
            args.push(g.as_str());
        }
        if let Some(ref b) = branch_filter {
            let bt = b.trim();
            if !bt.is_empty() && bt != "__ALL__" {
                args.push(bt);
            } else {
                args.push("--all");
            }
        } else {
            args.push("--all");
        }

        let raw = match run_git_text(&root_path, &args) {
            Ok(text) => text,
            Err(err) => {
                if err.contains("does not have any commits yet") {
                    return Ok(IdeGitGraphPage {
                        commits: Vec::new(),
                        has_more: false,
                    });
                }
                return Err(err);
            }
        };

        let mut commits = Vec::new();
        for rec in raw.split('\x1e') {
            let clean = rec.trim();
            if clean.is_empty() {
                continue;
            }
            let cols: Vec<&str> = clean.split('\x1f').collect();
            if cols.len() < 8 {
                continue;
            }
            let parents: Vec<String> = cols[2]
                .split_whitespace()
                .map(|s| s.to_string())
                .collect();
            commits.push(IdeGitCommitItem {
                hash: cols[0].to_string(),
                short_hash: cols[1].to_string(),
                parents,
                author: cols[3].to_string(),
                date: cols[4].to_string(),
                relative_date: cols[5].to_string(),
                refs: parse_decorate_refs(cols[6]),
                subject: cols[7].to_string(),
            });
        }

        let has_more = commits.len() > cap;
        if has_more {
            commits.truncate(cap);
        }

        Ok(IdeGitGraphPage { commits, has_more })
    })
    .await
}

#[tauri::command]
pub async fn ide_git_commit_detail(
    root: String,
    hash: String,
) -> Result<IdeGitCommitDetail, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let meta_raw = run_git_text(
            &root_path,
            &[
                "show",
                "-s",
                "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ai%x1f%P%x1f%B",
                &hash,
            ],
        )?;
        let cols: Vec<&str> = meta_raw.splitn(7, '\x1f').collect();
        if cols.len() < 7 {
            return Err("解析提交详情失败。".into());
        }

        let files_raw = run_git_text(
            &root_path,
            &[
                "diff-tree",
                "--no-commit-id",
                "--name-status",
                "-r",
                "--root",
                "-M",
                &hash,
            ],
        )
        .unwrap_or_default();

        let mut files = Vec::new();
        for line in files_raw.lines() {
            if line.trim().is_empty() {
                continue;
            }
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 3 && (parts[0].starts_with('R') || parts[0].starts_with('C')) {
                files.push(IdeGitCommitFile {
                    status: parts[0].chars().next().unwrap_or('R').to_string(),
                    old_path: Some(parts[1].replace('\\', "/")),
                    relative_path: parts[2].replace('\\', "/"),
                });
            } else if parts.len() >= 2 {
                files.push(IdeGitCommitFile {
                    status: parts[0].chars().next().unwrap_or('M').to_string(),
                    old_path: None,
                    relative_path: parts[1].replace('\\', "/"),
                });
            }
        }

        Ok(IdeGitCommitDetail {
            hash: cols[0].to_string(),
            short_hash: cols[1].to_string(),
            author: cols[2].to_string(),
            email: cols[3].to_string(),
            date: cols[4].to_string(),
            parents: cols[5].split_whitespace().map(|s| s.to_string()).collect(),
            message: cols[6].trim().to_string(),
            files,
        })
    })
    .await
}

#[tauri::command]
pub async fn ide_git_commit_file_diff(
    root: String,
    hash: String,
    relative_path: String,
) -> Result<IdeGitParsedDiff, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let clean = relative_path.replace('\\', "/");
        let patch = run_git_text(
            &root_path,
            &["show", "--format=", "-U3", &hash, "--", &clean],
        )
        .unwrap_or_default();
        Ok(parse_unified_diff(&clean, false, false, &patch))
    })
    .await
}

#[tauri::command]
pub async fn ide_git_branches(root: String) -> Result<Vec<IdeGitBranchItem>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let raw = run_git_text(
            &root_path,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(HEAD)%x1f%(refname:short)%x1f%(refname)%x1f%(upstream:short)%x1f%(objectname:short)%x1f%(contents:subject)",
                "refs/heads",
                "refs/remotes",
            ],
        )
        .unwrap_or_default();

        let mut out = Vec::new();
        for line in raw.lines() {
            let cols: Vec<&str> = line.split('\x1f').collect();
            if cols.len() < 6 {
                continue;
            }
            let name = cols[1].to_string();
            if name.ends_with("/HEAD") {
                continue;
            }
            let is_remote = cols[2].starts_with("refs/remotes/");
            out.push(IdeGitBranchItem {
                name,
                is_current: cols[0].trim() == "*",
                is_remote,
                upstream: if cols[3].trim().is_empty() {
                    None
                } else {
                    Some(cols[3].trim().to_string())
                },
                short_hash: cols[4].to_string(),
                subject: cols[5].to_string(),
            });
        }
        Ok(out)
    })
    .await
}

#[tauri::command]
pub async fn ide_git_checkout(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    target: String,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        push_undo_snapshot_arc(&stacks, &root_path, format!("切换至 {target}"));
        run_git_text(&root_path, &["checkout", target.trim()])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_create_branch(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    name: String,
    from_ref: Option<String>,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let clean = name.trim();
        if clean.is_empty() {
            return Err("分支名不能为空。".into());
        }
        push_undo_snapshot_arc(&stacks, &root_path, format!("创建分支 {clean}"));
        if let Some(ref base) = from_ref {
            if !base.trim().is_empty() {
                return run_git_text(&root_path, &["checkout", "-b", clean, base.trim()]);
            }
        }
        run_git_text(&root_path, &["checkout", "-b", clean])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_delete_branch(
    root: String,
    name: String,
    force: bool,
) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let flag = if force { "-D" } else { "-d" };
        run_git_text(&root_path, &["branch", flag, name.trim()])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_merge(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    source: String,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        push_undo_snapshot_arc(&stacks, &root_path, format!("合并分支 {source}"));
        run_git_text(&root_path, &["merge", source.trim()])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_cherry_pick(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    hash: String,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        push_undo_snapshot_arc(
            &stacks,
            &root_path,
            format!("Cherry-pick {}", &hash[..hash.len().min(7)]),
        );
        run_git_text(&root_path, &["cherry-pick", hash.trim()])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_revert(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    hash: String,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        push_undo_snapshot_arc(
            &stacks,
            &root_path,
            format!("Revert {}", &hash[..hash.len().min(7)]),
        );
        run_git_text(&root_path, &["revert", "--no-edit", hash.trim()])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_reset(
    undo_state: State<'_, IdeGitUndoState>,
    root: String,
    hash: String,
    mode: String,
) -> Result<String, String> {
    let stacks = Arc::clone(&undo_state.stacks);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let mode_flag = match mode.as_str() {
            "soft" => "--soft",
            "hard" => "--hard",
            _ => "--mixed",
        };
        push_undo_snapshot_arc(
            &stacks,
            &root_path,
            format!("Reset ({mode}) {}", &hash[..hash.len().min(7)]),
        );
        run_git_text(&root_path, &["reset", mode_flag, hash.trim()])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_stashes(root: String) -> Result<Vec<IdeGitStashItem>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let raw = run_git_text(
            &root_path,
            &["stash", "list", "--format=%gd%x1f%ar%x1f%gs"],
        )
        .unwrap_or_default();
        let mut out = Vec::new();
        for (idx, line) in raw.lines().enumerate() {
            let cols: Vec<&str> = line.split('\x1f').collect();
            if cols.len() < 3 {
                continue;
            }
            out.push(IdeGitStashItem {
                index: idx,
                ref_name: cols[0].to_string(),
                relative_date: cols[1].to_string(),
                message: cols[2].to_string(),
            });
        }
        Ok(out)
    })
    .await
}

#[tauri::command]
pub async fn ide_git_stash_push(
    root: String,
    message: Option<String>,
    include_untracked: Option<bool>,
) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let mut args = vec!["stash", "push"];
        if include_untracked.unwrap_or(true) {
            args.push("-u");
        }
        let msg_owned = message.unwrap_or_default().trim().to_string();
        if !msg_owned.is_empty() {
            args.push("-m");
            args.push(msg_owned.as_str());
        }
        run_git_text(&root_path, &args)
    })
    .await
}

#[tauri::command]
pub async fn ide_git_stash_apply(root: String, index: usize, pop: bool) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let stash_ref = format!("stash@{{{index}}}");
        run_git_text(
            &root_path,
            &["stash", if pop { "pop" } else { "apply" }, &stash_ref],
        )
    })
    .await
}

#[tauri::command]
pub async fn ide_git_stash_drop(root: String, index: usize) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let stash_ref = format!("stash@{{{index}}}");
        run_git_text(&root_path, &["stash", "drop", &stash_ref])
    })
    .await
}

#[tauri::command]
pub async fn ide_git_blame(
    root: String,
    relative_path: String,
) -> Result<Vec<IdeGitBlameLine>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let clean = relative_path.replace('\\', "/");
        let raw = run_git_text(&root_path, &["blame", "--line-porcelain", "--", &clean])
            .unwrap_or_default();

        let mut out = Vec::new();
        let mut cur_hash = String::new();
        let mut cur_author = String::new();
        let mut cur_summary = String::new();
        let mut cur_line = 0usize;
        let mut cur_date = String::new();

        for line in raw.lines() {
            if line.starts_with('\t') {
                if cur_line > 0 {
                    out.push(IdeGitBlameLine {
                        line: cur_line,
                        short_hash: cur_hash[..cur_hash.len().min(7)].to_string(),
                        author: cur_author.clone(),
                        date: cur_date.clone(),
                        summary: cur_summary.clone(),
                    });
                }
                continue;
            }
            if let Some(a) = line.strip_prefix("author ") {
                cur_author = a.to_string();
            } else if let Some(s) = line.strip_prefix("summary ") {
                cur_summary = s.to_string();
            } else if let Some(ts) = line.strip_prefix("author-time ") {
                if let Ok(secs) = ts.trim().parse::<i64>() {
                    if let Some(dt) = chrono::DateTime::from_timestamp(secs, 0) {
                        cur_date = dt.format("%Y-%m-%d").to_string();
                    }
                }
            } else {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 3
                    && parts[0].len() == 40
                    && parts[0].bytes().all(|b| b.is_ascii_hexdigit())
                {
                    cur_hash = parts[0].to_string();
                    cur_line = parts[2].parse().unwrap_or(0);
                }
            }
        }

        Ok(out)
    })
    .await
}

#[tauri::command]
pub async fn ide_git_worktrees(root: String) -> Result<Vec<IdeGitWorktreeItem>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let raw = run_git_text(&root_path, &["worktree", "list", "--porcelain"]).unwrap_or_default();
        let mut out = Vec::new();
        let mut cur_path = String::new();
        let mut cur_head = String::new();
        let mut cur_branch = String::new();

        for line in raw.lines().chain(std::iter::once("")) {
            if line.trim().is_empty() {
                if !cur_path.is_empty() {
                    let is_main = out.is_empty();
                    out.push(IdeGitWorktreeItem {
                        path: cur_path.clone(),
                        branch: if cur_branch.is_empty() {
                            "HEAD".to_string()
                        } else {
                            cur_branch.clone()
                        },
                        head: cur_head[..cur_head.len().min(7)].to_string(),
                        is_main,
                    });
                    cur_path.clear();
                    cur_head.clear();
                    cur_branch.clear();
                }
                continue;
            }
            if let Some(p) = line.strip_prefix("worktree ") {
                cur_path = p.trim().to_string();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                cur_head = h.trim().to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                cur_branch = b.trim().trim_start_matches("refs/heads/").to_string();
            }
        }
        Ok(out)
    })
    .await
}
