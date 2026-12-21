use chrono::DateTime;
use reqwest::header::{
    HeaderMap, HeaderValue, ACCEPT, ETAG, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED,
    USER_AGENT,
};
use reqwest::StatusCode;
use roxmltree::Node;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{Notify, Semaphore};
use url::Url;

use crate::feed_asr;
use crate::feed_discover;
use crate::feed_home;
use crate::feed_readable;
use crate::feed_store as store;
use crate::feed_translation;

const DATABASE_FILE: &str = "feed.sqlite3";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(25);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const BATCH_REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
const BATCH_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_FEED_BYTES: usize = 16 * 1024 * 1024; // 16 MiB 防恶意超大载荷 OOM
const REFRESH_CONCURRENCY: usize = 20;
const ICON_CONCURRENCY: usize = 6;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(250);
const RECENT_SYNC_SKIP_SECS: i64 = 180;
const ERROR_COOLDOWN_SECS: i64 = 300;
const USER_AGENT_STRING: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedRefreshProgress {
    pub done: usize,
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub new_articles: usize,
    pub finished: bool,
    pub cancelled: bool,
}

// -----------------------------------------------------------------------------
// Managed Persistent DB Connection & Shared HTTP Connection Pool
// -----------------------------------------------------------------------------

#[derive(Default)]
pub struct FeedDbState {
    conn: Mutex<Option<rusqlite::Connection>>,
    read_conn: Mutex<Option<rusqlite::Connection>>,
    client: OnceLock<reqwest::Client>,
    batch_client: OnceLock<reqwest::Client>,
    refresh_lock: Arc<tokio::sync::Mutex<()>>,
    refresh_cancel: Arc<AtomicBool>,
    refresh_cancel_notify: Arc<Notify>,
}

impl FeedDbState {
    fn http_client(&self) -> Result<&reqwest::Client, String> {
        if let Some(existing) = self.client.get() {
            return Ok(existing);
        }
        let built = build_client(CONNECT_TIMEOUT, REQUEST_TIMEOUT)?;
        let _ = self.client.set(built);
        self.client
            .get()
            .ok_or_else(|| "初始化共享订阅网络客户端失败".to_string())
    }

    fn batch_http_client(&self) -> Result<&reqwest::Client, String> {
        if let Some(existing) = self.batch_client.get() {
            return Ok(existing);
        }
        let built = build_client(BATCH_CONNECT_TIMEOUT, BATCH_REQUEST_TIMEOUT)?;
        let _ = self.batch_client.set(built);
        self.batch_client
            .get()
            .ok_or_else(|| "初始化批量订阅网络客户端失败".to_string())
    }
}

fn feed_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|e| format!("无法定位订阅数据目录：{e}"))
}

fn database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = feed_data_dir(app)?;
    std::fs::create_dir_all(&directory).map_err(|e| format!("无法创建订阅数据目录：{e}"))?;
    Ok(directory.join(DATABASE_FILE))
}

fn with_db<T, F>(app: &AppHandle, f: F) -> Result<T, String>
where
    F: FnOnce(&rusqlite::Connection) -> Result<T, String>,
{
    let state = app.state::<FeedDbState>();
    let mut guard = state
        .conn
        .lock()
        .map_err(|_| "订阅数据库连接锁异常".to_string())?;
    if guard.is_none() {
        let path = database_path(app)?;
        *guard = Some(store::open(&path)?);
    }
    let conn = guard
        .as_ref()
        .ok_or_else(|| "订阅数据库尚未就绪".to_string())?;
    f(conn)
}

fn with_read_db<T, F>(app: &AppHandle, f: F) -> Result<T, String>
where
    F: FnOnce(&rusqlite::Connection) -> Result<T, String>,
{
    let state = app.state::<FeedDbState>();
    let mut guard = state
        .read_conn
        .lock()
        .map_err(|_| "只读订阅数据库连接锁异常".to_string())?;
    if guard.is_none() {
        // 确保主数据库文件、WAL 模式与表结构已完成初始化
        with_db(app, |_| Ok(()))?;
        let path = database_path(app)?;
        *guard = Some(store::open_readonly(&path)?);
    }
    let conn = guard
        .as_ref()
        .ok_or_else(|| "只读订阅数据库尚未就绪".to_string())?;
    f(conn)
}

fn shared_client(app: &AppHandle) -> Result<reqwest::Client, String> {
    Ok(app.state::<FeedDbState>().http_client()?.clone())
}

fn batch_client(app: &AppHandle) -> Result<reqwest::Client, String> {
    Ok(app.state::<FeedDbState>().batch_http_client()?.clone())
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn build_client(
    connect_timeout: Duration,
    request_timeout: Duration,
) -> Result<reqwest::Client, String> {
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(USER_AGENT_STRING));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static(
            "application/rss+xml, application/atom+xml, application/xml, application/feed+json, text/xml;q=0.9, application/json;q=0.8, */*;q=0.5",
        ),
    );

    reqwest::Client::builder()
        .default_headers(headers)
        .connect_timeout(connect_timeout)
        .timeout(request_timeout)
        .redirect(reqwest::redirect::Policy::limited(8))
        .build()
        .map_err(|e| format!("初始化网络请求客户端失败：{e}"))
}

// -----------------------------------------------------------------------------
// SSRF Validation & Safe HTTP Fetch with Conditional GET (304)
// -----------------------------------------------------------------------------

pub fn validate_public_feed_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| format!("无效的订阅源地址：{e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("不允许访问非 HTTP(S) 协议：{other}")),
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if host.is_empty() {
        return Err("订阅源地址缺少有效主机名".to_string());
    }
    if host == "localhost"
        || host.ends_with(".local")
        || host.ends_with(".localhost")
        || host == "0.0.0.0"
    {
        return Err("安全限制：不支持订阅本机回环地址".to_string());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        let blocked = match ip {
            IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
            }
            IpAddr::V6(v6) => {
                v6.is_loopback() || v6.is_unspecified() || (v6.segments()[0] & 0xfe00) == 0xfc00
            }
        };
        if blocked {
            return Err("安全限制：不支持订阅内网或回环 IP 地址".to_string());
        }
    }
    Ok(parsed)
}

enum FetchOutcome {
    NotModified,
    Fetched {
        bytes: Vec<u8>,
        final_url: String,
        etag: Option<String>,
        last_modified: Option<String>,
    },
}

fn format_http_status_error(status: StatusCode) -> String {
    match status.as_u16() {
        401 => "HTTP 401：订阅源需要身份验证".to_string(),
        403 => "HTTP 403：目标站点拒绝访问（可能开启了防爬限制）".to_string(),
        404 | 410 => format!("HTTP {}：订阅源地址不存在或已下线", status.as_u16()),
        429 => "HTTP 429：请求过于频繁，请稍后重试".to_string(),
        500..=599 => format!("HTTP {}：目标服务器暂时异常", status.as_u16()),
        code => format!("HTTP {code}：服务器返回异常状态"),
    }
}

async fn fetch_feed_bytes(
    client: &reqwest::Client,
    url: &str,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<FetchOutcome, String> {
    let validated = validate_public_feed_url(url)?;
    let mut req = client.get(validated.as_str());
    if let Some(tag) = etag.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.header(IF_NONE_MATCH, tag);
    }
    if let Some(lm) = last_modified.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.header(IF_MODIFIED_SINCE, lm);
    }

    let mut resp = req
        .send()
        .await
        .map_err(|e| format!("网络请求失败：{e}"))?;

    if resp.status() == StatusCode::NOT_MODIFIED {
        return Ok(FetchOutcome::NotModified);
    }
    if !resp.status().is_success() {
        return Err(format_http_status_error(resp.status()));
    }

    let final_url = resp.url().to_string();
    validate_public_feed_url(&final_url)?;

    let resp_etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let resp_last_modified = resp
        .headers()
        .get(LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(len) = resp.content_length() {
        if len as usize > MAX_FEED_BYTES {
            return Err("订阅源体积超过 16 MB 上限，已中止解析".to_string());
        }
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取订阅源响应失败：{e}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_FEED_BYTES {
            return Err("订阅源体积超过 16 MB 上限，已中止解析".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }

    Ok(FetchOutcome::Fetched {
        bytes,
        final_url,
        etag: resp_etag,
        last_modified: resp_last_modified,
    })
}

// -----------------------------------------------------------------------------
// Ammonia 62-Tag Strict Allowlist HTML Sanitizer (Security Boundary)
// -----------------------------------------------------------------------------

pub fn sanitize_article_html(html: &str, base_url: Option<&Url>) -> String {
    if html.trim().is_empty() {
        return String::new();
    }

    let tags: HashSet<&str> = [
        "p",
        "br",
        "hr",
        "span",
        "div",
        "a",
        "em",
        "i",
        "strong",
        "b",
        "u",
        "s",
        "sub",
        "sup",
        "blockquote",
        "q",
        "cite",
        "code",
        "pre",
        "kbd",
        "samp",
        "var",
        "mark",
        "small",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "ul",
        "ol",
        "li",
        "dl",
        "dt",
        "dd",
        "table",
        "thead",
        "tbody",
        "tfoot",
        "tr",
        "th",
        "td",
        "caption",
        "colgroup",
        "col",
        "img",
        "figure",
        "figcaption",
        "picture",
        "source",
        "video",
        "audio",
        "track",
        "abbr",
        "time",
        "data",
        "ruby",
        "rt",
        "rp",
        "wbr",
    ]
    .into_iter()
    .collect();

    let mut attrs: HashMap<&str, HashSet<&str>> = HashMap::new();
    attrs.insert("a", ["href", "title"].into_iter().collect());
    attrs.insert(
        "img",
        ["src", "alt", "title", "width", "height", "srcset"]
            .into_iter()
            .collect(),
    );
    attrs.insert(
        "source",
        ["src", "srcset", "type", "media"].into_iter().collect(),
    );
    attrs.insert(
        "video",
        ["src", "poster", "width", "height", "controls"]
            .into_iter()
            .collect(),
    );
    attrs.insert("audio", ["src", "controls"].into_iter().collect());
    attrs.insert(
        "track",
        ["src", "kind", "srclang", "label"].into_iter().collect(),
    );
    attrs.insert("td", ["colspan", "rowspan"].into_iter().collect());
    attrs.insert("th", ["colspan", "rowspan", "scope"].into_iter().collect());
    attrs.insert("time", ["datetime"].into_iter().collect());
    attrs.insert("abbr", ["title"].into_iter().collect());

    let mut builder = ammonia::Builder::default();
    builder
        .tags(tags)
        .tag_attributes(attrs)
        .link_rel(Some("noopener noreferrer nofollow"))
        .url_schemes(["http", "https", "mailto", "data"].into_iter().collect());

    if let Some(base) = base_url {
        builder.url_relative(ammonia::UrlRelative::RewriteWithBase(base.clone()));
    }

    builder.clean(html).to_string()
}

// -----------------------------------------------------------------------------
// Unified Feed Parser (feed-rs: RSS 0.9x/1.0/2.0 + Atom + JSON Feed + Podcasts)
// -----------------------------------------------------------------------------

#[derive(Debug)]
pub(crate) struct ParsedFeed {
    pub title: String,
    pub description: Option<String>,
    pub site_url: Option<String>,
    pub articles: Vec<store::ArticleInput>,
}

fn absolutise_http_url(raw: &str, base: Option<&Url>) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let resolved = if let Ok(abs) = Url::parse(trimmed) {
        abs
    } else if let Some(b) = base {
        b.join(trimmed).ok()?
    } else {
        return None;
    };
    matches!(resolved.scheme(), "http" | "https").then(|| resolved.to_string())
}

fn text_to_html(text: &str) -> String {
    text.split("\n\n")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(|p| {
            let escaped = p
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('\n', "<br>");
            format!("<p>{escaped}</p>")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn extract_inline_image_url(html: &str, base: Option<&Url>) -> Option<String> {
    static IMAGE_SRC_PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    let pattern = IMAGE_SRC_PATTERN.get_or_init(|| {
        regex::Regex::new(r#"(?is)<img\b[^>]*\b(?:src|data-src)\s*=\s*["']([^"']+)["']"#)
            .expect("图片地址匹配规则有效")
    });
    pattern
        .captures(html)
        .and_then(|captures| captures.get(1))
        .and_then(|image| absolutise_http_url(image.as_str(), base))
}

fn extract_inline_audio_url(html: &str, base: Option<&Url>) -> Option<String> {
    static AUDIO_SRC_PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    let pattern = AUDIO_SRC_PATTERN.get_or_init(|| {
        regex::Regex::new(r#"(?is)<audio[^>]+src=["']([^"']+)["']"#)
            .expect("音频地址匹配规则有效")
    });
    pattern
        .captures(html)
        .and_then(|captures| captures.get(1))
        .and_then(|audio| absolutise_http_url(audio.as_str(), base))
}

fn is_audio_candidate(mime: &str, url: &str) -> bool {
    let lower_mime = mime.to_ascii_lowercase();
    let lower_path = url
        .split('?')
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase();
    lower_mime.starts_with("audio/")
        || lower_path.ends_with(".mp3")
        || lower_path.ends_with(".m4a")
        || lower_path.ends_with(".aac")
        || lower_path.ends_with(".ogg")
        || lower_path.ends_with(".opus")
        || lower_path.ends_with(".wav")
}

fn extract_summary_from_plain(plain: &str) -> String {
    let trimmed = plain.trim();
    let max_chars = 180;
    if trimmed.chars().count() > max_chars {
        let truncated: String = trimmed.chars().take(max_chars).collect();
        format!("{truncated}...")
    } else {
        trimmed.to_string()
    }
}

fn calculate_reading_time(plain: &str) -> i64 {
    let char_count = plain.chars().filter(|c| !c.is_whitespace()).count();
    let mins = (char_count as f64 / 450.0).ceil() as i64;
    mins.max(1)
}

pub(crate) fn parse_feed_bytes(bytes: &[u8], feed_url: &str) -> Result<ParsedFeed, String> {
    parse_feed_bytes_with_known(bytes, feed_url, |_| HashSet::new())
}

/// 解析订阅源，并在执行昂贵的 HTML 白名单净化前，借助 `known` 跳过已入库的 GUID。
pub(crate) fn parse_feed_bytes_with_known(
    bytes: &[u8],
    feed_url: &str,
    known: impl FnOnce(&[String]) -> HashSet<String>,
) -> Result<ParsedFeed, String> {
    let base = Url::parse(feed_url).ok();
    let feed = feed_rs::parser::parse(bytes)
        .map_err(|e| format!("订阅源格式解析失败（非有效 RSS/Atom/JSON Feed）：{e}"))?;

    let title = feed
        .title
        .as_ref()
        .map(|t| store::strip_html_to_plain(&t.content))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "未命名订阅源".to_string());

    let description = feed
        .description
        .as_ref()
        .map(|d| store::strip_html_to_plain(&d.content))
        .filter(|s| !s.is_empty());

    let site_url = feed
        .links
        .iter()
        .find(|l| l.rel.as_deref() != Some("self"))
        .or_else(|| feed.links.first())
        .and_then(|l| absolutise_http_url(&l.href, base.as_ref()));

    let site_base = site_url
        .as_deref()
        .and_then(|u| Url::parse(u).ok())
        .or_else(|| base.clone());

    let feed_image_url = feed
        .logo
        .as_ref()
        .and_then(|i| absolutise_http_url(&i.uri, site_base.as_ref()))
        .or_else(|| {
            feed.icon
                .as_ref()
                .and_then(|i| absolutise_http_url(&i.uri, site_base.as_ref()))
        });

    // 第一遍：仅计算轻量 GUID / 标题 / 链接用于去重与数据库短路。
    let mut seen_guids = HashSet::new();
    let mut pending = Vec::with_capacity(feed.entries.len());
    for entry in feed.entries {
        let article_title = entry
            .title
            .as_ref()
            .map(|t| store::strip_html_to_plain(&t.content))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "无标题".to_string());

        let link = entry
            .links
            .iter()
            .find(|l| l.rel.as_deref().is_none_or(|r| r == "alternate"))
            .or_else(|| entry.links.first())
            .and_then(|l| absolutise_http_url(&l.href, site_base.as_ref()))
            .unwrap_or_default();

        let guid = if !entry.id.trim().is_empty() {
            entry.id.trim().to_string()
        } else if !link.is_empty() {
            link.clone()
        } else {
            store::compute_dedupe_hash(&link, &article_title)
        };

        if !seen_guids.insert(guid.clone()) {
            continue;
        }
        pending.push((guid, article_title, link, entry));
    }

    let guid_list: Vec<String> = pending.iter().map(|(g, ..)| g.clone()).collect();
    let already_stored = known(&guid_list);
    drop(guid_list);

    let now = now_secs();
    let mut articles = Vec::with_capacity(pending.len().saturating_sub(already_stored.len()));

    for (guid, article_title, link, entry) in pending {
        if already_stored.contains(&guid) {
            continue;
        }

        let author = entry
            .authors
            .iter()
            .map(|a| a.name.trim())
            .find(|n| !n.is_empty() && !n.eq_ignore_ascii_case("author"))
            .map(str::to_string);

        let entry_base = Url::parse(&link).ok().or_else(|| site_base.clone());

        // 内容优先级：完整正文 -> 摘要 -> 媒体描述（原生兼容 YouTube Atom 源）。
        let raw_content = entry
            .content
            .as_ref()
            .and_then(|c| c.body.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| {
                entry
                    .summary
                    .as_ref()
                    .map(|s| s.content.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .or_else(|| {
                entry.media.iter().find_map(|m| {
                    m.description
                        .as_ref()
                        .map(|d| text_to_html(&d.content))
                        .filter(|s| !s.is_empty())
                })
            })
            .unwrap_or_default();

        let cleaned_html = sanitize_article_html(&raw_content, entry_base.as_ref());
        let plain_text = store::strip_html_to_plain(&cleaned_html);

        let summary_plain = entry
            .summary
            .as_ref()
            .map(|s| store::strip_html_to_plain(&s.content))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| plain_text.clone());
        let summary = extract_summary_from_plain(&summary_plain);

        let explicit_date = entry.published.or(entry.updated).map(|d| d.timestamp());
        let has_explicit_published_at = explicit_date.is_some();
        let published_at = explicit_date.unwrap_or(now);

        let reading_time_min = calculate_reading_time(&plain_text);

        // 提取播客/音频 Enclosure 及时长元数据
        let mut audio_url: Option<String> = None;
        let mut audio_type: Option<String> = None;
        let mut audio_duration: Option<i64> = None;

        for media in &entry.media {
            let group_duration = media.duration.map(|d| d.as_secs() as i64);
            for content in &media.content {
                if let Some(media_url) = content.url.as_ref() {
                    let u = media_url.as_str();
                    let mime = content
                        .content_type
                        .as_ref()
                        .map(|m| m.to_string())
                        .unwrap_or_default();
                    if is_audio_candidate(&mime, u) {
                        if let Some(resolved) = absolutise_http_url(u, entry_base.as_ref()) {
                            audio_url = Some(resolved);
                            audio_type = Some(if mime.is_empty() {
                                "audio/mpeg".to_string()
                            } else {
                                mime
                            });
                            audio_duration = content
                                .duration
                                .map(|d| d.as_secs() as i64)
                                .or(group_duration);
                            break;
                        }
                    }
                }
            }
            if audio_url.is_some() {
                break;
            }
        }

        if audio_url.is_none() {
            for enc_link in entry
                .links
                .iter()
                .filter(|l| l.rel.as_deref() == Some("enclosure"))
            {
                let mime = enc_link.media_type.as_deref().unwrap_or("");
                if is_audio_candidate(mime, &enc_link.href) {
                    if let Some(resolved) = absolutise_http_url(&enc_link.href, entry_base.as_ref())
                    {
                        audio_url = Some(resolved);
                        audio_type = Some(if mime.is_empty() {
                            "audio/mpeg".to_string()
                        } else {
                            mime.to_string()
                        });
                        break;
                    }
                }
            }
        }

        if audio_url.is_none() {
            if let Some(inline_audio) = extract_inline_audio_url(&cleaned_html, entry_base.as_ref())
            {
                audio_url = Some(inline_audio);
                audio_type = Some("audio/mpeg".to_string());
            }
        }

        // 提取封面图：media:thumbnail -> media:content(image/*) -> 正文首图 -> 频道 Logo
        let image_url = entry
            .media
            .iter()
            .flat_map(|m| m.thumbnails.iter())
            .find_map(|t| absolutise_http_url(&t.image.uri, entry_base.as_ref()))
            .or_else(|| {
                entry
                    .media
                    .iter()
                    .flat_map(|m| m.content.iter())
                    .find_map(|c| {
                        let is_img = c
                            .content_type
                            .as_ref()
                            .is_some_and(|m| m.ty().as_str().eq_ignore_ascii_case("image"));
                        if !is_img {
                            return None;
                        }
                        c.url
                            .as_ref()
                            .and_then(|u| absolutise_http_url(u.as_str(), entry_base.as_ref()))
                    })
            })
            .or_else(|| extract_inline_image_url(&cleaned_html, entry_base.as_ref()))
            .or_else(|| feed_image_url.clone());

        let dedupe_hash = store::compute_dedupe_hash(&link, &article_title);

        articles.push(store::ArticleInput {
            guid,
            title: article_title,
            author,
            url: link,
            content: cleaned_html,
            summary,
            published_at,
            has_explicit_published_at,
            reading_time_min,
            audio_url,
            audio_type,
            audio_duration,
            image_url,
            dedupe_hash,
            plain_text,
        });
    }

    Ok(ParsedFeed {
        title,
        description,
        site_url,
        articles,
    })
}

#[cfg(test)]
fn parse_feed_content(content: &str, feed_url: &str) -> Result<ParsedFeed, String> {
    parse_feed_bytes(content.as_bytes(), feed_url)
}

// -----------------------------------------------------------------------------
// Mindmap Outline Generator
// -----------------------------------------------------------------------------

pub fn convert_article_to_mindmap(article: &store::FeedArticle) -> String {
    let mut md = String::new();
    md.push_str(&format!("# {}\n\n", article.title.trim()));

    // Level 1: Article Metadata
    md.push_str("## 来源信息\n");
    md.push_str(&format!("- 来源：{}\n", article.channel_title));
    if let Some(author) = &article.author {
        md.push_str(&format!("- 作者：{}\n", author.trim()));
    }
    if article.published_at > 0 {
        if let Some(dt) = DateTime::from_timestamp(article.published_at, 0) {
            md.push_str(&format!("- 发布时间：{}\n", dt.format("%Y-%m-%d %H:%M")));
        }
    }
    if !article.url.is_empty() {
        md.push_str(&format!(
            "- 原文链接：[{}]({})\n",
            article.title.trim(),
            article.url
        ));
    }
    md.push('\n');

    // Level 1: Summary
    if !article.summary.is_empty() {
        md.push_str("## 核心摘要\n");
        for line in article.summary.lines() {
            let t = line.trim();
            if !t.is_empty() {
                md.push_str(&format!("- {t}\n"));
            }
        }
        md.push('\n');
    }

    // Level 1: Extracted Content Structure
    md.push_str("## 正文大纲与核心要点\n");

    let clean = store::strip_html_to_plain(&article.content);
    let mut paragraphs: Vec<&str> = clean
        .split(['。', '\n'])
        .map(str::trim)
        .filter(|line| line.chars().count() >= 15)
        .collect();

    if paragraphs.is_empty() {
        md.push_str("- 点击原文链接查看完整博客详情\n");
    } else {
        paragraphs.truncate(8);
        for (i, p) in paragraphs.iter().enumerate() {
            let snippet: String = p.chars().take(120).collect();
            md.push_str(&format!("### 要点 {}\n- {}\n", i + 1, snippet));
        }
    }

    md
}

// -----------------------------------------------------------------------------
// OPML Import & Export (Deterministic Sorted Output)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpmlOutlineItem {
    pub title: String,
    pub xml_url: String,
    pub html_url: Option<String>,
    pub category: String,
}

pub fn parse_opml(opml_xml: &str) -> Result<Vec<OpmlOutlineItem>, String> {
    let doc =
        roxmltree::Document::parse(opml_xml).map_err(|e| format!("解析 OPML 文件失败：{e}"))?;

    let mut items = Vec::new();
    let body = doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("body"))
        .ok_or_else(|| "OPML 缺少 <body> 节点".to_string())?;

    for node in body
        .children()
        .filter(|c| c.is_element() && c.tag_name().name().eq_ignore_ascii_case("outline"))
    {
        extract_opml_node(node, "默认分类", &mut items);
    }

    Ok(items)
}

fn extract_opml_node(node: Node, parent_category: &str, items: &mut Vec<OpmlOutlineItem>) {
    let xml_url = node
        .attribute("xmlUrl")
        .or_else(|| node.attribute("xmlurl"))
        .map(str::trim);

    let current_title = node
        .attribute("text")
        .or_else(|| node.attribute("title"))
        .unwrap_or("未命名订阅")
        .trim();

    if let Some(url) = xml_url {
        if !url.is_empty() {
            items.push(OpmlOutlineItem {
                title: current_title.to_string(),
                xml_url: url.to_string(),
                html_url: node
                    .attribute("htmlUrl")
                    .or_else(|| node.attribute("htmlurl"))
                    .map(|s| s.trim().to_string()),
                category: parent_category.to_string(),
            });
            return;
        }
    }

    // 保留多级嵌套目录路径（如 财经 / 央行），避免扁平化丢失层级
    let new_category = if !current_title.is_empty() {
        if parent_category == "默认分类" {
            current_title.to_string()
        } else {
            format!("{parent_category} / {current_title}")
        }
    } else {
        parent_category.to_string()
    };

    for child in node
        .children()
        .filter(|c| c.is_element() && c.tag_name().name().eq_ignore_ascii_case("outline"))
    {
        extract_opml_node(child, &new_category, items);
    }
}

pub fn generate_opml(channels: &[store::FeedChannel]) -> String {
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\">\n<head>\n  <title>Seamind 博客与 RSS 订阅源导出</title>\n</head>\n<body>\n",
    );

    // 使用 BTreeMap 保证每次导出分类与频道顺序稳定可复现
    let mut map: BTreeMap<&str, Vec<&store::FeedChannel>> = BTreeMap::new();
    for ch in channels {
        map.entry(ch.category.as_str()).or_default().push(ch);
    }

    for (cat, mut chs) in map {
        chs.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
        xml.push_str(&format!(
            "  <outline text=\"{}\" title=\"{}\">\n",
            escape_xml(cat),
            escape_xml(cat)
        ));
        for ch in chs {
            let html_attr = ch
                .site_url
                .as_deref()
                .map(|u| format!(" htmlUrl=\"{}\"", escape_xml(u)))
                .unwrap_or_default();
            xml.push_str(&format!(
                "    <outline type=\"rss\" text=\"{}\" title=\"{}\" xmlUrl=\"{}\"{} />\n",
                escape_xml(&ch.title),
                escape_xml(&ch.title),
                escape_xml(&ch.url),
                html_attr
            ));
        }
        xml.push_str("  </outline>\n");
    }

    xml.push_str("</body>\n</opml>\n");
    xml
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

// -----------------------------------------------------------------------------
// Tauri Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn feed_get_overview(app: AppHandle) -> Result<store::FeedOverview, String> {
    tokio::task::spawn_blocking(move || with_read_db(&app, store::get_feed_overview))
        .await
        .map_err(|e| format!("执行获取概览任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_get_home(app: AppHandle, request: feed_home::HomeRequest) -> Result<feed_home::FeedHome, String> {
    tokio::task::spawn_blocking(move || with_read_db(&app, |conn| feed_home::build(conn, request, now_secs())))
        .await.map_err(|error| format!("生成简报失败：{error}"))?
}

#[tauri::command]
pub async fn feed_validate_home_rules(interests: String, mutes: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || feed_home::validate_rules(&interests, &mutes))
        .await.map_err(|error| format!("校验简报规则失败：{error}"))?
}

#[tauri::command]
pub async fn feed_set_home_layout(app: AppHandle, category: String, layout: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || with_db(&app, |conn| feed_home::set_layout(conn, &category, &layout, now_secs())))
        .await.map_err(|error| format!("保存简报版式失败：{error}"))?
}

#[tauri::command]
pub async fn feed_mark_engaged(app: AppHandle, id: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || with_db(&app, |conn| {
        conn.execute("UPDATE feed_articles SET engaged = 1 WHERE id = ?1 AND engaged = 0", [&id])
            .map(|_| ()).map_err(|error| error.to_string())
    })).await.map_err(|error| format!("记录深度阅读失败：{error}"))?
}

#[tauri::command]
pub async fn feed_list_channels(app: AppHandle) -> Result<Vec<store::FeedChannel>, String> {
    tokio::task::spawn_blocking(move || with_read_db(&app, store::list_channels))
        .await
        .map_err(|e| format!("执行查询订阅源任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_create_category(app: AppHandle, name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| store::create_category(conn, &name, now_secs()))
    })
    .await
    .map_err(|e| format!("创建订阅分类任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_seed_default_sources(
    app: AppHandle,
    force: Option<bool>,
) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            store::seed_default_sources(conn, now_secs(), force.unwrap_or(false))
        })
    })
    .await
    .map_err(|e| format!("预置订阅源任务失败：{e}"))?
}

fn cleanup_article_sidecar_assets(app: &AppHandle, assets: Vec<(String, Option<String>)>) {
    if assets.is_empty() {
        return;
    }
    let app_handle = app.clone();
    tokio::task::spawn_blocking(move || {
        for (article_id, audio_url) in assets {
            feed_asr::remove_cached_article_audio(&app_handle, &article_id, audio_url.as_deref());
            feed_translation::remove_article_translation_files(&app_handle, &article_id);
        }
    });
}

fn dir_size_bytes(path: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_dir() {
                total = total.saturating_add(dir_size_bytes(&p));
            } else {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

fn spawn_single_icon_fetch(app: AppHandle, channel_id: String, site_or_feed_url: String) {
    tokio::spawn(async move {
        let Ok(client) = shared_client(&app) else {
            return;
        };
        let icon = feed_discover::fetch_favicon_data_uri(&client, &site_or_feed_url)
            .await
            .unwrap_or_default();
        let _ = tokio::task::spawn_blocking(move || {
            let _ = with_db(&app, |conn| store::set_channel_icon(conn, &channel_id, &icon));
        })
        .await;
    });
}

#[tauri::command]
pub async fn feed_sync_missing_icons(app: AppHandle) -> Result<usize, String> {
    let app_list = app.clone();
    let missing = tokio::task::spawn_blocking(move || {
        with_db(&app_list, store::list_channels_missing_icon)
    })
    .await
    .map_err(|e| format!("查询缺失图标订阅源失败：{e}"))??;

    if missing.is_empty() {
        return Ok(0);
    }

    let client = shared_client(&app)?;
    let semaphore = Arc::new(Semaphore::new(ICON_CONCURRENCY));
    let mut tasks = Vec::with_capacity(missing.len());
    for (channel_id, target_url) in missing {
        let sem = semaphore.clone();
        let cli = client.clone();
        let app_handle = app.clone();
        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire().await.ok()?;
            let icon = feed_discover::fetch_favicon_data_uri(&cli, &target_url).await;
            let found = icon.is_some();
            let stored_value = icon.unwrap_or_default();
            let _ = tokio::task::spawn_blocking(move || {
                let _ = with_db(&app_handle, |conn| {
                    store::set_channel_icon(conn, &channel_id, &stored_value)
                });
            })
            .await;
            Some(found)
        }));
    }

    let mut fetched_count = 0usize;
    for t in tasks {
        if let Ok(Some(true)) = t.await {
            fetched_count += 1;
        }
    }
    Ok(fetched_count)
}

#[tauri::command]
pub fn feed_cancel_refresh(app: AppHandle) -> Result<(), String> {
    let state = app.state::<FeedDbState>();
    state.refresh_cancel.store(true, Ordering::SeqCst);
    state.refresh_cancel_notify.notify_waiters();
    Ok(())
}

#[tauri::command]
pub async fn feed_refresh_channels(app: AppHandle, ids: Vec<String>) -> Result<usize, String> {
    let state = app.state::<FeedDbState>();
    let refresh_lock = state.refresh_lock.clone();
    let cancel_flag = state.refresh_cancel.clone();
    let cancel_notify = state.refresh_cancel_notify.clone();
    let _guard = refresh_lock.lock().await;

    cancel_flag.store(false, Ordering::SeqCst);

    // 去重并按「置顶源 → 图文文章源 → 其余文章源 → 播客/音频源」优先级排序
    let mut seen = HashSet::new();
    let mut unique_ids: Vec<String> = ids
        .into_iter()
        .filter(|id| !id.trim().is_empty() && seen.insert(id.clone()))
        .collect();

    if unique_ids.is_empty() {
        let _ = app.emit(
            "feed-refresh-progress",
            FeedRefreshProgress {
                done: 0,
                total: 0,
                succeeded: 0,
                failed: 0,
                new_articles: 0,
                finished: true,
                cancelled: false,
            },
        );
        return Ok(0);
    }

    let app_prio = app.clone();
    let priorities = tokio::task::spawn_blocking(move || {
        with_read_db(&app_prio, store::list_refresh_priorities)
    })
    .await
    .map_err(|e| format!("查询订阅源刷新优先级任务失败：{e}"))?
    .unwrap_or_default();

    unique_ids.sort_by_key(|id| {
        priorities
            .get(id)
            .map(|meta| meta.priority_key())
            .unwrap_or((3, 0, 0))
    });

    // 批量刷新时跳过 3 分钟内刚刷新成功的源及近期出错冷却中的源；
    // 若全部源都在冷却期内（用户主动再次点击刷新），则不跳过，保证手动操作始终有效。
    let now = now_secs();
    let ordered_ids = if unique_ids.len() > 1 {
        let filtered: Vec<String> = unique_ids
            .iter()
            .filter(|id| {
                let Some(meta) = priorities.get(*id) else {
                    return true;
                };
                if meta.pinned {
                    // 置顶源仅跳过 60 秒内刚成功刷新的，保证随时优先更新
                    return !(meta.sync_status == "idle"
                        && meta.last_sync_at > 0
                        && now.saturating_sub(meta.last_sync_at) < 60);
                }
                if meta.sync_status == "idle"
                    && meta.last_sync_at > 0
                    && now.saturating_sub(meta.last_sync_at) < RECENT_SYNC_SKIP_SECS
                {
                    return false;
                }
                if meta.sync_status == "error"
                    && meta.last_sync_at > 0
                    && now.saturating_sub(meta.last_sync_at) < ERROR_COOLDOWN_SECS
                {
                    return false;
                }
                true
            })
            .cloned()
            .collect();
        if filtered.is_empty() {
            unique_ids
        } else {
            filtered
        }
    } else {
        unique_ids
    };

    let total = ordered_ids.len();
    let _ = app.emit(
        "feed-refresh-progress",
        FeedRefreshProgress {
            done: 0,
            total,
            succeeded: 0,
            failed: 0,
            new_articles: 0,
            finished: false,
            cancelled: false,
        },
    );

    let queue = Arc::new(Mutex::new(VecDeque::from(ordered_ids)));
    let done_count = Arc::new(AtomicUsize::new(0));
    let succeeded_count = Arc::new(AtomicUsize::new(0));
    let failed_count = Arc::new(AtomicUsize::new(0));
    let new_articles_count = Arc::new(AtomicUsize::new(0));
    let last_emit = Arc::new(Mutex::new(Instant::now() - PROGRESS_EMIT_INTERVAL));

    let client = batch_client(&app)?;
    let worker_count = REFRESH_CONCURRENCY.min(total).max(1);
    let mut workers = Vec::with_capacity(worker_count);

    for _ in 0..worker_count {
        let app_handle = app.clone();
        let queue = queue.clone();
        let client = client.clone();
        let cancel_flag = cancel_flag.clone();
        let cancel_notify = cancel_notify.clone();
        let done_count = done_count.clone();
        let succeeded_count = succeeded_count.clone();
        let failed_count = failed_count.clone();
        let new_articles_count = new_articles_count.clone();
        let last_emit = last_emit.clone();

        workers.push(tokio::spawn(async move {
            loop {
                if cancel_flag.load(Ordering::Relaxed) {
                    break;
                }
                let next_id = {
                    let mut guard = match queue.lock() {
                        Ok(g) => g,
                        Err(_) => break,
                    };
                    guard.pop_front()
                };
                let Some(id) = next_id else {
                    break;
                };

                let res = refresh_channel_internal(
                    app_handle.clone(),
                    id,
                    client.clone(),
                    false,
                    Some((cancel_flag.clone(), cancel_notify.clone())),
                )
                .await;

                if cancel_flag.load(Ordering::Relaxed) {
                    break;
                }

                let added = match res {
                    Ok(count) => {
                        succeeded_count.fetch_add(1, Ordering::Relaxed);
                        if count > 0 {
                            new_articles_count.fetch_add(count, Ordering::Relaxed);
                        }
                        count
                    }
                    Err(_) => {
                        failed_count.fetch_add(1, Ordering::Relaxed);
                        0
                    }
                };
                let done = done_count.fetch_add(1, Ordering::Relaxed) + 1;

                let should_emit = if done >= total {
                    true
                } else if let Ok(mut guard) = last_emit.lock() {
                    let min_interval = if added > 0 {
                        Duration::from_millis(120)
                    } else {
                        PROGRESS_EMIT_INTERVAL
                    };
                    if guard.elapsed() >= min_interval {
                        *guard = Instant::now();
                        true
                    } else {
                        false
                    }
                } else {
                    false
                };

                if should_emit {
                    let _ = app_handle.emit(
                        "feed-refresh-progress",
                        FeedRefreshProgress {
                            done,
                            total,
                            succeeded: succeeded_count.load(Ordering::Relaxed),
                            failed: failed_count.load(Ordering::Relaxed),
                            new_articles: new_articles_count.load(Ordering::Relaxed),
                            finished: false,
                            cancelled: false,
                        },
                    );
                }
            }
        }));
    }

    for worker in workers {
        let _ = worker.await;
    }

    let total_new = new_articles_count.load(Ordering::Relaxed);
    let was_cancelled = cancel_flag.load(Ordering::Relaxed);

    let _ = app.emit(
        "feed-refresh-progress",
        FeedRefreshProgress {
            done: done_count.load(Ordering::Relaxed),
            total,
            succeeded: succeeded_count.load(Ordering::Relaxed),
            failed: failed_count.load(Ordering::Relaxed),
            new_articles: total_new,
            finished: true,
            cancelled: was_cancelled,
        },
    );

    if total_new > 500 {
        let app_wal = app.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let _ = with_db(&app_wal, |conn| {
                store::wal_checkpoint_truncate(conn);
                Ok(())
            });
        })
        .await;
    }

    // 未取消时异步补全缺失站点图标，不阻塞刷新返回。
    if !was_cancelled {
        let app_icons = app.clone();
        tokio::spawn(async move {
            let _ = feed_sync_missing_icons(app_icons).await;
        });
    }

    Ok(total_new)
}

#[tauri::command]
pub async fn feed_add_channel(
    app: AppHandle,
    url: String,
    category: Option<String>,
    custom_title: Option<String>,
) -> Result<store::FeedChannel, String> {
    let clean_input = url.trim().to_string();
    if clean_input.is_empty() {
        return Err("订阅源或网站地址不能为空".to_string());
    }

    let client = shared_client(&app)?;
    let discovered = feed_discover::resolve_feed(&client, &clean_input).await?;
    let resolved_url = discovered.url;
    let parsed = discovered.parsed;
    let etag = discovered.etag;
    let last_modified = discovered.last_modified;

    let title = custom_title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(parsed.title);

    let icon_target = parsed
        .site_url
        .clone()
        .unwrap_or_else(|| resolved_url.clone());

    let input = store::ChannelInput {
        id: None,
        url: resolved_url,
        title,
        description: parsed.description,
        site_url: parsed.site_url,
        category,
    };

    let app_clone = app.clone();
    let (channel, article_count) =
        tokio::task::spawn_blocking(move || -> Result<(store::FeedChannel, usize), String> {
            with_db(&app_clone, |conn| {
                let now = now_secs();
                let ch = store::upsert_channel(conn, &input, now)?;
                store::upsert_articles(conn, &ch.id, &parsed.articles, now)?;
                store::update_channel_http_cache(
                    conn,
                    &ch.id,
                    etag.as_deref(),
                    last_modified.as_deref(),
                    now,
                )?;
                store::update_channel_sync_status(conn, &ch.id, "idle", None, now)?;
                Ok((ch, parsed.articles.len()))
            })
        })
        .await
        .map_err(|e| format!("保存订阅源任务失败：{e}"))??;

    spawn_single_icon_fetch(app, channel.id.clone(), icon_target);

    println!(
        "添加订阅源成功：{} (共导入 {} 篇文章{})",
        channel.title,
        article_count,
        if discovered.discovered {
            "，已自动发现订阅地址"
        } else {
            ""
        }
    );
    Ok(channel)
}

#[tauri::command]
pub async fn feed_update_channel(
    app: AppHandle,
    id: String,
    title: String,
    category: Option<String>,
) -> Result<store::FeedChannel, String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            let now = now_secs();
            let input = store::ChannelInput {
                id: Some(id),
                url: String::new(),
                title,
                description: None,
                site_url: None,
                category,
            };
            store::upsert_channel(conn, &input, now)
        })
    })
    .await
    .map_err(|e| format!("更新订阅源任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_delete_channel(app: AppHandle, id: String) -> Result<(), String> {
    let app_for_db = app.clone();
    let id_for_db = id.clone();
    let assets = tokio::task::spawn_blocking(move || {
        with_db(&app_for_db, |conn| {
            let assets = store::list_channel_article_assets(conn, &id_for_db)?;
            store::delete_channel(conn, &id_for_db)?;
            Ok(assets)
        })
    })
    .await
    .map_err(|e| format!("删除订阅源任务失败：{e}"))??;

    // 级联回收该频道下所有文章的播客音频缓存、ASR 字幕和本地译文，杜绝孤儿文件。
    tokio::task::spawn_blocking(move || {
        for (article_id, audio_url) in assets {
            feed_asr::remove_cached_article_audio(&app, &article_id, audio_url.as_deref());
            feed_translation::remove_article_translation_files(&app, &article_id);
        }
    })
    .await
    .ok();

    Ok(())
}

async fn refresh_channel_internal(
    app: AppHandle,
    id: String,
    client: reqwest::Client,
    mark_syncing: bool,
    cancel: Option<(Arc<AtomicBool>, Arc<Notify>)>,
) -> Result<usize, String> {
    if cancel
        .as_ref()
        .is_some_and(|(flag, _)| flag.load(Ordering::Relaxed))
    {
        return Ok(0);
    }

    let app_clone = app.clone();
    let id_clone = id.clone();
    let ch_opt =
        tokio::task::spawn_blocking(move || -> Result<Option<store::FeedChannel>, String> {
            if mark_syncing {
                with_db(&app_clone, |conn| {
                    let ch = store::get_channel(conn, &id_clone)?;
                    if ch.is_some() {
                        let _ =
                            store::update_channel_sync_status(conn, &id_clone, "syncing", None, 0);
                    }
                    Ok(ch)
                })
            } else {
                // 批量刷新时跳过写 "syncing" 状态，省去上百次 SQLite 写锁争用
                with_read_db(&app_clone, |conn| store::get_channel(conn, &id_clone))
            }
        })
        .await
        .map_err(|e| format!("获取订阅源失败：{e}"))??;

    let ch = ch_opt.ok_or_else(|| "订阅源不存在".to_string())?;

    let fetch_future = fetch_feed_bytes(
        &client,
        &ch.url,
        ch.etag.as_deref(),
        ch.last_modified.as_deref(),
    );

    let fetch_res = if let Some((flag, notify)) = cancel.as_ref() {
        if flag.load(Ordering::Relaxed) {
            return Ok(0);
        }
        tokio::select! {
            biased;
            _ = notify.notified() => {
                return Ok(0);
            }
            res = fetch_future => res,
        }
    } else {
        fetch_future.await
    };

    if cancel
        .as_ref()
        .is_some_and(|(flag, _)| flag.load(Ordering::Relaxed))
    {
        return Ok(0);
    }

    let fetched = match fetch_res {
        Ok(outcome) => outcome,
        Err(msg) => {
            let app_err = app.clone();
            let ch_id = ch.id.clone();
            let msg_clone = msg.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let _ = with_db(&app_err, |conn| {
                    store::update_channel_sync_status(
                        conn,
                        &ch_id,
                        "error",
                        Some(&msg_clone),
                        now_secs(),
                    )
                });
            })
            .await;
            return Err(msg);
        }
    };

    let (bytes, final_url, etag, last_modified) = match fetched {
        FetchOutcome::NotModified => {
            let app_nm = app.clone();
            let ch_id = ch.id.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let _ = with_db(&app_nm, |conn| {
                    store::update_channel_sync_status(conn, &ch_id, "idle", None, now_secs())
                });
            })
            .await;
            return Ok(0);
        }
        FetchOutcome::Fetched {
            bytes,
            final_url,
            etag,
            last_modified,
        } => (bytes, final_url, etag, last_modified),
    };

    let app_parse = app.clone();
    let ch_id_parse = ch.id.clone();
    let parsed_result = tokio::task::spawn_blocking(move || {
        parse_feed_bytes_with_known(&bytes, &final_url, |guids| {
            with_read_db(&app_parse, |conn| {
                Ok(store::stored_guids_for_channel(conn, &ch_id_parse, guids))
            })
            .unwrap_or_default()
        })
    })
    .await
    .map_err(|e| format!("解析订阅源任务失败：{e}"))?;

    let parsed = match parsed_result {
        Ok(p) => p,
        Err(e) => {
            let app_err = app.clone();
            let ch_id = ch.id.clone();
            let e_clone = e.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let _ = with_db(&app_err, |conn| {
                    store::update_channel_sync_status(
                        conn,
                        &ch_id,
                        "error",
                        Some(&e_clone),
                        now_secs(),
                    )
                });
            })
            .await;
            return Err(e);
        }
    };

    let app_save = app.clone();
    let ch_id = ch.id.clone();
    let (new_count, pruned_assets) =
        tokio::task::spawn_blocking(move || -> Result<(usize, Vec<(String, Option<String>)>), String> {
            with_db(&app_save, |conn| {
                let now = now_secs();
                let count = store::upsert_articles(conn, &ch_id, &parsed.articles, now)?;
                let pruned = store::enforce_channel_keep_limit(conn, &ch_id)?;
                store::update_channel_metadata(
                    conn,
                    &ch_id,
                    Some(&parsed.title),
                    parsed.description.as_deref(),
                    parsed.site_url.as_deref(),
                    now,
                )?;
                store::update_channel_http_cache(
                    conn,
                    &ch_id,
                    etag.as_deref(),
                    last_modified.as_deref(),
                    now,
                )?;
                store::update_channel_sync_status(conn, &ch_id, "idle", None, now)?;
                Ok((count, pruned))
            })
        })
        .await
        .map_err(|e| format!("更新文章数据任务失败：{e}"))??;

    cleanup_article_sidecar_assets(&app, pruned_assets);

    Ok(new_count)
}

#[tauri::command]
pub async fn feed_refresh_channel(app: AppHandle, id: String) -> Result<usize, String> {
    let client = shared_client(&app)?;
    refresh_channel_internal(app, id, client, true, None).await
}

#[tauri::command]
pub async fn feed_refresh_all_channels(app: AppHandle) -> Result<usize, String> {
    let channels = feed_list_channels(app.clone()).await?;
    let ids = channels.into_iter().map(|ch| ch.id).collect();
    feed_refresh_channels(app, ids).await
}

#[tauri::command]
pub async fn feed_list_articles(
    app: AppHandle,
    filter: store::ArticleFilter,
) -> Result<Vec<store::FeedArticle>, String> {
    tokio::task::spawn_blocking(move || with_read_db(&app, |conn| store::list_articles(conn, &filter)))
        .await
        .map_err(|e| format!("获取文章列表任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_get_article(
    app: AppHandle,
    id: String,
) -> Result<Option<store::FeedArticle>, String> {
    tokio::task::spawn_blocking(move || with_read_db(&app, |conn| store::get_article(conn, &id)))
        .await
        .map_err(|e| format!("获取文章详情任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_set_article_read(
    app: AppHandle,
    id: String,
    read_status: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            store::set_article_read_status(conn, &id, &read_status)
        })
    })
    .await
    .map_err(|e| format!("设置文章已读状态失败：{e}"))?
}

#[tauri::command]
pub async fn feed_set_article_starred(
    app: AppHandle,
    id: String,
    starred: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| store::set_article_starred(conn, &id, starred))
    })
    .await
    .map_err(|e| format!("设置文章收藏状态失败：{e}"))?
}

#[tauri::command]
pub async fn feed_mark_all_read(
    app: AppHandle,
    channel_id: Option<String>,
    category: Option<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            store::mark_all_read(conn, channel_id.as_deref(), category.as_deref())
        })
    })
    .await
    .map_err(|e| format!("批量标记已读失败：{e}"))?
}

#[tauri::command]
pub async fn feed_article_to_mindmap(app: AppHandle, id: String) -> Result<String, String> {
    let article_opt = feed_get_article(app.clone(), id.clone()).await?;
    let article = article_opt.ok_or_else(|| "文章不存在".to_string())?;
    if let Err(error) = feed_mark_engaged(app, id).await {
        eprintln!("记录导图阅读失败：{error}");
    }
    Ok(convert_article_to_mindmap(&article))
}

#[tauri::command]
pub async fn feed_import_opml(
    app: AppHandle,
    items: Option<Vec<OpmlOutlineItem>>,
    opml_xml: Option<String>,
) -> Result<usize, String> {
    let list = if let Some(items) = items {
        items
    } else if let Some(xml) = opml_xml {
        parse_opml(&xml)?
    } else {
        return Ok(0);
    };

    if list.is_empty() {
        return Ok(0);
    }

    let inputs: Vec<store::ChannelInput> = list
        .into_iter()
        .map(|item| store::ChannelInput {
            id: None,
            url: item.xml_url,
            title: item.title,
            description: None,
            site_url: item.html_url,
            category: Some(item.category),
        })
        .collect();

    let imported_ids = tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            store::batch_import_channels(conn, &inputs, now_secs())
        })
    })
    .await
    .map_err(|e| format!("批量导入 OPML 任务失败：{e}"))??;

    Ok(imported_ids.len())
}

#[tauri::command]
pub fn feed_parse_opml(opml_xml: String) -> Result<Vec<OpmlOutlineItem>, String> {
    parse_opml(&opml_xml)
}

#[tauri::command]
pub async fn feed_export_opml(app: AppHandle) -> Result<String, String> {
    let channels = feed_list_channels(app).await?;
    Ok(generate_opml(&channels))
}

#[tauri::command]
pub async fn feed_save_opml_file(app: AppHandle, path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("导出文件路径不能为空".to_string());
    }
    let xml = feed_export_opml(app).await?;
    std::fs::write(trimmed, xml).map_err(|e| format!("写入 OPML 文件失败：{e}"))
}

#[tauri::command]
pub async fn feed_load_full_article(
    app: AppHandle,
    id: String,
) -> Result<store::FeedArticle, String> {
    let app_get = app.clone();
    let id_get = id.clone();
    let article = tokio::task::spawn_blocking(move || {
        with_db(&app_get, |conn| store::get_article(conn, &id_get))
    })
    .await
    .map_err(|e| format!("读取文章信息失败：{e}"))??
    .ok_or_else(|| "文章不存在".to_string())?;

    if article.url.trim().is_empty() {
        return Err("该文章没有可用的原文链接，无法抓取全文".to_string());
    }

    let client = shared_client(&app)?;
    let Some(full_html) = feed_readable::fetch_full_article_html(&client, &article.url).await?
    else {
        return Err("未能从原网页提取出比当前更完整的正文内容，可点击“原文”在浏览器查看".to_string());
    };

    let plain_text = store::strip_html_to_plain(&full_html);
    let current_plain_len = store::strip_html_to_plain(&article.content).len();
    if plain_text.len() <= current_plain_len && !article.content.trim().is_empty() {
        return Err("当前阅读器已包含完整正文，无需替换".to_string());
    }
    let reading_time_min = calculate_reading_time(&plain_text);

    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            store::save_article_full_content(conn, &id, &full_html, &plain_text, reading_time_min)
        })
    })
    .await
    .map_err(|e| format!("保存全文任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_revert_full_article(
    app: AppHandle,
    id: String,
) -> Result<store::FeedArticle, String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| store::revert_article_full_content(conn, &id))
    })
    .await
    .map_err(|e| format!("恢复摘要任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_set_channel_options(
    app: AppHandle,
    id: String,
    pinned: Option<bool>,
    always_load_full: Option<bool>,
    keep_limit: Option<i64>,
) -> Result<store::FeedChannel, String> {
    tokio::task::spawn_blocking(move || {
        with_db(&app, |conn| {
            store::set_channel_options(conn, &id, pinned, always_load_full, keep_limit, now_secs())
        })
    })
    .await
    .map_err(|e| format!("更新订阅源设置失败：{e}"))?
}

#[tauri::command]
pub async fn feed_delete_category(app: AppHandle, name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || with_db(&app, |conn| store::delete_category(conn, &name)))
        .await
        .map_err(|e| format!("删除分类任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_rename_category(app: AppHandle, name: String, new_name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || with_db(&app, |conn| store::rename_category(conn, &name, &new_name, now_secs())))
        .await.map_err(|error| format!("重命名订阅分类失败：{error}"))?
}

#[tauri::command]
pub async fn feed_storage_info(app: AppHandle) -> Result<store::FeedStorageStats, String> {
    tokio::task::spawn_blocking(move || {
        let db_path = database_path(&app)?;
        let wal_path = db_path.with_extension("sqlite3-wal");
        let db_bytes = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
        let wal_bytes = std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);

        let local_dir = feed_data_dir(&app)?;
        let audio_cache_bytes = dir_size_bytes(&local_dir.join("feed-audio-cache"))
            .saturating_add(dir_size_bytes(&local_dir.join("feed-asr-cues")));
        let mut translation_bytes = dir_size_bytes(&local_dir.join("feed_translations"));
        if let Ok(roaming) = app.path().app_data_dir() {
            if roaming != local_dir {
                translation_bytes = translation_bytes
                    .saturating_add(dir_size_bytes(&roaming.join("feed_translations")));
            }
        }

        let (reclaimable_bytes, total_articles, full_text_count, full_text_bytes) =
            with_db(&app, store::db_storage_metrics)?;

        Ok(store::FeedStorageStats {
            db_bytes,
            wal_bytes,
            reclaimable_bytes,
            total_articles,
            full_text_count,
            full_text_bytes,
            audio_cache_bytes,
            translation_bytes,
        })
    })
    .await
    .map_err(|e| format!("统计存储占用任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_prune_old_read(app: AppHandle, days: i64) -> Result<usize, String> {
    let app_db = app.clone();
    let doomed = tokio::task::spawn_blocking(move || {
        with_db(&app_db, |conn| {
            store::prune_old_read_articles(conn, days, now_secs())
        })
    })
    .await
    .map_err(|e| format!("清理过期已读文章失败：{e}"))??;

    let deleted_count = doomed.len();
    cleanup_article_sidecar_assets(&app, doomed);
    Ok(deleted_count)
}

#[tauri::command]
pub async fn feed_clear_full_text_cache(app: AppHandle) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || with_db(&app, store::clear_all_full_text_cache))
        .await
        .map_err(|e| format!("释放全文缓存任务失败：{e}"))?
}

#[tauri::command]
pub async fn feed_compact_database(app: AppHandle) -> Result<store::FeedStorageStats, String> {
    let app_compact = app.clone();
    tokio::task::spawn_blocking(move || {
        // 压缩前释放只读连接，避免阻塞 VACUUM，后续读操作会自动重建只读连接
        if let Ok(mut guard) = app_compact.state::<FeedDbState>().read_conn.lock() {
            *guard = None;
        }
        with_db(&app_compact, store::compact_database)
    })
    .await
    .map_err(|e| format!("压缩数据库任务失败：{e}"))??;
    feed_storage_info(app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rss_xml_parsing() {
        let sample_rss = r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Rust 官方技术博客</title>
    <link>https://blog.rust-lang.org</link>
    <description>Empowering everyone to build reliable and efficient software.</description>
    <item>
      <title>Announcing Rust 1.80.0</title>
      <link>https://blog.rust-lang.org/2024/07/25/Rust-1.80.0.html</link>
      <guid>https://blog.rust-lang.org/2024/07/25/Rust-1.80.0.html</guid>
      <pubDate>Thu, 25 Jul 2024 00:00:00 +0000</pubDate>
      <description>&lt;p&gt;The Rust team is happy to announce a new version of Rust, 1.80.0.&lt;/p&gt;</description>
    </item>
  </channel>
</rss>"#;

        let parsed = parse_feed_content(sample_rss, "https://blog.rust-lang.org/feed.xml").unwrap();
        assert_eq!(parsed.title, "Rust 官方技术博客");
        assert_eq!(parsed.articles.len(), 1);
        assert_eq!(parsed.articles[0].title, "Announcing Rust 1.80.0");
        assert!(parsed.articles[0].has_explicit_published_at);
        assert!(parsed.articles[0].summary.contains("Rust team"));
    }

    #[test]
    fn test_atom_xml_parsing() {
        let sample_atom = r#"<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>阮一峰的网络日志</title>
  <link href="http://www.ruanyifeng.com/blog/" rel="alternate"/>
  <subtitle>科技爱好者周刊</subtitle>
  <entry>
    <title>科技爱好者周刊（第 300 期）</title>
    <link href="http://www.ruanyifeng.com/blog/2024/05/weekly-issue-300.html"/>
    <id>tag:ruanyifeng.com,2024:/blog/weekly-issue-300</id>
    <published>2024-05-17T09:00:00Z</published>
    <summary>这里记录每周值得分享的科技内容。</summary>
    <content type="html">&lt;p&gt;本周的主题是AI智能体发展。&lt;/p&gt;</content>
  </entry>
</feed>"#;

        let parsed =
            parse_feed_content(sample_atom, "http://www.ruanyifeng.com/blog/atom.xml").unwrap();
        assert_eq!(parsed.title, "阮一峰的网络日志");
        assert_eq!(parsed.articles.len(), 1);
        assert_eq!(parsed.articles[0].title, "科技爱好者周刊（第 300 期）");
    }

    #[test]
    fn sanitiser_blocks_hostile_markup_and_rewrites_relative_urls() {
        let hostile = r#"<p style="position:fixed;inset:0" onclick="alert(1)">Hi <geolocation>x</geolocation></p><script>evil()</script><img src="/img/a.png" onerror="boom()"><a href="/post/1">Read</a><a href="javascript:alert(1)">Bad</a>"#;
        let base = Url::parse("https://blog.example.com/feed.xml").unwrap();
        let cleaned = sanitize_article_html(hostile, Some(&base));
        assert!(!cleaned.contains("<script"));
        assert!(!cleaned.contains("<geolocation"));
        assert!(!cleaned.contains("position:fixed"));
        assert!(!cleaned.contains("onclick"));
        assert!(!cleaned.contains("onerror"));
        assert!(!cleaned.contains("javascript:"));
        assert!(cleaned.contains("https://blog.example.com/img/a.png"));
        assert!(cleaned.contains("https://blog.example.com/post/1"));
    }

    #[test]
    fn ssrf_validator_rejects_local_and_private_hosts() {
        assert!(validate_public_feed_url("https://blog.rust-lang.org/feed.xml").is_ok());
        assert!(validate_public_feed_url("http://127.0.0.1:8080/rss").is_err());
        assert!(validate_public_feed_url("http://localhost/feed").is_err());
        assert!(validate_public_feed_url("http://192.168.1.1/feed").is_err());
        assert!(validate_public_feed_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn test_mindmap_conversion() {
        let art = store::FeedArticle {
            id: "1".to_string(),
            channel_id: "c1".to_string(),
            channel_title: "Rust 官方博客".to_string(),
            guid: "g1".to_string(),
            title: "Rust 性能优化指北".to_string(),
            author: Some("The Rust Team".to_string()),
            url: "https://example.com/perf".to_string(),
            content: "<p>第一段关于编译器优化，第二段关于内存对齐与缓存友好性。</p>".to_string(),
            summary: "系统性介绍 Rust 性能调优要点。".to_string(),
            published_at: 1716000000,
            read_status: "unread".to_string(),
            starred: true,
            reading_time_min: 3,
            created_at: 1716000000,
            audio_url: None,
            audio_type: None,
            audio_duration: None,
            image_url: None,
            has_full_content: false,
        };

        let md = convert_article_to_mindmap(&art);
        assert!(md.contains("# Rust 性能优化指北"));
        assert!(md.contains("## 来源信息"));
        assert!(md.contains("## 核心摘要"));
    }

    #[test]
    fn test_opml_import_export_preserves_nested_folders() {
        let sample_opml = r#"<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Feeds</title></head>
  <body>
    <outline text="技术开发" title="技术开发">
      <outline text="系统编程" title="系统编程">
        <outline type="rss" text="Rust Blog" title="Rust Blog" xmlUrl="https://blog.rust-lang.org/feed.xml" htmlUrl="https://blog.rust-lang.org"/>
      </outline>
    </outline>
  </body>
</opml>"#;

        let items = parse_opml(sample_opml).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Rust Blog");
        assert_eq!(items[0].category, "技术开发 / 系统编程");
        assert_eq!(items[0].xml_url, "https://blog.rust-lang.org/feed.xml");
    }
}
