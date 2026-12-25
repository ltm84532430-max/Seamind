import { memo, useMemo } from 'react';
import {
  IdeChevronIcon,
  IdeCloseGlyph,
  IdeFileIcon,
  IdeFolderIcon,
  IdeFolderPlusGlyph,
  IdePlusGlyph,
  IdeRenameGlyph,
  IdeSplitPaneGlyph,
} from './IdeFileIcons';
import { detectIdeLanguage } from './ide-model';
import type { IdeDirEntry } from './ide-types';

export type IdeExplorerFilter =
  | 'all'
  | 'python'
  | 'c_cpp'
  | 'java'
  | 'ts_js'
  | 'r'
  | 'rust'
  | 'sql_data'
  | 'changed';

export interface IdeExplorerCreatingItem {
  parentDir: string;
  isDir: boolean;
  draft: string;
}

export interface IdeExplorerTreeProps {
  dirEntries: Record<string, IdeDirEntry[]>;
  indexedFiles: readonly string[];
  expandedDirs: Record<string, boolean>;
  activePath: string | null;
  dirtyPaths: ReadonlySet<string>;
  gitChangeMap: ReadonlyMap<string, string>;
  gitDirStatusMap: ReadonlyMap<string, 'M' | 'U'>;
  filter: IdeExplorerFilter;
  searchQuery: string;
  creatingItem: IdeExplorerCreatingItem | null;
  renamingPath: string | null;
  renameDraft: string;
  onToggleDir: (relDir: string) => void;
  onOpenFile: (relPath: string) => void;
  onOpenFileSplit: (relPath: string) => void;
  onCreateDraftChange: (draft: string) => void;
  onCommitCreate: () => void;
  onCancelCreate: () => void;
  onStartCreateInDir: (relDir: string, isDir?: boolean) => void;
  onStartRename: (relPath: string, currentName: string) => void;
  onRenameDraftChange: (draft: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onDeleteEntry: (entry: IdeDirEntry) => void;
}

export function matchesIdeExplorerFilter(
  relativePath: string,
  filter: IdeExplorerFilter,
  gitChangeMap: ReadonlyMap<string, string>,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'changed') return gitChangeMap.has(relativePath);
  const lower = relativePath.toLowerCase();
  const ext = lower.includes('.') ? (lower.split('.').pop() ?? '') : '';
  const lang = detectIdeLanguage(relativePath);
  switch (filter) {
    case 'python':
      return lang === 'python' || ext === 'ipynb';
    case 'c_cpp':
      return lang === 'c' || lang === 'cpp' || lang === 'cuda';
    case 'java':
      return lang === 'java';
    case 'ts_js':
      return (
        lang === 'typescript' ||
        lang === 'javascript' ||
        lang === 'html' ||
        lang === 'css'
      );
    case 'r':
      return lang === 'r';
    case 'rust':
      return lang === 'rust' || lower.endsWith('cargo.toml');
    case 'sql_data':
      return (
        lang === 'sql' ||
        lang === 'json' ||
        lang === 'yaml' ||
        lang === 'toml' ||
        ext === 'csv' ||
        ext === 'tsv' ||
        ext === 'parquet' ||
        ext === 'db' ||
        ext === 'sqlite' ||
        ext === 'sqlite3'
      );
    default:
      return true;
  }
}

/**
 * Computes direct child entry counts per directory path.
 * Uses loaded `dirEntries` when available, and falls back to unique direct
 * children inferred from the Rust `indexedFiles` list so even collapsed folders
 * show crisp Obsidian/Jupyter-style item counts immediately.
 */
export function computeFolderChildCounts(
  indexedFiles: readonly string[],
  dirEntries: Readonly<Record<string, IdeDirEntry[]>>,
): Map<string, number> {
  const counts = new Map<string, number>();
  const childrenByDir = new Map<string, Set<string>>();

  for (const rawPath of indexedFiles) {
    const clean = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    const parts = clean.split('/');
    let parent = '';
    for (let i = 0; i < parts.length; i += 1) {
      const seg = parts[i];
      let set = childrenByDir.get(parent);
      if (!set) {
        set = new Set<string>();
        childrenByDir.set(parent, set);
      }
      set.add(seg);
      parent = parent ? `${parent}/${seg}` : seg;
    }
  }

  for (const [dir, children] of childrenByDir.entries()) {
    counts.set(dir, children.size);
  }
  for (const [dir, entries] of Object.entries(dirEntries)) {
    counts.set(dir, entries.length);
  }
  return counts;
}

export interface IdeFilteredFolderGroup {
  folder: string;
  files: string[];
}

export function groupFilteredExplorerPaths(
  paths: readonly string[],
): IdeFilteredFolderGroup[] {
  const byFolder = new Map<string, string[]>();
  for (const p of paths) {
    const idx = p.lastIndexOf('/');
    const folder = idx >= 0 ? p.slice(0, idx) : '';
    const arr = byFolder.get(folder) ?? [];
    arr.push(p);
    byFolder.set(folder, arr);
  }
  return Array.from(byFolder.entries())
    .sort(([a], [b]) => {
      if (a === '' && b !== '') return -1;
      if (a !== '' && b === '') return 1;
      return a.localeCompare(b);
    })
    .map(([folder, files]) => ({
      folder,
      files: [...files].sort((a, b) => a.localeCompare(b)),
    }));
}

/**
 * Memoized Obsidian/Jupyter-aligned Explorer tree for Project IDE.
 * Reuses the warm monochrome folder/file cadence, hairline child rails,
 * right-aligned item counts, and gradient-masked hover actions.
 */
export const IdeExplorerTree = memo(function IdeExplorerTree({
  dirEntries,
  indexedFiles,
  expandedDirs,
  activePath,
  dirtyPaths,
  gitChangeMap,
  gitDirStatusMap,
  filter,
  searchQuery,
  creatingItem,
  renamingPath,
  renameDraft,
  onToggleDir,
  onOpenFile,
  onOpenFileSplit,
  onCreateDraftChange,
  onCommitCreate,
  onCancelCreate,
  onStartCreateInDir,
  onStartRename,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onDeleteEntry,
}: IdeExplorerTreeProps) {
  const folderChildCounts = useMemo(
    () => computeFolderChildCounts(indexedFiles, dirEntries),
    [indexedFiles, dirEntries],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isFilteredView = filter !== 'all' || normalizedQuery.length > 0;

  const filteredGroups = useMemo(() => {
    if (!isFilteredView) return [];
    const candidateSet = new Set<string>();
    for (const p of indexedFiles) candidateSet.add(p);
    for (const entries of Object.values(dirEntries)) {
      for (const entry of entries) {
        if (!entry.isDir) candidateSet.add(entry.relativePath);
      }
    }
    const matched: string[] = [];
    for (const relPath of candidateSet) {
      if (!matchesIdeExplorerFilter(relPath, filter, gitChangeMap)) continue;
      if (normalizedQuery && !relPath.toLowerCase().includes(normalizedQuery)) {
        continue;
      }
      matched.push(relPath);
    }
    return groupFilteredExplorerPaths(matched);
  }, [
    isFilteredView,
    indexedFiles,
    dirEntries,
    filter,
    gitChangeMap,
    normalizedQuery,
  ]);

  const renderInlineCreate = (parentDir: string) => {
    if (!creatingItem || creatingItem.parentDir !== parentDir) return null;
    return (
      <form
        className="ide-obs-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          onCommitCreate();
        }}
      >
        <span className="ide-obs-inline-icon">
          {creatingItem.isDir ? (
            <IdeFolderIcon size={15} />
          ) : (
            <IdeFileIcon
              path={creatingItem.draft.trim() || 'untitled.py'}
              size={15}
            />
          )}
        </span>
        <input
          type="text"
          className="ide-obs-inline-input"
          placeholder={
            creatingItem.isDir
              ? '输入文件夹名，回车创建…'
              : '输入文件名，回车创建…'
          }
          value={creatingItem.draft}
          autoFocus
          onChange={(e) => onCreateDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onCancelCreate();
            }
          }}
          aria-label={creatingItem.isDir ? '新建文件夹名称' : '新建文件名称'}
        />
        <button type="submit" className="ide-obs-inline-ok" title="确认创建">
          创建
        </button>
        <button
          type="button"
          className="ide-obs-inline-cancel"
          onClick={onCancelCreate}
          title="取消"
          aria-label="取消新建"
        >
          ×
        </button>
      </form>
    );
  };

  const renderFileRow = (
    relativePath: string,
    name: string,
    entry?: IdeDirEntry,
  ) => {
    const isCurrent = relativePath === activePath;
    const isDirty = dirtyPaths.has(relativePath);
    const gitBadge = gitChangeMap.get(relativePath);
    const gitTintClass =
      gitBadge === 'M'
        ? ' is-git-modified'
        : gitBadge === 'U' || gitBadge === 'A'
          ? ' is-git-added'
          : gitBadge === 'D'
            ? ' is-git-deleted'
            : '';
    const isRenaming = renamingPath === relativePath;

    if (isRenaming) {
      return (
        <form
          key={relativePath}
          className="ide-obs-rename-form"
          onSubmit={(e) => {
            e.preventDefault();
            onCommitRename();
          }}
        >
          <span className="ide-obs-file-icon">
            <IdeFileIcon path={renameDraft || relativePath} size={15} />
          </span>
          <input
            type="text"
            className="ide-obs-rename-input"
            value={renameDraft}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onRenameDraftChange(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onCancelRename();
              }
            }}
            aria-label="重命名文件"
          />
        </form>
      );
    }

    const syntheticEntry: IdeDirEntry = entry ?? {
      name,
      relativePath,
      isDir: false,
      size: 0,
      isHidden: name.startsWith('.'),
    };

    return (
      <div
        key={relativePath}
        className={`ide-obs-file-row${isCurrent ? ' is-active' : ''}${syntheticEntry.isHidden ? ' is-muted' : ''}${gitTintClass}`}
      >
        <button
          type="button"
          className="ide-obs-file-main"
          onClick={() => onOpenFile(relativePath)}
          title={`${relativePath}${isDirty ? ' · 未保存' : ''}${gitBadge ? ` · Git ${gitBadge}` : ''}`}
        >
          <span className="ide-obs-file-icon">
            <IdeFileIcon path={relativePath} size={15} />
          </span>
          <span className="ide-obs-file-name">{name}</span>
          {isDirty && <span className="ide-obs-dirty-dot" title="未保存" />}
          {gitBadge && (
            <span className={`ide-obs-git-badge is-${gitBadge}`}>
              {gitBadge}
            </span>
          )}
        </button>

        <div
          className="ide-obs-row-actions"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onOpenFileSplit(relativePath)}
            title={`在右侧分屏打开 ${name}`}
            aria-label={`分屏打开 ${name}`}
          >
            <IdeSplitPaneGlyph />
          </button>
          <button
            type="button"
            onClick={() => onStartRename(relativePath, name)}
            title={`重命名 ${name}`}
            aria-label={`重命名 ${name}`}
          >
            <IdeRenameGlyph />
          </button>
          <button
            type="button"
            className="is-danger"
            onClick={() => onDeleteEntry(syntheticEntry)}
            title={`删除 ${name}`}
            aria-label={`删除 ${name}`}
          >
            <IdeCloseGlyph size={10} />
          </button>
        </div>
      </div>
    );
  };

  if (isFilteredView) {
    return (
      <div className="ide-obs-tree-list">
        {renderInlineCreate('')}
        {filteredGroups.length === 0 ? (
          <div className="ide-obs-empty-hint">未找到匹配的文件</div>
        ) : (
          filteredGroups.map((group) => {
            if (group.folder === '') {
              return (
                <div key="__root__" className="ide-obs-root-files">
                  {group.files.map((relPath) =>
                    renderFileRow(relPath, relPath.split('/').pop() ?? relPath),
                  )}
                </div>
              );
            }
            return (
              <div key={group.folder} className="ide-obs-folder-group">
                <div className="ide-obs-folder-row-wrap">
                  <button
                    type="button"
                    className="ide-obs-folder-row"
                    onClick={() => onToggleDir(group.folder)}
                    aria-expanded="true"
                  >
                    <span className="ide-obs-folder-chevron">
                      <IdeChevronIcon open />
                    </span>
                    <span className="ide-obs-folder-icon">
                      <IdeFolderIcon name={group.folder} open size={15} />
                    </span>
                    <span className="ide-obs-folder-name" title={group.folder}>
                      {group.folder}
                    </span>
                    <span className="ide-obs-folder-count">
                      {group.files.length}
                    </span>
                  </button>
                </div>
                <div className="ide-obs-folder-children">
                  {group.files.map((relPath) =>
                    renderFileRow(relPath, relPath.split('/').pop() ?? relPath),
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  }

  const renderLevel = (parentDir: string) => {
    const items = dirEntries[parentDir] ?? [];
    const hasInlineHere = creatingItem?.parentDir === parentDir;
    if (items.length === 0 && !hasInlineHere && parentDir !== '') {
      return <div className="ide-obs-empty-folder">空目录</div>;
    }

    return (
      <>
        {renderInlineCreate(parentDir)}
        {items.map((entry) => {
          if (!entry.isDir) {
            return renderFileRow(entry.relativePath, entry.name, entry);
          }

          const isExpanded = Boolean(expandedDirs[entry.relativePath]);
          const dirGitDot = gitDirStatusMap.get(entry.relativePath);
          const count = folderChildCounts.get(entry.relativePath);
          const isRenaming = renamingPath === entry.relativePath;
          const gitTintClass =
            dirGitDot === 'M'
              ? ' is-git-modified'
              : dirGitDot === 'U'
                ? ' is-git-added'
                : '';

          return (
            <div key={entry.relativePath} className="ide-obs-folder-group">
              <div
                className={`ide-obs-folder-row-wrap${entry.isHidden ? ' is-muted' : ''}${gitTintClass}`}
              >
                {isRenaming ? (
                  <form
                    className="ide-obs-rename-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      onCommitRename();
                    }}
                  >
                    <span className="ide-obs-folder-icon">
                      <IdeFolderIcon
                        name={entry.name}
                        open={isExpanded}
                        size={15}
                      />
                    </span>
                    <input
                      type="text"
                      className="ide-obs-rename-input"
                      value={renameDraft}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onRenameDraftChange(e.target.value)}
                      onBlur={onCommitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          onCancelRename();
                        }
                      }}
                      aria-label="重命名文件夹"
                    />
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ide-obs-folder-row"
                      onClick={() => onToggleDir(entry.relativePath)}
                      aria-expanded={isExpanded}
                    >
                      <span className="ide-obs-folder-chevron">
                        <IdeChevronIcon open={isExpanded} />
                      </span>
                      <span className="ide-obs-folder-icon">
                        <IdeFolderIcon
                          name={entry.name}
                          open={isExpanded}
                          size={15}
                        />
                      </span>
                      <span
                        className="ide-obs-folder-name"
                        title={entry.relativePath}
                      >
                        {entry.name}
                      </span>
                      {dirGitDot && (
                        <span
                          className={`ide-git-dot is-${dirGitDot}`}
                          aria-hidden="true"
                        />
                      )}
                      {count !== undefined && (
                        <span className="ide-obs-folder-count">{count}</span>
                      )}
                    </button>

                    <div
                      className="ide-obs-row-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onStartCreateInDir(entry.relativePath, false)
                        }
                        title={`在「${entry.name}」中新建文件`}
                        aria-label={`在 ${entry.name} 中新建文件`}
                      >
                        <IdePlusGlyph size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStartCreateInDir(entry.relativePath, true)
                        }
                        title={`在「${entry.name}」中新建子文件夹`}
                        aria-label={`在 ${entry.name} 中新建子文件夹`}
                      >
                        <IdeFolderPlusGlyph size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStartRename(entry.relativePath, entry.name)
                        }
                        title={`重命名「${entry.name}」`}
                        aria-label={`重命名 ${entry.name}`}
                      >
                        <IdeRenameGlyph />
                      </button>
                      <button
                        type="button"
                        className="is-danger"
                        onClick={() => onDeleteEntry(entry)}
                        title={`删除「${entry.name}」`}
                        aria-label={`删除 ${entry.name}`}
                      >
                        <IdeCloseGlyph size={10} />
                      </button>
                    </div>
                  </>
                )}
              </div>

              {isExpanded && (
                <div className="ide-obs-folder-children">
                  {renderLevel(entry.relativePath)}
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  };

  return <div className="ide-obs-tree-list">{renderLevel('')}</div>;
});
