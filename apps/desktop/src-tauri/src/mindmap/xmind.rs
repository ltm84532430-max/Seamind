use crate::library::{
    persist_embedded_media_for_document, require_root, save_document, MapDocument,
    SaveDocumentInput,
};
use serde::Serialize;
use serde_json::{Map as JsonMap, Value as JsonValue};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek};
use std::path::Path;
use tauri::AppHandle;
use uuid::Uuid;
use zip::ZipArchive;

const MAX_XMIND_FILE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_XMIND_ENTRY_BYTES: u64 = 32 * 1024 * 1024;
const MAX_XMIND_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_XMIND_TOPICS_PER_SHEET: usize = 20_000;
const MAX_XMIND_TREE_DEPTH: usize = 48;
const MAX_NODE_NOTE_CHARS: usize = 8_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportXmindResult {
    pub imported_documents: Vec<MapDocument>,
    pub file_count: usize,
    pub sheet_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct XmindTopic {
    pub title: String,
    pub notes: Option<String>,
    pub href: Option<String>,
    pub labels: Vec<String>,
    pub markers: Vec<String>,
    pub image_resource: Option<String>,
    pub attached: Vec<XmindTopic>,
    pub detached: Vec<XmindTopic>,
    pub summaries: Vec<XmindTopic>,
}

#[derive(Debug, Clone)]
pub(crate) struct XmindSheet {
    pub title: String,
    pub root: XmindTopic,
}

#[derive(Debug, Clone)]
pub(crate) struct ParsedXmindWorkbook {
    pub file_stem: String,
    pub sheets: Vec<XmindSheet>,
    #[cfg_attr(not(test), allow(dead_code))]
    pub format: String,
}

#[tauri::command]
pub async fn import_xmind_files(
    app: AppHandle,
    file_paths: Vec<String>,
    category: Option<String>,
) -> Result<ImportXmindResult, String> {
    tokio::task::spawn_blocking(move || import_xmind_files_sync(&app, &file_paths, category))
        .await
        .map_err(|error| format!("导入 XMind 任务失败：{error}"))?
}

fn import_xmind_files_sync(
    app: &AppHandle,
    file_paths: &[String],
    category: Option<String>,
) -> Result<ImportXmindResult, String> {
    if file_paths.is_empty() {
        return Err("请至少选择一个 .xmind 文件。".to_string());
    }
    let root = require_root(app)?;
    let target_category = category
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "全部")
        .unwrap_or_else(|| "未分类".to_string());

    let mut imported_documents: Vec<MapDocument> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut file_count = 0usize;
    let mut sheet_count = 0usize;

    for raw_path in file_paths {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = Path::new(trimmed);
        let parsed = parse_xmind_path(path)?;
        file_count += 1;

        let file = File::open(path).map_err(|e| format!("无法打开 XMind 文件：{e}"))?;
        let mut archive =
            ZipArchive::new(file).map_err(|_| "文件不是有效的 .xmind 压缩包。".to_string())?;

        let non_empty_sheets: Vec<XmindSheet> = parsed
            .sheets
            .into_iter()
            .filter(|sheet| !topic_is_completely_empty(&sheet.root))
            .collect();
        if non_empty_sheets.is_empty() {
            warnings.push(format!("「{}」未包含有效主题节点，已跳过。", parsed.file_stem));
            continue;
        }

        let multi_sheet = non_empty_sheets.len() > 1;
        for (idx, sheet) in non_empty_sheets.iter().enumerate() {
            let doc_id = Uuid::new_v4().to_string();
            let raw_title = if multi_sheet {
                let s_title = sheet.title.trim();
                if s_title.is_empty() {
                    format!("{} ({})", parsed.file_stem, idx + 1)
                } else {
                    format!("{} - {}", parsed.file_stem, s_title)
                }
            } else if !parsed.file_stem.trim().is_empty() {
                parsed.file_stem.clone()
            } else {
                sheet.title.clone()
            };
            let title: String = raw_title
                .replace(['\r', '\n'], " ")
                .trim()
                .chars()
                .take(120)
                .collect();
            let title = if title.is_empty() {
                format!("XMind 导图 {}", idx + 1)
            } else {
                title
            };

            let mut image_map: HashMap<String, String> = HashMap::new();
            let mut image_warnings: Vec<String> = Vec::new();
            collect_and_persist_sheet_images(
                &root,
                &doc_id,
                &mut archive,
                &sheet.root,
                &mut image_map,
                &mut image_warnings,
            );
            warnings.extend(image_warnings);

            let (markdown, sheet_labels) =
                render_sheet_to_seamind_markdown(sheet, &title, &image_map);

            let mut tags = vec!["XMind".to_string()];
            for label in sheet_labels {
                if tags.len() >= 10 {
                    break;
                }
                if !tags.iter().any(|existing| existing == &label) {
                    tags.push(label);
                }
            }

            let saved = save_document(
                app.clone(),
                SaveDocumentInput {
                    id: Some(doc_id),
                    relative_path: None,
                    title,
                    category: target_category.clone(),
                    map_type: "XMind 导入".to_string(),
                    tags,
                    markdown,
                    history_source: Some("manual".to_string()),
                    kind: Some("mindmap".to_string()),
                    origin: Some("manual".to_string()),
                    source_ref: None,
                    media_copy: None,
                },
            )?;
            sheet_count += 1;
            imported_documents.push(saved);
        }
    }

    if imported_documents.is_empty() {
        return Err(warnings
            .into_iter()
            .next()
            .unwrap_or_else(|| "未能从所选 XMind 文件中提取到任何思维导图。".to_string()));
    }

    Ok(ImportXmindResult {
        imported_documents,
        file_count,
        sheet_count,
        warnings,
    })
}

pub(crate) fn parse_xmind_path(path: &Path) -> Result<ParsedXmindWorkbook, String> {
    let metadata =
        std::fs::metadata(path).map_err(|e| format!("无法访问所选 XMind 文件：{e}"))?;
    if !metadata.is_file() {
        return Err("所选路径不是普通文件。".to_string());
    }
    if metadata.len() == 0 {
        return Err("所选 XMind 文件为空。".to_string());
    }
    if metadata.len() > MAX_XMIND_FILE_BYTES {
        return Err("XMind 文件超过 50 MB 上限，请拆分后再导入。".to_string());
    }
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .map(|v| v.trim().to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "xmind" {
        return Err("请选择扩展名为 .xmind 的思维导图文件。".to_string());
    }
    let file_stem = path
        .file_stem()
        .and_then(|v| v.to_str())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "XMind 导图".to_string());

    let file = File::open(path).map_err(|e| format!("无法打开 XMind 文件：{e}"))?;
    parse_xmind_reader(file, &file_stem)
}

pub(crate) fn parse_xmind_reader<R: Read + Seek>(
    reader: R,
    file_stem: &str,
) -> Result<ParsedXmindWorkbook, String> {
    let mut archive =
        ZipArchive::new(reader).map_err(|_| "文件不是有效的 .xmind 压缩包，可能已损坏或格式受加密保护。".to_string())?;

    if let Some(json_text) = read_zip_entry_text(&mut archive, "content.json")? {
        let sheets = parse_xmind_content_json(&json_text)?;
        if !sheets.is_empty() {
            return Ok(ParsedXmindWorkbook {
                file_stem: file_stem.to_string(),
                sheets,
                format: "json".to_string(),
            });
        }
    }

    if let Some(xml_text) = read_zip_entry_text(&mut archive, "content.xml")? {
        let sheets = parse_xmind_content_xml(&xml_text)?;
        if !sheets.is_empty() {
            return Ok(ParsedXmindWorkbook {
                file_stem: file_stem.to_string(),
                sheets,
                format: "xml".to_string(),
            });
        }
    }

    Err("未在 .xmind 包中找到可解析的 content.json 或 content.xml。".to_string())
}

fn read_zip_entry_text<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    target: &str,
) -> Result<Option<String>, String> {
    let bytes = read_zip_entry_bytes(archive, target, MAX_XMIND_ENTRY_BYTES)?;
    Ok(bytes.map(|b| {
        String::from_utf8_lossy(&b)
            .trim_start_matches('\u{feff}')
            .to_string()
    }))
}

fn read_zip_entry_bytes<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    target: &str,
    limit: u64,
) -> Result<Option<Vec<u8>>, String> {
    let normalized = target.trim().trim_start_matches('/').replace('\\', "/");
    if normalized.is_empty() {
        return Ok(None);
    }
    let matched_name = if archive.by_name(&normalized).is_ok() {
        Some(normalized)
    } else {
        (0..archive.len()).find_map(|idx| {
            let file = archive.by_index(idx).ok()?;
            let candidate = file.name().trim_start_matches('/').replace('\\', "/");
            if candidate.eq_ignore_ascii_case(&normalized) {
                Some(file.name().to_string())
            } else {
                None
            }
        })
    };
    let Some(entry_name) = matched_name else {
        return Ok(None);
    };

    let mut entry = archive
        .by_name(&entry_name)
        .map_err(|e| format!("读取 XMind 内部文件 {entry_name} 失败：{e}"))?;
    if entry.size() > limit {
        return Err(format!("XMind 内部文件 {entry_name} 超出安全大小限制。"));
    }
    let mut buf = Vec::new();
    entry
        .by_ref()
        .take(limit + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取 XMind 内部文件 {entry_name} 失败：{e}"))?;
    if buf.len() as u64 > limit {
        return Err(format!("XMind 内部文件 {entry_name} 超出安全大小限制。"));
    }
    Ok(Some(buf))
}

fn parse_xmind_content_json(raw: &str) -> Result<Vec<XmindSheet>, String> {
    let value: JsonValue =
        serde_json::from_str(raw).map_err(|e| format!("解析 XMind content.json 失败：{e}"))?;
    let sheet_values: Vec<&JsonValue> = match &value {
        JsonValue::Array(arr) => arr.iter().collect(),
        JsonValue::Object(_) => vec![&value],
        _ => return Err("XMind content.json 顶层格式无效。".to_string()),
    };

    let mut sheets = Vec::new();
    for (idx, sheet_val) in sheet_values.into_iter().enumerate() {
        let Some(root_val) = sheet_val.get("rootTopic") else {
            continue;
        };
        let sheet_title = sheet_val
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("画布 {}", idx + 1));

        let mut topic_count = 0usize;
        let root = parse_json_topic(root_val, 0, &mut topic_count);
        sheets.push(XmindSheet {
            title: sheet_title,
            root,
        });
    }
    Ok(sheets)
}

fn parse_json_topic(val: &JsonValue, depth: usize, topic_count: &mut usize) -> XmindTopic {
    let mut topic = XmindTopic::default();
    if depth > MAX_XMIND_TREE_DEPTH || *topic_count >= MAX_XMIND_TOPICS_PER_SHEET {
        return topic;
    }
    *topic_count += 1;

    topic.title = val
        .get("title")
        .and_then(|v| v.as_str())
        .map(clean_raw_text)
        .unwrap_or_default();

    if let Some(href) = val.get("href").and_then(|v| v.as_str()) {
        let trimmed = href.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            topic.href = Some(trimmed.to_string());
        }
    }

    if let Some(labels) = val.get("labels").and_then(|v| v.as_array()) {
        for item in labels {
            if let Some(s) = item.as_str() {
                let cleaned = s.trim();
                if !cleaned.is_empty() {
                    topic.labels.push(cleaned.to_string());
                }
            }
        }
    }

    if let Some(markers) = val.get("markers").and_then(|v| v.as_array()) {
        for marker in markers {
            if let Some(id) = marker.get("markerId").and_then(|v| v.as_str()) {
                topic.markers.push(id.trim().to_string());
            }
        }
    }

    if let Some(notes_obj) = val.get("notes") {
        let plain = notes_obj
            .get("plain")
            .and_then(|p| p.get("content"))
            .and_then(|v| v.as_str())
            .map(|s| s.replace("\r\n", "\n").trim().to_string())
            .filter(|s| !s.is_empty());

        let html = plain.or_else(|| {
            notes_obj
                .get("realHTML")
                .and_then(|h| h.get("content"))
                .and_then(|v| v.as_str())
                .map(strip_html_to_text)
                .filter(|s| !s.is_empty())
        });

        let ops_text = html.or_else(|| {
            let ops = notes_obj.get("ops")?.get("ops")?.as_array()?;
            let mut acc = String::new();
            for op in ops {
                if let Some(text) = op.get("insert").and_then(|v| v.as_str()) {
                    acc.push_str(text);
                }
            }
            let cleaned = acc.replace("\r\n", "\n").trim().to_string();
            (!cleaned.is_empty()).then_some(cleaned)
        });

        topic.notes = ops_text;
    }

    if let Some(img_src) = val
        .get("image")
        .and_then(|img| img.get("src"))
        .and_then(|v| v.as_str())
    {
        if let Some(res_path) = normalize_xmind_resource_path(img_src) {
            topic.image_resource = Some(res_path);
        }
    }

    if let Some(children) = val.get("children") {
        if let Some(attached) = children.get("attached").and_then(|v| v.as_array()) {
            for child in attached {
                if *topic_count >= MAX_XMIND_TOPICS_PER_SHEET {
                    break;
                }
                topic.attached.push(parse_json_topic(child, depth + 1, topic_count));
            }
        }
        if let Some(detached) = children.get("detached").and_then(|v| v.as_array()) {
            for child in detached {
                if *topic_count >= MAX_XMIND_TOPICS_PER_SHEET {
                    break;
                }
                topic.detached.push(parse_json_topic(child, depth + 1, topic_count));
            }
        }
        if let Some(summary) = children.get("summary").and_then(|v| v.as_array()) {
            for child in summary {
                if *topic_count >= MAX_XMIND_TOPICS_PER_SHEET {
                    break;
                }
                topic.summaries.push(parse_json_topic(child, depth + 1, topic_count));
            }
        }
    }

    topic
}

fn parse_xmind_content_xml(raw: &str) -> Result<Vec<XmindSheet>, String> {
    let doc = roxmltree::Document::parse(raw)
        .map_err(|e| format!("解析 XMind content.xml 失败：{e}"))?;
    let root_elem = doc.root_element();
    let mut sheets = Vec::new();

    for (idx, sheet_node) in root_elem
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "sheet")
        .enumerate()
    {
        let Some(root_topic_node) = sheet_node
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "topic")
        else {
            continue;
        };

        let sheet_title = sheet_node
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "title")
            .map(collect_xml_element_text)
            .map(|s| clean_raw_text(&s))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("画布 {}", idx + 1));

        let mut topic_count = 0usize;
        let root = parse_xml_topic(root_topic_node, 0, &mut topic_count);
        sheets.push(XmindSheet {
            title: sheet_title,
            root,
        });
    }

    Ok(sheets)
}

fn parse_xml_topic(
    node: roxmltree::Node<'_, '_>,
    depth: usize,
    topic_count: &mut usize,
) -> XmindTopic {
    let mut topic = XmindTopic::default();
    if depth > MAX_XMIND_TREE_DEPTH || *topic_count >= MAX_XMIND_TOPICS_PER_SHEET {
        return topic;
    }
    *topic_count += 1;

    if let Some(href) = node
        .attributes()
        .find(|a| a.name() == "href")
        .map(|a| a.value().trim())
    {
        if href.starts_with("http://") || href.starts_with("https://") {
            topic.href = Some(href.to_string());
        }
    }

    for child in node.children().filter(|n| n.is_element()) {
        match child.tag_name().name() {
            "title" => {
                topic.title = clean_raw_text(&collect_xml_element_text(child));
            }
            "notes" => {
                let plain = child
                    .children()
                    .find(|n| n.is_element() && n.tag_name().name() == "plain")
                    .map(collect_xml_element_text)
                    .map(|s| s.replace("\r\n", "\n").trim().to_string())
                    .filter(|s| !s.is_empty());
                let html = plain.or_else(|| {
                    child
                        .children()
                        .find(|n| n.is_element() && n.tag_name().name() == "html")
                        .map(collect_xml_html_text)
                        .map(|s| s.replace("\r\n", "\n").trim().to_string())
                        .filter(|s| !s.is_empty())
                });
                topic.notes = html;
            }
            "labels" => {
                for label in child
                    .children()
                    .filter(|n| n.is_element() && n.tag_name().name() == "label")
                {
                    let text = label.text().unwrap_or("").trim();
                    if !text.is_empty() {
                        topic.labels.push(text.to_string());
                    }
                }
            }
            "marker-refs" => {
                for marker in child
                    .children()
                    .filter(|n| n.is_element() && n.tag_name().name() == "marker-ref")
                {
                    if let Some(id) = marker.attribute("marker-id") {
                        topic.markers.push(id.trim().to_string());
                    }
                }
            }
            "img" => {
                if let Some(src) = child
                    .attributes()
                    .find(|a| a.name() == "src")
                    .map(|a| a.value())
                {
                    if let Some(res_path) = normalize_xmind_resource_path(src) {
                        topic.image_resource = Some(res_path);
                    }
                }
            }
            "children" => {
                for group in child
                    .children()
                    .filter(|n| n.is_element() && n.tag_name().name() == "topics")
                {
                    let group_type = group.attribute("type").unwrap_or("attached");
                    for sub in group
                        .children()
                        .filter(|n| n.is_element() && n.tag_name().name() == "topic")
                    {
                        if *topic_count >= MAX_XMIND_TOPICS_PER_SHEET {
                            break;
                        }
                        let parsed_sub = parse_xml_topic(sub, depth + 1, topic_count);
                        match group_type {
                            "detached" => topic.detached.push(parsed_sub),
                            "summary" => topic.summaries.push(parsed_sub),
                            _ => topic.attached.push(parsed_sub),
                        }
                    }
                }
            }
            _ => {}
        }
    }

    topic
}

fn collect_xml_element_text(node: roxmltree::Node<'_, '_>) -> String {
    let mut out = String::new();
    for desc in node.descendants() {
        if desc.is_text() {
            if let Some(t) = desc.text() {
                out.push_str(t);
            }
        }
    }
    out
}

fn collect_xml_html_text(node: roxmltree::Node<'_, '_>) -> String {
    fn walk(n: roxmltree::Node<'_, '_>, out: &mut String) {
        if n.is_text() {
            if let Some(t) = n.text() {
                out.push_str(t);
            }
            return;
        }
        if !n.is_element() {
            return;
        }
        let name = n.tag_name().name();
        if name == "br" {
            out.push('\n');
            return;
        }
        for child in n.children() {
            walk(child, out);
        }
        if matches!(name, "p" | "div" | "li" | "h1" | "h2" | "h3" | "tr") && !out.ends_with('\n')
        {
            out.push('\n');
        }
    }
    let mut out = String::new();
    walk(node, &mut out);
    out
}

fn normalize_xmind_resource_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim().replace('\\', "/");
    let stripped = trimmed
        .strip_prefix("xap:")
        .unwrap_or(&trimmed)
        .trim_start_matches('/');
    if stripped.starts_with("resources/") && !stripped.contains("..") {
        Some(stripped.to_string())
    } else {
        None
    }
}

fn collect_and_persist_sheet_images<R: Read + Seek>(
    root: &Path,
    doc_id: &str,
    archive: &mut ZipArchive<R>,
    topic: &XmindTopic,
    image_map: &mut HashMap<String, String>,
    warnings: &mut Vec<String>,
) {
    if let Some(res_path) = &topic.image_resource {
        if !image_map.contains_key(res_path) {
            match read_zip_entry_bytes(archive, res_path, MAX_XMIND_IMAGE_BYTES) {
                Ok(Some(bytes)) => match persist_embedded_media_for_document(root, doc_id, &bytes) {
                    Ok(asset) => {
                        image_map.insert(res_path.clone(), asset.media_id);
                    }
                    Err(err) => {
                        warnings.push(format!("内嵌图片 {res_path} 已跳过：{err}"));
                    }
                },
                Ok(None) => {
                    warnings.push(format!("未在 XMind 包中找到引用的图片：{res_path}"));
                }
                Err(err) => {
                    warnings.push(err);
                }
            }
        }
    }

    for child in topic
        .attached
        .iter()
        .chain(topic.detached.iter())
        .chain(topic.summaries.iter())
    {
        collect_and_persist_sheet_images(root, doc_id, archive, child, image_map, warnings);
    }
}

fn clean_raw_text(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_string()
}

fn strip_html_to_text(html: &str) -> String {
    let with_breaks = html
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p>", "\n")
        .replace("</div>", "\n")
        .replace("</li>", "\n");

    let mut out = String::with_capacity(with_breaks.len());
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }

    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn topic_is_completely_empty(topic: &XmindTopic) -> bool {
    topic.title.is_empty()
        && topic.notes.is_none()
        && topic.image_resource.is_none()
        && topic.attached.iter().all(topic_is_completely_empty)
        && topic.detached.iter().all(topic_is_completely_empty)
        && topic.summaries.iter().all(topic_is_completely_empty)
}

fn format_markers_prefix(markers: &[String]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for m in markers {
        let token = match m.as_str() {
            "priority-1" => Some("[P1]"),
            "priority-2" => Some("[P2]"),
            "priority-3" => Some("[P3]"),
            "priority-4" => Some("[P4]"),
            "priority-5" => Some("[P5]"),
            "priority-6" => Some("[P6]"),
            "priority-7" => Some("[P7]"),
            "priority-8" => Some("[P8]"),
            "priority-9" => Some("[P9]"),
            "task-done" => Some("☑"),
            "task-cross" => Some("☒"),
            "task-pause" => Some("⏸"),
            "task-start" | "task-oct" | "task-quarter" | "task-3oct" | "task-half"
            | "task-5oct" | "task-3quar" | "task-7oct" => Some("◐"),
            _ => None,
        };
        if let Some(t) = token {
            let s = t.to_string();
            if !parts.contains(&s) {
                parts.push(s);
            }
        }
    }
    parts.join(" ")
}

fn encode_inline_node_text(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("&#10;")
}

fn format_topic_label(
    topic: &XmindTopic,
    fallback: &str,
    prefix_override: Option<&str>,
) -> String {
    let mut segments: Vec<String> = Vec::new();
    if let Some(prefix) = prefix_override {
        if !prefix.is_empty() {
            segments.push(prefix.to_string());
        }
    }
    let marker_prefix = format_markers_prefix(&topic.markers);
    if !marker_prefix.is_empty() {
        segments.push(marker_prefix);
    }

    let raw_title = encode_inline_node_text(&topic.title);
    let title_text = if raw_title.is_empty() {
        fallback.to_string()
    } else if let Some(href) = &topic.href {
        let safe_label = raw_title.replace('[', "\\[").replace(']', "\\]");
        format!("[{safe_label}]({href})")
    } else {
        raw_title
    };
    segments.push(title_text);

    if !topic.labels.is_empty() {
        segments.push(format!("`{}`", topic.labels.join(" · ")));
    }

    segments.join(" ")
}

struct MarkdownEmitCtx<'a> {
    lines: Vec<String>,
    notes: JsonMap<String, JsonValue>,
    note_counter: usize,
    all_labels: HashSet<String>,
    image_map: &'a HashMap<String, String>,
}

impl<'a> MarkdownEmitCtx<'a> {
    fn next_note_marker(&mut self, note_text: &str) -> String {
        self.note_counter += 1;
        let node_id = format!("xm{}", self.note_counter);
        let clipped: String = note_text.trim().chars().take(MAX_NODE_NOTE_CHARS).collect();
        self.notes.insert(node_id.clone(), JsonValue::String(clipped));
        format!(" <!-- seamind:id={node_id} -->")
    }

    fn emit_topic(
        &mut self,
        topic: &XmindTopic,
        depth: usize,
        fallback_title: &str,
        prefix_override: Option<&str>,
    ) {
        for label in &topic.labels {
            self.all_labels.insert(label.clone());
        }

        let media_id = topic
            .image_resource
            .as_ref()
            .and_then(|res| self.image_map.get(res));
        let has_title = !topic.title.trim().is_empty();

        let label = if !has_title && media_id.is_some() {
            let id = media_id.expect("checked");
            format!("![](seamind-media:{id})")
        } else {
            format_topic_label(topic, fallback_title, prefix_override)
        };

        let note_suffix = topic
            .notes
            .as_deref()
            .filter(|n| !n.trim().is_empty())
            .map(|n| self.next_note_marker(n))
            .unwrap_or_default();

        match depth {
            0 => {
                self.lines.push(format!("# {label}{note_suffix}"));
            }
            1 => {
                self.lines.push(String::new());
                self.lines.push(format!("## {label}{note_suffix}"));
            }
            _ => {
                let indent = "  ".repeat(depth.saturating_sub(2));
                self.lines.push(format!("{indent}- {label}{note_suffix}"));
            }
        }

        // If node has both title text and an embedded image, add image cleanly as direct child bullet
        if has_title {
            if let Some(id) = media_id {
                let child_depth = depth + 1;
                if child_depth == 1 {
                    self.lines.push(String::new());
                    self.lines.push(format!("## ![](seamind-media:{id})"));
                } else {
                    let indent = "  ".repeat(child_depth.saturating_sub(2));
                    self.lines.push(format!("{indent}- ![](seamind-media:{id})"));
                }
            }
        }

        for child in &topic.attached {
            self.emit_topic(child, depth + 1, "分支节点", None);
        }

        for summary in &topic.summaries {
            self.emit_topic(summary, depth + 1, "概要", Some("[概要]"));
        }

        if depth > 0 && !topic.detached.is_empty() {
            for floating in &topic.detached {
                self.emit_topic(floating, depth + 1, "游离主题", Some("[游离]"));
            }
        }
    }
}

pub(crate) fn render_sheet_to_seamind_markdown(
    sheet: &XmindSheet,
    fallback_root_title: &str,
    image_map: &HashMap<String, String>,
) -> (String, Vec<String>) {
    let mut ctx = MarkdownEmitCtx {
        lines: Vec::new(),
        notes: JsonMap::new(),
        note_counter: 0,
        all_labels: HashSet::new(),
        image_map,
    };

    ctx.emit_topic(&sheet.root, 0, fallback_root_title, None);

    if !sheet.root.detached.is_empty() {
        ctx.lines.push(String::new());
        ctx.lines.push("## 游离主题".to_string());
        for floating in &sheet.root.detached {
            ctx.emit_topic(floating, 2, "游离主题", None);
        }
    }

    let body = ctx.lines.join("\n").trim().to_string();
    let mut sorted_labels: Vec<String> = ctx.all_labels.into_iter().collect();
    sorted_labels.sort();

    if ctx.notes.is_empty() {
        return (body, sorted_labels);
    }

    let mut yaml = String::from("---\nseamind:\n  notes:\n");
    for (k, v) in &ctx.notes {
        let encoded_val = serde_json::to_string(v).unwrap_or_else(|_| "\"\"".to_string());
        yaml.push_str(&format!("    {k}: {encoded_val}\n"));
    }
    yaml.push_str("---\n\n");
    yaml.push_str(&body);
    (yaml, sorted_labels)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn make_zip(entries: &[(&str, &[u8])]) -> Cursor<Vec<u8>> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            for (name, data) in entries {
                zip.start_file(*name, opts).expect("start_file");
                std::io::Write::write_all(&mut zip, data).expect("write_all");
            }
            zip.finish().expect("finish");
        }
        cursor.set_position(0);
        cursor
    }

    #[test]
    fn parses_modern_xmind_json_with_notes_labels_markers_and_multisheets() {
        let content_json = r#"[
          {
            "id": "sheet-1",
            "title": "计算机系统",
            "rootTopic": {
              "id": "root",
              "title": "CO 0\n计算机系统概述",
              "notes": { "plain": { "content": "全章核心总览\n注意总线周期" } },
              "children": {
                "attached": [
                  {
                    "id": "t1",
                    "title": "冯·诺依曼结构",
                    "labels": ["必考", "基础"],
                    "markers": [{"markerId": "priority-1"}, {"markerId": "task-done"}],
                    "href": "https://example.com/von-neumann",
                    "children": {
                      "attached": [
                        {
                          "id": "t1a",
                          "title": "五大部件",
                          "children": {
                            "attached": [
                              { "id": "t1a1", "title": "运算器 ALU" },
                              { "id": "t1a2", "title": "控制器 CU" }
                            ]
                          }
                        }
                      ]
                    }
                  }
                ],
                "detached": [
                  { "id": "d1", "title": "性能指标 CPI" }
                ]
              }
            }
          }
        ]"#;

        let cursor = make_zip(&[("content.json", content_json.as_bytes())]);
        let parsed = parse_xmind_reader(cursor, "CO_0_计算机系统概述").expect("parse json");
        assert_eq!(parsed.format, "json");
        assert_eq!(parsed.sheets.len(), 1);

        let (md, labels) =
            render_sheet_to_seamind_markdown(&parsed.sheets[0], "CO 0", &HashMap::new());
        assert!(md.starts_with("---\nseamind:\n  notes:\n    xm1:"));
        assert!(md.contains("# CO 0&#10;计算机系统概述 <!-- seamind:id=xm1 -->"));
        assert!(md.contains("## [P1] ☑ [冯·诺依曼结构](https://example.com/von-neumann) `必考 · 基础`"));
        assert!(md.contains("- 五大部件"));
        assert!(md.contains("  - 运算器 ALU"));
        assert!(md.contains("## 游离主题\n- 性能指标 CPI"));
        assert_eq!(labels, vec!["基础".to_string(), "必考".to_string()]);
    }

    #[test]
    fn parses_legacy_xmind8_content_xml_with_notes_html_and_markers() {
        let content_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:xlink="http://www.w3.org/1999/xlink">
  <sheet id="s1">
    <title>存储系统</title>
    <topic id="r1">
      <title>存储器层次</title>
      <children>
        <topics type="attached">
          <topic id="c1" xlink:href="https://csapp.cs.cmu.edu/">
            <title>Cache 高速缓存</title>
            <marker-refs>
              <marker-ref marker-id="priority-2"/>
            </marker-refs>
            <notes>
              <html><p>直接映射与组相联</p><p>LRU 替换算法</p></html>
            </notes>
            <children>
              <topics type="attached">
                <topic id="c1a"><title>命中率计算</title></topic>
              </topics>
            </children>
          </topic>
        </topics>
      </children>
    </topic>
  </sheet>
</xmap-content>"#;

        let cursor = make_zip(&[("content.xml", content_xml.as_bytes())]);
        let parsed = parse_xmind_reader(cursor, "CO_2_存储系统").expect("parse xml");
        assert_eq!(parsed.format, "xml");
        assert_eq!(parsed.sheets.len(), 1);

        let (md, _) =
            render_sheet_to_seamind_markdown(&parsed.sheets[0], "存储系统", &HashMap::new());
        assert!(md.contains("seamind:\n  notes:\n    xm1: \"直接映射与组相联\\nLRU 替换算法\""));
        assert!(md.contains("# 存储器层次"));
        assert!(md.contains("## [P2] [Cache 高速缓存](https://csapp.cs.cmu.edu/) <!-- seamind:id=xm1 -->"));
        assert!(md.contains("- 命中率计算"));
    }
}
