//! Pluggable PDF rasterization backend strategy traits (Dependency Inversion + Open/Closed).

pub mod fallback;
#[cfg(windows)]
pub mod winrt;

use crate::model::{ImageFormat, PageDimensions, PdfError, Rgba8, TileRect};
use std::path::Path;
use std::sync::Arc;

/// Opened native document handle abstraction.
/// Each concrete backend (WinRT Direct2D, PDFium, Hayro, etc.) implements this trait.
pub trait PdfDocumentHandle: Send + Sync {
    fn page_count(&self) -> u32;
    fn is_password_protected(&self) -> bool;
    fn page_dimensions(&self, page_index: u32) -> Result<PageDimensions, PdfError>;

    /// Collects dimensions for all pages in the document.
    fn all_page_dimensions(&self) -> Result<Vec<PageDimensions>, PdfError> {
        let count = self.page_count();
        let mut out = Vec::with_capacity(count as usize);
        for idx in 0..count {
            out.push(self.page_dimensions(idx)?);
        }
        Ok(out)
    }

    /// Rasterizes a single page (or normalized sub-page tile) into encoded PNG/JPEG bytes.
    /// Returns `(encoded_bytes, pixel_width, pixel_height)`.
    fn render_page(
        &self,
        page_index: u32,
        target_width: u32,
        format: ImageFormat,
        background: Rgba8,
        tile: Option<TileRect>,
    ) -> Result<(Vec<u8>, u32, u32), PdfError>;
}

/// Abstract Strategy factory for opening PDF documents natively.
pub trait PdfRasterBackend: Send + Sync {
    fn name(&self) -> &'static str;
    fn is_available(&self) -> bool;
    fn supports_tiling(&self) -> bool;

    fn open_path(
        &self,
        path: &Path,
        password: Option<&str>,
    ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError>;

    fn open_bytes(
        &self,
        bytes: &[u8],
        password: Option<&str>,
    ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError>;
}

/// Selects the optimal native raster backend for the current target OS.
pub fn create_default_backend() -> Arc<dyn PdfRasterBackend> {
    #[cfg(windows)]
    {
        Arc::new(winrt::WinRtPdfBackend::new())
    }
    #[cfg(not(windows))]
    {
        Arc::new(fallback::UnavailablePdfBackend::new(
            "Native OS PDF rasterizer currently targets Windows Direct2D/WinRT; frontend falls back to pdf.js",
        ))
    }
}
