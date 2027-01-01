import type { TerminalTab } from '../terminal-types';
import type {
  IdeEditorMode,
  IdeLanguageId,
  IdeSymbolItem,
  IdeTensorInspectItem,
} from './ide-types';

const RECENT_PROJECTS_KEY = 'seamind.ide.recent-projects.v1';
const EDITOR_MODE_KEY = 'seamind.ide.editor-mode.v1';
const IDE_TERMINAL_DRAWER_KEY = 'seamind.ide.terminal-drawer.v1';

export function detectIdeLanguage(relativePath: string): IdeLanguageId {
  const name = relativePath.split('/').pop()?.toLowerCase() ?? '';
  if (name === 'dockerfile' || name === 'makefile' || name === 'justfile') {
    return 'shell';
  }
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : '';
  switch (ext) {
    case 'py':
    case 'pyi':
    case 'pyw':
      return 'python';
    case 'ts':
    case 'tsx':
    case 'mts':
    case 'cts':
      return 'typescript';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'java':
      return 'java';
    case 'r':
    case 'rmd':
    case 'qmd':
      return 'r';
    case 'rs':
      return 'rust';
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp':
    case 'hh':
      return 'cpp';
    case 'c':
    case 'h':
      return 'c';
    case 'cu':
    case 'cuh':
      return 'cuda';
    case 'md':
    case 'mdx':
    case 'markdown':
      return 'markdown';
    case 'json':
    case 'jsonc':
    case 'json5':
      return 'json';
    case 'yaml':
    case 'yml':
      return 'yaml';
    case 'toml':
      return 'toml';
    case 'sql':
      return 'sql';
    case 'css':
    case 'scss':
      return 'css';
    case 'html':
    case 'htm':
    case 'svg':
      return 'html';
    case 'sh':
    case 'bash':
    case 'zsh':
    case 'ps1':
    case 'bat':
    case 'cmd':
      return 'shell';
    default:
      return 'plaintext';
  }
}

export function ideLanguageBadge(lang: IdeLanguageId): string {
  switch (lang) {
    case 'python':
      return 'PY';
    case 'typescript':
      return 'TS';
    case 'javascript':
      return 'JS';
    case 'java':
      return 'JAVA';
    case 'r':
      return 'R';
    case 'rust':
      return 'RS';
    case 'cpp':
      return 'C++';
    case 'c':
      return 'C';
    case 'cuda':
      return 'CU';
    case 'markdown':
      return 'MD';
    case 'json':
      return 'JSON';
    case 'yaml':
      return 'YML';
    case 'toml':
      return 'TOML';
    case 'sql':
      return 'SQL';
    case 'css':
      return 'CSS';
    case 'html':
      return 'HTML';
    case 'shell':
      return 'SH';
    default:
      return 'TXT';
  }
}

export function ideLanguageLabel(lang: IdeLanguageId): string {
  switch (lang) {
    case 'python':
      return 'Python';
    case 'typescript':
      return 'TypeScript';
    case 'javascript':
      return 'JavaScript';
    case 'java':
      return 'Java';
    case 'r':
      return 'R';
    case 'rust':
      return 'Rust';
    case 'cpp':
      return 'C++';
    case 'c':
      return 'C';
    case 'cuda':
      return 'CUDA';
    case 'markdown':
      return 'Markdown';
    case 'json':
      return 'JSON';
    case 'yaml':
      return 'YAML';
    case 'toml':
      return 'TOML';
    case 'sql':
      return 'SQL';
    case 'css':
      return 'CSS';
    case 'html':
      return 'HTML';
    case 'shell':
      return 'Shell';
    default:
      return 'Plain Text';
  }
}

export interface FuzzyPathMatch {
  path: string;
  fileName: string;
  dirName: string;
  score: number;
}

/**
 * VS Code-inspired fuzzy file path matcher for Ctrl+P Quick Open.
 * Rewards exact prefix, filename boundary matches, and contiguous runs.
 */
export function fuzzyFilterPaths(
  paths: readonly string[],
  rawQuery: string,
  limit = 60,
): FuzzyPathMatch[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return paths.slice(0, limit).map((path) => {
      const slash = path.lastIndexOf('/');
      return {
        path,
        fileName: slash >= 0 ? path.slice(slash + 1) : path,
        dirName: slash >= 0 ? path.slice(0, slash) : '',
        score: 0,
      };
    });
  }

  const results: FuzzyPathMatch[] = [];
  for (const path of paths) {
    const slash = path.lastIndexOf('/');
    const fileName = slash >= 0 ? path.slice(slash + 1) : path;
    const dirName = slash >= 0 ? path.slice(0, slash) : '';
    const lowerPath = path.toLowerCase();
    const lowerName = fileName.toLowerCase();

    const nameScore = scoreSubsequence(lowerName, query);
    const fullScore =
      nameScore !== null ? nameScore + 40 : scoreSubsequence(lowerPath, query);
    if (fullScore === null) continue;

    results.push({
      path,
      fileName,
      dirName,
      score: fullScore - Math.min(20, path.length * 0.12),
    });
  }

  results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return results.slice(0, limit);
}

function scoreSubsequence(target: string, query: string): number | null {
  let qi = 0;
  let score = 0;
  let prevMatch = -2;

  for (let ti = 0; ti < target.length && qi < query.length; ti += 1) {
    if (target[ti] === query[qi]) {
      score += 10;
      if (ti === prevMatch + 1) score += 8; // contiguous run bonus
      if (ti === 0)
        score += 12; // start bonus
      else {
        const prevCh = target[ti - 1];
        if (
          prevCh === '/' ||
          prevCh === '_' ||
          prevCh === '-' ||
          prevCh === '.'
        ) {
          score += 9; // word boundary bonus
        }
      }
      prevMatch = ti;
      qi += 1;
    }
  }

  return qi === query.length ? score : null;
}

/**
 * Resolves the enclosing AST symbol chain (e.g. [MultiHeadAttention, forward])
 * at the given 1-based cursor line for VS Code-style Breadcrumbs.
 */
export function resolveActiveSymbolChain(
  symbols: readonly IdeSymbolItem[],
  cursorLine: number,
): IdeSymbolItem[] {
  const enclosing = symbols.filter(
    (s) => cursorLine >= s.line && cursorLine <= Math.max(s.line, s.endLine),
  );
  enclosing.sort((a, b) => {
    const spanA = a.endLine - a.line;
    const spanB = b.endLine - b.line;
    return spanB - spanA || a.line - b.line;
  });
  return enclosing;
}

export interface InteractiveScriptCell {
  index: number;
  title: string;
  startLine: number;
  endLine: number;
}

/**
 * Detects `# %%` interactive script cell blocks inside standard `.py` files.
 */
export function detectInteractiveCells(
  source: string,
): InteractiveScriptCell[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const markers: { line: number; title: string }[] = [];

  lines.forEach((line, idx) => {
    const m = /^\s*#\s*%%(.*)$/.exec(line);
    if (m) {
      markers.push({ line: idx + 1, title: m[1].trim() });
    }
  });
  if (markers.length === 0) return [];

  return markers.map((marker, idx) => ({
    index: idx + 1,
    title: marker.title || `Cell ${idx + 1}`,
    startLine: marker.line,
    endLine:
      idx + 1 < markers.length ? markers[idx + 1].line - 1 : lines.length,
  }));
}

let memoryRecentProjects: string[] = [];

export function loadRecentIdeProjects(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [...memoryRecentProjects];
    const raw = localStorage.getItem(RECENT_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (p): p is string => typeof p === 'string' && p.trim().length > 0,
        )
      : [];
  } catch {
    return [...memoryRecentProjects];
  }
}

export function saveRecentIdeProject(rootPath: string): string[] {
  const clean = rootPath.trim();
  if (!clean) return loadRecentIdeProjects();
  const prev = loadRecentIdeProjects().filter(
    (p) => p.toLowerCase() !== clean.toLowerCase(),
  );
  const next = [clean, ...prev].slice(0, 8);
  memoryRecentProjects = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function replaceRecentIdeProjects(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const raw of paths) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(clean);
    if (next.length >= 8) break;
  }
  memoryRecentProjects = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function removeRecentIdeProject(rootPath: string): string[] {
  const key = rootPath.trim().toLowerCase();
  const next = loadRecentIdeProjects().filter(
    (p) => p.trim().toLowerCase() !== key,
  );
  return replaceRecentIdeProjects(next);
}

export function readStoredIdeEditorMode(): IdeEditorMode {
  try {
    if (typeof localStorage === 'undefined') return 'project';
    const raw = localStorage.getItem(EDITOR_MODE_KEY);
    return raw === 'notebook' ? 'notebook' : 'project';
  } catch {
    return 'project';
  }
}

export function writeStoredIdeEditorMode(mode: IdeEditorMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EDITOR_MODE_KEY, mode);
    }
  } catch {
    // ignore
  }
}

export function projectFolderName(rootPath: string): string {
  const trimmed = rootPath.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed || '未选择项目';
}

/**
 * Extracts the code block for the `# %%` cell enclosing `line` (1-based).
 * Falls back to the full script if no `# %%` markers exist.
 */
export function extractInteractiveCellAtLine(
  source: string,
  line: number,
): { title: string; code: string; startLine: number; endLine: number } {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const cells = detectInteractiveCells(source);
  if (cells.length === 0) {
    return {
      title: '完整脚本',
      code: source,
      startLine: 1,
      endLine: lines.length,
    };
  }
  const hit =
    cells.find((c) => line >= c.startLine && line <= c.endLine) ?? cells[0];
  const body = lines.slice(hit.startLine, hit.endLine).join('\n');
  return {
    title: hit.title,
    code: body.trim()
      ? body
      : lines.slice(hit.startLine - 1, hit.endLine).join('\n'),
    startLine: hit.startLine,
    endLine: hit.endLine,
  };
}

/**
 * Extracts all code from the top of the file through the end of the target `# %%` cell.
 */
export function extractInteractiveCellsUpToLine(
  source: string,
  line: number,
): { title: string; code: string } {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const target = extractInteractiveCellAtLine(source, line);
  return {
    title: `前置至 ${target.title}`,
    code: lines.slice(0, target.endLine).join('\n'),
  };
}

export const TENSOR_PROBE_SENTINEL = '__SEAMIND_TENSOR_PROBE__';

/**
 * Lightweight, zero-side-effect Python introspection snippet executed inside
 * the persistent kernel to populate the ML/DL Tensor & Variable Microscope.
 */
export const ML_TENSOR_PROBE_PYTHON = `
import json as _sm_json, math as _sm_math
def _sm_inspect_globals():
    items = []
    g = dict(globals())
    for _k, _v in g.items():
        if _k.startswith('_') or callable(_v) or type(_v).__name__ == 'module':
            continue
        _t = type(_v)
        _mod = getattr(_t, '__module__', '') or ''
        _tname = _t.__name__
        try:
            if _tname == 'Tensor' and 'torch' in _mod:
                _arr = _v.detach()
                _shape = list(_arr.shape)
                _dtype = str(_arr.dtype).replace('torch.', '')
                _dev = str(_arr.device)
                _req = bool(getattr(_v, 'requires_grad', False))
                _flat = _arr.float().reshape(-1)
                _n = int(_flat.numel())
                _nan = int(_flat.isnan().sum().item()) if _n > 0 else 0
                _inf = int(_flat.isinf().sum().item()) if _n > 0 else 0
                _valid = _flat[_flat.isfinite()]
                _mn = float(_valid.min().item()) if _valid.numel() > 0 else None
                _mx = float(_valid.max().item()) if _valid.numel() > 0 else None
                _mu = float(_valid.mean().item()) if _valid.numel() > 0 else None
                _sd = float(_valid.std().item()) if _valid.numel() > 1 else 0.0
                _zr = float((_flat == 0).float().mean().item()) if _n > 0 else 0.0
                _gn = float(_v.grad.detach().float().norm().item()) if getattr(_v, 'grad', None) is not None else None
                items.append({'name': _k, 'category': 'tensor', 'typeName': 'torch.Tensor', 'shape': str(_shape), 'dtype': _dtype, 'device': _dev, 'requiresGrad': _req, 'min': _mn, 'max': _mx, 'mean': _mu, 'std': _sd, 'nanCount': _nan, 'infCount': _inf, 'zeroRatio': _zr, 'gradNorm': _gn})
                continue
            if _tname == 'ndarray' and 'numpy' in _mod:
                import numpy as _sm_np
                _shape = list(_v.shape)
                _dtype = str(_v.dtype)
                _is_num = _sm_np.issubdtype(_v.dtype, _sm_np.number)
                _nan = int(_sm_np.isnan(_v).sum()) if _is_num and _v.size > 0 else 0
                _inf = int(_sm_np.isinf(_v).sum()) if _is_num and _v.size > 0 else 0
                _mn = _mx = _mu = _sd = _zr = None
                if _is_num and _v.size > 0:
                    _f = _v.astype('float64').ravel()
                    _fin = _f[_sm_np.isfinite(_f)]
                    if _fin.size > 0:
                        _mn, _mx, _mu = float(_fin.min()), float(_fin.max()), float(_fin.mean())
                        _sd = float(_fin.std()) if _fin.size > 1 else 0.0
                    _zr = float((_f == 0).mean())
                items.append({'name': _k, 'category': 'array', 'typeName': 'np.ndarray', 'shape': str(_shape), 'dtype': _dtype, 'device': 'cpu', 'min': _mn, 'max': _mx, 'mean': _mu, 'std': _sd, 'nanCount': _nan, 'infCount': _inf, 'zeroRatio': _zr})
                continue
            if hasattr(_v, 'parameters') and callable(_v.parameters) and 'torch' in _mod:
                _params = list(_v.parameters())
                _total = sum(int(p.numel()) for p in _params)
                _train = sum(int(p.numel()) for p in _params if p.requires_grad)
                _dev = str(_params[0].device) if _params else 'cpu'
                items.append({'name': _k, 'category': 'module', 'typeName': _tname, 'device': _dev, 'paramCount': _total, 'trainableParams': _train})
                continue
            if _tname == 'DataFrame' and 'pandas' in _mod:
                items.append({'name': _k, 'category': 'dataframe', 'typeName': 'DataFrame', 'shape': f'{_v.shape[0]} x {_v.shape[1]}', 'preview': ', '.join(map(str, list(_v.columns)[:6]))})
                continue
            _prev = repr(_v)
            if len(_prev) > 96:
                _prev = _prev[:95] + '…'
            items.append({'name': _k, 'category': 'value', 'typeName': _tname, 'preview': _prev})
        except Exception:
            pass
    print('${TENSOR_PROBE_SENTINEL}' + _sm_json.dumps(items[:80]))
_sm_inspect_globals()
del _sm_inspect_globals, _sm_json, _sm_math
`.trim();

export function parseTensorProbeStdout(stdout: string): IdeTensorInspectItem[] {
  const idx = stdout.lastIndexOf(TENSOR_PROBE_SENTINEL);
  if (idx < 0) return [];
  const jsonText = stdout.slice(idx + TENSOR_PROBE_SENTINEL.length).trim();
  const firstLine = jsonText.split('\n')[0] ?? '';
  try {
    const parsed = JSON.parse(firstLine);
    return Array.isArray(parsed) ? (parsed as IdeTensorInspectItem[]) : [];
  } catch {
    return [];
  }
}

export function formatParamCount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export type MinimapTokenKind =
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type'
  | 'function'
  | 'ident'
  | 'punct';

export interface MinimapToken {
  start: number;
  length: number;
  kind: MinimapTokenKind;
}

const MINIMAP_KEYWORDS = new Set([
  'import',
  'from',
  'export',
  'default',
  'as',
  'def',
  'class',
  'return',
  'if',
  'elif',
  'else',
  'for',
  'while',
  'in',
  'not',
  'and',
  'or',
  'try',
  'except',
  'finally',
  'with',
  'yield',
  'async',
  'await',
  'lambda',
  'pass',
  'raise',
  'const',
  'let',
  'var',
  'function',
  'interface',
  'type',
  'enum',
  'extends',
  'implements',
  'new',
  'switch',
  'case',
  'break',
  'continue',
  'pub',
  'fn',
  'struct',
  'impl',
  'trait',
  'use',
  'mod',
  'match',
  'mut',
  'self',
  'super',
  'true',
  'false',
  'True',
  'False',
  'None',
  'null',
  'undefined',
  'void',
  'int',
  'float',
  'double',
  'char',
  'bool',
  'auto',
  'template',
  'typename',
  'namespace',
  'include',
]);

/**
 * Fast single-pass syntax tokenizer for VS Code-style colored minimap rendering.
 * Preserves whitespace gaps and assigns semantic syntax token colors.
 */
export function tokenizeMinimapLine(
  rawLine: string,
  maxChars = 110,
): MinimapToken[] {
  const line = rawLine.length > maxChars ? rawLine.slice(0, maxChars) : rawLine;
  const n = line.length;
  const tokens: MinimapToken[] = [];
  let i = 0;

  while (i < n) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }

    // Line comments (# or //)
    if (
      ch === '#' ||
      (ch === '/' && i + 1 < n && (line[i + 1] === '/' || line[i + 1] === '*'))
    ) {
      tokens.push({ start: i, length: n - i, kind: 'comment' });
      break;
    }

    // Strings ('...', "...", `...`)
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < n) {
        if (line[i] === '\\') {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      tokens.push({ start, length: i - start, kind: 'string' });
      continue;
    }

    // Numbers
    if (ch >= '0' && ch <= '9') {
      const start = i;
      i += 1;
      while (i < n && /[0-9a-fA-FxXoObB._eE]/.test(line[i])) i += 1;
      tokens.push({ start, length: i - start, kind: 'number' });
      continue;
    }

    // Identifiers / keywords / types / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(line[i])) i += 1;
      const word = line.slice(start, i);
      let kind: MinimapTokenKind = 'ident';
      if (MINIMAP_KEYWORDS.has(word)) {
        kind = 'keyword';
      } else if (i < n && line[i] === '(') {
        kind = 'function';
      } else if (word[0] >= 'A' && word[0] <= 'Z' && /[a-z]/.test(word)) {
        kind = 'type';
      }
      tokens.push({ start, length: i - start, kind });
      continue;
    }

    // Punctuation / operators grouped contiguously
    const start = i;
    i += 1;
    while (
      i < n &&
      !/[\s"'`#0-9A-Za-z_$]/.test(line[i]) &&
      !(
        line[i] === '/' &&
        i + 1 < n &&
        (line[i + 1] === '/' || line[i + 1] === '*')
      )
    ) {
      i += 1;
    }
    tokens.push({ start, length: i - start, kind: 'punct' });
  }

  return tokens;
}

function quotePowerShellArg(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quotePosixArg(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function stripFileExtension(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  const dot = normalized.lastIndexOf('.');
  return dot > slash ? normalized.slice(0, dot) : normalized;
}

/**
 * Returns the shell command to run the active file directly inside the IDE's
 * bottom VS Code-style terminal, or null if the language is not runnable.
 */
export function buildIdeTerminalRunCommand(params: {
  language: IdeLanguageId;
  relativePath: string;
  pythonPath?: string | null;
  shell?: 'powershell' | 'pwsh' | 'cmd' | 'bash' | 'zsh' | 'sh' | 'wsl';
}): string | null {
  const rel = params.relativePath.replace(/\\/g, '/').trim();
  if (!rel) return null;
  const isPwsh =
    !params.shell || params.shell === 'powershell' || params.shell === 'pwsh';
  const q = isPwsh ? quotePowerShellArg : quotePosixArg;

  switch (params.language) {
    case 'python': {
      const py = params.pythonPath?.trim();
      if (py) {
        return isPwsh ? `& ${q(py)} -u ${q(rel)}` : `${q(py)} -u ${q(rel)}`;
      }
      return `python -u ${q(rel)}`;
    }
    case 'javascript':
      return `node ${q(rel)}`;
    case 'typescript':
      return `npx tsx ${q(rel)}`;
    case 'r':
      return `Rscript ${q(rel)}`;
    case 'c': {
      const out = `${stripFileExtension(rel)}${isPwsh ? '.exe' : ''}`;
      if (isPwsh) {
        const execPath =
          out.startsWith('./') || out.includes(':') ? out : `./${out}`;
        return `gcc ${q(rel)} -o ${q(out)} ; if ($?) { & ${q(execPath)} }`;
      }
      const execPath =
        out.startsWith('./') || out.startsWith('/') ? out : `./${out}`;
      return `gcc ${q(rel)} -o ${q(out)} && ${q(execPath)}`;
    }
    case 'cpp': {
      const out = `${stripFileExtension(rel)}${isPwsh ? '.exe' : ''}`;
      if (isPwsh) {
        const execPath =
          out.startsWith('./') || out.includes(':') ? out : `./${out}`;
        return `g++ -std=c++17 ${q(rel)} -o ${q(out)} ; if ($?) { & ${q(execPath)} }`;
      }
      const execPath =
        out.startsWith('./') || out.startsWith('/') ? out : `./${out}`;
      return `g++ -std=c++17 ${q(rel)} -o ${q(out)} && ${q(execPath)}`;
    }
    case 'rust':
      return 'cargo run';
    case 'shell':
      return isPwsh && /\.ps1$/i.test(rel) ? `& ${q(rel)}` : `bash ${q(rel)}`;
    default:
      return null;
  }
}

export function isRunnableIdeLanguage(language: IdeLanguageId): boolean {
  return (
    language === 'python' ||
    language === 'javascript' ||
    language === 'typescript' ||
    language === 'r' ||
    language === 'c' ||
    language === 'cpp' ||
    language === 'rust' ||
    language === 'shell'
  );
}

export type IdeBottomPanelTab = 'problems' | 'output' | 'terminal';

export interface IdeTerminalDrawerPrefs {
  height: number;
  bottomTab: IdeBottomPanelTab;
}

export interface IdeTerminalSessionEntry {
  projectKey: string;
  tab: TerminalTab;
  lastUsedAt: number;
}

export function normalizeIdeTerminalProjectKey(projectRoot: string): string {
  return projectRoot.trim() || 'default';
}

export function loadIdeTerminalDrawerPrefs(): IdeTerminalDrawerPrefs {
  try {
    const raw = window.localStorage.getItem(IDE_TERMINAL_DRAWER_KEY);
    if (!raw) return { height: 240, bottomTab: 'terminal' };
    const parsed = JSON.parse(raw) as {
      height?: unknown;
      bottomTab?: unknown;
    };
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height)
        ? Math.max(140, Math.min(560, Math.round(parsed.height)))
        : 240;
    const bottomTab: IdeBottomPanelTab =
      parsed.bottomTab === 'problems' ||
      parsed.bottomTab === 'output' ||
      parsed.bottomTab === 'terminal'
        ? parsed.bottomTab
        : 'terminal';
    return { height, bottomTab };
  } catch {
    return { height: 240, bottomTab: 'terminal' };
  }
}

export function saveIdeTerminalDrawerPrefs(
  prefs: IdeTerminalDrawerPrefs,
): void {
  try {
    window.localStorage.setItem(
      IDE_TERMINAL_DRAWER_KEY,
      JSON.stringify({
        height: Math.max(140, Math.min(560, Math.round(prefs.height))),
        bottomTab: prefs.bottomTab,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Ensures a live PTY session entry exists for `projectRoot` and preserves it
 * across drawer hide/show cycles so the first started shell keeps its exact
 * process state, cwd, activated virtualenv, and xterm scrollback buffer.
 */
export function ensureIdeTerminalSession(
  sessions: readonly IdeTerminalSessionEntry[],
  projectRoot: string,
  nonce: number,
  now = Date.now(),
  maxSessions = 4,
): IdeTerminalSessionEntry[] {
  const projectKey = normalizeIdeTerminalProjectKey(projectRoot);
  const existingIdx = sessions.findIndex((s) => s.projectKey === projectKey);
  if (existingIdx >= 0) {
    const next = sessions.slice();
    next[existingIdx] = { ...next[existingIdx], lastUsedAt: now };
    return next;
  }

  const created: IdeTerminalSessionEntry = {
    projectKey,
    lastUsedAt: now,
    tab: {
      id: `ide-pty-${projectKey}-${nonce}`,
      kind: 'shell',
      title: 'powershell',
      shell: 'powershell',
      cwd: projectRoot.trim() || '.',
      status: 'starting',
      createdAt: now,
    },
  };

  const next = [...sessions, created];
  if (next.length > maxSessions) {
    let oldestIdx = 0;
    for (let i = 1; i < next.length - 1; i += 1) {
      if (next[i].lastUsedAt < next[oldestIdx].lastUsedAt) {
        oldestIdx = i;
      }
    }
    next.splice(oldestIdx, 1);
  }
  return next;
}

/**
 * Explicitly replaces (restarts) the PTY session for `projectRoot` when the
 * user clicks the "New / Restart Terminal Session" (+) button.
 */
export function restartIdeTerminalSession(
  sessions: readonly IdeTerminalSessionEntry[],
  projectRoot: string,
  nextNonce: number,
  now = Date.now(),
): IdeTerminalSessionEntry[] {
  const projectKey = normalizeIdeTerminalProjectKey(projectRoot);
  const filtered = sessions.filter((s) => s.projectKey !== projectKey);
  return ensureIdeTerminalSession(filtered, projectRoot, nextNonce, now);
}
