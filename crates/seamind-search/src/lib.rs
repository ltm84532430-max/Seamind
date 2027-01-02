//! `seamind-search`: Unified SQLite FTS5 multi-modal inverted search engine.

pub mod model;
pub mod repository;
pub mod tokenizer;

pub use model::{
    SearchDocumentInput, SearchHit, SearchIndexStats, SearchQueryRequest, SearchSourceKind,
};
pub use repository::UnifiedSearchEngine;
pub use tokenizer::{build_fts_match_query, extract_excerpt, tokenize_for_fts};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unified_fts5_searches_mixed_chinese_and_english_across_sources() {
        let engine = UnifiedSearchEngine::open_in_memory().unwrap();
        engine
            .upsert_batch(&[
                SearchDocumentInput {
                    doc_key: "pdf:book1:p12".into(),
                    source_kind: SearchSourceKind::PdfPage,
                    source_id: "book1".into(),
                    title: "Rust 编程之道".into(),
                    locator: "第 12 页".into(),
                    body: "Rust 所有权系统与零拷贝内存管理让桌面渲染引擎极速运行。".into(),
                    updated_at: 100,
                },
                SearchDocumentInput {
                    doc_key: "md:notes/gpu.md".into(),
                    source_kind: SearchSourceKind::Markdown,
                    source_id: "notes/gpu.md".into(),
                    title: "WebGL2 实例化渲染笔记".into(),
                    locator: "notes/gpu.md".into(),
                    body: "Instanced draw calls render 10000 nodes smoothly with SDF shaders.".into(),
                    updated_at: 101,
                },
            ])
            .unwrap();

        let zh_hits = engine
            .query(&SearchQueryRequest {
                query: "零拷贝内存".into(),
                kinds: vec![],
                source_id: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(zh_hits.len(), 1);
        assert_eq!(zh_hits[0].source_kind, SearchSourceKind::PdfPage);
        assert!(zh_hits[0].snippet.contains("零拷贝"));

        let en_hits = engine
            .query(&SearchQueryRequest {
                query: "instanced sdf".into(),
                kinds: vec![SearchSourceKind::Markdown],
                source_id: None,
                limit: 10,
            })
            .unwrap();
        assert_eq!(en_hits.len(), 1);
        assert_eq!(en_hits[0].doc_key, "md:notes/gpu.md");

        let stats = engine.stats().unwrap();
        assert_eq!(stats.total_documents, 2);
        assert_eq!(stats.pdf_pages, 1);
        assert_eq!(stats.markdown_docs, 1);

        assert_eq!(engine.remove_source(SearchSourceKind::PdfPage, "book1").unwrap(), 1);
        assert_eq!(engine.stats().unwrap().total_documents, 1);
    }
}
