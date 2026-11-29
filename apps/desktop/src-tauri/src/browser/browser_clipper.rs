use base64::Engine;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tokio::sync::oneshot;
use url::Url;

const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0";
const MAX_IMAGE_BYTES: usize = 6 * 1024 * 1024;
const MAX_CACHED_IMAGES: usize = 64;
const MAX_STATIC_HTML_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default)]
pub struct ExternalImageCacheState {
    cache: Mutex<ImageLruCache>,
}

#[derive(Default)]
struct ImageLruCache {
    map: HashMap<String, String>,
    order: VecDeque<String>,
}

impl ImageLruCache {
    fn get(&self, url: &str) -> Option<String> {
        self.map.get(url).cloned()
    }

    fn insert(&mut self, url: String, data_url: String) {
        if self.map.contains_key(&url) {
            self.map.insert(url, data_url);
            return;
        }
        while self.order.len() >= MAX_CACHED_IMAGES {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            }
        }
        self.order.push_back(url.clone());
        self.map.insert(url, data_url);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClippedTable {
    pub index: usize,
    pub caption: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClippedCodeBlock {
    pub index: usize,
    pub language: String,
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClippedImage {
    pub src: String,
    pub alt: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClippedLink {
    pub href: String,
    pub text: String,
    pub is_scholarly: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClipPayload {
    pub mode: String,
    pub url: String,
    pub title: String,
    pub author: String,
    pub site_name: String,
    pub excerpt: String,
    pub content_html: String,
    pub plain_text: String,
    pub tables: Vec<BrowserClippedTable>,
    pub code_blocks: Vec<BrowserClippedCodeBlock>,
    pub images: Vec<BrowserClippedImage>,
    pub links: Vec<BrowserClippedLink>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPageMeta {
    pub url: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPickerPollResult {
    pub status: String,
    pub payload: Option<BrowserClipPayload>,
}

fn is_public_http_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| format!("无效的网页地址：{e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("不允许抓取非 HTTP(S) 协议：{other}")),
    }
    Ok(parsed)
}

fn ensure_not_private_host(url: &Url) -> Result<(), String> {
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    if host == "localhost"
        || host.ends_with(".local")
        || host.ends_with(".localhost")
        || host == "0.0.0.0"
    {
        return Err("安全限制：不支持代理请求本机回环地址图片".to_string());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        let blocked = match ip {
            IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
            }
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
        if blocked {
            return Err("安全限制：不支持代理请求内网 IP 图片".to_string());
        }
    }
    Ok(())
}

/// Evaluates JavaScript directly inside a Tauri child WebView and receives its JSON return value
/// through Windows WebView2's native `ICoreWebView2::ExecuteScript` COM channel.
/// Completely immune to page CSP `connect-src` and exposes zero Tauri IPC to untrusted pages.
#[cfg(target_os = "windows")]
pub async fn eval_json_on_webview(
    webview: tauri::Webview,
    script: String,
) -> Result<Value, String> {
    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx_slot = std::sync::Arc::new(Mutex::new(Some(tx)));
    let tx_slot_err = tx_slot.clone();

    webview
        .with_webview(move |platform_wv| {
            let send_once = |res: Result<String, String>| {
                if let Ok(mut guard) = tx_slot.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(res);
                    }
                }
            };
            unsafe {
                let controller = platform_wv.controller();
                let core = match controller.CoreWebView2() {
                    Ok(c) => c,
                    Err(e) => {
                        send_once(Err(format!("获取 WebView2 内核失败：{e}")));
                        return;
                    }
                };
                let js_w = webview2_com::CoTaskMemPWSTR::from(script.as_str());
                let tx_cb = tx_slot.clone();
                let handler = webview2_com::ExecuteScriptCompletedHandler::create(Box::new(
                    move |hr, result_json| {
                        let out = match hr {
                            Ok(()) => Ok(result_json),
                            Err(e) => Err(format!("页面脚本执行失败：{e}")),
                        };
                        if let Ok(mut guard) = tx_cb.lock() {
                            if let Some(sender) = guard.take() {
                                let _ = sender.send(out);
                            }
                        }
                        Ok(())
                    },
                ));
                if let Err(e) = core.ExecuteScript(*js_w.as_ref().as_pcwstr(), &handler) {
                    send_once(Err(format!("投递 WebView2 脚本失败：{e}")));
                }
            }
        })
        .map_err(|e| {
            if let Ok(mut guard) = tx_slot_err.lock() {
                let _ = guard.take();
            }
            format!("访问浏览器视图失败：{e}")
        })?;

    let raw_json = tokio::time::timeout(Duration::from_secs(8), rx)
        .await
        .map_err(|_| "网页内容抓取超时，请等待页面加载完成后重试".to_string())?
        .map_err(|_| "网页内容抓取通道已中断".to_string())??;

    let parsed: Value =
        serde_json::from_str(&raw_json).map_err(|e| format!("解析抓取结果失败：{e}"))?;
    Ok(parsed)
}

#[cfg(not(target_os = "windows"))]
pub async fn eval_json_on_webview(
    _webview: tauri::Webview,
    _script: String,
) -> Result<Value, String> {
    Err("当前平台暂未启用原生 ExecuteScript 回传，请使用静态 URL 抓取模式".to_string())
}

const SHARED_DOM_HELPERS_JS: &str = r#"
  function absUrl(raw) {
    if (!raw) return '';
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('data:image/svg+xml')) return '';
    try {
      return new URL(trimmed, window.location.href).href;
    } catch {
      return '';
    }
  }

  function bestImgSrc(img) {
    const attrs = ['data-original', 'data-src', 'data-actualsrc', 'data-lazy-src', 'src'];
    for (const a of attrs) {
      const v = img.getAttribute(a);
      if (v && !v.startsWith('data:image/gif') && !v.startsWith('data:image/svg+xml')) {
        const u = absUrl(v);
        if (u) return u;
      }
    }
    const srcset = img.getAttribute('srcset');
    if (srcset) {
      const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
      const u = absUrl(first);
      if (u) return u;
    }
    return absUrl(img.currentSrc || img.src || '');
  }

  function detectCodeLang(el) {
    const classes = ((el.className || '') + ' ' + ((el.parentElement && el.parentElement.className) || '')).toLowerCase();
    const m = classes.match(/(?:language-|lang-|brush:\s*)([a-z0-9+#_-]+)/);
    if (m && m[1]) {
      const raw = m[1];
      if (raw === 'py') return 'python';
      if (raw === 'js') return 'javascript';
      if (raw === 'ts') return 'typescript';
      if (raw === 'sh' || raw === 'shell') return 'bash';
      return raw;
    }
    const txt = (el.textContent || '').trim();
    if (/^\s*(SELECT|WITH|INSERT|CREATE\s+TABLE)\b/i.test(txt)) return 'sql';
    if (/^\s*(import\s+\w+|from\s+\w+\s+import|def\s+\w+\()/m.test(txt)) return 'python';
    if (/^\s*(fn\s+\w+|use\s+\w+::|let\s+mut\s+)/m.test(txt)) return 'rust';
    if (/^\s*(#include\s*<|int\s+main\s*\()/m.test(txt)) return 'cpp';
    return '';
  }

  function sanitizeSubtree(rootEl) {
    const clone = rootEl.cloneNode(true);
    clone.querySelectorAll(
      'script, style, noscript, iframe, svg.icon, nav, footer, aside, form, button, input, select, textarea, [role="navigation"], [role="banner"], [role="contentinfo"], .ad, .ads, .advertisement, .cookie-banner, .comment-list, #comments, .comments'
    ).forEach((n) => n.remove());

    // Preserve KaTeX / MathJax TeX source cleanly before stripping visual math DOM
    clone.querySelectorAll('.katex-display, .katex, mjx-container').forEach((mathEl) => {
      const ann = mathEl.querySelector('annotation[encoding="application/x-tex"], annotation');
      const tex = ann ? (ann.textContent || '').trim() : '';
      if (tex) {
        const span = document.createElement('span');
        span.setAttribute('data-sm-tex', tex);
        const isBlock = mathEl.classList.contains('katex-display') || mathEl.getAttribute('display') === 'true';
        span.setAttribute('data-sm-display', isBlock ? 'block' : 'inline');
        mathEl.replaceWith(span);
      }
    });

    clone.querySelectorAll('img').forEach((img) => {
      const src = bestImgSrc(img);
      if (src) {
        img.setAttribute('src', src);
      } else {
        img.remove();
      }
    });

    clone.querySelectorAll('a[href]').forEach((a) => {
      const href = absUrl(a.getAttribute('href'));
      if (href) a.setAttribute('href', href);
    });

    clone.querySelectorAll('pre').forEach((pre) => {
      const code = pre.querySelector('code') || pre;
      const lang = detectCodeLang(code);
      if (lang) pre.setAttribute('data-sm-lang', lang);
    });

    return clone;
  }

  function extractTables(scope) {
    const out = [];
    const tables = Array.from(scope.querySelectorAll('table'));
    tables.forEach((tbl) => {
      const rows = Array.from(tbl.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          (cell.innerText || cell.textContent || '').replace(/\s+/g, ' ').trim()
        )
      ).filter((r) => r.length > 0 && r.some((c) => c.length > 0));
      if (rows.length === 0) return;
      const caption = (tbl.querySelector('caption')?.textContent || '').trim();
      const firstRow = rows[0];
      const hasTh = tbl.querySelector('thead th, tr:first-child th') !== null;
      const headers = hasTh ? firstRow : firstRow.map((_, idx) => 'Col ' + (idx + 1));
      const bodyRows = hasTh ? rows.slice(1) : rows;
      if (headers.length === 0 && bodyRows.length === 0) return;
      out.push({ index: out.length + 1, caption, headers, rows: bodyRows.slice(0, 200) });
    });
    return out;
  }

  function extractCodeBlocks(scope) {
    const out = [];
    const seen = new Set();
    Array.from(scope.querySelectorAll('pre')).forEach((pre) => {
      const codeEl = pre.querySelector('code') || pre;
      const code = (codeEl.innerText || codeEl.textContent || '').replace(/\r\n/g, '\n').trim();
      if (code.length < 4 || seen.has(code)) return;
      seen.add(code);
      out.push({
        index: out.length + 1,
        language: detectCodeLang(codeEl),
        code: code.slice(0, 40000),
      });
    });
    return out;
  }

  function extractImages(scope) {
    const out = [];
    const seen = new Set();
    Array.from(scope.querySelectorAll('img')).forEach((img) => {
      const src = bestImgSrc(img);
      if (!src || seen.has(src)) return;
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (w > 0 && h > 0 && (w < 40 || h < 40)) return;
      seen.add(src);
      out.push({
        src,
        alt: (img.getAttribute('alt') || img.getAttribute('title') || '').trim(),
        width: w,
        height: h,
      });
    });
    return out.slice(0, 80);
  }

  function extractLinks(scope) {
    const out = [];
    const seen = new Set();
    Array.from(scope.querySelectorAll('a[href]')).forEach((a) => {
      const href = absUrl(a.getAttribute('href'));
      if (!href || !(href.startsWith('http://') || href.startsWith('https://')) || seen.has(href)) return;
      const text = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text && !/arxiv\.org|doi\.org|\.pdf$/i.test(href)) return;
      seen.add(href);
      const isScholarly = /arxiv\.org|doi\.org|semanticscholar\.org|openreview\.net|pubmed\.ncbi|ieee\.org|acm\.org|nature\.com|science\.org|\.pdf(\?|$)/i.test(href);
      out.push({ href, text: text || href, isScholarly });
    });
    return out.slice(0, 160);
  }

  function pickMainContainer() {
    const preferred = [
      'article .markdown-body',
      '.markdown-body',
      '#js_content',
      '.Post-RichText',
      '.RichContent-inner',
      'article',
      'main',
      '[role="main"]',
      '#article-content',
      '#content',
      '.article-content',
      '.post-content',
      '.entry-content',
      '.doc-content'
    ];
    for (const sel of preferred) {
      const el = document.querySelector(sel);
      if (el && (el.innerText || '').trim().length > 180) return el;
    }
    let best = document.body;
    let bestScore = 0;
    const candidates = Array.from(document.querySelectorAll('div, section, main, article'));
    for (const el of candidates) {
      const text = (el.innerText || '').trim();
      if (text.length < 200 || text.length > 350000) continue;
      const pCount = el.querySelectorAll('p, pre, li, h2, h3').length;
      const linkLen = Array.from(el.querySelectorAll('a')).reduce((acc, a) => acc + ((a.innerText || '').length), 0);
      const linkDensity = linkLen / Math.max(1, text.length);
      if (linkDensity > 0.55) continue;
      const score = text.length * (1 - linkDensity) + pCount * 90;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best || document.body;
  }

  function readMeta() {
    const q = (sel) => (document.querySelector(sel)?.getAttribute('content') || '').trim();
    const title = q('meta[property="og:title"]') || (document.querySelector('h1')?.innerText || '').trim() || document.title || window.location.href;
    const author = q('meta[name="author"]') || q('meta[property="article:author"]') || '';
    const siteName = q('meta[property="og:site_name"]') || window.location.hostname || '';
    const excerpt = q('meta[name="description"]') || q('meta[property="og:description"]') || '';
    return { url: window.location.href, title, author, siteName, excerpt };
  }
"#;

fn build_clip_script(mode: &str) -> String {
    let body = match mode {
        "selection" => {
            r#"
            const meta = readMeta();
            const sel = window.getSelection();
            let contentHtml = '';
            let plainText = '';
            let tables = [];
            let codeBlocks = [];
            let images = [];
            let links = [];
            if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
              const container = document.createElement('div');
              for (let i = 0; i < sel.rangeCount; i += 1) {
                container.appendChild(sel.getRangeAt(i).cloneContents());
              }
              const clean = sanitizeSubtree(container);
              contentHtml = clean.innerHTML;
              plainText = sel.toString().trim();
              tables = extractTables(container);
              codeBlocks = extractCodeBlocks(container);
              images = extractImages(container);
              links = extractLinks(container);
            }
            return {
              mode: 'selection',
              url: meta.url,
              title: meta.title,
              author: meta.author,
              siteName: meta.siteName,
              excerpt: meta.excerpt,
              contentHtml: contentHtml.slice(0, 600000),
              plainText: plainText.slice(0, 120000),
              tables,
              codeBlocks,
              images,
              links,
            };
            "#
        }
        "tables" => {
            r#"
            const meta = readMeta();
            const tables = extractTables(document.body || document.documentElement);
            return {
              mode: 'tables',
              url: meta.url,
              title: meta.title,
              author: meta.author,
              siteName: meta.siteName,
              excerpt: meta.excerpt,
              contentHtml: '',
              plainText: '',
              tables,
              codeBlocks: [],
              images: [],
              links: [],
            };
            "#
        }
        "code" => {
            r#"
            const meta = readMeta();
            const codeBlocks = extractCodeBlocks(document.body || document.documentElement);
            return {
              mode: 'code',
              url: meta.url,
              title: meta.title,
              author: meta.author,
              siteName: meta.siteName,
              excerpt: meta.excerpt,
              contentHtml: '',
              plainText: '',
              tables: [],
              codeBlocks,
              images: [],
              links: [],
            };
            "#
        }
        "links" => {
            r#"
            const meta = readMeta();
            const scope = document.body || document.documentElement;
            return {
              mode: 'links',
              url: meta.url,
              title: meta.title,
              author: meta.author,
              siteName: meta.siteName,
              excerpt: meta.excerpt,
              contentHtml: '',
              plainText: '',
              tables: [],
              codeBlocks: [],
              images: extractImages(scope),
              links: extractLinks(scope),
            };
            "#
        }
        _ => {
            r#"
            const meta = readMeta();
            const mainEl = pickMainContainer();
            const clean = sanitizeSubtree(mainEl);
            return {
              mode: 'article',
              url: meta.url,
              title: meta.title,
              author: meta.author,
              siteName: meta.siteName,
              excerpt: meta.excerpt,
              contentHtml: clean.innerHTML.slice(0, 900000),
              plainText: (mainEl.innerText || '').trim().slice(0, 180000),
              tables: extractTables(mainEl),
              codeBlocks: extractCodeBlocks(mainEl),
              images: extractImages(mainEl),
              links: extractLinks(mainEl),
            };
            "#
        }
    };

    format!("(() => {{\n{SHARED_DOM_HELPERS_JS}\n{body}\n}})()")
}

fn build_picker_start_script() -> String {
    format!(
        r#"(() => {{
{SHARED_DOM_HELPERS_JS}
  if (window.__seamindPickerCleanup) {{
    try {{ window.__seamindPickerCleanup(); }} catch {{}}
  }}
  window.__seamindPickerPayload = null;
  const overlay = document.createElement('div');
  overlay.id = '__seamind-picker-box';
  overlay.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px dashed #2563eb;background:rgba(37,99,235,0.10);border-radius:4px;transition:all 60ms ease;display:none;box-sizing:border-box;';
  const badge = document.createElement('div');
  badge.style.cssText = 'position:absolute;top:-22px;left:0;background:#2563eb;color:#fff;font:600 11px/18px system-ui,sans-serif;padding:0 6px;border-radius:3px;white-space:nowrap;';
  overlay.appendChild(badge);
  document.documentElement.appendChild(overlay);

  let hovered = null;
  const onMove = (e) => {{
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === overlay || el === document.documentElement || el === document.body) return;
    hovered = el;
    const r = el.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = r.left + 'px';
    overlay.style.top = r.top + 'px';
    overlay.style.width = r.width + 'px';
    overlay.style.height = r.height + 'px';
    badge.textContent = el.tagName.toLowerCase() + ' · ' + Math.round(r.width) + '×' + Math.round(r.height) + ' (点击抓取 · Esc取消)';
  }};

  const cleanup = () => {{
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    window.__seamindPickerCleanup = null;
  }};

  const onClick = (e) => {{
    e.preventDefault();
    e.stopPropagation();
    const target = hovered || e.target;
    cleanup();
    if (!target || !(target instanceof Element)) {{
      window.__seamindPickerPayload = {{ status: 'cancelled', payload: null }};
      return;
    }}
    const meta = readMeta();
    const clean = sanitizeSubtree(target);
    window.__seamindPickerPayload = {{
      status: 'picked',
      payload: {{
        mode: 'picker',
        url: meta.url,
        title: meta.title,
        author: meta.author,
        siteName: meta.siteName,
        excerpt: meta.excerpt,
        contentHtml: clean.innerHTML.slice(0, 600000),
        plainText: (target.innerText || '').trim().slice(0, 120000),
        tables: extractTables(target),
        codeBlocks: extractCodeBlocks(target),
        images: extractImages(target),
        links: extractLinks(target),
      }},
    }};
  }};

  const onKey = (e) => {{
    if (e.key === 'Escape') {{
      e.preventDefault();
      cleanup();
      window.__seamindPickerPayload = {{ status: 'cancelled', payload: null }};
    }}
  }};

  window.__seamindPickerCleanup = cleanup;
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  return {{ started: true }};
}})()"#
    )
}

#[tauri::command]
pub async fn browser_get_page_meta(
    app: AppHandle,
    tab_id: String,
) -> Result<BrowserPageMeta, String> {
    let label = crate::browser_manager::webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "当前标签页尚未加载网页".to_string())?;
    let val = eval_json_on_webview(
        wv,
        "(() => ({ url: window.location.href || '', title: document.title || '' }))()".to_string(),
    )
    .await?;
    let url = val
        .get("url")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let title = val
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(BrowserPageMeta { url, title })
}

#[tauri::command]
pub async fn browser_clip_tab(
    app: AppHandle,
    tab_id: String,
    mode: String,
) -> Result<BrowserClipPayload, String> {
    let label = crate::browser_manager::webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "当前标签页未打开真实网页，无法抓取".to_string())?;
    let script = build_clip_script(mode.trim());
    let val = eval_json_on_webview(wv, script).await?;
    serde_json::from_value::<BrowserClipPayload>(val)
        .map_err(|e| format!("结构化解析网页抓取结果失败：{e}"))
}

#[tauri::command]
pub async fn browser_picker_start(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = crate::browser_manager::webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "当前标签页未打开真实网页".to_string())?;
    let _ = eval_json_on_webview(wv, build_picker_start_script()).await?;
    Ok(())
}

#[tauri::command]
pub async fn browser_picker_poll(
    app: AppHandle,
    tab_id: String,
) -> Result<BrowserPickerPollResult, String> {
    let label = crate::browser_manager::webview_label_for_tab(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(BrowserPickerPollResult {
            status: "cancelled".to_string(),
            payload: None,
        });
    };
    let val = eval_json_on_webview(
        wv,
        "(() => { const p = window.__seamindPickerPayload; if (!p) return { status: 'waiting', payload: null }; window.__seamindPickerPayload = null; return p; })()".to_string(),
    )
    .await?;
    serde_json::from_value::<BrowserPickerPollResult>(val)
        .map_err(|e| format!("解析点选结果失败：{e}"))
}

#[tauri::command]
pub async fn browser_picker_stop(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = crate::browser_manager::webview_label_for_tab(&tab_id);
    if let Some(wv) = app.get_webview(&label) {
        let _ = eval_json_on_webview(
            wv,
            "(() => { if (window.__seamindPickerCleanup) { window.__seamindPickerCleanup(); } window.__seamindPickerPayload = null; return true; })()".to_string(),
        )
        .await;
    }
    Ok(())
}

/// Static headless URL fetcher fallback (useful for quick URL clipping without opening a tab).
#[tauri::command]
pub async fn browser_clip_url_static(url: String) -> Result<BrowserClipPayload, String> {
    let parsed = is_public_http_url(&url)?;
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(CHROME_UA));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static(
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ),
    );
    let mut client_builder = reqwest::Client::builder()
        .default_headers(headers)
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::limited(8));
    if let Some(proxy_url) = crate::browser_manager::resolve_effective_browser_proxy() {
        if let Ok(proxy) = reqwest::Proxy::all(&proxy_url) {
            client_builder = client_builder.proxy(proxy);
        }
    }
    let client = client_builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))?;

    let resp = client
        .get(parsed.clone())
        .send()
        .await
        .map_err(|e| format!("拉取网页失败：{e}"))?;
    let final_url = resp.url().to_string();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取网页内容失败：{e}"))?;
    if bytes.len() > MAX_STATIC_HTML_BYTES {
        return Err("网页体积超过 4 MB 上限，请在内置浏览器中打开后再抓取".to_string());
    }
    let html = String::from_utf8_lossy(&bytes).to_string();
    let title = regex::Regex::new(r"(?is)<title[^>]*>(.*?)</title>")
        .ok()
        .and_then(|re| re.captures(&html))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| final_url.clone());

    Ok(BrowserClipPayload {
        mode: "article".to_string(),
        url: final_url,
        title,
        author: String::new(),
        site_name: parsed.host_str().unwrap_or("").to_string(),
        excerpt: String::new(),
        content_html: html,
        plain_text: String::new(),
        tables: Vec::new(),
        code_blocks: Vec::new(),
        images: Vec::new(),
        links: Vec::new(),
    })
}

/// Fast cached external image resolver used as a seamless anti-hotlink fallback when opening
/// clipped Markdown notes whose external images return 403/hotlink blocks in WebView2.
#[tauri::command]
pub async fn browser_resolve_external_image(
    cache_state: State<'_, ExternalImageCacheState>,
    url: String,
) -> Result<String, String> {
    let parsed = is_public_http_url(&url)?;
    ensure_not_private_host(&parsed)?;
    let key = parsed.to_string();

    if let Ok(guard) = cache_state.cache.lock() {
        if let Some(hit) = guard.get(&key) {
            return Ok(hit);
        }
    }

    let origin_referer = format!(
        "{}://{}/",
        parsed.scheme(),
        parsed.host_str().unwrap_or_default()
    );
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(CHROME_UA));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static("image/avif,image/webp,image/apng,image/*,*/*;q=0.8"),
    );
    if let Ok(val) = HeaderValue::from_str(&origin_referer) {
        headers.insert(REFERER, val);
    }

    let mut client_builder = reqwest::Client::builder()
        .default_headers(headers)
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::limited(6));
    if let Some(proxy_url) = crate::browser_manager::resolve_effective_browser_proxy() {
        if let Ok(proxy) = reqwest::Proxy::all(&proxy_url) {
            client_builder = client_builder.proxy(proxy);
        }
    }
    let client = client_builder
        .build()
        .map_err(|e| format!("初始化图片解析客户端失败：{e}"))?;

    let resp = client
        .get(parsed.clone())
        .send()
        .await
        .map_err(|e| format!("外链图片请求失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("外链图片返回状态码 {}", resp.status().as_u16()));
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/png")
        .split(';')
        .next()
        .unwrap_or("image/png")
        .trim()
        .to_ascii_lowercase();
    if !content_type.starts_with("image/") {
        return Err(format!("目标链接不是有效图片类型：{content_type}"));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取外链图片字节失败：{e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("外链图片为空或超过 6 MB 限制".to_string());
    }

    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let data_url = format!("data:{content_type};base64,{encoded}");

    if let Ok(mut guard) = cache_state.cache.lock() {
        guard.insert(key, data_url.clone());
    }
    Ok(data_url)
}
