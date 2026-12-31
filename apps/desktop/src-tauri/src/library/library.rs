use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::{Local, NaiveDate, TimeZone};
use notify::Watcher;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    fs,
    io::{Read, Seek, SeekFrom, Write},
    net::IpAddr,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

const SETTINGS_FILE: &str = "library.json";
const CATEGORY_SCOPES_FILE: &str = ".seamind-category-scopes.json";
const DATABASE_FILE: &str = "library-index.sqlite3";
const HISTORY_DATABASE_FILE: &str = "document-history.sqlite3";
const META_PREFIX: &str = "<!-- markmap-desktop: ";
/// First line of a Mermaid/Pele diagram file. It is a Mermaid comment, so the file stays valid
/// Mermaid in any other tool.
const TEXT_META_PREFIX: &str = "%% seamind: ";
const KIND_MINDMAP: &str = "mindmap";
const KIND_DOC: &str = "doc";
const ORIGIN_UNKNOWN: &str = "unknown";
const ORIGIN_MANUAL: &str = "manual";
const TEXT_KIND_MERMAID: &str = "mermaid";
const MAX_DOCUMENT_BYTES: usize = 5 * 1024 * 1024;
const MAX_DOCUMENT_MEDIA_BYTES: usize = 10 * 1024 * 1024;
const MAX_HTML_ASSET_FILE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_HTML_ASSET_BUNDLE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_HTML_ASSET_FILES: usize = 2_000;
const MAX_GENERATED_HTML_ASSET_BYTES: usize = 256 * 1024;
const MAX_GENERATED_HTML_ASSETS: usize = 8;
const MAX_DOCUMENTS: usize = 50_000;
const MAX_EPUB_BOOKS: usize = 10_000;
const MAX_PDF_BOOKS: usize = 10_000;
const MAX_PLANTUML_FILES: usize = 10_000;
const MAX_PLANTUML_BYTES: u64 = 50_000;
const MAX_TEXT_DOCUMENTS: usize = 10_000;
/// Same cap as a Pele fence inside Markdown, so a diagram file renders wherever a fence would.
const MAX_DIAGRAM_SOURCE_BYTES: u64 = 50_000;
const MAX_SEARCH_RESULTS: usize = 10_000;

struct CachedLibrarySnapshot {
    root: PathBuf,
    generation: u64,
    snapshot: LibrarySnapshot,
}

#[derive(Default)]
pub struct WatcherState {
    watcher: Mutex<Option<notify::RecommendedWatcher>>,
    watched_root: Mutex<Option<PathBuf>>,
    generation: Arc<AtomicU64>,
    cached_snapshot: Mutex<Option<CachedLibrarySnapshot>>,
}

impl WatcherState {
    fn invalidate(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = self.cached_snapshot.lock() {
            *guard = None;
        }
    }

    fn current_generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    fn get_cached(&self, root: &Path) -> Option<LibrarySnapshot> {
        let watched = self.watched_root.lock().ok()?;
        if watched.as_deref() != Some(root) {
            return None;
        }
        drop(watched);
        let gen = self.current_generation();
        let guard = self.cached_snapshot.lock().ok()?;
        let cached = guard.as_ref()?;
        if cached.root == root && cached.generation == gen {
            Some(cached.snapshot.clone())
        } else {
            None
        }
    }

    fn put_cached(&self, root: PathBuf, generation: u64, snapshot: LibrarySnapshot) {
        if self.current_generation() != generation {
            return;
        }
        if let Ok(mut guard) = self.cached_snapshot.lock() {
            *guard = Some(CachedLibrarySnapshot {
                root,
                generation,
                snapshot,
            });
        }
    }
}

fn invalidate_library_snapshot_cache(app: &AppHandle) {
    if let Some(state) = app.try_state::<WatcherState>() {
        state.invalidate();
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibrarySettings {
    root_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapDocument {
    pub id: String,
    pub relative_path: String,
    pub title: String,
    pub category: String,
    pub map_type: String,
    pub tags: Vec<String>,
    pub created_at: u64,
    pub updated_at: u64,
    /// "mindmap" for a mind map, "doc" for a plain Markdown document.
    #[serde(default = "default_document_kind")]
    pub kind: String,
    pub origin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<serde_json::Value>,
}

fn default_document_kind() -> String {
    KIND_MINDMAP.to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubBookDocument {
    pub relative_path: String,
    pub title: String,
    pub category: String,
    pub file_size: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfBookDocument {
    pub relative_path: String,
    pub title: String,
    pub category: String,
    pub file_size: u64,
    pub updated_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedPdfBook {
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlantUmlDocument {
    pub relative_path: String,
    pub title: String,
    pub category: String,
    pub file_size: u64,
    pub updated_at: u64,
}

/// A plain-text document that is not Markdown (today: Mermaid/Pele diagrams, `.mmd`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDocument {
    pub id: String,
    pub relative_path: String,
    pub title: String,
    pub category: String,
    pub kind: String,
    pub file_size: u64,
    pub updated_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedTextDocument {
    pub document: TextDocument,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub root_path: Option<String>,
    pub documents: Vec<MapDocument>,
    pub books: Vec<EpubBookDocument>,
    pub pdf_books: Vec<PdfBookDocument>,
    pub plantuml_files: Vec<PlantUmlDocument>,
    pub text_documents: Vec<TextDocument>,
    pub categories: Vec<String>,
    pub document_categories: Vec<String>,
    pub mindmap_categories: Vec<String>,
    pub graph_files: BTreeMap<String, GraphLibraryFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphLibraryFile {
    modified_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_revision: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CategoryScopes {
    #[serde(default)]
    document_categories: Vec<String>,
    #[serde(default)]
    mindmap_categories: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDocument {
    pub document: MapDocument,
    pub markdown: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedHtmlAsset {
    pub asset_id: String,
    pub entry_path: String,
    pub title: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMediaInput {
    pub bytes_base64: Option<String>,
    pub remote_url: Option<String>,
    pub local_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMediaAsset {
    pub media_id: String,
    pub mime_type: String,
    pub byte_length: usize,
    pub reused: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DocumentMediaProvenance<'a> {
    source_url: Option<&'a str>,
    mime_type: &'a str,
    byte_length: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedHtmlAssetInput {
    pub asset_id: String,
    pub entry_path: String,
    pub title: String,
    pub html: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentInput {
    pub id: Option<String>,
    pub relative_path: Option<String>,
    pub title: String,
    pub category: String,
    pub map_type: String,
    pub tags: Vec<String>,
    pub markdown: String,
    pub history_source: Option<String>,
    /// "mindmap" or "doc". Left out, an existing file keeps its kind and a new one is a mind map.
    #[serde(default)]
    pub kind: Option<String>,
    pub origin: Option<String>,
    pub source_ref: Option<serde_json::Value>,
    pub media_copy: Option<DocumentMediaCopy>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMediaCopy {
    source_relative_path: String,
    references: Vec<DocumentMediaReference>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocumentMediaReference {
    media_id: String,
    location: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersion {
    pub version_id: String,
    pub document_id: String,
    pub relative_path: String,
    pub title: String,
    pub category: String,
    pub map_type: String,
    pub tags: Vec<String>,
    pub source: String,
    pub created_at: u64,
    pub markdown_bytes: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersionSnapshot {
    #[serde(flatten)]
    pub version: DocumentVersion,
    pub markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeHeatmapDay {
    pub date: String,
    pub total_count: i64,
    pub created_count: i64,
    pub updated_count: i64,
    pub doc_count: i64,
    pub mindmap_count: i64,
    pub char_delta: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeHeatmapSummary {
    pub from_date: String,
    pub to_date: String,
    pub days: Vec<KnowledgeHeatmapDay>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeHeatmapDayEntry {
    pub date: String,
    pub document_id: String,
    pub title: String,
    pub relative_path: String,
    pub action: String,
    pub kind: String,
    pub origin: String,
    pub char_delta: i64,
    pub last_write_at: u64,
    pub exists_in_library: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocumentMetadata {
    id: String,
    title: String,
    map_type: String,
    tags: Vec<String>,
    created_at: u64,
    updated_at: u64,
    /// Written only for documents ("doc"), so existing mind map files keep their exact header.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source_ref: Option<serde_json::Value>,
}

fn document_origin(metadata: Option<&DocumentMetadata>) -> String {
    metadata
        .and_then(|meta| meta.origin.as_deref())
        .unwrap_or(ORIGIN_UNKNOWN)
        .to_string()
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TextMetadata {
    id: String,
    title: String,
    #[serde(default)]
    tags: Vec<String>,
    created_at: u64,
    updated_at: u64,
}

/// A Markdown file without the app's header was never saved as a mind map, so it is a document.
fn document_kind(metadata: Option<&DocumentMetadata>) -> String {
    match metadata {
        None => KIND_DOC,
        Some(meta) if meta.kind.as_deref() == Some(KIND_DOC) => KIND_DOC,
        Some(_) => KIND_MINDMAP,
    }
    .to_string()
}

#[tauri::command(async)]
pub fn library_status(app: AppHandle) -> Result<LibrarySnapshot, String> {
    let root = configured_root(&app)?;
    if let Some(ref root_path) = root {
        if let Some(state) = app.try_state::<WatcherState>() {
            if let Some(cached) = state.get_cached(root_path) {
                return Ok(cached);
            }
        }
    }
    let generation = app
        .try_state::<WatcherState>()
        .map(|s| s.current_generation())
        .unwrap_or(0);
    let snapshot = snapshot_for(&app, root.clone())?;
    if let Some(root_path) = root {
        let _ = start_library_watcher(&app, &root_path);
        if let Some(state) = app.try_state::<WatcherState>() {
            state.put_cached(root_path, generation, snapshot.clone());
        }
    }
    Ok(snapshot)
}

#[tauri::command(async)]
pub fn set_library_root(app: AppHandle, path: String) -> Result<LibrarySnapshot, String> {
    let selected = PathBuf::from(path.trim());
    if selected.as_os_str().is_empty() {
        return Err("请选择有效的文件库目录。".to_string());
    }
    fs::create_dir_all(&selected).map_err(|error| format!("无法创建文件库目录：{error}"))?;
    let root = selected
        .canonicalize()
        .map_err(|error| format!("无法读取文件库目录：{error}"))?;
    if !root.is_dir() {
        return Err("所选路径不是文件夹。".to_string());
    }
    write_settings(
        &app,
        &LibrarySettings {
            root_path: Some(root.to_string_lossy().into_owned()),
        },
    )?;
    invalidate_library_snapshot_cache(&app);
    let generation = app
        .try_state::<WatcherState>()
        .map(|s| s.current_generation())
        .unwrap_or(0);
    let snapshot = snapshot_for(&app, Some(root.clone()))?;
    let _ = start_library_watcher(&app, &root);
    if let Some(state) = app.try_state::<WatcherState>() {
        state.put_cached(root, generation, snapshot.clone());
    }
    Ok(snapshot)
}

#[tauri::command(async)]
pub fn search_library(
    app: AppHandle,
    query: String,
    category: Option<String>,
    kind: Option<String>,
) -> Result<Vec<MapDocument>, String> {
    let root = configured_root(&app)?;
    let Some(_root) = root else {
        return Ok(Vec::new());
    };
    let query = query.trim().to_lowercase();
    let category = category.unwrap_or_default();
    let kind = match kind.as_deref() {
        None => None,
        Some(KIND_DOC) => Some(KIND_DOC),
        Some(KIND_MINDMAP) => Some(KIND_MINDMAP),
        Some(_) => return Err("未知的文档类型。".to_string()),
    };
    with_database(&app, |connection| {
        let mut statement = connection
            .prepare(
                "SELECT id, relative_path, title, category, map_type, tags, created_at, updated_at, kind, origin, source_ref
                 FROM maps
                 WHERE (?1 = '' OR instr(lower(title), ?1) > 0 OR instr(lower(category), ?1) > 0
                        OR instr(lower(map_type), ?1) > 0 OR instr(lower(tags), ?1) > 0
                        OR instr(lower(content), ?1) > 0)
                   AND (?2 = '' OR category = ?2 OR substr(category, 1, length(?2) + 1) = ?2 || '/')
                   AND (?3 IS NULL OR kind = ?3)
                 ORDER BY updated_at DESC, title COLLATE NOCASE
                 LIMIT ?4",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map(
                params![query, category, kind, MAX_SEARCH_RESULTS as i64],
                |row| {
                    let tags_json: String = row.get(5)?;
                    let tags = serde_json::from_str(&tags_json).unwrap_or_default();
                    Ok(MapDocument {
                        id: row.get(0)?,
                        relative_path: row.get(1)?,
                        title: row.get(2)?,
                        category: row.get(3)?,
                        map_type: row.get(4)?,
                        tags,
                        created_at: row.get(6)?,
                        updated_at: row.get(7)?,
                        kind: row.get(8)?,
                        origin: row.get(9)?,
                        source_ref: row
                            .get::<_, Option<String>>(10)?
                            .and_then(|raw| serde_json::from_str(&raw).ok()),
                    })
                },
            )
            .map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    })
}

#[tauri::command]
pub async fn read_graph_markdown(
    app: AppHandle,
    root_path: String,
    relative_paths: Vec<String>,
) -> Result<BTreeMap<String, String>, String> {
    if relative_paths.len() > 12 {
        return Err("单次最多读取 12 个图谱文件。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if require_root(&app)? != Path::new(&root_path) {
            return Err("知识库位置已变更。".into());
        }
        let contents =
            with_database(&app, |conn| read_graph_sources(conn, relative_paths))?;
        if require_root(&app)? != Path::new(&root_path) {
            return Err("知识库位置已变更。".into());
        }
        Ok(contents)
    })
    .await
    .map_err(|error| format!("无法读取图谱文件：{error}"))?
}

fn read_graph_sources(
    connection: &Connection,
    relative_paths: Vec<String>,
) -> Result<BTreeMap<String, String>, String> {
    let mut statement = connection
        .prepare("SELECT content FROM maps WHERE relative_path = ?1")
        .map_err(db_error)?;
    let mut contents = BTreeMap::new();
    for relative_path in relative_paths {
        let path = path_to_relative_string(&validate_markdown_path(&relative_path)?);
        let source = statement
            .query_row([path], |row| row.get::<_, String>(0))
            .optional()
            .map_err(db_error)?;
        if let Some(source) = source {
            contents.insert(relative_path, source);
        }
    }
    Ok(contents)
}

#[tauri::command(async)]
pub fn open_graph_file(app: AppHandle, relative_path: String, reveal: bool) -> Result<(), String> {
    let root = require_root(&app)?;
    let relative = Path::new(&relative_path);
    if relative.as_os_str().is_empty() || !relative.components().all(|part| matches!(part, Component::Normal(_))) {
        return Err("图谱文件路径无效。".into());
    }
    let path = ensure_existing_inside_root(&root, &root.join(relative))?;
    if !path.is_file() {
        return Err("图谱文件不存在。".into());
    }
    let safe_media = path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| {
        matches!(ext.to_ascii_lowercase().as_str(), "pdf" | "epub" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "mp4" | "mp3" | "wav" | "txt")
    });
    let reveal = reveal || !safe_media;

    #[cfg(target_os = "windows")]
    let mut command = {
        let target = path.to_string_lossy();
        let target = target.strip_prefix(r"\\?\").unwrap_or(&target);
        if reveal {
            let mut command = std::process::Command::new("explorer");
            command.arg(format!("/select,{target}"));
            command
        } else {
            let mut command = std::process::Command::new("rundll32");
            command.args(["url.dll,FileProtocolHandler", target]);
            command
        }
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        if reveal { command.arg("-R"); }
        command.arg(&path);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(if reveal { path.parent().unwrap_or(&path) } else { &path });
        command
    };
    command.spawn().map(|_| ()).map_err(|error| format!("无法打开图谱文件：{error}"))
}

#[tauri::command(async)]
pub fn open_document(app: AppHandle, relative_path: String) -> Result<OpenedDocument, String> {
    let root = require_root(&app)?;
    let relative = validate_markdown_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    let content =
        fs::read_to_string(&path).map_err(|error| format!("无法打开思维导图：{error}"))?;
    if content.len() > MAX_DOCUMENT_BYTES {
        return Err("文件超过 5 MB，暂时无法在编辑器中打开。".to_string());
    }
    let relative_string = path_to_relative_string(&relative);
    let category = category_from_relative(&relative);
    let metadata = metadata_from_markdown(&content);
    let file_title = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名思维导图");
    let modified = modified_timestamp(&path);
    let fallback_map_type = default_map_type(&category);
    let tags = metadata
        .as_ref()
        .map(|meta| meta.tags.clone())
        .unwrap_or_default();
    let created_at = metadata
        .as_ref()
        .map(|meta| meta.created_at)
        .unwrap_or(modified);
    let updated_at = modified.max(metadata.as_ref().map(|meta| meta.updated_at).unwrap_or(0));
    let indexed_id = with_database(&app, |conn| {
        conn.query_row(
            "SELECT id FROM maps WHERE relative_path = ?1",
            params![relative_string],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(db_error)
    })?;
    let document = MapDocument {
        id: indexed_id.unwrap_or_else(|| {
            metadata
                .as_ref()
                .map(|meta| meta.id.clone())
                .filter(|id| !id.is_empty())
                .unwrap_or_else(|| legacy_id(&relative_string))
        }),
        relative_path: relative_string,
        title: metadata
            .as_ref()
            .map(|meta| meta.title.clone())
            .filter(|title| !title.is_empty())
            .unwrap_or_else(|| first_heading(&content).unwrap_or_else(|| file_title.to_string())),
        category: category.clone(),
        map_type: metadata
            .as_ref()
            .map(|meta| meta.map_type.clone())
            .filter(|value| !value.is_empty())
            .unwrap_or(fallback_map_type),
        tags,
        created_at,
        updated_at,
        kind: document_kind(metadata.as_ref()),
        origin: document_origin(metadata.as_ref()),
        source_ref: metadata.as_ref().and_then(|meta| meta.source_ref.clone()),
    };
    let markdown = strip_metadata(&content).to_string();
    let _ = record_document_version(&app, &document, &markdown, "baseline");
    Ok(OpenedDocument { document, markdown })
}

#[tauri::command(async)]
pub fn open_epub_book(app: AppHandle, relative_path: String) -> Result<String, String> {
    let root = require_root(&app)?;
    let relative = validate_epub_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到 EPUB 电子书文件。".to_string());
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|error| format!("无法授权读取 EPUB 文件：{error}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn open_pdf_book(app: AppHandle, relative_path: String) -> Result<OpenedPdfBook, String> {
    let root = require_root(&app)?;
    let relative = validate_pdf_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到 PDF 电子书文件。".to_string());
    }
    let mut file = fs::File::open(&path).map_err(|error| format!("无法打开 PDF 文件：{error}"))?;
    if !pdf_header_is_present(&mut file)? {
        return Err("文件不是有效的 PDF。".to_string());
    }
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher)
        .map_err(|error| format!("无法校验 PDF 文件：{error}"))?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|error| format!("无法授权读取 PDF 文件：{error}"))?;
    Ok(OpenedPdfBook {
        path: path.to_string_lossy().into_owned(),
        sha256: format!("{:x}", hasher.finalize()),
    })
}

#[tauri::command(async)]
pub fn delete_epub_book(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = require_root(&app)?;
    let relative = validate_epub_path(&relative_path)?;
    if !relative.starts_with("books") {
        return Err("只能删除书架中的 EPUB 文件。".to_string());
    }
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到要删除的 EPUB 文件。".to_string());
    }
    fs::remove_file(&path).map_err(|error| format!("无法删除 EPUB 文件：{error}"))?;
    Ok(())
}

#[tauri::command(async)]
pub fn delete_pdf_book(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = require_root(&app)?;
    let relative = validate_pdf_path(&relative_path)?;
    if !relative.starts_with("books") {
        return Err("只能删除书架中的 PDF 文件。".to_string());
    }
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到要删除的 PDF 文件。".to_string());
    }
    fs::remove_file(&path).map_err(|error| format!("无法删除 PDF 文件：{error}"))
}

#[tauri::command(async)]
pub fn open_plantuml_document(app: AppHandle, relative_path: String) -> Result<String, String> {
    let root = require_root(&app)?;
    let relative = validate_plantuml_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到 PUML 文件。".to_string());
    }
    let metadata =
        fs::metadata(&path).map_err(|error| format!("无法读取 PUML 文件属性：{error}"))?;
    if metadata.len() > MAX_PLANTUML_BYTES {
        return Err("PUML 源码超过 50 KB 上限，暂不能在工作区编辑。".to_string());
    }
    fs::read_to_string(&path).map_err(|error| format!("无法读取 PUML 文件：{error}"))
}

#[tauri::command(async)]
pub fn save_plantuml_document(
    app: AppHandle,
    relative_path: String,
    source: String,
) -> Result<PlantUmlDocument, String> {
    if source.len() as u64 > MAX_PLANTUML_BYTES {
        return Err("PUML 源码超过 50 KB 上限，无法保存。".to_string());
    }
    let root = require_root(&app)?;
    let relative = validate_plantuml_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到要保存的 PUML 文件。".to_string());
    }
    fs::write(&path, &source).map_err(|error| format!("无法保存 PUML 文件：{error}"))?;
    let metadata =
        fs::metadata(&path).map_err(|error| format!("无法读取 PUML 文件属性：{error}"))?;
    let relative = path
        .strip_prefix(&root)
        .map_err(|_| "PUML 文件超出了文件库位置。".to_string())?;
    let relative_path = path_to_relative_string(relative);
    crate::plantuml::retain_plantuml_snapshot_for_source(
        &app,
        &format!("file:{relative_path}"),
        &source,
    );
    Ok(PlantUmlDocument {
        relative_path,
        title: path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("未命名 PUML 图表")
            .to_string(),
        category: category_from_relative(relative),
        file_size: metadata.len(),
        updated_at: modified_timestamp(&path),
    })
}

#[tauri::command(async)]
pub fn delete_plantuml_document(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = require_root(&app)?;
    let relative = validate_plantuml_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到要删除的 PUML 文件。".to_string());
    }
    fs::remove_file(&path).map_err(|error| format!("无法删除 PUML 文件：{error}"))?;
    crate::plantuml::delete_plantuml_snapshot_cache(&app, &format!("file:{relative_path}"));
    Ok(())
}

#[tauri::command(async)]
pub fn create_plantuml_document(
    app: AppHandle,
    category: String,
    title: String,
    source: String,
) -> Result<PlantUmlDocument, String> {
    create_plantuml_document_in(&require_root(&app)?, &category, &title, &source)
}

#[tauri::command(async)]
pub fn create_text_document(
    app: AppHandle,
    kind: String,
    category: String,
    title: String,
    source: String,
) -> Result<OpenedTextDocument, String> {
    create_text_document_in(&require_root(&app)?, &kind, &category, &title, &source)
}

#[tauri::command(async)]
pub fn open_text_document(
    app: AppHandle,
    relative_path: String,
) -> Result<OpenedTextDocument, String> {
    open_text_document_in(&require_root(&app)?, &relative_path)
}

/// Saves the source of a diagram file. A `title` that differs from the stored one also renames the
/// file, so the result may live at a new relative path.
#[tauri::command(async)]
pub fn save_text_document(
    app: AppHandle,
    relative_path: String,
    source: String,
    title: Option<String>,
) -> Result<TextDocument, String> {
    save_text_document_in(
        &require_root(&app)?,
        &relative_path,
        &source,
        title.as_deref(),
    )
}

#[tauri::command(async)]
pub fn delete_text_document(app: AppHandle, relative_path: String) -> Result<(), String> {
    delete_text_document_in(&require_root(&app)?, &relative_path)
}

fn is_mermaid_extension(extension: &str) -> bool {
    extension.eq_ignore_ascii_case("mmd") || extension.eq_ignore_ascii_case("mermaid")
}

/// Splits a diagram file into its metadata line and the Mermaid source that follows it. A first
/// line that is not valid metadata stays part of the source.
fn split_text_metadata(content: &str) -> (Option<TextMetadata>, &str) {
    let normalized = content.trim_start_matches('\u{feff}');
    let (first_line, rest) = normalized.split_once('\n').unwrap_or((normalized, ""));
    let metadata = first_line
        .trim()
        .strip_prefix(TEXT_META_PREFIX)
        .and_then(|json| serde_json::from_str::<TextMetadata>(json).ok());
    match metadata {
        Some(metadata) => (Some(metadata), rest.trim_start_matches(['\r', '\n'])),
        None => (None, normalized),
    }
}

fn compose_text_document(metadata: &TextMetadata, source: &str) -> Result<String, String> {
    let json = serde_json::to_string(metadata).map_err(|error| error.to_string())?;
    let body = source.replace("\r\n", "\n");
    Ok(format!(
        "{TEXT_META_PREFIX}{json}\n{}\n",
        body.trim_end_matches('\n')
    ))
}

fn text_document_from_file(path: &Path, relative: &Path, file_size: u64) -> TextDocument {
    let relative_path = path_to_relative_string(relative);
    // Only the first line matters, so a large file is not read in full for the listing.
    let head = fs::File::open(path)
        .map(|file| {
            let mut buffer = Vec::new();
            let _ = file.take(4096).read_to_end(&mut buffer);
            String::from_utf8_lossy(&buffer).into_owned()
        })
        .unwrap_or_default();
    let (metadata, _) = split_text_metadata(&head);
    let file_stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名图表")
        .to_string();
    TextDocument {
        id: metadata
            .as_ref()
            .map(|meta| meta.id.clone())
            .filter(|id| !id.is_empty())
            .unwrap_or_else(|| legacy_id(&relative_path)),
        title: metadata
            .as_ref()
            .map(|meta| meta.title.clone())
            .filter(|title| !title.is_empty())
            .unwrap_or(file_stem),
        category: category_from_relative(relative),
        kind: TEXT_KIND_MERMAID.to_string(),
        file_size,
        updated_at: modified_timestamp(path)
            .max(metadata.as_ref().map(|meta| meta.updated_at).unwrap_or(0)),
        relative_path,
    }
}

/// Creates `<category>/<title>.<extension>`, numbering the name when it is taken, and returns the
/// path relative to the library.
fn write_new_library_file(
    root: &Path,
    category: &str,
    title: &str,
    extension: &str,
    contents: &[u8],
) -> Result<PathBuf, String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 120 {
        return Err("标题不能为空，且最多 120 个字符。".to_string());
    }
    let category = normalize_category(category)?;
    let requested =
        category_path(&category)?.join(format!("{}.{extension}", safe_file_stem(title)?));
    let relative = unique_path(root, requested)?;
    let parent =
        create_directory_inside_root(root, relative.parent().unwrap_or_else(|| Path::new("")))?;
    let file_name = relative
        .file_name()
        .ok_or_else(|| "文件名无效。".to_string())?;
    write_atomically(&parent.join(file_name), contents)?;
    Ok(relative)
}

fn create_plantuml_document_in(
    root: &Path,
    category: &str,
    title: &str,
    source: &str,
) -> Result<PlantUmlDocument, String> {
    if source.len() as u64 > MAX_PLANTUML_BYTES {
        return Err("PUML 源码超过 50 KB 上限。".to_string());
    }
    let contents = format!("{}\n", source.replace("\r\n", "\n").trim_end_matches('\n'));
    let relative = write_new_library_file(root, category, title, "puml", contents.as_bytes())?;
    let path = root.join(&relative);
    let metadata =
        fs::metadata(&path).map_err(|error| format!("无法读取 PUML 文件属性：{error}"))?;
    Ok(PlantUmlDocument {
        relative_path: path_to_relative_string(&relative),
        title: path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("未命名 PUML 图表")
            .to_string(),
        category: category_from_relative(&relative),
        file_size: metadata.len(),
        updated_at: modified_timestamp(&path),
    })
}

fn create_text_document_in(
    root: &Path,
    kind: &str,
    category: &str,
    title: &str,
    source: &str,
) -> Result<OpenedTextDocument, String> {
    if kind != TEXT_KIND_MERMAID {
        return Err("暂不支持这种文本文档类型。".to_string());
    }
    if source.len() as u64 > MAX_DIAGRAM_SOURCE_BYTES {
        return Err("图表源码超过 50 KB 上限。".to_string());
    }
    let now = timestamp_now();
    let metadata = TextMetadata {
        id: Uuid::new_v4().to_string(),
        title: title.trim().to_string(),
        tags: Vec::new(),
        created_at: now,
        updated_at: now,
    };
    let contents = compose_text_document(&metadata, source)?;
    let relative = write_new_library_file(root, category, title, "mmd", contents.as_bytes())?;
    open_text_document_in(root, &path_to_relative_string(&relative))
}

fn open_text_document_in(root: &Path, relative_path: &str) -> Result<OpenedTextDocument, String> {
    let relative = validate_text_document_path(relative_path)?;
    let path = ensure_existing_inside_root(root, &root.join(&relative))?;
    let file_size = fs::metadata(&path)
        .map_err(|error| format!("无法读取图表文件属性：{error}"))?
        .len();
    // The metadata line comes on top of the source limit.
    if file_size > MAX_DIAGRAM_SOURCE_BYTES + 1024 {
        return Err("图表源码超过 50 KB 上限，暂不能在工作区编辑。".to_string());
    }
    let content =
        fs::read_to_string(&path).map_err(|error| format!("无法读取图表文件：{error}"))?;
    let (_, source) = split_text_metadata(&content);
    Ok(OpenedTextDocument {
        document: text_document_from_file(&path, &relative, file_size),
        source: source.to_string(),
    })
}

fn save_text_document_in(
    root: &Path,
    relative_path: &str,
    source: &str,
    new_title: Option<&str>,
) -> Result<TextDocument, String> {
    if source.len() as u64 > MAX_DIAGRAM_SOURCE_BYTES {
        return Err("图表源码超过 50 KB 上限，无法保存。".to_string());
    }
    let relative = validate_text_document_path(relative_path)?;
    let path = ensure_existing_inside_root(root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到要保存的图表文件。".to_string());
    }
    let previous = fs::read_to_string(&path).unwrap_or_default();
    let (previous_metadata, _) = split_text_metadata(&previous);
    let now = timestamp_now();
    let previous_title = previous_metadata
        .as_ref()
        .map(|meta| meta.title.clone())
        .filter(|title| !title.is_empty())
        .unwrap_or_else(|| {
            path.file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("未命名图表")
                .to_string()
        });
    let title = match new_title.map(str::trim) {
        Some(title) if title.is_empty() || title.chars().count() > 120 => {
            return Err("标题不能为空，且最多 120 个字符。".to_string());
        }
        Some(title) => title.to_string(),
        None => previous_title.clone(),
    };
    let metadata = TextMetadata {
        id: previous_metadata
            .as_ref()
            .map(|meta| meta.id.clone())
            .filter(|id| !id.is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        title: title.clone(),
        tags: previous_metadata
            .as_ref()
            .map(|meta| meta.tags.clone())
            .unwrap_or_default(),
        created_at: previous_metadata
            .as_ref()
            .map(|meta| meta.created_at)
            .unwrap_or(now),
        updated_at: now,
    };
    let contents = compose_text_document(&metadata, source)?;

    // A new title moves the file next to where it was, under the name the title makes.
    let (destination, destination_relative) = if title == previous_title {
        (path.clone(), relative.clone())
    } else {
        let extension = relative
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("mmd");
        let renamed = relative.with_file_name(format!("{}.{extension}", safe_file_stem(&title)?));
        (root.join(&renamed), renamed)
    };
    if destination != path && destination.exists() {
        let same_file = matches!(
            (fs::canonicalize(&destination), fs::canonicalize(&path)),
            (Ok(left), Ok(right)) if left == right
        );
        if !same_file {
            return Err("这个文件夹里已有同名图表，请换一个标题。".to_string());
        }
    }
    write_atomically(&destination, contents.as_bytes())?;
    if destination != path && path.exists() && destination.exists() {
        let replaced_itself = matches!(
            (fs::canonicalize(&destination), fs::canonicalize(&path)),
            (Ok(left), Ok(right)) if left == right
        );
        if !replaced_itself {
            fs::remove_file(&path)
                .map_err(|error| format!("已保存新文件，但无法移除旧文件：{error}"))?;
        }
    }
    let file_size = fs::metadata(&destination)
        .map_err(|error| format!("无法读取图表文件属性：{error}"))?
        .len();
    Ok(text_document_from_file(
        &destination,
        &destination_relative,
        file_size,
    ))
}

fn delete_text_document_in(root: &Path, relative_path: &str) -> Result<(), String> {
    let relative = validate_text_document_path(relative_path)?;
    let path = ensure_existing_inside_root(root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到要删除的图表文件。".to_string());
    }
    fs::remove_file(&path).map_err(|error| format!("无法删除图表文件：{error}"))
}

#[tauri::command(async)]
pub fn import_epub_book(app: AppHandle, source_path: String) -> Result<EpubBookDocument, String> {
    let root = require_root(&app)?;
    let source = PathBuf::from(source_path);
    if !source.is_file()
        || !source
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("epub"))
    {
        return Err("请选择有效的 EPUB 电子书文件。".to_string());
    }

    let source_name = source
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名电子书");
    let title = safe_file_stem(source_name)?;
    let books_directory = root.join("books");
    fs::create_dir_all(&books_directory)
        .map_err(|error| format!("无法创建电子书书架目录：{error}"))?;

    let mut destination = books_directory.join(format!("{title}.epub"));
    if destination.exists() {
        let mut available = None;
        for number in 2..=9_999 {
            let candidate = books_directory.join(format!("{title} ({number}).epub"));
            if !candidate.exists() {
                available = Some(candidate);
                break;
            }
        }
        destination = available.ok_or_else(|| "同名电子书过多，无法导入。".to_string())?;
    }

    let temporary = books_directory.join(format!(".import-{}.tmp", Uuid::new_v4().simple()));
    if let Err(error) = fs::copy(&source, &temporary) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("无法复制 EPUB 到书架：{error}"));
    }
    if let Err(error) = fs::rename(&temporary, &destination) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("无法完成 EPUB 导入：{error}"));
    }
    let relative = destination
        .strip_prefix(&root)
        .map_err(|_| "电子书保存位置超出了文件库。".to_string())?;
    let relative_path = path_to_relative_string(relative);
    let metadata = fs::metadata(&destination)
        .map_err(|error| format!("无法读取已导入电子书的信息：{error}"))?;

    Ok(EpubBookDocument {
        relative_path,
        title,
        category: category_from_relative(relative),
        file_size: metadata.len(),
        updated_at: modified_timestamp(&destination),
    })
}

#[tauri::command(async)]
pub fn import_pdf_book(app: AppHandle, source_path: String) -> Result<PdfBookDocument, String> {
    let root = require_root(&app)?;
    let source = PathBuf::from(source_path);
    if !source.is_file()
        || !source
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
    {
        return Err("请选择有效的 PDF 电子书文件。".to_string());
    }
    let mut source_file = fs::File::open(&source).map_err(|error| format!("无法读取 PDF：{error}"))?;
    if !pdf_header_is_present(&mut source_file)? {
        return Err("文件不是有效的 PDF。".to_string());
    }
    let source_name = source
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名 PDF");
    let title = safe_file_stem(source_name)?;
    let books_directory = root.join("books");
    fs::create_dir_all(&books_directory)
        .map_err(|error| format!("无法创建电子书书架目录：{error}"))?;
    let mut destination = books_directory.join(format!("{title}.pdf"));
    if destination.exists() {
        let mut available = None;
        for number in 2..=9_999 {
            let candidate = books_directory.join(format!("{title} ({number}).pdf"));
            if !candidate.exists() {
                available = Some(candidate);
                break;
            }
        }
        destination = available.ok_or_else(|| "同名 PDF 过多，无法导入。".to_string())?;
    }
    let temporary = books_directory.join(format!(".import-{}.tmp", Uuid::new_v4().simple()));
    if let Err(error) = fs::copy(&source, &temporary) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("无法复制 PDF 到书架：{error}"));
    }
    if let Err(error) = fs::rename(&temporary, &destination) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("无法完成 PDF 导入：{error}"));
    }
    let relative = destination
        .strip_prefix(&root)
        .map_err(|_| "PDF 保存位置超出了文件库。".to_string())?;
    let metadata = fs::metadata(&destination)
        .map_err(|error| format!("无法读取已导入 PDF 的信息：{error}"))?;
    Ok(PdfBookDocument {
        relative_path: path_to_relative_string(relative),
        title,
        category: category_from_relative(relative),
        file_size: metadata.len(),
        updated_at: modified_timestamp(&destination),
    })
}

#[tauri::command(async)]
pub fn save_document(app: AppHandle, input: SaveDocumentInput) -> Result<MapDocument, String> {
    static SAVE_DOCUMENT_LOCK: Mutex<()> = Mutex::new(());
    if input.markdown.len() > MAX_DOCUMENT_BYTES {
        return Err("内容超过 5 MB，无法保存。".to_string());
    }
    let markdown = input.markdown.trim().replace("\r\n", "\n");
    if markdown.is_empty() {
        return Err("内容不能为空，无法保存。".to_string());
    }
    let title = input.title.trim();
    if title.is_empty() || title.chars().count() > 120 {
        return Err("标题不能为空，且最多 120 个字符。".to_string());
    }
    let title = title.to_string();
    let map_type = if input.map_type.trim().is_empty() {
        "通用".to_string()
    } else {
        input.map_type.trim().chars().take(40).collect::<String>()
    };
    let tags = normalize_tags(input.tags);
    let category = normalize_category(&input.category)?;
    let root = require_root(&app)?;
    let old_relative = input
        .relative_path
        .as_deref()
        .map(validate_markdown_path)
        .transpose()?;
    if input.media_copy.is_some() && (old_relative.is_some() || input.id.is_some()) {
        return Err("只可为新文档复制原始图片附件。".to_string());
    }
    let _save_lock = SAVE_DOCUMENT_LOCK
        .lock()
        .map_err(|_| "无法取得文档保存锁。".to_string())?;
    let old_absolute = old_relative
        .as_ref()
        .map(|relative| {
            let path = root.join(relative);
            if path.exists() {
                ensure_existing_inside_root(&root, &path)
            } else {
                Ok(path)
            }
        })
        .transpose()?;
    let previous_content = old_absolute
        .as_ref()
        .and_then(|path| fs::read_to_string(path).ok());
    let previous_meta = previous_content.as_deref().and_then(metadata_from_markdown);
    let id = input
        .id
        .filter(|id| !id.trim().is_empty())
        .or_else(|| previous_meta.as_ref().map(|meta| meta.id.clone()))
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let now = timestamp_now();
    let created_at = previous_meta
        .as_ref()
        .map(|meta| meta.created_at)
        .unwrap_or(now);
    let file_name = safe_file_stem(&title)?;
    let mut destination_relative = category_path(&category)?.join(format!("{file_name}.md"));
    if old_relative.is_none() {
        destination_relative = unique_path(&root, destination_relative)?;
    }
    let destination_candidate = root.join(&destination_relative);
    let existing_destination = if destination_candidate.exists() {
        Some(ensure_existing_inside_root(&root, &destination_candidate)?)
    } else {
        None
    };
    let same_existing_file = existing_destination
        .as_ref()
        .is_some_and(|destination| old_absolute.as_ref() == Some(destination));
    if existing_destination.is_some() && !same_existing_file {
        return Err("目标分类中已存在同名文件，请修改标题或分类。".to_string());
    }
    let parent_relative = destination_relative
        .parent()
        .unwrap_or_else(|| Path::new(""));
    let parent = create_directory_inside_root(&root, parent_relative)?;
    let file_name = destination_relative
        .file_name()
        .ok_or_else(|| "思维导图文件名无效。".to_string())?;
    let destination = parent.join(file_name);
    if destination.exists() {
        ensure_existing_inside_root(&root, &destination)?;
    }

    // Without an explicit kind an existing file keeps the one it has and a new file is a mind map.
    let kind = match input.kind.as_deref().map(str::trim) {
        Some(KIND_DOC) => KIND_DOC,
        Some(KIND_MINDMAP) => KIND_MINDMAP,
        Some(_) => return Err("未知的文档类型。".to_string()),
        None => match previous_meta.as_ref().and_then(|meta| meta.kind.as_deref()) {
            Some(KIND_DOC) => KIND_DOC,
            _ => KIND_MINDMAP,
        },
    };
    // 省略来源时沿用原文件，避免编辑器的旧保存路径抹掉电子书和视频关联。
    let origin = match input.origin.as_deref().or_else(|| {
        previous_meta
            .as_ref()
            .and_then(|meta| meta.origin.as_deref())
    }) {
        Some("manual") => ORIGIN_MANUAL,
        Some("ebook") => "ebook",
        Some("player") => "player",
        Some("unknown") => ORIGIN_UNKNOWN,
        Some(_) => return Err("未知的笔记来源。".to_string()),
        None if kind == KIND_DOC && old_relative.is_none() => ORIGIN_MANUAL,
        None => ORIGIN_UNKNOWN,
    };
    let source_ref = if input.origin.as_deref().is_some_and(|requested| {
        previous_meta
            .as_ref()
            .and_then(|meta| meta.origin.as_deref())
            != Some(requested)
    }) {
        input.source_ref
    } else {
        input.source_ref.or_else(|| {
            previous_meta
                .as_ref()
                .and_then(|meta| meta.source_ref.clone())
        })
    };
    let document = MapDocument {
        id: id.clone(),
        relative_path: path_to_relative_string(&destination_relative),
        title: title.clone(),
        category: category.clone(),
        map_type: map_type.clone(),
        tags: tags.clone(),
        created_at,
        updated_at: now,
        kind: kind.to_string(),
        origin: origin.to_string(),
        source_ref: source_ref.clone(),
    };
    let metadata = DocumentMetadata {
        id,
        title,
        map_type,
        tags: tags.clone(),
        created_at,
        updated_at: now,
        kind: (kind == KIND_DOC).then(|| KIND_DOC.to_string()),
        origin: (kind == KIND_DOC || origin != ORIGIN_UNKNOWN).then(|| origin.to_string()),
        source_ref,
    };
    let metadata_json = serde_json::to_string(&metadata)
        .map_err(|error| error.to_string())?
        .replace("-->", "--\\u003e");
    let file_content = format!("{META_PREFIX}{metadata_json} -->\n\n{markdown}\n");
    let pending_media = input
        .media_copy
        .filter(|copy| !copy.references.is_empty())
        .map(|copy| {
            let (source_root, source_media) =
                document_media_directory(&app, &copy.source_relative_path)?;
            if source_root != root {
                return Err("文件库位置已变更，请重新打开源文档。".to_string());
            }
            copy_document_media(&root, &source_media, &document.id, &copy.references)
        })
        .transpose()?;
    write_atomically(&destination, file_content.as_bytes())?;
    if let Some(mut pending_media) = pending_media {
        pending_media.published = true;
    }
    if let Some(old) = old_absolute {
        if !same_existing_file && old != destination && old.exists() {
            fs::remove_file(old)
                .map_err(|error| format!("已保存新文件，但无法移除旧文件：{error}"))?;
            remove_empty_parent_directories(&root, old_relative.as_deref());
        }
    }
    let previous_body = previous_content
        .as_deref()
        .map(strip_metadata)
        .map(str::trim);
    let previous_title = previous_meta.as_ref().map(|meta| meta.title.as_str());
    let is_new_file = previous_content.is_none();
    let substantive_change = is_new_file
        || previous_body != Some(markdown.as_str())
        || previous_title != Some(document.title.as_str());
    let char_delta = if let Some(prev) = previous_body {
        markdown.chars().count() as i64 - prev.chars().count() as i64
    } else {
        markdown.chars().count() as i64
    };
    let history_source = match input.history_source.as_deref() {
        Some("manual") => "manual",
        Some("restore") => "restore",
        _ => "autosave",
    };
    record_document_version(&app, &document, &markdown, history_source)
        .map_err(|error| format!("文件已保存，但版本历史写入失败：{error}"))?;
    with_database(&app, |connection| {
        upsert_with_connection(connection, &document, &markdown)?;
        if substantive_change {
            let action = if is_new_file { "create" } else { "edit" };
            let date_key = local_date_key_from_timestamp(now);
            record_daily_write_with_connection(
                connection,
                &document,
                action,
                char_delta,
                now,
                &date_key,
            )?;
        }
        Ok(())
    })?;
    invalidate_library_snapshot_cache(&app);
    Ok(document)
}

#[tauri::command(async)]
pub fn list_document_versions(
    app: AppHandle,
    document_id: String,
) -> Result<Vec<DocumentVersion>, String> {
    if document_id.trim().is_empty() {
        return Err("当前思维导图没有可用的文件 ID。".to_string());
    }
    with_history_database(&app, |connection| {
        let mut statement = connection
            .prepare(
                "SELECT version_id, document_id, relative_path, title, category, map_type,
                        tags, source, created_at, length(CAST(markdown AS BLOB))
                 FROM document_versions
                 WHERE document_id = ?1
                 ORDER BY created_at DESC, rowid DESC",
            )
            .map_err(history_db_error)?;
        let rows = statement
            .query_map(params![document_id], |row| {
                let tags_json: String = row.get(6)?;
                Ok(DocumentVersion {
                    version_id: row.get(0)?,
                    document_id: row.get(1)?,
                    relative_path: row.get(2)?,
                    title: row.get(3)?,
                    category: row.get(4)?,
                    map_type: row.get(5)?,
                    tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                    source: row.get(7)?,
                    created_at: row.get(8)?,
                    markdown_bytes: row.get::<_, i64>(9)?.max(0) as usize,
                })
            })
            .map_err(history_db_error)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(history_db_error)
    })
}

#[tauri::command(async)]
pub fn load_document_version(
    app: AppHandle,
    document_id: String,
    version_id: String,
) -> Result<DocumentVersionSnapshot, String> {
    with_history_database(&app, |connection| {
        connection
            .query_row(
                "SELECT version_id, document_id, relative_path, title, category, map_type,
                        tags, source, created_at, length(CAST(markdown AS BLOB)), markdown
                 FROM document_versions
                 WHERE document_id = ?1 AND version_id = ?2",
                params![document_id, version_id],
                |row| {
                    let tags_json: String = row.get(6)?;
                    Ok(DocumentVersionSnapshot {
                        version: DocumentVersion {
                            version_id: row.get(0)?,
                            document_id: row.get(1)?,
                            relative_path: row.get(2)?,
                            title: row.get(3)?,
                            category: row.get(4)?,
                            map_type: row.get(5)?,
                            tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                            source: row.get(7)?,
                            created_at: row.get(8)?,
                            markdown_bytes: row.get::<_, i64>(9)?.max(0) as usize,
                        },
                        markdown: row.get(10)?,
                    })
                },
            )
            .optional()
            .map_err(history_db_error)?
            .ok_or_else(|| "找不到所选的历史版本。".to_string())
    })
}

#[tauri::command(async)]
pub fn restore_document_version(
    app: AppHandle,
    document_id: String,
    relative_path: String,
    version_id: String,
) -> Result<OpenedDocument, String> {
    let snapshot = load_document_version(app.clone(), document_id.clone(), version_id)?;
    if snapshot.version.document_id != document_id {
        return Err("所选版本不属于当前思维导图。".to_string());
    }
    let root = require_root(&app)?;
    let current_relative = validate_markdown_path(&relative_path)?;
    let current_path = root.join(&current_relative);
    if current_path.exists() {
        let current_path = ensure_existing_inside_root(&root, &current_path)?;
        let current_content = fs::read_to_string(&current_path)
            .map_err(|error| format!("无法校验当前思维导图：{error}"))?;
        let current_id = metadata_from_markdown(&current_content)
            .map(|metadata| metadata.id)
            .unwrap_or_else(|| legacy_id(&path_to_relative_string(&current_relative)));
        if current_id != document_id {
            return Err("当前文件已变化，请重新打开思维导图后再恢复。".to_string());
        }
        let current = open_document(app.clone(), path_to_relative_string(&current_relative))?;
        record_document_version(&app, &current.document, &current.markdown, "manual")
            .map_err(|error| format!("无法保留当前版本，未执行恢复：{error}"))?;
    }
    let restored = save_document(
        app.clone(),
        SaveDocumentInput {
            id: Some(document_id),
            relative_path: Some(path_to_relative_string(&current_relative)),
            title: snapshot.version.title,
            category: snapshot.version.category,
            map_type: snapshot.version.map_type,
            tags: snapshot.version.tags,
            markdown: snapshot.markdown,
            history_source: Some("restore".to_string()),
            kind: None,
            origin: None,
            source_ref: None,
            media_copy: None,
        },
    )?;
    open_document(app, restored.relative_path)
}

#[tauri::command(async)]
pub fn import_html_asset(
    app: AppHandle,
    document_relative_path: String,
    source_path: String,
    single_file: Option<bool>,
) -> Result<ImportedHtmlAsset, String> {
    let root = require_root(&app)?;
    let document_relative = validate_markdown_path(&document_relative_path)?;
    let document_path = ensure_existing_inside_root(&root, &root.join(&document_relative))?;
    let document_markdown = fs::read_to_string(&document_path)
        .map_err(|error| format!("无法读取当前文档：{error}"))?;
    let document_id = metadata_from_markdown(&document_markdown)
        .map(|metadata| metadata.id)
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| legacy_id(&path_to_relative_string(&document_relative)));

    let selected_path = PathBuf::from(source_path.trim());
    let selected_metadata = fs::symlink_metadata(&selected_path)
        .map_err(|error| format!("无法读取所选 HTML 文件：{error}"))?;
    if selected_metadata.file_type().is_symlink() || !selected_metadata.is_file() {
        return Err("请选择普通 HTML 文件，不能选择符号链接。".to_string());
    }
    let selected_path = selected_path
        .canonicalize()
        .map_err(|error| format!("无法解析所选 HTML 文件：{error}"))?;
    let extension = selected_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if !extension.eq_ignore_ascii_case("html") && !extension.eq_ignore_ascii_case("htm") {
        return Err("请选择 .html 或 .htm 文件。".to_string());
    }
    let source_root = selected_path
        .parent()
        .ok_or_else(|| "无法确定 HTML 文件所在目录。".to_string())?
        .to_path_buf();
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("无法读取文件库目录：{error}"))?;
    let is_single_file = single_file.unwrap_or(false);
    if !is_single_file
        && (source_root.starts_with(&canonical_root) || canonical_root.starts_with(&source_root))
    {
        return Err("整目录导入时请从文件库目录之外选择 HTML 文件，或改用「单文件导入」。".to_string());
    }
    let entry_path = PathBuf::from(
        selected_path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| "HTML 文件名包含无效字符。".to_string())?,
    );
    validate_html_entry_path(&path_to_relative_string(&entry_path))?;

    let asset_id = Uuid::new_v4();
    let bundle_relative = Path::new("assets")
        .join(asset_owner_directory_name(&document_id))
        .join(asset_id.to_string());
    let bundle_directory = create_directory_inside_root(&root, &bundle_relative)?;

    if is_single_file {
        let max_single_bytes: u64 = 25 * 1024 * 1024;
        if selected_metadata.len() > max_single_bytes {
            let _ = fs::remove_dir_all(&bundle_directory);
            return Err("单个 HTML 文件大小不能超过 25 MB。".to_string());
        }
        let destination_file = bundle_directory.join(&entry_path);
        if let Err(error) = fs::copy(&selected_path, &destination_file) {
            let _ = fs::remove_dir_all(&bundle_directory);
            return Err(format!("无法复制所选 HTML 文件：{error}"));
        }
    } else {
        let mut copy_state = HtmlBundleCopyState::default();
        if let Err(error) = copy_html_bundle_directory(
            &source_root,
            &source_root,
            &bundle_relative,
            &root,
            &entry_path,
            &mut copy_state,
        ) {
            let _ = fs::remove_dir_all(&bundle_directory);
            return Err(error);
        }
        if !copy_state.entry_copied {
            let _ = fs::remove_dir_all(&bundle_directory);
            return Err("没有成功复制 HTML 入口文件。".to_string());
        }
    }

    let file_stem = entry_path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("HTML 组件");
    let title = if file_stem.eq_ignore_ascii_case("index") {
        source_root
            .file_name()
            .and_then(|value| value.to_str())
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(file_stem)
            .to_string()
    } else {
        file_stem.to_string()
    };

    Ok(ImportedHtmlAsset {
        asset_id: asset_id.to_string(),
        entry_path: path_to_relative_string(&entry_path),
        title,
    })
}

#[tauri::command(async)]
pub fn save_generated_html_assets(
    app: AppHandle,
    document_relative_path: String,
    assets: Vec<GeneratedHtmlAssetInput>,
) -> Result<Vec<ImportedHtmlAsset>, String> {
    if assets.len() > MAX_GENERATED_HTML_ASSETS {
        return Err("一次生成的 HTML 资源数量超过上限。".to_string());
    }
    if assets.is_empty() {
        return Ok(Vec::new());
    }
    let root = require_root(&app)?;
    let document_relative = validate_markdown_path(&document_relative_path)?;
    let document_path = ensure_existing_inside_root(&root, &root.join(&document_relative))?;
    let document_markdown = fs::read_to_string(&document_path)
        .map_err(|error| format!("无法读取当前思维导图：{error}"))?;
    let document_id = metadata_from_markdown(&document_markdown)
        .map(|metadata| metadata.id)
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| legacy_id(&path_to_relative_string(&document_relative)));
    let owner = asset_owner_directory_name(&document_id);
    let mut seen = HashSet::new();
    let mut created_directories = Vec::<PathBuf>::new();
    let mut saved = Vec::with_capacity(assets.len());

    let result = (|| {
        for asset in assets {
            let asset_id = Uuid::parse_str(asset.asset_id.trim())
                .map_err(|_| "生成的 HTML 资源编号无效。".to_string())?;
            if !seen.insert(asset_id) {
                return Err("生成的 HTML 资源编号重复。".to_string());
            }
            if asset.html.trim().is_empty()
                || asset.html.as_bytes().len() > MAX_GENERATED_HTML_ASSET_BYTES
            {
                return Err(format!(
                    "HTML「{}」内容为空或超过 {} KB。",
                    asset.title,
                    MAX_GENERATED_HTML_ASSET_BYTES / 1024
                ));
            }
            if asset.title.trim().is_empty() || asset.title.chars().count() > 120 {
                return Err("生成的 HTML 标题必须为 1 到 120 个字符。".to_string());
            }
            let entry_relative = validate_html_entry_path(&asset.entry_path)?;
            if entry_relative.components().count() != 1
                || !asset.entry_path.eq_ignore_ascii_case("index.html")
            {
                return Err("生成的 HTML 入口只能使用 index.html。".to_string());
            }
            let bundle_relative = Path::new("assets").join(&owner).join(asset_id.to_string());
            if fs::symlink_metadata(root.join(&bundle_relative)).is_ok() {
                return Err("生成的 HTML 资源编号已存在。".to_string());
            }
            let bundle_directory = create_directory_inside_root(&root, &bundle_relative)?;
            created_directories.push(bundle_directory.clone());
            write_atomically(
                &bundle_directory.join(".seamind-generated"),
                asset_id.to_string().as_bytes(),
            )?;
            write_atomically(
                &bundle_directory.join(&entry_relative),
                asset.html.as_bytes(),
            )?;
            saved.push(ImportedHtmlAsset {
                asset_id: asset_id.to_string(),
                entry_path: path_to_relative_string(&entry_relative),
                title: asset.title.trim().to_string(),
            });
        }
        Ok(saved)
    })();

    if result.is_err() {
        for directory in created_directories.into_iter().rev() {
            let _ = fs::remove_dir_all(directory);
        }
    }
    result
}

#[tauri::command(async)]
pub fn discard_generated_html_assets(
    app: AppHandle,
    document_relative_path: String,
    asset_ids: Vec<String>,
) -> Result<(), String> {
    if asset_ids.len() > MAX_GENERATED_HTML_ASSETS {
        return Err("HTML 资源清理数量超过上限。".to_string());
    }
    if asset_ids.is_empty() {
        return Ok(());
    }
    let root = require_root(&app)?;
    let document_relative = validate_markdown_path(&document_relative_path)?;
    let document_path = ensure_existing_inside_root(&root, &root.join(&document_relative))?;
    let document_markdown = fs::read_to_string(&document_path)
        .map_err(|error| format!("无法读取当前思维导图：{error}"))?;
    let document_id = metadata_from_markdown(&document_markdown)
        .map(|metadata| metadata.id)
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| legacy_id(&path_to_relative_string(&document_relative)));
    let owner = asset_owner_directory_name(&document_id);
    let mut seen = HashSet::new();
    for value in asset_ids {
        let asset_id =
            Uuid::parse_str(value.trim()).map_err(|_| "HTML 资源编号无效。".to_string())?;
        if !seen.insert(asset_id) {
            continue;
        }
        let relative = Path::new("assets").join(&owner).join(asset_id.to_string());
        let path = root.join(relative);
        let Ok(path) = ensure_existing_inside_root(&root, &path) else {
            continue;
        };
        let marker = path.join(".seamind-generated");
        let Ok(metadata) = fs::symlink_metadata(&marker) else {
            continue;
        };
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            continue;
        }
        fs::remove_dir_all(path).map_err(|error| format!("无法清理未应用的 HTML 资源：{error}"))?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn resolve_html_asset(
    app: AppHandle,
    document_relative_path: String,
    asset_id: String,
    entry_path: String,
) -> Result<String, String> {
    let root = require_root(&app)?;
    let document_relative = validate_markdown_path(&document_relative_path)?;
    let document_path = ensure_existing_inside_root(&root, &root.join(&document_relative))?;
    let document_markdown = fs::read_to_string(&document_path)
        .map_err(|error| format!("无法读取当前思维导图：{error}"))?;
    let document_id = metadata_from_markdown(&document_markdown)
        .map(|metadata| metadata.id)
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| legacy_id(&path_to_relative_string(&document_relative)));
    let asset_id = Uuid::parse_str(asset_id.trim())
        .map_err(|_| "HTML 卡片引用的资源编号无效。".to_string())?;
    let entry_relative = validate_html_entry_path(&entry_path)?;
    let bundle_relative = Path::new("assets")
        .join(asset_owner_directory_name(&document_id))
        .join(asset_id.to_string());
    let bundle_directory = ensure_existing_inside_root(&root, &root.join(bundle_relative))?;
    if !bundle_directory.is_dir() {
        return Err("找不到该 HTML 卡片的资源文件夹。".to_string());
    }
    let entry_file = ensure_existing_inside_root(&root, &bundle_directory.join(entry_relative))?;
    if !entry_file.starts_with(&bundle_directory) || !entry_file.is_file() {
        return Err("HTML 卡片入口文件不在资源文件夹内。".to_string());
    }

    app.asset_protocol_scope()
        .allow_directory(&bundle_directory, true)
        .map_err(|error| format!("无法授权读取 HTML 资源：{error}"))?;
    Ok(entry_file.to_string_lossy().into_owned())
}

fn document_media_directory(
    app: &AppHandle,
    document_relative_path: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let root = require_root(app)?;
    let relative = validate_markdown_path(document_relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    let markdown =
        fs::read_to_string(&path).map_err(|error| format!("无法读取当前文档：{error}"))?;
    let indexed_id: Option<String> = with_database(app, |conn| {
        conn.query_row(
            "SELECT id FROM maps WHERE relative_path = ?1",
            params![path_to_relative_string(&relative)],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)
    })?;
    let document_id = indexed_id
        .or_else(|| metadata_from_markdown(&markdown).map(|meta| meta.id))
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| legacy_id(&path_to_relative_string(&relative)));
    let media_relative = Path::new("assets")
        .join(asset_owner_directory_name(&document_id))
        .join("media");
    Ok((root, media_relative))
}

fn media_type_from_bytes(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png"))
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && matches!(&bytes[8..12], b"avif" | b"avis")
    {
        Some(("image/avif", "avif"))
    } else {
        None
    }
}

const MAX_MEDIA_REDIRECTS: usize = 5;

fn is_public_media_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(a == 0
                || a == 10
                || a == 127
                || a >= 224
                || (a == 100 && (64..=127).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192 && (b == 0 || (b == 168) || (b == 88 && c == 99)))
                || (a == 192 && b == 0 && c == 2)
                || (a == 198 && ((b == 18 || b == 19) || (b == 51 && c == 100)))
                || (a == 203 && b == 0 && c == 113))
        }
        IpAddr::V6(ip) => {
            if let Some(mapped) = ip.to_ipv4_mapped() {
                return is_public_media_ip(IpAddr::V4(mapped));
            }
            let segments = ip.segments();
            (segments[0] & 0xe000) == 0x2000
                && segments[0] != 0x2002
                && !(segments[0] == 0x2001 && (segments[1] == 0 || segments[1] == 0x0db8))
        }
    }
}

/// Clash / sing-box / Surge TUN Fake-IP uses RFC 2544 (`198.18.0.0/15`) for virtual domain routes.
fn is_tun_fake_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, _, _] = ip.octets();
            a == 198 && (b == 18 || b == 19)
        }
        IpAddr::V6(ip) => ip
            .to_ipv4_mapped()
            .is_some_and(|mapped| is_tun_fake_ip(IpAddr::V4(mapped))),
    }
}

fn is_disallowed_media_host(domain: &str) -> bool {
    let lower = domain.trim_end_matches('.').to_ascii_lowercase();
    lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower.ends_with(".localdomain")
}

fn validate_media_https_url(url: &url::Url) -> Result<(), String> {
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("只允许从不含账号信息的 HTTPS 图片地址导入。".to_string());
    }
    let host = url
        .host()
        .ok_or_else(|| "图片网址缺少主机名。".to_string())?;
    match host {
        url::Host::Ipv4(ip) => {
            if !is_public_media_ip(IpAddr::V4(ip)) {
                return Err("图片地址不能指向本机或内网。".to_string());
            }
        }
        url::Host::Ipv6(ip) => {
            if !is_public_media_ip(IpAddr::V6(ip)) {
                return Err("图片地址不能指向本机或内网。".to_string());
            }
        }
        url::Host::Domain(domain) => {
            if is_disallowed_media_host(domain) {
                return Err("图片地址不能指向本机或内网。".to_string());
            }
        }
    }
    Ok(())
}

fn effective_media_proxy() -> Option<String> {
    crate::youtube_net::load_settings()
        .proxy_url
        .or_else(crate::youtube_net::detected_system_proxy)
        .or_else(|| {
            ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
                .into_iter()
                .find_map(|key| {
                    std::env::var(key).ok().and_then(|val| {
                        crate::youtube_net::normalize_proxy_url(&val).ok().flatten()
                    })
                })
        })
}

fn is_compatible_declared_media_type(declared_type: &str, actual_type: &str) -> bool {
    let normalized = declared_type.trim().to_ascii_lowercase();
    if normalized.is_empty()
        || matches!(
            normalized.as_str(),
            "application/octet-stream" | "binary/octet-stream" | "image/*" | "*/*"
        )
    {
        return true;
    }
    let mapped = match normalized.as_str() {
        "image/jpg" | "image/pjpeg" => "image/jpeg",
        "image/x-png" => "image/png",
        other => other,
    };
    mapped == actual_type
}

fn looks_like_html_response(declared_type: &str, bytes: &[u8]) -> bool {
    if matches!(declared_type, "text/html" | "application/xhtml+xml") {
        return true;
    }
    let trimmed = bytes
        .iter()
        .position(|b| !b.is_ascii_whitespace())
        .map(|idx| &bytes[idx..])
        .unwrap_or(&[]);
    let head = String::from_utf8_lossy(&trimmed[..trimmed.len().min(32)]).to_ascii_lowercase();
    head.starts_with("<!doctype html") || head.starts_with("<html")
}

async fn build_media_hop_client(
    url: &url::Url,
    proxy: Option<&str>,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .user_agent(crate::youtube_net::default_user_agent())
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20));

    if let Some(proxy_url) = proxy {
        let parsed_proxy =
            reqwest::Proxy::all(proxy_url).map_err(|_| "代理地址无效。".to_string())?;
        builder = builder.proxy(parsed_proxy);
    } else if let Some(url::Host::Domain(domain)) = url.host() {
        let resolved: Vec<_> = tokio::time::timeout(
            Duration::from_secs(5),
            tokio::net::lookup_host((domain, 443)),
        )
        .await
        .map_err(|_| "图片域名解析超时。".to_string())?
        .map_err(|error| format!("无法解析图片域名：{error}"))?
        .collect();
        let target_address = resolved
            .iter()
            .copied()
            .find(|address| is_public_media_ip(address.ip()))
            .or_else(|| {
                resolved
                    .iter()
                    .copied()
                    .find(|address| is_tun_fake_ip(address.ip()))
            })
            .ok_or_else(|| "图片域名未解析到公共网络地址。".to_string())?;
        // Pin the validated address (or TUN Fake-IP route) so redirects cannot re-resolve inward.
        builder = builder.resolve(domain, target_address);
    }

    builder
        .build()
        .map_err(|error| format!("无法创建图片请求：{error}"))
}

async fn download_document_media(remote_url: &str) -> Result<(Vec<u8>, String), String> {
    let mut current_url =
        url::Url::parse(remote_url.trim()).map_err(|_| "图片网址无效。".to_string())?;
    let proxy = effective_media_proxy();
    let mut referer: Option<String> = None;

    let mut final_response = None;
    for hop in 0..=MAX_MEDIA_REDIRECTS {
        current_url.set_fragment(None);
        validate_media_https_url(&current_url)?;
        let client = build_media_hop_client(&current_url, proxy.as_deref()).await?;
        let mut request = client.get(current_url.as_str()).header(
            reqwest::header::ACCEPT,
            "image/webp,image/png,image/jpeg,image/gif,image/avif,*/*;q=0.8",
        );
        if let Some(ref ref_origin) = referer {
            request = request.header(reqwest::header::REFERER, ref_origin);
        }
        let response = request
            .send()
            .await
            .map_err(|error| format!("无法下载图片：{error}"))?;
        if response.status().is_redirection() {
            if hop == MAX_MEDIA_REDIRECTS {
                return Err("图片重定向次数过多。".to_string());
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| "图片跳转缺少目标地址。".to_string())?;
            let next_url = current_url
                .join(location)
                .map_err(|_| "图片跳转地址无效。".to_string())?;
            if let Some(host) = current_url.host_str() {
                referer = Some(format!("https://{host}/"));
            }
            current_url = next_url;
            continue;
        }
        final_response = Some(response);
        break;
    }

    let mut response = final_response.ok_or_else(|| "图片重定向次数过多。".to_string())?;
    if !response.status().is_success() {
        return Err(format!("图片服务器返回 {}。", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|size| size > MAX_DOCUMENT_MEDIA_BYTES as u64)
    {
        return Err("图片超过 10 MB。".to_string());
    }
    let declared_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("图片下载中断：{error}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_DOCUMENT_MEDIA_BYTES {
            return Err("图片超过 10 MB。".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    if looks_like_html_response(&declared_type, &bytes) {
        return Err("图片地址返回了网页内容而非图片（可能需要登录或被站点拦截）。".to_string());
    }
    let (actual_type, _) = media_type_from_bytes(&bytes)
        .ok_or_else(|| "图片格式不受支持，仅接受 PNG、JPEG、GIF、WebP、AVIF。".to_string())?;
    if !is_compatible_declared_media_type(&declared_type, actual_type) {
        return Err("图片内容与服务器声明的媒体类型不一致。".to_string());
    }
    Ok((bytes, current_url.to_string()))
}

#[tauri::command]
pub async fn import_document_media(
    app: AppHandle,
    document_relative_path: String,
    input: DocumentMediaInput,
) -> Result<DocumentMediaAsset, String> {
    let (root, media_relative) = document_media_directory(&app, &document_relative_path)?;
    let (bytes, source_url) = match (input.bytes_base64, input.remote_url, input.local_path) {
        (Some(encoded), None, None) => {
            if encoded.len() > (MAX_DOCUMENT_MEDIA_BYTES * 4 / 3 + 8) {
                return Err("图片超过 10 MB。".to_string());
            }
            let bytes = BASE64
                .decode(encoded.trim())
                .map_err(|_| "粘贴图片数据无效。".to_string())?;
            (bytes, None)
        }
        (None, Some(url), None) => {
            let (bytes, url) = download_document_media(&url).await?;
            (bytes, Some(url))
        }
        (None, None, Some(raw_path)) => {
            let trimmed = raw_path.trim();
            if trimmed.is_empty() {
                return Err("请选择有效的本地图片文件。".to_string());
            }
            let file_path = Path::new(trimmed);
            let metadata = fs::metadata(file_path)
                .map_err(|error| format!("无法读取本地图片文件：{error}"))?;
            if !metadata.is_file() {
                return Err("所选路径不是普通图片文件。".to_string());
            }
            if metadata.len() == 0 || metadata.len() > MAX_DOCUMENT_MEDIA_BYTES as u64 {
                return Err("图片为空或超过 10 MB。".to_string());
            }
            let bytes = fs::read(file_path)
                .map_err(|error| format!("无法读取本地图片内容：{error}"))?;
            (bytes, None)
        }
        _ => return Err("请提供一张本地图片、剪贴板图片或 HTTPS 图片地址。".to_string()),
    };
    if bytes.is_empty() || bytes.len() > MAX_DOCUMENT_MEDIA_BYTES {
        return Err("图片为空或超过 10 MB。".to_string());
    }
    persist_document_media(&root, &media_relative, &bytes, source_url.as_deref())
}

pub(crate) fn persist_embedded_media_for_document(
    root: &Path,
    document_id: &str,
    bytes: &[u8],
) -> Result<DocumentMediaAsset, String> {
    if bytes.is_empty() || bytes.len() > MAX_DOCUMENT_MEDIA_BYTES {
        return Err("图片为空或超过 10 MB。".to_string());
    }
    let media_relative = Path::new("assets")
        .join(asset_owner_directory_name(document_id))
        .join("media");
    persist_document_media(root, &media_relative, bytes, None)
}

fn persist_document_media(
    root: &Path,
    media_relative: &Path,
    bytes: &[u8],
    source_url: Option<&str>,
) -> Result<DocumentMediaAsset, String> {
    let (mime_type, extension) = media_type_from_bytes(&bytes)
        .ok_or_else(|| "图片格式不受支持，仅接受 PNG、JPEG、GIF、WebP、AVIF。".to_string())?;
    let digest = Sha256::digest(&bytes);
    let media_id = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let directory = create_directory_inside_root(root, media_relative)?;
    let path = directory.join(format!("{media_id}.{extension}"));
    let reused = path.exists();
    if reused {
        let existing = ensure_existing_inside_root(root, &path)?;
        if !existing.is_file() {
            return Err("同名媒体资源不是普通文件。".to_string());
        }
        let existing_digest = Sha256::digest(
            fs::read(&existing).map_err(|error| format!("无法校验本地图片：{error}"))?,
        );
        if existing_digest.as_slice() != digest.as_slice() {
            return Err("同名媒体资源校验失败。".to_string());
        }
    } else {
        write_atomically(&path, &bytes)?;
        let provenance = DocumentMediaProvenance {
            source_url: source_url.as_deref(),
            mime_type,
            byte_length: bytes.len(),
        };
        let metadata = serde_json::to_vec(&provenance)
            .map_err(|error| format!("无法记录图片来源：{error}"))?;
        write_atomically(&directory.join(format!("{media_id}.json")), &metadata)?;
    }
    Ok(DocumentMediaAsset {
        media_id,
        mime_type: mime_type.to_string(),
        byte_length: bytes.len(),
        reused,
    })
}

const MAX_DOCUMENT_TABLE_JSON_BYTES: usize = 12 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentTableAsset {
    pub asset_id: String,
    pub byte_length: usize,
    pub reused: bool,
}

fn document_tables_directory(
    app: &AppHandle,
    document_relative_path: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let (root, media_relative) = document_media_directory(app, document_relative_path)?;
    let owner_dir = media_relative
        .parent()
        .ok_or_else(|| "无法定位文档资源目录。".to_string())?;
    Ok((root, owner_dir.join("tables")))
}

#[tauri::command(async)]
pub fn save_mindmap_table_asset(
    app: AppHandle,
    document_relative_path: String,
    table_json: String,
) -> Result<DocumentTableAsset, String> {
    let bytes = table_json.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_DOCUMENT_TABLE_JSON_BYTES {
        return Err("表格数据为空或超过 12 MB 上限。".to_string());
    }
    let (root, tables_relative) = document_tables_directory(&app, &document_relative_path)?;
    let digest = Sha256::digest(bytes);
    let asset_id = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let directory = create_directory_inside_root(&root, &tables_relative)?;
    let path = directory.join(format!("{asset_id}.json"));
    let reused = path.exists();
    if reused {
        let existing = ensure_existing_inside_root(&root, &path)?;
        if !existing.is_file() {
            return Err("同名表格资源不是普通文件。".to_string());
        }
    } else {
        write_atomically(&path, bytes)?;
    }
    Ok(DocumentTableAsset {
        asset_id,
        byte_length: bytes.len(),
        reused,
    })
}

#[tauri::command(async)]
pub fn read_mindmap_table_asset(
    app: AppHandle,
    document_relative_path: String,
    asset_id: String,
) -> Result<String, String> {
    if asset_id.len() != 64 || !asset_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("表格资源编号无效。".to_string());
    }
    let (root, tables_relative) = document_tables_directory(&app, &document_relative_path)?;
    let path = root.join(&tables_relative).join(format!("{asset_id}.json"));
    if !path.exists() {
        return Err("找不到该 Excel 表格的本地数据文件。".to_string());
    }
    let path = ensure_existing_inside_root(&root, &path)?;
    if !path.is_file() {
        return Err("表格资源不是普通文件。".to_string());
    }
    fs::read_to_string(&path).map_err(|error| format!("读取表格资源失败：{error}"))
}

pub(crate) fn resolve_document_media_for_protocol(
    app: &AppHandle,
    document_relative_path: &str,
    media_id: &str,
) -> Result<(PathBuf, String), String> {
    let (path, mime_type) = locate_document_media_file(app, document_relative_path, media_id)?;
    Ok((path, mime_type.to_string()))
}

pub(crate) fn resolve_epub_book_path_for_protocol(
    app: &AppHandle,
    relative_path: &str,
) -> Result<PathBuf, String> {
    let root = require_root(app)?;
    let relative = validate_epub_path(relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    if !path.is_file() {
        return Err("找不到 EPUB 电子书文件。".to_string());
    }
    Ok(path)
}

fn locate_document_media_file(
    app: &AppHandle,
    document_relative_path: &str,
    media_id: &str,
) -> Result<(PathBuf, &'static str), String> {
    let (root, media_relative) = document_media_directory(app, document_relative_path)?;
    locate_document_media_file_in(&root, &media_relative, media_id)
}

fn locate_document_media_file_in(
    root: &Path,
    media_relative: &Path,
    media_id: &str,
) -> Result<(PathBuf, &'static str), String> {
    if media_id.len() != 64 || !media_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("图片资源编号无效。".to_string());
    }
    for (extension, mime_type) in [
        ("png", "image/png"),
        ("jpg", "image/jpeg"),
        ("gif", "image/gif"),
        ("webp", "image/webp"),
        ("avif", "image/avif"),
    ] {
        let path = root
            .join(media_relative)
            .join(format!("{media_id}.{extension}"));
        if !path.exists() {
            continue;
        }
        let path = ensure_existing_inside_root(root, &path)?;
        if !path.is_file() {
            return Err("图片资源不是普通文件。".to_string());
        }
        return Ok((path, mime_type));
    }
    Err("找不到这张图片的本地资源。".to_string())
}

struct PendingDocumentMedia {
    owner: PathBuf,
    published: bool,
}

impl Drop for PendingDocumentMedia {
    fn drop(&mut self) {
        if !self.published {
            let _ = fs::remove_dir_all(&self.owner);
        }
    }
}

fn copy_document_media(
    root: &Path,
    source_media: &Path,
    destination_id: &str,
    references: &[DocumentMediaReference],
) -> Result<PendingDocumentMedia, String> {
    let owner_name = asset_owner_directory_name(destination_id);
    let owner = create_directory_inside_root(root, Path::new("assets"))?.join(&owner_name);
    fs::create_dir(&owner).map_err(|error| format!("无法创建副本图片目录：{error}"))?;
    let pending = PendingDocumentMedia {
        owner,
        published: false,
    };
    let destination_media = Path::new("assets").join(owner_name).join("media");
    let mut seen = HashSet::new();
    for reference in references {
        let id = &reference.media_id;
        if !seen.insert(id) {
            continue;
        }
        let copy_image = || -> Result<(), String> {
            let (path, _) = locate_document_media_file_in(root, source_media, id)?;
            let mut bytes = Vec::new();
            fs::File::open(&path)
                .and_then(|file| {
                    file.take((MAX_DOCUMENT_MEDIA_BYTES + 1) as u64)
                        .read_to_end(&mut bytes)
                })
                .map_err(|error| format!("无法读取原图：{error}"))?;
            if bytes.is_empty()
                || bytes.len() > MAX_DOCUMENT_MEDIA_BYTES
                || format!("{:x}", Sha256::digest(&bytes)) != *id
            {
                return Err("原图大小或内容校验失败。".to_string());
            }
            let provenance = path.with_extension("json");
            let source_url = ensure_existing_inside_root(root, &provenance)
                .ok()
                .and_then(|path| fs::read_to_string(path).ok())
                .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok())
                .and_then(|metadata| metadata["sourceUrl"].as_str().map(str::to_owned));
            persist_document_media(root, &destination_media, &bytes, source_url.as_deref())?;
            Ok(())
        };
        copy_image()
            .map_err(|error| format!("无法复制{}的图片（{}）：{error}", reference.location, id))?;
    }
    Ok(pending)
}

#[tauri::command(async)]
pub fn resolve_document_media(
    app: AppHandle,
    document_relative_path: String,
    media_id: String,
) -> Result<String, String> {
    let (path, _) = locate_document_media_file(&app, &document_relative_path, &media_id)?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|error| format!("无法授权读取图片：{error}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn read_document_media_data_url(
    app: AppHandle,
    document_relative_path: String,
    media_id: String,
) -> Result<String, String> {
    let (path, mime_type) = locate_document_media_file(&app, &document_relative_path, &media_id)?;
    let bytes = fs::read(&path).map_err(|error| format!("无法读取图片字节：{error}"))?;
    if bytes.is_empty() || bytes.len() > MAX_DOCUMENT_MEDIA_BYTES {
        return Err("图片超过 10 MB 导出限制。".to_string());
    }
    Ok(format!("data:{mime_type};base64,{}", BASE64.encode(&bytes)))
}

#[tauri::command(async)]
pub fn delete_document(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = require_root(&app)?;
    let relative = validate_markdown_path(&relative_path)?;
    let path = ensure_existing_inside_root(&root, &root.join(&relative))?;
    let relative_string = path_to_relative_string(&relative);
    let indexed_document_id: Option<String> = with_database(&app, |connection| {
        connection
            .query_row(
                "SELECT id FROM maps WHERE relative_path = ?1",
                params![relative_string],
                |row| row.get(0),
            )
            .optional()
            .map_err(db_error)
    })?;
    fs::remove_file(&path).map_err(|error| format!("无法删除思维导图：{error}"))?;
    with_database(&app, |connection| {
        connection
            .execute(
                "DELETE FROM maps WHERE relative_path = ?1",
                params![relative_string],
            )
            .map_err(db_error)?;
        Ok(())
    })?;
    invalidate_library_snapshot_cache(&app);
    if let Some(document_id) = indexed_document_id {
        let asset_owner = Path::new("assets").join(asset_owner_directory_name(&document_id));
        let asset_owner_path = root.join(&asset_owner);
        if asset_owner_path.exists() {
            let asset_owner_path = ensure_existing_inside_root(&root, &asset_owner_path)?;
            if asset_owner_path.is_dir() {
                fs::remove_dir_all(&asset_owner_path)
                    .map_err(|error| format!("思维导图已删除，但无法清理 HTML 资源：{error}"))?;
            }
        }
    }
    remove_empty_parent_directories(&root, Some(&relative));
    Ok(())
}

#[tauri::command(async)]
pub fn create_category(
    app: AppHandle,
    category: String,
    kind: Option<String>,
) -> Result<LibrarySnapshot, String> {
    let root = require_root(&app)?;
    let category = normalize_category(&category)?;
    let kind = kind.as_deref().unwrap_or(KIND_MINDMAP);
    if kind != KIND_DOC && kind != KIND_MINDMAP {
        return Err("未知的分类类型。".to_string());
    }
    let relative = category_path(&category)?;
    let _directory = create_directory_inside_root(&root, &relative)?;
    let mut scopes = read_category_scopes(&root)?;
    let target = if kind == KIND_DOC {
        &mut scopes.document_categories
    } else {
        &mut scopes.mindmap_categories
    };
    if !target.contains(&category) {
        target.push(category);
        write_category_scopes(&root, &scopes)?;
    }
    invalidate_library_snapshot_cache(&app);
    snapshot_for(&app, Some(root))
}

#[tauri::command(async)]
pub fn rename_library_folder(
    app: AppHandle,
    relative_path: String,
    new_name: String,
) -> Result<LibrarySnapshot, String> {
    if relative_path.trim().is_empty() {
        return Err("不能重命名文件库根目录。".to_string());
    }
    let root = require_root(&app)?;
    let normalized_path = normalize_category(&relative_path)?;
    let relative = category_path(&normalized_path)?;
    let source_candidate = root.join(&relative);
    let source_metadata = fs::symlink_metadata(&source_candidate)
        .map_err(|error| format!("无法读取文件夹：{error}"))?;
    if source_metadata.file_type().is_symlink() {
        return Err("不能重命名指向其他位置的符号链接。".to_string());
    }
    if !source_metadata.is_dir() {
        return Err("所选路径不是文件夹，或文件夹已不存在。".to_string());
    }
    let source = ensure_existing_inside_root(&root, &source_candidate)?;
    let new_name = validate_name(&new_name)?;
    let current_name = source
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "无法读取当前文件夹名称。".to_string())?;
    if current_name == new_name {
        return snapshot_for(&app, Some(root));
    }

    let parent = source
        .parent()
        .ok_or_else(|| "无法确定文件夹的上级目录。".to_string())?;
    let destination = parent.join(&new_name);
    match fs::symlink_metadata(&destination) {
        Ok(_) => {
            let existing = destination
                .canonicalize()
                .map_err(|error| format!("无法检查目标文件夹：{error}"))?;
            if existing != source {
                return Err("同级位置已经存在同名文件或文件夹。".to_string());
            }

            // Windows treats case-only destination names as the same path. Use a
            // temporary sibling so names such as `Books` -> `books` still work.
            let temporary = parent.join(format!(".seamind-rename-{}", Uuid::new_v4()));
            fs::rename(&source, &temporary)
                .map_err(|error| format!("无法重命名文件夹：{error}"))?;
            if let Err(error) = fs::rename(&temporary, &destination) {
                if let Err(rollback_error) = fs::rename(&temporary, &source) {
                    return Err(format!(
                        "重命名失败：{error}；恢复原文件夹也失败：{rollback_error}"
                    ));
                }
                return Err(format!("无法重命名文件夹：{error}"));
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::rename(&source, &destination)
                .map_err(|error| format!("无法重命名文件夹：{error}"))?;
        }
        Err(error) => return Err(format!("无法检查目标文件夹：{error}")),
    }

    let mut scopes = read_category_scopes(&root)?;
    let old_prefix = format!("{normalized_path}/");
    let new_path = path_to_relative_string(
        destination
            .strip_prefix(&root)
            .map_err(|_| "分类目录超出了文件库位置。")?,
    );
    for category in scopes
        .document_categories
        .iter_mut()
        .chain(scopes.mindmap_categories.iter_mut())
    {
        if category == &normalized_path {
            *category = new_path.clone();
        } else if category.starts_with(&old_prefix) {
            *category = format!("{new_path}/{}", &category[old_prefix.len()..]);
        }
    }
    write_category_scopes(&root, &scopes)?;
    invalidate_library_snapshot_cache(&app);
    snapshot_for(&app, Some(root))
}

#[tauri::command(async)]
pub fn rebuild_library_index(app: AppHandle) -> Result<LibrarySnapshot, String> {
    invalidate_library_snapshot_cache(&app);
    let root = configured_root(&app)?;
    let generation = app
        .try_state::<WatcherState>()
        .map(|s| s.current_generation())
        .unwrap_or(0);
    let snapshot = snapshot_for(&app, root.clone())?;
    if let Some(root_path) = root {
        if let Some(state) = app.try_state::<WatcherState>() {
            state.put_cached(root_path, generation, snapshot.clone());
        }
    }
    Ok(snapshot)
}

fn start_library_watcher(app: &AppHandle, root: &Path) -> Result<(), String> {
    let state = app.state::<WatcherState>();
    if let Ok(watched) = state.watched_root.lock() {
        if watched.as_deref() == Some(root) {
            if let Ok(w) = state.watcher.lock() {
                if w.is_some() {
                    return Ok(());
                }
            }
        }
    }

    let (sender, receiver) = mpsc::channel::<()>();
    let gen_counter = Arc::clone(&state.generation);
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if event.is_ok() {
            gen_counter.fetch_add(1, Ordering::SeqCst);
            let _ = sender.send(());
        }
    })
    .map_err(|error| format!("无法监控文件库变化：{error}"))?;
    watcher
        .watch(root, notify::RecursiveMode::Recursive)
        .map_err(|error| format!("无法监控文件库目录：{error}"))?;

    let previous = state
        .watcher
        .lock()
        .map_err(|_| "文件库监控状态异常。".to_string())?
        .replace(watcher);
    if let Ok(mut watched) = state.watched_root.lock() {
        *watched = Some(root.to_path_buf());
    }
    drop(previous);

    let app = app.clone();
    let root = root.to_path_buf();
    thread::spawn(move || {
        while receiver.recv().is_ok() {
            loop {
                match receiver.recv_timeout(Duration::from_millis(450)) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            if configured_root(&app).ok().flatten().as_deref() != Some(root.as_path()) {
                continue;
            }
            let generation = app
                .try_state::<WatcherState>()
                .map(|s| s.current_generation())
                .unwrap_or(0);
            if let Ok(snapshot) = snapshot_for(&app, Some(root.clone())) {
                if configured_root(&app).ok().flatten().as_deref() == Some(root.as_path()) {
                    if let Some(state) = app.try_state::<WatcherState>() {
                        state.put_cached(root.clone(), generation, snapshot.clone());
                    }
                    let _ = app.emit("library-changed", snapshot);
                }
            }
        }
    });
    Ok(())
}

fn snapshot_for(app: &AppHandle, root: Option<PathBuf>) -> Result<LibrarySnapshot, String> {
    let Some(root) = root else {
        return Ok(LibrarySnapshot {
            root_path: None,
            documents: Vec::new(),
            books: Vec::new(),
            pdf_books: Vec::new(),
            plantuml_files: Vec::new(),
            text_documents: Vec::new(),
            categories: Vec::new(),
            document_categories: Vec::new(),
            mindmap_categories: Vec::new(),
            graph_files: BTreeMap::new(),
        });
    };
    fs::create_dir_all(&root).map_err(|error| format!("无法访问文件库目录：{error}"))?;
    let (documents, books, pdf_books, plantuml_files, text_documents, categories, graph_files) =
        scan_library(&root)?;
    let scopes = read_category_scopes(&root)?;
    let (document_categories, mindmap_categories) = scoped_categories(
        &root,
        &documents,
        &plantuml_files,
        &text_documents,
        &categories,
        &scopes,
    );
    replace_index(app, &documents, &root)?;
    Ok(LibrarySnapshot {
        root_path: Some(root.to_string_lossy().into_owned()),
        documents,
        books,
        pdf_books,
        plantuml_files,
        text_documents,
        categories,
        document_categories,
        mindmap_categories,
        graph_files,
    })
}

fn read_category_scopes(root: &Path) -> Result<CategoryScopes, String> {
    match fs::read_to_string(root.join(CATEGORY_SCOPES_FILE)) {
        Ok(content) => {
            serde_json::from_str(&content).map_err(|error| format!("无法读取分类归属信息：{error}"))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(CategoryScopes::default()),
        Err(error) => Err(format!("无法读取分类归属信息：{error}")),
    }
}

fn write_category_scopes(root: &Path, scopes: &CategoryScopes) -> Result<(), String> {
    let content = serde_json::to_vec_pretty(scopes)
        .map_err(|error| format!("无法序列化分类归属信息：{error}"))?;
    write_atomically(&root.join(CATEGORY_SCOPES_FILE), &content)
}

fn include_category(categories: &mut BTreeSet<String>, category: &str) {
    if category.is_empty() {
        return;
    }
    let mut prefix = String::new();
    for segment in category.split('/') {
        if !prefix.is_empty() {
            prefix.push('/');
        }
        prefix.push_str(segment);
        categories.insert(prefix.clone());
    }
}

fn scoped_categories(
    root: &Path,
    documents: &[MapDocument],
    plantuml_files: &[PlantUmlDocument],
    text_documents: &[TextDocument],
    categories: &[String],
    scopes: &CategoryScopes,
) -> (Vec<String>, Vec<String>) {
    let existing = categories.iter().cloned().collect::<HashSet<_>>();
    let mut doc = BTreeSet::new();
    let mut map = BTreeSet::new();
    for document in documents {
        include_category(
            if document.kind == KIND_DOC {
                &mut doc
            } else {
                &mut map
            },
            &document.category,
        );
    }
    for file in plantuml_files {
        include_category(&mut map, &file.category);
    }
    for file in text_documents {
        include_category(&mut map, &file.category);
    }
    for category in &scopes.document_categories {
        if existing.contains(category) {
            include_category(&mut doc, category);
        }
    }
    for category in &scopes.mindmap_categories {
        if existing.contains(category) {
            include_category(&mut map, category);
        }
    }
    // Legacy empty folders used to belong to the mind-map library. Resource-only
    // directories are omitted, while an actual Markdown document under assets stays visible.
    for category in categories {
        if doc.contains(category) || map.contains(category) {
            continue;
        }
        if fs::read_dir(root.join(category)).is_ok_and(|mut entries| entries.next().is_none()) {
            include_category(&mut map, category);
        }
    }
    (doc.into_iter().collect(), map.into_iter().collect())
}

fn configured_root(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let settings = read_settings(app)?;
    if let Some(path) = settings.root_path {
        let root = PathBuf::from(path);
        if !root.is_dir() {
            return Err(format!(
                "找不到已配置的文件库目录：{}。请重新选择文件库位置。",
                root.display()
            ));
        }
        return root
            .canonicalize()
            .map(Some)
            .map_err(|error| format!("无法读取文件库目录：{error}"));
    }
    let documents = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .map_err(|error| format!("无法确定文件库默认位置：{error}"))?;
    let root = documents.join("Markmap Library");
    fs::create_dir_all(&root).map_err(|error| format!("无法创建默认文件库：{error}"))?;
    let root = root
        .canonicalize()
        .map_err(|error| format!("无法读取默认文件库：{error}"))?;
    write_settings(
        app,
        &LibrarySettings {
            root_path: Some(root.to_string_lossy().into_owned()),
        },
    )?;
    Ok(Some(root))
}

pub(crate) fn require_root(app: &AppHandle) -> Result<PathBuf, String> {
    configured_root(app)?.ok_or_else(|| "请先设置文件库目录。".to_string())
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("无法定位应用设置目录：{error}"))?;
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建应用设置目录：{error}"))?;
    Ok(directory.join(SETTINGS_FILE))
}

fn read_settings(app: &AppHandle) -> Result<LibrarySettings, String> {
    let path = settings_path(app)?;
    if !path.exists() {
        return Ok(LibrarySettings::default());
    }
    let text = fs::read_to_string(path).map_err(|error| format!("无法读取文件库设置：{error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("文件库设置格式无效：{error}"))
}

fn write_settings(app: &AppHandle, settings: &LibrarySettings) -> Result<(), String> {
    let path = settings_path(app)?;
    let contents = serde_json::to_vec_pretty(settings).map_err(|error| error.to_string())?;
    write_atomically(&path, &contents)
}

fn database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("无法定位 SQLite 数据目录：{error}"))?;
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建 SQLite 数据目录：{error}"))?;
    Ok(directory.join(DATABASE_FILE))
}

fn history_database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("无法定位历史版本数据库目录：{error}"))?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("无法创建历史版本数据库目录：{error}"))?;
    Ok(directory.join(HISTORY_DATABASE_FILE))
}

fn with_history_database<T, F>(app: &AppHandle, op: F) -> Result<T, String>
where
    F: FnOnce(&Connection) -> Result<T, String>,
{
    let path = history_database_path(app)?;
    crate::sqlite_pool::with_pooled_connection(&path, prepare_history_database, op)
}

fn prepare_history_database(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;",
        )
        .map_err(history_db_error)?;
    let version: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(history_db_error)?;
    if version > 1 {
        return Err(format!(
            "Unsupported document history database version: {version}"
        ));
    }
    if version == 1 {
        return Ok(());
    }
    let transaction = Transaction::new_unchecked(connection, TransactionBehavior::Immediate)
        .map_err(history_db_error)?;
    let current_version: i64 = transaction
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(history_db_error)?;
    if current_version > 1 {
        return Err(format!(
            "Unsupported document history database version: {current_version}"
        ));
    }
    if current_version == 0 {
        transaction
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS document_versions (
                 version_id TEXT PRIMARY KEY NOT NULL,
                 document_id TEXT NOT NULL,
                 relative_path TEXT NOT NULL,
                 title TEXT NOT NULL,
                 category TEXT NOT NULL,
                 map_type TEXT NOT NULL,
                 tags TEXT NOT NULL,
                 source TEXT NOT NULL,
                 created_at INTEGER NOT NULL,
                 markdown TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_document_versions_recent
                 ON document_versions(document_id, created_at DESC);",
            )
            .map_err(history_db_error)?;
        transaction
            .pragma_update(None, "user_version", 1)
            .map_err(history_db_error)?;
    }
    transaction.commit().map_err(history_db_error)
}

fn record_document_version(
    app: &AppHandle,
    document: &MapDocument,
    markdown: &str,
    source: &str,
) -> Result<(), String> {
    let tags = serde_json::to_string(&document.tags).map_err(|error| error.to_string())?;
    let now = timestamp_now();
    with_history_database(app, |connection| {
        let latest = connection
            .query_row(
                "SELECT version_id, source, created_at, relative_path, title, category,
                        map_type, tags, markdown
                 FROM document_versions
                 WHERE document_id = ?1
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT 1",
                params![document.id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, u64>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, String>(7)?,
                        row.get::<_, String>(8)?,
                    ))
                },
            )
            .optional()
            .map_err(history_db_error)?;

        if let Some((
            version_id,
            latest_source,
            created_at,
            relative_path,
            title,
            category,
            map_type,
            latest_tags,
            latest_markdown,
        )) = latest
        {
            let unchanged = relative_path == document.relative_path
                && title == document.title
                && category == document.category
                && map_type == document.map_type
                && latest_tags == tags
                && latest_markdown == markdown;
            if source != "restore" && unchanged {
                return Ok(());
            }
            if source == "autosave"
                && latest_source == "autosave"
                && now.saturating_sub(created_at) <= 45
            {
                connection
                    .execute(
                        "UPDATE document_versions
                         SET relative_path = ?2, title = ?3, category = ?4, map_type = ?5,
                             tags = ?6, source = ?7, markdown = ?8
                         WHERE version_id = ?1",
                        params![
                            version_id,
                            document.relative_path,
                            document.title,
                            document.category,
                            document.map_type,
                            tags,
                            source,
                            markdown,
                        ],
                    )
                    .map_err(history_db_error)?;
                return Ok(());
            }
        }

        let version_id = Uuid::new_v4().to_string();
        connection
            .execute(
                "INSERT INTO document_versions
                 (version_id, document_id, relative_path, title, category, map_type,
                  tags, source, created_at, markdown)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    version_id,
                    document.id,
                    document.relative_path,
                    document.title,
                    document.category,
                    document.map_type,
                    tags,
                    source,
                    now,
                    markdown,
                ],
            )
            .map_err(history_db_error)?;
        connection
            .execute(
                "DELETE FROM document_versions
                 WHERE document_id = ?1 AND version_id NOT IN (
                     SELECT version_id FROM document_versions
                     WHERE document_id = ?1
                     ORDER BY created_at DESC, rowid DESC LIMIT 100
                 )",
                params![document.id],
            )
            .map_err(history_db_error)?;
        Ok(())
    })
}

fn with_database<T, F>(app: &AppHandle, op: F) -> Result<T, String>
where
    F: FnOnce(&Connection) -> Result<T, String>,
{
    let path = database_path(app)?;
    crate::sqlite_pool::with_pooled_connection(&path, prepare_database, op)
}

fn prepare_database(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;",
        )
        .map_err(db_error)?;
    let version: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(db_error)?;
    if version > 2 {
        return Err(format!(
            "Unsupported library index database version: {version}"
        ));
    }
    if version == 2 {
        return Ok(());
    }
    let transaction =
        Transaction::new_unchecked(connection, TransactionBehavior::Immediate).map_err(db_error)?;
    let current_version: i64 = transaction
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(db_error)?;
    if current_version > 2 {
        return Err(format!("Unsupported library index database version: {current_version}"));
    }
    if current_version == 0 {
        transaction
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS maps (
                 id TEXT PRIMARY KEY NOT NULL,
                 relative_path TEXT NOT NULL UNIQUE,
                 title TEXT NOT NULL,
                 category TEXT NOT NULL,
                 map_type TEXT NOT NULL,
                 tags TEXT NOT NULL,
                 content TEXT NOT NULL,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_maps_updated ON maps(updated_at DESC);
             CREATE INDEX IF NOT EXISTS idx_maps_category ON maps(category);
             CREATE INDEX IF NOT EXISTS idx_maps_type ON maps(map_type);",
            )
            .map_err(db_error)?;
        ensure_maps_kind_column(&transaction)?;
        ensure_maps_origin_columns(&transaction)?;
        transaction
            .execute(
                "CREATE INDEX IF NOT EXISTS idx_maps_kind_category_updated ON maps(kind, category, updated_at DESC)",
                [],
            )
            .map_err(db_error)?;
    }
    if current_version < 2 {
        ensure_daily_writes_table(&transaction)?;
        transaction
            .pragma_update(None, "user_version", 2)
            .map_err(db_error)?;
    }
    transaction.commit().map_err(db_error)
}

fn ensure_daily_writes_table(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS knowledge_daily_doc_writes (
                date_key TEXT NOT NULL,
                document_id TEXT NOT NULL,
                action TEXT NOT NULL,
                kind TEXT NOT NULL,
                origin TEXT NOT NULL,
                char_delta INTEGER NOT NULL DEFAULT 0,
                first_write_at INTEGER NOT NULL,
                last_write_at INTEGER NOT NULL,
                last_title TEXT NOT NULL,
                last_relative_path TEXT NOT NULL,
                PRIMARY KEY (date_key, document_id)
            );
            CREATE INDEX IF NOT EXISTS idx_knowledge_daily_writes_date
                ON knowledge_daily_doc_writes(date_key);",
        )
        .map_err(db_error)
}

fn ensure_maps_origin_columns(connection: &Connection) -> Result<(), String> {
    let mut statement = connection
        .prepare("PRAGMA table_info(maps)")
        .map_err(db_error)?;
    let names: HashSet<String> = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(db_error)?
        .collect::<Result<_, _>>()
        .map_err(db_error)?;
    drop(statement);
    if !names.contains("origin") {
        connection
            .execute(
                "ALTER TABLE maps ADD COLUMN origin TEXT NOT NULL DEFAULT 'unknown'",
                [],
            )
            .map_err(db_error)?;
    }
    if !names.contains("source_ref") {
        connection
            .execute("ALTER TABLE maps ADD COLUMN source_ref TEXT", [])
            .map_err(db_error)?;
    }
    Ok(())
}

/// Indexes written before documents existed have no `kind` column. The index is rebuilt from the
/// files on every scan, so the default only has to hold until then.
fn ensure_maps_kind_column(connection: &Connection) -> Result<(), String> {
    let mut statement = connection
        .prepare("PRAGMA table_info(maps)")
        .map_err(db_error)?;
    let names: HashSet<String> = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(db_error)?
        .collect::<Result<_, _>>()
        .map_err(db_error)?;
    drop(statement);
    if !names.contains("kind") {
        connection
            .execute(
                "ALTER TABLE maps ADD COLUMN kind TEXT NOT NULL DEFAULT 'mindmap'",
                [],
            )
            .map_err(db_error)?;
    }
    Ok(())
}

fn replace_index(app: &AppHandle, documents: &[MapDocument], root: &Path) -> Result<(), String> {
    with_database(app, |connection| {
        let transaction = connection.unchecked_transaction().map_err(db_error)?;
        transaction
            .execute("DELETE FROM maps", [])
            .map_err(db_error)?;
        for document in documents {
            let path = root.join(validate_markdown_path(&document.relative_path)?);
            let raw = fs::read_to_string(path)
                .map_err(|error| format!("重建索引时无法读取文件：{error}"))?;
            upsert_with_connection(&transaction, document, strip_metadata(&raw))?;
        }
        transaction.commit().map_err(db_error)
    })
}

fn upsert_with_connection(
    connection: &Connection,
    document: &MapDocument,
    markdown: &str,
) -> Result<(), String> {
    let tags = serde_json::to_string(&document.tags).map_err(|error| error.to_string())?;
    let source_ref = document
        .source_ref
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT INTO maps (id, relative_path, title, category, map_type, tags, content, created_at, updated_at, kind, origin, source_ref)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
               relative_path = excluded.relative_path,
               title = excluded.title,
               category = excluded.category,
               map_type = excluded.map_type,
               tags = excluded.tags,
               content = excluded.content,
               updated_at = excluded.updated_at,
               kind = excluded.kind,
               origin = excluded.origin,
               source_ref = excluded.source_ref",
            params![
                document.id,
                document.relative_path,
                document.title,
                document.category,
                document.map_type,
                tags,
                markdown,
                document.created_at,
                document.updated_at,
                document.kind,
                document.origin,
                source_ref,
            ],
        )
        .map_err(db_error)?;
    Ok(())
}

type ScannedLibrary = (
    Vec<MapDocument>,
    Vec<EpubBookDocument>,
    Vec<PdfBookDocument>,
    Vec<PlantUmlDocument>,
    Vec<TextDocument>,
    Vec<String>,
    BTreeMap<String, GraphLibraryFile>,
);

fn scan_library(root: &Path) -> Result<ScannedLibrary, String> {
    let mut documents = Vec::new();
    let mut books = Vec::new();
    let mut pdf_books = Vec::new();
    let mut plantuml_files = Vec::new();
    let mut text_documents = Vec::new();
    let mut categories = Vec::new();
    let mut graph_files = BTreeMap::new();
    scan_directory(
        root,
        root,
        &mut documents,
        &mut books,
        &mut pdf_books,
        &mut plantuml_files,
        &mut text_documents,
        &mut categories,
        &mut graph_files,
    )?;
    let mut ids = HashSet::new();
    for document in &mut documents {
        if ids.insert(document.id.clone()) {
            continue;
        }
        let base = legacy_id(&document.relative_path);
        let mut candidate = base.clone();
        let mut suffix = 2;
        while !ids.insert(candidate.clone()) {
            candidate = format!("{base}:{suffix}");
            suffix += 1;
        }
        document.id = candidate;
    }
    documents.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    books.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    pdf_books.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    plantuml_files.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    text_documents.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    categories.sort_by_key(|category| category.to_lowercase());
    categories.dedup();
    Ok((documents, books, pdf_books, plantuml_files, text_documents, categories, graph_files))
}

fn scan_directory(
    root: &Path,
    directory: &Path,
    documents: &mut Vec<MapDocument>,
    books: &mut Vec<EpubBookDocument>,
    pdf_books: &mut Vec<PdfBookDocument>,
    plantuml_files: &mut Vec<PlantUmlDocument>,
    text_documents: &mut Vec<TextDocument>,
    categories: &mut Vec<String>,
    graph_files: &mut BTreeMap<String, GraphLibraryFile>,
) -> Result<(), String> {
    let entries = fs::read_dir(directory).map_err(|error| format!("无法读取文件库：{error}"))?;
    for entry in entries {
        let entry = entry.map_err(|error| format!("无法读取文件库项目：{error}"))?;
        let file_type = entry
            .file_type()
            .map_err(|error| format!("无法读取文件属性：{error}"))?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        if file_type.is_file()
            && !path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
        {
            if let Ok(relative) = path.strip_prefix(root) {
                graph_files.insert(path_to_relative_string(relative), GraphLibraryFile {
                    modified_at: modified_timestamp(&path),
                    content_revision: None,
                });
            }
        }
        if file_type.is_dir() {
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "分类目录超出了文件库位置。".to_string())?;
            let category = path_to_relative_string(relative);
            categories.push(category);
            scan_directory(
                root,
                &path,
                documents,
                books,
                pdf_books,
                plantuml_files,
                text_documents,
                categories,
                graph_files,
            )?;
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
        {
            if documents.len() >= MAX_DOCUMENTS {
                return Err(format!(
                    "文件库超过 {} 个 Markdown 文件，已停止索引。",
                    MAX_DOCUMENTS
                ));
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "思维导图文件超出了文件库位置。".to_string())?;
            let relative_path = path_to_relative_string(relative);
            let content = fs::read_to_string(&path)
                .map_err(|error| format!("无法读取思维导图 {relative_path}：{error}"))?;
            if content.len() > MAX_DOCUMENT_BYTES {
                continue;
            }
            let category = category_from_relative(relative);
            let metadata = metadata_from_markdown(&content);
            let fallback_title = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("未命名思维导图")
                .to_string();
            let modified = modified_timestamp(&path);
            graph_files.insert(relative_path.clone(), GraphLibraryFile {
                modified_at: modified,
                content_revision: Some(format!("{:x}", Sha256::digest(content.as_bytes()))),
            });
            let fallback_map_type = default_map_type(&category);
            let tags = metadata
                .as_ref()
                .map(|meta| meta.tags.clone())
                .unwrap_or_default();
            let created_at = metadata
                .as_ref()
                .map(|meta| meta.created_at)
                .unwrap_or(modified);
            let updated_at =
                modified.max(metadata.as_ref().map(|meta| meta.updated_at).unwrap_or(0));
            documents.push(MapDocument {
                id: metadata
                    .as_ref()
                    .map(|meta| meta.id.clone())
                    .filter(|id| !id.is_empty())
                    .unwrap_or_else(|| legacy_id(&relative_path)),
                relative_path,
                title: metadata
                    .as_ref()
                    .map(|meta| meta.title.clone())
                    .filter(|title| !title.is_empty())
                    .unwrap_or_else(|| first_heading(&content).unwrap_or(fallback_title)),
                category: category.clone(),
                map_type: metadata
                    .as_ref()
                    .map(|meta| meta.map_type.clone())
                    .filter(|value| !value.is_empty())
                    .unwrap_or(fallback_map_type),
                tags,
                created_at,
                updated_at,
                kind: document_kind(metadata.as_ref()),
                origin: document_origin(metadata.as_ref()),
                source_ref: metadata.as_ref().and_then(|meta| meta.source_ref.clone()),
            });
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(is_mermaid_extension)
        {
            if text_documents.len() >= MAX_TEXT_DOCUMENTS {
                return Err(format!(
                    "文件库超过 {} 个图表文件，已停止索引。",
                    MAX_TEXT_DOCUMENTS
                ));
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "图表文件超出了文件库位置。".to_string())?;
            let file_size = entry
                .metadata()
                .map_err(|error| format!("无法读取图表文件属性：{error}"))?
                .len();
            text_documents.push(text_document_from_file(&path, relative, file_size));
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("epub"))
        {
            if books.len() >= MAX_EPUB_BOOKS {
                return Err(format!(
                    "文件库超过 {} 本 EPUB 电子书，已停止索引。",
                    MAX_EPUB_BOOKS
                ));
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "EPUB 文件超出了文件库位置。".to_string())?;
            let relative_path = path_to_relative_string(relative);
            let title = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("未命名电子书")
                .to_string();
            let file_size = entry
                .metadata()
                .map_err(|error| format!("无法读取 EPUB 文件属性：{error}"))?
                .len();
            books.push(EpubBookDocument {
                relative_path,
                title,
                category: category_from_relative(relative),
                file_size,
                updated_at: modified_timestamp(&path),
            });
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
            && path.strip_prefix(root).is_ok_and(|relative| relative.starts_with("books"))
        {
            if pdf_books.len() >= MAX_PDF_BOOKS {
                return Err(format!(
                    "文件库超过 {} 本 PDF 电子书，已停止索引。",
                    MAX_PDF_BOOKS
                ));
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "PDF 文件超出了文件库位置。".to_string())?;
            let file_size = entry
                .metadata()
                .map_err(|error| format!("无法读取 PDF 文件属性：{error}"))?
                .len();
            pdf_books.push(PdfBookDocument {
                relative_path: path_to_relative_string(relative),
                title: path
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("未命名 PDF")
                    .to_string(),
                category: category_from_relative(relative),
                file_size,
                updated_at: modified_timestamp(&path),
            });
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("puml"))
        {
            if plantuml_files.len() >= MAX_PLANTUML_FILES {
                return Err(format!(
                    "文件库超过 {} 个 PUML 文件，已停止索引。",
                    MAX_PLANTUML_FILES
                ));
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|_| "PUML 文件超出了文件库位置。".to_string())?;
            let relative_path = path_to_relative_string(relative);
            let metadata = entry
                .metadata()
                .map_err(|error| format!("无法读取 PUML 文件属性：{error}"))?;
            plantuml_files.push(PlantUmlDocument {
                relative_path,
                title: path
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("未命名 PUML 图表")
                    .to_string(),
                category: category_from_relative(relative),
                file_size: metadata.len(),
                updated_at: modified_timestamp(&path),
            });
        }
    }
    Ok(())
}

fn metadata_from_markdown(markdown: &str) -> Option<DocumentMetadata> {
    let first_line = markdown
        .trim_start_matches('\u{feff}')
        .lines()
        .next()?
        .trim();
    let json = first_line.strip_prefix(META_PREFIX)?.strip_suffix(" -->")?;
    serde_json::from_str(json).ok()
}

fn strip_metadata(markdown: &str) -> &str {
    let normalized = markdown.trim_start_matches('\u{feff}');
    let Some((first_line, remaining)) = normalized.split_once('\n') else {
        return normalized;
    };
    if first_line.trim().starts_with(META_PREFIX) {
        remaining.trim_start_matches('\n')
    } else {
        normalized
    }
}

fn first_heading(markdown: &str) -> Option<String> {
    markdown.lines().find_map(|line| {
        let trimmed = line.trim();
        trimmed
            .strip_prefix("# ")
            .or_else(|| trimmed.strip_prefix("## "))
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    })
}

fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut normalized: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag.trim();
        if !tag.is_empty()
            && !normalized
                .iter()
                .any(|existing| existing.eq_ignore_ascii_case(tag))
        {
            normalized.push(tag.chars().take(40).collect());
        }
        if normalized.len() == 20 {
            break;
        }
    }
    normalized
}

fn normalize_category(value: &str) -> Result<String, String> {
    let normalized = value.trim().replace('\\', "/");
    if normalized.is_empty() {
        return Ok("未分类".to_string());
    }
    let segments = normalized.split('/').collect::<Vec<_>>();
    if segments.len() > 16 {
        return Err("分类目录最多支持 16 层。".to_string());
    }
    let mut normalized_segments = Vec::with_capacity(segments.len());
    for segment in segments {
        if segment.trim().is_empty() || segment.trim() == "." || segment.trim() == ".." {
            return Err("分类名称中含有无效目录。".to_string());
        }
        normalized_segments.push(validate_name(segment)?);
    }
    Ok(normalized_segments.join("/"))
}

fn category_path(category: &str) -> Result<PathBuf, String> {
    let normalized = normalize_category(category)?;
    let mut path = PathBuf::new();
    for segment in normalized.split('/') {
        path.push(validate_name(segment)?);
    }
    Ok(path)
}

pub(crate) fn safe_file_stem(title: &str) -> Result<String, String> {
    let mut result = String::new();
    let mut previous_space = false;
    for ch in title.trim().chars() {
        let replace =
            matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control();
        let value = if replace { ' ' } else { ch };
        if value.is_whitespace() {
            if !previous_space {
                result.push(' ');
            }
            previous_space = true;
        } else {
            result.push(value);
            previous_space = false;
        }
    }
    let result = result.trim().trim_end_matches('.').trim_end().to_string();
    validate_name(&result)
}

fn validate_name(value: &str) -> Result<String, String> {
    let value = value.trim().trim_end_matches('.').trim_end();
    if value.is_empty()
        || value.chars().any(|ch| {
            matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control()
        })
    {
        return Err("文件名或分类名含有 Windows 不支持的字符。".to_string());
    }
    let stem = value
        .split('.')
        .next()
        .unwrap_or(value)
        .to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
    {
        return Err("该名称是 Windows 保留设备名，请换一个名称。".to_string());
    }
    Ok(value.to_string())
}

#[derive(Default)]
struct HtmlBundleCopyState {
    files: usize,
    total_bytes: u64,
    entry_copied: bool,
}

fn asset_owner_directory_name(document_id: &str) -> String {
    Uuid::new_v5(&Uuid::NAMESPACE_OID, document_id.as_bytes()).to_string()
}

fn validate_html_entry_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("HTML 入口文件路径无效。".to_string());
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| "HTML 入口文件路径包含无效字符。".to_string())?;
                validate_name(name)?;
            }
            _ => return Err("HTML 入口文件不能离开资源文件夹。".to_string()),
        }
    }
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("html") || extension.eq_ignore_ascii_case("htm")
        })
    {
        return Err("HTML 入口文件必须是 .html 或 .htm。".to_string());
    }
    Ok(path.to_path_buf())
}

fn copy_html_bundle_directory(
    source_root: &Path,
    source_directory: &Path,
    destination_relative: &Path,
    root: &Path,
    entry_relative: &Path,
    state: &mut HtmlBundleCopyState,
) -> Result<(), String> {
    let entries = fs::read_dir(source_directory)
        .map_err(|error| format!("无法读取 HTML 资源目录：{error}"))?;
    for entry in entries {
        let entry = entry.map_err(|error| format!("无法读取 HTML 资源目录：{error}"))?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "HTML 资源目录包含无效文件名。".to_string())?;
        let extension = Path::new(&name)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        if name.eq_ignore_ascii_case(".git")
            || name.eq_ignore_ascii_case("node_modules")
            || name.eq_ignore_ascii_case(".env")
            || name.to_ascii_lowercase().starts_with(".env.")
            || ["pem", "key", "p12", "pfx", "jks"]
                .iter()
                .any(|sensitive_extension| extension.eq_ignore_ascii_case(sensitive_extension))
        {
            continue;
        }
        validate_name(&name)?;
        let source_path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|error| format!("无法读取 HTML 资源类型：{error}"))?;
        if file_type.is_symlink() {
            return Err("HTML 资源包不能包含符号链接。".to_string());
        }
        let relative_path = source_path
            .strip_prefix(source_root)
            .map_err(|_| "HTML 资源路径超出所选文件夹。".to_string())?;
        let destination_path = destination_relative.join(relative_path);

        if file_type.is_dir() {
            create_directory_inside_root(root, &destination_path)?;
            copy_html_bundle_directory(
                source_root,
                &source_path,
                destination_relative,
                root,
                entry_relative,
                state,
            )?;
            continue;
        }
        if !file_type.is_file() {
            return Err("HTML 资源包只能包含普通文件和文件夹。".to_string());
        }

        let metadata = entry
            .metadata()
            .map_err(|error| format!("无法读取 HTML 资源信息：{error}"))?;
        let file_bytes = metadata.len();
        if file_bytes > MAX_HTML_ASSET_FILE_BYTES {
            return Err("HTML 资源包中的单个文件不能超过 20 MB。".to_string());
        }
        state.files += 1;
        state.total_bytes = state.total_bytes.saturating_add(file_bytes);
        if state.files > MAX_HTML_ASSET_FILES {
            return Err("HTML 资源包最多支持 2,000 个文件。".to_string());
        }
        if state.total_bytes > MAX_HTML_ASSET_BUNDLE_BYTES {
            return Err("HTML 资源包总大小不能超过 50 MB。".to_string());
        }

        let parent = destination_path.parent().unwrap_or_else(|| Path::new(""));
        let destination_directory = create_directory_inside_root(root, parent)?;
        let file_name = destination_path
            .file_name()
            .ok_or_else(|| "HTML 资源文件名无效。".to_string())?;
        let destination_file = destination_directory.join(file_name);
        let content =
            fs::read(&source_path).map_err(|error| format!("无法复制 HTML 资源文件：{error}"))?;
        if relative_path == entry_relative {
            let html = String::from_utf8(content)
                .map_err(|_| "HTML 入口文件必须使用 UTF-8 编码。".to_string())?;
            fs::write(&destination_file, inject_html_preview_csp(&html))
                .map_err(|error| format!("无法保存 HTML 入口文件：{error}"))?;
            state.entry_copied = true;
        } else {
            fs::write(&destination_file, content)
                .map_err(|error| format!("无法复制 HTML 资源文件：{error}"))?;
        }
    }
    Ok(())
}

fn inject_html_preview_csp(html: &str) -> String {
    const CSP_META: &str = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' asset: http://asset.localhost data: blob:; script-src 'self' asset: http://asset.localhost 'unsafe-inline'; style-src 'self' asset: http://asset.localhost 'unsafe-inline'; img-src 'self' asset: http://asset.localhost data: blob:; font-src 'self' asset: http://asset.localhost data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'\">";
    let lower = html.to_ascii_lowercase();
    if let Some(head_start) = lower.find("<head") {
        if let Some(head_end) = html[head_start..].find('>') {
            let insert_at = head_start + head_end + 1;
            return format!("{}{CSP_META}{}", &html[..insert_at], &html[insert_at..]);
        }
    }
    if let Some(html_start) = lower.find("<html") {
        if let Some(html_end) = html[html_start..].find('>') {
            let insert_at = html_start + html_end + 1;
            return format!(
                "{}<head>{CSP_META}</head>{}",
                &html[..insert_at],
                &html[insert_at..]
            );
        }
    }
    format!("<!doctype html><html><head>{CSP_META}</head><body>{html}</body></html>")
}

fn validate_markdown_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("思维导图路径无效。".to_string());
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| "思维导图路径包含无效字符。".to_string())?;
                validate_name(name)?;
            }
            _ => return Err("思维导图路径不能离开文件库目录。".to_string()),
        }
    }
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
    {
        return Err("文件库只支持 Markdown 思维导图文件。".to_string());
    }
    Ok(path.to_path_buf())
}

fn validate_text_document_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("图表文件路径无效。".to_string());
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| "图表文件路径包含无效字符。".to_string())?;
                validate_name(name)?;
            }
            _ => return Err("图表文件路径不能离开文件库目录。".to_string()),
        }
    }
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(is_mermaid_extension)
    {
        return Err("文件库图表必须使用 .mmd 扩展名。".to_string());
    }
    Ok(path.to_path_buf())
}

fn validate_plantuml_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("PUML 文件路径无效。".to_string());
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| "PUML 文件路径包含无效字符。".to_string())?;
                validate_name(name)?;
            }
            _ => return Err("PUML 文件路径不能离开文件库目录。".to_string()),
        }
    }
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("puml"))
    {
        return Err("文件库 PUML 图表必须使用 .puml 扩展名。".to_string());
    }
    Ok(path.to_path_buf())
}

fn validate_epub_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("电子书路径无效。".to_string());
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| "电子书路径包含无效字符。".to_string())?;
                validate_name(name)?;
            }
            _ => return Err("电子书路径不能离开文件库目录。".to_string()),
        }
    }
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("epub"))
    {
        return Err("文件库只支持 EPUB 电子书阅读。".to_string());
    }
    Ok(path.to_path_buf())
}

fn validate_pdf_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("PDF 电子书路径无效。".to_string());
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .ok_or_else(|| "PDF 电子书路径包含无效字符。".to_string())?;
                validate_name(name)?;
            }
            _ => return Err("PDF 电子书路径不能离开文件库目录。".to_string()),
        }
    }
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
    {
        return Err("文件库只支持 PDF 电子书阅读。".to_string());
    }
    Ok(path.to_path_buf())
}

fn pdf_header_is_present(file: &mut fs::File) -> Result<bool, String> {
    let mut prefix = [0_u8; 1024];
    let length = file
        .read(&mut prefix)
        .map_err(|error| format!("无法读取 PDF 文件头：{error}"))?;
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("无法重新读取 PDF：{error}"))?;
    Ok(prefix[..length]
        .windows(5)
        .any(|window| window == b"%PDF-"))
}

fn ensure_existing_inside_root(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("无法读取文件库根目录：{error}"))?;
    let canonical_path = path
        .canonicalize()
        .map_err(|error| format!("找不到思维导图文件：{error}"))?;
    if !canonical_path.starts_with(&canonical_root) {
        return Err("思维导图文件不能离开文件库目录。".to_string());
    }
    Ok(canonical_path)
}

fn create_directory_inside_root(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("无法读取文件库根目录：{error}"))?;
    let mut current = canonical_root.clone();
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err("分类目录不能离开文件库位置。".to_string());
        };
        let name = name
            .to_str()
            .ok_or_else(|| "分类目录包含无效字符。".to_string())?;
        validate_name(name)?;
        current.push(name);
        match fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if !metadata.is_dir() {
                    return Err("分类路径中存在同名文件。".to_string());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&current).map_err(|error| format!("无法创建分类文件夹：{error}"))?;
            }
            Err(error) => return Err(format!("无法读取分类目录：{error}")),
        }
        let canonical = current
            .canonicalize()
            .map_err(|error| format!("无法解析分类目录：{error}"))?;
        if !canonical.starts_with(&canonical_root) {
            return Err("分类目录不能离开文件库位置。".to_string());
        }
        current = canonical;
    }
    Ok(current)
}

fn unique_path(root: &Path, requested: PathBuf) -> Result<PathBuf, String> {
    if !root.join(&requested).exists() {
        return Ok(requested);
    }
    let parent = requested.parent().unwrap_or_else(|| Path::new(""));
    let stem = requested
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("思维导图");
    let extension = requested
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("md");
    for number in 2..=9_999 {
        let candidate = parent.join(format!("{stem} ({number}).{extension}"));
        if !root.join(&candidate).exists() {
            return Ok(candidate);
        }
    }
    Err("同名思维导图过多，无法生成新文件名。".to_string())
}

fn write_atomically(path: &Path, contents: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "文件没有有效的父目录。".to_string())?;
    fs::create_dir_all(parent).map_err(|error| format!("无法创建文件夹：{error}"))?;
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("document.md");
    let token = Uuid::new_v4().simple().to_string();
    let temporary = parent.join(format!(".{file_name}.{token}.tmp"));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|error| format!("无法创建临时保存文件：{error}"))?;
    if let Err(error) = file.write_all(contents).and_then(|_| file.sync_all()) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("无法写入思维导图：{error}"));
    }
    drop(file);

    if path.exists() {
        let backup = parent.join(format!(".{file_name}.{token}.bak"));
        fs::rename(path, &backup).map_err(|error| {
            let _ = fs::remove_file(&temporary);
            format!("无法安全替换旧文件：{error}")
        })?;
        if let Err(error) = fs::rename(&temporary, path) {
            let _ = fs::rename(&backup, path);
            let _ = fs::remove_file(&temporary);
            return Err(format!("无法完成文件保存：{error}"));
        }
        let _ = fs::remove_file(backup);
    } else if let Err(error) = fs::rename(&temporary, path) {
        let _ = fs::remove_file(&temporary);
        return Err(format!("无法完成文件保存：{error}"));
    }
    Ok(())
}

pub(crate) fn path_to_relative_string(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(value) => Some(value.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn category_from_relative(relative: &Path) -> String {
    let parent = relative.parent().unwrap_or_else(|| Path::new(""));
    path_to_relative_string(parent)
}

fn default_map_type(category: &str) -> String {
    category
        .rsplit('/')
        .next()
        .filter(|value| !value.is_empty())
        .unwrap_or("通用")
        .to_string()
}

fn timestamp_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

fn modified_timestamp(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or_else(timestamp_now)
}

fn legacy_id(relative_path: &str) -> String {
    format!("legacy:{relative_path}")
}

fn remove_empty_parent_directories(root: &Path, relative: Option<&Path>) {
    let Some(relative) = relative else { return };
    let Some(mut directory) = root.join(relative).parent().map(Path::to_path_buf) else {
        return;
    };
    while directory != root && directory.starts_with(root) {
        match fs::remove_dir(&directory) {
            Ok(()) => {
                let Some(parent) = directory.parent().map(Path::to_path_buf) else {
                    break;
                };
                directory = parent;
            }
            Err(_) => break,
        }
    }
}

#[tauri::command(async)]
pub fn knowledge_writing_heatmap(
    app: AppHandle,
    from_date: Option<String>,
    to_date: Option<String>,
    kind_filter: Option<String>,
    origin_filter: Option<String>,
) -> Result<KnowledgeHeatmapSummary, String> {
    with_database(&app, |connection| {
        let _ = with_history_database(&app, |history_conn| {
            backfill_daily_writes_with_connections(connection, Some(history_conn))
        });
        query_heatmap_with_connection(
            connection,
            from_date.as_deref(),
            to_date.as_deref(),
            kind_filter.as_deref(),
            origin_filter.as_deref(),
        )
    })
}

#[tauri::command(async)]
pub fn knowledge_writing_day_detail(
    app: AppHandle,
    date: String,
    kind_filter: Option<String>,
    origin_filter: Option<String>,
) -> Result<Vec<KnowledgeHeatmapDayEntry>, String> {
    with_database(&app, |connection| {
        let _ = with_history_database(&app, |history_conn| {
            backfill_daily_writes_with_connections(connection, Some(history_conn))
        });
        query_day_detail_with_connection(
            connection,
            &date,
            kind_filter.as_deref(),
            origin_filter.as_deref(),
        )
    })
}

fn local_date_key_from_timestamp(timestamp_secs: u64) -> String {
    let secs = i64::try_from(timestamp_secs).unwrap_or(0);
    Local
        .timestamp_opt(secs, 0)
        .single()
        .unwrap_or_else(Local::now)
        .format("%Y-%m-%d")
        .to_string()
}

fn record_daily_write_with_connection(
    connection: &Connection,
    document: &MapDocument,
    action: &str,
    char_delta: i64,
    timestamp_secs: u64,
    date_key: &str,
) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO knowledge_daily_doc_writes (
                date_key, document_id, action, kind, origin, char_delta,
                first_write_at, last_write_at, last_title, last_relative_path
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9)
            ON CONFLICT(date_key, document_id) DO UPDATE SET
                action = CASE WHEN knowledge_daily_doc_writes.action = 'create' THEN 'create' ELSE excluded.action END,
                kind = excluded.kind,
                origin = excluded.origin,
                char_delta = knowledge_daily_doc_writes.char_delta + excluded.char_delta,
                last_write_at = MAX(knowledge_daily_doc_writes.last_write_at, excluded.last_write_at),
                last_title = excluded.last_title,
                last_relative_path = excluded.last_relative_path",
            params![
                date_key,
                document.id,
                action,
                document.kind,
                document.origin,
                char_delta,
                timestamp_secs,
                document.title,
                document.relative_path,
            ],
        )
        .map_err(db_error)?;
    Ok(())
}

fn backfill_daily_writes_with_connections(
    connection: &Connection,
    history_connection: Option<&Connection>,
) -> Result<(), String> {
    let already_populated: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM knowledge_daily_doc_writes)",
            [],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if already_populated {
        return Ok(());
    }

    let mut meta_by_doc = std::collections::HashMap::<String, (String, String)>::new();
    let mut map_rows = Vec::new();
    {
        let mut stmt = connection
            .prepare(
                "SELECT id, title, relative_path, kind, origin, content, created_at, updated_at FROM maps",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, u64>(6)?,
                    row.get::<_, u64>(7)?,
                ))
            })
            .map_err(db_error)?;
        for row in rows {
            let item = row.map_err(db_error)?;
            meta_by_doc.insert(item.0.clone(), (item.3.clone(), item.4.clone()));
            map_rows.push(item);
        }
    }

    for (id, title, relative_path, kind, origin, content, created_at, updated_at) in map_rows {
        let create_date = local_date_key_from_timestamp(created_at);
        let chars = content.chars().count() as i64;
        connection
            .execute(
                "INSERT OR IGNORE INTO knowledge_daily_doc_writes (
                    date_key, document_id, action, kind, origin, char_delta,
                    first_write_at, last_write_at, last_title, last_relative_path
                ) VALUES (?1, ?2, 'create', ?3, ?4, ?5, ?6, ?6, ?7, ?8)",
                params![create_date, id, kind, origin, chars, created_at, title, relative_path],
            )
            .map_err(db_error)?;
        let update_date = local_date_key_from_timestamp(updated_at);
        if update_date != create_date {
            connection
                .execute(
                    "INSERT OR IGNORE INTO knowledge_daily_doc_writes (
                        date_key, document_id, action, kind, origin, char_delta,
                        first_write_at, last_write_at, last_title, last_relative_path
                    ) VALUES (?1, ?2, 'edit', ?3, ?4, 0, ?5, ?5, ?6, ?7)",
                    params![update_date, id, kind, origin, updated_at, title, relative_path],
                )
                .map_err(db_error)?;
        }
    }

    if let Some(history) = history_connection {
        let has_versions_table: bool = history
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='document_versions')",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if has_versions_table {
            let mut stmt = history
                .prepare(
                    "SELECT document_id, relative_path, title, created_at
                     FROM document_versions
                     ORDER BY created_at ASC",
                )
                .map_err(history_db_error)?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, u64>(3)?,
                    ))
                })
                .map_err(history_db_error)?;
            for row in rows {
                let (doc_id, relative_path, title, created_at) = row.map_err(history_db_error)?;
                let date_key = local_date_key_from_timestamp(created_at);
                let (kind, origin) = meta_by_doc
                    .get(&doc_id)
                    .cloned()
                    .unwrap_or_else(|| (KIND_DOC.to_string(), ORIGIN_UNKNOWN.to_string()));
                connection
                    .execute(
                        "INSERT OR IGNORE INTO knowledge_daily_doc_writes (
                            date_key, document_id, action, kind, origin, char_delta,
                            first_write_at, last_write_at, last_title, last_relative_path
                        ) VALUES (?1, ?2, 'edit', ?3, ?4, 0, ?5, ?5, ?6, ?7)",
                        params![date_key, doc_id, kind, origin, created_at, title, relative_path],
                    )
                    .map_err(db_error)?;
            }
        }
    }

    Ok(())
}

fn normalize_heatmap_filter<'a>(value: Option<&'a str>) -> Option<&'a str> {
    value
        .map(str::trim)
        .filter(|item| !item.is_empty() && *item != "all")
}

fn validate_date_key(value: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(value.trim(), "%Y-%m-%d")
        .map_err(|_| format!("无效日期格式：{value}，需要 YYYY-MM-DD。"))
}

fn query_heatmap_with_connection(
    connection: &Connection,
    from_date: Option<&str>,
    to_date: Option<&str>,
    kind_filter: Option<&str>,
    origin_filter: Option<&str>,
) -> Result<KnowledgeHeatmapSummary, String> {
    let today = Local::now().date_naive();
    let end = match to_date.map(str::trim).filter(|s| !s.is_empty()) {
        Some(value) => validate_date_key(value)?,
        None => today,
    };
    let start = match from_date.map(str::trim).filter(|s| !s.is_empty()) {
        Some(value) => validate_date_key(value)?,
        None => end - chrono::Duration::days(364),
    };
    let (start, end) = if start <= end { (start, end) } else { (end, start) };
    let from_str = start.format("%Y-%m-%d").to_string();
    let to_str = end.format("%Y-%m-%d").to_string();
    let kind = normalize_heatmap_filter(kind_filter);
    let origin = normalize_heatmap_filter(origin_filter);

    let mut stmt = connection
        .prepare(
            "SELECT
                date_key,
                COUNT(*) AS total_count,
                SUM(CASE WHEN action = 'create' THEN 1 ELSE 0 END) AS created_count,
                SUM(CASE WHEN action != 'create' THEN 1 ELSE 0 END) AS updated_count,
                SUM(CASE WHEN kind = 'doc' THEN 1 ELSE 0 END) AS doc_count,
                SUM(CASE WHEN kind = 'mindmap' THEN 1 ELSE 0 END) AS mindmap_count,
                COALESCE(SUM(char_delta), 0) AS char_delta
             FROM knowledge_daily_doc_writes
             WHERE date_key >= ?1 AND date_key <= ?2
               AND (?3 IS NULL OR kind = ?3)
               AND (?4 IS NULL OR origin = ?4)
             GROUP BY date_key
             ORDER BY date_key ASC",
        )
        .map_err(db_error)?;
    let rows = stmt
        .query_map(params![from_str, to_str, kind, origin], |row| {
            Ok(KnowledgeHeatmapDay {
                date: row.get(0)?,
                total_count: row.get(1)?,
                created_count: row.get(2)?,
                updated_count: row.get(3)?,
                doc_count: row.get(4)?,
                mindmap_count: row.get(5)?,
                char_delta: row.get(6)?,
            })
        })
        .map_err(db_error)?;

    let mut days = Vec::new();
    for row in rows {
        days.push(row.map_err(db_error)?);
    }

    Ok(KnowledgeHeatmapSummary {
        from_date: from_str,
        to_date: to_str,
        days,
    })
}

fn query_day_detail_with_connection(
    connection: &Connection,
    date: &str,
    kind_filter: Option<&str>,
    origin_filter: Option<&str>,
) -> Result<Vec<KnowledgeHeatmapDayEntry>, String> {
    let parsed = validate_date_key(date)?;
    let date_key = parsed.format("%Y-%m-%d").to_string();
    let kind = normalize_heatmap_filter(kind_filter);
    let origin = normalize_heatmap_filter(origin_filter);

    let mut stmt = connection
        .prepare(
            "SELECT
                w.date_key,
                w.document_id,
                COALESCE(m.title, w.last_title) AS title,
                COALESCE(m.relative_path, w.last_relative_path) AS relative_path,
                w.action,
                w.kind,
                w.origin,
                w.char_delta,
                w.last_write_at,
                CASE WHEN m.id IS NOT NULL THEN 1 ELSE 0 END AS exists_in_library
             FROM knowledge_daily_doc_writes w
             LEFT JOIN maps m ON m.id = w.document_id
             WHERE w.date_key = ?1
               AND (?2 IS NULL OR w.kind = ?2)
               AND (?3 IS NULL OR w.origin = ?3)
             ORDER BY w.last_write_at DESC, w.action ASC",
        )
        .map_err(db_error)?;

    let rows = stmt
        .query_map(params![date_key, kind, origin], |row| {
            Ok(KnowledgeHeatmapDayEntry {
                date: row.get(0)?,
                document_id: row.get(1)?,
                title: row.get(2)?,
                relative_path: row.get(3)?,
                action: row.get(4)?,
                kind: row.get(5)?,
                origin: row.get(6)?,
                char_delta: row.get(7)?,
                last_write_at: row.get(8)?,
                exists_in_library: row.get::<_, i64>(9)? != 0,
            })
        })
        .map_err(db_error)?;

    let mut entries = Vec::new();
    for row in rows {
        entries.push(row.map_err(db_error)?);
    }
    Ok(entries)
}

fn db_error(error: rusqlite::Error) -> String {
    format!("SQLite 文件库错误：{error}")
}

fn history_db_error(error: rusqlite::Error) -> String {
    format!("SQLite 历史版本错误：{error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A throw-away library root that removes itself.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            let path = std::env::temp_dir()
                .join(format!("seamind-library-test-{}", Uuid::new_v4().simple()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn write(&self, relative: &str, contents: &str) {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, contents).unwrap();
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const MAP_HEADER: &str = r#"<!-- markmap-desktop: {"id":"map-1","title":"地图","mapType":"通用","tags":[],"createdAt":1,"updatedAt":2} -->"#;
    const DOC_HEADER: &str = r#"<!-- markmap-desktop: {"id":"doc-1","title":"说明","mapType":"文档","tags":[],"createdAt":1,"updatedAt":2,"kind":"doc"} -->"#;

    #[test]
    fn category_pages_follow_file_kinds_and_keep_owned_empty_folders() {
        let scratch = Scratch::new();
        scratch.write("shared/note.md", "# 文档\n");
        scratch.write("shared/map.md", &format!("{MAP_HEADER}\n\n# 导图\n"));
        scratch.write("assets/with-doc.md", "# 资源中的文档\n");
        scratch.write("assets/images/icon.svg", "<svg/>\n");
        scratch.write("books/book.epub", "epub");
        fs::create_dir_all(scratch.0.join("empty-doc")).unwrap();
        fs::create_dir_all(scratch.0.join("empty-legacy")).unwrap();
        let scopes = CategoryScopes {
            document_categories: vec!["empty-doc".into()],
            mindmap_categories: Vec::new(),
        };
        write_category_scopes(&scratch.0, &scopes).unwrap();
        let (documents, _books, _pdf_books, plantuml, text, categories, _) =
            scan_library(&scratch.0).unwrap();
        let loaded = read_category_scopes(&scratch.0).unwrap();
        let (doc, map) = scoped_categories(
            &scratch.0,
            &documents,
            &plantuml,
            &text,
            &categories,
            &loaded,
        );
        assert!(doc.contains(&"shared".to_string()));
        assert!(map.contains(&"shared".to_string()));
        assert!(doc.contains(&"assets".to_string()));
        assert!(doc.contains(&"empty-doc".to_string()));
        assert!(map.contains(&"empty-legacy".to_string()));
        assert!(!map.contains(&"assets".to_string()));
        assert!(!doc.contains(&"books".to_string()));
        assert!(!map.contains(&"books".to_string()));
    }

    #[test]
    fn diagram_metadata_round_trips_and_stays_a_mermaid_comment() {
        let metadata = TextMetadata {
            id: "id-1".into(),
            title: "订单流".into(),
            tags: vec!["a".into()],
            created_at: 10,
            updated_at: 20,
        };
        let file = compose_text_document(&metadata, "flowchart LR\r\n  A --> B\r\n\r\n").unwrap();
        assert!(file.starts_with("%% seamind: {"));
        assert!(file.ends_with("A --> B\n"));
        let (parsed, source) = split_text_metadata(&file);
        assert_eq!(parsed.unwrap().id, "id-1");
        assert_eq!(source, "flowchart LR\n  A --> B\n");
    }

    #[test]
    fn a_first_line_that_is_not_metadata_stays_in_the_source() {
        for content in [
            "%% my own comment\nflowchart LR\n",
            "%% seamind: {not json}\nflowchart LR\n",
            "flowchart LR\n",
        ] {
            let (metadata, source) = split_text_metadata(content);
            assert!(metadata.is_none(), "{content}");
            assert_eq!(source, content);
        }
    }

    #[test]
    fn diagram_files_are_created_opened_saved_and_deleted() {
        let scratch = Scratch::new();
        let root = &scratch.0;
        let created = create_text_document_in(
            root,
            "mermaid",
            "图表/订单流",
            "订单流",
            "flowchart LR\n  A --> B",
        )
        .unwrap();
        assert_eq!(created.document.relative_path, "图表/订单流/订单流.mmd");
        assert_eq!(created.document.title, "订单流");
        assert_eq!(created.document.category, "图表/订单流");
        assert_eq!(created.document.kind, "mermaid");
        assert_eq!(created.source, "flowchart LR\n  A --> B\n");

        let second =
            create_text_document_in(root, "mermaid", "图表/订单流", "订单流", "flowchart LR")
                .unwrap();
        assert_eq!(second.document.relative_path, "图表/订单流/订单流 (2).mmd");
        assert_ne!(second.document.id, created.document.id);

        let saved = save_text_document_in(
            root,
            &created.document.relative_path,
            "flowchart TD\r\n  X --> Y",
            None,
        )
        .unwrap();
        assert_eq!(saved.id, created.document.id);
        let reopened = open_text_document_in(root, &saved.relative_path).unwrap();
        assert_eq!(reopened.source, "flowchart TD\n  X --> Y\n");

        delete_text_document_in(root, &saved.relative_path).unwrap();
        assert!(!root.join("图表/订单流/订单流.mmd").exists());
        assert!(delete_text_document_in(root, &saved.relative_path).is_err());
    }

    #[test]
    fn saving_keeps_the_id_and_the_creation_time() {
        let scratch = Scratch::new();
        scratch.write(
            "图表/旧图.mmd",
            "%% seamind: {\"id\":\"keep-me\",\"title\":\"旧图\",\"tags\":[\"t\"],\"createdAt\":5,\"updatedAt\":6}\nflowchart LR\n",
        );
        save_text_document_in(&scratch.0, "图表/旧图.mmd", "flowchart TD\n", None).unwrap();
        let written = fs::read_to_string(scratch.0.join("图表/旧图.mmd")).unwrap();
        let (metadata, source) = split_text_metadata(&written);
        let metadata = metadata.unwrap();
        assert_eq!(metadata.id, "keep-me");
        assert_eq!(metadata.created_at, 5);
        assert_eq!(metadata.tags, vec!["t".to_string()]);
        assert!(metadata.updated_at > 6);
        assert_eq!(source, "flowchart TD\n");
    }

    #[test]
    fn a_new_title_renames_the_diagram_file() {
        let scratch = Scratch::new();
        let created = create_text_document_in(
            &scratch.0,
            "mermaid",
            "图表",
            "旧名",
            "flowchart LR\n  A --> B",
        )
        .unwrap();

        let renamed = save_text_document_in(
            &scratch.0,
            &created.document.relative_path,
            "flowchart TD\n  X --> Y",
            Some("  新名 "),
        )
        .unwrap();
        assert_eq!(renamed.relative_path, "图表/新名.mmd");
        assert_eq!(renamed.title, "新名");
        assert_eq!(renamed.id, created.document.id);
        assert!(!scratch.0.join("图表/旧名.mmd").exists());
        let reopened = open_text_document_in(&scratch.0, &renamed.relative_path).unwrap();
        assert_eq!(reopened.source, "flowchart TD\n  X --> Y\n");
        assert_eq!(reopened.document.title, "新名");

        let again = save_text_document_in(
            &scratch.0,
            &renamed.relative_path,
            "flowchart TD",
            Some("新名"),
        )
        .unwrap();
        assert_eq!(again.relative_path, "图表/新名.mmd");
    }

    #[test]
    fn a_rename_never_overwrites_another_diagram_or_accepts_a_bad_title() {
        let scratch = Scratch::new();
        let first =
            create_text_document_in(&scratch.0, "mermaid", "图表", "甲", "flowchart LR").unwrap();
        let second =
            create_text_document_in(&scratch.0, "mermaid", "图表", "乙", "flowchart TD").unwrap();
        let second_path = second.document.relative_path.as_str();

        let clash = save_text_document_in(&scratch.0, second_path, "flowchart TD", Some("甲"));
        assert!(clash.is_err());
        assert_eq!(
            open_text_document_in(&scratch.0, &first.document.relative_path)
                .unwrap()
                .source,
            "flowchart LR\n"
        );
        assert!(scratch.0.join("图表/乙.mmd").exists());

        let too_long = "长".repeat(121);
        for bad in ["", "   ", too_long.as_str()] {
            assert!(
                save_text_document_in(&scratch.0, second_path, "flowchart TD", Some(bad)).is_err()
            );
        }

        // A title that is not a legal file name still gets a safe one.
        let odd =
            save_text_document_in(&scratch.0, second_path, "flowchart TD", Some("a/b:c")).unwrap();
        assert_eq!(odd.title, "a/b:c");
        assert_eq!(odd.relative_path, "图表/a b c.mmd");
    }

    #[test]
    fn a_hand_made_diagram_file_gets_metadata_on_its_first_save() {
        let scratch = Scratch::new();
        scratch.write("手写.mmd", "flowchart LR\n  A --> B\n");
        let opened = open_text_document_in(&scratch.0, "手写.mmd").unwrap();
        assert_eq!(opened.source, "flowchart LR\n  A --> B\n");
        assert_eq!(opened.document.title, "手写");
        assert_eq!(opened.document.id, "legacy:手写.mmd");
        let saved = save_text_document_in(&scratch.0, "手写.mmd", &opened.source, None).unwrap();
        assert_ne!(saved.id, "legacy:手写.mmd");
        assert_eq!(saved.title, "手写");
    }

    #[test]
    fn diagram_paths_must_stay_inside_the_library() {
        let scratch = Scratch::new();
        let outside = std::env::temp_dir().join("x.mmd");
        for path in [
            "../x.mmd",
            "a/../b.mmd",
            "folder/x.txt",
            "",
            outside.to_str().unwrap(),
        ] {
            assert!(open_text_document_in(&scratch.0, path).is_err(), "{path}");
            assert!(
                save_text_document_in(&scratch.0, path, "flowchart LR", None).is_err(),
                "{path}"
            );
            assert!(delete_text_document_in(&scratch.0, path).is_err(), "{path}");
        }
        assert!(create_text_document_in(&scratch.0, "mermaid", "../escape", "t", "s").is_err());
    }

    #[test]
    fn unknown_kinds_and_oversized_sources_are_refused() {
        let scratch = Scratch::new();
        assert!(create_text_document_in(&scratch.0, "markdown", "x", "t", "s").is_err());
        assert!(create_text_document_in(&scratch.0, "mermaid", "x", "  ", "s").is_err());
        let big = "a".repeat(MAX_DIAGRAM_SOURCE_BYTES as usize + 1);
        assert!(create_text_document_in(&scratch.0, "mermaid", "x", "t", &big).is_err());
        let created =
            create_text_document_in(&scratch.0, "mermaid", "x", "t", "flowchart LR").unwrap();
        assert!(
            save_text_document_in(&scratch.0, &created.document.relative_path, &big, None).is_err()
        );
    }

    #[test]
    fn puml_files_can_be_created_and_get_unique_names() {
        let scratch = Scratch::new();
        let source = "@startuml\r\nA -> B\r\n@enduml";
        let first = create_plantuml_document_in(&scratch.0, "图表", "时序图", source).unwrap();
        assert_eq!(first.relative_path, "图表/时序图.puml");
        assert_eq!(first.title, "时序图");
        assert_eq!(first.category, "图表");
        let second = create_plantuml_document_in(&scratch.0, "图表", "时序图", source).unwrap();
        assert_eq!(second.relative_path, "图表/时序图 (2).puml");
        assert_eq!(
            fs::read_to_string(scratch.0.join(&first.relative_path)).unwrap(),
            "@startuml\nA -> B\n@enduml\n"
        );
        let big = "a".repeat(MAX_PLANTUML_BYTES as usize + 1);
        assert!(create_plantuml_document_in(&scratch.0, "图表", "太大", &big).is_err());
    }

    #[test]
    fn the_front_end_and_the_backend_agree_on_names() {
        // What the front end sends to save a document, with and without a kind.
        let with_kind: SaveDocumentInput = serde_json::from_str(
            r##"{"id":null,"relativePath":null,"title":"t","category":"c","mapType":"文档",
                "tags":[],"markdown":"# t","historySource":"manual","kind":"doc"}"##,
        )
        .unwrap();
        assert_eq!(with_kind.kind.as_deref(), Some("doc"));
        assert_eq!(with_kind.history_source.as_deref(), Some("manual"));
        let without_kind: SaveDocumentInput = serde_json::from_str(
            r##"{"id":"1","relativePath":"a.md","title":"t","category":"c","mapType":"通用",
                "tags":["x"],"markdown":"# t"}"##,
        )
        .unwrap();
        assert!(without_kind.kind.is_none());

        // What it reads back.
        let diagram = TextDocument {
            id: "d".into(),
            relative_path: "a.mmd".into(),
            title: "t".into(),
            category: "c".into(),
            kind: "mermaid".into(),
            file_size: 3,
            updated_at: 4,
        };
        let snapshot = serde_json::to_value(LibrarySnapshot {
            root_path: Some("/library".into()),
            documents: Vec::new(),
            books: Vec::new(),
            pdf_books: Vec::new(),
            plantuml_files: Vec::new(),
            text_documents: vec![diagram.clone()],
            categories: Vec::new(),
            document_categories: Vec::new(),
            mindmap_categories: Vec::new(),
            graph_files: BTreeMap::new(),
        })
        .unwrap();
        for key in [
            "id",
            "relativePath",
            "title",
            "category",
            "kind",
            "fileSize",
            "updatedAt",
        ] {
            assert!(snapshot["textDocuments"][0].get(key).is_some(), "{key}");
        }
        let opened = serde_json::to_value(OpenedTextDocument {
            document: diagram,
            source: "s".into(),
        })
        .unwrap();
        assert_eq!(opened["source"], "s");
        assert!(opened["document"].get("relativePath").is_some());
        let map = serde_json::to_value(MapDocument {
            id: "m".into(),
            relative_path: "m.md".into(),
            title: "t".into(),
            category: "c".into(),
            map_type: "文档".into(),
            tags: Vec::new(),
            created_at: 1,
            updated_at: 2,
            kind: "doc".into(),
            origin: "manual".into(),
            source_ref: None,
        })
        .unwrap();
        assert_eq!(map["kind"], "doc");
        assert_eq!(map["mapType"], "文档");
    }

    #[test]
    fn a_markdown_files_kind_follows_its_header() {
        let parse = |json: &str| {
            metadata_from_markdown(&format!("<!-- markmap-desktop: {json} -->\n\n# T\n"))
        };
        assert_eq!(document_kind(None), "doc");
        let plain = parse(
            r#"{"id":"1","title":"t","mapType":"通用","tags":[],"createdAt":1,"updatedAt":2}"#,
        );
        assert_eq!(document_kind(plain.as_ref()), "mindmap");
        let doc = parse(
            r#"{"id":"1","title":"t","mapType":"文档","tags":[],"createdAt":1,"updatedAt":2,"kind":"doc"}"#,
        );
        assert_eq!(document_kind(doc.as_ref()), "doc");
        let other = parse(
            r#"{"id":"1","title":"t","mapType":"通用","tags":[],"createdAt":1,"updatedAt":2,"kind":"whatever"}"#,
        );
        assert_eq!(document_kind(other.as_ref()), "mindmap");
    }

    #[test]
    fn mind_map_headers_do_not_gain_a_kind_field() {
        let mut metadata = DocumentMetadata {
            id: "1".into(),
            title: "t".into(),
            map_type: "通用".into(),
            tags: Vec::new(),
            created_at: 1,
            updated_at: 2,
            kind: None,
            origin: None,
            source_ref: None,
        };
        assert!(!serde_json::to_string(&metadata).unwrap().contains("kind"));
        metadata.kind = Some(KIND_DOC.into());
        assert!(serde_json::to_string(&metadata)
            .unwrap()
            .contains(r#""kind":"doc""#));
    }

    #[test]
    fn the_scan_lists_every_kind_of_file() {
        let scratch = Scratch::new();
        scratch.write("导图/地图.md", &format!("{MAP_HEADER}\n\n# 地图\n"));
        scratch.write("文档/说明.md", &format!("{DOC_HEADER}\n\n# 说明\n"));
        scratch.write("文档/无头.md", "# 无头\n\n正文\n");
        scratch.write(
            "图表/流程.mmd",
            "%% seamind: {\"id\":\"d1\",\"title\":\"流程\",\"tags\":[],\"createdAt\":1,\"updatedAt\":2}\nflowchart LR\n",
        );
        scratch.write("图表/手写.mmd", "flowchart LR\n  A --> B\n");
        scratch.write("图表/时序.puml", "@startuml\n@enduml\n");
        scratch.write("书/书.epub", "x");
        scratch.write("books/手册.pdf", "%PDF-1.4\n");
        scratch.write("文档/附件.pdf", "%PDF-1.4\n");

        let (documents, books, pdf_books, plantuml_files, text_documents, categories, graph_files) =
            scan_library(&scratch.0).unwrap();
        let kind_of = |title: &str| {
            documents
                .iter()
                .find(|document| document.title == title)
                .map(|document| document.kind.clone())
        };
        assert_eq!(documents.len(), 3);
        let connection = Connection::open_in_memory().unwrap();
        prepare_database(&connection).unwrap();
        for document in &documents {
            let raw = fs::read_to_string(scratch.0.join(&document.relative_path)).unwrap();
            upsert_with_connection(&connection, document, strip_metadata(&raw)).unwrap();
        }
        let indexed = read_graph_sources(
            &connection,
            vec!["文档/说明.md".into(), "导图/地图.md".into(), "missing.md".into()],
        )
        .unwrap();
        assert_eq!(indexed.len(), 2);
        assert_eq!(indexed["文档/说明.md"], "# 说明\n");
        assert_eq!(indexed["导图/地图.md"], "# 地图\n");
        assert!(read_graph_sources(&connection, vec!["../other.md".into()]).is_err());
        assert_eq!(kind_of("地图").as_deref(), Some("mindmap"));
        assert_eq!(kind_of("说明").as_deref(), Some("doc"));
        assert_eq!(kind_of("无头").as_deref(), Some("doc"));
        assert_eq!(books.len(), 1);
        assert_eq!(graph_files["文档/说明.md"].content_revision.as_ref().unwrap().len(), 64);
        assert!(graph_files["文档/附件.pdf"].content_revision.is_none());
        scratch.write("文档/说明.md", "# 说明\n\n[[无头]]\n");
        let (_, _, _, _, _, _, updated_graph_files) = scan_library(&scratch.0).unwrap();
        assert_ne!(graph_files["文档/说明.md"].content_revision, updated_graph_files["文档/说明.md"].content_revision);
        assert_eq!(pdf_books.len(), 1);
        assert_eq!(pdf_books[0].title, "手册");
        assert_eq!(plantuml_files.len(), 1);
        let mut titles: Vec<_> = text_documents.iter().map(|d| d.title.clone()).collect();
        titles.sort();
        assert_eq!(titles, vec!["手写".to_string(), "流程".to_string()]);
        assert!(text_documents
            .iter()
            .all(|document| document.kind == "mermaid"));
        for category in ["导图", "文档", "图表", "书"] {
            assert!(categories.contains(&category.to_string()), "{category}");
        }
    }

    #[test]
    fn pdf_book_paths_reject_traversal_and_other_extensions() {
        assert!(validate_pdf_path("books/guide.pdf").is_ok());
        assert!(validate_pdf_path("../outside.pdf").is_err());
        assert!(validate_pdf_path("books/guide.epub").is_err());
        assert!(validate_pdf_path("C:\\outside.pdf").is_err());
    }

    #[test]
    fn pdf_header_check_accepts_a_header_after_initial_padding() {
        let scratch = Scratch::new();
        scratch.write("books/padded.pdf", "\n%PDF-1.7\n");
        scratch.write("books/not-pdf.pdf", "not a PDF");
        let mut valid = fs::File::open(scratch.0.join("books/padded.pdf")).unwrap();
        assert!(pdf_header_is_present(&mut valid).unwrap());
        assert_eq!(valid.stream_position().unwrap(), 0);
        let mut invalid = fs::File::open(scratch.0.join("books/not-pdf.pdf")).unwrap();
        assert!(!pdf_header_is_present(&mut invalid).unwrap());
    }

    #[test]
    fn the_index_gains_the_kind_column_without_losing_rows() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE maps (
                     id TEXT PRIMARY KEY NOT NULL, relative_path TEXT NOT NULL UNIQUE,
                     title TEXT NOT NULL, category TEXT NOT NULL, map_type TEXT NOT NULL,
                     tags TEXT NOT NULL, content TEXT NOT NULL,
                     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                 INSERT INTO maps VALUES ('a', 'a.md', 't', 'c', 'm', '[]', 'x', 1, 2);",
            )
            .unwrap();
        prepare_database(&connection).unwrap();
        prepare_database(&connection).unwrap();
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 2);
        let kind: String = connection
            .query_row("SELECT kind FROM maps WHERE id = 'a'", [], |row| row.get(0))
            .unwrap();
        assert_eq!(kind, "mindmap");
        let legacy_origin: String = connection
            .query_row("SELECT origin FROM maps WHERE id = 'a'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(legacy_origin, "unknown");

        let document = MapDocument {
            id: "b".into(),
            relative_path: "b.md".into(),
            title: "t".into(),
            category: "c".into(),
            map_type: "文档".into(),
            tags: Vec::new(),
            created_at: 1,
            updated_at: 2,
            kind: "doc".into(),
            origin: "manual".into(),
            source_ref: None,
        };
        upsert_with_connection(&connection, &document, "body").unwrap();
        let kind: String = connection
            .query_row("SELECT kind FROM maps WHERE id = 'b'", [], |row| row.get(0))
            .unwrap();
        assert_eq!(kind, "doc");
        let origin: String = connection
            .query_row("SELECT origin FROM maps WHERE id = 'b'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(origin, "manual");
    }

    #[test]
    fn history_schema_upgrade_preserves_old_versions() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE document_versions (
                    version_id TEXT PRIMARY KEY, document_id TEXT, relative_path TEXT,
                    title TEXT, category TEXT, map_type TEXT, tags TEXT, source TEXT,
                    created_at INTEGER, markdown TEXT);
                 INSERT INTO document_versions VALUES
                    ('v1', 'doc', 'doc.md', 'Title', 'General', 'Map', '[]', 'manual', 1, '# Old');",
            )
            .unwrap();
        prepare_history_database(&connection).unwrap();
        prepare_history_database(&connection).unwrap();
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        let markdown: String = connection
            .query_row(
                "SELECT markdown FROM document_versions WHERE version_id = 'v1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(version, 1);
        assert_eq!(markdown, "# Old");
    }

    #[test]
    fn failed_index_upgrade_rolls_back_schema_version() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch("CREATE TABLE maps (id TEXT PRIMARY KEY, relative_path TEXT);")
            .unwrap();
        assert!(prepare_database(&connection).is_err());
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 0);
        let count: i64 = connection
            .query_row("SELECT count(*) FROM maps", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn copied_legacy_index_file_upgrades_without_changing_the_source() {
        let scratch = Scratch::new();
        let source = scratch.0.join("index.sqlite");
        let copy = scratch.0.join("index-copy.sqlite");
        {
            let connection = Connection::open(&source).unwrap();
            connection
                .execute_batch(
                    "CREATE TABLE maps (
                         id TEXT PRIMARY KEY NOT NULL, relative_path TEXT NOT NULL UNIQUE,
                         title TEXT NOT NULL, category TEXT NOT NULL, map_type TEXT NOT NULL,
                         tags TEXT NOT NULL, content TEXT NOT NULL,
                         created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                     INSERT INTO maps VALUES ('a', 'a.md', 't', 'c', 'm', '[]', 'kept', 1, 2);",
                )
                .unwrap();
        }
        fs::copy(&source, &copy).unwrap();
        {
            let connection = Connection::open(&copy).unwrap();
            prepare_database(&connection).unwrap();
            let version: i64 = connection
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            let content: String = connection
                .query_row("SELECT content FROM maps WHERE id = 'a'", [], |row| {
                    row.get(0)
                })
                .unwrap();
            let kind: String = connection
                .query_row("SELECT kind FROM maps WHERE id = 'a'", [], |row| row.get(0))
                .unwrap();
            assert_eq!(version, 2);
            assert_eq!(content, "kept");
            assert_eq!(kind, "mindmap");
        }
        {
            let connection = Connection::open(&source).unwrap();
            let version: i64 = connection
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            let names = table_column_names(&connection, "maps");
            assert_eq!(version, 0);
            assert!(!names.contains("kind"));
            assert!(!names.contains("origin"));
        }
    }

    #[test]
    fn copied_broken_index_file_rolls_back_without_changing_the_source() {
        let scratch = Scratch::new();
        let source = scratch.0.join("broken.sqlite");
        let copy = scratch.0.join("broken-copy.sqlite");
        {
            let connection = Connection::open(&source).unwrap();
            connection
                .execute_batch(
                    "CREATE TABLE maps (id TEXT PRIMARY KEY, relative_path TEXT);
                     INSERT INTO maps VALUES ('a', 'a.md');",
                )
                .unwrap();
        }
        fs::copy(&source, &copy).unwrap();
        {
            let connection = Connection::open(&copy).unwrap();
            assert!(prepare_database(&connection).is_err());
            let version: i64 = connection
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            let count: i64 = connection
                .query_row("SELECT count(*) FROM maps", [], |row| row.get(0))
                .unwrap();
            assert_eq!(version, 0);
            assert_eq!(count, 1);
            assert!(!table_column_names(&connection, "maps").contains("kind"));
        }
        {
            let connection = Connection::open(&source).unwrap();
            let version: i64 = connection
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            let count: i64 = connection
                .query_row("SELECT count(*) FROM maps", [], |row| row.get(0))
                .unwrap();
            assert_eq!(version, 0);
            assert_eq!(count, 1);
        }
    }

    #[test]
    fn copied_legacy_history_file_keeps_markdown_and_leaves_the_source() {
        let scratch = Scratch::new();
        let source = scratch.0.join("history.sqlite");
        let copy = scratch.0.join("history-copy.sqlite");
        {
            let connection = Connection::open(&source).unwrap();
            connection
                .execute_batch(
                    "CREATE TABLE document_versions (
                        version_id TEXT PRIMARY KEY, document_id TEXT, relative_path TEXT,
                        title TEXT, category TEXT, map_type TEXT, tags TEXT, source TEXT,
                        created_at INTEGER, markdown TEXT);
                     INSERT INTO document_versions VALUES
                        ('v1', 'doc', 'doc.md', 'Title', 'General', 'Map', '[]', 'manual', 1, '# Kept');",
                )
                .unwrap();
        }
        fs::copy(&source, &copy).unwrap();
        {
            let connection = Connection::open(&copy).unwrap();
            prepare_history_database(&connection).unwrap();
            let version: i64 = connection
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            let markdown: String = connection
                .query_row(
                    "SELECT markdown FROM document_versions WHERE version_id = 'v1'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(version, 1);
            assert_eq!(markdown, "# Kept");
        }
        {
            let connection = Connection::open(&source).unwrap();
            let version: i64 = connection
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            assert_eq!(version, 0);
        }
    }

    fn table_column_names(connection: &Connection, table: &str) -> HashSet<String> {
        let mut statement = connection
            .prepare(&format!("PRAGMA table_info({table})"))
            .unwrap();
        statement
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn provenance_in_markdown_header_survives_a_scan() {
        let scratch = Scratch::new();
        scratch.write(
            "视频笔记/片段.md",
            "<!-- markmap-desktop: {\"id\":\"v1\",\"title\":\"片段\",\"mapType\":\"视频字幕\",\"tags\":[],\"createdAt\":1,\"updatedAt\":2,\"kind\":\"doc\",\"origin\":\"player\",\"sourceRef\":{\"videoId\":\"abc\",\"channelName\":\"频道\"}} -->\n\n# 片段\n",
        );
        let (documents, ..) = scan_library(&scratch.0).unwrap();
        assert_eq!(documents[0].origin, "player");
        assert_eq!(documents[0].source_ref.as_ref().unwrap()["videoId"], "abc");
    }

    #[test]
    fn document_media_rejects_unknown_bytes_and_private_addresses() {
        assert_eq!(media_type_from_bytes(b"not an image"), None);
        assert_eq!(
            media_type_from_bytes(b"\x89PNG\r\n\x1a\nimage bytes"),
            Some(("image/png", "png"))
        );
        for address in [
            "127.0.0.1",
            "10.0.0.4",
            "192.168.1.2",
            "169.254.2.1",
            "::1",
            "fe80::1",
            "2001:db8::1",
        ] {
            assert!(!is_public_media_ip(address.parse().unwrap()), "{address}");
        }
        for address in ["8.8.8.8", "2001:4860:4860::8888"] {
            assert!(is_public_media_ip(address.parse().unwrap()), "{address}");
        }
    }

    #[test]
    fn document_media_is_scoped_and_deduplicated_in_the_library() {
        let scratch = Scratch::new();
        let relative = Path::new("assets/test-document/media");
        let bytes = b"\x89PNG\r\n\x1a\nlocal media test";
        let first = persist_document_media(
            &scratch.0,
            relative,
            bytes,
            Some("https://example.com/diagram.png"),
        )
        .unwrap();
        assert_eq!(first.mime_type, "image/png");
        assert!(!first.reused);
        let file = scratch
            .0
            .join(relative)
            .join(format!("{}.png", first.media_id));
        assert_eq!(fs::read(&file).unwrap(), bytes);
        let metadata = scratch
            .0
            .join(relative)
            .join(format!("{}.json", first.media_id));
        let provenance: serde_json::Value =
            serde_json::from_slice(&fs::read(metadata).unwrap()).unwrap();
        assert_eq!(provenance["sourceUrl"], "https://example.com/diagram.png");

        let second = persist_document_media(&scratch.0, relative, bytes, None).unwrap();
        assert_eq!(second.media_id, first.media_id);
        assert!(second.reused);
    }

    #[test]
    fn document_media_copy_preserves_bytes_and_cleans_up_incomplete_copies() {
        let scratch = Scratch::new();
        let source_directory = Path::new("assets/source/media");
        let bytes = b"\x89PNG\r\n\x1a\noriginal diagram";
        let source_url = "https://example.com/diagram.png";
        let source =
            persist_document_media(&scratch.0, source_directory, bytes, Some(source_url)).unwrap();
        let reference = || DocumentMediaReference {
            media_id: source.media_id.clone(),
            location: "变量".to_string(),
        };
        let missing = DocumentMediaReference {
            media_id: "a".repeat(64),
            location: "回归结果".to_string(),
        };

        let result = copy_document_media(
            &scratch.0,
            source_directory,
            "incomplete",
            &[reference(), missing],
        );
        assert!(matches!(result, Err(error) if error.contains("回归结果")));
        assert!(!scratch
            .0
            .join("assets")
            .join(asset_owner_directory_name("incomplete"))
            .exists());

        let mut copied = copy_document_media(
            &scratch.0,
            source_directory,
            "translation",
            &[reference(), reference()],
        )
        .unwrap();
        let destination = copied.owner.join("media");
        copied.published = true;
        drop(copied);
        let original_path = scratch
            .0
            .join(source_directory)
            .join(format!("{}.png", source.media_id));
        let copied_path = destination.join(format!("{}.png", source.media_id));
        assert_eq!(fs::read(&copied_path).unwrap(), bytes);
        assert_eq!(
            fs::read(original_path.with_extension("json")).unwrap(),
            fs::read(copied_path.with_extension("json")).unwrap()
        );
        assert_eq!(fs::read_dir(destination).unwrap().count(), 2);
    }

    #[test]
    fn document_media_allows_tun_fake_ip_for_domains_and_normalizes_mime() {
        assert!(is_tun_fake_ip("198.18.0.1".parse().unwrap()));
        assert!(is_tun_fake_ip("198.19.255.254".parse().unwrap()));
        assert!(!is_tun_fake_ip("8.8.8.8".parse().unwrap()));
        assert!(!is_tun_fake_ip("192.168.1.1".parse().unwrap()));

        assert!(validate_media_https_url(
            &url::Url::parse("https://miro.medium.com/v2/resize:fit:1400/test").unwrap()
        )
        .is_ok());
        assert!(validate_media_https_url(
            &url::Url::parse("http://miro.medium.com/test.png").unwrap()
        )
        .is_err());
        assert!(
            validate_media_https_url(&url::Url::parse("https://198.18.0.1/test.png").unwrap())
                .is_err()
        );
        assert!(
            validate_media_https_url(&url::Url::parse("https://localhost/test.png").unwrap())
                .is_err()
        );
        assert!(validate_media_https_url(
            &url::Url::parse("https://internal.local/test.png").unwrap()
        )
        .is_err());

        assert!(is_compatible_declared_media_type("", "image/jpeg"));
        assert!(is_compatible_declared_media_type(
            "application/octet-stream",
            "image/webp"
        ));
        assert!(is_compatible_declared_media_type("image/jpg", "image/jpeg"));
        assert!(!is_compatible_declared_media_type(
            "image/png",
            "image/jpeg"
        ));
        assert!(!is_compatible_declared_media_type("text/html", "image/png"));

        assert!(looks_like_html_response("text/html", b"anything"));
        assert!(looks_like_html_response(
            "application/octet-stream",
            b"  <!DOCTYPE html><html></html>"
        ));
        assert!(!looks_like_html_response("image/png", b"\x89PNG\r\n\x1a\n"));
        assert_eq!(
            media_type_from_bytes(b"\x00\x00\x00\x20ftypavif\x00\x00\x00\x00"),
            Some(("image/avif", "avif"))
        );
    }

    #[test]
    fn records_daily_writes_idempotently_across_edits_and_filters() {
        let connection = Connection::open_in_memory().unwrap();
        prepare_database(&connection).unwrap();

        let doc_a = MapDocument {
            id: "doc-a".into(),
            relative_path: "笔记/a.md".into(),
            title: "学习笔记 A".into(),
            category: "笔记".into(),
            map_type: "文档".into(),
            tags: vec![],
            created_at: 1700000000,
            updated_at: 1700000000,
            kind: "doc".into(),
            origin: "manual".into(),
            source_ref: None,
        };
        let doc_b = MapDocument {
            id: "doc-b".into(),
            relative_path: "导图/b.md".into(),
            title: "导图 B".into(),
            category: "导图".into(),
            map_type: "导图".into(),
            tags: vec![],
            created_at: 1700000100,
            updated_at: 1700000100,
            kind: "mindmap".into(),
            origin: "ebook".into(),
            source_ref: None,
        };
        upsert_with_connection(&connection, &doc_a, "初稿").unwrap();
        upsert_with_connection(&connection, &doc_b, "# 中心").unwrap();

        // Day 1: create doc-a twice -> deduplicated as 1 create
        record_daily_write_with_connection(&connection, &doc_a, "create", 20, 1700000000, "2026-11-10").unwrap();
        record_daily_write_with_connection(&connection, &doc_a, "edit", 30, 1700000600, "2026-11-10").unwrap();
        // Day 1: create doc-b -> 2 total on 2026-11-10
        record_daily_write_with_connection(&connection, &doc_b, "create", 12, 1700000100, "2026-11-10").unwrap();
        // Day 2: edit doc-a -> separate row on 2026-11-12 without overwriting 2026-11-10
        record_daily_write_with_connection(&connection, &doc_a, "edit", 15, 1700172800, "2026-11-12").unwrap();

        let all = query_heatmap_with_connection(
            &connection,
            Some("2026-11-01"),
            Some("2026-11-16"),
            None,
            None,
        )
        .unwrap();
        assert_eq!(all.days.len(), 2);
        assert_eq!(all.days[0].date, "2026-11-10");
        assert_eq!(all.days[0].total_count, 2);
        assert_eq!(all.days[0].created_count, 2);
        assert_eq!(all.days[0].updated_count, 0);
        assert_eq!(all.days[0].char_delta, 62);
        assert_eq!(all.days[1].date, "2026-11-12");
        assert_eq!(all.days[1].total_count, 1);
        assert_eq!(all.days[1].created_count, 0);
        assert_eq!(all.days[1].updated_count, 1);

        let only_docs = query_heatmap_with_connection(
            &connection,
            Some("2026-11-01"),
            Some("2026-11-16"),
            Some("doc"),
            Some("manual"),
        )
        .unwrap();
        assert_eq!(only_docs.days[0].total_count, 1);

        let detail = query_day_detail_with_connection(&connection, "2026-11-10", None, None).unwrap();
        assert_eq!(detail.len(), 2);
        assert!(detail.iter().all(|entry| entry.exists_in_library));
    }

    #[test]
    fn backfills_daily_writes_from_maps_and_history_versions() {
        let connection = Connection::open_in_memory().unwrap();
        prepare_database(&connection).unwrap();
        let history = Connection::open_in_memory().unwrap();
        prepare_history_database(&history).unwrap();

        let created_ts = 1_762_905_600u64; // UTC 2025-11-12 00:00:00
        let updated_ts = created_ts + 2 * 86_400;
        let doc = MapDocument {
            id: "hist-1".into(),
            relative_path: "笔记/legacy.md".into(),
            title: "历史笔记".into(),
            category: "笔记".into(),
            map_type: "文档".into(),
            tags: vec![],
            created_at: created_ts,
            updated_at: updated_ts,
            kind: "doc".into(),
            origin: "manual".into(),
            source_ref: None,
        };
        upsert_with_connection(&connection, &doc, "内容一二三").unwrap();

        let mid_ts = created_ts + 86_400;
        history
            .execute(
                "INSERT INTO document_versions
                 (version_id, document_id, relative_path, title, category, map_type, tags, source, created_at, markdown)
                 VALUES ('v1', 'hist-1', '笔记/legacy.md', '历史笔记', '笔记', '文档', '[]', 'manual', ?1, '中间修订')",
                params![mid_ts],
            )
            .unwrap();

        backfill_daily_writes_with_connections(&connection, Some(&history)).unwrap();
        let create_day = local_date_key_from_timestamp(created_ts);
        let mid_day = local_date_key_from_timestamp(mid_ts);
        let update_day = local_date_key_from_timestamp(updated_ts);
        let summary = query_heatmap_with_connection(
            &connection,
            Some(&create_day),
            Some(&update_day),
            None,
            None,
        )
        .unwrap();

        let dates: Vec<String> = summary.days.iter().map(|day| day.date.clone()).collect();
        assert_eq!(dates, vec![create_day.clone(), mid_day, update_day]);
        assert_eq!(summary.days[0].created_count, 1);
        assert_eq!(summary.days[1].updated_count, 1);
        assert_eq!(summary.days[2].updated_count, 1);

        // Deleted document stays in daily write log with exists_in_library = false
        connection.execute("DELETE FROM maps WHERE id = 'hist-1'", []).unwrap();
        let detail = query_day_detail_with_connection(&connection, &create_day, None, None).unwrap();
        assert_eq!(detail.len(), 1);
        assert_eq!(detail[0].title, "历史笔记");
        assert!(!detail[0].exists_in_library);
    }
}
