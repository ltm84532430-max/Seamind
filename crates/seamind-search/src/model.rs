//! Domain value objects for `seamind-search`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchSourceKind {
    Markdown,
    PdfPage,
    EpubChapter,
    Annotation,
    Paper,
    Note,
}

impl SearchSourceKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Markdown => "markdown",
            Self::PdfPage => "pdf_page",
            Self::EpubChapter => "epub_chapter",
            Self::Annotation => "annotation",
            Self::Paper => "paper",
            Self::Note => "note",
        }
    }

    pub fn from_str_loose(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "markdown" => Self::Markdown,
            "pdf_page" => Self::PdfPage,
            "epub_chapter" => Self::EpubChapter,
            "annotation" => Self::Annotation,
            "paper" => Self::Paper,
            _ => Self::Note,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDocumentInput {
    pub doc_key: String,
    pub source_kind: SearchSourceKind,
    pub source_id: String,
    pub title: String,
    pub locator: String,
    pub body: String,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQueryRequest {
    pub query: String,
    #[serde(default)]
    pub kinds: Vec<SearchSourceKind>,
    pub source_id: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    40
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub doc_key: String,
    pub source_kind: SearchSourceKind,
    pub source_id: String,
    pub title: String,
    pub locator: String,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchIndexStats {
    pub total_documents: usize,
    pub markdown_docs: usize,
    pub pdf_pages: usize,
    pub epub_chapters: usize,
    pub annotations: usize,
    pub papers: usize,
}
