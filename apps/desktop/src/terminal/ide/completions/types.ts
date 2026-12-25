import { snippetCompletion, type Completion } from '@codemirror/autocomplete';

export type IdeCompletionKind =
  | 'function'
  | 'method'
  | 'keyword'
  | 'class'
  | 'interface'
  | 'type'
  | 'variable'
  | 'constant'
  | 'property'
  | 'namespace'
  | 'snippet'
  | 'text';

export interface IdeCompletionEntry {
  label: string;
  type: IdeCompletionKind;
  detail?: string;
  info?: string;
  /** Plain text replacement (if omitted, uses `label`). */
  apply?: string;
  /** CodeMirror snippet template (e.g. `print(${})` or `for ${1:i} in ${2:items}:\n    ${}`). */
  snippet?: string;
  /** Ranking boost (-99 to +99). Higher appears first on equal match quality. */
  boost?: number;
}

/**
 * Converts standard LSP snippet syntax (`$1`, `$0`, `${1:text}`, `${1|a,b|}`)
 * into CodeMirror 6 `snippetCompletion` template syntax (`${1:}`, `${}`, `${1:text}`).
 */
export function lspSnippetToCodeMirrorTemplate(raw: string): string {
  // Replace choice placeholders `${1|opt1,opt2|}` -> `${1:opt1}`
  let out = raw.replace(
    /\$\{(\d+)\|([^,|}]*)[^|}]*\|\}/g,
    (_m, idx: string, first: string) => `\${${idx}:${first}}`,
  );
  // Replace `${0}` or `$0` -> `${}` (final cursor position)
  out = out.replace(/\$\{0(?::[^}]*)?\}|\$0\b/g, '${}');
  // Replace bare `$1`, `$2`, ... -> `${1:}`, `${2:}`, ...
  out = out.replace(/\$(\d+)\b/g, (_m, idx: string) => `\${${idx}:}`);
  return out;
}

/**
 * Converts a declarative `IdeCompletionEntry` into a CodeMirror `Completion` object.
 */
export function toCodeMirrorCompletion(entry: IdeCompletionEntry): Completion {
  if (entry.snippet) {
    return snippetCompletion(entry.snippet, {
      label: entry.label,
      type: entry.type,
      detail: entry.detail,
      info: entry.info,
      boost: entry.boost,
    });
  }
  return {
    label: entry.label,
    type: entry.type,
    detail: entry.detail,
    info: entry.info,
    apply: entry.apply,
    boost: entry.boost,
  };
}

export function fnEntry(
  label: string,
  snippet: string,
  detail: string,
  info: string,
  boost = 10,
): IdeCompletionEntry {
  return { label, type: 'function', snippet, detail, info, boost };
}

export function methodEntry(
  label: string,
  snippet: string,
  detail: string,
  info: string,
  boost = 12,
): IdeCompletionEntry {
  return { label, type: 'method', snippet, detail, info, boost };
}

export function propEntry(
  label: string,
  detail: string,
  info?: string,
  boost = 10,
): IdeCompletionEntry {
  return { label, type: 'property', detail, info, boost };
}

export function kwEntry(
  label: string,
  detail = 'keyword',
  snippet?: string,
  boost = 4,
): IdeCompletionEntry {
  return { label, type: 'keyword', detail, snippet, boost };
}

export function snippetEntry(
  label: string,
  snippet: string,
  detail: string,
  info: string,
  boost = 16,
): IdeCompletionEntry {
  return { label, type: 'snippet', snippet, detail, info, boost };
}

export function classEntry(
  label: string,
  detail: string,
  info?: string,
  snippet?: string,
  boost = 8,
): IdeCompletionEntry {
  return { label, type: 'class', detail, info, snippet, boost };
}
