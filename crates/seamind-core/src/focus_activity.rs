//! Local SQLite storage and classifiers for Focus Mode sessions, annual Focus Heatmap,
//! Focus Lock whitelist (Option B), and ActivityWatch/Tai-inspired PC app & website usage.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub const SCHEMA_V3: &str = r#"
CREATE TABLE IF NOT EXISTS focus_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    time_log_id TEXT REFERENCES time_logs(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('stopwatch', 'pomodoro', 'flowtime', 'free')),
    lock_mode TEXT NOT NULL DEFAULT 'off' CHECK(lock_mode IN ('off', 'gentle', 'strict')),
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK(duration_seconds > 0),
    date_key TEXT NOT NULL,
    distraction_count INTEGER NOT NULL DEFAULT 0,
    note TEXT
);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_date ON focus_sessions(date_key, started_at);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_timelog ON focus_sessions(time_log_id);

CREATE TABLE IF NOT EXISTS focus_whitelist (
    process_name TEXT PRIMARY KEY NOT NULL,
    display_name TEXT NOT NULL,
    added_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_app_daily (
    date_key TEXT NOT NULL,
    process_name TEXT NOT NULL,
    app_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    focus_duration_seconds INTEGER NOT NULL DEFAULT 0,
    switch_count INTEGER NOT NULL DEFAULT 0,
    last_title TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(date_key, process_name)
);
CREATE INDEX IF NOT EXISTS idx_activity_app_daily_date ON activity_app_daily(date_key, duration_seconds DESC);

CREATE TABLE IF NOT EXISTS activity_web_daily (
    date_key TEXT NOT NULL,
    domain TEXT NOT NULL,
    site_title TEXT,
    browser TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    focus_duration_seconds INTEGER NOT NULL DEFAULT 0,
    visit_count INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(date_key, domain)
);
CREATE INDEX IF NOT EXISTS idx_activity_web_daily_date ON activity_web_daily(date_key, duration_seconds DESC);

CREATE TABLE IF NOT EXISTS activity_hourly_daily (
    date_key TEXT NOT NULL,
    hour INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23),
    active_seconds INTEGER NOT NULL DEFAULT 0,
    focus_seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(date_key, hour)
);

CREATE TABLE IF NOT EXISTS activity_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
);
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusSessionInput {
    pub task_id: Option<String>,
    pub time_log_id: Option<String>,
    pub title: String,
    pub mode: String,
    pub lock_mode: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub duration_seconds: i64,
    pub date_key: String,
    #[serde(default)]
    pub distraction_count: i64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusSessionRecord {
    pub id: String,
    pub task_id: Option<String>,
    pub time_log_id: Option<String>,
    pub title: String,
    pub mode: String,
    pub lock_mode: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub duration_seconds: i64,
    pub date_key: String,
    pub distraction_count: i64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusHeatmapDay {
    pub date_key: String,
    pub duration_seconds: i64,
    pub session_count: usize,
    pub distraction_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusHeatmapEntry {
    pub id: String,
    pub task_id: Option<String>,
    pub title: String,
    pub mode: String,
    pub lock_mode: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub duration_seconds: i64,
    pub date_key: String,
    pub distraction_count: i64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusHeatmapSummary {
    pub from_date: String,
    pub to_date: String,
    pub total_seconds: i64,
    pub total_sessions: usize,
    pub active_days: usize,
    pub total_distractions: i64,
    pub days: Vec<FocusHeatmapDay>,
    pub entries: Vec<FocusHeatmapEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusWhitelistItem {
    pub process_name: String,
    pub display_name: String,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityAppDelta {
    pub date_key: String,
    pub process_name: String,
    pub app_name: String,
    pub category: String,
    pub duration_seconds: i64,
    pub focus_duration_seconds: i64,
    pub switch_count: i64,
    pub last_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityWebDelta {
    pub date_key: String,
    pub domain: String,
    pub site_title: Option<String>,
    pub browser: String,
    pub duration_seconds: i64,
    pub focus_duration_seconds: i64,
    pub visit_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityHourlyDelta {
    pub date_key: String,
    pub hour: i64,
    pub active_seconds: i64,
    pub focus_seconds: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityAppItem {
    pub process_name: String,
    pub app_name: String,
    pub category: String,
    pub category_label: String,
    pub duration_seconds: i64,
    pub focus_duration_seconds: i64,
    pub switch_count: i64,
    pub last_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityWebItem {
    pub domain: String,
    pub site_title: Option<String>,
    pub browser: String,
    pub duration_seconds: i64,
    pub focus_duration_seconds: i64,
    pub visit_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityHourlyItem {
    pub hour: i64,
    pub active_seconds: i64,
    pub focus_seconds: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityCategoryItem {
    pub category: String,
    pub label: String,
    pub duration_seconds: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityUsageSummary {
    pub from_date: String,
    pub to_date: String,
    pub total_active_seconds: i64,
    pub total_focus_seconds: i64,
    pub total_app_count: usize,
    pub total_site_count: usize,
    pub apps: Vec<ActivityAppItem>,
    pub websites: Vec<ActivityWebItem>,
    pub hourly: Vec<ActivityHourlyItem>,
    pub categories: Vec<ActivityCategoryItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityTrackerSettings {
    pub tracking_enabled: bool,
    pub idle_threshold_seconds: i64,
    pub track_browser_urls: bool,
}

impl Default for ActivityTrackerSettings {
    fn default() -> Self {
        Self {
            tracking_enabled: true,
            idle_threshold_seconds: 180,
            track_browser_urls: true,
        }
    }
}

fn db_error(error: impl std::fmt::Display) -> String {
    format!("专注与活动数据库操作失败：{error}")
}

fn validate_date_key(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes[0..4].iter().all(u8::is_ascii_digit)
        || !bytes[5..7].iter().all(u8::is_ascii_digit)
        || !bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        return Err("日期格式应为 YYYY-MM-DD。".to_string());
    }
    let year = trimmed[0..4].parse::<i32>().map_err(db_error)?;
    let month = trimmed[5..7].parse::<u32>().map_err(db_error)?;
    let day = trimmed[8..10].parse::<u32>().map_err(db_error)?;
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 {
                29
            } else {
                28
            }
        }
        _ => return Err("日期月份无效。".to_string()),
    };
    if !(1..=max_day).contains(&day) {
        return Err("日期天数无效。".to_string());
    }
    Ok(trimmed.to_string())
}

fn clean_text(value: Option<&str>, max_chars: usize) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(max_chars).collect())
}

pub fn normalize_process_name(raw: &str) -> String {
    let trimmed = raw.trim().replace('/', "\\");
    let file_part = trimmed.rsplit('\\').next().unwrap_or(&trimmed).trim();
    file_part.to_ascii_lowercase()
}

pub fn category_label(category: &str) -> &'static str {
    match category {
        "dev" => "开发与编程",
        "study" => "学习与笔记",
        "browser" => "浏览器",
        "comm" => "沟通协作",
        "media" => "影音娱乐",
        "system" => "系统工具",
        _ => "其他应用",
    }
}

/// Classifies a Windows process name into a friendly display name and category.
pub fn classify_process(process_name: &str) -> (String, &'static str) {
    let norm = normalize_process_name(process_name);
    let known: Option<(&str, &str)> = match norm.as_str() {
        "markmap-desktop.exe" | "seamind.exe" => Some(("Seamind", "study")),
        "code.exe" | "code - insiders.exe" => Some(("Visual Studio Code", "dev")),
        "cursor.exe" => Some(("Cursor", "dev")),
        "windsurf.exe" => Some(("Windsurf", "dev")),
        "idea64.exe" => Some(("IntelliJ IDEA", "dev")),
        "pycharm64.exe" => Some(("PyCharm", "dev")),
        "clion64.exe" => Some(("CLion", "dev")),
        "webstorm64.exe" => Some(("WebStorm", "dev")),
        "goland64.exe" => Some(("GoLand", "dev")),
        "rustrover64.exe" => Some(("RustRover", "dev")),
        "devenv.exe" => Some(("Visual Studio", "dev")),
        "windowsterminal.exe" | "wt.exe" => Some(("Windows Terminal", "dev")),
        "powershell.exe" | "pwsh.exe" => Some(("PowerShell", "dev")),
        "cmd.exe" => Some(("命令提示符", "dev")),
        "git-bash.exe" | "mintty.exe" => Some(("Git Bash", "dev")),
        "docker desktop.exe" => Some(("Docker Desktop", "dev")),
        "postman.exe" => Some(("Postman", "dev")),
        "datagrip64.exe" | "dbeaver.exe" => Some(("数据库工具", "dev")),
        "obsidian.exe" => Some(("Obsidian", "study")),
        "notion.exe" => Some(("Notion", "study")),
        "logseq.exe" => Some(("Logseq", "study")),
        "zotero.exe" => Some(("Zotero", "study")),
        "anki.exe" => Some(("Anki", "study")),
        "typora.exe" => Some(("Typora", "study")),
        "winword.exe" => Some(("Microsoft Word", "study")),
        "excel.exe" => Some(("Microsoft Excel", "study")),
        "powerpnt.exe" => Some(("PowerPoint", "study")),
        "onenote.exe" => Some(("OneNote", "study")),
        "wps.exe" | "et.exe" | "wpp.exe" => Some(("WPS Office", "study")),
        "acrobat.exe" | "acrord32.exe" | "sumatrapdf.exe" | "foxitpdfreader.exe" => {
            Some(("PDF 阅读器", "study"))
        }
        "xmind.exe" => Some(("Xmind", "study")),
        "figma.exe" => Some(("Figma", "dev")),
        "blender.exe" => Some(("Blender", "dev")),
        "acad.exe" => Some(("AutoCAD", "dev")),
        "msedge.exe" => Some(("Microsoft Edge", "browser")),
        "chrome.exe" => Some(("Google Chrome", "browser")),
        "firefox.exe" => Some(("Firefox", "browser")),
        "brave.exe" => Some(("Brave", "browser")),
        "arc.exe" => Some(("Arc", "browser")),
        "opera.exe" => Some(("Opera", "browser")),
        "vivaldi.exe" => Some(("Vivaldi", "browser")),
        "zen.exe" => Some(("Zen Browser", "browser")),
        "floorp.exe" => Some(("Floorp", "browser")),
        "360chrome.exe" | "360chromex.exe" | "360se.exe" => Some(("360 浏览器", "browser")),
        "qqbrowser.exe" => Some(("QQ 浏览器", "browser")),
        "quark.exe" => Some(("夸克浏览器", "browser")),
        "wechat.exe" | "weixin.exe" => Some(("微信", "comm")),
        "qq.exe" => Some(("QQ", "comm")),
        "tim.exe" => Some(("TIM", "comm")),
        "dingtalk.exe" => Some(("钉钉", "comm")),
        "feishu.exe" | "lark.exe" => Some(("飞书", "comm")),
        "slack.exe" => Some(("Slack", "comm")),
        "discord.exe" => Some(("Discord", "comm")),
        "telegram.exe" => Some(("Telegram", "comm")),
        "ms-teams.exe" | "teams.exe" => Some(("Microsoft Teams", "comm")),
        "zoom.exe" => Some(("Zoom", "comm")),
        "wemeetapp.exe" => Some(("腾讯会议", "comm")),
        "cloudmusic.exe" => Some(("网易云音乐", "media")),
        "qqmusic.exe" => Some(("QQ 音乐", "media")),
        "spotify.exe" => Some(("Spotify", "media")),
        "potplayermini64.exe" | "potplayermini.exe" => Some(("PotPlayer", "media")),
        "vlc.exe" => Some(("VLC", "media")),
        "mpv.exe" => Some(("mpv", "media")),
        "bilibili.exe" => Some(("哔哩哔哩", "media")),
        "steam.exe" | "steamwebhelper.exe" => Some(("Steam", "media")),
        "explorer.exe" => Some(("文件资源管理器", "system")),
        "notepad.exe" => Some(("记事本", "system")),
        "calc.exe" | "calculatorapp.exe" => Some(("计算器", "system")),
        "systemsettings.exe" => Some(("Windows 设置", "system")),
        "taskmgr.exe" => Some(("任务管理器", "system")),
        "snippingtool.exe" | "screenclippinghost.exe" | "snipaste.exe" => {
            Some(("截图工具", "system"))
        }
        "everything.exe" => Some(("Everything", "system")),
        _ => None,
    };

    if let Some((display, cat)) = known {
        return (display.to_string(), cat);
    }

    let base = norm.strip_suffix(".exe").unwrap_or(&norm);
    if base.is_empty() {
        return ("未知应用".to_string(), "other");
    }
    let mut chars = base.chars();
    let display = match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => "未知应用".to_string(),
    };
    (display, "other")
}

pub fn is_browser_process(process_name: &str) -> bool {
    let norm = normalize_process_name(process_name);
    matches!(
        norm.as_str(),
        "msedge.exe"
            | "chrome.exe"
            | "firefox.exe"
            | "brave.exe"
            | "arc.exe"
            | "opera.exe"
            | "vivaldi.exe"
            | "zen.exe"
            | "floorp.exe"
            | "waterfox.exe"
            | "360chrome.exe"
            | "360chromex.exe"
            | "360se.exe"
            | "qqbrowser.exe"
            | "quark.exe"
    )
}

/// Cleans browser suffix (including Edge's zero-width space `\u{200b}`) from a window title.
pub fn strip_browser_suffix(title: &str) -> String {
    let cleaned = title.replace('\u{200b}', "").trim().to_string();
    let suffixes = [
        " - Google Chrome",
        " - Microsoft Edge",
        " — Mozilla Firefox",
        " - Mozilla Firefox",
        " - Brave",
        " - Arc",
        " - Opera",
        " - Vivaldi",
        " — Zen Browser",
        " - Zen Browser",
        " - Floorp",
        " - 360极速浏览器",
        " - 360安全浏览器",
        " - QQ浏览器",
        " - 夸克",
    ];
    let mut current = cleaned.as_str();
    for suffix in suffixes {
        if let Some(stripped) = current.strip_suffix(suffix) {
            current = stripped.trim();
            break;
        }
    }
    // Strip Edge/Chrome multi-profile suffix such as " - 个人", " - 工作", " - Profile 1", " 和另外 3 个页面"
    if let Some(idx) = current.rfind(" 和另外 ") {
        if current[idx..].ends_with("个页面") {
            current = current[..idx].trim();
        }
    }
    for profile_suffix in [" - 个人", " - 工作", " - Personal", " - Work", " - Guest"] {
        if let Some(stripped) = current.strip_suffix(profile_suffix) {
            current = stripped.trim();
        }
    }
    current.trim().to_string()
}

/// Extracts a clean hostname/domain from an arbitrary URL string (from UI Automation).
pub fn extract_domain_from_url(raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("edge://")
        || lower.starts_with("chrome://")
        || lower.starts_with("about:")
        || lower.starts_with("brave://")
        || lower.starts_with("vivaldi://")
        || lower.starts_with("moz-extension://")
        || lower.starts_with("chrome-extension://")
        || lower.starts_with("file://")
    {
        return None;
    }
    let without_scheme = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
        .unwrap_or(&lower);
    let host_port = without_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if host_port.is_empty() {
        return None;
    }
    let host_no_auth = host_port.rsplit('@').next().unwrap_or(host_port);
    let host = if host_no_auth.starts_with("localhost") || host_no_auth.starts_with("127.0.0.1") {
        host_no_auth
    } else {
        host_no_auth.split(':').next().unwrap_or(host_no_auth)
    };
    let normalized = host.strip_prefix("www.").unwrap_or(host).trim();
    if normalized.is_empty() || normalized.len() > 120 || normalized.contains(' ') {
        return None;
    }
    if normalized == "localhost"
        || normalized.starts_with("localhost:")
        || normalized.starts_with("127.0.0.1")
        || normalized.contains('.')
    {
        Some(normalized.to_string())
    } else {
        None
    }
}

/// Parses a browser's `(domain, clean_page_title)` from an optional UIA URL plus window title.
pub fn parse_browser_site(
    process_name: &str,
    window_title: &str,
    raw_url: Option<&str>,
) -> Option<(String, String)> {
    if !is_browser_process(process_name) {
        return None;
    }
    let clean_title = strip_browser_suffix(window_title);
    if let Some(url_str) = raw_url {
        if let Some(domain) = extract_domain_from_url(url_str) {
            let page_title = if clean_title.is_empty() {
                domain.clone()
            } else {
                clean_title
            };
            return Some((domain, page_title));
        }
    }

    if clean_title.is_empty() {
        return None;
    }

    let lower = clean_title.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "new tab" | "新标签页" | "起始页" | "start page" | "untitled" | "无标题"
    ) {
        return None;
    }

    // Check if an explicit domain-like token appears inside the title
    for token in clean_title.split(|c: char| {
        c.is_whitespace() || matches!(c, '|' | '(' | ')' | '[' | ']' | '·' | ',' | ';' | '—')
    }) {
        let candidate = token.trim_matches(|c: char| matches!(c, '.' | ':' | '/' | '-' | '_'));
        if candidate.contains('.')
            && candidate.len() >= 4
            && candidate.len() <= 80
            && candidate
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'))
        {
            let parts: Vec<&str> = candidate.split('.').collect();
            if let Some(tld) = parts.last() {
                let tld_clean = tld.split(':').next().unwrap_or(tld).to_ascii_lowercase();
                if matches!(
                    tld_clean.as_str(),
                    "com"
                        | "org"
                        | "net"
                        | "io"
                        | "dev"
                        | "cn"
                        | "edu"
                        | "gov"
                        | "ai"
                        | "app"
                        | "rs"
                        | "co"
                        | "me"
                        | "tv"
                        | "gg"
                        | "cc"
                        | "xyz"
                        | "top"
                        | "tech"
                        | "online"
                        | "site"
                        | "wiki"
                ) {
                    if let Some(dom) = extract_domain_from_url(candidate) {
                        return Some((dom, clean_title));
                    }
                }
            }
        }
    }

    // Known site keyword -> canonical domain mapping (fallback when UIA URL isn't available)
    const SITE_MAP: &[(&str, &str)] = &[
        ("github", "github.com"),
        ("gitlab", "gitlab.com"),
        ("bilibili", "bilibili.com"),
        ("哔哩哔哩", "bilibili.com"),
        ("youtube", "youtube.com"),
        ("知乎", "zhihu.com"),
        ("zhihu", "zhihu.com"),
        ("chatgpt", "chatgpt.com"),
        ("openai", "openai.com"),
        ("claude", "claude.ai"),
        ("gemini", "gemini.google.com"),
        ("deepseek", "chat.deepseek.com"),
        ("kimi", "kimi.moonshot.cn"),
        ("豆包", "doubao.com"),
        ("stack overflow", "stackoverflow.com"),
        ("mdn web docs", "developer.mozilla.org"),
        ("leetcode", "leetcode.cn"),
        ("力扣", "leetcode.cn"),
        ("牛客", "nowcoder.com"),
        ("掘金", "juejin.cn"),
        ("csdn", "blog.csdn.net"),
        ("博客园", "cnblogs.com"),
        ("思否", "segmentfault.com"),
        ("简书", "jianshu.com"),
        ("google 搜索", "google.com"),
        ("google search", "google.com"),
        ("google docs", "docs.google.com"),
        ("google drive", "drive.google.com"),
        ("gmail", "mail.google.com"),
        ("必应", "bing.com"),
        ("bing", "bing.com"),
        ("百度", "baidu.com"),
        ("wikipedia", "wikipedia.org"),
        ("维基百科", "wikipedia.org"),
        ("arxiv", "arxiv.org"),
        ("hugging face", "huggingface.co"),
        ("kaggle", "kaggle.com"),
        ("notion", "notion.so"),
        ("figma", "figma.com"),
        ("语雀", "yuque.com"),
        ("飞书云文档", "feishu.cn"),
        ("腾讯文档", "docs.qq.com"),
        ("微信读书", "weread.qq.com"),
        ("小红书", "xiaohongshu.com"),
        ("微博", "weibo.com"),
        ("抖音", "douyin.com"),
        ("reddit", "reddit.com"),
        ("hacker news", "news.ycombinator.com"),
        ("twitter", "x.com"),
        (" / x", "x.com"),
        ("coursera", "coursera.org"),
        ("khan academy", "khanacademy.org"),
        ("desmos", "desmos.com"),
        ("geogebra", "geogebra.org"),
        ("wolfram|alpha", "wolframalpha.com"),
        ("crates.io", "crates.io"),
        ("docs.rs", "docs.rs"),
        ("npmjs", "npmjs.com"),
        ("pypi", "pypi.org"),
        ("localhost", "localhost"),
        ("127.0.0.1", "127.0.0.1"),
    ];

    for (needle, domain) in SITE_MAP {
        if lower.contains(needle) || clean_title.contains(needle) {
            return Some(((*domain).to_string(), clean_title));
        }
    }

    // Fallback: extract trailing site label after last " - " or " | " if concise
    let site_label = clean_title
        .rsplit(" - ")
        .next()
        .or_else(|| clean_title.rsplit(" | ").next())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 36)
        .unwrap_or("其他网页");
    Some((site_label.to_string(), clean_title))
}

pub fn record_focus_session(
    conn: &Connection,
    input: &FocusSessionInput,
) -> Result<FocusSessionRecord, String> {
    if input.duration_seconds <= 0 || input.duration_seconds > 24 * 3600 {
        return Err("单次专注时长需在 1 秒到 24 小时之间。".to_string());
    }
    if !matches!(
        input.mode.as_str(),
        "stopwatch" | "pomodoro" | "flowtime" | "free"
    ) {
        return Err("专注模式类型无效。".to_string());
    }
    if !matches!(input.lock_mode.as_str(), "off" | "gentle" | "strict") {
        return Err("专注锁定模式无效。".to_string());
    }
    let date_key = validate_date_key(&input.date_key)?;
    let title = clean_text(Some(&input.title), 160).unwrap_or_else(|| "自由专注".to_string());
    let note = clean_text(input.note.as_deref(), 500);
    let distraction_count = input.distraction_count.max(0);
    let ended_at = input.ended_at.max(input.started_at);

    // Gracefully detach task_id/time_log_id if the referenced row no longer exists
    let task_id = match input.task_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(tid) => {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM tasks WHERE id=?1)",
                    params![tid],
                    |row| row.get(0),
                )
                .map_err(db_error)?;
            if exists {
                Some(tid.to_string())
            } else {
                None
            }
        }
        None => None,
    };

    let time_log_id = match input
        .time_log_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(lid) => {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM time_logs WHERE id=?1)",
                    params![lid],
                    |row| row.get(0),
                )
                .map_err(db_error)?;
            if exists {
                Some(lid.to_string())
            } else {
                None
            }
        }
        None => None,
    };

    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO focus_sessions(
            id, task_id, time_log_id, title, mode, lock_mode,
            started_at, ended_at, duration_seconds, date_key, distraction_count, note
         ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
        params![
            id,
            task_id,
            time_log_id,
            title,
            input.mode,
            input.lock_mode,
            input.started_at,
            ended_at,
            input.duration_seconds,
            date_key,
            distraction_count,
            note,
        ],
    )
    .map_err(db_error)?;

    Ok(FocusSessionRecord {
        id,
        task_id,
        time_log_id,
        title,
        mode: input.mode.clone(),
        lock_mode: input.lock_mode.clone(),
        started_at: input.started_at,
        ended_at,
        duration_seconds: input.duration_seconds,
        date_key,
        distraction_count,
        note,
    })
}

/// Queries unified daily focus duration & session records across `focus_sessions` and `time_logs`
/// without double-counting sessions linked via `time_log_id`.
pub fn query_focus_heatmap(
    conn: &Connection,
    from_date: &str,
    to_date: &str,
) -> Result<FocusHeatmapSummary, String> {
    let from = validate_date_key(from_date)?;
    let to = validate_date_key(to_date)?;
    if to < from {
        return Err("结束日期不能早于起始日期。".to_string());
    }

    let mut linked_time_logs: HashSet<String> = HashSet::new();
    let mut entries: Vec<FocusHeatmapEntry> = Vec::new();

    {
        let mut stmt = conn
            .prepare(
                "SELECT id, task_id, time_log_id, title, mode, lock_mode,
                        started_at, ended_at, duration_seconds, date_key, distraction_count, note
                 FROM focus_sessions
                 WHERE date_key >= ?1 AND date_key <= ?2
                 ORDER BY date_key DESC, started_at DESC",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(params![from, to], |row| {
                Ok((
                    FocusHeatmapEntry {
                        id: row.get(0)?,
                        task_id: row.get(1)?,
                        title: row.get(3)?,
                        mode: row.get(4)?,
                        lock_mode: row.get(5)?,
                        started_at: row.get(6)?,
                        ended_at: row.get(7)?,
                        duration_seconds: row.get(8)?,
                        date_key: row.get(9)?,
                        distraction_count: row.get(10)?,
                        note: row.get(11)?,
                    },
                    row.get::<_, Option<String>>(2)?,
                ))
            })
            .map_err(db_error)?;
        for item in rows {
            let (entry, time_log_id) = item.map_err(db_error)?;
            if let Some(lid) = time_log_id {
                linked_time_logs.insert(lid);
            }
            entries.push(entry);
        }
    }

    // Include legacy/direct task timer logs that were not already recorded in focus_sessions
    {
        let mut stmt = conn
            .prepare(
                "SELECT tl.id, tl.task_id, COALESCE(t.title, '任务专注'), tl.mode,
                        tl.started_at, tl.ended_at, tl.duration_seconds, tl.date_key, tl.note
                 FROM time_logs tl
                 LEFT JOIN tasks t ON t.id = tl.task_id
                 WHERE tl.date_key >= ?1 AND tl.date_key <= ?2
                 ORDER BY tl.date_key DESC, tl.started_at DESC",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(params![from, to], |row| {
                Ok(FocusHeatmapEntry {
                    id: row.get(0)?,
                    task_id: row.get(1)?,
                    title: row.get(2)?,
                    mode: row.get(3)?,
                    lock_mode: "off".to_string(),
                    started_at: row.get(4)?,
                    ended_at: row.get(5)?,
                    duration_seconds: row.get(6)?,
                    date_key: row.get(7)?,
                    distraction_count: 0,
                    note: row.get(8)?,
                })
            })
            .map_err(db_error)?;
        for item in rows {
            let entry = item.map_err(db_error)?;
            if !linked_time_logs.contains(&entry.id) {
                entries.push(entry);
            }
        }
    }

    entries.sort_by(|a, b| {
        b.date_key
            .cmp(&a.date_key)
            .then_with(|| b.started_at.cmp(&a.started_at))
    });

    let mut daily_map: HashMap<String, (i64, usize, i64)> = HashMap::new();
    let mut total_seconds = 0i64;
    let mut total_distractions = 0i64;

    for entry in &entries {
        total_seconds += entry.duration_seconds;
        total_distractions += entry.distraction_count;
        let bucket = daily_map.entry(entry.date_key.clone()).or_insert((0, 0, 0));
        bucket.0 += entry.duration_seconds;
        bucket.1 += 1;
        bucket.2 += entry.distraction_count;
    }

    let mut days: Vec<FocusHeatmapDay> = daily_map
        .into_iter()
        .map(
            |(date_key, (duration_seconds, session_count, distraction_count))| FocusHeatmapDay {
                date_key,
                duration_seconds,
                session_count,
                distraction_count,
            },
        )
        .collect();
    days.sort_by(|a, b| a.date_key.cmp(&b.date_key));

    let active_days = days.iter().filter(|d| d.duration_seconds > 0).count();
    let total_sessions = entries.len();

    Ok(FocusHeatmapSummary {
        from_date: from,
        to_date: to,
        total_seconds,
        total_sessions,
        active_days,
        total_distractions,
        days,
        entries,
    })
}

pub fn list_focus_whitelist(conn: &Connection) -> Result<Vec<FocusWhitelistItem>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT process_name, display_name, added_at
             FROM focus_whitelist
             ORDER BY added_at DESC, process_name ASC",
        )
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok(FocusWhitelistItem {
                process_name: row.get(0)?,
                display_name: row.get(1)?,
                added_at: row.get(2)?,
            })
        })
        .map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
}

pub fn save_focus_whitelist_item(
    conn: &Connection,
    process_name: &str,
    display_name: Option<&str>,
    timestamp: i64,
) -> Result<FocusWhitelistItem, String> {
    let mut norm = normalize_process_name(process_name);
    if norm.is_empty() || norm.chars().count() > 120 {
        return Err("白名单进程名需为 1 到 120 个字符。".to_string());
    }
    if !norm.ends_with(".exe") {
        norm.push_str(".exe");
    }
    let label = clean_text(display_name, 80).unwrap_or_else(|| classify_process(&norm).0);
    conn.execute(
        "INSERT INTO focus_whitelist(process_name, display_name, added_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(process_name) DO UPDATE SET display_name=excluded.display_name",
        params![norm, label, timestamp],
    )
    .map_err(db_error)?;
    Ok(FocusWhitelistItem {
        process_name: norm,
        display_name: label,
        added_at: timestamp,
    })
}

pub fn delete_focus_whitelist_item(conn: &Connection, process_name: &str) -> Result<(), String> {
    let norm = normalize_process_name(process_name);
    if norm.is_empty() {
        return Err("进程名不能为空。".to_string());
    }
    conn.execute(
        "DELETE FROM focus_whitelist WHERE process_name=?1",
        params![norm],
    )
    .map_err(db_error)?;
    Ok(())
}

pub fn flush_activity_batch(
    conn: &Connection,
    apps: &[ActivityAppDelta],
    webs: &[ActivityWebDelta],
    hours: &[ActivityHourlyDelta],
    timestamp: i64,
) -> Result<(), String> {
    if apps.is_empty() && webs.is_empty() && hours.is_empty() {
        return Ok(());
    }
    let tx = conn.unchecked_transaction().map_err(db_error)?;

    for item in apps {
        if item.duration_seconds <= 0 || item.process_name.trim().is_empty() {
            continue;
        }
        let date_key = validate_date_key(&item.date_key)?;
        let proc_norm = normalize_process_name(&item.process_name);
        let app_name =
            clean_text(Some(&item.app_name), 100).unwrap_or_else(|| classify_process(&proc_norm).0);
        let category = clean_text(Some(&item.category), 32).unwrap_or_else(|| "other".to_string());
        let last_title = clean_text(item.last_title.as_deref(), 220);
        tx.execute(
            "INSERT INTO activity_app_daily(
                date_key, process_name, app_name, category,
                duration_seconds, focus_duration_seconds, switch_count, last_title, updated_at
             ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(date_key, process_name) DO UPDATE SET
                app_name = excluded.app_name,
                category = excluded.category,
                duration_seconds = activity_app_daily.duration_seconds + excluded.duration_seconds,
                focus_duration_seconds = activity_app_daily.focus_duration_seconds + excluded.focus_duration_seconds,
                switch_count = activity_app_daily.switch_count + excluded.switch_count,
                last_title = COALESCE(excluded.last_title, activity_app_daily.last_title),
                updated_at = excluded.updated_at",
            params![
                date_key,
                proc_norm,
                app_name,
                category,
                item.duration_seconds,
                item.focus_duration_seconds.max(0),
                item.switch_count.max(0),
                last_title,
                timestamp,
            ],
        )
        .map_err(db_error)?;
    }

    for item in webs {
        if item.duration_seconds <= 0 || item.domain.trim().is_empty() {
            continue;
        }
        let date_key = validate_date_key(&item.date_key)?;
        let domain: String = item.domain.trim().chars().take(120).collect();
        let site_title = clean_text(item.site_title.as_deref(), 220);
        let browser = clean_text(Some(&item.browser), 60).unwrap_or_else(|| "浏览器".to_string());
        tx.execute(
            "INSERT INTO activity_web_daily(
                date_key, domain, site_title, browser,
                duration_seconds, focus_duration_seconds, visit_count, updated_at
             ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
             ON CONFLICT(date_key, domain) DO UPDATE SET
                site_title = COALESCE(excluded.site_title, activity_web_daily.site_title),
                browser = excluded.browser,
                duration_seconds = activity_web_daily.duration_seconds + excluded.duration_seconds,
                focus_duration_seconds = activity_web_daily.focus_duration_seconds + excluded.focus_duration_seconds,
                visit_count = activity_web_daily.visit_count + excluded.visit_count,
                updated_at = excluded.updated_at",
            params![
                date_key,
                domain,
                site_title,
                browser,
                item.duration_seconds,
                item.focus_duration_seconds.max(0),
                item.visit_count.max(0),
                timestamp,
            ],
        )
        .map_err(db_error)?;
    }

    for item in hours {
        if item.active_seconds <= 0 || !(0..=23).contains(&item.hour) {
            continue;
        }
        let date_key = validate_date_key(&item.date_key)?;
        tx.execute(
            "INSERT INTO activity_hourly_daily(date_key, hour, active_seconds, focus_seconds)
             VALUES (?1,?2,?3,?4)
             ON CONFLICT(date_key, hour) DO UPDATE SET
                active_seconds = activity_hourly_daily.active_seconds + excluded.active_seconds,
                focus_seconds = activity_hourly_daily.focus_seconds + excluded.focus_seconds",
            params![
                date_key,
                item.hour,
                item.active_seconds,
                item.focus_seconds.max(0),
            ],
        )
        .map_err(db_error)?;
    }

    tx.commit().map_err(db_error)?;
    Ok(())
}

pub fn query_activity_usage(
    conn: &Connection,
    from_date: &str,
    to_date: &str,
) -> Result<ActivityUsageSummary, String> {
    let from = validate_date_key(from_date)?;
    let to = validate_date_key(to_date)?;
    if to < from {
        return Err("结束日期不能早于起始日期。".to_string());
    }

    let mut apps = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT process_name,
                        MAX(app_name) AS app_name,
                        MAX(category) AS category,
                        SUM(duration_seconds) AS total_sec,
                        SUM(focus_duration_seconds) AS focus_sec,
                        SUM(switch_count) AS switches,
                        MAX(last_title) AS last_title
                 FROM activity_app_daily
                 WHERE date_key >= ?1 AND date_key <= ?2
                 GROUP BY process_name
                 ORDER BY total_sec DESC
                 LIMIT 60",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(params![from, to], |row| {
                let category: String = row.get(2)?;
                Ok(ActivityAppItem {
                    process_name: row.get(0)?,
                    app_name: row.get(1)?,
                    category_label: category_label(&category).to_string(),
                    category,
                    duration_seconds: row.get(3)?,
                    focus_duration_seconds: row.get(4)?,
                    switch_count: row.get(5)?,
                    last_title: row.get(6)?,
                })
            })
            .map_err(db_error)?;
        for item in rows {
            apps.push(item.map_err(db_error)?);
        }
    }

    let mut websites = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT domain,
                        MAX(site_title) AS site_title,
                        MAX(browser) AS browser,
                        SUM(duration_seconds) AS total_sec,
                        SUM(focus_duration_seconds) AS focus_sec,
                        SUM(visit_count) AS visits
                 FROM activity_web_daily
                 WHERE date_key >= ?1 AND date_key <= ?2
                 GROUP BY domain
                 ORDER BY total_sec DESC
                 LIMIT 60",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(params![from, to], |row| {
                Ok(ActivityWebItem {
                    domain: row.get(0)?,
                    site_title: row.get(1)?,
                    browser: row.get(2)?,
                    duration_seconds: row.get(3)?,
                    focus_duration_seconds: row.get(4)?,
                    visit_count: row.get(5)?,
                })
            })
            .map_err(db_error)?;
        for item in rows {
            websites.push(item.map_err(db_error)?);
        }
    }

    let mut hourly_map: HashMap<i64, (i64, i64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT hour, SUM(active_seconds), SUM(focus_seconds)
                 FROM activity_hourly_daily
                 WHERE date_key >= ?1 AND date_key <= ?2
                 GROUP BY hour",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(params![from, to], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })
            .map_err(db_error)?;
        for item in rows {
            let (hour, active_sec, focus_sec) = item.map_err(db_error)?;
            hourly_map.insert(hour, (active_sec, focus_sec));
        }
    }

    let hourly: Vec<ActivityHourlyItem> = (0..24)
        .map(|hour| {
            let (active_seconds, focus_seconds) = hourly_map.get(&hour).copied().unwrap_or((0, 0));
            ActivityHourlyItem {
                hour,
                active_seconds,
                focus_seconds,
            }
        })
        .collect();

    let total_active_seconds: i64 = apps.iter().map(|a| a.duration_seconds).sum();
    let total_focus_seconds: i64 = apps.iter().map(|a| a.focus_duration_seconds).sum();

    let mut cat_map: HashMap<String, i64> = HashMap::new();
    for app in &apps {
        *cat_map.entry(app.category.clone()).or_insert(0) += app.duration_seconds;
    }
    let mut categories: Vec<ActivityCategoryItem> = cat_map
        .into_iter()
        .map(|(category, duration_seconds)| ActivityCategoryItem {
            label: category_label(&category).to_string(),
            category,
            duration_seconds,
        })
        .collect();
    categories.sort_by(|a, b| b.duration_seconds.cmp(&a.duration_seconds));

    let total_app_count = apps.len();
    let total_site_count = websites.len();

    Ok(ActivityUsageSummary {
        from_date: from,
        to_date: to,
        total_active_seconds,
        total_focus_seconds,
        total_app_count,
        total_site_count,
        apps,
        websites,
        hourly,
        categories,
    })
}

pub fn get_activity_settings(conn: &Connection) -> Result<ActivityTrackerSettings, String> {
    let mut settings = ActivityTrackerSettings::default();
    let read_key = |k: &str| -> Result<Option<String>, String> {
        conn.query_row(
            "SELECT value FROM activity_settings WHERE key=?1",
            params![k],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)
    };
    if let Some(v) = read_key("tracking_enabled")? {
        settings.tracking_enabled = v != "false" && v != "0";
    }
    if let Some(v) = read_key("idle_threshold_seconds")? {
        if let Ok(parsed) = v.parse::<i64>() {
            settings.idle_threshold_seconds = parsed.clamp(30, 3600);
        }
    }
    if let Some(v) = read_key("track_browser_urls")? {
        settings.track_browser_urls = v != "false" && v != "0";
    }
    Ok(settings)
}

pub fn save_activity_settings(
    conn: &Connection,
    input: &ActivityTrackerSettings,
) -> Result<ActivityTrackerSettings, String> {
    let normalized = ActivityTrackerSettings {
        tracking_enabled: input.tracking_enabled,
        idle_threshold_seconds: input.idle_threshold_seconds.clamp(30, 3600),
        track_browser_urls: input.track_browser_urls,
    };
    let tx = conn.unchecked_transaction().map_err(db_error)?;
    for (k, v) in [
        (
            "tracking_enabled",
            if normalized.tracking_enabled {
                "true".to_string()
            } else {
                "false".to_string()
            },
        ),
        (
            "idle_threshold_seconds",
            normalized.idle_threshold_seconds.to_string(),
        ),
        (
            "track_browser_urls",
            if normalized.track_browser_urls {
                "true".to_string()
            } else {
                "false".to_string()
            },
        ),
    ] {
        tx.execute(
            "INSERT INTO activity_settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![k, v],
        )
        .map_err(db_error)?;
    }
    tx.commit().map_err(db_error)?;
    Ok(normalized)
}

pub fn clear_activity_usage(conn: &Connection, before_date: Option<&str>) -> Result<usize, String> {
    let tx = conn.unchecked_transaction().map_err(db_error)?;
    let deleted = if let Some(date) = before_date {
        let valid = validate_date_key(date)?;
        let a = tx
            .execute(
                "DELETE FROM activity_app_daily WHERE date_key <= ?1",
                params![valid],
            )
            .map_err(db_error)?;
        let b = tx
            .execute(
                "DELETE FROM activity_web_daily WHERE date_key <= ?1",
                params![valid],
            )
            .map_err(db_error)?;
        let c = tx
            .execute(
                "DELETE FROM activity_hourly_daily WHERE date_key <= ?1",
                params![valid],
            )
            .map_err(db_error)?;
        a + b + c
    } else {
        let a = tx
            .execute("DELETE FROM activity_app_daily", [])
            .map_err(db_error)?;
        let b = tx
            .execute("DELETE FROM activity_web_daily", [])
            .map_err(db_error)?;
        let c = tx
            .execute("DELETE FROM activity_hourly_daily", [])
            .map_err(db_error)?;
        a + b + c
    };
    tx.commit().map_err(db_error)?;
    Ok(deleted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::learning_tasks::{open_path, record_time_log, save_task, TaskInput, TimeLogInput};
    use std::path::Path;

    fn db() -> Connection {
        open_path(Path::new(":memory:")).unwrap()
    }

    #[test]
    fn parses_browser_urls_and_titles_cleanly() {
        assert_eq!(
            extract_domain_from_url("https://www.github.com/unconed/mathbox?tab=readme"),
            Some("github.com".to_string())
        );
        assert_eq!(
            extract_domain_from_url("http://localhost:5173/tasks"),
            Some("localhost:5173".to_string())
        );
        assert_eq!(extract_domain_from_url("edge://newtab"), None);

        let edge_site = parse_browser_site(
            "msedge.exe",
            "线性代数本质 - 哔哩哔哩 - 个人 - Microsoft\u{200b} Edge",
            None,
        );
        assert_eq!(
            edge_site,
            Some(("bilibili.com".to_string(), "线性代数本质 - 哔哩哔哩".to_string()))
        );

        let uia_site = parse_browser_site(
            "chrome.exe",
            "Rust std::collections - Google Chrome",
            Some("https://doc.rust-lang.org/std/collections/index.html"),
        );
        assert_eq!(
            uia_site,
            Some((
                "doc.rust-lang.org".to_string(),
                "Rust std::collections".to_string()
            ))
        );
    }

    #[test]
    fn focus_heatmap_unifies_free_focus_and_task_time_logs_without_double_counting() {
        let conn = db();
        let saved = save_task(
            &conn,
            &TaskInput {
                id: Some("task-1".into()),
                plan_id: None,
                parent_id: None,
                title: "线性代数习题".into(),
                note: None,
                status: "todo".into(),
                priority: 1,
                due_date: None,
                position: 0,
                optional: false,
                resources: vec![],
                prerequisite_ids: vec![],
                tag_ids: vec![],
                estimate_minutes: Some(30),
                scheduled_date: None,
                scheduled_start_minute: None,
                is_urgent: false,
                is_important: true,
                recurrence_rule: None,
                external_ref_json: None,
                origin_key: None,
                expected_revision: None,
                completed_at: None,
                archived_at: None,
            },
            100,
        )
        .unwrap();

        let log = record_time_log(
            &conn,
            &TimeLogInput {
                task_id: saved.id.clone(),
                started_at: 1000,
                ended_at: 2500,
                duration_seconds: 1500,
                mode: "pomodoro".into(),
                date_key: "2026-12-20".into(),
                note: None,
            },
            2500,
        )
        .unwrap();

        // Linked focus session referencing time_log_id -> must NOT double count 1500s
        record_focus_session(
            &conn,
            &FocusSessionInput {
                task_id: Some(saved.id),
                time_log_id: Some(log.id),
                title: "线性代数习题".into(),
                mode: "pomodoro".into(),
                lock_mode: "strict".into(),
                started_at: 1000,
                ended_at: 2500,
                duration_seconds: 1500,
                date_key: "2026-12-20".into(),
                distraction_count: 2,
                note: None,
            },
        )
        .unwrap();

        // Standalone free focus session -> adds 900s
        record_focus_session(
            &conn,
            &FocusSessionInput {
                task_id: None,
                time_log_id: None,
                title: "自由专注".into(),
                mode: "free".into(),
                lock_mode: "gentle".into(),
                started_at: 3000,
                ended_at: 3900,
                duration_seconds: 900,
                date_key: "2026-12-20".into(),
                distraction_count: 1,
                note: None,
            },
        )
        .unwrap();

        let heatmap = query_focus_heatmap(&conn, "2026-01-01", "2026-12-31").unwrap();
        assert_eq!(heatmap.total_seconds, 2400);
        assert_eq!(heatmap.total_sessions, 2);
        assert_eq!(heatmap.total_distractions, 3);
        assert_eq!(heatmap.days.len(), 1);
        assert_eq!(heatmap.days[0].duration_seconds, 2400);
    }

    #[test]
    fn activity_batch_flush_and_summary_roll_up_correctly() {
        let conn = db();
        flush_activity_batch(
            &conn,
            &[
                ActivityAppDelta {
                    date_key: "2026-12-20".into(),
                    process_name: "Code.exe".into(),
                    app_name: "Visual Studio Code".into(),
                    category: "dev".into(),
                    duration_seconds: 120,
                    focus_duration_seconds: 90,
                    switch_count: 2,
                    last_title: Some("focus_activity.rs".into()),
                },
                ActivityAppDelta {
                    date_key: "2026-12-20".into(),
                    process_name: "code.exe".into(),
                    app_name: "Visual Studio Code".into(),
                    category: "dev".into(),
                    duration_seconds: 60,
                    focus_duration_seconds: 60,
                    switch_count: 1,
                    last_title: Some("TaskFocusOverlay.tsx".into()),
                },
            ],
            &[ActivityWebDelta {
                date_key: "2026-12-20".into(),
                domain: "github.com".into(),
                site_title: Some("ActivityWatch".into()),
                browser: "Microsoft Edge".into(),
                duration_seconds: 300,
                focus_duration_seconds: 100,
                visit_count: 3,
            }],
            &[ActivityHourlyDelta {
                date_key: "2026-12-20".into(),
                hour: 14,
                active_seconds: 480,
                focus_seconds: 250,
            }],
            5000,
        )
        .unwrap();

        let summary = query_activity_usage(&conn, "2026-12-20", "2026-12-20").unwrap();
        assert_eq!(summary.total_active_seconds, 180);
        assert_eq!(summary.total_focus_seconds, 150);
        assert_eq!(summary.apps[0].duration_seconds, 180);
        assert_eq!(summary.apps[0].switch_count, 3);
        assert_eq!(summary.websites[0].domain, "github.com");
        assert_eq!(summary.hourly[14].active_seconds, 480);
    }
}
