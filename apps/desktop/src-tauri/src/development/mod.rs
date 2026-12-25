mod architecture;
mod files;
mod git_history;
pub mod nettrace;
pub mod process_swarm;
mod trace;

pub use architecture::*;
pub use files::*;
pub use git_history::*;
pub use nettrace::*;
pub use process_swarm::*;
pub use trace::*;

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|err| err.to_string())?
        .join("development");
    std::fs::create_dir_all(&path).map_err(|err| err.to_string())?;
    Ok(path)
}

fn checkout() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(3)?;
    root.join(".git").exists().then(|| root.to_owned())
}

fn path_text(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
}
