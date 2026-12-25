import type { IdeLanguageId } from '../ide-types';
import type { IdeCompletionEntry } from './types';

export interface DocumentSymbolAnalysis {
  symbols: IdeCompletionEntry[];
  /** Maps local variable/alias names (e.g. `my_df`, `numpy_mod`) to member catalog keys (e.g. `df`, `np`). */
  memberAliases: Map<string, string>;
}

const MAX_SCAN_CHARS = 120_000;

interface CacheSlot {
  key: string;
  result: DocumentSymbolAnalysis;
}

const analysisCache: CacheSlot[] = [];
const MAX_CACHE_ENTRIES = 12;

function cacheKey(language: IdeLanguageId, text: string): string {
  const len = text.length;
  const head = text.slice(0, 64);
  const mid = text.slice(Math.floor(len / 2), Math.floor(len / 2) + 64);
  const tail = text.slice(Math.max(0, len - 64));
  return `${language}:${len}:${head}:${mid}:${tail}`;
}

/**
 * Lightweight single-pass Tier-2 symbol & type-alias extractor for the active document.
 * Surfaces user-defined functions, classes, variables, and inferred module/DataFrame aliases
 * in < 2ms with zero external dependencies.
 */
export function extractDocumentSymbols(
  text: string,
  language: IdeLanguageId,
): DocumentSymbolAnalysis {
  const slice =
    text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
  const key = cacheKey(language, slice);
  for (let i = analysisCache.length - 1; i >= 0; i -= 1) {
    if (analysisCache[i].key === key) {
      return analysisCache[i].result;
    }
  }

  const seen = new Map<string, IdeCompletionEntry>();
  const memberAliases = new Map<string, string>();

  const register = (entry: IdeCompletionEntry) => {
    if (!entry.label || entry.label.length < 2) return;
    const prev = seen.get(entry.label);
    if (!prev || (entry.boost ?? 0) > (prev.boost ?? 0)) {
      seen.set(entry.label, entry);
    }
  };

  if (language === 'python') {
    for (const m of slice.matchAll(
      /^[ \t]*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/gm,
    )) {
      const name = m[1];
      const params = m[2].trim();
      register({
        label: name,
        type: 'function',
        detail: `(${params})`,
        info: '当前文件定义的函数',
        snippet: params && params !== 'self' ? `${name}(\${})` : `${name}()`,
        boost: 26,
      });
      for (const rawParam of params.split(',')) {
        const pname = rawParam.split(/[=:]/)[0].replace(/^\*+/, '').trim();
        if (
          pname &&
          pname !== 'self' &&
          pname !== 'cls' &&
          /^[A-Za-z_]\w*$/.test(pname)
        ) {
          register({
            label: pname,
            type: 'variable',
            detail: 'param',
            boost: 14,
          });
        }
      }
    }
    for (const m of slice.matchAll(/^[ \t]*class\s+([A-Za-z_]\w*)/gm)) {
      register({
        label: m[1],
        type: 'class',
        detail: '当前文件类',
        boost: 26,
      });
    }
    // Import alias tracking (`import numpy as np`, `import pandas as pd`, `import torch.nn as nn`, etc.)
    for (const m of slice.matchAll(
      /^[ \t]*import\s+([\w.]+)(?:\s+as\s+([A-Za-z_]\w*))?/gm,
    )) {
      const mod = m[1];
      const alias = m[2] || mod.split('.')[0];
      register({
        label: alias,
        type: 'namespace',
        detail: `import ${mod}`,
        boost: 22,
      });
      if (mod === 'numpy') memberAliases.set(alias, 'np');
      else if (mod === 'pandas') memberAliases.set(alias, 'pd');
      else if (mod === 'matplotlib.pyplot') memberAliases.set(alias, 'plt');
      else if (mod === 'torch') memberAliases.set(alias, 'torch');
      else if (mod === 'torch.nn') memberAliases.set(alias, 'nn');
      else if (mod === 'torch.nn.functional') memberAliases.set(alias, 'F');
      else if (
        mod === 'os' ||
        mod === 'sys' ||
        mod === 'json' ||
        mod === 'math'
      ) {
        memberAliases.set(alias, mod);
      }
    }
    for (const m of slice.matchAll(
      /^[ \t]*from\s+([\w.]+)\s+import\s+([^\n#]+)/gm,
    )) {
      const fromMod = m[1];
      for (const item of m[2].split(',')) {
        const parts = item.trim().split(/\s+as\s+/);
        const orig = parts[0]?.trim();
        const alias = (parts[1] ?? orig)?.trim();
        if (alias && /^[A-Za-z_]\w*$/.test(alias)) {
          register({
            label: alias,
            type: 'variable',
            detail: `from ${fromMod}`,
            boost: 20,
          });
          if (fromMod === 'torch' && orig === 'nn')
            memberAliases.set(alias, 'nn');
          if (fromMod === 'torch.nn' && orig === 'functional')
            memberAliases.set(alias, 'F');
          if (fromMod === 'matplotlib' && orig === 'pyplot')
            memberAliases.set(alias, 'plt');
        }
      }
    }
    // Variable & DataFrame / tensor assignment detection
    for (const m of slice.matchAll(
      /^[ \t]*([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*([^\n]+)/gm,
    )) {
      const varName = m[1];
      const rhs = m[2];
      register({
        label: varName,
        type: 'variable',
        detail: '当前文件变量',
        boost: 18,
      });
      if (/\b(?:pd|pandas)\.(?:read_\w+|DataFrame|concat|merge)\b/.test(rhs)) {
        memberAliases.set(varName, 'df');
      }
    }
  } else if (language === 'typescript' || language === 'javascript') {
    for (const m of slice.matchAll(
      /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g,
    )) {
      register({
        label: m[1],
        type: 'function',
        detail: `(${m[2].trim()})`,
        info: '当前文件定义的函数',
        snippet: m[2].trim() ? `${m[1]}(\${})` : `${m[1]}()`,
        boost: 26,
      });
    }
    for (const m of slice.matchAll(
      /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g,
    )) {
      register({
        label: m[1],
        type: 'function',
        detail: 'arrow fn',
        info: '当前文件定义的箭头函数',
        snippet: `${m[1]}(\${})`,
        boost: 25,
      });
    }
    for (const m of slice.matchAll(
      /\b(?:export\s+)?(?:class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
    )) {
      register({
        label: m[1],
        type: 'class',
        detail: '当前文件类型/类',
        boost: 24,
      });
    }
    for (const m of slice.matchAll(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\b/g,
    )) {
      register({
        label: m[1],
        type: 'variable',
        detail: '当前文件变量',
        boost: 18,
      });
    }
  } else if (language === 'java') {
    for (const m of slice.matchAll(
      /\b(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/g,
    )) {
      register({
        label: m[1],
        type: 'class',
        detail: '当前文件类型',
        boost: 26,
      });
    }
    for (const m of slice.matchAll(
      /\b(?:public|private|protected|static|final|\s)+[\w<>[\]]+\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?\{/g,
    )) {
      const name = m[1];
      if (!/^(?:if|for|while|switch|catch|return|new)$/.test(name)) {
        register({
          label: name,
          type: 'method',
          detail: `(${m[2].trim()})`,
          info: '当前文件定义的方法',
          snippet: m[2].trim() ? `${name}(\${})` : `${name}()`,
          boost: 25,
        });
      }
    }
    for (const m of slice.matchAll(
      /\b(?:int|long|double|float|boolean|char|String|var|List|Map|Set|ArrayList|HashMap|Optional)(?:<[^>]+>)?(?:\[\])?\s+([A-Za-z_]\w*)\b/g,
    )) {
      register({
        label: m[1],
        type: 'variable',
        detail: '局部变量/字段',
        boost: 18,
      });
    }
  } else if (language === 'c' || language === 'cpp' || language === 'cuda') {
    for (const m of slice.matchAll(
      /\b(?:struct|class|enum(?:\s+class)?|union)\s+([A-Za-z_]\w*)/g,
    )) {
      register({
        label: m[1],
        type: 'class',
        detail: '当前文件类型',
        boost: 25,
      });
    }
    for (const m of slice.matchAll(
      /^[ \t]*(?:static\s+|inline\s+|const\s+|unsigned\s+|virtual\s+|constexpr\s+)*[\w:*&<>]+\s+([A-Za-z_]\w*)\s*\(([^;{}]*)\)\s*(?:const\s*)?\{/gm,
    )) {
      const name = m[1];
      if (!/^(?:if|for|while|switch|catch)$/.test(name)) {
        register({
          label: name,
          type: 'function',
          detail: `(${m[2].trim()})`,
          info: '当前文件定义的函数',
          snippet:
            m[2].trim() && m[2].trim() !== 'void'
              ? `${name}(\${})`
              : `${name}()`,
          boost: 25,
        });
      }
    }
    for (const m of slice.matchAll(/^[ \t]*#define\s+([A-Za-z_]\w*)/gm)) {
      register({ label: m[1], type: 'constant', detail: '#define', boost: 22 });
    }
  } else if (language === 'r') {
    for (const m of slice.matchAll(
      /\b([A-Za-z.][A-Za-z0-9_.]*)\s*(?:<-|=)\s*function\s*\(([^)]*)\)/g,
    )) {
      register({
        label: m[1],
        type: 'function',
        detail: `function(${m[2].trim()})`,
        info: '当前文件定义的 R 函数',
        snippet: m[2].trim() ? `${m[1]}(\${})` : `${m[1]}()`,
        boost: 26,
      });
    }
    for (const m of slice.matchAll(
      /^[ \t]*([A-Za-z.][A-Za-z0-9_.]*)\s*(?:<-|=)\s*(?!function\b)/gm,
    )) {
      register({
        label: m[1],
        type: 'variable',
        detail: '当前文件对象',
        boost: 18,
      });
    }
  } else if (language === 'rust') {
    for (const m of slice.matchAll(
      /\b(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g,
    )) {
      register({
        label: m[1],
        type: 'function',
        detail: `(${m[2].trim()})`,
        snippet:
          m[2].trim() && m[2].trim() !== '&self'
            ? `${m[1]}(\${})`
            : `${m[1]}()`,
        boost: 25,
      });
    }
    for (const m of slice.matchAll(
      /\b(?:pub\s+)?(?:struct|enum|trait|type)\s+([A-Za-z_]\w*)/g,
    )) {
      register({
        label: m[1],
        type: 'class',
        detail: '当前文件类型',
        boost: 24,
      });
    }
    for (const m of slice.matchAll(/\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\b/g)) {
      register({
        label: m[1],
        type: 'variable',
        detail: '局部变量',
        boost: 18,
      });
    }
  }

  // Lightweight word-based identifier harvest (excluding tiny 1-2 char tokens)
  const wordRe =
    language === 'r'
      ? /\b[A-Za-z][A-Za-z0-9_.]{2,40}\b/g
      : /\b[A-Za-z_$][A-Za-z0-9_$]{2,40}\b/g;
  let wordCount = 0;
  for (const m of slice.matchAll(wordRe)) {
    const w = m[0];
    if (!seen.has(w)) {
      seen.set(w, { label: w, type: 'text', detail: '文档词项', boost: -10 });
      wordCount += 1;
      if (wordCount >= 180) break;
    }
  }

  const result: DocumentSymbolAnalysis = {
    symbols: Array.from(seen.values()),
    memberAliases,
  };
  analysisCache.push({ key, result });
  if (analysisCache.length > MAX_CACHE_ENTRIES) {
    analysisCache.shift();
  }
  return result;
}
