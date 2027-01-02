//! Tauri Desktop Adapter for the `seamind-pdf` Native Rust PDF Engine.
//!
//! Architectural role (Adapter + Facade):
//! - Bridges Tauri IPC commands & the zero-copy `seamind-media://localhost/pdf-page`
//!   URI protocol to the pure domain crate [`seamind_pdf::PdfEngine`].
//! - Enforces path validation and opaque `doc_id` token registration so arbitrary
//!   filesystem paths cannot be probed directly through URI query parameters.

use seamind_pdf::{
    DocumentMetadata, EngineCapabilities, EngineMetrics, ImageFormat, PdfEngine, PdfEngineConfig,
    RenderPriority, RenderRequest, Rgba8, TileRect,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::UNIX_EPOCH;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePdfOpenResponse {
    pub doc_id: String,
    pub page_count: u32,
    pub is_password_protected: bool,
    pub backend_name: String,
    pub pages: Vec<seamind_pdf::PageDimensions>,
    pub sha256: String,
}

struct RegisteredDoc {
    canonical_path: PathBuf,
    fingerprint: String,
    metadata: DocumentMetadata,
    ref_count: usize,
}

/// Managed Tauri state owning the singleton [`PdfEngine`] and validated document registry.
pub struct PdfEngineState {
    engine: OnceLock<Arc<PdfEngine>>,
    registry: Mutex<HashMap<String, RegisteredDoc>>,
}

impl Default for PdfEngineState {
    fn default() -> Self {
        Self::new()
    }
}

impl PdfEngineState {
    pub fn new() -> Self {
        Self {
            engine: OnceLock::new(),
            registry: Mutex::new(HashMap::new()),
        }
    }

    /// Initializes the engine with an app-scoped persistent disk cache directory.
    pub fn init_with_cache_dir(&self, cache_dir: PathBuf) {
        let _ = self.engine.get_or_init(|| {
            Arc::new(PdfEngine::with_default_backend(PdfEngineConfig {
                memory_budget_bytes: 128 * 1024 * 1024,
                max_open_documents: 16,
                disk_cache_dir: Some(cache_dir),
                disk_quota_bytes: 256 * 1024 * 1024,
            }))
        });
    }

    pub fn engine(&self) -> Arc<PdfEngine> {
        Arc::clone(self.engine.get_or_init(|| {
            Arc::new(PdfEngine::with_default_backend(PdfEngineConfig::default()))
        }))
    }

    fn compute_doc_identity(canonical_path: &Path) -> Result<(String, String), String> {
        let meta =
            fs::metadata(canonical_path).map_err(|e| format!("无法读取 PDF 文件元数据：{e}"))?;
        if !meta.is_file() {
            return Err("目标路径不是有效的 PDF 文件。".to_string());
        }
        let is_pdf_ext = canonical_path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"));
        if !is_pdf_ext {
            return Err("只允许打开 .pdf 后缀的文件。".to_string());
        }

        // Validate PDF magic signature in first 1024 bytes before touching native rasterizer
        let mut header = Vec::with_capacity(1024);
        File::open(canonical_path)
            .and_then(|file| file.take(1024).read_to_end(&mut header))
            .map_err(|e| format!("无法读取 PDF 文件头：{e}"))?;
        if !header.windows(5).any(|w| w == b"%PDF-") {
            return Err("所选文件不包含有效的 %PDF- 文件头。".to_string());
        }

        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let mut hasher = Sha256::new();
        hasher.update(canonical_path.to_string_lossy().as_bytes());
        hasher.update(b":");
        hasher.update(meta.len().to_le_bytes());
        hasher.update(b":");
        hasher.update(mtime.to_le_bytes());
        let full_hex = format!("{:x}", hasher.finalize());
        let doc_id = full_hex[0..24].to_string();
        Ok((doc_id, full_hex))
    }

    pub fn open_validated_path(
        &self,
        raw_path: &str,
        password: Option<&str>,
    ) -> Result<NativePdfOpenResponse, String> {
        let canonical = fs::canonicalize(Path::new(raw_path.trim()))
            .map_err(|e| format!("无法定位 PDF 文件路径：{e}"))?;
        let (doc_id, fingerprint) = Self::compute_doc_identity(&canonical)?;

        // Fast path: reuse already-open document session
        {
            let mut reg = self
                .registry
                .lock()
                .map_err(|_| "PDF 文档注册表锁异常".to_string())?;
            if let Some(existing) = reg.get_mut(&doc_id) {
                if self.engine().source_path(&doc_id).is_some() {
                    existing.ref_count += 1;
                    return Ok(NativePdfOpenResponse {
                        doc_id: existing.metadata.doc_id.clone(),
                        page_count: existing.metadata.page_count,
                        is_password_protected: existing.metadata.is_password_protected,
                        backend_name: existing.metadata.backend_name.clone(),
                        pages: existing.metadata.pages.clone(),
                        sha256: existing.fingerprint.clone(),
                    });
                }
            }
        }

        let engine = self.engine();
        let metadata = engine
            .open_document_path(doc_id.clone(), fingerprint.clone(), &canonical, password)
            .map_err(|e| e.to_string())?;

        let response = NativePdfOpenResponse {
            doc_id: metadata.doc_id.clone(),
            page_count: metadata.page_count,
            is_password_protected: metadata.is_password_protected,
            backend_name: metadata.backend_name.clone(),
            pages: metadata.pages.clone(),
            sha256: fingerprint.clone(),
        };

        let mut reg = self
            .registry
            .lock()
            .map_err(|_| "PDF 文档注册表锁异常".to_string())?;
        reg.insert(
            doc_id,
            RegisteredDoc {
                canonical_path: canonical,
                fingerprint,
                metadata,
                ref_count: 1,
            },
        );
        Ok(response)
    }

    /// Re-opens a previously registered document transparently if its native handle was
    /// evicted from the bounded open-document LRU pool.
    fn ensure_open_for_protocol(&self, doc_id: &str) -> Result<(), String> {
        let engine = self.engine();
        if engine.source_path(doc_id).is_some() {
            return Ok(());
        }
        let (path, fingerprint) = {
            let reg = self
                .registry
                .lock()
                .map_err(|_| "PDF 注册表不可用".to_string())?;
            let Some(entry) = reg.get(doc_id) else {
                return Err("未注册的 PDF 文档会话".to_string());
            };
            (entry.canonical_path.clone(), entry.fingerprint.clone())
        };
        engine
            .open_document_path(doc_id.to_string(), fingerprint, &path, None)
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn close_document(&self, doc_id: &str, evict_cache: bool) -> bool {
        let should_close = {
            let Ok(mut reg) = self.registry.lock() else {
                return false;
            };
            if let Some(entry) = reg.get_mut(doc_id) {
                entry.ref_count = entry.ref_count.saturating_sub(1);
                if entry.ref_count == 0 {
                    // Keep lightweight registry entry so cached cover/thumb URLs remain valid unless evict_cache=true
                    if evict_cache {
                        reg.remove(doc_id);
                    }
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if should_close {
            self.engine().close_document(doc_id, evict_cache)
        } else {
            false
        }
    }

    pub fn evict_document(&self, doc_id: &str) -> usize {
        let fp = {
            let Ok(mut reg) = self.registry.lock() else {
                return 0;
            };
            reg.remove(doc_id).map(|e| e.fingerprint)
        };
        let engine = self.engine();
        engine.close_document(doc_id, true);
        fp.map(|f| engine.evict_document_cache(&f)).unwrap_or(0)
    }
}

// ---------------------------------------------------------------------------
// Zero-Copy Binary Protocol Handler (`seamind-media://localhost/pdf-page`)
// ---------------------------------------------------------------------------

fn protocol_error(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn serve_pdf_page_for_protocol(
    app: &AppHandle,
    params: &HashMap<String, String>,
) -> Response<Vec<u8>> {
    let Some(doc_id) = params.get("doc").map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return protocol_error(StatusCode::BAD_REQUEST, "missing doc parameter");
    };
    let page_one_based: u32 = match params.get("page").and_then(|v| v.parse::<u32>().ok()) {
        Some(p) if p >= 1 => p,
        _ => return protocol_error(StatusCode::BAD_REQUEST, "invalid 1-based page parameter"),
    };
    let target_width: u32 = params
        .get("w")
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1024)
        .clamp(64, 4096);
    let format = ImageFormat::parse_loose(params.get("fmt").map(String::as_str));
    let background = Rgba8::parse_hex(params.get("bg").map(String::as_str));
    let priority = RenderPriority::parse_loose(params.get("p").map(String::as_str));

    let tile = match (
        params.get("tx").and_then(|v| v.parse::<f32>().ok()),
        params.get("ty").and_then(|v| v.parse::<f32>().ok()),
        params.get("tw").and_then(|v| v.parse::<f32>().ok()),
        params.get("th").and_then(|v| v.parse::<f32>().ok()),
    ) {
        (Some(tx), Some(ty), Some(tw), Some(th)) => TileRect::from_normalized(tx, ty, tw, th),
        _ => None,
    };

    let allow_disk_cache = match params.get("disk").map(String::as_str) {
        Some("1") | Some("true") => true,
        Some("0") | Some("false") => false,
        _ => target_width <= 384 && tile.is_none(),
    };

    let state = app.state::<PdfEngineState>();
    if let Err(err) = state.ensure_open_for_protocol(doc_id) {
        return protocol_error(StatusCode::NOT_FOUND, &err);
    }

    let request = RenderRequest {
        page_index: page_one_based - 1,
        target_width,
        format,
        background,
        priority,
        tile,
        allow_disk_cache,
    };

    match state.engine().render_page(doc_id, &request) {
        Ok(rendered) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, rendered.format.mime_type())
            .header(header::CACHE_CONTROL, "public, max-age=86400")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(
                header::ACCESS_CONTROL_EXPOSE_HEADERS,
                "X-Seamind-Pdf-Cache, X-Seamind-Pdf-Width, X-Seamind-Pdf-Height",
            )
            .header("X-Seamind-Pdf-Cache", rendered.cache_hit.as_header_value())
            .header("X-Seamind-Pdf-Width", rendered.width.to_string())
            .header("X-Seamind-Pdf-Height", rendered.height.to_string())
            .body(rendered.bytes)
            .unwrap_or_else(|_| Response::new(Vec::new())),
        Err(err) => protocol_error(StatusCode::INTERNAL_SERVER_ERROR, &err.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Tauri IPC Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn pdf_engine_capabilities(state: State<'_, PdfEngineState>) -> EngineCapabilities {
    state.engine().capabilities()
}

#[tauri::command]
pub async fn pdf_engine_open(
    app: AppHandle,
    path: String,
    password: Option<String>,
) -> Result<NativePdfOpenResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<PdfEngineState>();
        state.open_validated_path(&path, password.as_deref())
    })
    .await
    .map_err(|e| format!("PDF 打开任务异常：{e}"))?
}

#[tauri::command]
pub fn pdf_engine_close(
    state: State<'_, PdfEngineState>,
    doc_id: String,
    evict_cache: Option<bool>,
) -> bool {
    state.close_document(&doc_id, evict_cache.unwrap_or(false))
}

#[tauri::command]
pub async fn pdf_engine_prefetch(
    app: AppHandle,
    doc_id: String,
    current_page: u32,
    target_width: u32,
    format: Option<String>,
    background_hex: Option<String>,
    radius: Option<u32>,
) -> Result<Vec<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<PdfEngineState>();
        state.ensure_open_for_protocol(&doc_id)?;
        let fmt = ImageFormat::parse_loose(format.as_deref());
        let bg = Rgba8::parse_hex(background_hex.as_deref());
        let page_index = current_page.saturating_sub(1);
        let warmed = state.engine().prefetch_directional(
            &doc_id,
            page_index,
            target_width.clamp(64, 4096),
            fmt,
            bg,
            radius.unwrap_or(2).min(4),
        );
        // Convert back to 1-based page numbers for frontend telemetry
        Ok(warmed.into_iter().map(|i| i + 1).collect())
    })
    .await
    .map_err(|e| format!("PDF 预热任务异常：{e}"))?
}

#[tauri::command]
pub fn pdf_engine_stats(state: State<'_, PdfEngineState>) -> EngineMetrics {
    state.engine().metrics()
}

#[tauri::command]
pub fn pdf_engine_evict_document(state: State<'_, PdfEngineState>, doc_id: String) -> usize {
    state.evict_document(&doc_id)
}
