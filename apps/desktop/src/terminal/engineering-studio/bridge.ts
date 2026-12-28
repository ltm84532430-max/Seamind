import type { EditorView } from 'codemirror';
import { isolateHistory } from '@codemirror/commands';
import type { IdeOpenFileBuffer } from '../ide/ide-types';
import { ideApi } from '../ide/ide-api';
import {
  applyText,
  shareable,
  sensitive,
  type Source,
  type ChangeProposal,
} from './proposals';
import { canUsePath, type EngineeringNode } from './model';
import type { ProviderSettings } from '../../app/app-storage';
export type CanvasMode = 'closed' | 'full' | 'split' | 'background';
export type StudioHost = {
  root: string;
  activePath: string | null;
  files: Record<string, IdeOpenFileBuffer>;
  provider?: ProviderSettings;
  views: Map<EditorView, { fileKey: string; flush: () => void }>;
  open: (path: string, line?: number) => void;
  created: (path: string) => void;
  update: (path: string, original: string, text: string) => void;
  current: () => { root: string; files: Record<string, IdeOpenFileBuffer> };
};
export function openBinding(host: StudioHost, n: EngineeringNode) {
  if (n.path && canUsePath(n.path))
    host.open(
      n.path,
      host.files[n.path]?.symbols.find((s) => s.name === n.symbol)?.line ??
        n.line,
    );
}
export function liveEditor(
  host: StudioHost,
  path: string,
  target?: Element | null,
) {
  const matches = [...host.views.keys()].filter(
    (v) => host.views.get(v)?.fileKey === host.root + '::' + path,
  );
  if (target) return matches.find((v) => v.dom.contains(target));
  return (
    matches.find((v) => v.hasFocus) ??
    matches.find((v) => v.dom.closest('.ide-pane-wrap.is-focused')) ??
    matches[0]
  );
}
export function sourceFor(
  host: StudioHost,
  path: string,
  selectionOnly: boolean,
): Source {
  const f = host.files[path];
  if (!f || f.isBinary || f.truncated || !shareable(path))
    throw Error('不支持发送该文件。');
  const view = liveEditor(host, path);
  const snapshot = view?.state.doc.toString() ?? f.content;
  const range = selectionOnly ? view?.state.selection.main : undefined;
  if (selectionOnly && (!range || range.empty))
    throw Error('请先在对应源码中选中内容。');
  const text = range ? snapshot.slice(range.from, range.to) : snapshot;
  if (sensitive(text)) throw Error('检测到可能的敏感信息，请缩小发送范围。');
  return {
    path,
    text,
    start: range?.from ?? 0,
    snapshot,
    saved: f.savedContent,
  };
}
export async function acceptChange(host: StudioHost, c: ChangeProposal) {
  if (!host.root || host.root !== host.current().root || !shareable(c.path))
    throw Error('请在原工程中操作。');
  if (c.create) {
    if (host.current().files[c.path])
      throw Error('同名文件已打开，已停止创建。');
    const created = await ideApi.createEntry(
      host.root,
      c.path,
      false,
      c.edits[0].insert,
    );
    if (host.current().root === host.root) host.created(created);
    return;
  }
  const disk = await ideApi.readFile(host.root, c.path);
  const { files, root } = host.current();
  const f = files[c.path];
  if (
    !f ||
    root !== host.root ||
    f.isBinary ||
    f.truncated ||
    disk.truncated ||
    disk.isBinary ||
    disk.content !== c.source?.saved ||
    disk.content !== f.savedContent
  )
    throw Error('文件已关闭或磁盘内容已变化，请重新生成。');
  const view = liveEditor(host, c.path);
  const before = view?.state.doc.toString() ?? f.content;
  const after = applyText(c, before);
  if (view) {
    if (view.state.readOnly) throw Error('此文件只读。');
    view.dispatch({
      changes: c.edits.map(({ from, to, insert }) => ({ from, to, insert })),
      annotations: isolateHistory.of('full'),
    });
    host.views.get(view)?.flush();
  } else host.update(c.path, before, after);
}
