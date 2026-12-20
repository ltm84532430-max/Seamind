import type { WhiteboardCanvas, WhiteboardDocument } from './whiteboard-types';

// Compare persisted values, not property order or properties omitted by JSON.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => equal(v, b[i]))
    );
  }
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(b)
  )
    return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter((k) => left[k] !== undefined);
  return (
    keys.length ===
      Object.keys(right).filter((k) => right[k] !== undefined).length &&
    keys.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(right, k) &&
        equal(left[k], right[k]),
    )
  );
}

export interface BoardChange {
  path: string;
  kind: '新增' | '删除' | '修改';
  text: string;
}

type Scene = WhiteboardCanvas & { entryNodeId?: string };

// Only canvas viewport and document-level save metadata are transient.
// Array order, linked resources, free placement and nested content all matter.
export function boardChanges(
  saved: WhiteboardDocument,
  draft: WhiteboardDocument,
) {
  const changes: BoardChange[] = [];
  const push = (path: string, kind: BoardChange['kind'], text: string) =>
    changes.push({ path, kind, text });
  if (saved.id !== draft.id) push('主画布', '修改', '白板标识不同');
  if (saved.title !== draft.title)
    push('主画布', '修改', '标题 · ' + saved.title + ' → ' + draft.title);
  if (saved.category !== draft.category)
    push('主画布', '修改', '分类 · ' + saved.category + ' → ' + draft.category);
  function visit(before: Scene, after: Scene, path: string) {
    if (before.entryNodeId !== after.entryNodeId)
      push(path, '修改', '子画布入口');
    function compare<T extends { id: string }>(
      oldItems: T[],
      newItems: T[],
      name: string,
      describe: (item: T) => string,
      change: (a: T, b: T) => void,
    ) {
      if (oldItems === newItems) return;
      const old = new Map(oldItems.map((item) => [item.id, item]));
      let membershipChanged = false;
      for (const item of newItems) {
        const previous = old.get(item.id);
        if (previous) {
          change(previous, item);
          old.delete(item.id);
        } else {
          membershipChanged = true;
          push(path, '新增', describe(item));
        }
      }
      for (const item of old.values()) push(path, '删除', describe(item));
      if (
        !membershipChanged &&
        !old.size &&
        oldItems.some((item, i) => item.id !== newItems[i]?.id)
      ) {
        push(path, '修改', name + '顺序');
      }
    }
    compare(
      before.nodes,
      after.nodes,
      '对象',
      (n) => n.title || '未命名对象',
      (a, b) => {
        const { childCanvas: first, ...left } = a;
        const { childCanvas: second, ...right } = b;
        const title = b.title || '未命名对象';
        if (!equal(left, right)) {
          const moved =
            a.x !== b.x ||
            a.y !== b.y ||
            a.width !== b.width ||
            a.height !== b.height;
          push(
            path,
            '修改',
            a.title !== b.title
              ? a.title + ' → ' + title
              : title + (moved ? ' · 位置或尺寸' : ' · 内容或样式'),
          );
        }
        if (first && second) visit(first, second, path + ' / ' + title);
        else if (first || second)
          push(path, second ? '新增' : '删除', title + ' · 子画布');
      },
    );
    compare(
      before.edges,
      after.edges,
      '连线',
      (e) => (e.label ? '连线 · ' + e.label : '连线'),
      (a, b) => {
        const label = b.label || a.label;
        if (!equal(a, b))
          push(path, '修改', label ? '连线 · ' + label : '连线');
      },
    );
    compare(
      before.strokes,
      after.strokes,
      '笔迹',
      () => '笔迹',
      (a, b) => {
        if (!equal(a, b)) push(path, '修改', '笔迹');
      },
    );
  }
  visit(saved, draft, '主画布');
  return changes;
}
