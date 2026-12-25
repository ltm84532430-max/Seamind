use super::workspace_fs::{canonical_root, resolve_existing, run_blocking};
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
pub(crate) const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitFileChange {
    pub relative_path: String,
    pub old_path: Option<String>,
    pub status: String, // "M" | "A" | "D" | "R" | "U" | "C" (conflict)
    pub staged: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitStatus {
    pub is_repo: bool,
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub detached: bool,
    pub staged: Vec<IdeGitFileChange>,
    pub unstaged: Vec<IdeGitFileChange>,
    pub conflicts: Vec<IdeGitFileChange>,
    /// Merged flat view kept for file-tree indicators and status bar counts
    pub changes: Vec<IdeGitFileChange>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitDiffLine {
    pub kind: String, // "context" | "add" | "del" | "meta"
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitDiffHunk {
    pub header: String,
    pub old_start: usize,
    pub old_lines: usize,
    pub new_start: usize,
    pub new_lines: usize,
    pub lines: Vec<IdeGitDiffLine>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitParsedDiff {
    pub relative_path: String,
    pub staged: bool,
    pub is_untracked: bool,
    pub is_binary: bool,
    pub additions: usize,
    pub deletions: usize,
    pub hunks: Vec<IdeGitDiffHunk>,
    pub raw_patch: String,
}

pub(crate) fn run_git_raw(
    root: &Path,
    args: &[&str],
    stdin_bytes: Option<&[u8]>,
) -> Result<Output, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .args(["--no-pager", "-c", "core.quotePath=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C.UTF-8")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if stdin_bytes.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法执行 git 命令（请确认 Git 已安装并在 PATH 中）：{e}"))?;

    if let Some(bytes) = stdin_bytes {
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(bytes)
                .map_err(|e| format!("向 git 写入数据失败：{e}"))?;
        }
    }

    child
        .wait_with_output()
        .map_err(|e| format!("等待 git 命令结束失败：{e}"))
}

pub(crate) fn run_git_text(root: &Path, args: &[&str]) -> Result<String, String> {
    let out = run_git_raw(root, args, None)?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "git 命令执行失败".to_string()
        } else {
            err
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn parse_branch_header(header: &str) -> (String, Option<String>, usize, usize, bool) {
    let rest = header.trim_start_matches("## ").trim();
    if let Some(branch_only) = rest.strip_prefix("No commits yet on ") {
        return (branch_only.trim().to_string(), None, 0, 0, false);
    }
    if rest.starts_with("HEAD (no branch)") || rest.starts_with("HEAD (detached") {
        return ("HEAD (detached)".to_string(), None, 0, 0, true);
    }

    let mut ahead = 0usize;
    let mut behind = 0usize;
    let (left_part, bracket_part) = if let Some(open) = rest.rfind(" [") {
        if rest.ends_with(']') {
            (&rest[..open], Some(&rest[open + 2..rest.len() - 1]))
        } else {
            (rest, None)
        }
    } else {
        (rest, None)
    };

    if let Some(meta) = bracket_part {
        for piece in meta.split(',') {
            let p = piece.trim();
            if let Some(num) = p.strip_prefix("ahead ") {
                ahead = num.trim().parse().unwrap_or(0);
            } else if let Some(num) = p.strip_prefix("behind ") {
                behind = num.trim().parse().unwrap_or(0);
            }
        }
    }

    if let Some((local, remote)) = left_part.split_once("...") {
        (
            local.trim().to_string(),
            Some(remote.trim().to_string()),
            ahead,
            behind,
            false,
        )
    } else {
        (left_part.trim().to_string(), None, ahead, behind, false)
    }
}

pub(crate) fn parse_porcelain_z(raw: &[u8]) -> IdeGitStatus {
    let mut branch = String::from("HEAD");
    let mut upstream = None;
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let mut detached = false;

    let mut staged: Vec<IdeGitFileChange> = Vec::new();
    let mut unstaged: Vec<IdeGitFileChange> = Vec::new();
    let mut conflicts: Vec<IdeGitFileChange> = Vec::new();

    let records: Vec<&[u8]> = raw.split(|&b| b == 0).collect();
    let mut i = 0usize;
    while i < records.len() {
        let rec = records[i];
        i += 1;
        if rec.is_empty() {
            continue;
        }
        let text = String::from_utf8_lossy(rec);
        if text.starts_with("## ") {
            let (b, u, a, beh, det) = parse_branch_header(&text);
            branch = b;
            upstream = u;
            ahead = a;
            behind = beh;
            detached = det;
            continue;
        }
        if rec.len() < 4 {
            continue;
        }
        let x = rec[0] as char;
        let y = rec[1] as char;
        let path = String::from_utf8_lossy(&rec[3..]).replace('\\', "/");

        // In porcelain v1 -z, renames/copies put the original path in the next NUL record.
        let old_path = if matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C') {
            let prev = records
                .get(i)
                .map(|b| String::from_utf8_lossy(b).replace('\\', "/"));
            if i < records.len() {
                i += 1;
            }
            prev
        } else {
            None
        };

        let is_conflict = matches!(
            (x, y),
            ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')
        );
        if is_conflict {
            conflicts.push(IdeGitFileChange {
                relative_path: path,
                old_path,
                status: "C".to_string(),
                staged: false,
            });
            continue;
        }

        if x == '?' && y == '?' {
            unstaged.push(IdeGitFileChange {
                relative_path: path,
                old_path: None,
                status: "U".to_string(),
                staged: false,
            });
            continue;
        }

        if x != ' ' && x != '?' && x != '!' {
            staged.push(IdeGitFileChange {
                relative_path: path.clone(),
                old_path: old_path.clone(),
                status: x.to_string(),
                staged: true,
            });
        }

        if y != ' ' && y != '?' && y != '!' {
            unstaged.push(IdeGitFileChange {
                relative_path: path,
                old_path,
                status: y.to_string(),
                staged: false,
            });
        }
    }

    // Build merged unique summary list (conflicts -> unstaged -> staged)
    let mut seen = std::collections::HashSet::new();
    let mut changes = Vec::new();
    for item in conflicts.iter().chain(unstaged.iter()).chain(staged.iter()) {
        if seen.insert(item.relative_path.clone()) {
            changes.push(item.clone());
        }
    }

    IdeGitStatus {
        is_repo: true,
        branch,
        upstream,
        ahead,
        behind,
        detached,
        staged,
        unstaged,
        conflicts,
        changes,
    }
}

fn parse_hunk_range(part: &str) -> (usize, usize) {
    let trimmed = part.trim_start_matches(['-', '+']);
    if let Some((start, count)) = trimmed.split_once(',') {
        (
            start.parse().unwrap_or(1),
            count.parse().unwrap_or(1),
        )
    } else {
        (trimmed.parse().unwrap_or(1), 1)
    }
}

pub(crate) fn parse_unified_diff(
    relative_path: &str,
    staged: bool,
    is_untracked: bool,
    raw_patch: &str,
) -> IdeGitParsedDiff {
    let is_binary = raw_patch.contains("Binary files ") || raw_patch.contains("GIT binary patch");
    let mut hunks: Vec<IdeGitDiffHunk> = Vec::new();
    let mut additions = 0usize;
    let mut deletions = 0usize;
    let mut current: Option<IdeGitDiffHunk> = None;
    let mut old_cursor = 0usize;
    let mut new_cursor = 0usize;

    for raw_line in raw_patch.lines() {
        if raw_line.starts_with("@@ ") {
            if let Some(h) = current.take() {
                hunks.push(h);
            }
            let parts: Vec<&str> = raw_line.split_whitespace().collect();
            let (old_start, old_lines) = parts
                .get(1)
                .map(|s| parse_hunk_range(s))
                .unwrap_or((1, 0));
            let (new_start, new_lines) = parts
                .get(2)
                .map(|s| parse_hunk_range(s))
                .unwrap_or((1, 0));
            old_cursor = old_start;
            new_cursor = new_start;
            current = Some(IdeGitDiffHunk {
                header: raw_line.to_string(),
                old_start,
                old_lines,
                new_start,
                new_lines,
                lines: Vec::new(),
            });
            continue;
        }

        let Some(hunk) = current.as_mut() else {
            continue;
        };

        if let Some(rest) = raw_line.strip_prefix('+') {
            additions += 1;
            hunk.lines.push(IdeGitDiffLine {
                kind: "add".to_string(),
                old_line: None,
                new_line: Some(new_cursor),
                text: rest.to_string(),
            });
            new_cursor += 1;
        } else if let Some(rest) = raw_line.strip_prefix('-') {
            deletions += 1;
            hunk.lines.push(IdeGitDiffLine {
                kind: "del".to_string(),
                old_line: Some(old_cursor),
                new_line: None,
                text: rest.to_string(),
            });
            old_cursor += 1;
        } else if let Some(rest) = raw_line.strip_prefix(' ') {
            hunk.lines.push(IdeGitDiffLine {
                kind: "context".to_string(),
                old_line: Some(old_cursor),
                new_line: Some(new_cursor),
                text: rest.to_string(),
            });
            old_cursor += 1;
            new_cursor += 1;
        } else if raw_line.starts_with('\\') {
            hunk.lines.push(IdeGitDiffLine {
                kind: "meta".to_string(),
                old_line: None,
                new_line: None,
                text: raw_line.to_string(),
            });
        }
    }

    if let Some(h) = current.take() {
        hunks.push(h);
    }

    IdeGitParsedDiff {
        relative_path: relative_path.to_string(),
        staged,
        is_untracked,
        is_binary,
        additions,
        deletions,
        hunks,
        raw_patch: raw_patch.to_string(),
    }
}

fn compute_git_diff_parsed(
    root: &str,
    relative_path: &str,
    staged: Option<bool>,
) -> Result<IdeGitParsedDiff, String> {
    let root_path = canonical_root(root)?;
    let clean = relative_path.replace('\\', "/");
    let want_staged = staged.unwrap_or(false);

    if want_staged {
        let patch = run_git_text(&root_path, &["diff", "--cached", "-U3", "--", &clean])
            .unwrap_or_default();
        return Ok(parse_unified_diff(&clean, true, false, &patch));
    }

    let unstaged_patch =
        run_git_text(&root_path, &["diff", "-U3", "--", &clean]).unwrap_or_default();
    if !unstaged_patch.trim().is_empty() {
        return Ok(parse_unified_diff(&clean, false, false, &unstaged_patch));
    }

    let ls = run_git_text(
        &root_path,
        &["ls-files", "--others", "--exclude-standard", "--", &clean],
    )
    .unwrap_or_default();
    if !ls.trim().is_empty() {
        if let Ok(full) = resolve_existing(&root_path, &clean) {
            if let Ok(bytes) = fs::read(&full) {
                let is_bin = bytes[..bytes.len().min(4096)].contains(&0u8);
                if is_bin {
                    return Ok(IdeGitParsedDiff {
                        relative_path: clean,
                        staged: false,
                        is_untracked: true,
                        is_binary: true,
                        additions: 0,
                        deletions: 0,
                        hunks: Vec::new(),
                        raw_patch: "Binary files /dev/null and new file differ".to_string(),
                    });
                }
                let text = String::from_utf8_lossy(&bytes);
                let all_lines: Vec<&str> = text.lines().take(2000).collect();
                let count = all_lines.len();
                let mut synth = format!(
                    "diff --git a/{clean} b/{clean}\nnew file mode 100644\n--- /dev/null\n+++ b/{clean}\n@@ -0,0 +1,{count} @@\n"
                );
                for ln in &all_lines {
                    synth.push('+');
                    synth.push_str(ln);
                    synth.push('\n');
                }
                return Ok(parse_unified_diff(&clean, false, true, &synth));
            }
        }
    }

    let head_patch =
        run_git_text(&root_path, &["diff", "HEAD", "-U3", "--", &clean]).unwrap_or_default();
    Ok(parse_unified_diff(&clean, false, false, &head_patch))
}

#[tauri::command]
pub async fn ide_git_status(root: String) -> Result<IdeGitStatus, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let out = match run_git_raw(&root_path, &["status", "--porcelain=v1", "-b", "-z"], None) {
            Ok(o) => o,
            Err(_) => {
                return Ok(IdeGitStatus {
                    is_repo: false,
                    branch: String::new(),
                    upstream: None,
                    ahead: 0,
                    behind: 0,
                    detached: false,
                    staged: Vec::new(),
                    unstaged: Vec::new(),
                    conflicts: Vec::new(),
                    changes: Vec::new(),
                });
            }
        };
        if !out.status.success() {
            return Ok(IdeGitStatus {
                is_repo: false,
                branch: String::new(),
                upstream: None,
                ahead: 0,
                behind: 0,
                detached: false,
                staged: Vec::new(),
                unstaged: Vec::new(),
                conflicts: Vec::new(),
                changes: Vec::new(),
            });
        }
        Ok(parse_porcelain_z(&out.stdout))
    })
    .await
}

#[tauri::command]
pub async fn ide_git_diff(root: String, relative_path: String) -> Result<String, String> {
    run_blocking(move || {
        let parsed = compute_git_diff_parsed(&root, &relative_path, Some(false))?;
        Ok(parsed.raw_patch)
    })
    .await
}

#[tauri::command]
pub async fn ide_git_diff_parsed(
    root: String,
    relative_path: String,
    staged: Option<bool>,
) -> Result<IdeGitParsedDiff, String> {
    run_blocking(move || compute_git_diff_parsed(&root, &relative_path, staged)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_utf8_cjk_paths_staged_unstaged_and_conflicts_from_porcelain_z() {
        let mut raw = Vec::new();
        raw.extend_from_slice(b"## feature/onchain-trace...origin/feature/onchain-trace [ahead 2, behind 1]\0");
        raw.extend_from_slice("MM src/模型/attention.py\0".as_bytes());
        raw.extend_from_slice("D  中文目录/websocket.py\0".as_bytes());
        raw.extend_from_slice("?? backend/新文件.py\0".as_bytes());
        raw.extend_from_slice("UU conflict/file.ts\0".as_bytes());
        raw.extend_from_slice("R  new_name.py\0old_name.py\0".as_bytes());

        let parsed = parse_porcelain_z(&raw);
        assert_eq!(parsed.branch, "feature/onchain-trace");
        assert_eq!(
            parsed.upstream.as_deref(),
            Some("origin/feature/onchain-trace")
        );
        assert_eq!(parsed.ahead, 2);
        assert_eq!(parsed.behind, 1);
        assert_eq!(parsed.staged.len(), 3);
        assert_eq!(parsed.staged[0].relative_path, "src/模型/attention.py");
        assert_eq!(parsed.staged[1].relative_path, "中文目录/websocket.py");
        assert_eq!(parsed.staged[2].relative_path, "new_name.py");
        assert_eq!(parsed.staged[2].old_path.as_deref(), Some("old_name.py"));
        assert_eq!(parsed.unstaged.len(), 2);
        assert_eq!(parsed.unstaged[1].relative_path, "backend/新文件.py");
        assert_eq!(parsed.conflicts.len(), 1);
        assert_eq!(parsed.conflicts[0].relative_path, "conflict/file.ts");
    }

    #[test]
    fn parses_unified_diff_hunks_and_line_numbers() {
        let patch = "\
diff --git a/a.py b/a.py
--- a/a.py
+++ b/a.py
@@ -10,4 +10,5 @@ def forward():
 x = 1
-y = 2
+y = 3
+z = 4
 return x
";
        let diff = parse_unified_diff("a.py", false, false, patch);
        assert_eq!(diff.additions, 2);
        assert_eq!(diff.deletions, 1);
        assert_eq!(diff.hunks.len(), 1);
        assert_eq!(diff.hunks[0].lines.len(), 5);
        assert_eq!(diff.hunks[0].lines[1].kind, "del");
        assert_eq!(diff.hunks[0].lines[1].old_line, Some(11));
        assert_eq!(diff.hunks[0].lines[2].kind, "add");
        assert_eq!(diff.hunks[0].lines[2].new_line, Some(11));
    }
}
