//! OOP SQLite FTS5 Search Repository with BM25 ranking & transactional batch upserts.

use crate::model::{
    SearchDocumentInput, SearchHit, SearchIndexStats, SearchQueryRequest, SearchSourceKind,
};
use crate::tokenizer::{build_fts_match_query, extract_excerpt, tokenize_for_fts};
use rusqlite::{params, Connection};
use std::path::Path;
use std::sync::Mutex;

pub struct UnifiedSearchEngine {
    conn: Mutex<Connection>,
}

impl UnifiedSearchEngine {
    pub fn open_path(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create search DB dir: {e}"))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Failed to open unified search DB: {e}"))?;
        Self::init_connection(conn)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory search DB: {e}"))?;
        Self::init_connection(conn)
    }

    fn init_connection(conn: Connection) -> Result<Self, String> {
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS search_docs (
                doc_key TEXT PRIMARY KEY,
                source_kind TEXT NOT NULL,
                source_id TEXT NOT NULL,
                title TEXT NOT NULL,
                locator TEXT NOT NULL,
                body TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_search_docs_source
                ON search_docs(source_kind, source_id);

            CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
                doc_key UNINDEXED,
                title_tokens,
                body_tokens,
                tokenize = 'unicode61'
            );
            ",
        )
        .map_err(|e| format!("Failed to initialize FTS5 schema: {e}"))?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn upsert_batch(&self, docs: &[SearchDocumentInput]) -> Result<usize, String> {
        if docs.is_empty() {
            return Ok(0);
        }
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "Search DB lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Begin search tx failed: {e}"))?;

        {
            let mut del_fts = tx
                .prepare_cached("DELETE FROM search_fts WHERE doc_key = ?1")
                .map_err(|e| e.to_string())?;
            let mut ins_doc = tx
                .prepare_cached(
                    "INSERT INTO search_docs (doc_key, source_kind, source_id, title, locator, body, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(doc_key) DO UPDATE SET
                        source_kind = excluded.source_kind,
                        source_id = excluded.source_id,
                        title = excluded.title,
                        locator = excluded.locator,
                        body = excluded.body,
                        updated_at = excluded.updated_at",
                )
                .map_err(|e| e.to_string())?;
            let mut ins_fts = tx
                .prepare_cached(
                    "INSERT INTO search_fts (doc_key, title_tokens, body_tokens) VALUES (?1, ?2, ?3)",
                )
                .map_err(|e| e.to_string())?;

            for doc in docs {
                let title_tokens = tokenize_for_fts(&doc.title);
                let body_tokens = tokenize_for_fts(&doc.body);
                ins_doc
                    .execute(params![
                        doc.doc_key,
                        doc.source_kind.as_str(),
                        doc.source_id,
                        doc.title,
                        doc.locator,
                        doc.body,
                        doc.updated_at,
                    ])
                    .map_err(|e| e.to_string())?;
                del_fts
                    .execute(params![doc.doc_key])
                    .map_err(|e| e.to_string())?;
                ins_fts
                    .execute(params![doc.doc_key, title_tokens, body_tokens])
                    .map_err(|e| e.to_string())?;
            }
        }

        tx.commit()
            .map_err(|e| format!("Commit search batch failed: {e}"))?;
        Ok(docs.len())
    }

    pub fn remove_source(
        &self,
        source_kind: SearchSourceKind,
        source_id: &str,
    ) -> Result<usize, String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "Search DB lock poisoned".to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM search_fts WHERE doc_key IN (
                SELECT doc_key FROM search_docs WHERE source_kind = ?1 AND source_id = ?2
            )",
            params![source_kind.as_str(), source_id],
        )
        .map_err(|e| e.to_string())?;
        let removed = tx
            .execute(
                "DELETE FROM search_docs WHERE source_kind = ?1 AND source_id = ?2",
                params![source_kind.as_str(), source_id],
            )
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(removed)
    }

    pub fn query(&self, req: &SearchQueryRequest) -> Result<Vec<SearchHit>, String> {
        let Some(match_expr) = build_fts_match_query(&req.query) else {
            return Ok(Vec::new());
        };
        let limit = req.limit.clamp(1, 200) as i64;
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Search DB lock poisoned".to_string())?;

        // Fetch slightly wider set when filtering by kinds/source_id so limit is satisfied cleanly
        let sql = "
            SELECT d.doc_key, d.source_kind, d.source_id, d.title, d.locator, d.body,
                   bm25(search_fts, 0.0, 5.0, 1.0) AS rank_score
            FROM search_fts
            JOIN search_docs d ON d.doc_key = search_fts.doc_key
            WHERE search_fts MATCH ?1
            ORDER BY rank_score ASC
            LIMIT ?2
        ";
        let fetch_limit = if req.kinds.is_empty() && req.source_id.is_none() {
            limit
        } else {
            (limit * 4).min(600)
        };
        let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![match_expr, fetch_limit], |row| {
                let kind_str: String = row.get(1)?;
                let body: String = row.get(5)?;
                let rank_score: f64 = row.get(6)?;
                Ok((
                    row.get::<_, String>(0)?,
                    SearchSourceKind::from_str_loose(&kind_str),
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    body,
                    rank_score,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut hits = Vec::new();
        for row in rows {
            let (doc_key, source_kind, source_id, title, locator, body, rank_score) =
                row.map_err(|e| e.to_string())?;
            if !req.kinds.is_empty() && !req.kinds.contains(&source_kind) {
                continue;
            }
            if let Some(ref filter_src) = req.source_id {
                if &source_id != filter_src {
                    continue;
                }
            }
            hits.push(SearchHit {
                doc_key,
                source_kind,
                source_id,
                title,
                locator,
                snippet: extract_excerpt(&body, &req.query, 140),
                // Convert SQLite BM25 (lower/more-negative is better) into positive higher-is-better score
                score: -rank_score,
            });
            if hits.len() >= req.limit.clamp(1, 200) {
                break;
            }
        }
        Ok(hits)
    }

    pub fn stats(&self) -> Result<SearchIndexStats, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "Search DB lock poisoned".to_string())?;
        let mut stats = SearchIndexStats::default();
        let mut stmt = conn
            .prepare_cached("SELECT source_kind, COUNT(*) FROM search_docs GROUP BY source_kind")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (kind, count) = row.map_err(|e| e.to_string())?;
            let n = count.max(0) as usize;
            stats.total_documents += n;
            match SearchSourceKind::from_str_loose(&kind) {
                SearchSourceKind::Markdown => stats.markdown_docs += n,
                SearchSourceKind::PdfPage => stats.pdf_pages += n,
                SearchSourceKind::EpubChapter => stats.epub_chapters += n,
                SearchSourceKind::Annotation => stats.annotations += n,
                SearchSourceKind::Paper => stats.papers += n,
                SearchSourceKind::Note => {}
            }
        }
        Ok(stats)
    }
}
