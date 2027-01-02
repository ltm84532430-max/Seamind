import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippetCompletion,
} from '@codemirror/autocomplete';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView } from 'codemirror';
import type { MutableRefObject } from 'react';
import '../ide-completions.css';
import { ideApi } from '../ide-api';
import { isDeclarationNameContext } from '../ide-editor-ergonomics';
import type {
  IdeCompletionItem,
  IdeLanguageId,
  IdeWorkspaceSymbol,
} from '../ide-types';
import {
  C_CPP_GENERIC_MEMBERS,
  C_CPP_GLOBALS,
  C_CPP_HEADERS,
  CPP_EXTRA_GLOBALS,
  CPP_STD_MEMBERS,
} from './c-cpp';
import { extractDocumentSymbols } from './document-symbols';
import {
  CSS_PROPERTIES,
  CSS_VALUE_FUNCTIONS,
  CSS_VALUES_BY_PROPERTY,
  HTML_ATTRIBUTES,
  HTML_TAGS,
  JS_TS_GLOBALS,
  JS_TS_MEMBERS,
  TS_EXTRA_GLOBALS,
} from './frontend';
import { JAVA_GLOBALS, JAVA_MEMBERS } from './java';
import { PYTHON_GLOBALS, PYTHON_MEMBERS } from './python';
import {
  R_GLOBALS,
  R_PIPE_VERBS,
  RUST_GLOBALS,
  SQL_GLOBALS,
} from './r-sql-rust';
import {
  lspSnippetToCodeMirrorTemplate,
  toCodeMirrorCompletion,
  type IdeCompletionEntry,
} from './types';

export interface LocalCompletionRequest {
  language: IdeLanguageId;
  docText: string;
  lineText: string;
  /** 0-based column offset within `lineText`. */
  col: number;
  /** Absolute character offset of cursor in the document. */
  pos: number;
  explicit: boolean;
  workspaceSymbols?: readonly IdeWorkspaceSymbol[];
  currentRelativePath?: string;
}

export interface LocalCompletionOutput {
  from: number;
  options: Completion[];
  /** Useful for deciding whether to also query Tier-3 LSP. */
  isMemberTrigger: boolean;
  prefix: string;
}

function isInsideLineComment(
  language: IdeLanguageId,
  textBeforeCursor: string,
): boolean {
  // Naive but fast quote-aware check on the current line
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < textBeforeCursor.length; i += 1) {
    const ch = textBeforeCursor[i];
    const next = textBeforeCursor[i + 1] ?? '';
    if (ch === '\\' && (inSingle || inDouble)) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    if (inSingle || inDouble) continue;

    if (
      (language === 'python' || language === 'r' || language === 'shell') &&
      ch === '#'
    ) {
      return true;
    }
    if (
      (language === 'c' ||
        language === 'cpp' ||
        language === 'cuda' ||
        language === 'java' ||
        language === 'javascript' ||
        language === 'typescript' ||
        language === 'rust' ||
        language === 'css') &&
      ch === '/' &&
      next === '/'
    ) {
      return true;
    }
    if (language === 'sql' && ch === '-' && next === '-') {
      return true;
    }
  }
  return false;
}

function isInsideStringLiteral(textBeforeCursor: string): boolean {
  let quote: string | null = null;
  for (let i = 0; i < textBeforeCursor.length; i += 1) {
    const ch = textBeforeCursor[i];
    if (ch === '\\' && quote) {
      i += 1;
      continue;
    }
    if (!quote && (ch === '"' || ch === "'" || ch === '`')) {
      quote = ch;
    } else if (quote === ch) {
      quote = null;
    }
  }
  return quote !== null;
}

function dedupeEntries(
  entries: readonly IdeCompletionEntry[],
  excludeExact?: string,
): IdeCompletionEntry[] {
  const map = new Map<string, IdeCompletionEntry>();
  for (const e of entries) {
    if (excludeExact && e.label === excludeExact && e.type === 'text') {
      continue;
    }
    const prev = map.get(e.label);
    if (!prev || (e.boost ?? 0) > (prev.boost ?? 0)) {
      map.set(e.label, e);
    }
  }
  return Array.from(map.values());
}

function buildWorkspaceSymbolEntries(
  symbols: readonly IdeWorkspaceSymbol[] | undefined,
  currentRelativePath?: string,
): IdeCompletionEntry[] {
  if (!symbols || symbols.length === 0) return [];
  const out: IdeCompletionEntry[] = [];
  for (const sym of symbols) {
    if (currentRelativePath && sym.relativePath === currentRelativePath) {
      continue;
    }
    const shortFile = sym.relativePath.split('/').pop() ?? sym.relativePath;
    const isCallable = sym.kind === 'function' || sym.kind === 'method';
    out.push({
      label: sym.name,
      type:
        sym.kind === 'class' ||
        sym.kind === 'struct' ||
        sym.kind === 'interface' ||
        sym.kind === 'enum' ||
        sym.kind === 'trait'
          ? 'class'
          : isCallable
            ? 'function'
            : 'variable',
      detail: shortFile,
      info: `${sym.relativePath}:${sym.line}${sym.parent ? ` · ${sym.parent}` : ''}`,
      snippet: isCallable ? `${sym.name}(\${})` : undefined,
      boost: 15,
    });
  }
  return out;
}

/**
 * Pure Tier-1 (Language Builtins & Snippets) + Tier-2 (In-File & Project Symbols)
 * completion resolver. Runs in < 2ms with zero external dependencies.
 */
export function computeLocalCompletions(
  req: LocalCompletionRequest,
): LocalCompletionOutput | null {
  const { language, docText, lineText, col, pos, explicit } = req;
  const before = lineText.slice(0, col);

  // Skip comments unless user explicitly pressed Ctrl+Space
  if (!explicit && isInsideLineComment(language, before)) {
    return null;
  }

  // Skip auto-popup while naming a new function / class / type declaration
  // (e.g. `def buy`) so cross-file call snippets like `buy(${})` don't hijack it.
  if (!explicit && isDeclarationNameContext(language, before)) {
    return null;
  }

  // 1) C / C++ `#include <...>` header completion
  if (language === 'c' || language === 'cpp' || language === 'cuda') {
    const incMatch = before.match(/#\s*include\s*<([\w./-]*)$/);
    if (incMatch) {
      const prefix = incMatch[1];
      return {
        from: pos - prefix.length,
        options: C_CPP_HEADERS.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
  }

  // 2) HTML tag & attribute completion
  if (language === 'html') {
    const tagMatch = before.match(/<([A-Za-z!][\w-]*)$/);
    if (tagMatch) {
      const prefix = tagMatch[1];
      return {
        from: pos - prefix.length - 1,
        options: HTML_TAGS.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
    const attrMatch = before.match(
      /<[A-Za-z][\w-]*(?:\s+[^<>]*)?\s+([A-Za-z-]*)$/,
    );
    if (attrMatch && (explicit || attrMatch[1].length >= 1)) {
      const prefix = attrMatch[1];
      return {
        from: pos - prefix.length,
        options: HTML_ATTRIBUTES.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
    const bareHtml = before.match(/(?:^|[\s>])([A-Za-z!][\w-]*)$/);
    if (bareHtml && (explicit || bareHtml[1].length >= 1)) {
      const prefix = bareHtml[1];
      return {
        from: pos - prefix.length,
        options: HTML_TAGS.map(toCodeMirrorCompletion),
        isMemberTrigger: false,
        prefix,
      };
    }
    if (!explicit) return null;
  }

  // 3) CSS property & value completion
  if (language === 'css') {
    const valMatch = before.match(/([a-z-]+)\s*:\s*([a-zA-Z0-9_-]*)$/);
    if (valMatch) {
      const prop = valMatch[1].toLowerCase();
      const prefix = valMatch[2];
      const knownVals = CSS_VALUES_BY_PROPERTY[prop] ?? [];
      const entries: IdeCompletionEntry[] = [
        ...knownVals.map((v): IdeCompletionEntry => ({
          label: v,
          type: 'constant',
          detail: prop,
          boost: 26,
        })),
        ...CSS_VALUE_FUNCTIONS,
      ];
      return {
        from: pos - prefix.length,
        options: entries.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
    const propMatch = before.match(/(?:^|[{\s;])([a-z-]*)$/);
    if (propMatch && (explicit || propMatch[1].length >= 1)) {
      const prefix = propMatch[1];
      return {
        from: pos - prefix.length,
        options: CSS_PROPERTIES.map(toCodeMirrorCompletion),
        isMemberTrigger: false,
        prefix,
      };
    }
    if (!explicit) return null;
  }

  // Avoid noisy popup inside quoted strings (except explicit Ctrl+Space)
  if (!explicit && isInsideStringLiteral(before)) {
    return null;
  }

  const docAnalysis = extractDocumentSymbols(docText, language);

  // 4) C++ `std::` scope completion
  if (language === 'cpp' || language === 'c' || language === 'cuda') {
    const stdMatch = before.match(/\bstd::([\w]*)$/);
    if (stdMatch) {
      const prefix = stdMatch[1];
      return {
        from: pos - prefix.length,
        options: CPP_STD_MEMBERS.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
    const memberMatch = before.match(/(?:\.|->)([\w]*)$/);
    if (memberMatch) {
      const prefix = memberMatch[1];
      return {
        from: pos - prefix.length,
        options: C_CPP_GENERIC_MEMBERS.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
  }

  // 5) Dot-member completion (`np.`, `pd.`, `df.`, `System.out.`, `console.`, `arr.`, etc.)
  if (
    language === 'python' ||
    language === 'java' ||
    language === 'javascript' ||
    language === 'typescript'
  ) {
    const dotMatch = before.match(
      /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\.([\w$]*)$/,
    );
    if (dotMatch) {
      const rawObj = dotMatch[1];
      const prefix = dotMatch[2];
      const memberCatalog =
        language === 'python'
          ? PYTHON_MEMBERS
          : language === 'java'
            ? JAVA_MEMBERS
            : JS_TS_MEMBERS;

      const resolvedKey =
        (Object.hasOwn(memberCatalog, rawObj) ? rawObj : undefined) ??
        docAnalysis.memberAliases.get(rawObj) ??
        docAnalysis.memberAliases.get(rawObj.split('.').pop() ?? '');

      const specific = resolvedKey ? (memberCatalog[resolvedKey] ?? []) : [];
      const fallback = memberCatalog.__generic__ ?? [];
      const merged = dedupeEntries([...specific, ...fallback]);
      return {
        from: pos - prefix.length,
        options: merged.map(toCodeMirrorCompletion),
        isMemberTrigger: true,
        prefix,
      };
    }
  }

  // 6) R pipe verb boost after `%>%` or `|>`
  const isRPipeContext =
    language === 'r' && /(?:%>%|\|>)\s*[A-Za-z0-9_.]*$/.test(before);

  // 7) General identifier prefix match (triggers immediately on 1+ word char!)
  const wordRegex =
    language === 'r'
      ? /([A-Za-z][A-Za-z0-9_.]*)$/
      : language === 'rust'
        ? /([A-Za-z_][\w]*!?)$/
        : language === 'java'
          ? /(@?[A-Za-z_][\w]*)$/
          : /(#?[A-Za-z_$][\w$]*)$/;
  const wordMatch = before.match(wordRegex);
  const prefix = wordMatch ? wordMatch[1] : '';

  if (!explicit && !isRPipeContext && prefix.length < 1) {
    return null;
  }

  let builtins: readonly IdeCompletionEntry[] = [];
  switch (language) {
    case 'python':
      builtins = PYTHON_GLOBALS;
      break;
    case 'c':
      builtins = C_CPP_GLOBALS;
      break;
    case 'cpp':
    case 'cuda':
      builtins = [...C_CPP_GLOBALS, ...CPP_EXTRA_GLOBALS];
      break;
    case 'java':
      builtins = JAVA_GLOBALS;
      break;
    case 'javascript':
      builtins = JS_TS_GLOBALS;
      break;
    case 'typescript':
      builtins = [...JS_TS_GLOBALS, ...TS_EXTRA_GLOBALS];
      break;
    case 'r':
      builtins = isRPipeContext
        ? [...R_PIPE_VERBS, ...R_GLOBALS]
        : [...R_GLOBALS, ...R_PIPE_VERBS];
      break;
    case 'sql':
      builtins = SQL_GLOBALS;
      break;
    case 'rust':
      builtins = RUST_GLOBALS;
      break;
    default:
      builtins = [];
  }

  const wsEntries = buildWorkspaceSymbolEntries(
    req.workspaceSymbols,
    req.currentRelativePath,
  );

  const combined = dedupeEntries(
    [...builtins, ...docAnalysis.symbols, ...wsEntries],
    prefix,
  );
  if (combined.length === 0) return null;

  return {
    from: pos - prefix.length,
    options: combined.map(toCodeMirrorCompletion),
    isMemberTrigger: false,
    prefix,
  };
}

/**
 * Converts a raw Rust LSP `IdeCompletionItem` into a CodeMirror `Completion`,
 * preserving LSP snippet placeholders (`insertTextFormat === 2`).
 */
export function lspItemToCodeMirrorCompletion(
  item: IdeCompletionItem,
): Completion {
  const rawInsert = item.insertText?.trim();
  const isSnippet =
    item.insertTextFormat === 2 ||
    Boolean(rawInsert && /\$(?:\d+|\{\d+[^}]*\})/.test(rawInsert));

  if (isSnippet && rawInsert) {
    const cmTemplate = lspSnippetToCodeMirrorTemplate(rawInsert);
    return snippetCompletion(cmTemplate, {
      label: item.label,
      type: item.kind || 'text',
      detail: item.detail ?? 'LSP',
      info: item.documentation ?? undefined,
      boost: 38,
    });
  }

  return {
    label: item.label,
    type: item.kind || 'text',
    detail: item.detail ?? 'LSP',
    info: item.documentation ?? undefined,
    apply: rawInsert || item.label,
    boost: 35,
  };
}

/**
 * Merges Tier-3 LSP semantic completions with Tier-1 + Tier-2 local completions
 * without duplicates, letting LSP enrich types/docs while retaining local ergonomics.
 */
export function mergeLspWithLocalCompletions(
  localOptions: readonly Completion[],
  lspItems: readonly IdeCompletionItem[],
): Completion[] {
  if (lspItems.length === 0) return [...localOptions];
  const merged = new Map<string, Completion>();

  for (const item of lspItems) {
    const cm = lspItemToCodeMirrorCompletion(item);
    merged.set(cm.label, cm);
  }
  for (const opt of localOptions) {
    const existing = merged.get(opt.label);
    if (!existing) {
      merged.set(opt.label, opt);
    } else if (!existing.info && opt.info) {
      merged.set(opt.label, { ...existing, info: opt.info });
    }
  }
  return Array.from(merged.values());
}

export interface IdeCompletionRuntimeRefs {
  projectRootRef: MutableRefObject<string | undefined>;
  relativePathRef: MutableRefObject<string | undefined>;
  languageRef: MutableRefObject<IdeLanguageId>;
  lspEnabledRef: MutableRefObject<boolean>;
  workspaceSymbolsRef: MutableRefObject<readonly IdeWorkspaceSymbol[]>;
}

const LSP_RACE_TIMEOUT_MS = 850;

const tabAcceptCompletionExt: Extension = Prec.high(
  EditorView.domEventHandlers({
    keydown(event, view) {
      if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        completionStatus(view.state) === 'active'
      ) {
        if (acceptCompletion(view)) {
          event.preventDefault();
          return true;
        }
      }
      return false;
    },
  }),
);

/**
 * Creates the full Three-Tier CodeMirror 6 autocompletion Extension for Project IDE.
 */
export function createIdeCompletionExtension(
  refs: IdeCompletionRuntimeRefs,
): Extension {
  const hybridSource = async (
    context: CompletionContext,
  ): Promise<CompletionResult | null> => {
    const docText = context.state.doc.toString();
    const lineObj = context.state.doc.lineAt(context.pos);
    const col = context.pos - lineObj.from;
    const language = refs.languageRef.current;

    if (
      !context.explicit &&
      isDeclarationNameContext(language, lineObj.text.slice(0, col))
    ) {
      return null;
    }

    const local = computeLocalCompletions({
      language,
      docText,
      lineText: lineObj.text,
      col,
      pos: context.pos,
      explicit: context.explicit,
      workspaceSymbols: refs.workspaceSymbolsRef.current,
      currentRelativePath: refs.relativePathRef.current,
    });

    const root = refs.projectRootRef.current;
    const rel = refs.relativePathRef.current;
    const shouldQueryLsp =
      Boolean(root && rel && refs.lspEnabledRef.current) &&
      (context.explicit ||
        Boolean(local?.isMemberTrigger) ||
        (local?.prefix.length ?? 0) >= 2);

    let lspItems: IdeCompletionItem[] = [];
    if (shouldQueryLsp && root && rel) {
      try {
        const lspPromise = ideApi.lspComplete({
          root,
          relativePath: rel,
          language,
          line: lineObj.number,
          character: col + 1,
        });
        const timeoutPromise = new Promise<IdeCompletionItem[]>((resolve) => {
          window.setTimeout(() => resolve([]), LSP_RACE_TIMEOUT_MS);
        });
        lspItems = await Promise.race([lspPromise, timeoutPromise]);
      } catch {
        lspItems = [];
      }
    }

    if (context.aborted) return null;

    const options = mergeLspWithLocalCompletions(
      local?.options ?? [],
      lspItems,
    );
    if (options.length === 0) return null;

    const fallbackWord = context.matchBefore(/[\w$]+/);
    const from = local
      ? local.from
      : fallbackWord
        ? fallbackWord.from
        : context.pos;

    return {
      from,
      options,
      validFor: /^[@#A-Za-z0-9_$.!-]*$/,
    };
  };

  return [
    autocompletion({
      override: [hybridSource],
      activateOnTyping: true,
      activateOnTypingDelay: 35,
      maxRenderedOptions: 48,
      icons: true,
      closeOnBlur: true,
      optionClass: (c) => `ide-cm-opt is-${c.type ?? 'text'}`,
    }),
    tabAcceptCompletionExt,
  ];
}

/**
 * Lightweight instant Tier-1 + Tier-2 autocompletion Extension for Jupyter / CodeLab cells.
 */
export function createCodeLabCompletionExtension(
  languageRef: MutableRefObject<IdeLanguageId>,
  kindRef: MutableRefObject<'code' | 'markdown'>,
): Extension {
  const localSource = (context: CompletionContext): CompletionResult | null => {
    if (kindRef.current !== 'code') return null;
    const lineObj = context.state.doc.lineAt(context.pos);
    const local = computeLocalCompletions({
      language: languageRef.current,
      docText: context.state.doc.toString(),
      lineText: lineObj.text,
      col: context.pos - lineObj.from,
      pos: context.pos,
      explicit: context.explicit,
    });
    if (!local || local.options.length === 0) return null;
    return {
      from: local.from,
      options: local.options,
      validFor: /^[@#A-Za-z0-9_$.!-]*$/,
    };
  };

  return [
    autocompletion({
      override: [localSource],
      activateOnTyping: true,
      activateOnTypingDelay: 35,
      maxRenderedOptions: 40,
      icons: true,
      closeOnBlur: true,
      optionClass: (c) => `ide-cm-opt is-${c.type ?? 'text'}`,
    }),
    tabAcceptCompletionExt,
  ];
}
