use super::workspace_fs::{canonical_root, run_blocking, to_unix_relative};
use ignore::WalkBuilder;
use regex::RegexBuilder;
use serde::Serialize;
use std::fs;
use std::time::Instant;

const MAX_SEARCH_FILE_BYTES: u64 = 1024 * 1024;
const DEFAULT_MAX_MATCHES: usize = 400;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeSearchMatch {
    pub line: usize,
    pub column: usize,
    pub match_end: usize,
    pub line_text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeSearchFileGroup {
    pub relative_path: String,
    pub matches: Vec<IdeSearchMatch>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeSearchResponse {
    pub groups: Vec<IdeSearchFileGroup>,
    pub total_matches: usize,
    pub files_scanned: usize,
    pub duration_ms: u64,
    pub truncated: bool,
}

#[tauri::command]
pub async fn ide_search_workspace(
    root: String,
    query: String,
    case_sensitive: Option<bool>,
    use_regex: Option<bool>,
    include_filter: Option<String>,
    max_matches: Option<usize>,
) -> Result<IdeSearchResponse, String> {
    run_blocking(move || {
        let started = Instant::now();
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(IdeSearchResponse {
                groups: Vec::new(),
                total_matches: 0,
                files_scanned: 0,
                duration_ms: 0,
                truncated: false,
            });
        }

        let root_path = canonical_root(&root)?;
        let pattern = if use_regex.unwrap_or(false) {
            trimmed.to_string()
        } else {
            regex::escape(trimmed)
        };
        let re = RegexBuilder::new(&pattern)
            .case_insensitive(!case_sensitive.unwrap_or(false))
            .build()
            .map_err(|e| format!("正则表达式无效：{e}"))?;

        let filter_tokens: Vec<String> = include_filter
            .unwrap_or_default()
            .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
            .map(|s| s.trim().trim_start_matches('*').to_lowercase())
            .filter(|s| !s.is_empty())
            .collect();

        let cap = max_matches.unwrap_or(DEFAULT_MAX_MATCHES).clamp(20, 2000);
        let mut groups: Vec<IdeSearchFileGroup> = Vec::new();
        let mut total_matches = 0usize;
        let mut files_scanned = 0usize;
        let mut truncated = false;

        let walker = WalkBuilder::new(&root_path)
            .hidden(false)
            .git_ignore(true)
            .git_global(true)
            .git_exclude(true)
            .filter_entry(|entry| {
                let name = entry.file_name().to_string_lossy();
                if entry.depth() > 0 && name == ".git" {
                    return false;
                }
                if entry.file_type().map(|t| t.is_dir()).unwrap_or(false)
                    && matches!(
                        name.as_ref(),
                        "node_modules"
                            | "__pycache__"
                            | "target"
                            | ".venv"
                            | "venv"
                            | ".ruff_cache"
                            | ".mypy_cache"
                    )
                {
                    return false;
                }
                true
            })
            .build();

        for entry in walker.flatten() {
            if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                continue;
            }
            let path = entry.path();
            let rel = to_unix_relative(&root_path, path);
            if !filter_tokens.is_empty() {
                let rel_lower = rel.to_lowercase();
                if !filter_tokens.iter().any(|tok| rel_lower.contains(tok)) {
                    continue;
                }
            }
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.len() == 0 || meta.len() > MAX_SEARCH_FILE_BYTES {
                continue;
            }
            let bytes = match fs::read(path) {
                Ok(b) => b,
                Err(_) => continue,
            };
            if bytes[..bytes.len().min(4096)].contains(&0u8) {
                continue;
            }
            files_scanned += 1;
            let text = String::from_utf8_lossy(&bytes);
            let mut file_matches = Vec::new();

            for (idx, line) in text.lines().enumerate() {
                if let Some(m) = re.find(line) {
                    let col_chars = line[..m.start()].chars().count();
                    let end_chars = line[..m.end()].chars().count();
                    let preview = if line.chars().count() > 220 {
                        line.chars().take(220).collect::<String>()
                    } else {
                        line.to_string()
                    };
                    file_matches.push(IdeSearchMatch {
                        line: idx + 1,
                        column: col_chars + 1,
                        match_end: end_chars + 1,
                        line_text: preview,
                    });
                    total_matches += 1;
                    if total_matches >= cap {
                        truncated = true;
                        break;
                    }
                }
            }

            if !file_matches.is_empty() {
                groups.push(IdeSearchFileGroup {
                    relative_path: rel,
                    matches: file_matches,
                });
            }
            if truncated {
                break;
            }
        }

        Ok(IdeSearchResponse {
            groups,
            total_matches,
            files_scanned,
            duration_ms: started.elapsed().as_millis() as u64,
            truncated,
        })
    })
    .await
}
