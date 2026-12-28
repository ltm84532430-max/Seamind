import { canUsePath } from './model';
export interface Source {
  path: string;
  text: string;
  start: number;
  snapshot: string;
  saved: string;
}
export interface ChangeProposal {
  path: string;
  create: boolean;
  source?: Source;
  edits: { from: number; to: number; insert: string; before: string }[];
  status: 'pending' | 'accepted' | 'skipped';
  depends: string[];
}
export function shareable(path: string) {
  return (
    canUsePath(path) &&
    !/(^|\/)(\.|node_modules\/|target\/|dist\/)|(?:^|[._/-])(?:secrets?|tokens?|passwords?|credentials?|config|settings|id_rsa|id_ed25519)(?:[._/-]|$)/i.test(
      path,
    ) &&
    /\.(?:py|pyi|ts|tsx|js|jsx|mjs|rs|c|cpp|h|hpp|cc|java|sql|css|html|go|cs|kt|rb|php|swift|r|lua|dart|scala|jl|zig|ex|sh|md)$/i.test(
      path,
    )
  );
}
export function sensitive(text: string) {
  return /-----BEGIN [^-]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|secret|password|authorization|credential)\s*['"]?\s*[:=]\s*["']?[^\s]{5,}|(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]{16,}|:\/\/[^/\s:]+:[^/\s]+@/i.test(
    text,
  );
}
export function validateProposals(reply: string, sources: Source[]) {
  const parsed = JSON.parse(
    reply
      .trim()
      .replace(/^\x60{3}(?:json)?\s*/i, '')
      .replace(/\s*\x60{3}$/, ''),
  );
  if (!Array.isArray(parsed?.files) || parsed.files.length > 16)
    throw Error('无法识别文件变更，未应用任何代码。');
  const paths = new Set<string>();
  const files: ChangeProposal[] = parsed.files.map(
    (f: {
      path: string;
      create?: boolean;
      content?: string;
      edits?: { before: string; after: string }[];
      depends?: string[];
    }) => {
      if (
        typeof f?.path !== 'string' ||
        !shareable(f.path) ||
        paths.has(f.path.toLowerCase())
      )
        throw Error('文件路径重复或不在允许的项目源码范围。');
      paths.add(f.path.toLowerCase());
      const base = {
        path: f.path,
        status: 'pending' as const,
        depends: Array.isArray(f.depends)
          ? f.depends.filter((v) => typeof v === 'string')
          : [],
      };
      const source = sources.find((s) => s.path === f.path);
      if (f.create === true) {
        if (source || typeof f.content !== 'string' || !f.content.trim())
          throw Error('新文件缺少内容或与上下文冲突。');
        return {
          ...base,
          create: true,
          edits: [{ from: 0, to: 0, before: '', insert: f.content }],
        };
      }
      if (
        !source ||
        !Array.isArray(f.edits) ||
        !f.edits.length ||
        f.edits.length > 100
      )
        throw Error('仅可修改已勾选的文件，且必须提供精确差异。');
      const edits = f.edits
        .map((e) => {
          if (
            typeof e?.before !== 'string' ||
            !e.before ||
            typeof e.after !== 'string' ||
            e.before === e.after
          )
            throw Error('没有有效的替换内容。');
          const i = source.text.indexOf(e.before);
          if (i === -1 || source.text.lastIndexOf(e.before) !== i)
            throw Error(f.path + ' 的原文不匹配或位置不唯一，请重新生成。');
          return {
            from: source.start + i,
            to: source.start + i + e.before.length,
            before: e.before,
            insert: e.after,
          };
        })
        .sort((a, b) => a.from - b.from);
      if (edits.some((e, i) => i > 0 && edits[i - 1].to > e.from))
        throw Error('变更区间重叠，请重新生成。');
      return { ...base, source, create: false, edits };
    },
  );
  return {
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    files,
  };
}
export function applyText(change: ChangeProposal, current: string) {
  if (change.source?.snapshot !== current)
    throw Error('源码已变化，请重新生成差异。');
  return change.edits.reduceRight(
    (text, e) => text.slice(0, e.from) + e.insert + text.slice(e.to),
    current,
  );
}
