//! Persistent atomic disk cache for low-churn PDF artifacts (book covers & thumbnails).

use crate::model::{ImageFormat, RenderCacheKey};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

/// Thread-safe persistent disk cache with atomic temp-file writes and byte-quota eviction.
pub struct DiskRenderCache {
    root: PathBuf,
    quota_bytes: u64,
    write_lock: Mutex<()>,
}

impl DiskRenderCache {
    pub fn new(root: PathBuf, quota_bytes: u64) -> Result<Self, String> {
        fs::create_dir_all(&root)
            .map_err(|e| format!("Failed to initialize PDF disk cache dir: {e}"))?;
        Ok(Self {
            root,
            quota_bytes: quota_bytes.max(4 * 1024 * 1024),
            write_lock: Mutex::new(()),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn entry_path(&self, key: &RenderCacheKey) -> PathBuf {
        let mut hasher = Sha256::new();
        hasher.update(key.disk_key_string().as_bytes());
        let hex = format!("{:x}", hasher.finalize());
        // Two-character shard directory prevents flat-directory slowdown on Windows NTFS
        let shard = &hex[0..2];
        self.root
            .join(shard)
            .join(format!("{}.{}", &hex[2..34], key.format.extension()))
    }

    pub fn get(&self, key: &RenderCacheKey) -> Option<Vec<u8>> {
        let path = self.entry_path(key);
        let bytes = fs::read(&path).ok()?;
        if !validate_image_magic(&bytes, key.format) {
            let _ = fs::remove_file(&path);
            return None;
        }
        Some(bytes)
    }

    pub fn put(&self, key: &RenderCacheKey, bytes: &[u8]) {
        if bytes.is_empty() || bytes.len() as u64 > self.quota_bytes / 4 {
            return;
        }
        let path = self.entry_path(key);
        if let Some(parent) = path.parent() {
            if fs::create_dir_all(parent).is_err() {
                return;
            }
        }
        let _guard = match self.write_lock.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let tmp = path.with_extension("tmp");
        if fs::write(&tmp, bytes).is_ok() {
            let _ = fs::rename(&tmp, &path);
        } else {
            let _ = fs::remove_file(&tmp);
        }
    }

    /// Reclaims oldest disk entries when cache directory exceeds `quota_bytes`.
    pub fn prune_if_over_quota(&self) -> usize {
        let _guard = match self.write_lock.lock() {
            Ok(g) => g,
            Err(_) => return 0,
        };
        let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
        let mut total_bytes: u64 = 0;

        let Ok(shards) = fs::read_dir(&self.root) else {
            return 0;
        };
        for shard in shards.flatten() {
            let shard_path = shard.path();
            if !shard_path.is_dir() {
                continue;
            }
            let Ok(files) = fs::read_dir(&shard_path) else {
                continue;
            };
            for file in files.flatten() {
                let path = file.path();
                if let Ok(meta) = file.metadata() {
                    if meta.is_file() {
                        let len = meta.len();
                        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                        total_bytes = total_bytes.saturating_add(len);
                        entries.push((path, len, modified));
                    }
                }
            }
        }

        if total_bytes <= self.quota_bytes {
            return 0;
        }

        entries.sort_by_key(|(_, _, mtime)| *mtime);
        let target_bytes = (self.quota_bytes * 4) / 5;
        let mut removed = 0usize;
        for (path, len, _) in entries {
            if total_bytes <= target_bytes {
                break;
            }
            if fs::remove_file(&path).is_ok() {
                total_bytes = total_bytes.saturating_sub(len);
                removed += 1;
            }
        }
        removed
    }
}

pub fn validate_image_magic(bytes: &[u8], format: ImageFormat) -> bool {
    match format {
        ImageFormat::Png => bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n",
        ImageFormat::Jpeg => bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF,
    }
}
