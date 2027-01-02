//! Tauri Desktop Bridge for `seamind-search` (Unified SQLite FTS5 Search Engine).

use seamind_search::{
    SearchDocumentInput, SearchHit, SearchIndexStats, SearchQueryRequest, SearchSourceKind,
    UnifiedSearchEngine,
};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use tauri::State;

pub struct UnifiedSearchState {
    engine: OnceLock<Arc<UnifiedSearchEngine>>,
}

impl Default for UnifiedSearchState {
    fn default() -> Self {
        Self {
            engine: OnceLock::new(),
        }
    }
}

impl UnifiedSearchState {
    pub fn init_with_db_path(&self, db_path: PathBuf) {
        let _ = self.engine.get_or_init(|| {
            Arc::new(
                UnifiedSearchEngine::open_path(&db_path)
                    .or_else(|_| UnifiedSearchEngine::open_in_memory())
                    .expect("SQLite FTS5 engine initialization"),
            )
        });
    }

    fn engine(&self) -> Arc<UnifiedSearchEngine> {
        Arc::clone(self.engine.get_or_init(|| {
            Arc::new(
                UnifiedSearchEngine::open_in_memory()
                    .expect("SQLite FTS5 fallback initialization"),
            )
        }))
    }
}

#[tauri::command]
pub async fn search_engine_upsert_batch(
    state: State<'_, UnifiedSearchState>,
    docs: Vec<SearchDocumentInput>,
) -> Result<usize, String> {
    let engine = state.engine();
    tauri::async_runtime::spawn_blocking(move || engine.upsert_batch(&docs))
        .await
        .map_err(|e| format!("Search upsert task error: {e}"))?
}

#[tauri::command]
pub async fn search_engine_remove_source(
    state: State<'_, UnifiedSearchState>,
    source_kind: SearchSourceKind,
    source_id: String,
) -> Result<usize, String> {
    let engine = state.engine();
    tauri::async_runtime::spawn_blocking(move || engine.remove_source(source_kind, &source_id))
        .await
        .map_err(|e| format!("Search remove task error: {e}"))?
}

#[tauri::command]
pub async fn search_engine_query(
    state: State<'_, UnifiedSearchState>,
    request: SearchQueryRequest,
) -> Result<Vec<SearchHit>, String> {
    let engine = state.engine();
    tauri::async_runtime::spawn_blocking(move || engine.query(&request))
        .await
        .map_err(|e| format!("Search query task error: {e}"))?
}

#[tauri::command]
pub fn search_engine_stats(
    state: State<'_, UnifiedSearchState>,
) -> Result<SearchIndexStats, String> {
    state.engine().stats()
}
