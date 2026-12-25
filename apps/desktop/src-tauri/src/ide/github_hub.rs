use super::git_status::{run_git_raw, run_git_text};
use super::workspace_fs::{canonical_root, run_blocking};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;

const GITHUB_KEYRING_SERVICE: &str = "com.markmap.desktop";
const GITHUB_KEYRING_USER: &str = "github-personal-token";
const GITHUB_GRAPHQL_URL: &str = "https://api.github.com/graphql";
const GITHUB_REST_USER_REPOS_URL: &str = "https://api.github.com/user/repos";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubAuthStatus {
    pub authenticated: bool,
    /// "pat" | "gh_cli" | "env" | "none"
    pub source: String,
    pub has_saved_pat: bool,
    pub has_gh_cli: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubProfile {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: String,
    pub bio: Option<String>,
    pub html_url: String,
    pub company: Option<String>,
    pub location: Option<String>,
    pub followers: u64,
    pub following: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubContributionDay {
    pub date: String,
    pub count: u32,
    /// 0..=4 matching GitHub contribution intensity quartiles
    pub level: u8,
    pub weekday: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubContributions {
    pub total_contributions: u32,
    pub commit_contributions: u32,
    pub pr_contributions: u32,
    pub issue_contributions: u32,
    pub review_contributions: u32,
    pub restricted_contributions: u32,
    pub current_streak: u32,
    pub longest_streak: u32,
    pub active_days: u32,
    pub max_daily: u32,
    pub busiest_date: Option<String>,
    pub available_years: Vec<i32>,
    pub selected_year: Option<i32>,
    pub weeks: Vec<Vec<IdeGitHubContributionDay>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubLanguageStat {
    pub name: String,
    pub color: String,
    pub bytes: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubRepo {
    pub name: String,
    pub full_name: String,
    pub description: Option<String>,
    pub is_private: bool,
    pub is_fork: bool,
    pub is_archived: bool,
    pub html_url: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub default_branch: String,
    pub stars: u64,
    pub forks: u64,
    pub open_issues: u64,
    pub open_prs: u64,
    pub pushed_at: Option<String>,
    pub updated_at: Option<String>,
    pub disk_usage_kb: u64,
    pub primary_language: Option<String>,
    pub primary_language_color: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubOverview {
    pub auth_source: String,
    pub fetched_at_ms: u64,
    pub profile: IdeGitHubProfile,
    pub contributions: IdeGitHubContributions,
    pub total_repo_count: u64,
    pub public_repo_count: usize,
    pub private_repo_count: usize,
    pub total_stars: u64,
    pub languages: Vec<IdeGitHubLanguageStat>,
    pub repos: Vec<IdeGitHubRepo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubLocalRemote {
    pub owner: String,
    pub repo: String,
    pub full_name: String,
    pub remote_url: String,
    pub branch: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGitHubPublishResult {
    pub full_name: String,
    pub html_url: String,
    pub clone_url: String,
    pub pushed: bool,
    pub message: String,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(windows)]
fn github_pat_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(GITHUB_KEYRING_SERVICE, GITHUB_KEYRING_USER)
        .map_err(|_| "无法访问 Windows 凭据管理器。".to_string())
}

fn read_saved_pat() -> Option<String> {
    #[cfg(windows)]
    {
        github_pat_entry()
            .ok()
            .and_then(|entry| entry.get_password().ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }
    #[cfg(not(windows))]
    {
        None
    }
}

fn read_gh_cli_token() -> Option<String> {
    let mut cmd = Command::new("gh");
    cmd.args(["auth", "token"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let tok = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if tok.is_empty() {
        None
    } else {
        Some(tok)
    }
}

pub(crate) fn resolve_github_token() -> Option<(String, &'static str)> {
    if let Some(pat) = read_saved_pat() {
        return Some((pat, "pat"));
    }
    if let Some(gh) = read_gh_cli_token() {
        return Some((gh, "gh_cli"));
    }
    for env_key in ["GITHUB_TOKEN", "GH_TOKEN"] {
        if let Ok(val) = std::env::var(env_key) {
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                return Some((trimmed, "env"));
            }
        }
    }
    None
}

pub(crate) fn build_github_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .user_agent("seamind-desktop/0.1.9")
        .build()
        .map_err(|e| format!("初始化 GitHub 网络客户端失败：{e}"))
}

fn contribution_level_num(raw: &str) -> u8 {
    match raw {
        "FIRST_QUARTILE" => 1,
        "SECOND_QUARTILE" => 2,
        "THIRD_QUARTILE" => 3,
        "FOURTH_QUARTILE" => 4,
        _ => 0,
    }
}

pub(crate) fn compute_contribution_streaks(
    flat_days: &[IdeGitHubContributionDay],
) -> (u32, u32, u32, u32, Option<String>) {
    let mut longest = 0u32;
    let mut running = 0u32;
    let mut active_days = 0u32;
    let mut max_daily = 0u32;
    let mut busiest_date: Option<String> = None;

    for day in flat_days {
        if day.count > 0 {
            active_days += 1;
            running += 1;
            if running > longest {
                longest = running;
            }
            if day.count > max_daily {
                max_daily = day.count;
                busiest_date = Some(day.date.clone());
            }
        } else {
            running = 0;
        }
    }

    // Current streak: count backwards from latest day (allow today == 0 if yesterday > 0)
    let mut current = 0u32;
    if !flat_days.is_empty() {
        let mut idx = flat_days.len();
        if flat_days[idx - 1].count == 0 && idx >= 2 && flat_days[idx - 2].count > 0 {
            idx -= 1;
        }
        while idx > 0 {
            idx -= 1;
            if flat_days[idx].count > 0 {
                current += 1;
            } else {
                break;
            }
        }
    }

    (current, longest, active_days, max_daily, busiest_date)
}

pub(crate) fn parse_github_remote_url(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim().trim_end_matches('/');
    let rest = if let Some(r) = trimmed.strip_prefix("git@github.com:") {
        r
    } else if let Some(r) = trimmed.strip_prefix("ssh://git@github.com/") {
        r
    } else if let Some(pos) = trimmed.find("github.com/") {
        &trimmed[pos + "github.com/".len()..]
    } else {
        return None;
    };
    let clean = rest.trim_end_matches(".git");
    let mut parts = clean.split('/');
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    if owner.is_empty() || repo.is_empty() {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

pub(crate) fn aggregate_language_stats(
    buckets: HashMap<String, (String, u64)>,
) -> Vec<IdeGitHubLanguageStat> {
    let total: u64 = buckets.values().map(|(_, b)| *b).sum();
    if total == 0 {
        return Vec::new();
    }
    let mut items: Vec<IdeGitHubLanguageStat> = buckets
        .into_iter()
        .map(|(name, (color, bytes))| IdeGitHubLanguageStat {
            name,
            color,
            bytes,
            percent: ((bytes as f64 / total as f64) * 1000.0).round() / 10.0,
        })
        .collect();
    items.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.name.cmp(&b.name)));
    items.truncate(8);
    items
}

const OVERVIEW_QUERY: &str = r#"
query SeamindGitHubOverview($from: DateTime, $to: DateTime) {
  viewer {
    login
    name
    avatarUrl
    bio
    url
    company
    location
    createdAt
    followers { totalCount }
    following { totalCount }
    contributionsCollection(from: $from, to: $to) {
      contributionYears
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
            weekday
          }
        }
      }
    }
    repositories(first: 80, ownerAffiliations: [OWNER, COLLABORATOR], orderBy: { field: PUSHED_AT, direction: DESC }) {
      totalCount
      nodes {
        name
        nameWithOwner
        description
        isPrivate
        isFork
        isArchived
        url
        sshUrl
        defaultBranchRef { name }
        stargazerCount
        forkCount
        issues(states: OPEN) { totalCount }
        pullRequests(states: OPEN) { totalCount }
        pushedAt
        updatedAt
        diskUsage
        primaryLanguage { name color }
        languages(first: 6, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node { name color }
          }
        }
      }
    }
  }
}
"#;

#[tauri::command]
pub async fn ide_github_auth_status() -> Result<IdeGitHubAuthStatus, String> {
    run_blocking(|| {
        let has_saved_pat = read_saved_pat().is_some();
        let has_gh_cli = read_gh_cli_token().is_some();
        let resolved = resolve_github_token();
        Ok(IdeGitHubAuthStatus {
            authenticated: resolved.is_some(),
            source: resolved.map(|(_, s)| s).unwrap_or("none").to_string(),
            has_saved_pat,
            has_gh_cli,
        })
    })
    .await
}

#[tauri::command]
pub async fn ide_github_save_token(token: String) -> Result<IdeGitHubAuthStatus, String> {
    let trimmed = token.trim().to_string();
    if trimmed.len() < 12 || trimmed.len() > 256 {
        return Err("请输入有效的 GitHub Personal Access Token。".to_string());
    }
    #[cfg(windows)]
    {
        let tok_clone = trimmed.clone();
        run_blocking(move || {
            let entry = github_pat_entry()?;
            entry
                .set_password(&tok_clone)
                .map_err(|_| "保存 GitHub Token 到 Windows 凭据管理器失败。".to_string())?;
            Ok(())
        })
        .await?;
        return ide_github_auth_status().await;
    }
    #[cfg(not(windows))]
    {
        let _ = trimmed;
        Err("Token 安全存储目前仅支持 Windows，请使用 `gh auth login`。".to_string())
    }
}

#[tauri::command]
pub async fn ide_github_clear_token() -> Result<IdeGitHubAuthStatus, String> {
    #[cfg(windows)]
    {
        run_blocking(|| {
            let entry = github_pat_entry()?;
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => Err("清除已保存的 GitHub Token 失败。".to_string()),
            }
        })
        .await?;
    }
    ide_github_auth_status().await
}

#[tauri::command]
pub async fn ide_github_overview(year: Option<i32>) -> Result<IdeGitHubOverview, String> {
    let (token, auth_source) = run_blocking(|| {
        resolve_github_token().ok_or_else(|| {
            "尚未连接 GitHub 账号。请在终端运行 `gh auth login` 或在此填入 Personal Access Token。"
                .to_string()
        })
    })
    .await?;

    let mut variables = serde_json::Map::new();
    if let Some(y) = year {
        if !(2008..=2100).contains(&y) {
            return Err("年份超出有效范围。".to_string());
        }
        variables.insert("from".to_string(), json!(format!("{y}-01-01T00:00:00Z")));
        variables.insert("to".to_string(), json!(format!("{y}-12-31T23:59:59Z")));
    }

    let client = build_github_client()?;
    let resp = client
        .post(GITHUB_GRAPHQL_URL)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&json!({
            "query": OVERVIEW_QUERY,
            "variables": Value::Object(variables),
        }))
        .send()
        .await
        .map_err(|e| format!("连接 GitHub API 失败：{e}"))?;

    let status = resp.status();
    let payload: Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 GitHub API 响应失败：{e}"))?;

    if !status.is_success() {
        let msg = payload
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("GitHub 认证失败或接口受限");
        return Err(format!("GitHub API 错误 ({status})：{msg}"));
    }
    if let Some(errs) = payload.get("errors").and_then(Value::as_array) {
        if let Some(first) = errs.first() {
            let msg = first
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("GraphQL 查询失败");
            return Err(format!("GitHub GraphQL 错误：{msg}"));
        }
    }

    let viewer = payload
        .pointer("/data/viewer")
        .ok_or_else(|| "GitHub 响应中缺少 viewer 信息。".to_string())?;

    let str_opt = |v: &Value, key: &str| -> Option<String> {
        v.get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };

    let profile = IdeGitHubProfile {
        login: str_opt(viewer, "login").unwrap_or_else(|| "unknown".to_string()),
        name: str_opt(viewer, "name"),
        avatar_url: str_opt(viewer, "avatarUrl").unwrap_or_default(),
        bio: str_opt(viewer, "bio"),
        html_url: str_opt(viewer, "url").unwrap_or_else(|| "https://github.com".to_string()),
        company: str_opt(viewer, "company"),
        location: str_opt(viewer, "location"),
        followers: viewer
            .pointer("/followers/totalCount")
            .and_then(Value::as_u64)
            .unwrap_or(0),
        following: viewer
            .pointer("/following/totalCount")
            .and_then(Value::as_u64)
            .unwrap_or(0),
        created_at: str_opt(viewer, "createdAt").unwrap_or_default(),
    };

    let cc = viewer
        .get("contributionsCollection")
        .ok_or_else(|| "缺少贡献统计数据。".to_string())?;

    let available_years: Vec<i32> = cc
        .get("contributionYears")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_i64().map(|n| n as i32))
                .collect()
        })
        .unwrap_or_default();

    let mut weeks: Vec<Vec<IdeGitHubContributionDay>> = Vec::new();
    let mut flat_days: Vec<IdeGitHubContributionDay> = Vec::new();

    if let Some(week_arr) = cc
        .pointer("/contributionCalendar/weeks")
        .and_then(Value::as_array)
    {
        for w in week_arr {
            let mut week_days = Vec::new();
            if let Some(days) = w.get("contributionDays").and_then(Value::as_array) {
                for d in days {
                    let day = IdeGitHubContributionDay {
                        date: d
                            .get("date")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                        count: d
                            .get("contributionCount")
                            .and_then(Value::as_u64)
                            .unwrap_or(0) as u32,
                        level: contribution_level_num(
                            d.get("contributionLevel")
                                .and_then(Value::as_str)
                                .unwrap_or("NONE"),
                        ),
                        weekday: d.get("weekday").and_then(Value::as_u64).unwrap_or(0) as u8,
                    };
                    flat_days.push(day.clone());
                    week_days.push(day);
                }
            }
            if !week_days.is_empty() {
                weeks.push(week_days);
            }
        }
    }

    let (current_streak, longest_streak, active_days, max_daily, busiest_date) =
        compute_contribution_streaks(&flat_days);

    let contributions = IdeGitHubContributions {
        total_contributions: cc
            .pointer("/contributionCalendar/totalContributions")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        commit_contributions: cc
            .get("totalCommitContributions")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        pr_contributions: cc
            .get("totalPullRequestContributions")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        issue_contributions: cc
            .get("totalIssueContributions")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        review_contributions: cc
            .get("totalPullRequestReviewContributions")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        restricted_contributions: cc
            .get("restrictedContributionsCount")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        current_streak,
        longest_streak,
        active_days,
        max_daily,
        busiest_date,
        available_years,
        selected_year: year,
        weeks,
    };

    let total_repo_count = viewer
        .pointer("/repositories/totalCount")
        .and_then(Value::as_u64)
        .unwrap_or(0);

    let mut repos: Vec<IdeGitHubRepo> = Vec::new();
    let mut lang_buckets: HashMap<String, (String, u64)> = HashMap::new();
    let mut public_repo_count = 0usize;
    let mut private_repo_count = 0usize;
    let mut total_stars = 0u64;

    if let Some(nodes) = viewer
        .pointer("/repositories/nodes")
        .and_then(Value::as_array)
    {
        for r in nodes {
            let Some(name) = str_opt(r, "name") else {
                continue;
            };
            let full_name = str_opt(r, "nameWithOwner").unwrap_or_else(|| name.clone());
            let html_url = str_opt(r, "url")
                .unwrap_or_else(|| format!("https://github.com/{full_name}"));
            let clone_url = format!("{html_url}.git");
            let is_private = r.get("isPrivate").and_then(Value::as_bool).unwrap_or(false);
            let is_fork = r.get("isFork").and_then(Value::as_bool).unwrap_or(false);
            let stars = r.get("stargazerCount").and_then(Value::as_u64).unwrap_or(0);
            if is_private {
                private_repo_count += 1;
            } else {
                public_repo_count += 1;
            }
            total_stars += stars;

            // Aggregate non-fork repos for accurate personal language breakdown
            if !is_fork {
                if let Some(edges) = r.pointer("/languages/edges").and_then(Value::as_array) {
                    for edge in edges {
                        let size = edge.get("size").and_then(Value::as_u64).unwrap_or(0);
                        let lname = edge
                            .pointer("/node/name")
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let lcolor = edge
                            .pointer("/node/color")
                            .and_then(Value::as_str)
                            .unwrap_or("#64748b");
                        if size > 0 && !lname.is_empty() {
                            lang_buckets
                                .entry(lname.to_string())
                                .and_modify(|e| e.1 = e.1.saturating_add(size))
                                .or_insert_with(|| (lcolor.to_string(), size));
                        }
                    }
                }
            }

            repos.push(IdeGitHubRepo {
                name,
                full_name,
                description: str_opt(r, "description"),
                is_private,
                is_fork,
                is_archived: r.get("isArchived").and_then(Value::as_bool).unwrap_or(false),
                html_url,
                clone_url,
                ssh_url: str_opt(r, "sshUrl").unwrap_or_default(),
                default_branch: r
                    .pointer("/defaultBranchRef/name")
                    .and_then(Value::as_str)
                    .unwrap_or("main")
                    .to_string(),
                stars,
                forks: r.get("forkCount").and_then(Value::as_u64).unwrap_or(0),
                open_issues: r
                    .pointer("/issues/totalCount")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                open_prs: r
                    .pointer("/pullRequests/totalCount")
                    .and_then(Value::as_u64)
                    .unwrap_or(0),
                pushed_at: str_opt(r, "pushedAt"),
                updated_at: str_opt(r, "updatedAt"),
                disk_usage_kb: r.get("diskUsage").and_then(Value::as_u64).unwrap_or(0),
                primary_language: r
                    .pointer("/primaryLanguage/name")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                primary_language_color: r
                    .pointer("/primaryLanguage/color")
                    .and_then(Value::as_str)
                    .map(str::to_string),
            });
        }
    }

    let languages = aggregate_language_stats(lang_buckets);

    Ok(IdeGitHubOverview {
        auth_source: auth_source.to_string(),
        fetched_at_ms: now_ms(),
        profile,
        contributions,
        total_repo_count,
        public_repo_count,
        private_repo_count,
        total_stars,
        languages,
        repos,
    })
}

#[tauri::command]
pub async fn ide_github_local_remote(root: String) -> Result<Option<IdeGitHubLocalRemote>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let Ok(url) = run_git_text(&root_path, &["remote", "get-url", "origin"]) else {
            return Ok(None);
        };
        let remote_url = url.trim().to_string();
        let Some((owner, repo)) = parse_github_remote_url(&remote_url) else {
            return Ok(None);
        };
        let branch = run_git_text(&root_path, &["symbolic-ref", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        Ok(Some(IdeGitHubLocalRemote {
            full_name: format!("{owner}/{repo}"),
            owner,
            repo,
            remote_url,
            branch,
        }))
    })
    .await
}

#[tauri::command]
pub async fn ide_github_clone_repo(
    clone_url: String,
    parent_dir: String,
    folder_name: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let url = clone_url.trim();
        if !url.starts_with("https://github.com/") && !url.starts_with("git@github.com:") {
            return Err("仅支持克隆 github.com 仓库地址。".to_string());
        }
        let parent = PathBuf::from(parent_dir.trim());
        if !parent.is_dir() {
            return Err("目标父目录不存在。".to_string());
        }
        let default_name = parse_github_remote_url(url)
            .map(|(_, r)| r)
            .unwrap_or_else(|| "repo".to_string());
        let clean_folder = folder_name
            .as_deref()
            .map(str::trim)
            .filter(|s| {
                !s.is_empty()
                    && !s.contains('/')
                    && !s.contains('\\')
                    && !s.contains("..")
            })
            .unwrap_or(&default_name)
            .to_string();

        let target = parent.join(&clean_folder);
        if target.exists() {
            return Err(format!("目标目录已存在：{}", target.to_string_lossy()));
        }

        let mut cmd = Command::new("git");
        cmd.current_dir(&parent)
            .args(["clone", url, &clean_folder]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let out = cmd
            .output()
            .map_err(|e| format!("启动 git clone 失败：{e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "git clone 执行失败。".to_string()
            } else {
                err
            });
        }
        let resolved = target.canonicalize().unwrap_or(target);
        Ok(resolved
            .to_string_lossy()
            .trim_start_matches("\\\\?\\")
            .to_string())
    })
    .await
}

#[derive(Deserialize)]
struct CreatedRepoResponse {
    full_name: String,
    html_url: String,
    clone_url: String,
}

#[tauri::command]
pub async fn ide_github_publish_project(
    root: String,
    repo_name: String,
    description: Option<String>,
    is_private: bool,
) -> Result<IdeGitHubPublishResult, String> {
    let clean_name = repo_name.trim().to_string();
    if clean_name.is_empty()
        || clean_name.len() > 100
        || !clean_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("仓库名仅支持字母、数字、点、短横线或下划线。".to_string());
    }
    let root_path = run_blocking(move || canonical_root(&root)).await?;
    let (token, _) = run_blocking(|| {
        resolve_github_token()
            .ok_or_else(|| "尚未连接 GitHub 账号，请先完成登录。".to_string())
    })
    .await?;

    let client = build_github_client()?;
    let resp = client
        .post(GITHUB_REST_USER_REPOS_URL)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&json!({
            "name": clean_name,
            "description": description.unwrap_or_default().trim(),
            "private": is_private,
            "auto_init": false,
        }))
        .send()
        .await
        .map_err(|e| format!("创建远端仓库请求失败：{e}"))?;

    let status = resp.status();
    if !status.is_success() {
        let body: Value = resp.json().await.unwrap_or(Value::Null);
        let msg = body
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("创建仓库失败");
        return Err(format!("GitHub 创建仓库失败 ({status})：{msg}"));
    }

    let created: CreatedRepoResponse = resp
        .json()
        .await
        .map_err(|e| format!("解析创建结果失败：{e}"))?;

    let clone_url = created.clone_url.clone();
    let full_name = created.full_name.clone();
    let html_url = created.html_url.clone();

    let (pushed, message) = run_blocking(move || -> Result<(bool, String), String> {
        let git_dir = Path::new(&root_path).join(".git");
        if !git_dir.exists() {
            let init = run_git_raw(&root_path, &["init"], None)?;
            if !init.status.success() {
                return Err("本地初始化 git 仓库失败。".to_string());
            }
        }

        // Bind or update origin
        let has_origin = run_git_text(&root_path, &["remote", "get-url", "origin"]).is_ok();
        let remote_res = if has_origin {
            run_git_raw(&root_path, &["remote", "set-url", "origin", &clone_url], None)?
        } else {
            run_git_raw(&root_path, &["remote", "add", "origin", &clone_url], None)?
        };
        if !remote_res.status.success() {
            return Err("绑定 origin 远端地址失败。".to_string());
        }

        let has_head = run_git_text(&root_path, &["rev-parse", "--verify", "HEAD"]).is_ok();
        if !has_head {
            return Ok((
                false,
                format!("已创建 {full_name} 并绑定 origin；本地尚无提交记录，完成首次提交即可推送。"),
            ));
        }

        let branch = run_git_text(&root_path, &["symbolic-ref", "--short", "HEAD"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "main".to_string());

        let push = run_git_raw(&root_path, &["push", "-u", "origin", &branch], None)?;
        if push.status.success() {
            Ok((
                true,
                format!("已发布 {full_name} 并推送分支 {branch}"),
            ))
        } else {
            let err = String::from_utf8_lossy(&push.stderr).trim().to_string();
            Ok((
                false,
                format!(
                    "已创建 {full_name} 并绑定 origin，但自动推送未完成：{}",
                    if err.is_empty() { "请稍后手动推送" } else { &err }
                ),
            ))
        }
    })
    .await?;

    Ok(IdeGitHubPublishResult {
        full_name: created.full_name,
        html_url,
        clone_url: created.clone_url,
        pushed,
        message,
    })
}

#[tauri::command]
pub async fn ide_github_open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !trimmed.starts_with("https://github.com/") {
        return Err("仅支持打开 github.com 链接。".to_string());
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
    fn parses_https_and_ssh_github_remotes() {
        assert_eq!(
            parse_github_remote_url("https://github.com/ltm84532430-max/seamind.git"),
            Some(("ltm84532430-max".to_string(), "seamind".to_string()))
        );
        assert_eq!(
            parse_github_remote_url("git@github.com:owner/quant-lab.git"),
            Some(("owner".to_string(), "quant-lab".to_string()))
        );
        assert_eq!(
            parse_github_remote_url("https://gitlab.com/other/repo.git"),
            None
        );
    }

    #[test]
    fn computes_contribution_streaks_allowing_today_pending() {
        let mk = |date: &str, count: u32| IdeGitHubContributionDay {
            date: date.to_string(),
            count,
            level: if count > 0 { 2 } else { 0 },
            weekday: 1,
        };
        let days = vec![
            mk("2026-12-20", 2),
            mk("2026-12-21", 5),
            mk("2026-12-22", 0),
            mk("2026-12-23", 3),
            mk("2026-12-24", 9),
            mk("2026-12-25", 0),
        ];
        let (cur, longest, active, max_daily, busiest) = compute_contribution_streaks(&days);
        assert_eq!(cur, 2);
        assert_eq!(longest, 2);
        assert_eq!(active, 4);
        assert_eq!(max_daily, 9);
        assert_eq!(busiest.as_deref(), Some("2026-12-24"));
    }

    #[test]
    fn aggregates_and_ranks_language_percentages() {
        let mut map = HashMap::new();
        map.insert("Python".to_string(), ("#3572A5".to_string(), 600));
        map.insert("Rust".to_string(), ("#dea584".to_string(), 300));
        map.insert("TypeScript".to_string(), ("#3178c6".to_string(), 100));
        let stats = aggregate_language_stats(map);
        assert_eq!(stats.len(), 3);
        assert_eq!(stats[0].name, "Python");
        assert_eq!(stats[0].percent, 60.0);
        assert_eq!(stats[1].name, "Rust");
        assert_eq!(stats[1].percent, 30.0);
    }
}
