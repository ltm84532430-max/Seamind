import type {
  IdeGitBranchItem,
  IdeGitCommitItem,
  IdeGitDiffHunk,
  IdeGitDiffLine,
  IdeGitFileChange,
} from '../ide-types';

export function splitGitFilePath(relativePath: string): {
  fileName: string;
  parentDir: string;
} {
  const norm = relativePath.replace(/\\/g, '/');
  const slash = norm.lastIndexOf('/');
  if (slash < 0) return { fileName: norm, parentDir: '' };
  return {
    fileName: norm.slice(slash + 1),
    parentDir: norm.slice(0, slash),
  };
}

export interface GitFileTreeNode {
  id: string;
  name: string;
  isDir: boolean;
  /** For files, the full change record */
  file?: IdeGitFileChange;
  /** For folders, all descendant file paths (enables 1-click folder staging!) */
  allPaths: string[];
  children: GitFileTreeNode[];
}

/**
 * Builds a VS Code / Gitilla-style compressed directory tree from flat Git changes.
 * Single-child intermediate directories collapse cleanly (e.g. `backend/src/hft_modeling/features/research`).
 */
export function buildGitFileTree(
  files: readonly IdeGitFileChange[],
): GitFileTreeNode[] {
  interface RawDir {
    name: string;
    path: string;
    dirs: Map<string, RawDir>;
    files: IdeGitFileChange[];
  }
  const root: RawDir = { name: '', path: '', dirs: new Map(), files: [] };

  for (const file of files) {
    const parts = file.relativePath
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean);
    if (parts.length <= 1) {
      root.files.push(file);
      continue;
    }
    let cur = root;
    let prefix = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      prefix = prefix ? `${prefix}/${seg}` : seg;
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { name: seg, path: prefix, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(file);
  }

  function convert(dir: RawDir): GitFileTreeNode[] {
    const dirNodes: GitFileTreeNode[] = [];
    for (const child of dir.dirs.values()) {
      // Compact single-folder chains
      let compactName = child.name;
      let compactPath = child.path;
      let cursor = child;
      while (cursor.dirs.size === 1 && cursor.files.length === 0) {
        const only = Array.from(cursor.dirs.values())[0];
        compactName = `${compactName}/${only.name}`;
        compactPath = only.path;
        cursor = only;
      }
      const subChildren = convert(cursor);
      const allPaths = subChildren.flatMap((c) => c.allPaths);
      dirNodes.push({
        id: `dir:${compactPath}`,
        name: compactName,
        isDir: true,
        allPaths,
        children: subChildren,
      });
    }
    dirNodes.sort((a, b) => a.name.localeCompare(b.name));

    const fileNodes: GitFileTreeNode[] = [...dir.files]
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
      .map((f) => ({
        id: `file:${f.relativePath}:${f.staged ? 's' : 'u'}`,
        name: splitGitFilePath(f.relativePath).fileName,
        isDir: false,
        file: f,
        allPaths: [f.relativePath],
        children: [],
      }));

    return [...dirNodes, ...fileNodes];
  }

  return convert(root);
}

/**
 * Builds an exact unified diff patch for staging/unstaging/discarding an entire hunk.
 */
export function buildHunkPatch(
  relativePath: string,
  hunk: IdeGitDiffHunk,
): string {
  const clean = relativePath.replace(/\\/g, '/');
  const body = hunk.lines
    .map((line) => {
      if (line.kind === 'add') return `+${line.text}`;
      if (line.kind === 'del') return `-${line.text}`;
      if (line.kind === 'meta') return line.text;
      return ` ${line.text}`;
    })
    .join('\n');

  return [
    `diff --git a/${clean} b/${clean}`,
    `--- a/${clean}`,
    `+++ b/${clean}`,
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    body,
    '',
  ].join('\n');
}

/**
 * Gitilla-style line-level patch builder:
 * Given a hunk and a set of selected line indices inside `hunk.lines`, produces a
 * minimal valid unified diff patch containing ONLY those selected `+`/`-` lines!
 * - For forward apply (`reverse = false`, e.g. staging unstaged lines):
 *   unselected `+` lines are omitted; unselected `-` lines become context (` `).
 * - For reverse apply (`reverse = true`, e.g. unstaging staged lines or discarding):
 *   unselected `-` lines are omitted; unselected `+` lines become context (` `).
 */
export function buildSelectedLinesPatch(
  relativePath: string,
  hunk: IdeGitDiffHunk,
  selectedIndices: ReadonlySet<number>,
  reverse: boolean,
): string | null {
  const clean = relativePath.replace(/\\/g, '/');
  const patchLines: string[] = [];
  let oldCount = 0;
  let newCount = 0;
  let changedSelected = 0;

  hunk.lines.forEach((line, idx) => {
    const isSel = selectedIndices.has(idx);
    if (line.kind === 'meta') {
      patchLines.push(line.text);
      return;
    }
    if (line.kind === 'context') {
      patchLines.push(` ${line.text}`);
      oldCount += 1;
      newCount += 1;
      return;
    }
    if (!reverse) {
      // Forward apply (stage unstaged lines, or forward patch)
      if (line.kind === 'add') {
        if (isSel) {
          patchLines.push(`+${line.text}`);
          newCount += 1;
          changedSelected += 1;
        }
        // Unselected add -> omitted
      } else if (line.kind === 'del') {
        if (isSel) {
          patchLines.push(`-${line.text}`);
          oldCount += 1;
          changedSelected += 1;
        } else {
          // Unselected del stays as context in working/index base
          patchLines.push(` ${line.text}`);
          oldCount += 1;
          newCount += 1;
        }
      }
    } else {
      // Reverse apply (-R: unstage staged lines or discard unstaged lines)
      if (line.kind === 'del') {
        if (isSel) {
          patchLines.push(`-${line.text}`);
          oldCount += 1;
          changedSelected += 1;
        }
        // Unselected del -> omitted from reverse patch
      } else if (line.kind === 'add') {
        if (isSel) {
          patchLines.push(`+${line.text}`);
          newCount += 1;
          changedSelected += 1;
        } else {
          // Unselected add exists in target state, so treat as context
          patchLines.push(` ${line.text}`);
          oldCount += 1;
          newCount += 1;
        }
      }
    }
  });

  if (changedSelected === 0) return null;

  return [
    `diff --git a/${clean} b/${clean}`,
    `--- a/${clean}`,
    `+++ b/${clean}`,
    `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`,
    ...patchLines,
    '',
  ].join('\n');
}

export interface SideBySideDiffRow {
  left?: { line: IdeGitDiffLine; index: number };
  right?: { line: IdeGitDiffLine; index: number };
}

/**
 * Aligns unified hunk lines into side-by-side rows (pairing consecutive del/add blocks).
 */
export function buildSideBySideRows(hunk: IdeGitDiffHunk): SideBySideDiffRow[] {
  const rows: SideBySideDiffRow[] = [];
  const lines = hunk.lines;
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === 'context' || cur.kind === 'meta') {
      rows.push({
        left: { line: cur, index: i },
        right: { line: cur, index: i },
      });
      i += 1;
      continue;
    }

    const dels: { line: IdeGitDiffLine; index: number }[] = [];
    const adds: { line: IdeGitDiffLine; index: number }[] = [];
    while (i < lines.length && lines[i].kind === 'del') {
      dels.push({ line: lines[i], index: i });
      i += 1;
    }
    while (i < lines.length && lines[i].kind === 'add') {
      adds.push({ line: lines[i], index: i });
      i += 1;
    }

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k += 1) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }

  return rows;
}

export interface CommitGraphLaneRow {
  lane: number;
  colorIndex: number;
  incoming: boolean;
  through: Array<{ lane: number; colorIndex: number }>;
  parents: Array<{ lane: number; colorIndex: number }>;
}

/**
 * Deterministic multi-lane commit graph layout (Gitilla Commit-Graph-First layout).
 */
export function layoutCommitGraphLanes(
  commits: readonly Pick<IdeGitCommitItem, 'hash' | 'parents'>[],
): { rows: CommitGraphLaneRow[]; columns: number } {
  const lanes: Array<{ hash: string; colorIndex: number } | null> = [];
  let nextColor = 0;

  const allocSlot = (
    hash: string,
    preferred?: number,
    inheritedColor?: number,
  ) => {
    const colorIndex = inheritedColor ?? nextColor++;
    if (
      preferred !== undefined &&
      preferred >= 0 &&
      lanes[preferred] === null
    ) {
      lanes[preferred] = { hash, colorIndex };
      return { lane: preferred, colorIndex };
    }
    const emptyIdx = lanes.findIndex((s) => s === null);
    if (emptyIdx >= 0) {
      lanes[emptyIdx] = { hash, colorIndex };
      return { lane: emptyIdx, colorIndex };
    }
    lanes.push({ hash, colorIndex });
    return { lane: lanes.length - 1, colorIndex };
  };

  let columns = 1;
  const rows: CommitGraphLaneRow[] = commits.map((commit) => {
    const existingIdx = lanes.findIndex((s) => s?.hash === commit.hash);
    const incoming = existingIdx >= 0;
    const allocated = incoming
      ? { lane: existingIdx, colorIndex: lanes[existingIdx]!.colorIndex }
      : allocSlot(commit.hash);

    const through: Array<{ lane: number; colorIndex: number }> = [];
    lanes.forEach((slot, idx) => {
      if (slot && idx !== allocated.lane) {
        through.push({ lane: idx, colorIndex: slot.colorIndex });
      }
    });

    // Clear all lanes pointing to this commit (converging branches)
    for (let i = 0; i < lanes.length; i += 1) {
      if (lanes[i]?.hash === commit.hash) lanes[i] = null;
    }

    const parentTargets: Array<{ lane: number; colorIndex: number }> = [];
    const uniqueParents = [...new Set(commit.parents)];
    uniqueParents.forEach((parentHash, pIdx) => {
      const found = lanes.findIndex((s) => s?.hash === parentHash);
      if (found >= 0) {
        parentTargets.push({
          lane: found,
          colorIndex: lanes[found]!.colorIndex,
        });
      } else {
        const assigned = allocSlot(
          parentHash,
          pIdx === 0 ? allocated.lane : undefined,
          pIdx === 0 ? allocated.colorIndex : undefined,
        );
        parentTargets.push(assigned);
      }
    });

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }
    columns = Math.max(columns, lanes.length, allocated.lane + 1);
    return {
      lane: allocated.lane,
      colorIndex: allocated.colorIndex,
      incoming,
      through,
      parents: parentTargets,
    };
  });

  return { rows, columns };
}

export interface BranchFolderGroup {
  folder: string;
  branches: IdeGitBranchItem[];
}

/**
 * Groups slash-namespaced branches (`feature/foo`, `fix/bar`) into collapsible folders.
 */
export function groupBranchesByFolder(branches: readonly IdeGitBranchItem[]): {
  topLevel: IdeGitBranchItem[];
  folders: BranchFolderGroup[];
} {
  const topLevel: IdeGitBranchItem[] = [];
  const folderMap = new Map<string, IdeGitBranchItem[]>();

  for (const b of branches) {
    const slash = b.name.indexOf('/');
    if (slash < 0) {
      topLevel.push(b);
    } else {
      const folder = b.name.slice(0, slash);
      const list = folderMap.get(folder);
      if (list) list.push(b);
      else folderMap.set(folder, [b]);
    }
  }

  const folders = Array.from(folderMap.entries())
    .map(([folder, list]) => ({ folder, branches: list }))
    .sort((a, b) => a.folder.localeCompare(b.folder));

  return { topLevel, folders };
}

export type ConflictSegment =
  | { kind: 'plain'; text: string }
  | {
      kind: 'conflict';
      id: number;
      oursLabel: string;
      theirsLabel: string;
      ours: string;
      theirs: string;
    };

export type ConflictChoice = 'ours' | 'theirs' | 'both' | 'unresolved';

/**
 * Parses standard Git merge conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`)
 * for Gitilla's side-by-side Conflict Resolver.
 */
export function parseMergeConflicts(content: string): ConflictSegment[] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const segments: ConflictSegment[] = [];
  let plainBuf: string[] = [];
  let conflictId = 0;

  let i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith('<<<<<<<')) {
      const oursLabel = lines[i].slice(7).trim() || 'HEAD (当前)';
      let sepIdx = -1;
      let endIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (sepIdx < 0 && lines[j].startsWith('=======')) {
          sepIdx = j;
        } else if (sepIdx >= 0 && lines[j].startsWith('>>>>>>>')) {
          endIdx = j;
          break;
        }
      }
      if (sepIdx > i && endIdx > sepIdx) {
        if (plainBuf.length > 0) {
          segments.push({ kind: 'plain', text: plainBuf.join('\n') });
          plainBuf = [];
        }
        conflictId += 1;
        segments.push({
          kind: 'conflict',
          id: conflictId,
          oursLabel,
          theirsLabel: lines[endIdx].slice(7).trim() || 'Incoming (传入)',
          ours: lines.slice(i + 1, sepIdx).join('\n'),
          theirs: lines.slice(sepIdx + 1, endIdx).join('\n'),
        });
        i = endIdx + 1;
        continue;
      }
    }
    plainBuf.push(lines[i]);
    i += 1;
  }

  if (plainBuf.length > 0) {
    segments.push({ kind: 'plain', text: plainBuf.join('\n') });
  }
  return segments;
}

export function buildResolvedConflictText(
  segments: readonly ConflictSegment[],
  choices: Readonly<Record<number, ConflictChoice>>,
): string {
  const parts: string[] = [];
  for (const seg of segments) {
    if (seg.kind === 'plain') {
      parts.push(seg.text);
      continue;
    }
    const choice = choices[seg.id] ?? 'unresolved';
    if (choice === 'ours') {
      parts.push(seg.ours);
    } else if (choice === 'theirs') {
      parts.push(seg.theirs);
    } else if (choice === 'both') {
      parts.push([seg.ours, seg.theirs].filter(Boolean).join('\n'));
    } else {
      parts.push(
        `<<<<<<< ${seg.oursLabel}\n${seg.ours}\n=======\n${seg.theirs}\n>>>>>>> ${seg.theirsLabel}`,
      );
    }
  }
  return parts.join('\n');
}
