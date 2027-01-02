//! Portable fallback backend used on targets without an OS-native PDF rasterizer.

use crate::backend::{PdfDocumentHandle, PdfRasterBackend};
use crate::model::PdfError;
use std::path::Path;
use std::sync::Arc;

pub struct UnavailablePdfBackend {
    reason: String,
}

impl UnavailablePdfBackend {
    pub fn new(reason: impl Into<String>) -> Self {
        Self {
            reason: reason.into(),
        }
    }
}

impl PdfRasterBackend for UnavailablePdfBackend {
    fn name(&self) -> &'static str {
        "unavailable"
    }

    fn is_available(&self) -> bool {
        false
    }

    fn supports_tiling(&self) -> bool {
        false
    }

    fn open_path(
        &self,
        _path: &Path,
        _password: Option<&str>,
    ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError> {
        Err(PdfError::Unavailable(self.reason.clone()))
    }

    fn open_bytes(
        &self,
        _bytes: &[u8],
        _password: Option<&str>,
    ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError> {
        Err(PdfError::Unavailable(self.reason.clone()))
    }
}
