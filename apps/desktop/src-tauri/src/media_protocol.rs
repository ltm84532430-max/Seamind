//! Zero-copy asynchronous custom URI scheme protocol (`seamind-media://`).
//!
//! Eliminates Base64 + JSON serialization overhead (+33% payload inflation and
//! V8 heap churn) when streaming validated binary assets into WebView2:
//!
//! - `seamind-media://localhost/library-media?doc=<rel>&id=<media_id>`
//!   Streams validated document media directly from the active library root.
//! - `seamind-media://localhost/epub-entry?book=<rel>&entry=<zip_path>`
//!   Streams images/fonts/stylesheets directly out of an EPUB ZIP archive with
//!   immutable HTTP caching headers.

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, UriSchemeContext, UriSchemeResponder};
use url::Url;

const MAX_EPUB_ENTRY_BYTES: usize = 24 * 1024 * 1024;
const MAX_LIBRARY_MEDIA_BYTES: usize = 16 * 1024 * 1024;

pub fn mime_type_for_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("avif") => "image/avif",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("css") => "text/css; charset=utf-8",
        Some("xhtml") | Some("html") | Some("htm") => "application/xhtml+xml; charset=utf-8",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}

pub fn sanitize_zip_entry_path(raw: &str) -> Result<String, String> {
    let normalized = raw.trim().replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if trimmed.is_empty() {
        return Err("EPUB 资源路径为空".to_string());
    }
    let mut parts = Vec::new();
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." || segment.contains('\0') {
            return Err("非法 EPUB 路径穿越".to_string());
        }
        parts.push(segment);
    }
    if parts.is_empty() {
        return Err("EPUB 资源路径无效".to_string());
    }
    Ok(parts.join("/"))
}

fn error_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn binary_response(bytes: Vec<u8>, content_type: &str, cache_control: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn parse_query_map(url: &Url) -> HashMap<String, String> {
    url.query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect()
}

fn serve_library_media(app: &AppHandle, params: &HashMap<String, String>) -> Response<Vec<u8>> {
    let Some(doc) = params.get("doc") else {
        return error_response(StatusCode::BAD_REQUEST, "missing doc parameter");
    };
    let Some(media_id) = params.get("id") else {
        return error_response(StatusCode::BAD_REQUEST, "missing id parameter");
    };
    match crate::library::resolve_document_media_for_protocol(app, doc, media_id) {
        Ok((path, mime_type)) => match std::fs::read(&path) {
            Ok(bytes) if !bytes.is_empty() && bytes.len() <= MAX_LIBRARY_MEDIA_BYTES => {
                binary_response(bytes, &mime_type, "public, max-age=31536000, immutable")
            }
            Ok(_) => error_response(StatusCode::PAYLOAD_TOO_LARGE, "media exceeds size cap"),
            Err(err) => error_response(StatusCode::NOT_FOUND, &format!("read error: {err}")),
        },
        Err(err) => error_response(StatusCode::NOT_FOUND, &err),
    }
}

fn serve_epub_entry(app: &AppHandle, params: &HashMap<String, String>) -> Response<Vec<u8>> {
    let Some(book_rel) = params.get("book") else {
        return error_response(StatusCode::BAD_REQUEST, "missing book parameter");
    };
    let Some(entry_raw) = params.get("entry") else {
        return error_response(StatusCode::BAD_REQUEST, "missing entry parameter");
    };
    let entry_path = match sanitize_zip_entry_path(entry_raw) {
        Ok(p) => p,
        Err(err) => return error_response(StatusCode::BAD_REQUEST, &err),
    };
    let book_path = match crate::library::resolve_epub_book_path_for_protocol(app, book_rel) {
        Ok(p) => p,
        Err(err) => return error_response(StatusCode::NOT_FOUND, &err),
    };
    let file = match File::open(&book_path) {
        Ok(f) => f,
        Err(err) => return error_response(StatusCode::NOT_FOUND, &format!("open error: {err}")),
    };
    let mut archive = match zip::ZipArchive::new(file) {
        Ok(a) => a,
        Err(err) => return error_response(StatusCode::BAD_REQUEST, &format!("zip error: {err}")),
    };
    let mut entry = match archive.by_name(&entry_path) {
        Ok(e) => e,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "epub entry not found"),
    };
    if entry.size() as usize > MAX_EPUB_ENTRY_BYTES {
        return error_response(StatusCode::PAYLOAD_TOO_LARGE, "epub entry exceeds size cap");
    }
    let mut bytes = Vec::with_capacity(entry.size().min(MAX_EPUB_ENTRY_BYTES as u64) as usize);
    if let Err(err) = entry
        .by_ref()
        .take((MAX_EPUB_ENTRY_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
    {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, &format!("read error: {err}"));
    }
    if bytes.len() > MAX_EPUB_ENTRY_BYTES {
        return error_response(StatusCode::PAYLOAD_TOO_LARGE, "epub entry exceeds size cap");
    }
    let mime = mime_type_for_path(&entry_path);
    binary_response(bytes, mime, "public, max-age=86400")
}

/// Concrete desktop (`tauri::Wry`) handler executing binary I/O on Tauri's blocking pool.
pub fn handle_wry_request(
    ctx: UriSchemeContext<'_, tauri::Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    let raw_uri = request.uri().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let parsed = match Url::parse(&raw_uri) {
            Ok(u) => u,
            Err(_) => {
                responder.respond(error_response(StatusCode::BAD_REQUEST, "invalid uri"));
                return;
            }
        };
        let params = parse_query_map(&parsed);
        let route = parsed.path().trim_matches('/');
        let response = match route {
            "library-media" => serve_library_media(&app, &params),
            "epub-entry" => serve_epub_entry(&app, &params),
            "pdf-page" => crate::pdf::serve_pdf_page_for_protocol(&app, &params),
            _ => error_response(StatusCode::NOT_FOUND, "unknown seamind-media route"),
        };
        responder.respond(response);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_valid_zip_paths_and_blocks_traversal() {
        assert_eq!(
            sanitize_zip_entry_path("/OEBPS/Images/cover.jpg").unwrap(),
            "OEBPS/Images/cover.jpg"
        );
        assert_eq!(
            sanitize_zip_entry_path("OEBPS\\Styles\\main.css").unwrap(),
            "OEBPS/Styles/main.css"
        );
        assert!(sanitize_zip_entry_path("../secret.txt").is_err());
        assert!(sanitize_zip_entry_path("OEBPS/../../etc/passwd").is_err());
        assert!(sanitize_zip_entry_path("").is_err());
    }

    #[test]
    fn detects_common_media_mime_types() {
        assert_eq!(mime_type_for_path("cover.webp"), "image/webp");
        assert_eq!(mime_type_for_path("figure.PNG"), "image/png");
        assert_eq!(mime_type_for_path("book.woff2"), "font/woff2");
        assert_eq!(mime_type_for_path("audio.m4a"), "audio/mp4");
    }
}
