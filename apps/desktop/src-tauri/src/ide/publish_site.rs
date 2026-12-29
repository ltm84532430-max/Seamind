use super::git_status::{run_git_raw, run_git_text};
use super::github_hub::{
    build_github_client, compute_contribution_streaks, resolve_github_token,
    IdeGitHubContributionDay,
};
use super::workspace_fs::run_blocking;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::OnceLock;
use std::time::Instant;
use tauri::{AppHandle, Manager};

const GITHUB_API_BASE: &str = "https://api.github.com";
const MAX_SOURCE_READ_BYTES: u64 = 16 * 1024 * 1024;
const STATE_FILE_NAME: &str = ".seamind-publish-state.json";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishInlineAsset {
    pub filename: String,
    pub base64_png: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishExportItem {
    pub id: String,
    /// "knowledge" | "jupyter" | "code" | "custom"
    pub source_kind: String,
    pub folder: String,
    pub title: String,
    pub slug: String,
    pub source_path: Option<String>,
    pub source_root: Option<String>,
    pub language: Option<String>,
    #[serde(default)]
    pub custom_target_path: Option<String>,
    pub inline_markdown: Option<String>,
    pub inline_ipynb_json: Option<String>,
    #[serde(default)]
    pub inline_assets: Vec<PublishInlineAsset>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishSiteConfig {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub enable_site: bool,
    pub site_title: String,
    pub site_description: String,
    pub author_name: String,
    pub custom_domain: Option<String>,
    #[serde(default)]
    pub site_theme: Option<String>,
    #[serde(default)]
    pub hero_cta_text: Option<String>,
    #[serde(default)]
    pub footer_text: Option<String>,
    #[serde(default)]
    pub enable_math: Option<bool>,
    #[serde(default)]
    pub enable_search: Option<bool>,
    #[serde(default)]
    pub show_last_updated: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishDiffLine {
    /// "ctx" | "add" | "del"
    pub kind: String,
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishItemDiff {
    pub item_id: String,
    pub target_path: String,
    pub has_previous: bool,
    pub additions: usize,
    pub deletions: usize,
    pub truncated: bool,
    pub lines: Vec<PublishDiffLine>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRepoBinding {
    pub owner: String,
    pub repo: String,
    pub full_name: String,
    pub html_url: String,
    pub clone_url: String,
    pub default_branch: String,
    pub is_private: bool,
    pub pages_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishSecurityFinding {
    pub item_id: String,
    pub item_title: String,
    /// "secret" | "warning"
    pub severity: String,
    pub rule: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishItemPreviewStatus {
    pub id: String,
    /// "added" | "modified" | "unchanged" | "missing"
    pub status: String,
    pub target_doc_path: String,
    pub target_raw_path: Option<String>,
    pub content_hash: String,
    pub preview_markdown: String,
    pub asset_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPreviewResult {
    pub added_count: usize,
    pub modified_count: usize,
    pub removed_count: usize,
    pub unchanged_count: usize,
    pub missing_count: usize,
    pub items: Vec<PublishItemPreviewStatus>,
    pub findings: Vec<PublishSecurityFinding>,
    pub pages_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishGitStep {
    pub id: String,
    pub label: String,
    pub command: String,
    /// "ok" | "skipped" | "warn" | "error"
    pub status: String,
    pub detail: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishGitStatusFile {
    pub path: String,
    /// "A" | "M" | "D" | "R" | "?"
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishGitCommitEntry {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub date: String,
    pub pushed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishGitRepoState {
    pub git_installed: bool,
    pub git_version: String,
    pub mirror_dir: String,
    pub is_initialized: bool,
    pub branch: String,
    pub head_hash: Option<String>,
    pub head_subject: Option<String>,
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub remote_url: Option<String>,
    pub has_remote_tracking: bool,
    pub ahead: usize,
    pub behind: usize,
    pub staged_files: Vec<PublishGitStatusFile>,
    pub unstaged_files: Vec<PublishGitStatusFile>,
    pub recent_commits: Vec<PublishGitCommitEntry>,
    pub auth_source: String,
    pub auth_login: Option<String>,
    pub token_scopes: Vec<String>,
    pub has_repo_scope: bool,
    pub has_workflow_scope: bool,
    pub is_fine_grained_token: bool,
    pub can_refresh_gh_workflow: bool,
    pub local_unpushed_has_workflow: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishGitActionReport {
    pub ok: bool,
    pub action: String,
    pub message: String,
    pub error_code: Option<String>,
    pub steps: Vec<PublishGitStep>,
    pub state: Option<PublishGitRepoState>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishSyncResult {
    pub pushed: bool,
    pub commit_hash: Option<String>,
    pub changed_files: usize,
    pub repo_url: String,
    pub pages_url: String,
    pub pages_enabled: bool,
    pub message: String,
    pub synced_hashes: HashMap<String, String>,
    pub workflow_skipped: bool,
    pub missing_workflow_scope: bool,
    pub error_code: Option<String>,
    pub steps: Vec<PublishGitStep>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPagesStatus {
    pub enabled: bool,
    /// "built" | "building" | "queued" | "errored" | "not_enabled" | "unknown"
    pub status: String,
    pub html_url: String,
    pub workflow_run_url: Option<String>,
    pub updated_at: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRepoHeatmap {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub total_commits: u32,
    pub current_streak: u32,
    pub longest_streak: u32,
    pub active_days: u32,
    pub max_daily: u32,
    pub busiest_date: Option<String>,
    pub available_years: Vec<i32>,
    pub selected_year: Option<i32>,
    pub weeks: Vec<Vec<IdeGitHubContributionDay>>,
    /// "github+local" | "github" | "local" | "empty"
    pub source: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct MirrorPublishState {
    item_hashes: HashMap<String, String>,
    managed_files: Vec<String>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub(crate) fn sanitize_segment(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "untitled".to_string();
    }
    let mut out = String::with_capacity(trimmed.len());
    let mut last_dash = false;
    for ch in trimmed.chars() {
        if ch.is_alphanumeric() || ch == '_' || ('\u{4e00}'..='\u{9fff}').contains(&ch) {
            out.push(ch);
            last_dash = false;
        } else if matches!(ch, '-' | ' ' | '.' | '/') && !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    let clean = out.trim_matches('-').to_string();
    if clean.is_empty() {
        "untitled".to_string()
    } else {
        clean
    }
}

fn sanitize_folder_rel(folder: &str) -> String {
    folder
        .replace('\\', "/")
        .split('/')
        .map(sanitize_segment)
        .filter(|s| !s.is_empty() && s != "untitled")
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn sanitize_custom_repo_path(raw: &str) -> Option<String> {
    let cleaned = raw.trim().replace('\\', "/");
    if cleaned.is_empty() {
        return None;
    }
    let mut parts = Vec::new();
    for seg in cleaned.split('/') {
        let s = seg.trim();
        if s.is_empty() || s == "." {
            continue;
        }
        if s == ".." || s.eq_ignore_ascii_case(".git") {
            return None;
        }
        if s.chars().any(|c| matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
            return None;
        }
        parts.push(s.to_string());
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn is_markdown_custom_item(title: &str, language: Option<&str>) -> bool {
    if let Some(lang) = language {
        let l = lang.trim().to_ascii_lowercase();
        if l == "markdown" || l == "md" {
            return true;
        }
        if !l.is_empty() && l != "text" {
            return false;
        }
    }
    let lower = title.trim().to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".mdx") {
        return true;
    }
    // Filenames without an extension default to Markdown unless named LICENSE / Makefile / Dockerfile
    !lower.contains('.')
        && lower != "license"
        && lower != "makefile"
        && lower != "dockerfile"
}

fn resolve_mirror_dir(app: &AppHandle, owner: &str, repo: &str) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .ok()
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Seamind")))
        .or_else(|| std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("Seamind")))
        .unwrap_or_else(|| std::env::temp_dir().join("seamind-publish"));
    let safe_owner = sanitize_segment(owner);
    let safe_repo = sanitize_segment(repo);
    Ok(base
        .join("publish-mirrors")
        .join(format!("{safe_owner}__{safe_repo}")))
}

fn compute_pages_url(config: &PublishSiteConfig) -> String {
    if let Some(domain) = config
        .custom_domain
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if domain.starts_with("http://") || domain.starts_with("https://") {
            return domain.trim_end_matches('/').to_string();
        }
        return format!("https://{domain}");
    }
    let owner_lc = config.owner.trim().to_ascii_lowercase();
    let repo_clean = config.repo.trim();
    if repo_clean.eq_ignore_ascii_case(&format!("{owner_lc}.github.io")) {
        format!("https://{owner_lc}.github.io/")
    } else {
        format!("https://{owner_lc}.github.io/{repo_clean}/")
    }
}

pub(crate) fn scan_publish_secrets(
    item_id: &str,
    item_title: &str,
    text: &str,
) -> Vec<PublishSecurityFinding> {
    static RULES: OnceLock<Vec<(&'static str, &'static str, Regex)>> = OnceLock::new();
    let rules = RULES.get_or_init(|| {
        vec![
            (
                "secret",
                "GitHub Token",
                Regex::new(r"(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,})").unwrap(),
            ),
            (
                "secret",
                "API Secret Key",
                Regex::new(r"(?:sk-[A-Za-z0-9_-]{24,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})").unwrap(),
            ),
            (
                "secret",
                "Private Key Block",
                Regex::new(r"-----BEGIN [A-Z ]*PRIVATE KEY-----").unwrap(),
            ),
            (
                "warning",
                "本机绝对路径",
                Regex::new(r#"(?:[A-Za-z]:\\Users\\[^\s"'`)\]]+|/Users/[^\s"'`)\]]+)"#).unwrap(),
            ),
        ]
    });

    let mut findings = Vec::new();
    for (severity, rule, re) in rules {
        if let Some(m) = re.find(text) {
            let matched = m.as_str();
            let preview = if *severity == "secret" && matched.len() > 12 {
                format!("{}…{}", &matched[..6], &matched[matched.len() - 4..])
            } else {
                matched.chars().take(64).collect()
            };
            findings.push(PublishSecurityFinding {
                item_id: item_id.to_string(),
                item_title: item_title.to_string(),
                severity: (*severity).to_string(),
                rule: (*rule).to_string(),
                snippet: preview,
            });
        }
    }
    findings
}

fn strip_leading_frontmatter(md: &str) -> &str {
    let trimmed = md.trim_start_matches('\u{feff}');
    if let Some(rest) = trimmed.strip_prefix("---\n").or_else(|| trimmed.strip_prefix("---\r\n")) {
        if let Some(end_idx) = rest.find("\n---") {
            let after = &rest[end_idx + 4..];
            return after.trim_start_matches(['\r', '\n']);
        }
    }
    trimmed
}

fn yaml_escape(raw: &str) -> String {
    raw.replace('\\', "\\\\").replace('"', "\\\"")
}

/// Rewrites Obsidian `[[wikilinks]]` and collects local images referenced in Markdown.
/// Unpublished wikilink targets are safely degraded to plain text (zero private leakage).
pub(crate) fn transform_knowledge_markdown(
    item_id: &str,
    title: &str,
    raw_md: &str,
    source_path: Option<&Path>,
    source_root: Option<&Path>,
    published_link_map: &HashMap<String, String>,
) -> (String, Vec<(String, PathBuf)>) {
    static EMBED_IMG_RE: OnceLock<Regex> = OnceLock::new();
    static MD_IMG_RE: OnceLock<Regex> = OnceLock::new();
    static WIKILINK_RE: OnceLock<Regex> = OnceLock::new();

    let embed_re = EMBED_IMG_RE.get_or_init(|| Regex::new(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]").unwrap());
    let md_img_re = MD_IMG_RE.get_or_init(|| Regex::new(r"!\[([^\]]*)\]\(([^)]+)\)").unwrap());
    let wiki_re = WIKILINK_RE.get_or_init(|| Regex::new(r"\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]").unwrap());

    let body_raw = strip_leading_frontmatter(raw_md);
    let mut copied_assets: Vec<(String, PathBuf)> = Vec::new();
    let mut seen_assets: HashSet<String> = HashSet::new();

    let resolve_local_asset = |raw_ref: &str| -> Option<PathBuf> {
        let clean = raw_ref
            .trim()
            .trim_matches(['<', '>'])
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim();
        if clean.is_empty()
            || clean.starts_with("http://")
            || clean.starts_with("https://")
            || clean.starts_with("data:")
        {
            return None;
        }
        let candidate_rel = PathBuf::from(clean);
        if candidate_rel.is_absolute() && candidate_rel.is_file() {
            return Some(candidate_rel);
        }
        if let Some(parent) = source_path.and_then(|p| p.parent()) {
            let direct = parent.join(&candidate_rel);
            if direct.is_file() {
                return Some(direct);
            }
            let in_assets = parent.join("assets").join(&candidate_rel);
            if in_assets.is_file() {
                return Some(in_assets);
            }
        }
        if let Some(root) = source_root {
            let from_root = root.join(&candidate_rel);
            if from_root.is_file() {
                return Some(from_root);
            }
            let from_root_assets = root.join("assets").join(&candidate_rel);
            if from_root_assets.is_file() {
                return Some(from_root_assets);
            }
        }
        None
    };

    let short_id: String = item_id.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect();
    let step1 = embed_re
        .replace_all(body_raw, |caps: &regex::Captures| {
            let target = caps.get(1).map(|m| m.as_str()).unwrap_or("").trim();
            if let Some(local_path) = resolve_local_asset(target) {
                let fname = local_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image.png");
                let out_name = format!("{short_id}-{}", fname.replace(' ', "_"));
                if seen_assets.insert(out_name.clone()) {
                    copied_assets.push((out_name.clone(), local_path));
                }
                format!("![{target}](/assets/{out_name})")
            } else {
                format!("`{target}`")
            }
        })
        .into_owned();

    let step2 = md_img_re
        .replace_all(&step1, |caps: &regex::Captures| {
            let alt = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let href = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            if let Some(local_path) = resolve_local_asset(href) {
                let fname = local_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image.png");
                let out_name = format!("{short_id}-{}", fname.replace(' ', "_"));
                if seen_assets.insert(out_name.clone()) {
                    copied_assets.push((out_name.clone(), local_path));
                }
                format!("![{alt}](/assets/{out_name})")
            } else {
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            }
        })
        .into_owned();

    let step3 = wiki_re
        .replace_all(&step2, |caps: &regex::Captures| {
            let target = caps.get(1).map(|m| m.as_str()).unwrap_or("").trim();
            let display = caps
                .get(2)
                .map(|m| m.as_str().trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(target);
            let lookup_key = target.to_ascii_lowercase();
            if let Some(url) = published_link_map.get(&lookup_key) {
                format!("[{display}]({url})")
            } else {
                display.to_string()
            }
        })
        .into_owned();

    let frontmatter = format!(
        "---\ntitle: \"{}\"\nlastUpdated: true\n---\n\n",
        yaml_escape(title)
    );
    (format!("{frontmatter}{step3}"), copied_assets)
}

fn strip_known_ext<'a>(raw: &'a str, exts: &[&str]) -> &'a str {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    for ext in exts {
        if lower.ends_with(ext) && trimmed.len() > ext.len() {
            return &trimmed[..trimmed.len() - ext.len()];
        }
    }
    trimmed
}

fn sanitize_filename_keep_ext(raw: &str, default_ext: Option<&str>) -> String {
    let base = raw
        .trim()
        .replace('\\', "/")
        .rsplit('/')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if base.is_empty() {
        return match default_ext {
            Some(ext) => format!("untitled.{ext}"),
            None => "untitled".to_string(),
        };
    }
    // Preserve dotfiles like .gitignore / .editorconfig
    if base.starts_with('.') && !base[1..].contains('.') {
        let clean: String = base
            .chars()
            .filter(|c| !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
            .collect();
        return if clean.len() > 1 {
            clean
        } else {
            "untitled".to_string()
        };
    }
    if let Some((stem_raw, ext_raw)) = base.rsplit_once('.') {
        let ext_clean = ext_raw.trim();
        if !stem_raw.trim().is_empty()
            && !ext_clean.is_empty()
            && ext_clean.len() <= 16
            && ext_clean
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        {
            let stem = sanitize_segment(stem_raw);
            return format!("{stem}.{ext_clean}");
        }
    }
    let stem = sanitize_segment(&base);
    match default_ext {
        Some(ext) => format!("{stem}.{ext}"),
        None => stem,
    }
}

fn clean_repo_filename_for_item(item: &PublishExportItem) -> String {
    match item.source_kind.as_str() {
        "jupyter" => {
            let source_name = if !item.title.trim().is_empty() {
                item.title.as_str()
            } else {
                item.slug.as_str()
            };
            let stem = sanitize_segment(strip_known_ext(source_name, &[".ipynb"]));
            format!("{stem}.ipynb")
        }
        "knowledge" => {
            let source_name = if !item.title.trim().is_empty() {
                item.title.as_str()
            } else {
                item.slug.as_str()
            };
            let stem = sanitize_segment(strip_known_ext(source_name, &[".md", ".markdown", ".mdx"]));
            format!("{stem}.md")
        }
        "code" => {
            if let Some(orig) = item
                .source_path
                .as_deref()
                .and_then(|p| Path::new(p).file_name())
                .and_then(|s| s.to_str())
                .filter(|s| !s.trim().is_empty())
            {
                sanitize_filename_keep_ext(orig, None)
            } else {
                sanitize_filename_keep_ext(
                    if item.title.trim().is_empty() {
                        &item.slug
                    } else {
                        &item.title
                    },
                    None,
                )
            }
        }
        "custom" => {
            let title = if item.title.trim().is_empty() {
                &item.slug
            } else {
                &item.title
            };
            let default_ext = if is_markdown_custom_item(title, item.language.as_deref()) {
                Some("md")
            } else {
                None
            };
            sanitize_filename_keep_ext(title, default_ext)
        }
        _ => sanitize_filename_keep_ext(&item.title, Some("md")),
    }
}

fn dedupe_repo_path(used: &mut HashSet<String>, desired: &str) -> String {
    if used.insert(desired.to_ascii_lowercase()) {
        return desired.to_string();
    }
    let (dir_prefix, file_name) = match desired.rsplit_once('/') {
        Some((d, f)) => (Some(d), f),
        None => (None, desired),
    };
    let mut suffix = 2usize;
    loop {
        let next_name = match file_name.rsplit_once('.') {
            Some((stem, ext)) if !stem.is_empty() => format!("{stem}-{suffix}.{ext}"),
            _ => format!("{file_name}-{suffix}"),
        };
        let cand = match dir_prefix {
            Some(d) => format!("{d}/{next_name}"),
            None => next_name,
        };
        if used.insert(cand.to_ascii_lowercase()) {
            return cand;
        }
        suffix += 1;
    }
}

fn relative_repo_link(from_doc_rel: &str, to_doc_rel: &str) -> String {
    let from_dir: Vec<&str> = from_doc_rel
        .rsplit_once('/')
        .map(|(d, _)| d.split('/').filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let to_parts: Vec<&str> = to_doc_rel.split('/').filter(|s| !s.is_empty()).collect();
    if to_parts.is_empty() {
        return to_doc_rel.to_string();
    }
    let to_dir = &to_parts[..to_parts.len().saturating_sub(1)];
    let mut common = 0usize;
    while common < from_dir.len() && common < to_dir.len() && from_dir[common] == to_dir[common] {
        common += 1;
    }
    let mut rel: Vec<&str> = Vec::new();
    for _ in common..from_dir.len() {
        rel.push("..");
    }
    rel.extend_from_slice(&to_parts[common..]);
    if rel.len() == 1 {
        format!("./{}", rel[0])
    } else {
        rel.join("/")
    }
}

fn transform_clean_knowledge_markdown(
    item_id: &str,
    from_doc_rel: &str,
    raw_md: &str,
    source_path: Option<&Path>,
    source_root: Option<&Path>,
    published_link_map: &HashMap<String, String>,
) -> (String, Vec<(String, PathBuf)>) {
    static EMBED_IMG_RE: OnceLock<Regex> = OnceLock::new();
    static MD_IMG_RE: OnceLock<Regex> = OnceLock::new();
    static WIKILINK_RE: OnceLock<Regex> = OnceLock::new();

    let embed_re =
        EMBED_IMG_RE.get_or_init(|| Regex::new(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]").unwrap());
    let md_img_re = MD_IMG_RE.get_or_init(|| Regex::new(r"!\[([^\]]*)\]\(([^)]+)\)").unwrap());
    let wiki_re = WIKILINK_RE
        .get_or_init(|| Regex::new(r"\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]").unwrap());

    let body_raw = strip_leading_frontmatter(raw_md);
    let mut copied_assets: Vec<(String, PathBuf)> = Vec::new();
    let mut seen_assets: HashSet<String> = HashSet::new();

    let resolve_local_asset = |raw_ref: &str| -> Option<PathBuf> {
        let clean = raw_ref
            .trim()
            .trim_matches(['<', '>'])
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim();
        if clean.is_empty()
            || clean.starts_with("http://")
            || clean.starts_with("https://")
            || clean.starts_with("data:")
        {
            return None;
        }
        let candidate_rel = PathBuf::from(clean);
        if candidate_rel.is_absolute() && candidate_rel.is_file() {
            return Some(candidate_rel);
        }
        if let Some(parent) = source_path.and_then(|p| p.parent()) {
            let direct = parent.join(&candidate_rel);
            if direct.is_file() {
                return Some(direct);
            }
            let in_assets = parent.join("assets").join(&candidate_rel);
            if in_assets.is_file() {
                return Some(in_assets);
            }
        }
        if let Some(root) = source_root {
            let from_root = root.join(&candidate_rel);
            if from_root.is_file() {
                return Some(from_root);
            }
            let from_root_assets = root.join("assets").join(&candidate_rel);
            if from_root_assets.is_file() {
                return Some(from_root_assets);
            }
        }
        None
    };

    let short_id: String = item_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let step1 = embed_re
        .replace_all(body_raw, |caps: &regex::Captures| {
            let target = caps.get(1).map(|m| m.as_str()).unwrap_or("").trim();
            if let Some(local_path) = resolve_local_asset(target) {
                let fname = local_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image.png");
                let out_name = format!("{short_id}-{}", fname.replace(' ', "_"));
                if seen_assets.insert(out_name.clone()) {
                    copied_assets.push((out_name.clone(), local_path));
                }
                format!("![{target}](./assets/{out_name})")
            } else {
                format!("`{target}`")
            }
        })
        .into_owned();

    let step2 = md_img_re
        .replace_all(&step1, |caps: &regex::Captures| {
            let alt = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let href = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            if let Some(local_path) = resolve_local_asset(href) {
                let fname = local_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("image.png");
                let out_name = format!("{short_id}-{}", fname.replace(' ', "_"));
                if seen_assets.insert(out_name.clone()) {
                    copied_assets.push((out_name.clone(), local_path));
                }
                format!("![{alt}](./assets/{out_name})")
            } else {
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            }
        })
        .into_owned();

    let step3 = wiki_re
        .replace_all(&step2, |caps: &regex::Captures| {
            let target = caps.get(1).map(|m| m.as_str()).unwrap_or("").trim();
            let display = caps
                .get(2)
                .map(|m| m.as_str().trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(target);
            let lookup_key = target.to_ascii_lowercase();
            if let Some(target_rel) = published_link_map.get(&lookup_key) {
                let rel_href = relative_repo_link(from_doc_rel, target_rel);
                format!("[{display}]({rel_href})")
            } else {
                display.to_string()
            }
        })
        .into_owned();

    (step3, copied_assets)
}

pub(crate) struct PreparedFileOutput {
    rel_path: String,
    bytes: Vec<u8>,
}

struct PreparedBundle {
    files: Vec<PreparedFileOutput>,
    item_statuses: Vec<PublishItemPreviewStatus>,
    item_hashes: HashMap<String, String>,
    emitted_texts: HashMap<String, String>,
    findings: Vec<PublishSecurityFinding>,
}

fn prepare_publish_bundle(
    config: &PublishSiteConfig,
    items: &[PublishExportItem],
    prev_state: &MirrorPublishState,
) -> PreparedBundle {
    prepare_publish_bundle_with_options(config, items, prev_state, true)
}

fn prepare_publish_bundle_with_options(
    config: &PublishSiteConfig,
    items: &[PublishExportItem],
    prev_state: &MirrorPublishState,
    include_workflow: bool,
) -> PreparedBundle {
    let site_mode = config.enable_site;
    let mut link_map: HashMap<String, String> = HashMap::new();
    let mut resolved_targets: Vec<(String, Option<String>, Option<String>, bool)> =
        Vec::with_capacity(items.len());
    let mut custom_repo_paths: HashSet<String> = HashSet::new();

    // Pass 1: assign deterministic target paths and populate wikilink map
    let mut used_doc_paths: HashSet<String> = HashSet::new();
    for item in items {
        let folder_rel = sanitize_folder_rel(&item.folder);
        let raw_base = if item.slug.trim().is_empty() {
            &item.title
        } else {
            &item.slug
        };
        let stripped_base = match item.source_kind.as_str() {
            "jupyter" => strip_known_ext(raw_base, &[".ipynb"]),
            "knowledge" => strip_known_ext(raw_base, &[".md", ".markdown", ".mdx"]),
            _ => raw_base,
        };
        let base_slug = sanitize_segment(stripped_base);

        // Standalone custom file or explicitly targeted local/code file (e.g. README.md, index.html, demos/viz.html)
        if item.source_kind == "custom" || item.source_kind == "code" {
            if let Some(explicit_rel) = item
                .custom_target_path
                .as_deref()
                .and_then(sanitize_custom_repo_path)
            {
                let candidate = dedupe_repo_path(&mut used_doc_paths, &explicit_rel);
                custom_repo_paths.insert(candidate.to_ascii_lowercase());
                let web_route = if site_mode {
                    if candidate.starts_with("docs/") && candidate.ends_with(".md") {
                        Some(format!(
                            "/{}",
                            candidate
                                .trim_start_matches("docs/")
                                .trim_end_matches(".md")
                        ))
                    } else {
                        None
                    }
                } else {
                    Some(candidate.clone())
                };
                if let Some(ref wr) = web_route {
                    link_map.insert(item.title.trim().to_ascii_lowercase(), wr.clone());
                    link_map.insert(base_slug.to_ascii_lowercase(), wr.clone());
                }
                resolved_targets.push((candidate, web_route, None, true));
                continue;
            }
        }

        // 1:1 Clean Repository Mode: emit files strictly at `<folder>/<filename>` without docs/ or raw/ wrappers
        if !site_mode {
            let file_name = clean_repo_filename_for_item(item);
            let desired = if folder_rel.is_empty() {
                file_name
            } else {
                format!("{folder_rel}/{file_name}")
            };
            let target_rel = dedupe_repo_path(&mut used_doc_paths, &desired);
            link_map.insert(item.title.trim().to_ascii_lowercase(), target_rel.clone());
            link_map.insert(base_slug.to_ascii_lowercase(), target_rel.clone());
            if let Some(sp) = item.source_path.as_deref() {
                if let Some(stem) = Path::new(sp).file_stem().and_then(|s| s.to_str()) {
                    link_map.insert(stem.to_ascii_lowercase(), target_rel.clone());
                }
            }
            resolved_targets.push((target_rel, None, None, false));
            continue;
        }

        // VitePress Online Site Mode: docs/<folder>/<slug>.md + optional raw/<kind>/<folder>/<file>
        let mut slug = base_slug.clone();
        let mut suffix = 2usize;
        let doc_rel = loop {
            let cand = if folder_rel.is_empty() {
                format!("docs/{slug}.md")
            } else {
                format!("docs/{folder_rel}/{slug}.md")
            };
            if used_doc_paths.insert(cand.to_ascii_lowercase()) {
                break cand;
            }
            slug = format!("{base_slug}-{suffix}");
            suffix += 1;
        };

        let web_route = format!(
            "/{}",
            doc_rel
                .trim_start_matches("docs/")
                .trim_end_matches(".md")
        );
        link_map.insert(item.title.trim().to_ascii_lowercase(), web_route.clone());
        link_map.insert(slug.to_ascii_lowercase(), web_route.clone());
        if let Some(sp) = item.source_path.as_deref() {
            if let Some(stem) = Path::new(sp).file_stem().and_then(|s| s.to_str()) {
                link_map.insert(stem.to_ascii_lowercase(), web_route.clone());
            }
        }

        let raw_rel = match item.source_kind.as_str() {
            "jupyter" => Some(if folder_rel.is_empty() {
                format!("raw/notebooks/{slug}.ipynb")
            } else {
                format!("raw/notebooks/{folder_rel}/{slug}.ipynb")
            }),
            "code" => {
                let orig_name = item
                    .source_path
                    .as_deref()
                    .and_then(|p| Path::new(p).file_name())
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{slug}.txt"));
                Some(if folder_rel.is_empty() {
                    format!("raw/code/{orig_name}")
                } else {
                    format!("raw/code/{folder_rel}/{orig_name}")
                })
            }
            "custom" if !is_markdown_custom_item(&item.title, item.language.as_deref()) => {
                let orig_name = sanitize_custom_repo_path(&item.title)
                    .and_then(|p| p.rsplit('/').next().map(|s| s.to_string()))
                    .unwrap_or_else(|| format!("{slug}.txt"));
                Some(if folder_rel.is_empty() {
                    format!("raw/code/{orig_name}")
                } else {
                    format!("raw/code/{folder_rel}/{orig_name}")
                })
            }
            _ => None,
        };
        resolved_targets.push((doc_rel, Some(web_route), raw_rel, false));
    }

    let mut files: Vec<PreparedFileOutput> = Vec::new();
    let mut item_statuses: Vec<PublishItemPreviewStatus> = Vec::new();
    let mut item_hashes: HashMap<String, String> = HashMap::new();
    let mut emitted_texts: HashMap<String, String> = HashMap::new();
    let mut findings: Vec<PublishSecurityFinding> = Vec::new();
    let mut sidebar_groups: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    let mut readme_entries: BTreeMap<String, Vec<(String, String, String, Option<String>)>> =
        BTreeMap::new();

    // Pass 2: read sources, convert, scan secrets, collect assets
    for (idx, item) in items.iter().enumerate() {
        let (doc_rel, web_route_opt, raw_rel, is_explicit_custom_file) = &resolved_targets[idx];
        let folder_label = if item.folder.trim().is_empty() {
            "精选内容".to_string()
        } else {
            item.folder.trim().to_string()
        };

        let mut asset_count = 0usize;
        let mut missing = false;
        let mut rendered_md = String::new();
        let mut primary_bytes: Vec<u8> = Vec::new();
        let mut primary_diff_text = String::new();
        let mut raw_bytes_opt: Option<Vec<u8>> = None;

        match item.source_kind.as_str() {
            "knowledge" => {
                let src_path = item.source_path.as_deref().map(Path::new);
                let src_root = item.source_root.as_deref().map(Path::new);
                let content_opt = if let Some(p) = src_path {
                    fs::metadata(p)
                        .ok()
                        .filter(|m| m.len() <= MAX_SOURCE_READ_BYTES)
                        .and_then(|_| fs::read_to_string(p).ok())
                } else {
                    item.inline_markdown.clone()
                };
                match content_opt {
                    Some(raw_md) => {
                        findings.extend(scan_publish_secrets(&item.id, &item.title, &raw_md));
                        if !site_mode {
                            let (converted, assets) = transform_clean_knowledge_markdown(
                                &item.id,
                                doc_rel,
                                &raw_md,
                                src_path,
                                src_root,
                                &link_map,
                            );
                            let asset_prefix = doc_rel
                                .rsplit_once('/')
                                .map(|(dir, _)| format!("{dir}/assets"))
                                .unwrap_or_else(|| "assets".to_string());
                            for (out_name, disk_path) in assets {
                                if let Ok(bytes) = fs::read(&disk_path) {
                                    if (bytes.len() as u64) <= MAX_SOURCE_READ_BYTES {
                                        files.push(PreparedFileOutput {
                                            rel_path: format!("{asset_prefix}/{out_name}"),
                                            bytes,
                                        });
                                        asset_count += 1;
                                    }
                                }
                            }
                            rendered_md = converted;
                            primary_diff_text = rendered_md.clone();
                            primary_bytes = rendered_md.as_bytes().to_vec();
                        } else {
                            let (converted, assets) = transform_knowledge_markdown(
                                &item.id,
                                &item.title,
                                &raw_md,
                                src_path,
                                src_root,
                                &link_map,
                            );
                            for (out_name, disk_path) in assets {
                                if let Ok(bytes) = fs::read(&disk_path) {
                                    if (bytes.len() as u64) <= MAX_SOURCE_READ_BYTES {
                                        files.push(PreparedFileOutput {
                                            rel_path: format!("docs/public/assets/{out_name}"),
                                            bytes,
                                        });
                                        asset_count += 1;
                                    }
                                }
                            }
                            rendered_md = converted;
                            primary_diff_text = rendered_md.clone();
                            primary_bytes = rendered_md.as_bytes().to_vec();
                        }
                    }
                    None => {
                        missing = true;
                        rendered_md = format!(
                            "---\ntitle: \"{}\"\n---\n\n> 源文件缺失或不可读。\n",
                            yaml_escape(&item.title)
                        );
                    }
                }
            }
            "jupyter" => {
                let ipynb_text = item.inline_ipynb_json.clone().unwrap_or_default();
                let md_body = item.inline_markdown.clone().unwrap_or_default();
                if ipynb_text.is_empty() && md_body.is_empty() {
                    missing = true;
                } else {
                    findings.extend(scan_publish_secrets(&item.id, &item.title, &md_body));
                    if !site_mode {
                        // Clean 1:1 repo mode: emit ONLY the native .ipynb file directly in its folder
                        rendered_md = format!("# {}\n\n{}", item.title, md_body);
                        let emitted = if !ipynb_text.is_empty() {
                            ipynb_text
                        } else {
                            rendered_md.clone()
                        };
                        primary_diff_text = emitted.clone();
                        primary_bytes = emitted.into_bytes();
                    } else {
                        for asset in &item.inline_assets {
                            if let Ok(decoded) = BASE64.decode(asset.base64_png.trim()) {
                                files.push(PreparedFileOutput {
                                    rel_path: format!("docs/public/assets/{}", asset.filename),
                                    bytes: decoded,
                                });
                                asset_count += 1;
                            }
                        }
                        let repo_raw_link = raw_rel
                            .as_deref()
                            .map(|r| {
                                format!(
                                    "https://github.com/{}/{}/blob/{}/{}",
                                    config.owner, config.repo, config.branch, r
                                )
                            })
                            .unwrap_or_default();
                        let header_note = if repo_raw_link.is_empty() {
                            String::new()
                        } else {
                            format!(
                                "> Jupyter 实验本 · [在 GitHub 查看原始 `.ipynb`]({repo_raw_link})\n\n"
                            )
                        };
                        rendered_md = format!(
                            "---\ntitle: \"{}\"\nlastUpdated: true\n---\n\n# {}\n\n{}{}",
                            yaml_escape(&item.title),
                            item.title,
                            header_note,
                            md_body
                        );
                        primary_diff_text = rendered_md.clone();
                        primary_bytes = rendered_md.as_bytes().to_vec();
                        if !ipynb_text.is_empty() {
                            raw_bytes_opt = Some(ipynb_text.into_bytes());
                        }
                    }
                }
            }
            "code" => {
                let src_path = item.source_path.as_deref().map(Path::new);
                enum LocalCodeSource {
                    Text(String),
                    Binary(Vec<u8>),
                }
                let loaded_opt = if let Some(p) = src_path {
                    fs::metadata(p)
                        .ok()
                        .filter(|m| m.len() <= MAX_SOURCE_READ_BYTES)
                        .and_then(|_| fs::read(p).ok())
                        .map(|bytes| match String::from_utf8(bytes) {
                            Ok(text) => LocalCodeSource::Text(text),
                            Err(err) => LocalCodeSource::Binary(err.into_bytes()),
                        })
                } else {
                    item.inline_markdown.clone().map(LocalCodeSource::Text)
                };
                match loaded_opt {
                    Some(LocalCodeSource::Text(code_text)) => {
                        findings.extend(scan_publish_secrets(&item.id, &item.title, &code_text));
                        let lang = item.language.as_deref().unwrap_or("text");
                        let fence = if code_text.contains("```") { "~~~~" } else { "```" };
                        if !site_mode || *is_explicit_custom_file {
                            // Clean 1:1 repo mode or explicit repo path (e.g. index.html / demo.html): emit verbatim
                            rendered_md = format!(
                                "# {}\n\n{}{}\n{}\n{}\n",
                                item.title,
                                fence,
                                lang,
                                code_text.trim_end(),
                                fence
                            );
                            primary_diff_text = code_text.clone();
                            primary_bytes = code_text.into_bytes();
                        } else {
                            let repo_raw_link = raw_rel
                                .as_deref()
                                .map(|r| {
                                    format!(
                                        "https://github.com/{}/{}/blob/{}/{}",
                                        config.owner, config.repo, config.branch, r
                                    )
                                })
                                .unwrap_or_default();
                            rendered_md = format!(
                                "---\ntitle: \"{}\"\nlastUpdated: true\n---\n\n# {}\n\n> 语言：`{}`{} \n\n{}{}\n{}\n{}\n",
                                yaml_escape(&item.title),
                                item.title,
                                lang,
                                if repo_raw_link.is_empty() {
                                    String::new()
                                } else {
                                    format!(" · [查看原始源码]({repo_raw_link})")
                                },
                                fence,
                                lang,
                                code_text.trim_end(),
                                fence
                            );
                            primary_diff_text = rendered_md.clone();
                            primary_bytes = rendered_md.as_bytes().to_vec();
                            raw_bytes_opt = Some(code_text.into_bytes());
                        }
                    }
                    Some(LocalCodeSource::Binary(raw_bytes)) => {
                        let kb = (raw_bytes.len() as f64) / 1024.0;
                        let summary = format!(
                            "# {}\n\n> 二进制本地文件（{:.1} KB），将原样写入仓库路径 `{}`。\n",
                            item.title, kb, doc_rel
                        );
                        rendered_md = summary.clone();
                        primary_diff_text = summary;
                        if !site_mode || *is_explicit_custom_file {
                            primary_bytes = raw_bytes;
                        } else {
                            primary_bytes = rendered_md.as_bytes().to_vec();
                            raw_bytes_opt = Some(raw_bytes);
                        }
                    }
                    None => {
                        missing = true;
                        rendered_md = format!(
                            "---\ntitle: \"{}\"\n---\n\n> 源文件缺失或不可读。\n",
                            yaml_escape(&item.title)
                        );
                    }
                }
            }
            "custom" => {
                let raw_text = item.inline_markdown.clone().unwrap_or_default();
                findings.extend(scan_publish_secrets(&item.id, &item.title, &raw_text));
                if !site_mode || *is_explicit_custom_file {
                    // Written verbatim to its exact repository path (1:1 clean repo or explicit root file)
                    rendered_md = raw_text;
                    primary_diff_text = rendered_md.clone();
                    primary_bytes = rendered_md.as_bytes().to_vec();
                } else if is_markdown_custom_item(&item.title, item.language.as_deref()) {
                    let (converted, _) = transform_knowledge_markdown(
                        &item.id,
                        &item.title,
                        &raw_text,
                        None,
                        None,
                        &link_map,
                    );
                    rendered_md = converted;
                    primary_diff_text = rendered_md.clone();
                    primary_bytes = rendered_md.as_bytes().to_vec();
                } else {
                    let lang = item.language.as_deref().unwrap_or("text");
                    let repo_raw_link = raw_rel
                        .as_deref()
                        .map(|r| {
                            format!(
                                "https://github.com/{}/{}/blob/{}/{}",
                                config.owner, config.repo, config.branch, r
                            )
                        })
                        .unwrap_or_default();
                    let fence = if raw_text.contains("```") { "~~~~" } else { "```" };
                    rendered_md = format!(
                        "---\ntitle: \"{}\"\nlastUpdated: true\n---\n\n# {}\n\n> 语言：`{}`{} \n\n{}{}\n{}\n{}\n",
                        yaml_escape(&item.title),
                        item.title,
                        lang,
                        if repo_raw_link.is_empty() {
                            String::new()
                        } else {
                            format!(" · [查看原始文件]({repo_raw_link})")
                        },
                        fence,
                        lang,
                        raw_text.trim_end(),
                        fence
                    );
                    primary_diff_text = rendered_md.clone();
                    primary_bytes = rendered_md.as_bytes().to_vec();
                    raw_bytes_opt = Some(raw_text.into_bytes());
                }
            }
            _ => {}
        }

        let mut hash_input = Vec::new();
        hash_input.extend_from_slice(doc_rel.as_bytes());
        hash_input.push(0);
        hash_input.extend_from_slice(&primary_bytes);
        if let Some(ref rb) = raw_bytes_opt {
            hash_input.extend_from_slice(rb);
        }
        let content_hash = sha256_hex(&hash_input);
        let status = if missing {
            "missing"
        } else {
            match prev_state.item_hashes.get(&item.id) {
                None => "added",
                Some(old) if old == &content_hash => "unchanged",
                Some(_) => "modified",
            }
        };

        if !missing {
            files.push(PreparedFileOutput {
                rel_path: doc_rel.clone(),
                bytes: primary_bytes,
            });
            if let (Some(rrel), Some(rbytes)) = (raw_rel, raw_bytes_opt) {
                files.push(PreparedFileOutput {
                    rel_path: rrel.clone(),
                    bytes: rbytes,
                });
            }
            item_hashes.insert(item.id.clone(), content_hash.clone());
            emitted_texts.insert(item.id.clone(), primary_diff_text);
            if let Some(web_route) = web_route_opt {
                sidebar_groups
                    .entry(folder_label.clone())
                    .or_default()
                    .push((item.title.clone(), web_route.clone()));
            }
            if !doc_rel.eq_ignore_ascii_case("README.md")
                && !doc_rel.eq_ignore_ascii_case(".gitignore")
            {
                readme_entries
                    .entry(folder_label)
                    .or_default()
                    .push((
                        item.title.clone(),
                        item.source_kind.clone(),
                        doc_rel.clone(),
                        raw_rel.clone(),
                    ));
            }
        }

        item_statuses.push(PublishItemPreviewStatus {
            id: item.id.clone(),
            status: status.to_string(),
            target_doc_path: doc_rel.clone(),
            target_raw_path: raw_rel.clone(),
            content_hash,
            preview_markdown: rendered_md,
            asset_count,
        });
    }

    // Pass 3: Only generate VitePress / README / .gitignore scaffolding when Online Site mode is enabled.
    // Clean 1:1 Repository mode emits ONLY the user's exact files (and embedded local note images).
    if site_mode {
        let pages_url = compute_pages_url(config);
        files.extend(generate_repo_and_site_files_with_options(
            config,
            &pages_url,
            &sidebar_groups,
            &readme_entries,
            &custom_repo_paths,
            include_workflow,
        ));
    }

    PreparedBundle {
        files,
        item_statuses,
        item_hashes,
        emitted_texts,
        findings,
    }
}

#[derive(Default)]
struct VitepressSidebarNode {
    links: Vec<(String, String)>,
    children: BTreeMap<String, VitepressSidebarNode>,
}

impl VitepressSidebarNode {
    fn into_json(self, name: &str) -> Value {
        let mut items: Vec<Value> = self
            .links
            .into_iter()
            .map(|(t, link)| json!({ "text": t, "link": link }))
            .collect();
        for (child_name, child_node) in self.children {
            items.push(child_node.into_json(&child_name));
        }
        json!({
            "text": name,
            "collapsed": false,
            "items": items
        })
    }
}

fn build_vitepress_sidebar_tree(
    sidebar_groups: &BTreeMap<String, Vec<(String, String)>>,
) -> Vec<Value> {
    let mut roots: BTreeMap<String, VitepressSidebarNode> = BTreeMap::new();
    for (folder, entries) in sidebar_groups {
        let clean_folder = folder.replace('\\', "/");
        let segs: Vec<&str> = clean_folder
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if segs.is_empty() {
            continue;
        }
        let mut cursor = roots.entry(segs[0].to_string()).or_default();
        for seg in segs.iter().skip(1) {
            cursor = cursor.children.entry((*seg).to_string()).or_default();
        }
        cursor.links.extend(entries.iter().cloned());
    }
    roots
        .into_iter()
        .map(|(name, node)| node.into_json(&name))
        .collect()
}

pub(crate) fn generate_repo_and_site_files(
    config: &PublishSiteConfig,
    pages_url: &str,
    sidebar_groups: &BTreeMap<String, Vec<(String, String)>>,
    readme_entries: &BTreeMap<String, Vec<(String, String, String, Option<String>)>>,
    custom_repo_paths: &HashSet<String>,
) -> Vec<PreparedFileOutput> {
    generate_repo_and_site_files_with_options(
        config,
        pages_url,
        sidebar_groups,
        readme_entries,
        custom_repo_paths,
        true,
    )
}

pub(crate) fn generate_repo_and_site_files_with_options(
    config: &PublishSiteConfig,
    pages_url: &str,
    sidebar_groups: &BTreeMap<String, Vec<(String, String)>>,
    readme_entries: &BTreeMap<String, Vec<(String, String, String, Option<String>)>>,
    custom_repo_paths: &HashSet<String>,
    include_workflow: bool,
) -> Vec<PreparedFileOutput> {
    let mut out = Vec::new();
    let title = if config.site_title.trim().is_empty() {
        format!("{} · 公开知识库", config.repo)
    } else {
        config.site_title.trim().to_string()
    };
    let desc = if config.site_description.trim().is_empty() {
        "由 Seamind 同步维护的公开知识文档、Jupyter 实验本与代码精选".to_string()
    } else {
        config.site_description.trim().to_string()
    };

    // Root README.md (skip auto-generation if the user authored their own custom root README.md)
    if !custom_repo_paths.contains("readme.md") {
        let mut readme = format!("# {title}\n\n{desc}\n\n");
        if config.enable_site {
            readme.push_str(&format!(
                "> 🌐 **在线知识站**：[{pages_url}]({pages_url})\n\n"
            ));
        }
        readme.push_str("## 目录索引\n\n");
        if readme_entries.is_empty() {
            readme.push_str("_暂无公开内容。_\n");
        } else {
            for (folder, entries) in readme_entries {
                readme.push_str(&format!("### {folder}\n\n"));
                for (item_title, kind, doc_rel, raw_rel) in entries {
                    let badge = match kind.as_str() {
                        "jupyter" => "Jupyter",
                        "code" => "Code",
                        "custom" => "Custom",
                        _ => "Note",
                    };
                    if let Some(raw) = raw_rel {
                        readme.push_str(&format!(
                            "- [{item_title}]({doc_rel}) `{badge}` · [原始文件]({raw})\n"
                        ));
                    } else {
                        readme.push_str(&format!("- [{item_title}]({doc_rel}) `{badge}`\n"));
                    }
                }
                readme.push('\n');
            }
        }
        readme.push_str("\n---\n_由 Seamind 知识发布引擎自动同步生成。_\n");
        out.push(PreparedFileOutput {
            rel_path: "README.md".to_string(),
            bytes: readme.into_bytes(),
        });
    }

    if !custom_repo_paths.contains(".gitignore") {
        out.push(PreparedFileOutput {
            rel_path: ".gitignore".to_string(),
            bytes: b"node_modules/\ndocs/.vitepress/cache/\ndocs/.vitepress/dist/\n.DS_Store\n.seamind-publish-state.json\n".to_vec(),
        });
    }

    if !config.enable_site {
        return out;
    }

    // Build VitePress sidebar JSON (supports nested subfolder hierarchy)
    let sidebar_json_val = build_vitepress_sidebar_tree(sidebar_groups);
    let sidebar_json =
        serde_json::to_string_pretty(&sidebar_json_val).unwrap_or_else(|_| "[]".to_string());

    let first_link = sidebar_groups
        .values()
        .flat_map(|v| v.iter())
        .next()
        .map(|(_, l)| l.clone())
        .unwrap_or_else(|| "/".to_string());

    let base_path = if config
        .custom_domain
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some()
        || config
            .repo
            .eq_ignore_ascii_case(&format!("{}.github.io", config.owner))
    {
        "/".to_string()
    } else {
        format!("/{}/", config.repo.trim())
    };

    let package_json = json!({
        "name": sanitize_segment(&config.repo).to_ascii_lowercase(),
        "private": true,
        "type": "module",
        "scripts": {
            "docs:dev": "vitepress dev docs",
            "docs:build": "vitepress build docs",
            "docs:preview": "vitepress preview docs"
        },
        "devDependencies": {
            "vitepress": "^1.6.3",
            "markdown-it-mathjax3": "^4.3.2"
        }
    });
    out.push(PreparedFileOutput {
        rel_path: "package.json".to_string(),
        bytes: serde_json::to_string_pretty(&package_json)
            .unwrap_or_default()
            .into_bytes(),
    });

    let math_enabled = config.enable_math.unwrap_or(true);
    let search_enabled = config.enable_search.unwrap_or(true);
    let show_last_updated = config.show_last_updated.unwrap_or(true);
    let footer_line = config
        .footer_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            format!(
                "    footer: {{\n      message: {},\n    }},\n",
                serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
            )
        })
        .unwrap_or_default();
    let search_block = if search_enabled {
        "    search: {\n      provider: 'local',\n    },\n"
    } else {
        ""
    };

    let vitepress_config = format!(
        r#"import {{ defineConfig }} from 'vitepress';
import sidebar from './sidebar.generated.json';

export default defineConfig({{
  lang: 'zh-CN',
  title: {title_json},
  description: {desc_json},
  base: {base_json},
  cleanUrls: true,
  lastUpdated: {show_last_updated},
  ignoreDeadLinks: true,
  markdown: {{
    math: {math_enabled},
    lineNumbers: true,
  }},
  themeConfig: {{
    nav: [
      {{ text: '首页', link: '/' }},
      {{ text: '开始阅读', link: {first_link_json} }},
      {{ text: 'GitHub', link: 'https://github.com/{owner}/{repo}' }},
    ],
    sidebar,
{search_block}{footer_line}    outline: {{
      level: [2, 3],
      label: '本页目录',
    }},
    docFooter: {{
      prev: '上一篇',
      next: '下一篇',
    }},
    lastUpdatedText: '最近更新',
    returnToTopLabel: '回到顶部',
    socialLinks: [
      {{ icon: 'github', link: 'https://github.com/{owner}/{repo}' }},
    ],
  }},
}});
"#,
        title_json = serde_json::to_string(&title).unwrap_or_else(|_| "\"Seamind\"".into()),
        desc_json = serde_json::to_string(&desc).unwrap_or_else(|_| "\"\"".into()),
        base_json = serde_json::to_string(&base_path).unwrap_or_else(|_| "\"/\"".into()),
        first_link_json = serde_json::to_string(&first_link).unwrap_or_else(|_| "\"/\"".into()),
        owner = config.owner.trim(),
        repo = config.repo.trim(),
    );
    out.push(PreparedFileOutput {
        rel_path: "docs/.vitepress/config.mts".to_string(),
        bytes: vitepress_config.into_bytes(),
    });

    out.push(PreparedFileOutput {
        rel_path: "docs/.vitepress/sidebar.generated.json".to_string(),
        bytes: sidebar_json.into_bytes(),
    });

    out.push(PreparedFileOutput {
        rel_path: "docs/.vitepress/theme/index.ts".to_string(),
        bytes: b"import DefaultTheme from 'vitepress/theme';\nimport './custom.css';\n\nexport default DefaultTheme;\n".to_vec(),
    });

    let custom_css = render_vitepress_theme_css(config.site_theme.as_deref().unwrap_or("warm-paper"));
    out.push(PreparedFileOutput {
        rel_path: "docs/.vitepress/theme/custom.css".to_string(),
        bytes: custom_css.into_bytes(),
    });

    // Home page docs/index.md
    let hero_cta = config
        .hero_cta_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("开始阅读");
    let mut features_yaml = String::new();
    for (folder, items) in sidebar_groups.iter().take(6) {
        let link = items
            .first()
            .map(|(_, l)| l.as_str())
            .unwrap_or("/");
        features_yaml.push_str(&format!(
            "  - title: \"{}\"\n    details: \"共收录 {} 篇公开文档、实验本与代码\"\n    link: \"{}\"\n",
            yaml_escape(folder),
            items.len(),
            yaml_escape(link),
        ));
    }
    let home_md = format!(
        "---\nlayout: home\nhero:\n  name: \"{}\"\n  text: \"公开知识站\"\n  tagline: \"{}\"\n  actions:\n    - theme: brand\n      text: \"{}\"\n      link: \"{}\"\n    - theme: alt\n      text: GitHub 仓库\n      link: \"https://github.com/{}/{}\"\n{}\n---\n",
        yaml_escape(&title),
        yaml_escape(&desc),
        yaml_escape(hero_cta),
        yaml_escape(&first_link),
        config.owner.trim(),
        config.repo.trim(),
        if features_yaml.is_empty() {
            String::new()
        } else {
            format!("features:\n{features_yaml}")
        }
    );
    out.push(PreparedFileOutput {
        rel_path: "docs/index.md".to_string(),
        bytes: home_md.into_bytes(),
    });

    // GitHub Pages workflow (skipped when token lacks `workflow` scope and user chose content-only push)
    if include_workflow {
        let branch_name = if config.branch.trim().is_empty() {
            "main"
        } else {
            config.branch.trim()
        };
        let workflow = format!(
            r#"name: Deploy Seamind Knowledge Site

on:
  push:
    branches: [{branch_name}]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Setup Node
        uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Setup Pages
        uses: actions/configure-pages@v5
      - name: Install dependencies
        run: npm install --no-audit --no-fund
      - name: Build VitePress site
        run: npm run docs:build
      - name: Upload artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: docs/.vitepress/dist

  deploy:
    environment:
      name: github-pages
      url: ${{{{ steps.deployment.outputs.page_url }}}}
    needs: build
    runs-on: ubuntu-latest
    name: Deploy
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
"#
        );
        out.push(PreparedFileOutput {
            rel_path: ".github/workflows/deploy-site.yml".to_string(),
            bytes: workflow.into_bytes(),
        });
    }

    if let Some(domain) = config
        .custom_domain
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let clean_host = domain
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_end_matches('/');
        out.push(PreparedFileOutput {
            rel_path: "docs/public/CNAME".to_string(),
            bytes: format!("{clean_host}\n").into_bytes(),
        });
    }

    out
}

fn load_mirror_state(mirror_dir: &Path) -> MirrorPublishState {
    let p = mirror_dir.join(STATE_FILE_NAME);
    fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_mirror_state(mirror_dir: &Path, state: &MirrorPublishState) -> Result<(), String> {
    let p = mirror_dir.join(STATE_FILE_NAME);
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(p, text).map_err(|e| format!("保存发布状态失败：{e}"))
}

#[tauri::command]
pub async fn publish_create_or_bind_repo(
    repo_name: String,
    description: Option<String>,
    is_private: bool,
    mode: String,
) -> Result<PublishRepoBinding, String> {
    let (token, _) = run_blocking(|| {
        resolve_github_token()
            .ok_or_else(|| "尚未连接 GitHub 账号，请先在编辑器 GitHub 面板登录。".to_string())
    })
    .await?;

    let client = build_github_client()?;
    let trimmed = repo_name.trim().trim_end_matches(".git");
    if trimmed.is_empty() {
        return Err("请输入仓库名（或 owner/repo）。".to_string());
    }

    let resp = if mode == "bind" {
        let full = if trimmed.contains('/') {
            trimmed.to_string()
        } else {
            // Resolve current authenticated login
            let user_resp = client
                .get(format!("{GITHUB_API_BASE}/user"))
                .bearer_auth(&token)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
                .map_err(|e| format!("查询 GitHub 账号失败：{e}"))?;
            let user_val: Value = user_resp.json().await.unwrap_or(Value::Null);
            let login = user_val
                .get("login")
                .and_then(Value::as_str)
                .ok_or_else(|| "无法读取当前 GitHub 用户名。".to_string())?;
            format!("{login}/{trimmed}")
        };
        client
            .get(format!("{GITHUB_API_BASE}/repos/{full}"))
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("查询目标仓库失败：{e}"))?
    } else {
        let clean_name = trimmed
            .rsplit('/')
            .next()
            .unwrap_or(trimmed)
            .trim()
            .to_string();
        if clean_name.is_empty()
            || !clean_name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        {
            return Err("仓库名仅支持字母、数字、点、短横线或下划线。".to_string());
        }
        client
            .post(format!("{GITHUB_API_BASE}/user/repos"))
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .json(&json!({
                "name": clean_name,
                "description": description.unwrap_or_default().trim(),
                "private": is_private,
                "auto_init": false
            }))
            .send()
            .await
            .map_err(|e| format!("创建 GitHub 仓库失败：{e}"))?
    };

    let status = resp.status();
    let val: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = val
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("GitHub 请求失败");
        return Err(format!("GitHub 操作失败 ({status})：{msg}"));
    }

    let owner = val
        .get("owner")
        .and_then(|o| o.get("login"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let repo = val
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let full_name = val
        .get("full_name")
        .and_then(Value::as_str)
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{owner}/{repo}"));
    let html_url = val
        .get("html_url")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let clone_url = val
        .get("clone_url")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let default_branch = val
        .get("default_branch")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("main")
        .to_string();
    let repo_private = val
        .get("private")
        .and_then(Value::as_bool)
        .unwrap_or(is_private);

    let dummy_cfg = PublishSiteConfig {
        owner: owner.clone(),
        repo: repo.clone(),
        branch: default_branch.clone(),
        enable_site: true,
        site_title: repo.clone(),
        site_description: String::new(),
        author_name: owner.clone(),
        custom_domain: None,
        site_theme: None,
        hero_cta_text: None,
        footer_text: None,
        enable_math: Some(true),
        enable_search: Some(true),
        show_last_updated: Some(true),
    };

    Ok(PublishRepoBinding {
        owner,
        repo,
        full_name,
        html_url,
        clone_url,
        default_branch,
        is_private: repo_private,
        pages_url: compute_pages_url(&dummy_cfg),
    })
}

#[tauri::command]
pub async fn publish_preview_build(
    app: AppHandle,
    config: PublishSiteConfig,
    items: Vec<PublishExportItem>,
) -> Result<PublishPreviewResult, String> {
    run_blocking(move || {
        let prev_state = if !config.owner.trim().is_empty() && !config.repo.trim().is_empty() {
            resolve_mirror_dir(&app, &config.owner, &config.repo)
                .map(|d| load_mirror_state(&d))
                .unwrap_or_default()
        } else {
            MirrorPublishState::default()
        };

        let bundle = prepare_publish_bundle(&config, &items, &prev_state);
        let current_ids: HashSet<&str> = items.iter().map(|i| i.id.as_str()).collect();
        let removed_count = prev_state
            .item_hashes
            .keys()
            .filter(|k| !current_ids.contains(k.as_str()))
            .count();

        let mut added_count = 0usize;
        let mut modified_count = 0usize;
        let mut unchanged_count = 0usize;
        let mut missing_count = 0usize;
        for st in &bundle.item_statuses {
            match st.status.as_str() {
                "added" => added_count += 1,
                "modified" => modified_count += 1,
                "unchanged" => unchanged_count += 1,
                "missing" => missing_count += 1,
                _ => {}
            }
        }

        Ok(PublishPreviewResult {
            added_count,
            modified_count,
            removed_count,
            unchanged_count,
            missing_count,
            items: bundle.item_statuses,
            findings: bundle.findings,
            pages_url: compute_pages_url(&config),
        })
    })
    .await
}

#[derive(Debug, Clone)]
struct TokenScopeInfo {
    auth_source: String,
    login: Option<String>,
    scopes: Vec<String>,
    has_repo_scope: bool,
    has_workflow_scope: bool,
    is_fine_grained: bool,
    checked: bool,
}

impl Default for TokenScopeInfo {
    fn default() -> Self {
        Self {
            auth_source: "none".to_string(),
            login: None,
            scopes: Vec::new(),
            has_repo_scope: false,
            has_workflow_scope: false,
            is_fine_grained: false,
            checked: false,
        }
    }
}

async fn inspect_github_token_scopes(token: &str, source: &str) -> TokenScopeInfo {
    let is_fine_grained = token.starts_with("github_pat_");
    let mut info = TokenScopeInfo {
        auth_source: source.to_string(),
        login: None,
        scopes: Vec::new(),
        // Assume permissive if offline so git still attempts and surfaces exact transport errors.
        has_repo_scope: true,
        has_workflow_scope: true,
        is_fine_grained,
        checked: false,
    };

    let Ok(client) = build_github_client() else {
        return info;
    };
    let Ok(resp) = client
        .get(format!("{GITHUB_API_BASE}/user"))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    else {
        return info;
    };

    if !resp.status().is_success() {
        info.has_repo_scope = false;
        info.has_workflow_scope = false;
        info.checked = true;
        return info;
    }

    let raw_scopes = resp
        .headers()
        .get("x-oauth-scopes")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let scopes: Vec<String> = raw_scopes
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    if let Ok(val) = resp.json::<Value>().await {
        info.login = val
            .get("login")
            .and_then(Value::as_str)
            .map(|s| s.to_string());
    }

    info.checked = true;
    if !scopes.is_empty() {
        info.has_repo_scope = scopes.iter().any(|s| s == "repo" || s == "public_repo");
        info.has_workflow_scope = scopes.iter().any(|s| s == "workflow");
        info.scopes = scopes;
    } else if is_fine_grained {
        // Fine-grained PATs omit x-oauth-scopes; allow push and rely on server verification.
        info.has_repo_scope = true;
        info.has_workflow_scope = true;
    } else {
        // Classic token with empty scopes header
        info.has_repo_scope = false;
        info.has_workflow_scope = false;
    }
    info
}

/// Runs a git command against GitHub using transient Basic Auth while explicitly clearing
/// system/global credential helpers (e.g. Git Credential Manager on Windows) so stale cached
/// credentials never collide with the active Seamind / gh CLI token.
fn run_git_with_auth(dir: &Path, token: &str, args: &[&str]) -> Result<Output, String> {
    let basic_auth = BASE64.encode(format!("x-access-token:{token}"));
    let auth_cfg =
        format!("http.https://github.com/.extraheader=AUTHORIZATION: basic {basic_auth}");
    let mut full_args: Vec<&str> = Vec::with_capacity(args.len() + 6);
    full_args.push("-c");
    full_args.push("credential.helper=");
    full_args.push("-c");
    full_args.push("core.askPass=");
    full_args.push("-c");
    full_args.push(&auth_cfg);
    full_args.extend_from_slice(args);
    run_git_raw(dir, &full_args, None)
}

pub(crate) fn classify_git_push_error(stderr: &str) -> (&'static str, String) {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("without 'workflow' scope")
        || (lower.contains("workflow") && lower.contains("refusing to allow"))
    {
        return (
            "missing_workflow_scope",
            "GitHub 拒绝推送 `.github/workflows/deploy-site.yml`：当前登录令牌缺少 `workflow` 权限。可点击「一键补充 workflow 权限」，或点击「跳过 Workflow 仅推送内容」。".to_string(),
        );
    }
    if lower.contains("authentication failed")
        || lower.contains("could not read username")
        || lower.contains("invalid username or password")
        || lower.contains("permission to ")
        || lower.contains("requested url returned error: 403")
        || lower.contains("requested url returned error: 401")
    {
        return (
            "auth_failed",
            format!(
                "GitHub 鉴权失败或无该仓库写入权限，请确认令牌有效且具有 `repo` 权限。原始信息：{}",
                stderr.trim()
            ),
        );
    }
    if lower.contains("non-fast-forward")
        || lower.contains("fetch first")
        || lower.contains("stale info")
        || lower.contains("failed to push some refs")
    {
        return (
            "remote_diverged",
            format!(
                "远端分支与本地镜像历史分叉，请先执行「拉取并变基 (Pull)」或「重建干净镜像」后再推送。原始信息：{}",
                stderr.trim()
            ),
        );
    }
    if lower.contains("repository not found") {
        return (
            "repo_not_found",
            "未找到目标 GitHub 仓库或当前账号无权限访问，请确认仓库名正确或重新绑定。".to_string(),
        );
    }
    if lower.contains("could not resolve host")
        || lower.contains("failed to connect")
        || lower.contains("timed out")
        || lower.contains("connection was reset")
        || lower.contains("ssl")
        || lower.contains("tls")
        || lower.contains("schannel")
    {
        return (
            "network_error",
            format!(
                "连接 github.com 网络异常，请检查网络或系统/Git 代理设置。原始信息：{}",
                stderr.trim()
            ),
        );
    }
    let clean = stderr.trim();
    (
        "git_error",
        if clean.is_empty() {
            "Git 推送失败，请检查仓库权限或网络连接。".to_string()
        } else {
            clean.to_string()
        },
    )
}

fn unpushed_commits_touch_workflows(dir: &Path, branch: &str) -> bool {
    if !dir.join(".git").exists() {
        return false;
    }
    if run_git_text(dir, &["rev-parse", "--verify", "HEAD"]).is_err() {
        return false;
    }
    let remote_ref = format!("refs/remotes/origin/{branch}");
    let range = if run_git_text(dir, &["rev-parse", "--verify", &remote_ref]).is_ok() {
        format!("{remote_ref}..HEAD")
    } else {
        "HEAD".to_string()
    };
    run_git_text(
        dir,
        &["log", "--name-only", "--pretty=format:", &range, "--", ".github/workflows"],
    )
    .map(|out| !out.trim().is_empty())
    .unwrap_or(false)
}

fn reset_unpushed_workflow_commits(
    dir: &Path,
    branch: &str,
    steps: &mut Vec<PublishGitStep>,
) -> Result<(), String> {
    if !unpushed_commits_touch_workflows(dir, branch) {
        return Ok(());
    }
    let started = Instant::now();
    let remote_ref = format!("refs/remotes/origin/{branch}");
    if run_git_text(dir, &["rev-parse", "--verify", &remote_ref]).is_ok() {
        let reset = run_git_raw(dir, &["reset", "--soft", &remote_ref], None)?;
        if !reset.status.success() {
            let err = String::from_utf8_lossy(&reset.stderr).trim().to_string();
            return Err(format!("清理未推送的 workflow 历史失败：{err}"));
        }
    } else {
        // Remote branch does not exist yet: reset unborn HEAD cleanly so the next commit
        // is a fresh root commit with zero .github/workflows/* history.
        let _ = run_git_raw(dir, &["update-ref", "-d", "HEAD"], None);
        let _ = run_git_raw(dir, &["rm", "-rf", "--cached", "--ignore-unmatch", "."], None);
    }
    let wf_path = dir.join(".github").join("workflows").join("deploy-site.yml");
    let _ = fs::remove_file(wf_path);
    steps.push(PublishGitStep {
        id: "clean_workflow".to_string(),
        label: "清理卡住的 Workflow 历史".to_string(),
        command: "git reset (strip unpushed .github/workflows/*)".to_string(),
        status: "ok".to_string(),
        detail: "已从本地未推送历史中移除 `.github/workflows/deploy-site.yml`，避免无 workflow 权限时被 GitHub 拦截。".to_string(),
        duration_ms: started.elapsed().as_millis() as u64,
    });
    Ok(())
}

fn ensure_mirror_git_init(
    mirror_dir: &Path,
    owner: &str,
    repo: &str,
    branch: &str,
    author_name: &str,
    steps: &mut Vec<PublishGitStep>,
) -> Result<(), String> {
    let init_start = Instant::now();
    fs::create_dir_all(mirror_dir).map_err(|e| format!("创建本地发布镜像目录失败：{e}"))?;

    let was_initialized = mirror_dir.join(".git").exists();
    if !was_initialized {
        let init = run_git_raw(mirror_dir, &["init", "-b", branch], None)?;
        if !init.status.success() {
            let fallback = run_git_raw(mirror_dir, &["init"], None)?;
            if !fallback.status.success() {
                let err = String::from_utf8_lossy(&fallback.stderr).trim().to_string();
                steps.push(PublishGitStep {
                    id: "init".to_string(),
                    label: "初始化本地 Git 仓库".to_string(),
                    command: format!("git init -b {branch}"),
                    status: "error".to_string(),
                    detail: err.clone(),
                    duration_ms: init_start.elapsed().as_millis() as u64,
                });
                return Err(format!("初始化本地发布仓库失败：{err}"));
            }
            let _ = run_git_raw(mirror_dir, &["symbolic-ref", "HEAD", &format!("refs/heads/{branch}")], None);
        }
    } else {
        let cur_branch = run_git_text(mirror_dir, &["symbolic-ref", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        if cur_branch != branch {
            let has_head = run_git_text(mirror_dir, &["rev-parse", "--verify", "HEAD"]).is_ok();
            if has_head {
                let _ = run_git_raw(mirror_dir, &["checkout", "-B", branch], None);
            } else {
                let _ = run_git_raw(
                    mirror_dir,
                    &["symbolic-ref", "HEAD", &format!("refs/heads/{branch}")],
                    None,
                );
            }
        }
    }

    if run_git_text(mirror_dir, &["config", "user.name"]).is_err() {
        let author = if author_name.trim().is_empty() {
            owner
        } else {
            author_name.trim()
        };
        let _ = run_git_raw(mirror_dir, &["config", "user.name", author], None);
    }
    if run_git_text(mirror_dir, &["config", "user.email"]).is_err() {
        let email = format!("{owner}@users.noreply.github.com");
        let _ = run_git_raw(mirror_dir, &["config", "user.email", &email], None);
    }
    let resolved_name = run_git_text(mirror_dir, &["config", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| owner.to_string());
    let resolved_email = run_git_text(mirror_dir, &["config", "user.email"])
        .ok()
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| format!("{owner}@users.noreply.github.com"));

    steps.push(PublishGitStep {
        id: "init".to_string(),
        label: "初始化 Git 仓库与签名".to_string(),
        command: format!("git init -b {branch}"),
        status: "ok".to_string(),
        detail: if was_initialized {
            format!("本地镜像仓库已就绪（分支 {branch} · {resolved_name} <{resolved_email}>）")
        } else {
            format!("已新建本地镜像仓库（分支 {branch} · {resolved_name} <{resolved_email}>）")
        },
        duration_ms: init_start.elapsed().as_millis() as u64,
    });

    // Ensure .seamind-publish-state.json is ignored locally in .git/info/exclude so clean 1:1 repos
    // never need a generated .gitignore and never leak state files into GitHub commits.
    let exclude_path = mirror_dir.join(".git").join("info").join("exclude");
    if let Some(parent) = exclude_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let existing_exclude = fs::read_to_string(&exclude_path).unwrap_or_default();
    if !existing_exclude
        .lines()
        .any(|l| l.trim() == STATE_FILE_NAME)
    {
        let mut next_exclude = existing_exclude;
        if !next_exclude.is_empty() && !next_exclude.ends_with('\n') {
            next_exclude.push('\n');
        }
        next_exclude.push_str(STATE_FILE_NAME);
        next_exclude.push('\n');
        let _ = fs::write(&exclude_path, next_exclude);
    }

    let remote_start = Instant::now();
    let remote_url = format!("https://github.com/{owner}/{repo}.git");
    if run_git_text(mirror_dir, &["remote", "get-url", "origin"]).is_ok() {
        let _ = run_git_raw(mirror_dir, &["remote", "set-url", "origin", &remote_url], None);
    } else {
        let _ = run_git_raw(mirror_dir, &["remote", "add", "origin", &remote_url], None);
    }
    steps.push(PublishGitStep {
        id: "remote".to_string(),
        label: "配置远端 origin".to_string(),
        command: format!("git remote set-url origin {remote_url}"),
        status: "ok".to_string(),
        detail: format!("已指向 {remote_url}"),
        duration_ms: remote_start.elapsed().as_millis() as u64,
    });

    Ok(())
}

/// Fetches remote refs and aligns local branch onto `origin/<branch>` if remote has commits.
/// Returns `Ok(remote_exists)` or `Err((error_code, message))`.
fn fetch_and_align_remote(
    mirror_dir: &Path,
    token: &str,
    branch: &str,
    align_branch: bool,
    steps: &mut Vec<PublishGitStep>,
) -> Result<bool, (&'static str, String)> {
    let fetch_start = Instant::now();
    let fetch_out = run_git_with_auth(mirror_dir, token, &["fetch", "--prune", "origin"])
        .map_err(|e| ("git_error", e))?;

    if !fetch_out.status.success() {
        let stderr = String::from_utf8_lossy(&fetch_out.stderr).trim().to_string();
        let (code, friendly) = classify_git_push_error(&stderr);
        steps.push(PublishGitStep {
            id: "fetch".to_string(),
            label: "拉取远端分支状态".to_string(),
            command: "git fetch --prune origin".to_string(),
            status: "error".to_string(),
            detail: friendly.clone(),
            duration_ms: fetch_start.elapsed().as_millis() as u64,
        });
        return Err((code, friendly));
    }

    let remote_ref = format!("refs/remotes/origin/{branch}");
    let remote_exists = run_git_text(mirror_dir, &["rev-parse", "--verify", &remote_ref]).is_ok();
    let mut detail = if remote_exists {
        format!("已同步远端 origin/{branch} 引用")
    } else {
        format!("远端仓库尚无 {branch} 分支（全新空仓库，将进行首次初始化推送）")
    };

    if align_branch && remote_exists {
        let has_head = run_git_text(mirror_dir, &["rev-parse", "--verify", "HEAD"]).is_ok();
        if !has_head {
            // Fresh mirror pointing at an existing remote repo (e.g. initialized with README on GitHub):
            // attach HEAD directly to origin/<branch> so new publish commits fast-forward cleanly.
            let _ = run_git_raw(mirror_dir, &["reset", "--soft", &remote_ref], None);
            detail = format!("已衔接远端已有提交 origin/{branch}，将基于远端历史增量提交");
        } else {
            let behind = run_git_text(
                mirror_dir,
                &["rev-list", "--count", &format!("HEAD..{remote_ref}")],
            )
            .ok()
            .and_then(|s| s.trim().parse::<usize>().ok())
            .unwrap_or(0);
            if behind > 0 {
                let rebase = run_git_raw(mirror_dir, &["rebase", "--autostash", &remote_ref], None)
                    .map_err(|e| ("git_error", e))?;
                if rebase.status.success() {
                    detail = format!("远端领先 {behind} 个提交，已自动执行 rebase 对齐");
                } else {
                    let _ = run_git_raw(mirror_dir, &["rebase", "--abort"], None);
                    // Fallback: merge remote keeping local mirror's generated files
                    let merge = run_git_raw(
                        mirror_dir,
                        &[
                            "merge",
                            "--allow-unrelated-histories",
                            "-X",
                            "ours",
                            "--no-edit",
                            &remote_ref,
                        ],
                        None,
                    )
                    .map_err(|e| ("git_error", e))?;
                    if merge.status.success() {
                        detail = format!(
                            "远端领先 {behind} 个提交且存在冲突，已自动以发布镜像内容为主完成合并对齐"
                        );
                    } else {
                        let _ = run_git_raw(mirror_dir, &["merge", "--abort"], None);
                        let err = String::from_utf8_lossy(&merge.stderr).trim().to_string();
                        steps.push(PublishGitStep {
                            id: "fetch".to_string(),
                            label: "拉取并对齐远端分支".to_string(),
                            command: format!("git fetch origin && git rebase origin/{branch}"),
                            status: "error".to_string(),
                            detail: format!("自动合并远端失败：{err}"),
                            duration_ms: fetch_start.elapsed().as_millis() as u64,
                        });
                        return Err((
                            "remote_diverged",
                            format!("自动对齐远端 origin/{branch} 失败：{err}。可点击「重建干净镜像」重新同步。"),
                        ));
                    }
                }
            }
        }
    }

    steps.push(PublishGitStep {
        id: "fetch".to_string(),
        label: "拉取并对齐远端".to_string(),
        command: format!("git fetch --prune origin ({branch})"),
        status: "ok".to_string(),
        detail,
        duration_ms: fetch_start.elapsed().as_millis() as u64,
    });
    Ok(remote_exists)
}

fn prune_empty_parent_dirs(mirror_dir: &Path, deleted_file: &Path) {
    let mut cur = deleted_file.parent();
    while let Some(dir) = cur {
        if dir == mirror_dir || !dir.starts_with(mirror_dir) {
            break;
        }
        if dir
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n == ".git")
            .unwrap_or(false)
        {
            break;
        }
        if fs::remove_dir(dir).is_err() {
            break;
        }
        cur = dir.parent();
    }
}

fn write_bundle_and_stage(
    mirror_dir: &Path,
    config: &PublishSiteConfig,
    items: &[PublishExportItem],
    allow_warnings: bool,
    include_workflow: bool,
    steps: &mut Vec<PublishGitStep>,
) -> Result<(PreparedBundle, usize), (&'static str, String)> {
    let started = Instant::now();
    let prev_state = load_mirror_state(mirror_dir);
    let bundle = prepare_publish_bundle_with_options(config, items, &prev_state, include_workflow);

    if !allow_warnings && bundle.findings.iter().any(|f| f.severity == "secret") {
        let msg = "安全扫描检测到疑似 API 密钥或私钥，已阻止暂存与推送！请先清理敏感内容或在确认无风险后勾选放行。".to_string();
        steps.push(PublishGitStep {
            id: "stage".to_string(),
            label: "生成文件并暂存".to_string(),
            command: "generate + git add -A".to_string(),
            status: "error".to_string(),
            detail: msg.clone(),
            duration_ms: started.elapsed().as_millis() as u64,
        });
        return Err(("secret_blocked", msg));
    }

    let next_file_set: HashSet<String> =
        bundle.files.iter().map(|f| f.rel_path.clone()).collect();
    // Clean stale files from BOTH previous managed_files AND currently tracked git files
    // so switching from VitePress site mode to 1:1 Clean Repo mode removes docs/, raw/, package.json, .gitignore cleanly.
    let mut stale_candidates: HashSet<String> = prev_state.managed_files.iter().cloned().collect();
    if let Ok(tracked) = run_git_text(mirror_dir, &["ls-files"]) {
        for line in tracked.lines() {
            let clean = line.trim().trim_matches('"').replace('\\', "/");
            if !clean.is_empty() {
                stale_candidates.insert(clean);
            }
        }
    }
    for old_rel in stale_candidates {
        if !next_file_set.contains(&old_rel) {
            let target = mirror_dir.join(&old_rel);
            let _ = fs::remove_file(&target);
            prune_empty_parent_dirs(mirror_dir, &target);
        }
    }
    if !include_workflow {
        let wf_path = mirror_dir
            .join(".github")
            .join("workflows")
            .join("deploy-site.yml");
        let _ = fs::remove_file(&wf_path);
        prune_empty_parent_dirs(mirror_dir, &wf_path);
    }
    // Never track local mirror state file even when repo has no .gitignore
    let _ = run_git_raw(
        mirror_dir,
        &["rm", "--cached", "--ignore-unmatch", STATE_FILE_NAME],
        None,
    );

    for file in &bundle.files {
        let full = mirror_dir.join(&file.rel_path);
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| ("fs_error", format!("创建目录失败：{e}")))?;
        }
        fs::write(&full, &file.bytes)
            .map_err(|e| ("fs_error", format!("写入 {} 失败：{e}", file.rel_path)))?;
    }

    let add_res = run_git_raw(mirror_dir, &["add", "-A"], None).map_err(|e| ("git_error", e))?;
    if !add_res.status.success() {
        let err = String::from_utf8_lossy(&add_res.stderr).trim().to_string();
        steps.push(PublishGitStep {
            id: "stage".to_string(),
            label: "生成文件并暂存".to_string(),
            command: "git add -A".to_string(),
            status: "error".to_string(),
            detail: format!("暂存文件失败：{err}"),
            duration_ms: started.elapsed().as_millis() as u64,
        });
        return Err(("git_error", format!("暂存发布文件失败：{err}")));
    }

    let status_out = run_git_text(mirror_dir, &["status", "--porcelain"]).unwrap_or_default();
    let changed_count = status_out.lines().filter(|l| !l.trim().is_empty()).count();
    let wf_note = if !include_workflow && config.enable_site {
        "（已跳过 .github/workflows/deploy-site.yml）"
    } else {
        ""
    };
    steps.push(PublishGitStep {
        id: "stage".to_string(),
        label: "生成并暂存变更".to_string(),
        command: "git add -A".to_string(),
        status: "ok".to_string(),
        detail: format!(
            "已导出 {} 个发布文件，检测到 {} 项 Git 变更{}",
            bundle.files.len(),
            changed_count,
            wf_note
        ),
        duration_ms: started.elapsed().as_millis() as u64,
    });
    Ok((bundle, changed_count))
}

fn commit_staged_changes(
    mirror_dir: &Path,
    commit_message: Option<&str>,
    changed_count: usize,
    steps: &mut Vec<PublishGitStep>,
) -> Result<Option<String>, (&'static str, String)> {
    let started = Instant::now();
    if changed_count > 0 {
        let now_str = Local::now().format("%Y-%m-%d %H:%M").to_string();
        let msg = commit_message
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("publish: {now_str} ({changed_count} files)"));
        let commit_res =
            run_git_raw(mirror_dir, &["commit", "-m", &msg], None).map_err(|e| ("git_error", e))?;
        if !commit_res.status.success() {
            let err = String::from_utf8_lossy(&commit_res.stderr).trim().to_string();
            let out = String::from_utf8_lossy(&commit_res.stdout).trim().to_string();
            let combined = if err.is_empty() { out } else { err };
            steps.push(PublishGitStep {
                id: "commit".to_string(),
                label: "创建本地提交".to_string(),
                command: format!("git commit -m \"{msg}\""),
                status: "error".to_string(),
                detail: combined.clone(),
                duration_ms: started.elapsed().as_millis() as u64,
            });
            return Err(("git_error", format!("提交发布变更失败：{combined}")));
        }
        let hash = run_git_text(mirror_dir, &["rev-parse", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string());
        steps.push(PublishGitStep {
            id: "commit".to_string(),
            label: "创建本地提交".to_string(),
            command: format!("git commit -m \"{msg}\""),
            status: "ok".to_string(),
            detail: format!(
                "已提交 {}（{} 项变更）：{}",
                hash.as_deref().unwrap_or("HEAD"),
                changed_count,
                msg
            ),
            duration_ms: started.elapsed().as_millis() as u64,
        });
        Ok(hash)
    } else {
        let hash = run_git_text(mirror_dir, &["rev-parse", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string());
        steps.push(PublishGitStep {
            id: "commit".to_string(),
            label: "创建本地提交".to_string(),
            command: "git status --porcelain".to_string(),
            status: "skipped".to_string(),
            detail: match hash.as_deref() {
                Some(h) => format!("工作区无新改动，将直接检查并推送当前提交 {h}"),
                None => "工作区暂无待提交改动".to_string(),
            },
            duration_ms: started.elapsed().as_millis() as u64,
        });
        Ok(hash)
    }
}

fn push_mirror_to_origin(
    mirror_dir: &Path,
    token: &str,
    owner: &str,
    repo: &str,
    branch: &str,
    remote_exists: bool,
    steps: &mut Vec<PublishGitStep>,
) -> Result<(), (&'static str, String)> {
    let started = Instant::now();
    if run_git_text(mirror_dir, &["rev-parse", "--verify", "HEAD"]).is_err() {
        let msg = "本地镜像尚无任何提交，请先执行「生成并暂存」与「提交」。".to_string();
        steps.push(PublishGitStep {
            id: "push".to_string(),
            label: "推送至 GitHub 远端".to_string(),
            command: format!("git push -u origin {branch}"),
            status: "error".to_string(),
            detail: msg.clone(),
            duration_ms: started.elapsed().as_millis() as u64,
        });
        return Err(("no_commits", msg));
    }

    let push_res = run_git_with_auth(mirror_dir, token, &["push", "-u", "origin", branch])
        .map_err(|e| ("git_error", e))?;
    if push_res.status.success() {
        let stderr = String::from_utf8_lossy(&push_res.stderr).trim().to_string();
        steps.push(PublishGitStep {
            id: "push".to_string(),
            label: "推送至 GitHub 远端".to_string(),
            command: format!("git push -u origin {branch}"),
            status: "ok".to_string(),
            detail: if stderr.is_empty() {
                format!("已推送至 {owner}/{repo} ({branch})")
            } else {
                stderr
            },
            duration_ms: started.elapsed().as_millis() as u64,
        });
        return Ok(());
    }

    let first_err = String::from_utf8_lossy(&push_res.stderr).trim().to_string();
    let (code, friendly) = classify_git_push_error(&first_err);

    // Only retry with --force-with-lease when remote already exists and failure is non-fast-forward
    // (never force-retry auth / workflow scope / network failures).
    if remote_exists && code == "remote_diverged" {
        let lease_res = run_git_with_auth(
            mirror_dir,
            token,
            &["push", "-u", "origin", branch, "--force-with-lease"],
        )
        .map_err(|e| ("git_error", e))?;
        if lease_res.status.success() {
            steps.push(PublishGitStep {
                id: "push".to_string(),
                label: "推送至 GitHub 远端".to_string(),
                command: format!("git push -u origin {branch} --force-with-lease"),
                status: "ok".to_string(),
                detail: format!("已安全对齐并推送至 {owner}/{repo} ({branch})"),
                duration_ms: started.elapsed().as_millis() as u64,
            });
            return Ok(());
        }
        let lease_err = String::from_utf8_lossy(&lease_res.stderr).trim().to_string();
        let (lease_code, lease_friendly) = classify_git_push_error(&lease_err);
        steps.push(PublishGitStep {
            id: "push".to_string(),
            label: "推送至 GitHub 远端".to_string(),
            command: format!("git push -u origin {branch} --force-with-lease"),
            status: "error".to_string(),
            detail: lease_friendly.clone(),
            duration_ms: started.elapsed().as_millis() as u64,
        });
        return Err((lease_code, lease_friendly));
    }

    steps.push(PublishGitStep {
        id: "push".to_string(),
        label: "推送至 GitHub 远端".to_string(),
        command: format!("git push -u origin {branch}"),
        status: "error".to_string(),
        detail: friendly.clone(),
        duration_ms: started.elapsed().as_millis() as u64,
    });
    Err((code, friendly))
}

fn collect_local_mirror_state(
    mirror_dir: &Path,
    default_branch: &str,
    scope_info: &TokenScopeInfo,
) -> PublishGitRepoState {
    let git_version_out = Command::new("git").arg("--version").output().ok();
    let (git_installed, git_version) = match git_version_out {
        Some(o) if o.status.success() => (
            true,
            String::from_utf8_lossy(&o.stdout).trim().to_string(),
        ),
        _ => (false, "未检测到 git".to_string()),
    };

    let gh_installed = Command::new("gh")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    let can_refresh_gh_workflow =
        gh_installed && scope_info.auth_source == "gh_cli" && !scope_info.has_workflow_scope;

    let is_initialized = mirror_dir.join(".git").exists();
    let mut branch = if default_branch.trim().is_empty() {
        "main".to_string()
    } else {
        default_branch.trim().to_string()
    };
    let mut head_hash = None;
    let mut head_subject = None;
    let mut user_name = None;
    let mut user_email = None;
    let mut remote_url = None;
    let mut has_remote_tracking = false;
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let mut staged_files = Vec::new();
    let mut unstaged_files = Vec::new();
    let mut recent_commits = Vec::new();
    let mut local_unpushed_has_workflow = false;

    if git_installed && is_initialized {
        if let Ok(b) = run_git_text(mirror_dir, &["symbolic-ref", "--short", "HEAD"]) {
            let clean = b.trim();
            if !clean.is_empty() {
                branch = clean.to_string();
            }
        }
        head_hash = run_git_text(mirror_dir, &["rev-parse", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        head_subject = run_git_text(mirror_dir, &["log", "-1", "--pretty=format:%s"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        user_name = run_git_text(mirror_dir, &["config", "user.name"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        user_email = run_git_text(mirror_dir, &["config", "user.email"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        remote_url = run_git_text(mirror_dir, &["remote", "get-url", "origin"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let remote_ref = format!("refs/remotes/origin/{branch}");
        has_remote_tracking =
            run_git_text(mirror_dir, &["rev-parse", "--verify", &remote_ref]).is_ok();
        if head_hash.is_some() {
            if has_remote_tracking {
                if let Ok(counts) = run_git_text(
                    mirror_dir,
                    &["rev-list", "--left-right", "--count", &format!("HEAD...{remote_ref}")],
                ) {
                    let parts: Vec<&str> = counts.split_whitespace().collect();
                    if parts.len() == 2 {
                        ahead = parts[0].parse().unwrap_or(0);
                        behind = parts[1].parse().unwrap_or(0);
                    }
                }
            } else {
                ahead = run_git_text(mirror_dir, &["rev-list", "--count", "HEAD"])
                    .ok()
                    .and_then(|s| s.trim().parse().ok())
                    .unwrap_or(1);
            }
        }

        if let Ok(porcelain) = run_git_text(mirror_dir, &["status", "--porcelain"]) {
            for line in porcelain.lines() {
                if line.len() < 4 {
                    continue;
                }
                let bytes = line.as_bytes();
                let x = bytes[0] as char;
                let y = bytes[1] as char;
                let rel = line[3..].trim().trim_matches('"').to_string();
                if x == '?' && y == '?' {
                    unstaged_files.push(PublishGitStatusFile {
                        path: rel,
                        status: "?".to_string(),
                        staged: false,
                    });
                    continue;
                }
                if x != ' ' {
                    staged_files.push(PublishGitStatusFile {
                        path: rel.clone(),
                        status: x.to_string(),
                        staged: true,
                    });
                }
                if y != ' ' {
                    unstaged_files.push(PublishGitStatusFile {
                        path: rel,
                        status: y.to_string(),
                        staged: false,
                    });
                }
            }
        }

        // Collect set of unpushed commit hashes so commit log shows pushed/unpushed badges accurately
        let unpushed_set: HashSet<String> = if head_hash.is_some() {
            let range = if has_remote_tracking {
                format!("{remote_ref}..HEAD")
            } else {
                "HEAD".to_string()
            };
            run_git_text(mirror_dir, &["rev-list", &range])
                .unwrap_or_default()
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect()
        } else {
            HashSet::new()
        };

        if let Ok(log_out) = run_git_text(
            mirror_dir,
            &[
                "log",
                "-n",
                "12",
                "--date=format:%Y-%m-%d %H:%M",
                "--pretty=format:%H\x1f%h\x1f%s\x1f%an\x1f%ad",
            ],
        ) {
            for line in log_out.lines() {
                let cols: Vec<&str> = line.split('\x1f').collect();
                if cols.len() == 5 {
                    let full_hash = cols[0].to_string();
                    let pushed = !unpushed_set.contains(&full_hash);
                    recent_commits.push(PublishGitCommitEntry {
                        hash: full_hash,
                        short_hash: cols[1].to_string(),
                        subject: cols[2].to_string(),
                        author: cols[3].to_string(),
                        date: cols[4].to_string(),
                        pushed,
                    });
                }
            }
        }

        local_unpushed_has_workflow = unpushed_commits_touch_workflows(mirror_dir, &branch);
    }

    PublishGitRepoState {
        git_installed,
        git_version,
        mirror_dir: mirror_dir.to_string_lossy().to_string(),
        is_initialized,
        branch,
        head_hash,
        head_subject,
        user_name,
        user_email,
        remote_url,
        has_remote_tracking,
        ahead,
        behind,
        staged_files,
        unstaged_files,
        recent_commits,
        auth_source: scope_info.auth_source.clone(),
        auth_login: scope_info.login.clone(),
        token_scopes: scope_info.scopes.clone(),
        has_repo_scope: scope_info.has_repo_scope,
        has_workflow_scope: scope_info.has_workflow_scope,
        is_fine_grained_token: scope_info.is_fine_grained,
        can_refresh_gh_workflow,
        local_unpushed_has_workflow,
    }
}

#[tauri::command]
pub async fn publish_git_inspect(
    app: AppHandle,
    config: PublishSiteConfig,
) -> Result<PublishGitRepoState, String> {
    let owner = config.owner.trim().to_string();
    let repo = config.repo.trim().to_string();
    let branch = if config.branch.trim().is_empty() {
        "main".to_string()
    } else {
        config.branch.trim().to_string()
    };

    let token_pair = run_blocking(|| Ok::<_, String>(resolve_github_token())).await?;
    let scope_info = match token_pair {
        Some((tok, src)) => inspect_github_token_scopes(&tok, src).await,
        None => TokenScopeInfo::default(),
    };

    run_blocking(move || {
        let mirror_dir = if !owner.is_empty() && !repo.is_empty() {
            resolve_mirror_dir(&app, &owner, &repo)?
        } else {
            resolve_mirror_dir(&app, "unbound", "workspace")?
        };
        Ok(collect_local_mirror_state(&mirror_dir, &branch, &scope_info))
    })
    .await
}

#[tauri::command]
pub async fn publish_git_action(
    app: AppHandle,
    config: PublishSiteConfig,
    items: Vec<PublishExportItem>,
    action: String,
    commit_message: Option<String>,
    allow_warnings: Option<bool>,
    skip_workflow: Option<bool>,
) -> Result<PublishGitActionReport, String> {
    let act = action.trim().to_string();

    // Terminal action: grant workflow scope via interactive `gh auth refresh`
    if act == "grant_workflow_scope" {
        let started = Instant::now();
        run_blocking(move || {
            let gh_ok = Command::new("gh")
                .arg("--version")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if !gh_ok {
                return Err("本机未安装 GitHub CLI (`gh`)，请前往「自动同步与仓库」粘贴包含 `repo` + `workflow` 权限的 PAT。".to_string());
            }
            #[cfg(windows)]
            {
                Command::new("cmd")
                    .args([
                        "/c",
                        "start",
                        "GitHub CLI - 补充 workflow 权限",
                        "cmd",
                        "/k",
                        "echo 正在为 GitHub CLI 补充 workflow 权限，请按提示完成浏览器授权... && gh auth refresh -h github.com -s workflow && echo. && echo 授权完成后关闭此窗口，返回 Seamind 点击「刷新体检」或「同步并部署」。",
                    ])
                    .spawn()
                    .map_err(|e| format!("启动授权终端失败：{e}"))?;
            }
            #[cfg(not(windows))]
            {
                return Err("请在终端运行：gh auth refresh -h github.com -s workflow".to_string());
            }
            Ok(())
        })
        .await?;

        let state = publish_git_inspect(app, config).await.ok();
        return Ok(PublishGitActionReport {
            ok: true,
            action: act,
            message: "已打开 GitHub CLI 授权终端，请按提示在浏览器完成 workflow 权限确认后返回点击「刷新体检」。".to_string(),
            error_code: None,
            steps: vec![PublishGitStep {
                id: "auth".to_string(),
                label: "补充 workflow 权限".to_string(),
                command: "gh auth refresh -h github.com -s workflow".to_string(),
                status: "ok".to_string(),
                detail: "已弹出系统终端执行 gh auth refresh -h github.com -s workflow".to_string(),
                duration_ms: started.elapsed().as_millis() as u64,
            }],
            state,
        });
    }

    if config.owner.trim().is_empty() || config.repo.trim().is_empty() {
        return Err("请先创建或绑定目标 GitHub 仓库。".to_string());
    }

    let owner = config.owner.trim().to_string();
    let repo = config.repo.trim().to_string();
    let branch = if config.branch.trim().is_empty() {
        "main".to_string()
    } else {
        config.branch.trim().to_string()
    };

    if act == "open_mirror" {
        let dir = resolve_mirror_dir(&app, &owner, &repo)?;
        let dir_clone = dir.clone();
        run_blocking(move || {
            fs::create_dir_all(&dir_clone).map_err(|e| format!("创建目录失败：{e}"))?;
            #[cfg(windows)]
            {
                Command::new("explorer")
                    .arg(&dir_clone)
                    .spawn()
                    .map_err(|e| format!("打开文件夹失败：{e}"))?;
            }
            #[cfg(target_os = "macos")]
            {
                Command::new("open")
                    .arg(&dir_clone)
                    .spawn()
                    .map_err(|e| format!("打开文件夹失败：{e}"))?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                Command::new("xdg-open")
                    .arg(&dir_clone)
                    .spawn()
                    .map_err(|e| format!("打开文件夹失败：{e}"))?;
            }
            Ok(())
        })
        .await?;
        let state = publish_git_inspect(app, config).await.ok();
        return Ok(PublishGitActionReport {
            ok: true,
            action: act,
            message: format!("已打开本地镜像仓库目录：{}", dir.display()),
            error_code: None,
            steps: Vec::new(),
            state,
        });
    }

    let token_pair = run_blocking(|| Ok::<_, String>(resolve_github_token())).await?;
    let scope_info = match &token_pair {
        Some((tok, src)) => inspect_github_token_scopes(tok, src).await,
        None => TokenScopeInfo::default(),
    };
    let token_opt = token_pair.map(|(t, _)| t);

    let scope_for_state = scope_info.clone();
    let config_clone = config.clone();
    let act_clone = act.clone();
    let allow_warn = allow_warnings.unwrap_or(false);
    let skip_wf = skip_workflow.unwrap_or(false);

    let (ok, message, error_code, steps, state) = run_blocking(move || {
        let mirror_dir = resolve_mirror_dir(&app, &owner, &repo)?;
        let mut steps: Vec<PublishGitStep> = Vec::new();

        let result: Result<String, (&'static str, String)> = (|| match act_clone.as_str() {
            "init" => {
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                Ok(format!(
                    "本地镜像 Git 仓库已初始化并绑定 origin（{owner}/{repo} · {branch}）"
                ))
            }
            "fetch" => {
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                let tok = token_opt.as_deref().ok_or((
                    "auth_missing",
                    "尚未连接 GitHub 账号，请先完成登录。".to_string(),
                ))?;
                let remote_exists =
                    fetch_and_align_remote(&mirror_dir, tok, &branch, false, &mut steps)?;
                Ok(if remote_exists {
                    format!("已拉取远端 origin/{branch} 最新状态")
                } else {
                    format!("远端 {owner}/{repo} 当前为空仓库，可直接提交并首次推送")
                })
            }
            "pull" => {
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                let tok = token_opt.as_deref().ok_or((
                    "auth_missing",
                    "尚未连接 GitHub 账号，请先完成登录。".to_string(),
                ))?;
                let remote_exists =
                    fetch_and_align_remote(&mirror_dir, tok, &branch, true, &mut steps)?;
                Ok(if remote_exists {
                    format!("已完成远端 origin/{branch} 拉取与对齐")
                } else {
                    "远端仓库为空，无需合并".to_string()
                })
            }
            "stage" => {
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                let include_wf = config_clone.enable_site && !skip_wf;
                let (_bundle, changed) = write_bundle_and_stage(
                    &mirror_dir,
                    &config_clone,
                    &items,
                    allow_warn,
                    include_wf,
                    &mut steps,
                )?;
                Ok(format!("已生成发布文件并暂存（{changed} 项待提交变更）"))
            }
            "commit" => {
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                let status_out =
                    run_git_text(&mirror_dir, &["status", "--porcelain"]).unwrap_or_default();
                let changed = status_out.lines().filter(|l| !l.trim().is_empty()).count();
                if changed == 0 {
                    Ok("暂存区暂无待提交改动，可先点击「生成并暂存」。".to_string())
                } else {
                    let _ = run_git_raw(&mirror_dir, &["add", "-A"], None);
                    let hash = commit_staged_changes(
                        &mirror_dir,
                        commit_message.as_deref(),
                        changed,
                        &mut steps,
                    )?;
                    Ok(format!(
                        "已创建本地提交 {}",
                        hash.as_deref().unwrap_or("HEAD")
                    ))
                }
            }
            "push" => {
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                let tok = token_opt.as_deref().ok_or((
                    "auth_missing",
                    "尚未连接 GitHub 账号，请先完成登录。".to_string(),
                ))?;
                let remote_exists =
                    fetch_and_align_remote(&mirror_dir, tok, &branch, true, &mut steps)?;
                if skip_wf {
                    reset_unpushed_workflow_commits(&mirror_dir, &branch, &mut steps)
                        .map_err(|e| ("git_error", e))?;
                    let (_bundle, changed) = write_bundle_and_stage(
                        &mirror_dir,
                        &config_clone,
                        &items,
                        allow_warn,
                        false,
                        &mut steps,
                    )?;
                    let _ = commit_staged_changes(
                        &mirror_dir,
                        commit_message.as_deref(),
                        changed,
                        &mut steps,
                    )?;
                }
                push_mirror_to_origin(
                    &mirror_dir,
                    tok,
                    &owner,
                    &repo,
                    &branch,
                    remote_exists,
                    &mut steps,
                )?;
                Ok(format!("已成功推送至 {owner}/{repo} ({branch})"))
            }
            "reset_mirror" => {
                let started = Instant::now();
                if mirror_dir.exists() {
                    fs::remove_dir_all(&mirror_dir)
                        .map_err(|e| ("fs_error", format!("清理旧镜像目录失败：{e}")))?;
                }
                steps.push(PublishGitStep {
                    id: "reset".to_string(),
                    label: "清空本地旧镜像".to_string(),
                    command: "rm -rf <publish-mirror>".to_string(),
                    status: "ok".to_string(),
                    detail: "已移除旧的本地发布镜像与未推送历史（本地源文件完好无损）".to_string(),
                    duration_ms: started.elapsed().as_millis() as u64,
                });
                ensure_mirror_git_init(
                    &mirror_dir,
                    &owner,
                    &repo,
                    &branch,
                    &config_clone.author_name,
                    &mut steps,
                )
                .map_err(|e| ("git_error", e))?;
                if let Some(tok) = token_opt.as_deref() {
                    let _ = fetch_and_align_remote(&mirror_dir, tok, &branch, true, &mut steps);
                }
                Ok("已重建干净的本地发布镜像仓库，现在可以重新同步并推送。".to_string())
            }
            other => Err(("unknown_action", format!("不支持的 Git 操作：{other}"))),
        })();

        let next_state = collect_local_mirror_state(&mirror_dir, &branch, &scope_for_state);
        match result {
            Ok(msg) => Ok::<_, String>((true, msg, None, steps, Some(next_state))),
            Err((code, msg)) => Ok((false, msg, Some(code.to_string()), steps, Some(next_state))),
        }
    })
    .await?;

    Ok(PublishGitActionReport {
        ok,
        action: act,
        message,
        error_code,
        steps,
        state,
    })
}

#[tauri::command]
pub async fn publish_sync_now(
    app: AppHandle,
    config: PublishSiteConfig,
    items: Vec<PublishExportItem>,
    commit_message: Option<String>,
    allow_warnings: bool,
    skip_workflow: Option<bool>,
) -> Result<PublishSyncResult, String> {
    if config.owner.trim().is_empty() || config.repo.trim().is_empty() {
        return Err("请先创建或绑定目标 GitHub 仓库。".to_string());
    }

    let (token, auth_source) = run_blocking(|| {
        resolve_github_token()
            .ok_or_else(|| "尚未连接 GitHub 账号，请先完成登录。".to_string())
    })
    .await?;

    let owner = config.owner.trim().to_string();
    let repo = config.repo.trim().to_string();
    let branch = if config.branch.trim().is_empty() {
        "main".to_string()
    } else {
        config.branch.trim().to_string()
    };
    let pages_url = compute_pages_url(&config);
    let repo_url = format!("https://github.com/{owner}/{repo}");
    let enable_site = config.enable_site;
    let user_skip_workflow = skip_workflow.unwrap_or(false);

    // Stage 0: Inspect token scopes before pushing so missing `workflow` scope is caught clearly
    let auth_start = Instant::now();
    let scope_info = inspect_github_token_scopes(&token, auth_source).await;
    let mut pre_steps: Vec<PublishGitStep> = Vec::new();
    let missing_workflow_scope =
        enable_site && scope_info.checked && !scope_info.is_fine_grained && !scope_info.has_workflow_scope;

    let scopes_display = if scope_info.is_fine_grained {
        "Fine-Grained PAT".to_string()
    } else if scope_info.scopes.is_empty() {
        "未返回 scope".to_string()
    } else {
        scope_info.scopes.join(", ")
    };

    if missing_workflow_scope && !user_skip_workflow {
        let diag = format!(
            "当前 GitHub 令牌（{}，权限：{}）缺少 `workflow` 权限，GitHub 会拒绝推送 `.github/workflows/deploy-site.yml`。可点击「一键补充 workflow 权限」，或点击「跳过 Workflow 仅推送内容」先推送全部文档与代码。",
            scope_info.auth_source, scopes_display
        );
        pre_steps.push(PublishGitStep {
            id: "auth".to_string(),
            label: "校验 GitHub 令牌权限".to_string(),
            command: "GET https://api.github.com/user (X-OAuth-Scopes)".to_string(),
            status: "error".to_string(),
            detail: diag.clone(),
            duration_ms: auth_start.elapsed().as_millis() as u64,
        });
        return Ok(PublishSyncResult {
            pushed: false,
            commit_hash: None,
            changed_files: 0,
            repo_url,
            pages_url,
            pages_enabled: false,
            message: diag,
            synced_hashes: HashMap::new(),
            workflow_skipped: false,
            missing_workflow_scope: true,
            error_code: Some("missing_workflow_scope".to_string()),
            steps: pre_steps,
        });
    }

    let include_workflow = enable_site && !user_skip_workflow;
    let workflow_skipped = enable_site && user_skip_workflow;
    pre_steps.push(PublishGitStep {
        id: "auth".to_string(),
        label: "校验 GitHub 令牌权限".to_string(),
        command: "GET https://api.github.com/user".to_string(),
        status: if workflow_skipped { "warn" } else { "ok" }.to_string(),
        detail: if workflow_skipped {
            format!(
                "账号 {}（{} · {}）：按要求跳过 Actions Workflow，仅推送文档与代码",
                scope_info.login.as_deref().unwrap_or(&owner),
                scope_info.auth_source,
                scopes_display
            )
        } else {
            format!(
                "账号 {} 已验证（{} · {}）",
                scope_info.login.as_deref().unwrap_or(&owner),
                scope_info.auth_source,
                scopes_display
            )
        },
        duration_ms: auth_start.elapsed().as_millis() as u64,
    });

    let token_for_git = token.clone();
    let config_for_git = config.clone();
    let owner_git = owner.clone();
    let repo_git = repo.clone();
    let branch_git = branch.clone();

    let git_outcome = run_blocking(move || {
        let mut steps = pre_steps;
        let mirror_dir = resolve_mirror_dir(&app, &owner_git, &repo_git)?;

        // 1. Init repo + configure git user & remote origin
        if let Err(e) = ensure_mirror_git_init(
            &mirror_dir,
            &owner_git,
            &repo_git,
            &branch_git,
            &config_for_git.author_name,
            &mut steps,
        ) {
            return Ok((
                false,
                None,
                0usize,
                HashMap::new(),
                e,
                Some("git_error".to_string()),
                steps,
            ));
        }

        // 2. Fetch remote & align branch history (prevents non-fast-forward on existing repos)
        let remote_exists = match fetch_and_align_remote(
            &mirror_dir,
            &token_for_git,
            &branch_git,
            true,
            &mut steps,
        ) {
            Ok(exists) => exists,
            Err((code, msg)) => {
                return Ok((
                    false,
                    None,
                    0usize,
                    HashMap::new(),
                    msg,
                    Some(code.to_string()),
                    steps,
                ));
            }
        };

        // 3. If skipping workflow, strip any earlier unpushed local commit containing .github/workflows/*
        if !include_workflow {
            if let Err(e) = reset_unpushed_workflow_commits(&mirror_dir, &branch_git, &mut steps) {
                return Ok((
                    false,
                    None,
                    0usize,
                    HashMap::new(),
                    e,
                    Some("git_error".to_string()),
                    steps,
                ));
            }
        }

        // 4. Generate files + security scan + git add -A
        let (bundle, changed_count) = match write_bundle_and_stage(
            &mirror_dir,
            &config_for_git,
            &items,
            allow_warnings,
            include_workflow,
            &mut steps,
        ) {
            Ok(pair) => pair,
            Err((code, msg)) => {
                return Ok((
                    false,
                    None,
                    0usize,
                    HashMap::new(),
                    msg,
                    Some(code.to_string()),
                    steps,
                ));
            }
        };

        // 5. Commit staged changes
        let committed_hash = match commit_staged_changes(
            &mirror_dir,
            commit_message.as_deref(),
            changed_count,
            &mut steps,
        ) {
            Ok(h) => h,
            Err((code, msg)) => {
                return Ok((
                    false,
                    None,
                    changed_count,
                    HashMap::new(),
                    msg,
                    Some(code.to_string()),
                    steps,
                ));
            }
        };

        // 6. Push with isolated credential helper + transient Basic Auth
        if let Err((code, msg)) = push_mirror_to_origin(
            &mirror_dir,
            &token_for_git,
            &owner_git,
            &repo_git,
            &branch_git,
            remote_exists,
            &mut steps,
        ) {
            return Ok((
                false,
                committed_hash,
                changed_count,
                HashMap::new(),
                msg,
                Some(code.to_string()),
                steps,
            ));
        }

        let next_state = MirrorPublishState {
            item_hashes: bundle.item_hashes.clone(),
            managed_files: bundle.files.iter().map(|f| f.rel_path.clone()).collect(),
        };
        save_mirror_state(&mirror_dir, &next_state)?;

        let msg = if workflow_skipped {
            format!(
                "已推送 {changed_count} 项内容变更至 {owner_git}/{repo_git} ({branch_git})（已跳过 Actions Workflow）"
            )
        } else if changed_count == 0 {
            format!("远端 {owner_git}/{repo_git} ({branch_git}) 已同步至最新提交")
        } else {
            format!("已推送 {changed_count} 项变更至 {owner_git}/{repo_git} ({branch_git})")
        };
        Ok::<_, String>((
            true,
            committed_hash,
            changed_count,
            bundle.item_hashes,
            msg,
            None,
            steps,
        ))
    })
    .await?;

    let (pushed, commit_hash, changed_files, synced_hashes, git_msg, error_code, mut steps) =
        git_outcome;
    let failed_missing_wf =
        missing_workflow_scope || error_code.as_deref() == Some("missing_workflow_scope");

    // Stage 7: Automatically enable GitHub Pages with GitHub Actions workflow when enable_site && !workflow_skipped
    let mut pages_enabled = false;
    if enable_site && !workflow_skipped && pushed {
        let pages_start = Instant::now();
        if let Ok(client) = build_github_client() {
            let pages_endpoint = format!(
                "{GITHUB_API_BASE}/repos/{}/{}/pages",
                config.owner.trim(),
                config.repo.trim()
            );
            let res = client
                .post(&pages_endpoint)
                .bearer_auth(&token)
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .json(&json!({ "build_type": "workflow" }))
                .send()
                .await;
            if let Ok(r) = res {
                let code = r.status().as_u16();
                if code == 201 || code == 204 || code == 409 {
                    pages_enabled = true;
                } else {
                    let put_res = client
                        .put(&pages_endpoint)
                        .bearer_auth(&token)
                        .header("Accept", "application/vnd.github+json")
                        .header("X-GitHub-Api-Version", "2022-11-28")
                        .json(&json!({ "build_type": "workflow" }))
                        .send()
                        .await;
                    if let Ok(pr) = put_res {
                        pages_enabled = pr.status().is_success();
                    }
                }
            }
        }
        steps.push(PublishGitStep {
            id: "pages".to_string(),
            label: "触发 GitHub Pages 部署".to_string(),
            command: format!("POST /repos/{owner}/{repo}/pages (workflow)"),
            status: if pages_enabled { "ok" } else { "warn" }.to_string(),
            detail: if pages_enabled {
                format!("GitHub Pages 工作流已就绪：{pages_url}")
            } else {
                "代码已推送成功；若为私有仓库免费套餐或尚未开通 Pages，可在仓库 Settings → Pages 中查看".to_string()
            },
            duration_ms: pages_start.elapsed().as_millis() as u64,
        });
    } else if workflow_skipped && pushed {
        steps.push(PublishGitStep {
            id: "pages".to_string(),
            label: "GitHub Pages 自动部署".to_string(),
            command: "skipped (missing workflow scope)".to_string(),
            status: "skipped".to_string(),
            detail: "本次跳过 `.github/workflows/deploy-site.yml` 仅推送内容；补充 workflow 权限后再次同步即可自动部署站点".to_string(),
            duration_ms: 0,
        });
    }

    Ok(PublishSyncResult {
        pushed,
        commit_hash,
        changed_files,
        repo_url,
        pages_url,
        pages_enabled,
        message: git_msg,
        synced_hashes,
        workflow_skipped,
        missing_workflow_scope: failed_missing_wf,
        error_code,
        steps,
    })
}

const REPO_HEATMAP_QUERY: &str = r#"
query SeamindPublishRepoHeatmap($owner: String!, $repo: String!, $branch: String!, $since: GitTimestamp, $until: GitTimestamp, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    createdAt
    ref(qualifiedName: $branch) {
      target {
        ... on Commit {
          history(first: 100, since: $since, until: $until, after: $cursor) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              oid
              committedDate
            }
          }
        }
      }
    }
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: 100, since: $since, until: $until, after: $cursor) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              oid
              committedDate
            }
          }
        }
      }
    }
  }
}
"#;

fn parse_iso_to_local_date(raw: &str) -> Option<NaiveDate> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw.trim()) {
        return Some(dt.with_timezone(&Local).date_naive());
    }
    raw.trim()
        .get(..10)
        .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
}

pub(crate) fn build_repo_heatmap_calendar(
    owner: &str,
    repo: &str,
    branch: &str,
    commits_by_sha: &HashMap<String, NaiveDate>,
    selected_year: Option<i32>,
    today: NaiveDate,
    earliest_hint_year: Option<i32>,
    source: &str,
) -> PublishRepoHeatmap {
    let (range_start, range_end) = match selected_year {
        Some(y) => (
            NaiveDate::from_ymd_opt(y, 1, 1).unwrap_or(today - Duration::days(364)),
            NaiveDate::from_ymd_opt(y, 12, 31).unwrap_or(today),
        ),
        None => (today - Duration::days(364), today),
    };

    // Count daily commits strictly within [range_start, range_end] and discover active years
    let mut daily_counts: HashMap<NaiveDate, u32> = HashMap::new();
    let mut min_year = today.year();
    if let Some(hy) = earliest_hint_year {
        if hy >= 2008 && hy <= today.year() {
            min_year = min_year.min(hy);
        }
    }
    for &d in commits_by_sha.values() {
        if d.year() >= 2008 && d.year() <= today.year() {
            min_year = min_year.min(d.year());
        }
        if d >= range_start && d <= range_end {
            *daily_counts.entry(d).or_insert(0) += 1;
        }
    }

    let mut available_years: Vec<i32> = (min_year.max(today.year() - 5)..=today.year())
        .rev()
        .collect();
    if available_years.is_empty() {
        available_years.push(today.year());
    }

    // Align grid to Sunday..Saturday weeks just like GitHub's 53-week contribution calendar
    let start_offset = range_start.weekday().num_days_from_sunday() as i64;
    let grid_start = range_start - Duration::days(start_offset);
    let end_offset = (6 - range_end.weekday().num_days_from_sunday()) as i64;
    let grid_end = range_end + Duration::days(end_offset);

    let max_in_range: u32 = daily_counts.values().copied().max().unwrap_or(0);
    let mut weeks: Vec<Vec<IdeGitHubContributionDay>> = Vec::new();
    let mut flat_in_range: Vec<IdeGitHubContributionDay> = Vec::new();
    let mut cur_week: Vec<IdeGitHubContributionDay> = Vec::with_capacity(7);

    let mut cursor = grid_start;
    while cursor <= grid_end {
        let in_range = cursor >= range_start && cursor <= range_end;
        let count = if in_range {
            daily_counts.get(&cursor).copied().unwrap_or(0)
        } else {
            0
        };
        let level: u8 = if count == 0 {
            0
        } else if max_in_range <= 1 {
            4
        } else {
            let ratio = count as f64 / max_in_range as f64;
            if ratio <= 0.25 {
                1
            } else if ratio <= 0.50 {
                2
            } else if ratio <= 0.75 {
                3
            } else {
                4
            }
        };
        let weekday = cursor.weekday().num_days_from_sunday() as u8;
        let day = IdeGitHubContributionDay {
            date: cursor.format("%Y-%m-%d").to_string(),
            count,
            level,
            weekday,
        };
        if in_range && cursor <= today {
            flat_in_range.push(day.clone());
        }
        cur_week.push(day);
        if cur_week.len() == 7 {
            weeks.push(cur_week);
            cur_week = Vec::with_capacity(7);
        }
        cursor += Duration::days(1);
    }
    if !cur_week.is_empty() {
        weeks.push(cur_week);
    }

    let total_commits: u32 = daily_counts.values().sum();
    let (current_streak, longest_streak, active_days, max_daily, busiest_date) =
        compute_contribution_streaks(&flat_in_range);

    PublishRepoHeatmap {
        owner: owner.to_string(),
        repo: repo.to_string(),
        branch: branch.to_string(),
        total_commits,
        current_streak,
        longest_streak,
        active_days,
        max_daily,
        busiest_date,
        available_years,
        selected_year,
        weeks,
        source: source.to_string(),
    }
}

#[tauri::command]
pub async fn publish_repo_heatmap(
    app: AppHandle,
    config: PublishSiteConfig,
    year: Option<i32>,
) -> Result<PublishRepoHeatmap, String> {
    let owner = config.owner.trim().to_string();
    let repo = config.repo.trim().to_string();
    let branch = if config.branch.trim().is_empty() {
        "main".to_string()
    } else {
        config.branch.trim().to_string()
    };
    let today = Local::now().date_naive();

    if owner.is_empty() || repo.is_empty() {
        return Ok(build_repo_heatmap_calendar(
            "",
            "",
            &branch,
            &HashMap::new(),
            year,
            today,
            None,
            "empty",
        ));
    }

    let mut commits_by_sha: HashMap<String, NaiveDate> = HashMap::new();
    let mut earliest_hint_year: Option<i32> = None;
    let mut got_remote = false;
    let mut got_local = false;

    // 1. Fetch commits strictly for this single GitHub repository (owner/repo)
    let token_opt = run_blocking(|| Ok::<_, String>(resolve_github_token().map(|(t, _)| t)))
        .await
        .ok()
        .flatten();

    if let Some(token) = token_opt {
        if let Ok(client) = build_github_client() {
            let (since_iso, until_iso) = match year {
                Some(y) => (
                    format!("{y}-01-01T00:00:00Z"),
                    format!("{y}-12-31T23:59:59Z"),
                ),
                None => {
                    let from_d = today - Duration::days(370);
                    let to_d = today + Duration::days(1);
                    (
                        format!("{}T00:00:00Z", from_d.format("%Y-%m-%d")),
                        format!("{}T23:59:59Z", to_d.format("%Y-%m-%d")),
                    )
                }
            };
            let qualified_branch = if branch.starts_with("refs/") {
                branch.clone()
            } else {
                format!("refs/heads/{branch}")
            };

            let mut cursor: Option<String> = None;
            for _page in 0..10 {
                let payload = json!({
                    "query": REPO_HEATMAP_QUERY,
                    "variables": {
                        "owner": owner,
                        "repo": repo,
                        "branch": qualified_branch,
                        "since": since_iso,
                        "until": until_iso,
                        "cursor": cursor,
                    }
                });
                let Ok(resp) = client
                    .post("https://api.github.com/graphql")
                    .bearer_auth(&token)
                    .json(&payload)
                    .send()
                    .await
                else {
                    break;
                };
                if !resp.status().is_success() {
                    break;
                }
                let Ok(val) = resp.json::<Value>().await else {
                    break;
                };
                let Some(repo_node) = val.pointer("/data/repository") else {
                    break;
                };
                if repo_node.is_null() {
                    break;
                }
                got_remote = true;
                if earliest_hint_year.is_none() {
                    if let Some(created) = repo_node.get("createdAt").and_then(Value::as_str) {
                        if let Some(d) = parse_iso_to_local_date(created) {
                            earliest_hint_year = Some(d.year());
                        }
                    }
                }
                let history = repo_node
                    .pointer("/ref/target/history")
                    .filter(|v| !v.is_null())
                    .or_else(|| {
                        repo_node
                            .pointer("/defaultBranchRef/target/history")
                            .filter(|v| !v.is_null())
                    });
                let Some(hist) = history else {
                    break;
                };
                if let Some(nodes) = hist.get("nodes").and_then(Value::as_array) {
                    for node in nodes {
                        let oid = node.get("oid").and_then(Value::as_str);
                        let date_str = node.get("committedDate").and_then(Value::as_str);
                        if let (Some(sha), Some(ds)) = (oid, date_str) {
                            if let Some(d) = parse_iso_to_local_date(ds) {
                                commits_by_sha.insert(sha.to_string(), d);
                            }
                        }
                    }
                }
                let has_next = hist
                    .pointer("/pageInfo/hasNextPage")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if !has_next {
                    break;
                }
                cursor = hist
                    .pointer("/pageInfo/endCursor")
                    .and_then(Value::as_str)
                    .map(|s| s.to_string());
                if cursor.is_none() {
                    break;
                }
            }
        }
    }

    // 2. Merge local isolated publish mirror `git log` (deduped by SHA so newly pushed commits show immediately)
    let owner_local = owner.clone();
    let repo_local = repo.clone();
    let local_commits = run_blocking(move || {
        let mut out: Vec<(String, NaiveDate)> = Vec::new();
        let Ok(mirror_dir) = resolve_mirror_dir(&app, &owner_local, &repo_local) else {
            return Ok(out);
        };
        if !mirror_dir.join(".git").exists() {
            return Ok(out);
        }
        if let Ok(log_text) = run_git_text(&mirror_dir, &["log", "--all", "--format=%H\x1f%cI"]) {
            for line in log_text.lines() {
                let Some((sha, iso)) = line.split_once('\x1f') else {
                    continue;
                };
                if let Some(d) = parse_iso_to_local_date(iso) {
                    out.push((sha.trim().to_string(), d));
                }
            }
        }
        Ok::<_, String>(out)
    })
    .await
    .unwrap_or_default();

    if !local_commits.is_empty() {
        got_local = true;
        for (sha, d) in local_commits {
            commits_by_sha.entry(sha).or_insert(d);
        }
    }

    let source = match (got_remote, got_local) {
        (true, true) => "github+local",
        (true, false) => "github",
        (false, true) => "local",
        (false, false) => "empty",
    };

    Ok(build_repo_heatmap_calendar(
        &owner,
        &repo,
        &branch,
        &commits_by_sha,
        year,
        today,
        earliest_hint_year,
        source,
    ))
}

#[tauri::command]
pub async fn publish_get_pages_status(
    owner: String,
    repo: String,
) -> Result<PublishPagesStatus, String> {
    let clean_owner = owner.trim().to_string();
    let clean_repo = repo.trim().to_string();
    if clean_owner.is_empty() || clean_repo.is_empty() {
        return Err("尚未绑定 GitHub 仓库。".to_string());
    }
    let (token, _) = run_blocking(|| {
        resolve_github_token()
            .ok_or_else(|| "尚未连接 GitHub 账号。".to_string())
    })
    .await?;

    let client = build_github_client()?;
    let default_url = format!(
        "https://{}.github.io/{}/",
        clean_owner.to_ascii_lowercase(),
        clean_repo
    );

    let pages_resp = client
        .get(format!(
            "{GITHUB_API_BASE}/repos/{clean_owner}/{clean_repo}/pages"
        ))
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("查询 GitHub Pages 状态失败：{e}"))?;

    let pages_enabled = pages_resp.status().is_success();
    let pages_val: Value = if pages_enabled {
        pages_resp.json().await.unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let html_url = pages_val
        .get("html_url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or(default_url);

    // Check latest Actions workflow run for deploy-site.yml
    let runs_resp = client
        .get(format!(
            "{GITHUB_API_BASE}/repos/{clean_owner}/{clean_repo}/actions/workflows/deploy-site.yml/runs?per_page=1"
        ))
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await;

    let mut run_url: Option<String> = None;
    let mut updated_at: Option<String> = None;
    let mut status = if pages_enabled { "built" } else { "not_enabled" }.to_string();
    let mut message = if pages_enabled {
        "GitHub Pages 在线知识站已就绪".to_string()
    } else {
        "尚未开通 GitHub Pages，首次勾选「开启在线知识站」并推送后会自动开通".to_string()
    };

    if let Ok(r) = runs_resp {
        if r.status().is_success() {
            let val: Value = r.json().await.unwrap_or(Value::Null);
            if let Some(first) = val
                .get("workflow_runs")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
            {
                run_url = first
                    .get("html_url")
                    .and_then(Value::as_str)
                    .map(|s| s.to_string());
                updated_at = first
                    .get("updated_at")
                    .and_then(Value::as_str)
                    .map(|s| s.to_string());
                let run_status = first.get("status").and_then(Value::as_str).unwrap_or("");
                let conclusion = first
                    .get("conclusion")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if run_status == "queued" || run_status == "waiting" {
                    status = "queued".to_string();
                    message = "GitHub Actions 正在排队构建在线知识站…".to_string();
                } else if run_status == "in_progress" {
                    status = "building".to_string();
                    message = "GitHub Actions 正在构建并部署 VitePress 站点…".to_string();
                } else if conclusion == "success" {
                    status = "built".to_string();
                    message = "最新一次在线知识站部署成功".to_string();
                } else if conclusion == "failure" || conclusion == "cancelled" {
                    status = "errored".to_string();
                    message = format!("最近一次站点构建未通过（{conclusion}），点击查看 Actions 日志");
                }
            }
        }
    }

    Ok(PublishPagesStatus {
        enabled: pages_enabled,
        status,
        html_url,
        workflow_run_url: run_url,
        updated_at,
        message,
    })
}

pub(crate) fn render_vitepress_theme_css(theme_id: &str) -> String {
    let (bg, bg_soft, bg_alt, brand1, brand2, brand3, dark_bg, dark_soft, dark_brand) =
        match theme_id {
            "editorial-ink" => (
                "#ffffff", "#f6f6f5", "#f9f9f8", "#1f2328", "#374151", "#111827", "#111214",
                "#1a1c20", "#d4d4d8",
            ),
            "swiss-slate" => (
                "#fbfbfc", "#f1f3f5", "#f5f7f9", "#334155", "#1e293b", "#0f172a", "#12151a",
                "#1b2028", "#94a3b8",
            ),
            "forest-mint" => (
                "#f9faf8", "#eff3ee", "#f3f6f2", "#2f6b53", "#245440", "#1b4031", "#111715",
                "#1a231f", "#6ee7b7",
            ),
            _ => (
                // warm-paper (default)
                "#faf9f6", "#f2f0ea", "#f4f2ec", "#374151", "#1f2937", "#111827", "#151618",
                "#1e2024", "#d6d3d1",
            ),
        };
    format!(
        r#":root {{
  --vp-c-bg: {bg};
  --vp-c-bg-soft: {bg_soft};
  --vp-c-bg-alt: {bg_alt};
  --vp-c-brand-1: {brand1};
  --vp-c-brand-2: {brand2};
  --vp-c-brand-3: {brand3};
  --vp-font-family-base: 'SF Pro Display', 'Noto Sans SC', 'Source Han Sans SC', 'Microsoft YaHei UI', sans-serif;
  --vp-font-family-mono: 'JetBrains Mono', 'Cascadia Code', Consolas, monospace;
}}

.dark {{
  --vp-c-bg: {dark_bg};
  --vp-c-bg-soft: {dark_soft};
  --vp-c-bg-alt: {dark_bg};
  --vp-c-brand-1: {dark_brand};
  --vp-c-brand-2: {dark_brand};
}}
"#
    )
}

pub(crate) fn compute_line_diff(old_text: &str, new_text: &str) -> (usize, usize, bool, Vec<PublishDiffLine>) {
    let old_lines: Vec<&str> = if old_text.is_empty() {
        Vec::new()
    } else {
        old_text.lines().collect()
    };
    let new_lines: Vec<&str> = if new_text.is_empty() {
        Vec::new()
    } else {
        new_text.lines().collect()
    };

    // Guard DP memory for huge documents (> 700 lines) with prefix/suffix trim + bounded LCS
    let mut prefix = 0usize;
    let min_len = old_lines.len().min(new_lines.len());
    while prefix < min_len && old_lines[prefix] == new_lines[prefix] {
        prefix += 1;
    }
    let mut suffix = 0usize;
    while suffix < (min_len - prefix)
        && old_lines[old_lines.len() - 1 - suffix] == new_lines[new_lines.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let old_mid = &old_lines[prefix..old_lines.len() - suffix];
    let new_mid = &new_lines[prefix..new_lines.len() - suffix];

    let mut all: Vec<PublishDiffLine> = Vec::new();
    let mut additions = 0usize;
    let mut deletions = 0usize;

    for (i, line) in old_lines[..prefix].iter().enumerate() {
        all.push(PublishDiffLine {
            kind: "ctx".to_string(),
            old_line: Some(i + 1),
            new_line: Some(i + 1),
            text: (*line).to_string(),
        });
    }

    if old_mid.len() * new_mid.len() <= 220_000 {
        let m = old_mid.len();
        let n = new_mid.len();
        let mut dp = vec![vec![0u32; n + 1]; m + 1];
        for i in (0..m).rev() {
            for j in (0..n).rev() {
                if old_mid[i] == new_mid[j] {
                    dp[i][j] = dp[i + 1][j + 1] + 1;
                } else {
                    dp[i][j] = dp[i + 1][j].max(dp[i][j + 1]);
                }
            }
        }
        let mut i = 0usize;
        let mut j = 0usize;
        while i < m && j < n {
            if old_mid[i] == new_mid[j] {
                all.push(PublishDiffLine {
                    kind: "ctx".to_string(),
                    old_line: Some(prefix + i + 1),
                    new_line: Some(prefix + j + 1),
                    text: old_mid[i].to_string(),
                });
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                deletions += 1;
                all.push(PublishDiffLine {
                    kind: "del".to_string(),
                    old_line: Some(prefix + i + 1),
                    new_line: None,
                    text: old_mid[i].to_string(),
                });
                i += 1;
            } else {
                additions += 1;
                all.push(PublishDiffLine {
                    kind: "add".to_string(),
                    old_line: None,
                    new_line: Some(prefix + j + 1),
                    text: new_mid[j].to_string(),
                });
                j += 1;
            }
        }
        while i < m {
            deletions += 1;
            all.push(PublishDiffLine {
                kind: "del".to_string(),
                old_line: Some(prefix + i + 1),
                new_line: None,
                text: old_mid[i].to_string(),
            });
            i += 1;
        }
        while j < n {
            additions += 1;
            all.push(PublishDiffLine {
                kind: "add".to_string(),
                old_line: None,
                new_line: Some(prefix + j + 1),
                text: new_mid[j].to_string(),
            });
            j += 1;
        }
    } else {
        for (i, line) in old_mid.iter().enumerate() {
            deletions += 1;
            all.push(PublishDiffLine {
                kind: "del".to_string(),
                old_line: Some(prefix + i + 1),
                new_line: None,
                text: (*line).to_string(),
            });
        }
        for (j, line) in new_mid.iter().enumerate() {
            additions += 1;
            all.push(PublishDiffLine {
                kind: "add".to_string(),
                old_line: None,
                new_line: Some(prefix + j + 1),
                text: (*line).to_string(),
            });
        }
    }

    let old_tail_start = old_lines.len() - suffix;
    let new_tail_start = new_lines.len() - suffix;
    for k in 0..suffix {
        all.push(PublishDiffLine {
            kind: "ctx".to_string(),
            old_line: Some(old_tail_start + k + 1),
            new_line: Some(new_tail_start + k + 1),
            text: old_lines[old_tail_start + k].to_string(),
        });
    }

    let truncated = all.len() > 450;
    if truncated {
        all.truncate(450);
    }
    (additions, deletions, truncated, all)
}

#[tauri::command]
pub async fn publish_item_diff(
    app: AppHandle,
    config: PublishSiteConfig,
    items: Vec<PublishExportItem>,
    item_id: String,
) -> Result<PublishItemDiff, String> {
    run_blocking(move || {
        let mirror_dir = if !config.owner.trim().is_empty() && !config.repo.trim().is_empty() {
            resolve_mirror_dir(&app, &config.owner, &config.repo).ok()
        } else {
            None
        };
        let prev_state = mirror_dir
            .as_deref()
            .map(load_mirror_state)
            .unwrap_or_default();
        let bundle = prepare_publish_bundle(&config, &items, &prev_state);
        let item_st = bundle
            .item_statuses
            .iter()
            .find(|s| s.id == item_id)
            .ok_or_else(|| "未找到该发布条目。".to_string())?;

        let prev_text = mirror_dir.as_deref().and_then(|dir| {
            let spec = format!("HEAD:{}", item_st.target_doc_path);
            run_git_text(dir, &["show", &spec])
                .ok()
                .or_else(|| fs::read_to_string(dir.join(&item_st.target_doc_path)).ok())
        });

        let has_previous = prev_text.is_some();
        let next_text = bundle
            .emitted_texts
            .get(&item_id)
            .map(String::as_str)
            .unwrap_or(&item_st.preview_markdown);
        let (additions, deletions, truncated, lines) =
            compute_line_diff(prev_text.as_deref().unwrap_or(""), next_text);

        Ok(PublishItemDiff {
            item_id,
            target_path: item_st.target_doc_path.clone(),
            has_previous,
            additions,
            deletions,
            truncated,
            lines,
        })
    })
    .await
}

#[tauri::command]
pub async fn publish_read_source_preview(source_path: String) -> Result<String, String> {
    run_blocking(move || {
        let p = PathBuf::from(source_path.trim());
        if !p.is_file() {
            return Err("找不到源文件。".to_string());
        }
        let meta = fs::metadata(&p).map_err(|e| format!("读取文件信息失败：{e}"))?;
        if meta.len() > 512 * 1024 {
            let bytes = fs::read(&p).map_err(|e| format!("读取文件失败：{e}"))?;
            let slice = &bytes[..bytes.len().min(512 * 1024)];
            return Ok(format!(
                "{}\n\n…（文件较大，预览已截断至前 512 KB）",
                String::from_utf8_lossy(slice)
            ));
        }
        fs::read_to_string(&p).map_err(|e| format!("读取源文件失败：{e}"))
    })
    .await
}

#[tauri::command]
pub async fn publish_open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("仅支持打开 http/https 链接。".to_string());
    }
    run_blocking(move || {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            Command::new("cmd")
                .args(["/c", "start", "", &trimmed])
                .creation_flags(0x08000000)
                .spawn()
                .map_err(|e| format!("打开浏览器失败：{e}"))?;
        }
        #[cfg(target_os = "macos")]
        {
            Command::new("open")
                .arg(&trimmed)
                .spawn()
                .map_err(|e| format!("打开浏览器失败：{e}"))?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            Command::new("xdg-open")
                .arg(&trimmed)
                .spawn()
                .map_err(|e| format!("打开浏览器失败：{e}"))?;
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_secrets_and_local_paths() {
        let text = "API=ghp_1234567890abcdefghijklmnop\npath=C:\\Users\\alice\\secret.txt";
        let findings = scan_publish_secrets("id1", "demo.py", text);
        assert!(findings.iter().any(|f| f.severity == "secret" && f.rule == "GitHub Token"));
        assert!(findings.iter().any(|f| f.severity == "warning" && f.rule == "本机绝对路径"));
    }

    #[test]
    fn transforms_wikilinks_hiding_unpublished_targets_and_linking_published() {
        let mut map = HashMap::new();
        map.insert("transformer".to_string(), "/ml/transformer".to_string());
        let raw = "---\ntitle: Old\n---\nSee [[Transformer|注意力机制]] and [[Private Diary]].";
        let (out, assets) =
            transform_knowledge_markdown("abc123", "Attention", raw, None, None, &map);
        assert!(assets.is_empty());
        assert!(out.contains("title: \"Attention\""));
        assert!(out.contains("[注意力机制](/ml/transformer)"));
        assert!(out.contains("and Private Diary."));
        assert!(!out.contains("[[Private Diary]]"));
    }

    #[test]
    fn generates_vitepress_scaffold_with_sidebar_and_workflow() {
        let cfg = PublishSiteConfig {
            owner: "alice".to_string(),
            repo: "ml-garden".to_string(),
            branch: "main".to_string(),
            enable_site: true,
            site_title: "Alice 知识站".to_string(),
            site_description: "算法与机器学习笔记".to_string(),
            author_name: "Alice".to_string(),
            custom_domain: None,
            site_theme: Some("forest-mint".to_string()),
            hero_cta_text: Some("阅读文档".to_string()),
            footer_text: Some("Built with Seamind".to_string()),
            enable_math: Some(true),
            enable_search: Some(true),
            show_last_updated: Some(true),
        };
        let mut sidebar = BTreeMap::new();
        sidebar.insert(
            "机器学习".to_string(),
            vec![("Attention".to_string(), "/机器学习/attention".to_string())],
        );
        let mut readme = BTreeMap::new();
        readme.insert(
            "机器学习".to_string(),
            vec![(
                "Attention".to_string(),
                "knowledge".to_string(),
                "docs/机器学习/attention.md".to_string(),
                None,
            )],
        );
        let files = generate_repo_and_site_files(
            &cfg,
            "https://alice.github.io/ml-garden/",
            &sidebar,
            &readme,
            &HashSet::new(),
        );
        let paths: Vec<&str> = files.iter().map(|f| f.rel_path.as_str()).collect();
        assert!(paths.contains(&"README.md"));
        assert!(paths.contains(&"package.json"));
        assert!(paths.contains(&".github/workflows/deploy-site.yml"));
        assert!(paths.contains(&"docs/.vitepress/config.mts"));
        assert!(paths.contains(&"docs/.vitepress/sidebar.generated.json"));
        assert!(paths.contains(&"docs/index.md"));
        let css = files
            .iter()
            .find(|f| f.rel_path == "docs/.vitepress/theme/custom.css")
            .map(|f| String::from_utf8_lossy(&f.bytes).to_string())
            .unwrap();
        assert!(css.contains("#2f6b53"));
    }

    #[test]
    fn computes_unified_line_diff_accurately() {
        let old = "# Title\nline a\nline b\nend";
        let new = "# Title\nline a\nline b edited\nline c\nend";
        let (adds, dels, truncated, lines) = compute_line_diff(old, new);
        assert_eq!(adds, 2);
        assert_eq!(dels, 1);
        assert!(!truncated);
        assert!(lines.iter().any(|l| l.kind == "del" && l.text == "line b"));
        assert!(lines.iter().any(|l| l.kind == "add" && l.text == "line b edited"));
        assert!(lines.iter().any(|l| l.kind == "add" && l.text == "line c"));
    }

    #[test]
    fn custom_root_readme_overrides_generated_readme_and_supports_category_docs() {
        let cfg = PublishSiteConfig {
            owner: "alice".to_string(),
            repo: "data-analysis-practice".to_string(),
            branch: "main".to_string(),
            enable_site: true,
            site_title: "数据分析实战".to_string(),
            site_description: "实战项目".to_string(),
            author_name: "Alice".to_string(),
            custom_domain: None,
            site_theme: Some("warm-paper".to_string()),
            hero_cta_text: None,
            footer_text: None,
            enable_math: Some(true),
            enable_search: Some(true),
            show_last_updated: Some(true),
        };
        let items = vec![
            PublishExportItem {
                id: "custom-readme".to_string(),
                source_kind: "custom".to_string(),
                folder: "Python基本知识".to_string(),
                title: "README.md".to_string(),
                slug: "README".to_string(),
                source_path: None,
                source_root: None,
                language: Some("markdown".to_string()),
                custom_target_path: Some("README.md".to_string()),
                inline_markdown: Some("# 我的自定义首页\n\n完全自主编写。".to_string()),
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
            PublishExportItem {
                id: "custom-doc".to_string(),
                source_kind: "custom".to_string(),
                folder: "Python基本知识".to_string(),
                title: "环境配置.md".to_string(),
                slug: "环境配置".to_string(),
                source_path: None,
                source_root: None,
                language: Some("markdown".to_string()),
                custom_target_path: None,
                inline_markdown: Some("## 环境要求\n\nPython 3.11+".to_string()),
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
        ];

        let bundle = prepare_publish_bundle(&cfg, &items, &MirrorPublishState::default());
        let readmes: Vec<&PreparedFileOutput> = bundle
            .files
            .iter()
            .filter(|f| f.rel_path.eq_ignore_ascii_case("README.md"))
            .collect();
        assert_eq!(readmes.len(), 1);
        let readme_body = String::from_utf8_lossy(&readmes[0].bytes);
        assert!(readme_body.contains("我的自定义首页"));
        assert!(!readme_body.contains("自动同步生成"));

        let cat_doc = bundle
            .files
            .iter()
            .find(|f| f.rel_path == "docs/Python基本知识/环境配置.md")
            .expect("custom category doc must be emitted under docs/<folder>");
        let cat_body = String::from_utf8_lossy(&cat_doc.bytes);
        assert!(cat_body.contains("Python 3.11+"));
    }

    #[test]
    fn nested_subfolders_emit_nested_docs_and_hierarchical_vitepress_sidebar() {
        let cfg = PublishSiteConfig {
            owner: "alice".to_string(),
            repo: "data-analysis-practice".to_string(),
            branch: "main".to_string(),
            enable_site: true,
            site_title: "数据分析实战".to_string(),
            site_description: "嵌套目录测试".to_string(),
            author_name: "Alice".to_string(),
            custom_domain: None,
            site_theme: Some("warm-paper".to_string()),
            hero_cta_text: None,
            footer_text: None,
            enable_math: Some(true),
            enable_search: Some(true),
            show_last_updated: Some(true),
        };
        let items = vec![
            PublishExportItem {
                id: "week1-overview".to_string(),
                source_kind: "custom".to_string(),
                folder: "第一周基本数学知识".to_string(),
                title: "导学.md".to_string(),
                slug: "导学".to_string(),
                source_path: None,
                source_root: None,
                language: Some("markdown".to_string()),
                custom_target_path: None,
                inline_markdown: Some("# 导学".to_string()),
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
            PublishExportItem {
                id: "week1-linalg-vec".to_string(),
                source_kind: "custom".to_string(),
                folder: "第一周基本数学知识/线性代数".to_string(),
                title: "标量和向量.md".to_string(),
                slug: "标量和向量".to_string(),
                source_path: None,
                source_root: None,
                language: Some("markdown".to_string()),
                custom_target_path: None,
                inline_markdown: Some("# 标量和向量".to_string()),
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
        ];

        let bundle = prepare_publish_bundle(&cfg, &items, &MirrorPublishState::default());
        assert!(bundle
            .files
            .iter()
            .any(|f| f.rel_path == "docs/第一周基本数学知识/线性代数/标量和向量.md"));

        let sidebar_file = bundle
            .files
            .iter()
            .find(|f| f.rel_path == "docs/.vitepress/sidebar.generated.json")
            .expect("sidebar JSON must exist");
        let parsed: Value =
            serde_json::from_slice(&sidebar_file.bytes).expect("sidebar JSON must parse");
        let arr = parsed.as_array().expect("sidebar root is array");
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["text"], "第一周基本数学知识");
        let top_items = arr[0]["items"].as_array().expect("top group has items");
        assert_eq!(top_items.len(), 2);
        assert_eq!(top_items[0]["text"], "导学.md");
        assert_eq!(top_items[1]["text"], "线性代数");
        assert_eq!(top_items[1]["items"][0]["text"], "标量和向量.md");
    }

    #[test]
    fn classifies_missing_workflow_scope_and_common_git_push_errors() {
        let (code, msg) = classify_git_push_error(
            "! [remote rejected] main -> main (refusing to allow an OAuth App to create or update workflow `.github/workflows/deploy-site.yml` without `workflow` scope)",
        );
        assert_eq!(code, "missing_workflow_scope");
        assert!(msg.contains("workflow"));

        let (code2, _) = classify_git_push_error("fatal: Authentication failed for 'https://github.com/a/b.git/'");
        assert_eq!(code2, "auth_failed");

        let (code3, _) = classify_git_push_error("! [rejected] main -> main (fetch first)");
        assert_eq!(code3, "remote_diverged");

        let (code4, _) = classify_git_push_error("fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com");
        assert_eq!(code4, "network_error");
    }

    #[test]
    fn skipping_workflow_omits_github_actions_file_while_preserving_site_and_docs() {
        let cfg = PublishSiteConfig {
            owner: "alice".to_string(),
            repo: "data-analysis-practice".to_string(),
            branch: "main".to_string(),
            enable_site: true,
            site_title: "数据分析实战".to_string(),
            site_description: "无 workflow 权限回退测试".to_string(),
            author_name: "Alice".to_string(),
            custom_domain: None,
            site_theme: Some("warm-paper".to_string()),
            hero_cta_text: None,
            footer_text: None,
            enable_math: Some(true),
            enable_search: Some(true),
            show_last_updated: Some(true),
        };
        let files = generate_repo_and_site_files_with_options(
            &cfg,
            "https://alice.github.io/data-analysis-practice/",
            &BTreeMap::new(),
            &BTreeMap::new(),
            &HashSet::new(),
            false,
        );
        let paths: Vec<&str> = files.iter().map(|f| f.rel_path.as_str()).collect();
        assert!(paths.contains(&"README.md"));
        assert!(paths.contains(&"package.json"));
        assert!(paths.contains(&"docs/.vitepress/config.mts"));
        assert!(!paths.contains(&".github/workflows/deploy-site.yml"));
    }

    #[test]
    fn clean_repo_mode_emits_exact_one_to_one_tree_without_scaffolding() {
        let cfg = PublishSiteConfig {
            owner: "alice".to_string(),
            repo: "data-analysis-practice".to_string(),
            branch: "main".to_string(),
            enable_site: false,
            site_title: "数据分析实战".to_string(),
            site_description: "纯净仓库 1:1 测试".to_string(),
            author_name: "Alice".to_string(),
            custom_domain: None,
            site_theme: Some("warm-paper".to_string()),
            hero_cta_text: None,
            footer_text: None,
            enable_math: Some(true),
            enable_search: Some(true),
            show_last_updated: Some(true),
        };
        let items = vec![
            PublishExportItem {
                id: "readme".to_string(),
                source_kind: "custom".to_string(),
                folder: "Python基本知识".to_string(),
                title: "README.md".to_string(),
                slug: "README".to_string(),
                source_path: None,
                source_root: None,
                language: Some("markdown".to_string()),
                custom_target_path: Some("README.md".to_string()),
                inline_markdown: Some("# 数据分析实战\n".to_string()),
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
            PublishExportItem {
                id: "nb-vars".to_string(),
                source_kind: "jupyter".to_string(),
                folder: "Python基本知识".to_string(),
                title: "变量和数据类型.ipynb".to_string(),
                slug: "变量和数据类型.ipynb".to_string(),
                source_path: None,
                source_root: None,
                language: Some("python".to_string()),
                custom_target_path: None,
                inline_markdown: Some("# 变量和数据类型\n".to_string()),
                inline_ipynb_json: Some("{\"cells\":[],\"nbformat\":4}".to_string()),
                inline_assets: vec![],
            },
            PublishExportItem {
                id: "note-intro".to_string(),
                source_kind: "knowledge".to_string(),
                folder: "Python基本知识/子目录".to_string(),
                title: "导学.md".to_string(),
                slug: "导学".to_string(),
                source_path: None,
                source_root: None,
                language: Some("markdown".to_string()),
                custom_target_path: None,
                inline_markdown: Some("# 导学\n\n参考 [[变量和数据类型.ipynb]]。".to_string()),
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
        ];

        let bundle = prepare_publish_bundle_with_options(
            &cfg,
            &items,
            &MirrorPublishState::default(),
            false,
        );
        let paths: Vec<&str> = bundle.files.iter().map(|f| f.rel_path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                "README.md",
                "Python基本知识/变量和数据类型.ipynb",
                "Python基本知识/子目录/导学.md",
            ]
        );
        assert!(!paths.iter().any(|p| p.starts_with("docs/")
            || p.starts_with("raw/")
            || *p == "package.json"
            || *p == ".gitignore"
            || p.starts_with(".github/")));
        let note_body = String::from_utf8_lossy(
            &bundle
                .files
                .iter()
                .find(|f| f.rel_path == "Python基本知识/子目录/导学.md")
                .unwrap()
                .bytes,
        );
        assert!(!note_body.contains("lastUpdated: true"));
        assert!(note_body.contains("[变量和数据类型.ipynb](../变量和数据类型.ipynb)"));
    }

    #[test]
    fn builds_single_repo_heatmap_calendar_with_streaks_and_levels() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 26).unwrap();
        let mut commits = HashMap::new();
        commits.insert("sha1".to_string(), NaiveDate::from_ymd_opt(2026, 12, 26).unwrap());
        commits.insert("sha2".to_string(), NaiveDate::from_ymd_opt(2026, 12, 26).unwrap());
        commits.insert("sha3".to_string(), NaiveDate::from_ymd_opt(2026, 12, 26).unwrap());
        commits.insert("sha4".to_string(), NaiveDate::from_ymd_opt(2026, 12, 25).unwrap());
        commits.insert("sha5".to_string(), NaiveDate::from_ymd_opt(2025, 11, 10).unwrap());

        let hm = build_repo_heatmap_calendar(
            "alice",
            "data-analysis-practice",
            "main",
            &commits,
            None,
            today,
            Some(2025),
            "github+local",
        );
        // Only commits inside the rolling 365-day window [2025-12-27, 2026-12-26] are counted
        assert_eq!(hm.total_commits, 4);
        assert_eq!(hm.current_streak, 2);
        assert_eq!(hm.longest_streak, 2);
        assert_eq!(hm.active_days, 2);
        assert_eq!(hm.max_daily, 3);
        assert_eq!(hm.busiest_date.as_deref(), Some("2026-12-26"));
        assert_eq!(hm.available_years, vec![2026, 2025]);
        assert!(hm.weeks.len() >= 52 && hm.weeks.len() <= 54);
        let dec26 = hm
            .weeks
            .iter()
            .flatten()
            .find(|d| d.date == "2026-12-26")
            .unwrap();
        assert_eq!(dec26.count, 3);
        assert_eq!(dec26.level, 4);
    }

    #[test]
    fn imports_local_html_and_binary_files_verbatim() {
        let dir = std::env::temp_dir().join(format!(
            "seamind-publish-local-{}",
            std::process::id()
        ));
        let _ = fs::create_dir_all(&dir);
        let html_path = dir.join("viz.html");
        let bin_path = dir.join("chart.png");
        let html_body = "<!doctype html><html><body><h1>Demo</h1></body></html>";
        let png_bytes = vec![0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0xFF];
        fs::write(&html_path, html_body).unwrap();
        fs::write(&bin_path, &png_bytes).unwrap();

        let cfg = PublishSiteConfig {
            owner: "alice".to_string(),
            repo: "demos".to_string(),
            branch: "main".to_string(),
            enable_site: false,
            site_title: "Demos".to_string(),
            site_description: "HTML demos".to_string(),
            author_name: "Alice".to_string(),
            custom_domain: None,
            site_theme: None,
            hero_cta_text: None,
            footer_text: None,
            enable_math: None,
            enable_search: None,
            show_last_updated: None,
        };
        let items = vec![
            PublishExportItem {
                id: "html-root".to_string(),
                source_kind: "code".to_string(),
                folder: "网页演示".to_string(),
                title: "viz.html".to_string(),
                slug: "viz".to_string(),
                source_path: Some(html_path.to_string_lossy().to_string()),
                source_root: None,
                language: Some("html".to_string()),
                custom_target_path: Some("index.html".to_string()),
                inline_markdown: None,
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
            PublishExportItem {
                id: "bin-cat".to_string(),
                source_kind: "code".to_string(),
                folder: "网页演示".to_string(),
                title: "chart.png".to_string(),
                slug: "chart".to_string(),
                source_path: Some(bin_path.to_string_lossy().to_string()),
                source_root: None,
                language: Some("plaintext".to_string()),
                custom_target_path: None,
                inline_markdown: None,
                inline_ipynb_json: None,
                inline_assets: vec![],
            },
        ];

        let bundle = prepare_publish_bundle(&cfg, &items, &MirrorPublishState::default());
        let html_out = bundle.files.iter().find(|f| f.rel_path == "index.html").unwrap();
        assert_eq!(String::from_utf8_lossy(&html_out.bytes), html_body);
        let bin_out = bundle
            .files
            .iter()
            .find(|f| f.rel_path == "网页演示/chart.png")
            .unwrap();
        assert_eq!(bin_out.bytes, png_bytes);
        assert!(bundle.item_statuses.iter().all(|s| s.status != "missing"));

        let _ = fs::remove_dir_all(&dir);
    }
}
