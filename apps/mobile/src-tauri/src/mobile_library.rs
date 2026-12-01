use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const META_PREFIX: &str = "<!-- markmap-desktop: ";
const MAX_BYTES: u64 = 1_000_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteMeta {
    id: String,
    title: String,
    map_type: String,
    tags: Vec<String>,
    created_at: u64,
    updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    id: String,
    relative_path: String,
    title: String,
    category: String,
    kind: String,
    map_type: String,
    tags: Vec<String>,
    updated_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryList {
    documents: Vec<NoteSummary>,
    categories: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedNote {
    document: NoteSummary,
    markdown: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveNoteInput {
    id: Option<String>,
    title: String,
    category: String,
    kind: String,
    map_type: String,
    tags: Vec<String>,
    markdown: String,
}

struct FoundNote {
    summary: NoteSummary,
    body: String,
    path: PathBuf,
    created_at: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn new_id() -> String {
    format!("m{:x}", now_ms())
}

fn library_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("library");
    fs::create_dir_all(&root).map_err(|error| format!("无法创建文库目录：{error}"))?;
    Ok(root)
}

fn sanitize_category(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let mut parts = Vec::new();
    for segment in trimmed.split(['/', '\\']) {
        let segment = segment.trim();
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err("分类路径无效。".into());
        }
        if segment.chars().any(|ch| {
            matches!(ch, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '\0') || ch.is_control()
        }) {
            return Err("分类里有不能用作文件夹名的字符。".into());
        }
        if segment.chars().count() > 40 {
            return Err("分类名称过长。".into());
        }
        parts.push(segment.to_string());
        if parts.len() > 4 {
            return Err("分类最多四级。".into());
        }
    }
    Ok(parts.join("/"))
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut normalized = Vec::new();
    for tag in tags {
        let tag = tag.trim();
        if tag.is_empty() {
            continue;
        }
        let tag: String = tag.chars().take(24).collect();
        if normalized
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(&tag))
        {
            continue;
        }
        normalized.push(tag);
        if normalized.len() == 12 {
            break;
        }
    }
    normalized
}

fn normalize_newlines(markdown: &str) -> String {
    markdown
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n")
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

fn parse_meta(markdown: &str) -> Option<NoteMeta> {
    let normalized = markdown.trim_start_matches('\u{feff}');
    let first = normalized.lines().next()?.trim();
    let json = first.strip_prefix(META_PREFIX)?.strip_suffix(" -->")?;
    serde_json::from_str(json).ok()
}

fn strip_meta(markdown: &str) -> String {
    let normalized = normalize_newlines(markdown);
    let Some((first_line, remaining)) = normalized.split_once('\n') else {
        return normalized;
    };
    if first_line.trim().starts_with(META_PREFIX) {
        remaining.trim_start_matches('\n').to_string()
    } else {
        normalized
    }
}

fn kind_of(meta: Option<&NoteMeta>) -> String {
    match meta {
        Some(meta) if meta.kind.as_deref() == Some("doc") => "doc",
        Some(_) => "mindmap",
        None => "doc",
    }
    .to_string()
}

fn clip(value: &str, max: usize) -> String {
    value.trim().chars().take(max).collect()
}

fn display_title(meta: Option<&NoteMeta>, body: &str, stem: &str) -> String {
    if let Some(meta) = meta {
        let title = meta.title.trim();
        if !title.is_empty() {
            return clip(title, 80);
        }
    }
    first_heading(body)
        .map(|heading| clip(&heading, 80))
        .filter(|heading| !heading.is_empty())
        .unwrap_or_else(|| {
            if stem.is_empty() {
                "未命名".to_string()
            } else {
                stem.to_string()
            }
        })
}

fn relative_string(path: &Path) -> String {
    path.components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn note_path(root: &Path, category: &str, id: &str) -> PathBuf {
    let mut path = root.to_path_buf();
    if !category.is_empty() {
        for segment in category.split('/') {
            path.push(segment);
        }
    }
    path.push(format!("{id}.md"));
    path
}

fn read_text(path: &Path) -> Result<String, String> {
    let metadata = fs::metadata(path).map_err(|error| format!("无法读取文库文件：{error}"))?;
    if metadata.len() > MAX_BYTES {
        return Err("文库文件超过 1 MB。".into());
    }
    let mut file = File::open(path).map_err(|error| format!("无法打开文库文件：{error}"))?;
    let mut buffer = String::new();
    file.read_to_string(&mut buffer)
        .map_err(|error| format!("文库文件不是文本：{error}"))?;
    Ok(buffer)
}

fn compose(meta: &NoteMeta, body: &str) -> Result<String, String> {
    let json = serde_json::to_string(meta).map_err(|error| format!("无法写入文库文件头：{error}"))?;
    Ok(format!("{META_PREFIX}{json} -->\n\n{body}"))
}

fn ensure_inside(root: &Path, path: &Path) -> Result<(), String> {
    let root = root
        .canonicalize()
        .map_err(|error| format!("文库目录不可用：{error}"))?;
    let parent = path.parent().ok_or("文库路径无效。")?;
    fs::create_dir_all(parent).map_err(|error| format!("无法创建分类目录：{error}"))?;
    let parent = parent
        .canonicalize()
        .map_err(|error| format!("分类目录不可用：{error}"))?;
    if !parent.starts_with(&root) {
        return Err("路径超出文库。".into());
    }
    Ok(())
}

fn found_from_file(root: &Path, path: &Path) -> Result<Option<FoundNote>, String> {
    let canonical = path
        .canonicalize()
        .map_err(|error| format!("无法定位文库文件：{error}"))?;
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("文库目录不可用：{error}"))?;
    if !canonical.starts_with(&canonical_root) {
        return Ok(None);
    }
    let raw = match read_text(&canonical) {
        Ok(raw) => raw,
        Err(_) => return Ok(None),
    };
    let meta = parse_meta(&raw);
    let body = strip_meta(&raw);
    let relative = canonical
        .strip_prefix(&canonical_root)
        .map_err(|_| "文库文件超出了文库目录。".to_string())?;
    let relative_path = relative_string(relative);
    let category = relative
        .parent()
        .map(relative_string)
        .filter(|value| value != ".")
        .unwrap_or_default();
    let stem = canonical
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名");
    let id = meta
        .as_ref()
        .map(|item| item.id.trim().to_string())
        .filter(|id| valid_id(id))
        .unwrap_or_else(|| stem.to_string());
    if !valid_id(&id) {
        return Ok(None);
    }
    let kind = kind_of(meta.as_ref());
    let summary = NoteSummary {
        id,
        relative_path,
        title: display_title(meta.as_ref(), &body, stem),
        category,
        map_type: meta
            .as_ref()
            .map(|item| clip(&item.map_type, 24))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| {
                if kind == "doc" {
                    "文档".to_string()
                } else {
                    "通用".to_string()
                }
            }),
        tags: meta.as_ref().map(|item| item.tags.clone()).unwrap_or_default(),
        updated_at: meta.as_ref().map(|item| item.updated_at).unwrap_or(0),
        kind,
    };
    Ok(Some(FoundNote {
        created_at: meta.as_ref().map(|item| item.created_at).unwrap_or(0),
        summary,
        body,
        path: canonical,
    }))
}

fn walk(root: &Path, dir: &Path, depth: u8, out: &mut Vec<FoundNote>) -> Result<(), String> {
    if depth > 8 {
        return Ok(());
    }
    let entries = fs::read_dir(dir).map_err(|error| format!("无法读取文库目录：{error}"))?;
    for entry in entries {
        let entry = entry.map_err(|error| format!("无法读取文库条目：{error}"))?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || name == "_whiteboards" {
            continue;
        }
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|error| format!("无法判断文库条目：{error}"))?;
        if file_type.is_dir() {
            walk(root, &path, depth + 1, out)?;
            continue;
        }
        let is_markdown = path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("md"));
        if !is_markdown {
            continue;
        }
        if let Some(found) = found_from_file(root, &path)? {
            out.push(found);
        }
    }
    Ok(())
}

fn scan(root: &Path) -> Result<Vec<FoundNote>, String> {
    let mut notes = Vec::new();
    walk(root, root, 0, &mut notes)?;
    notes.sort_by(|left, right| {
        right
            .summary
            .updated_at
            .cmp(&left.summary.updated_at)
            .then_with(|| left.summary.title.cmp(&right.summary.title))
    });
    Ok(notes)
}

fn seed_file(root: &Path, category: &str, id: &str, meta: &NoteMeta, body: &str) -> Result<(), String> {
    let path = note_path(root, category, id);
    ensure_inside(root, &path)?;
    fs::write(&path, compose(meta, body)?).map_err(|error| format!("无法写入示例文库：{error}"))?;
    Ok(())
}

fn ensure_seed(root: &Path) -> Result<(), String> {
    let marker = root.join(".library-ready");
    if marker.exists() {
        return Ok(());
    }
    if scan(root)?.is_empty() {
        let created = now_ms();
        seed_file(
            root,
            "",
            "seedmind",
            &NoteMeta {
                id: "seedmind".into(),
                title: "海洋之心".into(),
                map_type: "通用".into(),
                tags: vec!["导图".into()],
                created_at: created,
                updated_at: created,
                kind: None,
                origin: Some("manual".into()),
            },
            "# 海洋之心\n\n## 文库\n\n- 笔记和导图都是 Markdown 文件\n- 分类对应文件夹\n\n## 导图\n\n- 双指缩放、拖动画布\n- 点圆点折叠分支\n- 在原文里改字后再看导图\n\n## 播放\n\n- YouTube 与 DASH\n- 进度留在这台手机上\n",
        )?;
        seed_file(
            root,
            "笔记",
            "seednote",
            &NoteMeta {
                id: "seednote".into(),
                title: "手机上的知识库".into(),
                map_type: "文档".into(),
                tags: vec!["笔记".into()],
                created_at: created,
                updated_at: created,
                kind: Some("doc".into()),
                origin: Some("manual".into()),
            },
            "# 手机上的知识库\n\n这篇是笔记。文库可以按标题搜索，也可以按分类筛选。\n\n## 怎么用\n\n- 新建导图后，在原文里用标题和列表组织分支\n- 切回导图会按这份 Markdown 重新展开\n- 文件头与桌面文库相同，拷回去仍能识别\n",
        )?;
    }
    fs::write(&marker, b"1").map_err(|error| format!("无法标记文库已初始化：{error}"))?;
    Ok(())
}

fn matches_query(note: &FoundNote, query: &str) -> bool {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return true;
    }
    let haystack = format!(
        "{}\n{}\n{}\n{}",
        note.summary.title,
        note.summary.category,
        note.summary.tags.join("\n"),
        note.body
    );
    haystack.to_lowercase().contains(&query)
}

#[tauri::command]
pub fn mobile_library_list(app: AppHandle, query: Option<String>) -> Result<LibraryList, String> {
    let root = library_root(&app)?;
    ensure_seed(&root)?;
    let notes = scan(&root)?;
    let mut categories: Vec<String> = notes
        .iter()
        .map(|note| note.summary.category.clone())
        .filter(|category| !category.is_empty())
        .collect();
    categories.sort();
    categories.dedup();
    let documents = notes
        .into_iter()
        .filter(|note| query.as_deref().is_none_or(|query| matches_query(note, query)))
        .map(|note| note.summary)
        .collect();
    Ok(LibraryList {
        documents,
        categories,
    })
}

#[tauri::command]
pub fn mobile_library_open(app: AppHandle, id: String) -> Result<OpenedNote, String> {
    let root = library_root(&app)?;
    ensure_seed(&root)?;
    let notes = scan(&root)?;
    let note = notes
        .into_iter()
        .find(|note| note.summary.id == id)
        .ok_or_else(|| "找不到这篇文库文件。".to_string())?;
    Ok(OpenedNote {
        document: note.summary,
        markdown: note.body,
    })
}

#[tauri::command]
pub fn mobile_library_save(app: AppHandle, input: SaveNoteInput) -> Result<NoteSummary, String> {
    let root = library_root(&app)?;
    ensure_seed(&root)?;
    if input.kind != "mindmap" && input.kind != "doc" {
        return Err("文库类型只能是导图或笔记。".into());
    }
    if input.markdown.len() > MAX_BYTES as usize {
        return Err("正文超过 1 MB。".into());
    }
    let category = sanitize_category(&input.category)?;
    let notes = scan(&root)?;
    let existing = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty());
    let (id, created_at, old_path) = if let Some(id) = existing {
        if !valid_id(id) {
            return Err("文库编号无效。".into());
        }
        let previous = notes.iter().find(|note| note.summary.id == id);
        (
            id.to_string(),
            previous
                .map(|note| note.created_at)
                .filter(|value| *value > 0)
                .unwrap_or_else(now_ms),
            previous.map(|note| note.path.clone()),
        )
    } else {
        (new_id(), now_ms(), None)
    };
    let body = normalize_newlines(&input.markdown);
    let mut title = clip(&input.title, 80);
    if title.is_empty() {
        title = display_title(None, &body, "未命名");
    }
    let updated_at = now_ms();
    let meta = NoteMeta {
        id: id.clone(),
        title: title.clone(),
        map_type: {
            let value = clip(&input.map_type, 24);
            if value.is_empty() {
                if input.kind == "doc" {
                    "文档".to_string()
                } else {
                    "通用".to_string()
                }
            } else {
                value
            }
        },
        tags: normalize_tags(input.tags),
        created_at,
        updated_at,
        kind: if input.kind == "doc" {
            Some("doc".into())
        } else {
            None
        },
        origin: Some("manual".into()),
    };
    let path = note_path(&root, &category, &id);
    ensure_inside(&root, &path)?;
    fs::write(&path, compose(&meta, &body)?).map_err(|error| format!("无法保存文库文件：{error}"))?;
    if let Some(old_path) = old_path {
        let wrote = path.canonicalize().unwrap_or_else(|_| path.clone());
        if wrote != old_path {
            let _ = fs::remove_file(old_path);
        }
    }
    let relative = path
        .strip_prefix(&root)
        .map(relative_string)
        .unwrap_or_else(|_| format!("{id}.md"));
    Ok(NoteSummary {
        id,
        relative_path: relative,
        title,
        category,
        kind: input.kind,
        map_type: meta.map_type,
        tags: meta.tags,
        updated_at,
    })
}

#[tauri::command]
pub fn mobile_library_delete(app: AppHandle, id: String) -> Result<(), String> {
    let root = library_root(&app)?;
    ensure_seed(&root)?;
    let notes = scan(&root)?;
    let note = notes
        .into_iter()
        .find(|note| note.summary.id == id)
        .ok_or_else(|| "找不到这篇文库文件。".to_string())?;
    fs::remove_file(&note.path).map_err(|error| format!("无法删除文库文件：{error}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn category_rejects_parent_segments() {
        assert!(sanitize_category("../秘密").is_err());
        assert!(sanitize_category("笔记/../秘密").is_err());
        assert!(sanitize_category("a//b").is_err());
        assert_eq!(sanitize_category("  ").unwrap(), "");
        assert_eq!(sanitize_category("阅读/论文").unwrap(), "阅读/论文");
    }

    #[test]
    fn header_roundtrip_keeps_body_and_kind() {
        let meta = NoteMeta {
            id: "seedmind".into(),
            title: "海洋之心".into(),
            map_type: "通用".into(),
            tags: vec![],
            created_at: 1,
            updated_at: 2,
            kind: None,
            origin: Some("manual".into()),
        };
        let raw = compose(&meta, "# 海洋之心\r\n\r\n- 分支\r\n").unwrap();
        assert!(raw.starts_with(META_PREFIX));
        assert_eq!(strip_meta(&raw), "# 海洋之心\n\n- 分支\n");
        assert_eq!(kind_of(parse_meta(&raw).as_ref()), "mindmap");

        let doc = NoteMeta {
            kind: Some("doc".into()),
            ..meta
        };
        let raw = compose(&doc, "# 笔记\n").unwrap();
        assert_eq!(kind_of(parse_meta(&raw).as_ref()), "doc");
    }

    #[test]
    fn save_writes_markdown_under_category() {
        let root = std::env::temp_dir().join(format!("seamind-library-{}", now_ms()));
        fs::create_dir_all(&root).unwrap();
        let created = now_ms();
        seed_file(
            &root,
            "笔记",
            "seednote",
            &NoteMeta {
                id: "seednote".into(),
                title: "手机上的知识库".into(),
                map_type: "文档".into(),
                tags: vec!["笔记".into()],
                created_at: created,
                updated_at: created,
                kind: Some("doc".into()),
                origin: Some("manual".into()),
            },
            "# 手机上的知识库\n",
        )
        .unwrap();
        let notes = scan(&root).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].summary.kind, "doc");
        assert_eq!(notes[0].summary.category, "笔记");
        assert!(notes[0].path.ends_with(Path::new("笔记").join("seednote.md")));
        let _ = fs::remove_dir_all(&root);
    }
}
