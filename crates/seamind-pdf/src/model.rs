//! Core value objects, domain DTOs, and deterministic quantization utilities for `seamind-pdf`.

use serde::{Deserialize, Serialize};
use std::fmt;

/// Output raster image format emitted by a [`crate::backend::PdfRasterBackend`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    Png,
    Jpeg,
}

impl ImageFormat {
    pub fn mime_type(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
        }
    }

    pub fn parse_loose(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("jpg") | Some("jpeg") => Self::Jpeg,
            _ => Self::Png,
        }
    }
}

/// Scheduling priority tier for page rasterization & cache promotion policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RenderPriority {
    Prefetch = 0,
    Normal = 1,
    High = 2,
    Critical = 3,
}

impl RenderPriority {
    pub fn parse_loose(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("critical") => Self::Critical,
            Some("high") => Self::High,
            Some("prefetch") => Self::Prefetch,
            _ => Self::Normal,
        }
    }

    /// Critical/High viewport requests bypass probationary eviction pressure.
    pub fn should_promote_immediately(self) -> bool {
        matches!(self, Self::Critical | Self::High)
    }
}

/// RGBA8 background color value object used when rasterizing transparent PDF pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Rgba8 {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Rgba8 {
    pub const WHITE: Self = Self {
        r: 255,
        g: 255,
        b: 255,
        a: 255,
    };

    pub const WARM_PAPER: Self = Self {
        r: 252,
        g: 250,
        b: 244,
        a: 255,
    };

    pub fn parse_hex(raw: Option<&str>) -> Self {
        let Some(input) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return Self::WHITE;
        };
        let hex = input.strip_prefix('#').unwrap_or(input);
        if hex.len() == 6 {
            if let (Ok(r), Ok(g), Ok(b)) = (
                u8::from_str_radix(&hex[0..2], 16),
                u8::from_str_radix(&hex[2..4], 16),
                u8::from_str_radix(&hex[4..6], 16),
            ) {
                return Self { r, g, b, a: 255 };
            }
        } else if hex.len() == 8 {
            if let (Ok(r), Ok(g), Ok(b), Ok(a)) = (
                u8::from_str_radix(&hex[0..2], 16),
                u8::from_str_radix(&hex[2..4], 16),
                u8::from_str_radix(&hex[4..6], 16),
                u8::from_str_radix(&hex[6..8], 16),
            ) {
                return Self { r, g, b, a };
            }
        }
        Self::WHITE
    }

    pub fn to_hex(self) -> String {
        format!("{:02x}{:02x}{:02x}{:02x}", self.r, self.g, self.b, self.a)
    }
}

/// Normalized sub-page tile region in `[0.0, 1.0]` page-space coordinates.
/// Quantized to milli-units (`0..=1000`) for exact hash-table equality in caches.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TileRect {
    pub x_milli: u16,
    pub y_milli: u16,
    pub w_milli: u16,
    pub h_milli: u16,
}

impl TileRect {
    pub fn from_normalized(x: f32, y: f32, width: f32, height: f32) -> Option<Self> {
        if !(x.is_finite() && y.is_finite() && width.is_finite() && height.is_finite()) {
            return None;
        }
        let cx = x.clamp(0.0, 0.999);
        let cy = y.clamp(0.0, 0.999);
        let cw = width.clamp(0.01, 1.0 - cx);
        let ch = height.clamp(0.01, 1.0 - cy);
        if cw >= 0.999 && ch >= 0.999 && cx <= 0.001 && cy <= 0.001 {
            return None;
        }
        Some(Self {
            x_milli: (cx * 1000.0).round() as u16,
            y_milli: (cy * 1000.0).round() as u16,
            w_milli: (cw * 1000.0).round().max(10.0) as u16,
            h_milli: (ch * 1000.0).round().max(10.0) as u16,
        })
    }

    pub fn as_normalized(self) -> (f32, f32, f32, f32) {
        (
            f32::from(self.x_milli) / 1000.0,
            f32::from(self.y_milli) / 1000.0,
            f32::from(self.w_milli) / 1000.0,
            f32::from(self.h_milli) / 1000.0,
        )
    }
}

/// Physical dimensions of a single PDF page in CSS/PDF points (1/72 inch or 96-DPI normalized).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDimensions {
    pub page_number: u32,
    pub width: f32,
    pub height: f32,
    pub rotation_deg: u16,
}

/// Document-level structural metadata returned on native open.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMetadata {
    pub doc_id: String,
    pub page_count: u32,
    pub is_password_protected: bool,
    pub backend_name: String,
    pub pages: Vec<PageDimensions>,
}

/// Canonical cache key uniquely identifying a rasterized page or sub-page tile.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct RenderCacheKey {
    pub doc_fingerprint: String,
    pub page_index: u32,
    pub target_width: u32,
    pub format: ImageFormat,
    pub background: Rgba8,
    pub tile: Option<TileRect>,
}

impl RenderCacheKey {
    pub fn disk_key_string(&self) -> String {
        let tile_part = match self.tile {
            Some(t) => format!("t{}_{}_{}_{}", t.x_milli, t.y_milli, t.w_milli, t.h_milli),
            None => "full".to_string(),
        };
        format!(
            "{}_p{}_w{}_{}_{}.{}",
            self.doc_fingerprint,
            self.page_index,
            self.target_width,
            self.background.to_hex(),
            tile_part,
            self.format.extension()
        )
    }
}

/// High-level page render specification passed into [`crate::PdfEngine::render_page`].
#[derive(Debug, Clone)]
pub struct RenderRequest {
    pub page_index: u32,
    pub target_width: u32,
    pub format: ImageFormat,
    pub background: Rgba8,
    pub priority: RenderPriority,
    pub tile: Option<TileRect>,
    /// Whether this artifact is eligible for persistent disk caching (e.g. covers & thumbnails).
    pub allow_disk_cache: bool,
}

impl RenderRequest {
    pub fn normalized_width(&self) -> u32 {
        quantize_render_width(self.target_width)
    }
}

/// Rasterized binary image payload returned by the engine.
#[derive(Debug, Clone)]
pub struct RenderedImage {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub format: ImageFormat,
    pub cache_hit: CacheHitSource,
    pub render_ms: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CacheHitSource {
    Memory,
    Disk,
    Coalesced,
    Rendered,
}

impl CacheHitSource {
    pub fn as_header_value(self) -> &'static str {
        match self {
            Self::Memory => "memory",
            Self::Disk => "disk",
            Self::Coalesced => "coalesced",
            Self::Rendered => "miss",
        }
    }
}

/// Runtime telemetry snapshot exported to the desktop UI / diagnostics panel.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMetrics {
    pub backend_name: String,
    pub native_available: bool,
    pub open_documents: usize,
    pub memory_entries: usize,
    pub memory_bytes: usize,
    pub memory_budget_bytes: usize,
    pub protected_entries: usize,
    pub probationary_entries: usize,
    pub memory_hits: u64,
    pub disk_hits: u64,
    pub coalesced_hits: u64,
    pub misses: u64,
    pub evictions: u64,
    pub total_render_ms: f64,
    pub avg_render_ms: f64,
}

/// Capabilities advertised to the frontend before opening a document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineCapabilities {
    pub backend_name: String,
    pub native_available: bool,
    pub supports_tiling: bool,
    pub supports_jpeg: bool,
    pub supports_png: bool,
    pub memory_budget_bytes: usize,
}

/// Typed domain error hierarchy for PDF operations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PdfError {
    Unavailable(String),
    InvalidDocument(String),
    PageOutOfRange { page_index: u32, page_count: u32 },
    Io(String),
    RenderFailed(String),
}

impl fmt::Display for PdfError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unavailable(msg) => write!(f, "Native PDF backend unavailable: {msg}"),
            Self::InvalidDocument(msg) => write!(f, "Invalid PDF document: {msg}"),
            Self::PageOutOfRange {
                page_index,
                page_count,
            } => write!(
                f,
                "PDF page index {page_index} out of range (total pages: {page_count})"
            ),
            Self::Io(msg) => write!(f, "PDF I/O error: {msg}"),
            Self::RenderFailed(msg) => write!(f, "PDF rasterization failed: {msg}"),
        }
    }
}

impl std::error::Error for PdfError {}

/// Quantizes requested pixel widths into discrete DPI mip tiers to maximize cache reuse
/// during small window resizes while preserving crisp HiDPI typography.
pub fn quantize_render_width(requested: u32) -> u32 {
    let clamped = requested.clamp(64, 4096);
    if clamped <= 256 {
        // Thumbnails: 32px buckets (e.g. 128, 160, 192, 224, 256)
        ((clamped + 31) / 32) * 32
    } else if clamped <= 1024 {
        // Covers & narrow panes: 64px buckets
        ((clamped + 63) / 64) * 64
    } else {
        // Reading viewports & HiDPI spreads: 128px buckets
        ((clamped + 127) / 128) * 128
    }
}
