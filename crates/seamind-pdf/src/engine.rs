//! Aggregate Root [`PdfEngine`] composing pluggable raster backend, bounded document handle pool,
//! scan-resistant SLRU memory cache, optional persistent disk cache, and single-flight coalescer.

use crate::backend::{create_default_backend, PdfDocumentHandle, PdfRasterBackend};
use crate::cache::{DiskRenderCache, SegmentedByteLruCache};
use crate::model::{
    CacheHitSource, DocumentMetadata, EngineCapabilities, EngineMetrics, ImageFormat,
    PageDimensions, PdfError, RenderCacheKey, RenderRequest, RenderedImage,
};
use crate::scheduler::{DirectionalPrefetchPlanner, SingleFlightRegistry};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Engine configuration value object.
#[derive(Debug, Clone)]
pub struct PdfEngineConfig {
    /// Maximum RAM bytes allocated to rasterized page images (default: 128 MiB).
    pub memory_budget_bytes: usize,
    /// Maximum open native document handles kept warm simultaneously (default: 12).
    pub max_open_documents: usize,
    /// Optional persistent disk directory for covers & thumbnails.
    pub disk_cache_dir: Option<PathBuf>,
    /// Maximum persistent disk cache bytes (default: 256 MiB).
    pub disk_quota_bytes: u64,
}

impl Default for PdfEngineConfig {
    fn default() -> Self {
        Self {
            memory_budget_bytes: 128 * 1024 * 1024,
            max_open_documents: 12,
            disk_cache_dir: None,
            disk_quota_bytes: 256 * 1024 * 1024,
        }
    }
}

#[derive(Clone)]
struct CachedRasterEntry {
    bytes: Vec<u8>,
    width: u32,
    height: u32,
    format: ImageFormat,
}

struct OpenDocEntry {
    handle: Arc<dyn PdfDocumentHandle>,
    fingerprint: String,
    source_path: Option<PathBuf>,
    last_page_index: Option<u32>,
}

/// Bounded LRU pool of open native document handles.
struct DocumentHandlePool {
    max_open: usize,
    entries: HashMap<String, OpenDocEntry>,
    lru_order: VecDeque<String>,
}

impl DocumentHandlePool {
    fn new(max_open: usize) -> Self {
        Self {
            max_open: max_open.max(2),
            entries: HashMap::new(),
            lru_order: VecDeque::new(),
        }
    }

    fn touch(&mut self, doc_id: &str) {
        if let Some(pos) = self.lru_order.iter().position(|id| id == doc_id) {
            self.lru_order.remove(pos);
        }
        self.lru_order.push_back(doc_id.to_string());
    }

    fn insert(&mut self, doc_id: String, entry: OpenDocEntry) {
        self.entries.insert(doc_id.clone(), entry);
        self.touch(&doc_id);
        while self.entries.len() > self.max_open {
            if let Some(evict_id) = self.lru_order.pop_front() {
                self.entries.remove(&evict_id);
            } else {
                break;
            }
        }
    }

    fn get_handle(&mut self, doc_id: &str) -> Option<(Arc<dyn PdfDocumentHandle>, String)> {
        let pair = self
            .entries
            .get(doc_id)
            .map(|e| (Arc::clone(&e.handle), e.fingerprint.clone()));
        if pair.is_some() {
            self.touch(doc_id);
        }
        pair
    }

    fn update_reading_position(&mut self, doc_id: &str, page_index: u32) -> (Option<u32>, u32) {
        if let Some(entry) = self.entries.get_mut(doc_id) {
            let prev = entry.last_page_index.replace(page_index);
            return (prev, entry.handle.page_count());
        }
        (None, 0)
    }

    fn remove(&mut self, doc_id: &str) -> Option<String> {
        if let Some(pos) = self.lru_order.iter().position(|id| id == doc_id) {
            self.lru_order.remove(pos);
        }
        self.entries.remove(doc_id).map(|e| e.fingerprint)
    }

    fn len(&self) -> usize {
        self.entries.len()
    }

    fn source_path(&self, doc_id: &str) -> Option<PathBuf> {
        self.entries
            .get(doc_id)
            .and_then(|e| e.source_path.clone())
    }
}

/// Thread-safe, OOP Aggregate Root orchestrating native PDF document opening, rasterization,
/// scan-resistant SLRU caching, disk persistence, and single-flight coalescing.
pub struct PdfEngine {
    backend: Arc<dyn PdfRasterBackend>,
    documents: Mutex<DocumentHandlePool>,
    memory_cache: Mutex<SegmentedByteLruCache<RenderCacheKey, CachedRasterEntry>>,
    disk_cache: Option<DiskRenderCache>,
    single_flight: SingleFlightRegistry<RenderCacheKey, CachedRasterEntry, PdfError>,
    disk_hits: AtomicU64,
    coalesced_hits: AtomicU64,
    rendered_count: AtomicU64,
    total_render_us: AtomicU64,
}

impl PdfEngine {
    pub fn with_default_backend(config: PdfEngineConfig) -> Self {
        Self::new(create_default_backend(), config)
    }

    pub fn new(backend: Arc<dyn PdfRasterBackend>, config: PdfEngineConfig) -> Self {
        let disk_cache = config
            .disk_cache_dir
            .and_then(|dir| DiskRenderCache::new(dir, config.disk_quota_bytes).ok());

        Self {
            backend,
            documents: Mutex::new(DocumentHandlePool::new(config.max_open_documents)),
            memory_cache: Mutex::new(SegmentedByteLruCache::new(config.memory_budget_bytes)),
            disk_cache,
            single_flight: SingleFlightRegistry::new(),
            disk_hits: AtomicU64::new(0),
            coalesced_hits: AtomicU64::new(0),
            rendered_count: AtomicU64::new(0),
            total_render_us: AtomicU64::new(0),
        }
    }

    pub fn capabilities(&self) -> EngineCapabilities {
        let budget = self
            .memory_cache
            .lock()
            .map(|c| c.budget_bytes())
            .unwrap_or(0);
        EngineCapabilities {
            backend_name: self.backend.name().to_string(),
            native_available: self.backend.is_available(),
            supports_tiling: self.backend.supports_tiling(),
            supports_jpeg: self.backend.is_available(),
            supports_png: self.backend.is_available(),
            memory_budget_bytes: budget,
        }
    }

    /// Opens a PDF from disk under caller-supplied `doc_id` and `fingerprint`.
    pub fn open_document_path(
        &self,
        doc_id: String,
        fingerprint: String,
        path: &Path,
        password: Option<&str>,
    ) -> Result<DocumentMetadata, PdfError> {
        let handle = self.backend.open_path(path, password)?;
        let pages = handle.all_page_dimensions()?;
        let metadata = DocumentMetadata {
            doc_id: doc_id.clone(),
            page_count: handle.page_count(),
            is_password_protected: handle.is_password_protected(),
            backend_name: self.backend.name().to_string(),
            pages,
        };
        let mut pool = self
            .documents
            .lock()
            .map_err(|_| PdfError::RenderFailed("Document pool lock poisoned".into()))?;
        pool.insert(
            doc_id,
            OpenDocEntry {
                handle,
                fingerprint,
                source_path: Some(path.to_path_buf()),
                last_page_index: None,
            },
        );
        Ok(metadata)
    }

    /// Opens an in-memory PDF byte buffer (useful for unit tests and virtual documents).
    pub fn open_document_bytes(
        &self,
        doc_id: String,
        fingerprint: String,
        bytes: &[u8],
        password: Option<&str>,
    ) -> Result<DocumentMetadata, PdfError> {
        let handle = self.backend.open_bytes(bytes, password)?;
        let pages = handle.all_page_dimensions()?;
        let metadata = DocumentMetadata {
            doc_id: doc_id.clone(),
            page_count: handle.page_count(),
            is_password_protected: handle.is_password_protected(),
            backend_name: self.backend.name().to_string(),
            pages,
        };
        let mut pool = self
            .documents
            .lock()
            .map_err(|_| PdfError::RenderFailed("Document pool lock poisoned".into()))?;
        pool.insert(
            doc_id,
            OpenDocEntry {
                handle,
                fingerprint,
                source_path: None,
                last_page_index: None,
            },
        );
        Ok(metadata)
    }

    pub fn page_dimensions(&self, doc_id: &str) -> Result<Vec<PageDimensions>, PdfError> {
        let (handle, _) = self.resolve_handle(doc_id)?;
        handle.all_page_dimensions()
    }

    pub fn source_path(&self, doc_id: &str) -> Option<PathBuf> {
        self.documents.lock().ok()?.source_path(doc_id)
    }

    /// Closes an open document handle while optionally evicting its cached pages from RAM.
    pub fn close_document(&self, doc_id: &str, evict_cache: bool) -> bool {
        let fingerprint = self
            .documents
            .lock()
            .ok()
            .and_then(|mut pool| pool.remove(doc_id));
        if let Some(fp) = fingerprint {
            if evict_cache {
                if let Ok(mut cache) = self.memory_cache.lock() {
                    cache.retain(|k| k.doc_fingerprint != fp);
                }
            }
            return true;
        }
        false
    }

    pub fn evict_document_cache(&self, doc_fingerprint: &str) -> usize {
        self.memory_cache
            .lock()
            .map(|mut cache| cache.retain(|k| k.doc_fingerprint != doc_fingerprint))
            .unwrap_or(0)
    }

    /// Rasterizes a page (or sub-page tile) using 3-tier lookup:
    /// 1. Scan-resistant SLRU RAM cache
    /// 2. Optional persistent disk cache (for covers/thumbnails)
    /// 3. Single-flight coalesced native rasterization
    pub fn render_page(
        &self,
        doc_id: &str,
        request: &RenderRequest,
    ) -> Result<RenderedImage, PdfError> {
        let (handle, fingerprint) = self.resolve_handle(doc_id)?;
        let quantized_width = request.normalized_width();
        let cache_key = RenderCacheKey {
            doc_fingerprint: fingerprint,
            page_index: request.page_index,
            target_width: quantized_width,
            format: request.format,
            background: request.background,
            tile: request.tile,
        };

        // Tier 1: Scan-resistant SLRU RAM cache
        if let Ok(mut cache) = self.memory_cache.lock() {
            if let Some(entry) = cache.get(&cache_key) {
                return Ok(RenderedImage {
                    bytes: entry.bytes.clone(),
                    width: entry.width,
                    height: entry.height,
                    format: entry.format,
                    cache_hit: CacheHitSource::Memory,
                    render_ms: 0.0,
                });
            }
        }

        // Tier 2: Persistent disk cache (covers & thumbnails)
        if request.allow_disk_cache {
            if let Some(disk) = &self.disk_cache {
                if let Some(bytes) = disk.get(&cache_key) {
                    self.disk_hits.fetch_add(1, Ordering::Relaxed);
                    let dim = handle.page_dimensions(request.page_index).ok();
                    let est_h = dim
                        .map(|d| ((quantized_width as f32) * (d.height / d.width.max(1.0))).round() as u32)
                        .unwrap_or(quantized_width);
                    let entry = CachedRasterEntry {
                        bytes: bytes.clone(),
                        width: quantized_width,
                        height: est_h,
                        format: request.format,
                    };
                    if let Ok(mut cache) = self.memory_cache.lock() {
                        cache.insert(
                            cache_key,
                            entry,
                            bytes.len(),
                            request.priority.should_promote_immediately(),
                        );
                    }
                    return Ok(RenderedImage {
                        bytes,
                        width: quantized_width,
                        height: est_h,
                        format: request.format,
                        cache_hit: CacheHitSource::Disk,
                        render_ms: 0.0,
                    });
                }
            }
        }

        // Tier 3: Single-flight deduplicated native rasterization
        let started = Instant::now();
        let (result, coalesced) = self.single_flight.execute(cache_key.clone(), || {
            let (bytes, width, height) = handle.render_page(
                request.page_index,
                quantized_width,
                request.format,
                request.background,
                request.tile,
            )?;
            let entry = CachedRasterEntry {
                bytes,
                width,
                height,
                format: request.format,
            };
            if request.allow_disk_cache {
                if let Some(disk) = &self.disk_cache {
                    disk.put(&cache_key, &entry.bytes);
                }
            }
            if let Ok(mut cache) = self.memory_cache.lock() {
                cache.insert(
                    cache_key.clone(),
                    entry.clone(),
                    entry.bytes.len(),
                    request.priority.should_promote_immediately(),
                );
            }
            Ok(entry)
        });

        let elapsed_us = started.elapsed().as_micros() as u64;
        let entry = result?;
        if coalesced {
            self.coalesced_hits.fetch_add(1, Ordering::Relaxed);
        } else {
            self.rendered_count.fetch_add(1, Ordering::Relaxed);
            self.total_render_us.fetch_add(elapsed_us, Ordering::Relaxed);
        }

        Ok(RenderedImage {
            bytes: entry.bytes,
            width: entry.width,
            height: entry.height,
            format: entry.format,
            cache_hit: if coalesced {
                CacheHitSource::Coalesced
            } else {
                CacheHitSource::Rendered
            },
            render_ms: (elapsed_us as f64) / 1000.0,
        })
    }

    /// Computes directional prefetch page indices given the latest visited page and pre-warms them.
    pub fn prefetch_directional(
        &self,
        doc_id: &str,
        current_page_index: u32,
        target_width: u32,
        format: ImageFormat,
        background: crate::model::Rgba8,
        radius: u32,
    ) -> Vec<u32> {
        let (prev_page, page_count) = self
            .documents
            .lock()
            .map(|mut pool| pool.update_reading_position(doc_id, current_page_index))
            .unwrap_or((None, 0));
        if page_count == 0 {
            return Vec::new();
        }
        let plan =
            DirectionalPrefetchPlanner::plan(current_page_index, prev_page, page_count, radius);
        let mut warmed = Vec::with_capacity(plan.len());
        for page_index in plan {
            let req = RenderRequest {
                page_index,
                target_width,
                format,
                background,
                priority: crate::model::RenderPriority::Prefetch,
                tile: None,
                allow_disk_cache: target_width <= 384,
            };
            if self.render_page(doc_id, &req).is_ok() {
                warmed.push(page_index);
            }
        }
        warmed
    }

    pub fn prune_disk_cache(&self) -> usize {
        self.disk_cache
            .as_ref()
            .map(|d| d.prune_if_over_quota())
            .unwrap_or(0)
    }

    pub fn metrics(&self) -> EngineMetrics {
        let open_documents = self.documents.lock().map(|d| d.len()).unwrap_or(0);
        let slru = self
            .memory_cache
            .lock()
            .map(|c| c.stats())
            .unwrap_or_default();
        let rendered = self.rendered_count.load(Ordering::Relaxed);
        let total_ms = (self.total_render_us.load(Ordering::Relaxed) as f64) / 1000.0;
        EngineMetrics {
            backend_name: self.backend.name().to_string(),
            native_available: self.backend.is_available(),
            open_documents,
            memory_entries: slru.total_entries,
            memory_bytes: slru.total_bytes,
            memory_budget_bytes: slru.budget_bytes,
            protected_entries: slru.protected_entries,
            probationary_entries: slru.probationary_entries,
            memory_hits: slru.hits,
            disk_hits: self.disk_hits.load(Ordering::Relaxed),
            coalesced_hits: self.coalesced_hits.load(Ordering::Relaxed),
            misses: slru.misses,
            evictions: slru.evictions,
            total_render_ms: total_ms,
            avg_render_ms: if rendered > 0 {
                total_ms / (rendered as f64)
            } else {
                0.0
            },
        }
    }

    fn resolve_handle(&self, doc_id: &str) -> Result<(Arc<dyn PdfDocumentHandle>, String), PdfError> {
        let mut pool = self
            .documents
            .lock()
            .map_err(|_| PdfError::RenderFailed("Document pool lock poisoned".into()))?;
        pool.get_handle(doc_id)
            .ok_or_else(|| PdfError::InvalidDocument(format!("Unknown PDF document session: {doc_id}")))
    }
}
