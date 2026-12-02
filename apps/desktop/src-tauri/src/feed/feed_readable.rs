use regex::Regex;
use reqwest::header::ACCEPT;
use std::sync::OnceLock;
use url::Url;

use crate::feed;

const MAX_READABLE_BYTES: usize = 8 * 1024 * 1024; // 8 MiB
const CONTAINERS: &[&str] = &["article", "main", "section", "div"];

const GOOD_HINTS: &[&str] = &[
    "article",
    "articlebody",
    "article-body",
    "post-content",
    "postcontent",
    "entry-content",
    "entry-body",
    "story-body",
    "storybody",
    "post-body",
    "content__article",
    "main-content",
    "rich-text",
    "markdown-body",
    "prose",
];

const BAD_HINTS: &[&str] = &[
    "comment",
    "share",
    "sidebar",
    "footer",
    "header",
    "nav",
    "menu",
    "promo",
    "related",
    "recommend",
    "newsletter",
    "subscribe",
    "paywall",
    "cookie",
    "banner",
    "advert",
    "sponsor",
    "social",
    "breadcrumb",
    "pagination",
    "tags",
    "meta",
];

fn scriptish_patterns() -> &'static Vec<Regex> {
    static RE: OnceLock<Vec<Regex>> = OnceLock::new();
    RE.get_or_init(|| {
        [
            "script", "style", "noscript", "svg", "iframe", "form", "nav", "header", "footer",
            "aside", "template",
        ]
        .iter()
        .map(|t| {
            Regex::new(&format!(r"(?is)<{t}\b[^>]*>.*?</\s*{t}\s*>"))
                .expect("boilerplate tag regex")
        })
        .collect()
    })
}

fn comment_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)<!--.*?-->").expect("comment regex"))
}

fn tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)<[^>]*>").expect("tag regex"))
}

fn anchor_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<a\b[^>]*>.*?</\s*a\s*>").expect("anchor regex"))
}

fn paragraph_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<p\b").expect("paragraph regex"))
}

fn text_len(html: &str) -> usize {
    tag_re()
        .replace_all(html, " ")
        .split_whitespace()
        .map(str::len)
        .sum()
}

fn balanced_end(lower: &str, start: usize, open: &str, close: &str) -> Option<usize> {
    let mut depth = 0i32;
    let mut i = start;
    while i < lower.len() {
        let next_open = lower[i..].find(open).map(|p| i + p);
        let next_close = lower[i..].find(close).map(|p| i + p);
        match (next_open, next_close) {
            (_, None) => return None,
            (Some(o), Some(c)) if o < c => {
                depth += 1;
                i = o + open.len();
            }
            (_, Some(c)) => {
                depth -= 1;
                let end = lower[c..].find('>').map(|p| c + p + 1)?;
                if depth == 0 {
                    return Some(end);
                }
                i = end;
            }
        }
    }
    None
}

fn candidate_blocks(html: &str, tag: &str) -> Vec<String> {
    let open = format!("<{tag}");
    let close = format!("</{tag}");
    let bytes = html.as_bytes();
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut i = 0usize;

    while i < lower.len() {
        let Some(rel) = lower[i..].find(&open) else {
            break;
        };
        let start = i + rel;
        let after = bytes.get(start + open.len()).copied().unwrap_or(b'>');
        if after.is_ascii_alphanumeric() || after == b'-' || after == b'_' {
            i = start + open.len();
            continue;
        }
        let Some(end) = balanced_end(&lower, start, &open, &close) else {
            break;
        };
        if html.is_char_boundary(start) && html.is_char_boundary(end) {
            out.push(html[start..end].to_string());
            if out.len() >= 200 {
                break;
            }
        }
        i = start + open.len();
    }
    out
}

fn score_block(block: &str) -> f64 {
    let total = text_len(block) as f64;
    if total < 200.0 {
        return 0.0;
    }
    let linked = anchor_re()
        .find_iter(block)
        .map(|m| text_len(m.as_str()))
        .sum::<usize>() as f64;
    let link_density = linked / total;
    if link_density > 0.45 {
        return 0.0;
    }

    // 仅检查容器自身开标签属性，防止内部“相关推荐”误杀整篇 <article>。
    let head_end = block.find('>').map(|p| p + 1).unwrap_or(block.len());
    let head = if block.is_char_boundary(head_end) {
        block[..head_end].to_ascii_lowercase()
    } else {
        String::new()
    };
    if BAD_HINTS.iter().any(|bad| head.contains(bad)) {
        return 0.0;
    }
    let bonus = if GOOD_HINTS.iter().any(|good| head.contains(good)) {
        1.6
    } else {
        1.0
    };

    let paragraphs = paragraph_re().find_iter(block).count() as f64;
    total * (1.0 - link_density) * bonus * (1.0 + paragraphs.min(40.0) / 40.0)
}

/// 从原始网页 HTML 中提取评分最高的主正文容器。
pub fn extract_main_html(html: &str) -> Option<String> {
    let mut cleaned = comment_re().replace_all(html, " ").into_owned();
    for re in scriptish_patterns() {
        cleaned = re.replace_all(&cleaned, " ").into_owned();
    }

    let mut best: Option<(f64, String)> = None;
    for tag in CONTAINERS {
        for block in candidate_blocks(&cleaned, tag) {
            let s = score_block(&block);
            if s <= 0.0 {
                continue;
            }
            if best.as_ref().is_none_or(|(b, _)| s > *b) {
                best = Some((s, block));
            }
        }
    }

    best.filter(|(_, b)| text_len(b) >= 240).map(|(_, b)| b)
}

fn format_refusal(url: &str, status: reqwest::StatusCode) -> String {
    let site = Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
        .unwrap_or_else(|| "目标站点".to_string());
    match status.as_u16() {
        401 | 403 | 429 | 503 => {
            format!("{site} 开启了访问保护（HTTP {}），请点击“原文”在浏览器中阅读。", status.as_u16())
        }
        404 | 410 => format!("{site} 已移除该文章页面（HTTP {}）。", status.as_u16()),
        code => format!("{site} 无法返回正文页面（HTTP {code}），请点击“原文”查看。"),
    }
}

/// 抓取文章原页并提取经过 `ammonia` 白名单净化的完整正文 HTML。
pub async fn fetch_full_article_html(
    client: &reqwest::Client,
    url: &str,
) -> Result<Option<String>, String> {
    let validated = feed::validate_public_feed_url(url)?;
    let mut resp = client
        .get(validated.as_str())
        .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
        .send()
        .await
        .map_err(|e| format!("抓取文章原页失败：{e}"))?;

    if !resp.status().is_success() {
        return Err(format_refusal(url, resp.status()));
    }

    let final_url = resp.url().clone();
    feed::validate_public_feed_url(final_url.as_str())?;

    if let Some(len) = resp.content_length() {
        if len as usize > MAX_READABLE_BYTES {
            return Err("原网页体积超过 8 MB，已中止提取".to_string());
        }
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取文章原页内容失败：{e}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_READABLE_BYTES {
            return Err("原网页体积超过 8 MB，已中止提取".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }

    let html = String::from_utf8_lossy(&bytes);
    Ok(extract_main_html(&html).map(|body| feed::sanitize_article_html(&body, Some(&final_url))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_prose_article_and_ignores_sidebar_and_nav() {
        let prose = "Rust provides memory safety without garbage collection through ownership and borrowing rules verified at compile time. ".repeat(6);
        let html = format!(
            r#"<html><body>
              <nav><a href="/1">Home</a><a href="/2">Docs</a><a href="/3">Blog</a></nav>
              <div class="sidebar"><a href="/a">Link 1</a><a href="/b">Link 2</a><p>Promo sidebar text</p></div>
              <article class="post-content"><p>{prose}</p><p>{prose}</p></article>
              <footer>Copyright 2026</footer>
            </body></html>"#
        );
        let extracted = extract_main_html(&html).expect("should extract article");
        assert!(extracted.contains("memory safety without garbage collection"));
        assert!(!extracted.contains("Promo sidebar text"));
        assert!(!extracted.contains("Copyright 2026"));
    }

    #[test]
    fn extracts_chinese_prose_cleanly() {
        let cn = "在大规模语言模型推理系统中，键值缓存管理与注意力计算优化直接决定了吞吐量与首字延迟表现。".repeat(5);
        let html = format!(
            r#"<html><body><main class="markdown-body"><p>{cn}</p><p>{cn}</p></main></body></html>"#
        );
        let extracted = extract_main_html(&html).expect("should extract Chinese prose");
        assert!(extracted.contains("键值缓存管理"));
    }
}
