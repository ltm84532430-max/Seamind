//! `seamind-pdf`: Native hardware-accelerated Rust PDF rendering engine.
//!
//! Architecture (OOP layered modules):
//! - [`model`]: immutable value objects, DTOs, DPI width quantizer, and typed errors
//! - [`backend`]: abstract [`PdfRasterBackend`] / [`PdfDocumentHandle`] traits + Windows Direct2D/WinRT implementation
//! - [`cache`]: scan-resistant byte-weighted Segmented LRU (SLRU) + atomic persistent disk cache
//! - [`scheduler`]: single-flight request coalescer + directional predictive prefetch planner
//! - [`engine`]: thread-safe [`PdfEngine`] aggregate root

pub mod backend;
pub mod cache;
pub mod engine;
pub mod model;
pub mod scheduler;

pub use backend::{create_default_backend, PdfDocumentHandle, PdfRasterBackend};
pub use cache::{DiskRenderCache, SegmentedByteLruCache, SlruStats};
pub use engine::{PdfEngine, PdfEngineConfig};
pub use model::{
    quantize_render_width, CacheHitSource, DocumentMetadata, EngineCapabilities, EngineMetrics,
    ImageFormat, PageDimensions, PdfError, RenderCacheKey, RenderPriority, RenderRequest,
    RenderedImage, Rgba8, TileRect,
};
pub use scheduler::{DirectionalPrefetchPlanner, SingleFlightRegistry};

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    struct MockHandle {
        pages: u32,
        render_calls: Arc<AtomicUsize>,
        delay_ms: u64,
    }

    impl PdfDocumentHandle for MockHandle {
        fn page_count(&self) -> u32 {
            self.pages
        }

        fn is_password_protected(&self) -> bool {
            false
        }

        fn page_dimensions(&self, page_index: u32) -> Result<PageDimensions, PdfError> {
            if page_index >= self.pages {
                return Err(PdfError::PageOutOfRange {
                    page_index,
                    page_count: self.pages,
                });
            }
            Ok(PageDimensions {
                page_number: page_index + 1,
                width: 612.0,
                height: 792.0,
                rotation_deg: 0,
            })
        }

        fn render_page(
            &self,
            page_index: u32,
            target_width: u32,
            format: ImageFormat,
            _background: Rgba8,
            _tile: Option<TileRect>,
        ) -> Result<(Vec<u8>, u32, u32), PdfError> {
            if self.delay_ms > 0 {
                thread::sleep(Duration::from_millis(self.delay_ms));
            }
            self.render_calls.fetch_add(1, Ordering::SeqCst);
            let mut bytes = match format {
                ImageFormat::Png => b"\x89PNG\r\n\x1a\nMOCK".to_vec(),
                ImageFormat::Jpeg => vec![0xFF, 0xD8, 0xFF, 0xE0, page_index as u8],
            };
            bytes.extend_from_slice(&target_width.to_le_bytes());
            Ok((bytes, target_width, ((target_width as f32) * 1.294) as u32))
        }
    }

    struct MockBackend {
        pages: u32,
        render_calls: Arc<AtomicUsize>,
        delay_ms: u64,
    }

    impl PdfRasterBackend for MockBackend {
        fn name(&self) -> &'static str {
            "mock-backend"
        }
        fn is_available(&self) -> bool {
            true
        }
        fn supports_tiling(&self) -> bool {
            true
        }
        fn open_path(
            &self,
            _path: &std::path::Path,
            _password: Option<&str>,
        ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError> {
            Ok(Arc::new(MockHandle {
                pages: self.pages,
                render_calls: Arc::clone(&self.render_calls),
                delay_ms: self.delay_ms,
            }))
        }
        fn open_bytes(
            &self,
            _bytes: &[u8],
            _password: Option<&str>,
        ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError> {
            Ok(Arc::new(MockHandle {
                pages: self.pages,
                render_calls: Arc::clone(&self.render_calls),
                delay_ms: self.delay_ms,
            }))
        }
    }

    #[test]
    fn slru_cache_protects_hot_reading_pages_from_thumbnail_scan_pollution() {
        // Total 10 KiB: Protected 7.5 KiB, Probationary ~2.5 KiB
        let mut cache = SegmentedByteLruCache::<String, Vec<u8>>::new(10 * 1024);

        // Active reading spread (promoted immediately to protected: 2 x 3 KiB = 6 KiB)
        cache.insert("spread-1".into(), vec![1; 3072], 3072, true);
        cache.insert("spread-2".into(), vec![2; 3072], 3072, true);

        // Rapid sweep of 20 sidebar thumbnails (each 1 KiB, probationary only)
        for i in 0..20 {
            cache.insert(format!("thumb-{i}"), vec![9; 1024], 1024, false);
        }

        // Hot reading spread must survive the entire thumbnail sweep!
        assert!(cache.get(&"spread-1".to_string()).is_some());
        assert!(cache.get(&"spread-2".to_string()).is_some());
        let stats = cache.stats();
        assert!(stats.total_bytes <= 10 * 1024);
        assert!(stats.evictions > 0);
    }

    #[test]
    fn single_flight_coalesces_concurrent_identical_renders() {
        let render_calls = Arc::new(AtomicUsize::new(0));
        let engine = Arc::new(PdfEngine::new(
            Arc::new(MockBackend {
                pages: 10,
                render_calls: Arc::clone(&render_calls),
                delay_ms: 40,
            }),
            PdfEngineConfig::default(),
        ));
        engine
            .open_document_bytes("doc-1".into(), "fp-1".into(), b"%PDF-1.4", None)
            .unwrap();

        let mut handles = Vec::new();
        for _ in 0..6 {
            let eng = Arc::clone(&engine);
            handles.push(thread::spawn(move || {
                eng.render_page(
                    "doc-1",
                    &RenderRequest {
                        page_index: 2,
                        target_width: 900,
                        format: ImageFormat::Png,
                        background: Rgba8::WHITE,
                        priority: RenderPriority::Critical,
                        tile: None,
                        allow_disk_cache: false,
                    },
                )
                .unwrap()
            }));
        }

        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(render_calls.load(Ordering::SeqCst), 1);
        assert!(results.iter().all(|r| r.width == quantize_render_width(900)));
        assert!(
            results.iter().any(|r| r.cache_hit == CacheHitSource::Coalesced)
                || results.iter().any(|r| r.cache_hit == CacheHitSource::Memory)
        );
    }

    #[test]
    fn directional_prefetch_adapts_to_forward_and_backward_velocity() {
        let forward = DirectionalPrefetchPlanner::plan(10, Some(9), 30, 2);
        assert_eq!(forward[0], 11);
        assert_eq!(forward[1], 12);
        assert_eq!(forward[2], 9);

        let backward = DirectionalPrefetchPlanner::plan(10, Some(11), 30, 2);
        assert_eq!(backward[0], 9);
        assert_eq!(backward[1], 8);
        assert_eq!(backward[2], 11);
    }

    #[test]
    fn width_quantization_buckets_smoothly() {
        assert_eq!(quantize_render_width(135), 160);
        assert_eq!(quantize_render_width(142), 160);
        assert_eq!(quantize_render_width(700), 704);
        assert_eq!(quantize_render_width(1300), 1408);
    }

    /// Generates a minimal, spec-compliant 1-page `%PDF-1.4` binary with valid byte-offset xref table.
    fn build_minimal_valid_pdf() -> Vec<u8> {
        let mut pdf = Vec::new();
        pdf.extend_from_slice(b"%PDF-1.4\n");
        let objects = [
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
            "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n",
            "4 0 obj\n<< /Length 34 >>\nstream\n0.1 0.3 0.7 rg 72 600 468 120 re f\nendstream\nendobj\n",
        ];
        let mut offsets = Vec::with_capacity(objects.len());
        for obj in &objects {
            offsets.push(pdf.len());
            pdf.extend_from_slice(obj.as_bytes());
        }
        let xref_offset = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
        for off in offsets {
            pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
                objects.len() + 1
            )
            .as_bytes(),
        );
        pdf
    }

    #[cfg(windows)]
    #[test]
    fn winrt_direct2d_backend_renders_real_pdf_to_png_jpeg_and_sub_tile() {
        let engine = PdfEngine::with_default_backend(PdfEngineConfig::default());
        assert!(engine.capabilities().native_available);
        assert_eq!(engine.capabilities().backend_name, "winrt-direct2d");

        let pdf_bytes = build_minimal_valid_pdf();
        let meta = engine
            .open_document_bytes("winrt-smoke".into(), "smoke-fp".into(), &pdf_bytes, None)
            .expect("WinRT should open minimal valid PDF");
        assert_eq!(meta.page_count, 1);
        assert!((meta.pages[0].width - 612.0).abs() < 2.0);
        assert!((meta.pages[0].height - 792.0).abs() < 2.0);

        // 1. Render full page to PNG with warm Folio paper tint
        let png = engine
            .render_page(
                "winrt-smoke",
                &RenderRequest {
                    page_index: 0,
                    target_width: 640,
                    format: ImageFormat::Png,
                    background: Rgba8::WARM_PAPER,
                    priority: RenderPriority::Critical,
                    tile: None,
                    allow_disk_cache: false,
                },
            )
            .expect("WinRT PNG render should succeed");
        assert!(cache::validate_image_magic(&png.bytes, ImageFormat::Png));
        assert_eq!(png.cache_hit, CacheHitSource::Rendered);

        // 2. Second identical request hits SLRU RAM cache instantaneously
        let png_cached = engine
            .render_page(
                "winrt-smoke",
                &RenderRequest {
                    page_index: 0,
                    target_width: 640,
                    format: ImageFormat::Png,
                    background: Rgba8::WARM_PAPER,
                    priority: RenderPriority::Critical,
                    tile: None,
                    allow_disk_cache: false,
                },
            )
            .expect("cached PNG lookup");
        assert_eq!(png_cached.cache_hit, CacheHitSource::Memory);

        // 3. Render thumbnail JPEG
        let jpg = engine
            .render_page(
                "winrt-smoke",
                &RenderRequest {
                    page_index: 0,
                    target_width: 220,
                    format: ImageFormat::Jpeg,
                    background: Rgba8::WHITE,
                    priority: RenderPriority::Normal,
                    tile: None,
                    allow_disk_cache: false,
                },
            )
            .expect("WinRT JPEG thumbnail render should succeed");
        assert!(cache::validate_image_magic(&jpg.bytes, ImageFormat::Jpeg));

        // 4. Render normalized sub-page tile (top-left quadrant)
        let tile = engine
            .render_page(
                "winrt-smoke",
                &RenderRequest {
                    page_index: 0,
                    target_width: 512,
                    format: ImageFormat::Png,
                    background: Rgba8::WHITE,
                    priority: RenderPriority::High,
                    tile: TileRect::from_normalized(0.0, 0.0, 0.5, 0.5),
                    allow_disk_cache: false,
                },
            )
            .expect("WinRT tiled render should succeed");
        assert!(cache::validate_image_magic(&tile.bytes, ImageFormat::Png));
    }
}
