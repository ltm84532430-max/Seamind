//! Zero-copy binary wire codecs for streaming TypedArrays directly over `tauri::ipc::Response`.

use crate::surface::GeneratedSurfaceMesh;

/// Packs a [`GeneratedSurfaceMesh`] into a compact little-endian binary payload:
/// - `[0..4]`   `u32`: vertex float count (`positions.len()`)
/// - `[4..8]`   `u32`: index count (`indices.len()`)
/// - `[8..12]`  `u32`: uv float count (`uv.len()`)
/// - `[12..16]` `u32`: skipped triangle index count (`skipped`)
/// - followed by raw `f32` positions, `u32` indices, and `f32` uv bytes.
pub fn encode_surface_mesh_binary(mesh: &GeneratedSurfaceMesh) -> Vec<u8> {
    let total_bytes =
        16 + mesh.positions.len() * 4 + mesh.indices.len() * 4 + mesh.uv.len() * 4;
    let mut buf = Vec::with_capacity(total_bytes);
    buf.extend_from_slice(&(mesh.positions.len() as u32).to_le_bytes());
    buf.extend_from_slice(&(mesh.indices.len() as u32).to_le_bytes());
    buf.extend_from_slice(&(mesh.uv.len() as u32).to_le_bytes());
    buf.extend_from_slice(&mesh.skipped.to_le_bytes());
    for &v in &mesh.positions {
        buf.extend_from_slice(&v.to_le_bytes());
    }
    for &idx in &mesh.indices {
        buf.extend_from_slice(&idx.to_le_bytes());
    }
    for &u in &mesh.uv {
        buf.extend_from_slice(&u.to_le_bytes());
    }
    buf
}

/// Encodes a slice of `f64` values as raw little-endian bytes for direct `new Float64Array(buf)`.
pub fn encode_f64_slice_binary(values: &[f64]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(values.len() * 8);
    for &v in values {
        buf.extend_from_slice(&v.to_le_bytes());
    }
    buf
}
