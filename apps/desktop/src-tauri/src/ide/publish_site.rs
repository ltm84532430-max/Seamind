use super::git_status::{run_git_raw, run_git_text};
use super::github_hub::{build_github_client, resolve_github_token};
use super::workspace_fs::run_blocking;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Local;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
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
    /// "knowledge" | "jupyter" | "code"
    pub source_kind: String,
    pub folder: String,
    pub title: String,
    pub slug: String,
    pub source_path: Option<String>,
    pub source_root: Option<String>,
    pub language: Option<String>,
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
pub struct PublishSyncResult {
    pub pushed: bool,
    pub commit_hash: Option<String>,
    pub changed_files: usize,
    pub repo_url: String,
    pub pages_url: String,
    pub pages_enabled: bool,
    pub message: String,
    pub synced_hashes: HashMap<String, String>,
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

pub(crate) struct PreparedFileOutput {
    rel_path: String,
    bytes: Vec<u8>,
}

struct PreparedBundle {
    files: Vec<PreparedFileOutput>,
    item_statuses: Vec<PublishItemPreviewStatus>,
    item_hashes: HashMap<String, String>,
    findings: Vec<PublishSecurityFinding>,
}

fn prepare_publish_bundle(
    config: &PublishSiteConfig,
    items: &[PublishExportItem],
    prev_state: &MirrorPublishState,
) -> PreparedBundle {
    let mut link_map: HashMap<String, String> = HashMap::new();
    let mut resolved_targets: Vec<(String, String, Option<String>)> = Vec::with_capacity(items.len());

    // Pass 1: assign deterministic target doc paths and populate wikilink map
    let mut used_doc_paths: HashSet<String> = HashSet::new();
    for item in items {
        let folder_rel = sanitize_folder_rel(&item.folder);
        let base_slug = sanitize_segment(if item.slug.trim().is_empty() {
            &item.title
        } else {
            &item.slug
        });
        let mut slug = base_slug.clone();
        let mut suffix = 2usize;
        let doc_rel = loop {
            let cand = if folder_rel.is_empty() {
                format!("docs/{slug}.md")
            } else {
                format!("docs/{folder_rel}/{slug}.md")
            };
            if used_doc_paths.insert(cand.clone()) {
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
            _ => None,
        };
        resolved_targets.push((doc_rel, web_route, raw_rel));
    }

    let mut files: Vec<PreparedFileOutput> = Vec::new();
    let mut item_statuses: Vec<PublishItemPreviewStatus> = Vec::new();
    let mut item_hashes: HashMap<String, String> = HashMap::new();
    let mut findings: Vec<PublishSecurityFinding> = Vec::new();
    let mut sidebar_groups: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    let mut readme_entries: BTreeMap<String, Vec<(String, String, String, Option<String>)>> =
        BTreeMap::new();

    // Pass 2: read sources, convert, scan secrets, collect assets
    for (idx, item) in items.iter().enumerate() {
        let (doc_rel, web_route, raw_rel) = &resolved_targets[idx];
        let folder_label = if item.folder.trim().is_empty() {
            "精选内容".to_string()
        } else {
            item.folder.trim().to_string()
        };

        let mut asset_count = 0usize;
        let mut missing = false;
        let mut rendered_md = String::new();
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
                    if !ipynb_text.is_empty() {
                        raw_bytes_opt = Some(ipynb_text.into_bytes());
                    }
                }
            }
            "code" => {
                let src_path = item.source_path.as_deref().map(Path::new);
                let code_opt = if let Some(p) = src_path {
                    fs::metadata(p)
                        .ok()
                        .filter(|m| m.len() <= MAX_SOURCE_READ_BYTES)
                        .and_then(|_| fs::read_to_string(p).ok())
                } else {
                    item.inline_markdown.clone()
                };
                match code_opt {
                    Some(code_text) => {
                        findings.extend(scan_publish_secrets(&item.id, &item.title, &code_text));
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
                        let fence = if code_text.contains("```") { "~~~~" } else { "```" };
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
                        raw_bytes_opt = Some(code_text.into_bytes());
                    }
                    None => {
                        missing = true;
                        rendered_md = format!(
                            "---\ntitle: \"{}\"\n---\n\n> 源码文件缺失或不可读。\n",
                            yaml_escape(&item.title)
                        );
                    }
                }
            }
            _ => {}
        }

        let mut hash_input = rendered_md.as_bytes().to_vec();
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
                bytes: rendered_md.as_bytes().to_vec(),
            });
            if let (Some(rrel), Some(rbytes)) = (raw_rel, raw_bytes_opt) {
                files.push(PreparedFileOutput {
                    rel_path: rrel.clone(),
                    bytes: rbytes,
                });
            }
            item_hashes.insert(item.id.clone(), content_hash.clone());
            sidebar_groups
                .entry(folder_label.clone())
                .or_default()
                .push((item.title.clone(), web_route.clone()));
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

    // Pass 3: Generate README.md and (if enable_site) VitePress scaffold + GitHub Actions workflow
    let pages_url = compute_pages_url(config);
    files.extend(generate_repo_and_site_files(
        config,
        &pages_url,
        &sidebar_groups,
        &readme_entries,
    ));

    PreparedBundle {
        files,
        item_statuses,
        item_hashes,
        findings,
    }
}

pub(crate) fn generate_repo_and_site_files(
    config: &PublishSiteConfig,
    pages_url: &str,
    sidebar_groups: &BTreeMap<String, Vec<(String, String)>>,
    readme_entries: &BTreeMap<String, Vec<(String, String, String, Option<String>)>>,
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

    // Root README.md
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

    out.push(PreparedFileOutput {
        rel_path: ".gitignore".to_string(),
        bytes: b"node_modules/\ndocs/.vitepress/cache/\ndocs/.vitepress/dist/\n.DS_Store\n.seamind-publish-state.json\n".to_vec(),
    });

    if !config.enable_site {
        return out;
    }

    // Build VitePress sidebar JSON
    let sidebar_json_val: Vec<Value> = sidebar_groups
        .iter()
        .map(|(folder, items)| {
            let children: Vec<Value> = items
                .iter()
                .map(|(t, link)| json!({ "text": t, "link": link }))
                .collect();
            json!({
                "text": folder,
                "collapsed": false,
                "items": children
            })
        })
        .collect();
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

    // GitHub Pages workflow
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

#[tauri::command]
pub async fn publish_sync_now(
    app: AppHandle,
    config: PublishSiteConfig,
    items: Vec<PublishExportItem>,
    commit_message: Option<String>,
    allow_warnings: bool,
) -> Result<PublishSyncResult, String> {
    if config.owner.trim().is_empty() || config.repo.trim().is_empty() {
        return Err("请先创建或绑定目标 GitHub 仓库。".to_string());
    }

    let (token, _) = run_blocking(|| {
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

    let token_for_git = token.clone();
    let config_for_git = config.clone();
    let (pushed, commit_hash, changed_files, synced_hashes, git_msg) = run_blocking(move || {
        let mirror_dir = resolve_mirror_dir(&app, &owner, &repo)?;
        fs::create_dir_all(&mirror_dir).map_err(|e| format!("创建本地发布镜像目录失败：{e}"))?;

        let prev_state = load_mirror_state(&mirror_dir);
        let bundle = prepare_publish_bundle(&config_for_git, &items, &prev_state);

        if !allow_warnings && bundle.findings.iter().any(|f| f.severity == "secret") {
            return Err(
                "安全扫描检测到疑似 API 密钥或私钥，已阻止推送！请先清理敏感内容或在确认无风险后强制推送。"
                    .to_string(),
            );
        }

        // Remove stale files managed in previous syncs that are no longer present
        let next_file_set: HashSet<String> =
            bundle.files.iter().map(|f| f.rel_path.clone()).collect();
        for old_rel in &prev_state.managed_files {
            if !next_file_set.contains(old_rel) {
                let target = mirror_dir.join(old_rel);
                let _ = fs::remove_file(target);
            }
        }

        // Write all generated files into the isolated mirror repo
        for file in &bundle.files {
            let full = mirror_dir.join(&file.rel_path);
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
            }
            fs::write(&full, &file.bytes)
                .map_err(|e| format!("写入 {} 失败：{e}", file.rel_path))?;
        }

        // Ensure git repo initialized & configured cleanly
        if !mirror_dir.join(".git").exists() {
            let init = run_git_raw(&mirror_dir, &["init", "-b", &branch], None)?;
            if !init.status.success() {
                let fallback = run_git_raw(&mirror_dir, &["init"], None)?;
                if !fallback.status.success() {
                    return Err("初始化本地发布仓库失败。".to_string());
                }
                let _ = run_git_raw(&mirror_dir, &["checkout", "-B", &branch], None);
            }
        } else {
            let _ = run_git_raw(&mirror_dir, &["checkout", "-B", &branch], None);
        }

        // Ensure git user.name & user.email exist inside mirror repo so commit never fails
        if run_git_text(&mirror_dir, &["config", "user.name"]).is_err() {
            let author = if config_for_git.author_name.trim().is_empty() {
                owner.as_str()
            } else {
                config_for_git.author_name.trim()
            };
            let _ = run_git_raw(&mirror_dir, &["config", "user.name", author], None);
        }
        if run_git_text(&mirror_dir, &["config", "user.email"]).is_err() {
            let email = format!("{owner}@users.noreply.github.com");
            let _ = run_git_raw(&mirror_dir, &["config", "user.email", &email], None);
        }

        let remote_url = format!("https://github.com/{owner}/{repo}.git");
        if run_git_text(&mirror_dir, &["remote", "get-url", "origin"]).is_ok() {
            let _ = run_git_raw(&mirror_dir, &["remote", "set-url", "origin", &remote_url], None);
        } else {
            let _ = run_git_raw(&mirror_dir, &["remote", "add", "origin", &remote_url], None);
        }

        let add_res = run_git_raw(&mirror_dir, &["add", "-A"], None)?;
        if !add_res.status.success() {
            return Err("暂存发布文件失败。".to_string());
        }

        let status_out = run_git_text(&mirror_dir, &["status", "--porcelain"]).unwrap_or_default();
        let changed_count = status_out.lines().filter(|l| !l.trim().is_empty()).count();

        if changed_count > 0 {
            let now_str = Local::now().format("%Y-%m-%d %H:%M").to_string();
            let msg = commit_message
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("publish: {now_str} ({changed_count} files)"));
            let commit_res = run_git_raw(&mirror_dir, &["commit", "-m", &msg], None)?;
            if !commit_res.status.success() {
                let err = String::from_utf8_lossy(&commit_res.stderr).trim().to_string();
                return Err(format!("提交发布变更失败：{err}"));
            }
        }
        let committed_hash: Option<String> =
            run_git_text(&mirror_dir, &["rev-parse", "--short", "HEAD"])
                .ok()
                .map(|s| s.trim().to_string());

        // Push using transient Basic Auth header (never writes PAT into .git/config)
        let basic_auth = BASE64.encode(format!("x-access-token:{token_for_git}"));
        let auth_cfg = format!("http.https://github.com/.extraheader=AUTHORIZATION: basic {basic_auth}");
        let push_res = run_git_raw(
            &mirror_dir,
            &["-c", &auth_cfg, "push", "-u", "origin", &branch, "--force-with-lease"],
            None,
        )?;
        let push_ok = if push_res.status.success() {
            true
        } else {
            // First push to empty or freshly created repo
            let first_push = run_git_raw(
                &mirror_dir,
                &["-c", &auth_cfg, "push", "-u", "origin", &branch],
                None,
            )?;
            if !first_push.status.success() {
                let err = String::from_utf8_lossy(&first_push.stderr).trim().to_string();
                return Err(format!(
                    "推送到远端 {owner}/{repo} 失败：{}",
                    if err.is_empty() { "请检查仓库权限或网络连接" } else { &err }
                ));
            }
            true
        };

        let next_state = MirrorPublishState {
            item_hashes: bundle.item_hashes.clone(),
            managed_files: bundle.files.iter().map(|f| f.rel_path.clone()).collect(),
        };
        save_mirror_state(&mirror_dir, &next_state)?;

        let msg = if changed_count == 0 {
            format!("远端 {owner}/{repo} 已是最新状态（已同步校验）")
        } else {
            format!("已推送 {changed_count} 项变更至 {owner}/{repo} ({branch})")
        };
        Ok((push_ok, committed_hash, changed_count, bundle.item_hashes, msg))
    })
    .await?;

    // Automatically enable GitHub Pages with GitHub Actions workflow when enable_site is true
    let mut pages_enabled = false;
    if enable_site && pushed {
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
                    // Try PUT to switch existing Pages repo to workflow mode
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
    })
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
        let (additions, deletions, truncated, lines) = compute_line_diff(
            prev_text.as_deref().unwrap_or(""),
            &item_st.preview_markdown,
        );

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
}
