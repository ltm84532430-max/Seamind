//! Concrete Windows Native Direct2D / WinRT PDF Rasterization Backend.
//!
//! Uses `windows::Data::Pdf::PdfDocument` + hardware WIC PNG/JPEG encoders built into
//! Windows 10/11 (zero external DLLs, hardware Direct2D/DirectWrite text & vector rendering,
//! native CJK font fallback, sub-page `SetSourceRect` tiling, and customizable paper background).

use crate::backend::{PdfDocumentHandle, PdfRasterBackend};
use crate::model::{ImageFormat, PageDimensions, PdfError, Rgba8, TileRect};
use std::cell::RefCell;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions, PdfPageRotation};
use windows::Foundation::Rect;
use windows::Graphics::Imaging::BitmapEncoder;
use windows::Storage::Streams::{DataReader, DataWriter, InMemoryRandomAccessStream};
use windows::UI::Color as UiColor;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows_core::HSTRING;

/// Upper bound on PDF file bytes buffered into an in-memory WinRT stream (512 MiB).
const MAX_PDF_FILE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_RENDER_DIM_PX: u32 = 4096;

thread_local! {
    static COM_MTA_INITIALIZED: RefCell<bool> = const { RefCell::new(false) };
}

fn ensure_com_mta() {
    COM_MTA_INITIALIZED.with(|flag| {
        if !*flag.borrow() {
            unsafe {
                // Ignores RPC_E_CHANGED_MODE if thread already initialized COM as STA;
                // WinRT Windows.Data.Pdf types are agile/both-threaded.
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }
            *flag.borrow_mut() = true;
        }
    });
}

fn map_winrt_err(context: &str, err: windows_core::Error) -> PdfError {
    PdfError::RenderFailed(format!("{context}: {err}"))
}

fn rotation_to_degrees(rotation: PdfPageRotation) -> u16 {
    match rotation {
        PdfPageRotation::Rotate90 => 90,
        PdfPageRotation::Rotate180 => 180,
        PdfPageRotation::Rotate270 => 270,
        _ => 0,
    }
}

/// Agile WinRT `PdfDocument` wrapper guarded by a per-document Mutex so concurrent
/// reads across multiple documents run in parallel without COM apartment contention.
struct AgilePdfDocument(PdfDocument);

// SAFETY: `Windows.Data.Pdf.PdfDocument` is declared `[marshaling_behavior(agile)]` and
// `[threading(both)]` in Windows SDK metadata, and all access is serialized through a Mutex.
unsafe impl Send for AgilePdfDocument {}
unsafe impl Sync for AgilePdfDocument {}

pub struct WinRtDocumentHandle {
    doc: Mutex<AgilePdfDocument>,
    page_count: u32,
    is_password_protected: bool,
    cached_dimensions: Vec<PageDimensions>,
}

impl WinRtDocumentHandle {
    fn from_bytes(bytes: &[u8], password: Option<&str>) -> Result<Self, PdfError> {
        ensure_com_mta();
        if bytes.is_empty() || !bytes.iter().take(1024).copied().collect::<Vec<_>>().windows(5).any(|w| w == b"%PDF-") {
            return Err(PdfError::InvalidDocument(
                "Missing valid %PDF- file signature".to_string(),
            ));
        }

        let stream = InMemoryRandomAccessStream::new()
            .map_err(|e| map_winrt_err("create in-memory WinRT stream", e))?;
        let out_stream = stream
            .GetOutputStreamAt(0)
            .map_err(|e| map_winrt_err("get output stream", e))?;
        let writer = DataWriter::CreateDataWriter(&out_stream)
            .map_err(|e| map_winrt_err("create DataWriter", e))?;

        // Write in 4 MiB chunks to avoid WinRT IPC spikes on huge PDFs
        for chunk in bytes.chunks(4 * 1024 * 1024) {
            writer
                .WriteBytes(chunk)
                .map_err(|e| map_winrt_err("write PDF bytes", e))?;
        }
        writer
            .StoreAsync()
            .map_err(|e| map_winrt_err("store stream async", e))?
            .join()
            .map_err(|e| map_winrt_err("store stream join", e))?;
        writer
            .FlushAsync()
            .map_err(|e| map_winrt_err("flush stream async", e))?
            .join()
            .map_err(|e| map_winrt_err("flush stream join", e))?;
        let _ = writer.DetachStream();
        stream
            .Seek(0)
            .map_err(|e| map_winrt_err("rewind input stream", e))?;

        let doc = if let Some(pw) = password {
            let hpw = HSTRING::from(pw);
            PdfDocument::LoadFromStreamWithPasswordAsync(&stream, &hpw)
                .map_err(|e| map_winrt_err("load encrypted PDF", e))?
                .join()
                .map_err(|e| map_winrt_err("load encrypted PDF join", e))?
        } else {
            PdfDocument::LoadFromStreamAsync(&stream)
                .map_err(|e| map_winrt_err("load PDF from stream", e))?
                .join()
                .map_err(|e| map_winrt_err("load PDF from stream join", e))?
        };

        let page_count = doc
            .PageCount()
            .map_err(|e| map_winrt_err("read page count", e))?;
        let is_password_protected = doc.IsPasswordProtected().unwrap_or(false);

        let mut cached_dimensions = Vec::with_capacity(page_count as usize);
        for idx in 0..page_count {
            let page = doc
                .GetPage(idx)
                .map_err(|e| map_winrt_err("inspect page dimensions", e))?;
            let size = page
                .Size()
                .map_err(|e| map_winrt_err("read page size", e))?;
            let rotation = page
                .Rotation()
                .map(rotation_to_degrees)
                .unwrap_or(0);
            let _ = page.Close();
            cached_dimensions.push(PageDimensions {
                page_number: idx + 1,
                // WinRT returns 96-DPI DIPs; scale by 72/96 = 0.75 to match standard PDF points
                width: (size.Width * 0.75).max(1.0),
                height: (size.Height * 0.75).max(1.0),
                rotation_deg: rotation,
            });
        }

        Ok(Self {
            doc: Mutex::new(AgilePdfDocument(doc)),
            page_count,
            is_password_protected,
            cached_dimensions,
        })
    }
}

impl PdfDocumentHandle for WinRtDocumentHandle {
    fn page_count(&self) -> u32 {
        self.page_count
    }

    fn is_password_protected(&self) -> bool {
        self.is_password_protected
    }

    fn page_dimensions(&self, page_index: u32) -> Result<PageDimensions, PdfError> {
        self.cached_dimensions
            .get(page_index as usize)
            .copied()
            .ok_or(PdfError::PageOutOfRange {
                page_index,
                page_count: self.page_count,
            })
    }

    fn all_page_dimensions(&self) -> Result<Vec<PageDimensions>, PdfError> {
        Ok(self.cached_dimensions.clone())
    }

    fn render_page(
        &self,
        page_index: u32,
        target_width: u32,
        format: ImageFormat,
        background: Rgba8,
        tile: Option<TileRect>,
    ) -> Result<(Vec<u8>, u32, u32), PdfError> {
        ensure_com_mta();
        if page_index >= self.page_count {
            return Err(PdfError::PageOutOfRange {
                page_index,
                page_count: self.page_count,
            });
        }

        let guard = self
            .doc
            .lock()
            .map_err(|_| PdfError::RenderFailed("WinRT document lock poisoned".to_string()))?;
        let page = guard
            .0
            .GetPage(page_index)
            .map_err(|e| map_winrt_err("GetPage", e))?;
        let size = page.Size().map_err(|e| map_winrt_err("page.Size", e))?;
        let src_w = size.Width.max(1.0);
        let src_h = size.Height.max(1.0);

        let options =
            PdfPageRenderOptions::new().map_err(|e| map_winrt_err("PdfPageRenderOptions", e))?;

        let (region_w, region_h) = if let Some(tile_rect) = tile {
            let (nx, ny, nw, nh) = tile_rect.as_normalized();
            let rect = Rect {
                X: nx * src_w,
                Y: ny * src_h,
                Width: (nw * src_w).max(1.0),
                Height: (nh * src_h).max(1.0),
            };
            options
                .SetSourceRect(rect)
                .map_err(|e| map_winrt_err("SetSourceRect", e))?;
            (rect.Width, rect.Height)
        } else {
            (src_w, src_h)
        };

        let dest_w = target_width.clamp(32, MAX_RENDER_DIM_PX);
        let aspect = region_h / region_w.max(1.0);
        let mut dest_h = ((dest_w as f32) * aspect).round().max(1.0) as u32;
        let final_w = if dest_h > MAX_RENDER_DIM_PX {
            let scale_down = (MAX_RENDER_DIM_PX as f32) / (dest_h as f32);
            dest_h = MAX_RENDER_DIM_PX;
            ((dest_w as f32) * scale_down).round().max(32.0) as u32
        } else {
            dest_w
        };

        options
            .SetDestinationWidth(final_w)
            .map_err(|e| map_winrt_err("SetDestinationWidth", e))?;
        options
            .SetDestinationHeight(dest_h)
            .map_err(|e| map_winrt_err("SetDestinationHeight", e))?;
        options
            .SetBackgroundColor(UiColor {
                A: background.a,
                R: background.r,
                G: background.g,
                B: background.b,
            })
            .map_err(|e| map_winrt_err("SetBackgroundColor", e))?;
        options
            .SetIsIgnoringHighContrast(true)
            .map_err(|e| map_winrt_err("SetIsIgnoringHighContrast", e))?;

        let encoder_id = match format {
            ImageFormat::Png => {
                BitmapEncoder::PngEncoderId().map_err(|e| map_winrt_err("PngEncoderId", e))?
            }
            ImageFormat::Jpeg => {
                BitmapEncoder::JpegEncoderId().map_err(|e| map_winrt_err("JpegEncoderId", e))?
            }
        };
        options
            .SetBitmapEncoderId(encoder_id)
            .map_err(|e| map_winrt_err("SetBitmapEncoderId", e))?;

        let out_stream = InMemoryRandomAccessStream::new()
            .map_err(|e| map_winrt_err("create output stream", e))?;
        page.RenderWithOptionsToStreamAsync(&out_stream, &options)
            .map_err(|e| map_winrt_err("RenderWithOptionsToStreamAsync", e))?
            .join()
            .map_err(|e| map_winrt_err("RenderWithOptionsToStreamAsync join", e))?;
        let _ = page.Close();
        drop(guard);

        let byte_len = out_stream
            .Size()
            .map_err(|e| map_winrt_err("output stream size", e))?;
        if byte_len == 0 || byte_len > 64 * 1024 * 1024 {
            return Err(PdfError::RenderFailed(format!(
                "Unexpected encoded image byte length: {byte_len}"
            )));
        }

        let input = out_stream
            .GetInputStreamAt(0)
            .map_err(|e| map_winrt_err("GetInputStreamAt(0)", e))?;
        let reader = DataReader::CreateDataReader(&input)
            .map_err(|e| map_winrt_err("CreateDataReader", e))?;
        reader
            .LoadAsync(byte_len as u32)
            .map_err(|e| map_winrt_err("DataReader::LoadAsync", e))?
            .join()
            .map_err(|e| map_winrt_err("DataReader::LoadAsync join", e))?;

        let mut bytes = vec![0u8; byte_len as usize];
        reader
            .ReadBytes(&mut bytes)
            .map_err(|e| map_winrt_err("DataReader::ReadBytes", e))?;
        Ok((bytes, final_w, dest_h))
    }
}

/// Windows Direct2D / WinRT concrete strategy implementing [`PdfRasterBackend`].
pub struct WinRtPdfBackend;

impl WinRtPdfBackend {
    pub fn new() -> Self {
        Self
    }
}

impl Default for WinRtPdfBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl PdfRasterBackend for WinRtPdfBackend {
    fn name(&self) -> &'static str {
        "winrt-direct2d"
    }

    fn is_available(&self) -> bool {
        true
    }

    fn supports_tiling(&self) -> bool {
        true
    }

    fn open_path(
        &self,
        path: &Path,
        password: Option<&str>,
    ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError> {
        let meta = fs::metadata(path).map_err(|e| PdfError::Io(e.to_string()))?;
        if !meta.is_file() {
            return Err(PdfError::InvalidDocument("Target path is not a file".into()));
        }
        if meta.len() > MAX_PDF_FILE_BYTES {
            return Err(PdfError::InvalidDocument(
                "PDF exceeds 512 MiB native stream cap".into(),
            ));
        }
        let bytes = fs::read(path).map_err(|e| PdfError::Io(e.to_string()))?;
        self.open_bytes(&bytes, password)
    }

    fn open_bytes(
        &self,
        bytes: &[u8],
        password: Option<&str>,
    ) -> Result<Arc<dyn PdfDocumentHandle>, PdfError> {
        let handle = WinRtDocumentHandle::from_bytes(bytes, password)?;
        Ok(Arc::new(handle))
    }
}
