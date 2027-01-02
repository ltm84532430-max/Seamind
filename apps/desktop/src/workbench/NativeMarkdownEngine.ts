/**
 * OOP Native Rust Markdown Chunker & `pulldown-latex` MathML Preprocessor Client.
 *
 * Offloads heavy parsing of long MinerU papers and large Markdown documents into
 * Rust with seamless TypeScript fallback for web/test environments.
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktopRuntime } from '../pdf/PdfRenderStrategy';

export interface LatexCompileItem {
  id: string;
  latex: string;
  display: boolean;
}

export interface LatexCompileResult {
  id: string;
  mathml: string | null;
  error: string | null;
}

export interface MarkdownSectionChunk {
  index: number;
  heading: string | null;
  level: number;
  startLine: number;
  endLine: number;
  charCount: number;
  mathBlockCount: number;
  markdown: string;
}

export interface ChunkedMarkdownDocument {
  totalLines: number;
  totalChars: number;
  totalMathBlocks: number;
  chunks: MarkdownSectionChunk[];
}

export class NativeMarkdownEngine {
  async precompileLatexBatch(
    items: readonly LatexCompileItem[],
  ): Promise<LatexCompileResult[] | null> {
    if (items.length === 0) return [];
    if (!isTauriDesktopRuntime()) return null;
    try {
      return await invoke<LatexCompileResult[]>(
        'markdown_precompile_latex_batch',
        { items },
      );
    } catch {
      return null;
    }
  }

  async chunkDocument(
    markdown: string,
    maxLinesPerChunk = 140,
  ): Promise<ChunkedMarkdownDocument> {
    if (isTauriDesktopRuntime()) {
      try {
        return await invoke<ChunkedMarkdownDocument>(
          'markdown_chunk_document',
          {
            markdown,
            maxLinesPerChunk,
          },
        );
      } catch {
        // Fall through to local TS chunker
      }
    }
    return this.chunkLocally(markdown, maxLinesPerChunk);
  }

  private chunkLocally(
    markdown: string,
    maxLinesPerChunk: number,
  ): ChunkedMarkdownDocument {
    const maxLines = Math.max(24, Math.min(600, maxLinesPerChunk));
    const lines = markdown.split(/\r?\n/);
    const chunks: MarkdownSectionChunk[] = [];
    let buf: string[] = [];
    let curHeading: string | null = null;
    let curLevel = 0;
    let curStart = 1;
    let curMath = 0;
    let totalMath = 0;
    let inFence = false;
    let inMath = false;

    const flush = (endLine: number) => {
      if (buf.length === 0) return;
      const text = buf.join('\n');
      chunks.push({
        index: chunks.length,
        heading: curHeading,
        level: curLevel,
        startLine: curStart,
        endLine,
        charCount: text.length,
        mathBlockCount: curMath,
        markdown: text,
      });
      buf = [];
      curHeading = null;
      curLevel = 0;
      curMath = 0;
    };

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const lineNo = i + 1;
      const trimmed = line.trim();
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        inFence = !inFence;
      } else if (!inFence && trimmed.startsWith('$$')) {
        if (trimmed.length > 2 && trimmed.endsWith('$$')) {
          curMath += 1;
          totalMath += 1;
        } else {
          inMath = !inMath;
          if (inMath) {
            curMath += 1;
            totalMath += 1;
          }
        }
      }
      const m = !inFence && !inMath ? trimmed.match(/^(#{1,6})\s+(.+)$/) : null;
      if (m) {
        if (buf.length > 0) {
          flush(lineNo - 1);
          curStart = lineNo;
        }
        curLevel = m[1]!.length;
        curHeading = m[2]!.trim();
      } else if (!inFence && !inMath && buf.length >= maxLines && !trimmed) {
        flush(lineNo - 1);
        curStart = lineNo + 1;
        continue;
      }
      buf.push(line);
    }
    flush(Math.max(curStart, lines.length));
    return {
      totalLines: lines.length,
      totalChars: markdown.length,
      totalMathBlocks: totalMath,
      chunks,
    };
  }
}

export const nativeMarkdownEngine = new NativeMarkdownEngine();
