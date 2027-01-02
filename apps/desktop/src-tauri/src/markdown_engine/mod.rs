//! Rust Native Markdown Chunking & `pulldown-latex` Batch MathML Preprocessor.
//!
//! Offloads heavy parsing of long MinerU academic papers and multi-thousand-line
//! Markdown notes off the JS main thread into Rust:
//! - Splits long documents into clean heading-aligned virtual chunks with byte/line spans
//! - Batch-compiles LaTeX formulas into MathML using `pulldown-latex` across worker threads

use pulldown_latex::{config::DisplayMode, push_mathml, Parser, RenderConfig, Storage};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LatexCompileItem {
    pub id: String,
    pub latex: String,
    pub display: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LatexCompileResult {
    pub id: String,
    pub mathml: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownSectionChunk {
    pub index: usize,
    pub heading: Option<String>,
    pub level: u8,
    pub start_line: usize,
    pub end_line: usize,
    pub char_count: usize,
    pub math_block_count: usize,
    pub markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkedMarkdownDocument {
    pub total_lines: usize,
    pub total_chars: usize,
    pub total_math_blocks: usize,
    pub chunks: Vec<MarkdownSectionChunk>,
}

pub struct NativeMarkdownEngine;

impl NativeMarkdownEngine {
    pub fn compile_latex_item(item: &LatexCompileItem) -> LatexCompileResult {
        let trimmed = item.latex.trim();
        if trimmed.is_empty() || trimmed.len() > 24_000 {
            return LatexCompileResult {
                id: item.id.clone(),
                mathml: None,
                error: Some("Empty or oversized LaTeX formula".into()),
            };
        }
        let storage = Storage::new();
        let config = RenderConfig {
            display_mode: if item.display {
                DisplayMode::Block
            } else {
                DisplayMode::Inline
            },
            ..RenderConfig::default()
        };
        let mut output = String::with_capacity(trimmed.len() * 3);
        match push_mathml(&mut output, Parser::new(trimmed, &storage), config) {
            Ok(()) => LatexCompileResult {
                id: item.id.clone(),
                mathml: Some(output),
                error: None,
            },
            Err(err) => LatexCompileResult {
                id: item.id.clone(),
                mathml: None,
                error: Some(format!("{err:?}")),
            },
        }
    }

    /// Splits a Markdown document into heading-aware virtualizable chunks while respecting
    /// fenced code blocks (` ``` `) and display math blocks (`$$`).
    pub fn chunk_document(markdown: &str, max_lines_per_chunk: usize) -> ChunkedMarkdownDocument {
        let max_lines = max_lines_per_chunk.clamp(24, 600);
        let lines: Vec<&str> = markdown.lines().collect();
        let total_lines = lines.len();
        let total_chars = markdown.chars().count();

        let mut chunks: Vec<MarkdownSectionChunk> = Vec::new();
        let mut buf: Vec<&str> = Vec::new();
        let mut cur_heading: Option<String> = None;
        let mut cur_level: u8 = 0;
        let mut cur_start_line: usize = 1;
        let mut cur_math_blocks: usize = 0;
        let mut total_math_blocks: usize = 0;
        let mut in_fence = false;
        let mut in_math = false;

        let flush = |chunks: &mut Vec<MarkdownSectionChunk>,
                     buf: &mut Vec<&str>,
                     heading: &mut Option<String>,
                     level: &mut u8,
                     start_line: usize,
                     end_line: usize,
                     math_blocks: &mut usize| {
            if buf.is_empty() {
                return;
            }
            let text = buf.join("\n");
            let char_count = text.chars().count();
            chunks.push(MarkdownSectionChunk {
                index: chunks.len(),
                heading: heading.take(),
                level: *level,
                start_line,
                end_line,
                char_count,
                math_block_count: *math_blocks,
                markdown: text,
            });
            buf.clear();
            *level = 0;
            *math_blocks = 0;
        };

        for (idx, &line) in lines.iter().enumerate() {
            let line_no = idx + 1;
            let trimmed = line.trim();

            if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
                in_fence = !in_fence;
            } else if !in_fence && trimmed.starts_with("$$") {
                if trimmed.len() > 2 && trimmed.ends_with("$$") {
                    cur_math_blocks += 1;
                    total_math_blocks += 1;
                } else {
                    in_math = !in_math;
                    if in_math {
                        cur_math_blocks += 1;
                        total_math_blocks += 1;
                    }
                }
            }

            // Split cleanly at top/sub-level headings or when safe boundary hits max_lines
            let heading_info = if !in_fence && !in_math && trimmed.starts_with('#') {
                let hashes = trimmed.chars().take_while(|&c| c == '#').count();
                if (1..=6).contains(&hashes) && trimmed.as_bytes().get(hashes) == Some(&b' ') {
                    Some((hashes as u8, trimmed[hashes + 1..].trim().to_string()))
                } else {
                    None
                }
            } else {
                None
            };

            if let Some((lvl, title)) = heading_info {
                if !buf.is_empty() {
                    flush(
                        &mut chunks,
                        &mut buf,
                        &mut cur_heading,
                        &mut cur_level,
                        cur_start_line,
                        line_no.saturating_sub(1),
                        &mut cur_math_blocks,
                    );
                    cur_start_line = line_no;
                }
                cur_heading = Some(title);
                cur_level = lvl;
            } else if !in_fence && !in_math && buf.len() >= max_lines && trimmed.is_empty() {
                flush(
                    &mut chunks,
                    &mut buf,
                    &mut cur_heading,
                    &mut cur_level,
                    cur_start_line,
                    line_no.saturating_sub(1),
                    &mut cur_math_blocks,
                );
                cur_start_line = line_no + 1;
                continue;
            }

            buf.push(line);
        }

        flush(
            &mut chunks,
            &mut buf,
            &mut cur_heading,
            &mut cur_level,
            cur_start_line,
            total_lines.max(cur_start_line),
            &mut cur_math_blocks,
        );

        ChunkedMarkdownDocument {
            total_lines,
            total_chars,
            total_math_blocks,
            chunks,
        }
    }
}

#[tauri::command]
pub async fn markdown_precompile_latex_batch(
    items: Vec<LatexCompileItem>,
) -> Result<Vec<LatexCompileResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        items
            .iter()
            .map(NativeMarkdownEngine::compile_latex_item)
            .collect()
    })
    .await
    .map_err(|e| format!("Markdown LaTeX batch error: {e}"))
}

#[tauri::command]
pub async fn markdown_chunk_document(
    markdown: String,
    max_lines_per_chunk: Option<usize>,
) -> Result<ChunkedMarkdownDocument, String> {
    tauri::async_runtime::spawn_blocking(move || {
        NativeMarkdownEngine::chunk_document(&markdown, max_lines_per_chunk.unwrap_or(140))
    })
    .await
    .map_err(|e| format!("Markdown chunking error: {e}"))
}
