import type { PureNode } from 'markmap-lib';
import type { MarkdownNodeSource } from './commands';

export type MindmapSources = ReadonlyMap<string, MarkdownNodeSource>;

export function mindmapSourcePath(node: PureNode): string {
  const path = node.payload?.seamindSourcePath;
  return typeof path === 'string' ? path : '';
}

function sourceIdentity(source: MarkdownNodeSource) {
  return JSON.stringify([source.kind, source.label, source.epubHref]);
}

/** Match existing nodes through an edit without relying on DFS positions. */
export function matchMindmapPaths(
  previousMarkdown: string,
  previous: MindmapSources,
  markdown: string,
  next: MindmapSources,
): Map<string, string> {
  if (previousMarkdown === markdown) {
    return new Map(
      [...previous.keys()]
        .filter((path) => next.has(path))
        .map((path) => [path, path]),
    );
  }

  const before = previousMarkdown.split(/\r?\n/);
  const after = markdown.split(/\r?\n/);
  let prefix = 0;
  while (
    prefix < Math.min(before.length, after.length) &&
    before[prefix] === after[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < Math.min(before.length, after.length) - prefix &&
    before[before.length - suffix - 1] === after[after.length - suffix - 1]
  ) {
    suffix += 1;
  }

  const matches = new Map<string, string>();
  const used = new Set<string>();
  const oldById = new Map<string, string>();
  const oldByLine = new Map<number, string[]>();
  for (const [path, source] of previous) {
    if (source.id) oldById.set(source.id, path);
    const paths = oldByLine.get(source.lineIndex) ?? [];
    paths.push(path);
    oldByLine.set(source.lineIndex, paths);
  }
  const match = (oldPath: string, path: string) => {
    matches.set(oldPath, path);
    used.add(path);
  };

  for (const [path, source] of next) {
    const oldPath = source.id && oldById.get(source.id);
    if (oldPath) match(oldPath, path);
  }
  for (const [path, source] of next) {
    if (used.has(path)) continue;
    const line = source.lineIndex;
    const oldLine =
      line < prefix
        ? line
        : line >= after.length - suffix
          ? line + before.length - after.length
          : undefined;
    if (oldLine === undefined) continue;
    const candidates = (oldByLine.get(oldLine) ?? []).filter((oldPath) => {
      const old = previous.get(oldPath)!;
      return (
        !matches.has(oldPath) &&
        !old.id &&
        sourceIdentity(old) === sourceIdentity(source)
      );
    });
    if (candidates.length === 1) match(candidates[0], path);
  }

  const siblingKey = (parent: string, source: MarkdownNodeSource) =>
    `${parent}:${sourceIdentity(source)}`;
  const parentPath = (path: string) => path.slice(0, path.lastIndexOf('.'));
  const unmatchedLegacy = [...previous].filter(
    ([path, source]) => !source.id && !matches.has(path),
  );
  const oldSiblings = new Map<string, string[]>();
  const nextSiblings = new Map<string, string[]>();
  for (const [sources, groups] of [
    [unmatchedLegacy, oldSiblings],
    [[...next].filter(([path]) => !used.has(path)), nextSiblings],
  ] as const) {
    for (const [path, source] of sources) {
      const key = siblingKey(parentPath(path), source);
      const paths = groups.get(key) ?? [];
      paths.push(path);
      groups.set(key, paths);
    }
  }
  // Stable IDs and unchanged lines can resolve some siblings with the same
  // label. The remaining candidates are safe to pair when exactly one matches.
  for (const [oldPath, source] of unmatchedLegacy) {
    const oldParent = parentPath(oldPath);
    const newParent =
      matches.get(oldParent) ??
      (oldParent === '1' || !oldParent ? oldParent : undefined);
    if (newParent === undefined) continue;
    const candidates = oldSiblings.get(siblingKey(oldParent, source));
    const targets = nextSiblings.get(siblingKey(newParent, source));
    if (
      candidates?.length === 1 &&
      targets?.length === 1 &&
      !used.has(targets[0])
    ) {
      match(oldPath, targets[0]);
    }
  }
  return matches;
}

export function readMindmapFolds(
  root: PureNode,
  folds = new Map<string, number>(),
) {
  const path = mindmapSourcePath(root);
  if (path) folds.set(path, root.payload?.fold ? 1 : 0);
  for (const child of root.children) readMindmapFolds(child, folds);
  return folds;
}

export function restoreMindmapFolds(
  root: PureNode,
  previousFolds: ReadonlyMap<string, number>,
  paths: ReadonlyMap<string, string>,
) {
  const folds = new Map<string, number>();
  for (const [oldPath, fold] of previousFolds) {
    const path = paths.get(oldPath);
    if (path) folds.set(path, fold);
  }
  const visit = (node: PureNode) => {
    const fold = folds.get(mindmapSourcePath(node));
    if (fold !== undefined) node.payload = { ...node.payload, fold };
    node.children.forEach(visit);
  };
  visit(root);
}

export function revealMindmapPath(root: PureNode, target: string): boolean {
  const path = mindmapSourcePath(root);
  if (path === target) return true;
  if (!target.startsWith(`${path}.`)) return false;
  if (!root.children.some((child) => revealMindmapPath(child, target)))
    return false;
  root.payload = { ...root.payload, fold: 0 };
  return true;
}
