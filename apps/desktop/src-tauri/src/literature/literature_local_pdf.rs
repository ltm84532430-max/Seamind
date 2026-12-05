use rusqlite::{Connection, TransactionBehavior};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

use super::{hash_file, now, store, PDF_DIRECTORY};

pub(super) struct StagedPdf {
    pub relative_path: String,
    pub sha256: String,
    path: PathBuf,
    keep: bool,
}

impl Drop for StagedPdf {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_file(&self.path);
        }
    }
}

impl StagedPdf {
    pub fn commit(&mut self) {
        self.keep = true;
    }
}

fn is_pdf(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
}

pub(super) fn stage_pdf(data_dir: &Path, source: &Path) -> Result<StagedPdf, String> {
    if !source.is_file() || !is_pdf(source) {
        return Err("请选择有效的 PDF 文件。".into());
    }
    let directory = data_dir.join(PDF_DIRECTORY);
    fs::create_dir_all(&directory).map_err(|e| format!("无法创建 PDF 附件目录：{e}"))?;
    let name = format!("{}.pdf", Uuid::new_v4());
    let mut staged = StagedPdf {
        path: directory.join(&name),
        relative_path: format!("{PDF_DIRECTORY}/{name}"),
        sha256: String::new(),
        keep: false,
    };
    fs::copy(source, &staged.path).map_err(|e| format!("复制 PDF 到文献库失败：{e}"))?;
    let mut header = Vec::with_capacity(1024);
    fs::File::open(&staged.path)
        .and_then(|file| file.take(1024).read_to_end(&mut header))
        .map_err(|e| format!("读取 PDF 文件失败：{e}"))?;
    if !header.windows(5).any(|bytes| bytes == b"%PDF-") {
        return Err("所选文件没有有效的 PDF 文件头。".into());
    }
    staged.sha256 = hash_file(&staged.path)?;
    Ok(staged)
}

pub(super) fn save_attachment(
    conn: &Connection,
    id: &str,
    pdf: &StagedPdf,
    stamp: i64,
) -> Result<(), String> {
    store::update_paper_pdf(conn, id, &pdf.relative_path, &pdf.sha256, stamp)?;
    store::set_pdf_source(
        conn,
        id,
        &store::PaperPdfSource {
            source_type: "本地文件".into(),
            source_url: None,
            version: None,
            license: None,
            acquired_at: stamp,
        },
    )?;
    store::set_pdf_attempt(conn, id, "available", None, stamp)
}

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderImportResult {
    pub imported: usize,
    pub already_present: usize,
    pub failed: usize,
    pub first_paper_id: Option<String>,
    pub failures: Vec<FolderImportFailure>,
}

#[derive(serde::Serialize)]
pub struct FolderImportFailure {
    pub file: String,
    pub message: String,
}

fn note_failure(
    failed: &mut usize,
    failures: &mut Vec<FolderImportFailure>,
    file: String,
    message: String,
) {
    *failed += 1;
    if failures.len() < 30 {
        failures.push(FolderImportFailure { file, message });
    }
}

fn display_path(path: &Path, root: Option<&Path>) -> String {
    root.and_then(|root| path.strip_prefix(root).ok())
        .filter(|relative| !relative.as_os_str().is_empty())
        .or_else(|| path.file_name().map(Path::new))
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPdfPreview {
    pub id: String,
    pub folder: Option<String>,
    pub files: Vec<LocalPdfPreviewItem>,
    pub failed: usize,
    pub failures: Vec<FolderImportFailure>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPdfPreviewItem {
    pub index: usize,
    pub name: String,
    pub size_bytes: u64,
}

#[derive(Default)]
pub(super) struct PdfListing {
    root: Option<PathBuf>,
    files: Vec<(PathBuf, u64)>,
    failed: usize,
    failures: Vec<FolderImportFailure>,
}

#[derive(Default)]
pub struct LocalPdfSelections(Mutex<HashMap<String, (String, PdfListing)>>);

impl LocalPdfSelections {
    pub(super) fn register(
        &self,
        window: &str,
        mut listing: PdfListing,
    ) -> Result<LocalPdfPreview, String> {
        listing.files.sort_by(|left, right| left.0.cmp(&right.0));
        let root = listing.root.as_deref();
        let id = Uuid::new_v4().to_string();
        let preview = LocalPdfPreview {
            id: id.clone(),
            folder: root.map(|path| display_path(path, None)),
            files: listing
                .files
                .iter()
                .enumerate()
                .map(|(index, (path, size))| LocalPdfPreviewItem {
                    index,
                    name: display_path(path, root),
                    size_bytes: *size,
                })
                .collect(),
            failed: listing.failed,
            failures: std::mem::take(&mut listing.failures),
        };
        let mut state = self
            .0
            .lock()
            .map_err(|_| "无法保存待导入的 PDF。".to_string())?;
        state.insert(window.to_owned(), (id, listing));
        Ok(preview)
    }

    pub(super) fn take(
        &self,
        window: &str,
        id: &str,
        indices: &[usize],
    ) -> Result<PdfListing, String> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| "无法读取待导入的 PDF。".to_string())?;
        let listing = state
            .get(window)
            .filter(|(current, _)| current == id)
            .map(|(_, listing)| listing)
            .ok_or_else(|| "这批文件的选择已失效，请重新选择。".to_string())?;
        if indices.is_empty() || indices.iter().any(|index| *index >= listing.files.len()) {
            return Err("请选择要导入的 PDF。".into());
        }
        state
            .remove(window)
            .map(|(_, listing)| listing)
            .ok_or_else(|| "这批文件的选择已失效，请重新选择。".into())
    }

    pub(super) fn discard(&self, window: &str, id: &str) {
        if let Ok(mut state) = self.0.lock() {
            if state.get(window).is_some_and(|(current, _)| current == id) {
                state.remove(window);
            }
        }
    }
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Includes directory junctions.
        return metadata.is_symlink()
            || (metadata.is_dir() && metadata.file_attributes() & 0x400 != 0);
    }
    #[cfg(not(windows))]
    metadata.is_symlink()
}

pub(super) fn scan_folder(root: &Path, recursive: bool) -> Result<PdfListing, String> {
    let mut directories = vec![root.to_path_buf()];
    let mut listing = PdfListing {
        root: Some(root.to_path_buf()),
        ..PdfListing::default()
    };
    while let Some(directory) = directories.pop() {
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if directory == root => return Err(format!("无法读取所选文件夹：{error}")),
            Err(error) => {
                listing.scan_failure(&directory, format!("读取子文件夹失败：{error}"));
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    listing.scan_failure(&directory, format!("读取目录条目失败：{error}"));
                    continue;
                }
            };
            let path = entry.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) => {
                    listing.scan_failure(&path, format!("读取文件属性失败：{error}"));
                    continue;
                }
            };
            if is_link(&metadata) {
                continue;
            }
            if metadata.is_file() && is_pdf(&path) {
                listing.files.push((path, metadata.len()));
            } else if recursive && metadata.is_dir() {
                directories.push(path);
            }
        }
    }
    Ok(listing)
}

impl PdfListing {
    fn scan_failure(&mut self, path: &Path, message: String) {
        let name = display_path(path, self.root.as_deref());
        note_failure(&mut self.failed, &mut self.failures, name, message);
    }
}

pub(super) fn scan_files(paths: Vec<PathBuf>) -> PdfListing {
    let mut listing = PdfListing::default();
    let mut seen = HashSet::new();
    for path in paths {
        let selected = path
            .canonicalize()
            .and_then(|file| Ok((fs::metadata(&file)?, file)));
        match selected {
            Ok((metadata, file)) if metadata.is_file() && is_pdf(&file) => {
                if seen.insert(file.clone()) {
                    listing.files.push((file, metadata.len()));
                }
            }
            Ok(_) => listing.scan_failure(&path, "所选项目不是 PDF 文件。".into()),
            Err(error) => listing.scan_failure(&path, format!("无法读取 PDF：{error}")),
        }
    }
    listing
}

pub(super) fn import_listing(
    conn: &mut Connection,
    data_dir: &Path,
    listing: PdfListing,
    indices: &[usize],
    collection_id: Option<&str>,
) -> Result<FolderImportResult, String> {
    if let Some(id) = collection_id {
        store::require_collection(conn, id)?;
    }
    let selected: HashSet<_> = indices.iter().copied().collect();
    let mut result = FolderImportResult::default();
    let mut first_existing = None;
    for (index, (path, _)) in listing.files.into_iter().enumerate() {
        if !selected.contains(&index) {
            continue;
        }
        let imported = path
            .canonicalize()
            .map_err(|e| format!("读取 PDF 路径失败：{e}"))
            .and_then(|source| {
                let is_selected = match &listing.root {
                    Some(root) => source.starts_with(root),
                    None => source == path,
                };
                if !is_selected {
                    return Err("PDF 路径已改变，请重新选择该文件。".into());
                }
                import_pdf(conn, data_dir, &source, collection_id)
            });
        match imported {
            Ok((id, true)) => {
                result.imported += 1;
                result.first_paper_id.get_or_insert(id);
            }
            Ok((id, false)) => {
                result.already_present += 1;
                first_existing.get_or_insert(id);
            }
            Err(error) => note_failure(
                &mut result.failed,
                &mut result.failures,
                display_path(&path, listing.root.as_deref()),
                error,
            ),
        }
    }
    result.first_paper_id = result.first_paper_id.or(first_existing);
    Ok(result)
}

fn import_pdf(
    conn: &mut Connection,
    data_dir: &Path,
    path: &Path,
    collection_id: Option<&str>,
) -> Result<(String, bool), String> {
    let mut pdf = stage_pdf(data_dir, path)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("开始导入 PDF 失败：{e}"))?;
    let stamp = now();
    let existing = {
        let mut query = tx
            .prepare(
                "SELECT id, pdf_path FROM papers WHERE pdf_sha256 = ?1 ORDER BY created_at, id",
            )
            .map_err(|e| format!("查询重复 PDF 失败：{e}"))?;
        let rows = query
            .query_map([&pdf.sha256], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| format!("查询重复 PDF 失败：{e}"))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| format!("读取重复 PDF 失败：{e}"))?
    };
    let has_pdf = |relative: &Option<String>| {
        relative.as_deref().is_some_and(|relative| {
            let managed = Path::new(relative);
            managed.parent() == Some(Path::new(PDF_DIRECTORY)) && data_dir.join(managed).is_file()
        })
    };
    let (id, reuse) = match existing.iter().find(|(_, relative)| has_pdf(relative)) {
        Some((id, _)) => (id.clone(), true),
        None => match existing.first() {
            Some((id, _)) => (id.clone(), false),
            None => (
                store::upsert_paper(&tx, &local_paper(path), stamp)?.id,
                false,
            ),
        },
    };
    if !reuse {
        save_attachment(&tx, &id, &pdf, stamp)?;
    }
    if let Some(collection_id) = collection_id {
        store::change_collection_membership(&tx, &id, collection_id, true, stamp)?;
    }
    tx.commit().map_err(|e| format!("保存导入文献失败：{e}"))?;
    if !reuse {
        pdf.commit();
    }
    Ok((id, !reuse))
}

fn local_paper(path: &Path) -> store::PaperInput {
    let title = path.file_stem().unwrap_or_default().to_string_lossy();
    let title = title.trim();
    store::PaperInput {
        id: None,
        cite_key: None,
        entry_type: None,
        title: if title.is_empty() {
            "未命名论文".into()
        } else {
            title.into()
        },
        authors: Vec::new(),
        year: None,
        venue: None,
        volume: None,
        number: None,
        pages: None,
        publisher: None,
        doi: None,
        url: None,
        arxiv_id: None,
        abstract_text: None,
        keywords: None,
        pdf_path: None,
        read_status: None,
        rating: None,
        notes: None,
        bibtex: None,
        collection_ids: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDirectory(PathBuf);

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            if let (Ok(path), Ok(temp)) =
                (self.0.canonicalize(), std::env::temp_dir().canonicalize())
            {
                if path.parent() == Some(temp.as_path()) {
                    let _ = fs::remove_dir_all(path);
                }
            }
        }
    }

    #[test]
    fn folder_import_reuses_identical_pdfs_and_keeps_metadata_and_groups() {
        let temp = TestDirectory(
            std::env::temp_dir().join(format!("seamind-paper-import-{}", Uuid::new_v4())),
        );
        let source = temp.0.join("input");
        let data = temp.0.join("data");
        fs::create_dir_all(source.join("nested")).unwrap();
        fs::create_dir(&data).unwrap();
        fs::write(source.join("论文 A.PDF"), b"%PDF-1.7\nFixture A\n").unwrap();
        fs::write(source.join("broken.pdf"), b"not a PDF").unwrap();
        fs::write(source.join("skip.txt"), b"not selected").unwrap();
        fs::write(
            source.join("nested").join("duplicate.pdf"),
            b"%PDF-1.7\nFixture A\n",
        )
        .unwrap();
        let nested = source.join("nested").join("paper-b.pdf");
        fs::write(&nested, b"%PDF-1.7\nFixture B\n").unwrap();

        let source = source.canonicalize().unwrap();
        let mut conn = store::open(&data.join("test.sqlite3")).unwrap();
        let create_group = |name: &str| {
            store::save_collection(
                &conn,
                &store::CollectionInput {
                    id: None,
                    name: name.into(),
                    description: None,
                    color: None,
                    icon: None,
                },
                now(),
            )
            .unwrap()
            .id
        };
        let first_group = create_group("离线");
        let second_group = create_group("待读");
        let state = LocalPdfSelections::default();
        let shallow = state
            .register("folder", scan_folder(&source, false).unwrap())
            .unwrap();
        assert_eq!(shallow.files.len(), 2);
        assert!(shallow.files.iter().all(|item| !item.name.contains('/')));
        state.discard("folder", &shallow.id);
        assert!(state.take("folder", &shallow.id, &[0]).is_err());
        let preview = state
            .register(
                "main",
                scan_files(vec![
                    source.join("论文 A.PDF"),
                    source.join("论文 A.PDF"),
                    source.join("nested").join("paper-b.pdf"),
                    source.join("skip.txt"),
                ]),
            )
            .unwrap();
        assert_eq!(preview.failed, 1);
        assert_eq!(preview.files.len(), 2);
        assert!(!data.join(PDF_DIRECTORY).exists());
        let chosen = preview
            .files
            .iter()
            .find(|file| file.name == "论文 A.PDF")
            .unwrap()
            .index;
        assert!(state.take("other", &preview.id, &[chosen]).is_err());
        assert!(state.take("main", &preview.id, &[40]).is_err());
        let listing = state.take("main", &preview.id, &[chosen]).unwrap();
        assert!(state.take("main", &preview.id, &[chosen]).is_err());
        let first =
            import_listing(&mut conn, &data, listing, &[chosen], Some(&first_group)).unwrap();
        assert_eq!(
            (first.imported, first.already_present, first.failed),
            (1, 0, 0)
        );
        assert_eq!(store::overview(&conn).unwrap().total_papers, 1);
        let id = first.first_paper_id.unwrap();
        store::update_notes(&conn, &id, "keep me", now()).unwrap();

        let recursive = state
            .register("main", scan_folder(&source, true).unwrap())
            .unwrap();
        assert!(recursive
            .files
            .iter()
            .any(|file| file.name == "nested/paper-b.pdf"));
        let indices: Vec<_> = recursive.files.iter().map(|file| file.index).collect();
        let listing = state.take("main", &recursive.id, &indices).unwrap();
        let second =
            import_listing(&mut conn, &data, listing, &indices, Some(&second_group)).unwrap();
        assert_eq!(
            (second.imported, second.already_present, second.failed),
            (1, 2, 1)
        );
        let paper = store::get_paper(&conn, &id).unwrap().unwrap();
        assert_eq!(paper.title, "论文 A");
        assert_eq!(paper.notes.as_deref(), Some("keep me"));
        assert_eq!(paper.collection_ids.len(), 2);
        let first_group_filter = store::PaperFilter {
            collection_id: Some(first_group.clone()),
            ..Default::default()
        };
        let listed = store::list_papers(&conn, &first_group_filter).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, id);
        assert_eq!(listed[0].collection_ids.len(), 2);
        assert!(listed[0].collection_ids.contains(&first_group));
        assert!(listed[0].collection_ids.contains(&second_group));
        assert_eq!(
            fs::read(data.join(paper.pdf_path.unwrap())).unwrap(),
            fs::read(source.join("论文 A.PDF")).unwrap(),
        );
        assert_eq!(fs::read_dir(data.join(PDF_DIRECTORY)).unwrap().count(), 2);

        assert_eq!(
            store::change_collection_membership(&conn, &id, &second_group, false, now()).unwrap(),
            1
        );
        assert_eq!(
            store::get_paper(&conn, &id)
                .unwrap()
                .unwrap()
                .collection_ids,
            [first_group.clone()]
        );
        assert_eq!(
            store::list_papers(&conn, &first_group_filter).unwrap()[0].collection_ids,
            [first_group]
        );
        let other = store::get_paper(&conn, &second.first_paper_id.unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(other.collection_ids, [second_group]);
    }
}
