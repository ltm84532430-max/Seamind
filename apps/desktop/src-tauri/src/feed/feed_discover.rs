use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use regex::Regex;
use reqwest::header::{ACCEPT, CONTENT_TYPE, ETAG, LAST_MODIFIED};
use std::sync::OnceLock;
use url::Url;

use crate::feed::{self, ParsedFeed};

const COMMON_FEED_PATHS: &[&str] = &[
    "/feed",
    "/rss.xml",
    "/feed.xml",
    "/atom.xml",
    "/index.xml",
    "/rss",
];

const DISCOVER_ACCEPT: &str = "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5";
const MAX_DISCOVER_BYTES: usize = 16 * 1024 * 1024;
const MAX_FAVICON_BYTES: usize = 128 * 1024;

fn link_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<link\b[^>]*>").expect("link tag regex"))
}

fn attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?is)([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#)
            .expect("html attr regex")
    })
}

pub struct DiscoveredFeed {
    pub url: String,
    pub parsed: ParsedFeed,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub discovered: bool,
}

/// 将用户输入的裸域名、博客主页、YouTube 频道或直接订阅地址标准化为候选 URL 列表。
pub fn normalize_candidate_urls(input: &str) -> Result<Vec<String>, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请输入订阅源或网站地址".to_string());
    }
    if trimmed.chars().any(char::is_whitespace) {
        return Err("网址不能包含空白字符".to_string());
    }

    if trimmed.contains("://") {
        let valid = feed::validate_public_feed_url(trimmed)?;
        return Ok(vec![valid.to_string()]);
    }

    let https = feed::validate_public_feed_url(&format!("https://{trimmed}"))?;
    let http = feed::validate_public_feed_url(&format!("http://{trimmed}"))?;
    Ok(vec![https.to_string(), http.to_string()])
}

/// 解析 HTML `<link rel="alternate">` 声明的订阅地址，RSS/Atom 优先于 JSON Feed。
pub fn advertised_feed_links(html: &str, base: &Url) -> Vec<String> {
    let mut found: Vec<(u8, String)> = Vec::new();
    for tag in link_tag_re().find_iter(html) {
        let mut rel = String::new();
        let mut kind = String::new();
        let mut href = String::new();
        for cap in attr_re().captures_iter(tag.as_str()) {
            let name = cap[1].to_ascii_lowercase();
            let value = cap
                .get(2)
                .or_else(|| cap.get(3))
                .or_else(|| cap.get(4))
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            match name.as_str() {
                "rel" => rel = value.to_ascii_lowercase(),
                "type" => kind = value.to_ascii_lowercase(),
                "href" => href = value,
                _ => {}
            }
        }
        if !rel.split_whitespace().any(|r| r == "alternate") || href.is_empty() {
            continue;
        }
        let rank = match kind.as_str() {
            "application/rss+xml" | "application/atom+xml" => 0,
            "application/feed+json" | "application/json" => 1,
            _ => continue,
        };
        if let Ok(resolved) = base.join(&href) {
            if matches!(resolved.scheme(), "http" | "https") {
                found.push((rank, resolved.to_string()));
            }
        }
    }
    found.sort_by_key(|(rank, _)| *rank);
    let mut deduped = Vec::new();
    for (_, u) in found {
        if !deduped.contains(&u) {
            deduped.push(u);
        }
    }
    deduped
}

/// 针对常见 YouTube 频道/播放列表 URL 直接推断官方 Atom 订阅地址，减少 HTML 探测开销。
pub fn youtube_direct_feed_url(url: &Url) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    if !(host == "youtube.com" || host == "www.youtube.com" || host == "m.youtube.com") {
        return None;
    }
    let path = url.path();
    if let Some(rest) = path.strip_prefix("/channel/") {
        let channel_id = rest.split('/').next().unwrap_or("").trim();
        if !channel_id.is_empty() {
            return Some(format!(
                "https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}"
            ));
        }
    }
    if path == "/playlist" {
        if let Some((_, list_id)) = url.query_pairs().find(|(k, _)| k == "list") {
            let clean = list_id.trim();
            if !clean.is_empty() {
                return Some(format!(
                    "https://www.youtube.com/feeds/videos.xml?playlist_id={clean}"
                ));
            }
        }
    }
    None
}

struct FetchedPage {
    final_url: String,
    body: Vec<u8>,
    content_type: String,
    etag: Option<String>,
    last_modified: Option<String>,
}

impl FetchedPage {
    fn looks_like_html(&self) -> bool {
        if self.content_type.contains("html") {
            return true;
        }
        let head = String::from_utf8_lossy(&self.body[..self.body.len().min(512)])
            .to_ascii_lowercase();
        head.contains("<!doctype html") || head.contains("<html")
    }
}

enum FetchFail {
    Network(String),
    Status(u16, String),
}

impl FetchFail {
    fn into_message(self) -> String {
        match self {
            FetchFail::Network(m) => m,
            FetchFail::Status(404 | 410, host) => format!("{host} 未找到该地址（HTTP 404）"),
            FetchFail::Status(401 | 403, host) => format!("{host} 拒绝访问（HTTP 403）"),
            FetchFail::Status(429, host) => format!("{host} 请求过于频繁（HTTP 429）"),
            FetchFail::Status(code, host) if code >= 500 => {
                format!("{host} 服务器暂时异常（HTTP {code}）")
            }
            FetchFail::Status(code, host) => format!("{host} 返回异常状态码（HTTP {code}）"),
        }
    }
}

async fn get_page(client: &reqwest::Client, url: &str) -> Result<FetchedPage, FetchFail> {
    let valid = feed::validate_public_feed_url(url).map_err(FetchFail::Network)?;
    let host = valid.host_str().unwrap_or(url).to_string();

    let mut resp = client
        .get(valid.as_str())
        .header(ACCEPT, DISCOVER_ACCEPT)
        .send()
        .await
        .map_err(|e| FetchFail::Network(format!("请求 {host} 失败：{e}")))?;

    if !resp.status().is_success() {
        return Err(FetchFail::Status(resp.status().as_u16(), host));
    }

    let final_url = resp.url().to_string();
    feed::validate_public_feed_url(&final_url).map_err(FetchFail::Network)?;

    let content_type = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let last_modified = resp
        .headers()
        .get(LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut body = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| FetchFail::Network(format!("读取 {host} 响应失败：{e}")))?
    {
        if body.len().saturating_add(chunk.len()) > MAX_DISCOVER_BYTES {
            return Err(FetchFail::Network("目标响应体积超过 16 MB 上限".to_string()));
        }
        body.extend_from_slice(&chunk);
    }

    Ok(FetchedPage {
        final_url,
        body,
        content_type,
        etag,
        last_modified,
    })
}

/// 自动发现订阅源：支持直接 XML/JSON Feed、任意网站主页（探测 `<link rel="alternate">` + 常见路径）以及 YouTube 频道/播放列表。
pub async fn resolve_feed(
    client: &reqwest::Client,
    raw_input: &str,
) -> Result<DiscoveredFeed, String> {
    let candidates = normalize_candidate_urls(raw_input)?;
    let mut last_err = String::new();

    for (idx, candidate) in candidates.iter().enumerate() {
        // 优先尝试 YouTube 频道/播放列表直出 Atom 地址
        if let Ok(parsed_url) = Url::parse(candidate) {
            if let Some(yt_feed) = youtube_direct_feed_url(&parsed_url) {
                if let Ok(page) = get_page(client, &yt_feed).await {
                    if let Ok(parsed) = feed::parse_feed_bytes(&page.body, &page.final_url) {
                        return Ok(DiscoveredFeed {
                            url: page.final_url,
                            parsed,
                            etag: page.etag,
                            last_modified: page.last_modified,
                            discovered: true,
                        });
                    }
                }
            }
        }

        match get_page(client, candidate).await {
            Err(FetchFail::Network(msg)) if idx + 1 < candidates.len() => {
                last_err = msg;
                continue;
            }
            Err(fail) => return Err(fail.into_message()),
            Ok(page) => {
                // 1. 直接就是 RSS / Atom / JSON Feed
                if let Ok(parsed) = feed::parse_feed_bytes(&page.body, &page.final_url) {
                    return Ok(DiscoveredFeed {
                        url: page.final_url,
                        parsed,
                        etag: page.etag,
                        last_modified: page.last_modified,
                        discovered: false,
                    });
                }

                if !page.looks_like_html() {
                    return Err("该地址返回了非标准 RSS/Atom/JSON Feed 内容".to_string());
                }

                // 2. 从 HTML <head> 提取 <link rel="alternate"> + 常见路径回退
                let base = Url::parse(&page.final_url)
                    .map_err(|_| "无法解析目标页面地址".to_string())?;
                let html = String::from_utf8_lossy(&page.body);
                let mut tried = vec![page.final_url.clone()];
                let mut guesses = advertised_feed_links(&html, &base);
                for path in COMMON_FEED_PATHS {
                    if let Ok(u) = base.join(path) {
                        guesses.push(u.to_string());
                    }
                }

                for guess in guesses {
                    if tried.contains(&guess) {
                        continue;
                    }
                    tried.push(guess.clone());
                    if let Ok(candidate_page) = get_page(client, &guess).await {
                        if let Ok(parsed) =
                            feed::parse_feed_bytes(&candidate_page.body, &candidate_page.final_url)
                        {
                            return Ok(DiscoveredFeed {
                                url: candidate_page.final_url,
                                parsed,
                                etag: candidate_page.etag,
                                last_modified: candidate_page.last_modified,
                                discovered: true,
                            });
                        }
                    }
                }

                return Err("该网页不是订阅源，且未在页面中发现有效的 RSS/Atom 链接".to_string());
            }
        }
    }

    Err(if last_err.is_empty() {
        "无法解析该订阅源地址".to_string()
    } else {
        last_err
    })
}

// -----------------------------------------------------------------------------
// Site Favicon Resolver (32px-Nearest Candidate -> Inline Base64 Data URI)
// -----------------------------------------------------------------------------

fn parse_icon_size(sizes: &str) -> Option<i32> {
    let first = sizes.split_whitespace().next()?;
    let (w, _) = first.split_once(['x', 'X'])?;
    w.parse::<i32>().ok()
}

pub fn extract_favicon_candidates(html: &str, base: &Url) -> Vec<String> {
    let mut ranked: Vec<(i32, String)> = Vec::new();
    for tag in link_tag_re().find_iter(html) {
        let mut rel = String::new();
        let mut href = String::new();
        let mut sizes = String::new();
        for cap in attr_re().captures_iter(tag.as_str()) {
            let name = cap[1].to_ascii_lowercase();
            let value = cap
                .get(2)
                .or_else(|| cap.get(3))
                .or_else(|| cap.get(4))
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            match name.as_str() {
                "rel" => rel = value.to_ascii_lowercase(),
                "href" => href = value,
                "sizes" => sizes = value,
                _ => {}
            }
        }
        if href.is_empty() {
            continue;
        }
        let is_icon = rel
            .split_whitespace()
            .any(|tok| tok == "icon" || tok == "shortcut" || tok == "apple-touch-icon");
        if !is_icon {
            continue;
        }
        if let Ok(resolved) = base.join(&href) {
            if matches!(resolved.scheme(), "http" | "https") {
                let dist = parse_icon_size(&sizes)
                    .map(|s| (s - 32).abs())
                    .unwrap_or(33);
                ranked.push((dist, resolved.to_string()));
            }
        }
    }
    ranked.sort_by_key(|(dist, _)| *dist);
    let mut out = Vec::new();
    for (_, u) in ranked {
        if !out.contains(&u) {
            out.push(u);
        }
    }
    if let Ok(fallback) = base.join("/favicon.ico") {
        let fb = fallback.to_string();
        if !out.contains(&fb) {
            out.push(fb);
        }
    }
    out.truncate(4);
    out
}

fn infer_icon_mime(content_type: &str, url: &str, bytes: &[u8]) -> Option<String> {
    let clean_ct = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if clean_ct.starts_with("image/") {
        return Some(clean_ct);
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(128)]).to_ascii_lowercase();
    if head.contains("<!doctype html") || head.contains("<html") {
        return None;
    }
    if head.contains("<svg") {
        return Some("image/svg+xml".to_string());
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("image/png".to_string());
    }
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some("image/x-icon".to_string());
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg".to_string());
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp".to_string());
    }
    let path = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if path.ends_with(".svg") {
        Some("image/svg+xml".to_string())
    } else if path.ends_with(".png") {
        Some("image/png".to_string())
    } else if path.ends_with(".ico") {
        Some("image/x-icon".to_string())
    } else if path.ends_with(".webp") {
        Some("image/webp".to_string())
    } else if path.ends_with(".jpg") || path.ends_with(".jpeg") {
        Some("image/jpeg".to_string())
    } else {
        None
    }
}

/// 抓取站点图标并转为 `data:<mime>;base64,...`；若找不到则返回 `None`。
pub async fn fetch_favicon_data_uri(
    client: &reqwest::Client,
    site_or_feed_url: &str,
) -> Option<String> {
    let parsed = feed::validate_public_feed_url(site_or_feed_url).ok()?;
    let origin = parsed.origin().ascii_serialization();
    if origin == "null" {
        return None;
    }
    let origin_url = Url::parse(&origin).ok()?;

    let mut candidates = Vec::new();
    if let Ok(resp) = client
        .get(origin_url.as_str())
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                candidates = extract_favicon_candidates(&html, &origin_url);
            }
        }
    }
    if candidates.is_empty() {
        if let Ok(fb) = origin_url.join("/favicon.ico") {
            candidates.push(fb.to_string());
        }
    }

    for candidate in candidates {
        if feed::validate_public_feed_url(&candidate).is_err() {
            continue;
        }
        let Ok(mut resp) = client
            .get(&candidate)
            .timeout(std::time::Duration::from_secs(8))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let ct = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if let Some(len) = resp.content_length() {
            if len as usize > MAX_FAVICON_BYTES {
                continue;
            }
        }
        let mut bytes = Vec::new();
        let mut too_big = false;
        while let Ok(Some(chunk)) = resp.chunk().await {
            if bytes.len().saturating_add(chunk.len()) > MAX_FAVICON_BYTES {
                too_big = true;
                break;
            }
            bytes.extend_from_slice(&chunk);
        }
        if too_big || bytes.is_empty() {
            continue;
        }
        if let Some(mime) = infer_icon_mime(&ct, &candidate, &bytes) {
            let b64 = BASE64_STANDARD.encode(&bytes);
            return Some(format!("data:{mime};base64,{b64}"));
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_bare_domains_to_https_then_http() {
        let cands = normalize_candidate_urls("blog.rust-lang.org").unwrap();
        assert_eq!(
            cands,
            vec![
                "https://blog.rust-lang.org/".to_string(),
                "http://blog.rust-lang.org/".to_string()
            ]
        );
        assert!(normalize_candidate_urls("localhost:8080/feed").is_err());
        assert!(normalize_candidate_urls("has spaces").is_err());
    }

    #[test]
    fn discovers_rss_ahead_of_json_feed_and_youtube_channel() {
        let html = r#"
          <html><head>
            <link rel="alternate" type="application/feed+json" href="/feed.json">
            <link rel="alternate" type="application/atom+xml" href="/atom.xml">
          </head></html>
        "#;
        let base = Url::parse("https://example.com/blog/").unwrap();
        let links = advertised_feed_links(html, &base);
        assert_eq!(
            links,
            vec![
                "https://example.com/atom.xml".to_string(),
                "https://example.com/feed.json".to_string()
            ]
        );

        let yt = Url::parse("https://www.youtube.com/channel/UC1234567890").unwrap();
        assert_eq!(
            youtube_direct_feed_url(&yt).as_deref(),
            Some("https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890")
        );
    }

    #[test]
    fn picks_32px_favicon_ahead_of_large_touch_icon() {
        let html = r#"
          <html><head>
            <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
            <link rel="icon" sizes="32x32" href="/icon-32.png">
          </head></html>
        "#;
        let base = Url::parse("https://example.com").unwrap();
        let icons = extract_favicon_candidates(html, &base);
        assert_eq!(icons[0], "https://example.com/icon-32.png");
        assert!(icons.contains(&"https://example.com/favicon.ico".to_string()));
    }
}
