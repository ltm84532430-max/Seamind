import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { CodeLanguageIcon } from '../development/DevelopmentFileIcon';
import type { LibrarySnapshot, MapDocument } from '../library/library';
import { ideApi } from '../terminal/ide/ide-api';
import {
  IdeCloseGlyph,
  IdeFileIcon,
  IdeFolderIcon,
} from '../terminal/ide/IdeFileIcons';
import {
  detectIdeLanguage,
  loadRecentIdeProjects,
  projectFolderName,
} from '../terminal/ide/ide-model';
import {
  loadCodeLabCollection,
  type CodeLabSavedFile,
} from '../terminal/terminal-codelab-model';
import {
  buildPublishFolderTree,
  describeLocalImportFile,
  detectCustomFileLanguage,
  flattenPublishFolderTree,
  isRootConventionFilename,
  joinLocalFsPath,
  makePublishItemId,
  normalizePublishFolderPath,
  PUBLISH_CUSTOM_FILE_TEMPLATES,
  sanitizeCustomRepoPath,
  slugifyPublishName,
  type PublishCustomFileTemplate,
} from './publish-model';
import type { PublishManifestItem, PublishSourceKind } from './publish-types';

export type PublishPickerTab = PublishSourceKind | 'local';

interface StagedLocalFile {
  id: string;
  fileName: string;
  /** Absolute disk path when picked via Tauri dialog / local folder; null for browser-dropped inline files. */
  sourcePath: string | null;
  sourceRoot?: string;
  /** Optional relative subpath inside an imported local folder (e.g. "demo/index.html"). */
  relativeSubpath?: string;
  /** Inline text content fallback when a file is dropped from Explorer without exposing disk path. */
  inlineFallbackContent?: string;
  badge: string;
  isHtml: boolean;
  language: string;
  placeAtRepoRoot: boolean;
}

export interface PublishPickerModalProps {
  open: boolean;
  initialTab?: PublishPickerTab;
  folders: readonly string[];
  defaultFolder: string;
  defaultProjectRoot?: string;
  projectName?: string;
  projectDescription?: string;
  authorName?: string;
  existingItems: readonly PublishManifestItem[];
  librarySnapshot: LibrarySnapshot | null;
  onClose: () => void;
  onAddItems: (items: PublishManifestItem[]) => void;
}

function PickerCheckbox({
  checked,
  disabled,
}: {
  checked: boolean;
  disabled?: boolean;
}) {
  return (
    <span
      className={`pub-picker-check${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}
      aria-hidden="true"
    >
      {checked && (
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
          <path
            d="M2.4 6.2 4.9 8.7 9.6 3.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
}

function TabIcon({ tab }: { tab: PublishPickerTab }) {
  switch (tab) {
    case 'knowledge':
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3 2.8h7.4L13 5.4v7.8a.8.8 0 0 1-.8.8H3.8a.8.8 0 0 1-.8-.8V2.8Z"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M5.4 7.5h5.2M5.4 10.2h3.8"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'jupyter':
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <path
            d="M5.2 6h5.6M5.2 9.5h3.2"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'code':
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M5.6 4.5 2.4 8l3.2 3.5M10.4 4.5 13.6 8l-3.2 3.5M8.9 3.4 7.1 12.6"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'local':
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 10.4V3.2M5.3 5.9 8 3.2l2.7 2.7"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M2.6 10.5v2a.9.9 0 0 0 .9.9h9a.9.9 0 0 0 .9-.9v-2"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'custom':
      return (
        <svg
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 3.2v9.6M3.2 8h9.6"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

export function PublishPickerModal({
  open,
  initialTab = 'knowledge',
  folders,
  defaultFolder,
  defaultProjectRoot,
  projectName = '',
  projectDescription = '',
  authorName = '',
  existingItems,
  librarySnapshot,
  onClose,
  onAddItems,
}: PublishPickerModalProps) {
  const [sourceTab, setSourceTab] = useState<PublishPickerTab>(initialTab);
  const [targetFolder, setTargetFolder] = useState(
    defaultFolder || folders[0] || '知识笔记',
  );
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const folderMenuRef = useRef<HTMLDivElement | null>(null);

  // Staged local files (HTML, CSS, JS, Markdown, images, PDFs, arbitrary disk files)
  const [stagedLocalFiles, setStagedLocalFiles] = useState<StagedLocalFile[]>(
    [],
  );
  const [localDragOver, setLocalDragOver] = useState(false);
  const [localStatusNote, setLocalStatusNote] = useState('');
  const [localImporting, setLocalImporting] = useState(false);

  // Custom standalone file draft state (README.md, CHANGELOG.md, LICENSE, custom docs/scripts)
  const [customTplId, setCustomTplId] =
    useState<PublishCustomFileTemplate['id']>('readme');
  const [customFilename, setCustomFilename] = useState('README.md');
  const [customToRepoRoot, setCustomToRepoRoot] = useState(true);
  const [customRootTouched, setCustomRootTouched] = useState(false);
  const [customContent, setCustomContent] = useState('');
  const [customError, setCustomError] = useState('');

  // Jupyter notebooks snapshot
  const [notebooks, setNotebooks] = useState<CodeLabSavedFile[]>([]);

  // IDE projects & files
  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);

  const applyCustomTemplate = (tpl: PublishCustomFileTemplate) => {
    setCustomTplId(tpl.id);
    setCustomFilename(tpl.defaultFilename);
    setCustomToRepoRoot(tpl.defaultToRepoRoot);
    setCustomRootTouched(false);
    setCustomContent(
      tpl.buildContent({
        projectName,
        projectDescription,
        authorName,
      }),
    );
    setCustomError('');
  };

  useEffect(() => {
    if (!open) return;
    setSourceTab(initialTab);
    setTargetFolder(defaultFolder || folders[0] || '知识笔记');
    setFolderMenuOpen(false);
    setQuery('');
    setSelectedIds(new Set());
    setStagedLocalFiles([]);
    setLocalDragOver(false);
    setLocalStatusNote('');
    const hasRootReadme = existingItems.some(
      (it) =>
        it.sourceKind === 'custom' &&
        it.customTargetPath?.trim().toLowerCase() === 'readme.md',
    );
    const defaultTpl =
      PUBLISH_CUSTOM_FILE_TEMPLATES.find(
        (t) => t.id === (hasRootReadme ? 'markdown' : 'readme'),
      ) ?? PUBLISH_CUSTOM_FILE_TEMPLATES[0];
    setCustomTplId(defaultTpl.id);
    setCustomFilename(defaultTpl.defaultFilename);
    setCustomToRepoRoot(defaultTpl.defaultToRepoRoot);
    setCustomRootTouched(false);
    setCustomContent(
      defaultTpl.buildContent({
        projectName,
        projectDescription,
        authorName,
      }),
    );
    setCustomError('');
    setNotebooks(loadCodeLabCollection());
    const projects = loadRecentIdeProjects();
    const mergedProjects =
      defaultProjectRoot && !projects.includes(defaultProjectRoot)
        ? [defaultProjectRoot, ...projects]
        : projects;
    setRecentProjects(mergedProjects);
    setSelectedProject(
      (prev) => defaultProjectRoot || prev || mergedProjects[0] || '',
    );
  }, [
    open,
    initialTab,
    defaultFolder,
    defaultProjectRoot,
    folders,
    existingItems,
    projectName,
    projectDescription,
    authorName,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (folderMenuOpen) {
          setFolderMenuOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, folderMenuOpen, onClose]);

  useEffect(() => {
    if (!folderMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        folderMenuRef.current &&
        e.target instanceof Node &&
        !folderMenuRef.current.contains(e.target)
      ) {
        setFolderMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [folderMenuOpen]);

  useEffect(() => {
    if (!open || sourceTab !== 'code' || !selectedProject || !isTauri()) return;
    let cancelled = false;
    setProjectLoading(true);
    void ideApi
      .listAllFiles(selectedProject, 2500)
      .then((res) => {
        if (!cancelled) setProjectFiles(res.files);
      })
      .catch(() => {
        if (!cancelled) setProjectFiles([]);
      })
      .finally(() => {
        if (!cancelled) setProjectLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sourceTab, selectedProject]);

  const folderOptions = useMemo(() => {
    const tree = buildPublishFolderTree(folders, new Map());
    return flattenPublishFolderTree(tree);
  }, [folders]);

  const existingKeys = useMemo(() => {
    const set = new Set<string>();
    for (const item of existingItems) {
      if (item.sourceKind === 'jupyter' && item.notebookId) {
        set.add(`jupyter::${item.notebookId}`);
      } else if (item.sourcePath) {
        set.add(`${item.sourceKind}::${item.sourcePath.toLowerCase()}`);
      }
    }
    return set;
  }, [existingItems]);

  const q = query.trim().toLowerCase();

  const knowledgeGroups = useMemo(() => {
    const docs = librarySnapshot?.documents ?? [];
    const byCat = new Map<string, MapDocument[]>();
    for (const doc of docs) {
      if (q) {
        const hay =
          `${doc.title} ${doc.category} ${doc.relativePath} ${doc.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const cat = doc.category?.trim() || '未分类';
      const arr = byCat.get(cat) ?? [];
      arr.push(doc);
      byCat.set(cat, arr);
    }
    return Array.from(byCat.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [librarySnapshot, q]);

  const jupyterGroups = useMemo(() => {
    const byFolder = new Map<string, CodeLabSavedFile[]>();
    for (const nb of notebooks) {
      if (q) {
        const hay = `${nb.title} ${nb.folder} ${nb.language}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const folder = nb.folder?.trim() || '未分组';
      const arr = byFolder.get(folder) ?? [];
      arr.push(nb);
      byFolder.set(folder, arr);
    }
    return Array.from(byFolder.entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    );
  }, [notebooks, q]);

  const filteredCodeFiles = useMemo(() => {
    const list = q
      ? projectFiles.filter((p) => p.toLowerCase().includes(q))
      : projectFiles;
    return list.slice(0, 300);
  }, [projectFiles, q]);

  const filteredLocalFiles = useMemo(() => {
    if (!q) return stagedLocalFiles;
    return stagedLocalFiles.filter((f) =>
      `${f.fileName} ${f.sourcePath ?? ''} ${f.relativeSubpath ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [stagedLocalFiles, q]);

  if (!open) return null;

  const cleanTargetFolder =
    normalizePublishFolderPath(targetFolder) || targetFolder;
  const totalSelectedCount = selectedIds.size + stagedLocalFiles.length;

  const toggleKey = (key: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAllKeys = (keys: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = keys.every((k) => next.has(k));
      for (const k of keys) {
        if (allSelected) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const enqueueDiskPaths = (
    paths: string[],
    opts?: { sourceRoot?: string; rootFolderPrefix?: string },
  ) => {
    let added = 0;
    let skipped = 0;
    setStagedLocalFiles((prev) => {
      const seen = new Set(
        prev.map((f) => (f.sourcePath ?? f.id).toLowerCase()),
      );
      const next = [...prev];
      for (const raw of paths) {
        const fullPath = raw.trim();
        if (!fullPath) continue;
        const lower = fullPath.toLowerCase();
        if (seen.has(lower) || existingKeys.has(`code::${lower}`)) {
          skipped += 1;
          continue;
        }
        seen.add(lower);
        const desc = describeLocalImportFile(fullPath);
        let relativeSubpath: string | undefined;
        if (opts?.sourceRoot) {
          const normRoot = opts.sourceRoot
            .replace(/\\/g, '/')
            .replace(/\/+$/, '');
          const normFull = fullPath.replace(/\\/g, '/');
          if (normFull.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
            const inner = normFull.slice(normRoot.length + 1);
            relativeSubpath = opts.rootFolderPrefix
              ? `${opts.rootFolderPrefix}/${inner}`
              : inner;
          }
        }
        next.push({
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: desc.fileName,
          sourcePath: fullPath,
          sourceRoot: opts?.sourceRoot,
          relativeSubpath,
          badge: desc.badge,
          isHtml: desc.isHtml,
          language: desc.language,
          placeAtRepoRoot: !relativeSubpath && desc.isRootSuggested,
        });
        added += 1;
      }
      return next;
    });
    if (added > 0 || skipped > 0) {
      setLocalStatusNote(
        skipped > 0
          ? `已加入 ${added} 个本地文件（跳过 ${skipped} 个已在清单或重复项）`
          : `已暂存 ${added} 个本地文件，确认后同步至仓库`,
      );
    }
  };

  const handlePickLocalFiles = async (mode: 'html' | 'any') => {
    if (!isTauri()) {
      setLocalStatusNote('当前非桌面环境，可将文件直接拖入下方区域导入。');
      return;
    }
    const picked = await openFileDialog({
      directory: false,
      multiple: true,
      title:
        mode === 'html'
          ? '选择本地 HTML / 网页文件加入同步'
          : '选择任意本地文件加入同步',
      filters:
        mode === 'html'
          ? [
              {
                name: 'HTML 与前端网页文件',
                extensions: ['html', 'htm', 'css', 'js', 'mjs', 'svg'],
              },
              { name: '所有文件', extensions: ['*'] },
            ]
          : undefined,
    });
    const list = Array.isArray(picked)
      ? picked
      : typeof picked === 'string'
        ? [picked]
        : [];
    if (list.length > 0) {
      enqueueDiskPaths(list);
    }
  };

  const handlePickLocalDirectory = async () => {
    if (!isTauri()) return;
    const picked = await openFileDialog({
      directory: true,
      multiple: false,
      title: '选择要整体导入的本地文件夹（如 HTML 演示目录）',
    });
    if (typeof picked !== 'string' || !picked.trim()) return;
    const dir = picked.trim();
    setLocalImporting(true);
    setLocalStatusNote('');
    try {
      const res = await ideApi.listAllFiles(dir, 500);
      const prefix = projectFolderName(dir);
      const fullPaths = res.files.map((rel) => joinLocalFsPath(dir, rel));
      enqueueDiskPaths(fullPaths, {
        sourceRoot: dir,
        rootFolderPrefix: prefix,
      });
    } catch (err) {
      setLocalStatusNote(
        err instanceof Error ? err.message : '读取本地文件夹失败',
      );
    } finally {
      setLocalImporting(false);
    }
  };

  const handleLocalDrop = async (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setLocalDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;

    const diskPaths: string[] = [];
    const inlineEntries: StagedLocalFile[] = [];

    for (const file of files) {
      const maybePath = (file as File & { path?: string }).path;
      if (typeof maybePath === 'string' && maybePath.trim()) {
        diskPaths.push(maybePath.trim());
        continue;
      }
      // Browser-context drag fallback: read UTF-8 text files (HTML/CSS/JS/MD/JSON/PY...) directly
      const desc = describeLocalImportFile(file.name);
      if (desc.language === 'binary') {
        setLocalStatusNote(
          `「${file.name}」为二进制文件，请点击上方「选择任意本地文件」从磁盘导入。`,
        );
        continue;
      }
      try {
        const text = await file.text();
        inlineEntries.push({
          id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: desc.fileName,
          sourcePath: null,
          inlineFallbackContent: text,
          badge: desc.badge,
          isHtml: desc.isHtml,
          language: desc.language,
          placeAtRepoRoot: desc.isRootSuggested,
        });
      } catch {
        // ignore unreadable drop entry
      }
    }

    if (diskPaths.length > 0) {
      enqueueDiskPaths(diskPaths);
    }
    if (inlineEntries.length > 0) {
      setStagedLocalFiles((prev) => [...prev, ...inlineEntries]);
      setLocalStatusNote(`已拖入 ${inlineEntries.length} 个本地文本/HTML 文件`);
    }
  };

  const resolveStagedLocalTargetPath = (file: StagedLocalFile): string => {
    const cleanRel = file.relativeSubpath
      ? sanitizeCustomRepoPath(file.relativeSubpath)
      : sanitizeCustomRepoPath(file.fileName);
    const leaf = cleanRel || file.fileName;
    if (file.placeAtRepoRoot) {
      return leaf;
    }
    return cleanTargetFolder ? `${cleanTargetFolder}/${leaf}` : leaf;
  };

  const handleBrowseCodeFolder = async () => {
    if (!isTauri()) return;
    const picked = await openFileDialog({
      directory: true,
      multiple: false,
      title: '选择要挑选代码的本地项目文件夹',
    });
    if (typeof picked === 'string' && picked.trim()) {
      const clean = picked.trim();
      setSelectedProject(clean);
      setRecentProjects((prev) =>
        prev.includes(clean) ? prev : [clean, ...prev],
      );
    }
  };

  const handleConfirmAdd = () => {
    const now = Date.now();
    const rootPath = librarySnapshot?.rootPath ?? '';
    const toAdd: PublishManifestItem[] = [];

    for (const doc of librarySnapshot?.documents ?? []) {
      const key = `k:${doc.id}`;
      if (!selectedIds.has(key)) continue;
      const fullPath = rootPath
        ? joinLocalFsPath(rootPath, doc.relativePath)
        : doc.relativePath;
      if (existingKeys.has(`knowledge::${fullPath.toLowerCase()}`)) continue;
      toAdd.push({
        id: makePublishItemId('knowledge', fullPath),
        sourceKind: 'knowledge',
        folder: cleanTargetFolder,
        title: doc.title || doc.relativePath.split('/').pop() || '未命名文档',
        slug: slugifyPublishName(doc.title || doc.relativePath),
        sourcePath: fullPath,
        sourceRoot: rootPath || undefined,
        addedAt: now,
      });
    }

    for (const nb of notebooks) {
      const key = `j:${nb.id}`;
      if (!selectedIds.has(key)) continue;
      if (existingKeys.has(`jupyter::${nb.id}`)) continue;
      toAdd.push({
        id: makePublishItemId('jupyter', nb.id),
        sourceKind: 'jupyter',
        folder: cleanTargetFolder,
        title: nb.title || 'Jupyter 实验本',
        slug: slugifyPublishName(nb.title || nb.id),
        notebookId: nb.id,
        language: nb.language,
        addedAt: now,
      });
    }

    if (selectedProject) {
      for (const relPath of projectFiles) {
        const key = `c:${selectedProject}::${relPath}`;
        if (!selectedIds.has(key)) continue;
        const fullPath = joinLocalFsPath(selectedProject, relPath);
        if (existingKeys.has(`code::${fullPath.toLowerCase()}`)) continue;
        const fileName = relPath.split('/').pop() ?? relPath;
        toAdd.push({
          id: makePublishItemId('code', fullPath),
          sourceKind: 'code',
          folder: cleanTargetFolder,
          title: fileName,
          slug: slugifyPublishName(relPath.replace(/\//g, '-')),
          sourcePath: fullPath,
          sourceRoot: selectedProject,
          language: detectIdeLanguage(relPath),
          addedAt: now,
        });
      }
    }

    for (const localFile of stagedLocalFiles) {
      const explicitTarget =
        localFile.placeAtRepoRoot || localFile.relativeSubpath
          ? sanitizeCustomRepoPath(resolveStagedLocalTargetPath(localFile)) ||
            undefined
          : undefined;
      if (localFile.sourcePath) {
        if (existingKeys.has(`code::${localFile.sourcePath.toLowerCase()}`)) {
          continue;
        }
        toAdd.push({
          id: makePublishItemId('code', localFile.sourcePath),
          sourceKind: 'code',
          folder: cleanTargetFolder,
          title: localFile.fileName,
          slug: slugifyPublishName(
            localFile.relativeSubpath?.replace(/\//g, '-') ||
              localFile.fileName,
          ),
          sourcePath: localFile.sourcePath,
          sourceRoot: localFile.sourceRoot,
          language: localFile.language,
          customTargetPath: explicitTarget,
          addedAt: now,
        });
      } else {
        const uniqueKey = `${explicitTarget ?? `${cleanTargetFolder}/${localFile.fileName}`}::${now}-${Math.random().toString(36).slice(2, 6)}`;
        toAdd.push({
          id: makePublishItemId('custom', uniqueKey),
          sourceKind: 'custom',
          folder: cleanTargetFolder,
          title: localFile.fileName,
          slug: slugifyPublishName(localFile.fileName),
          language: localFile.language,
          inlineContent: localFile.inlineFallbackContent ?? '',
          customTargetPath: explicitTarget,
          addedAt: now,
        });
      }
    }

    if (toAdd.length > 0) {
      onAddItems(toAdd);
    }
    onClose();
  };

  const handleConfirmCreateCustom = () => {
    const cleanName = customFilename.trim();
    if (!cleanName) {
      setCustomError(
        '请输入文件名，例如 README.md、index.html 或 requirements.txt',
      );
      return;
    }
    const sanitizedPath = sanitizeCustomRepoPath(cleanName);
    if (!sanitizedPath) {
      setCustomError('文件名包含非法路径片段，请重新输入。');
      return;
    }
    const baseTitle = sanitizedPath.split('/').pop() || cleanName;
    const targetRepoPath = customToRepoRoot ? sanitizedPath : undefined;
    if (
      targetRepoPath &&
      existingItems.some(
        (it) =>
          it.sourceKind === 'custom' &&
          it.customTargetPath?.trim().toLowerCase() ===
            targetRepoPath.toLowerCase(),
      )
    ) {
      setCustomError(
        `同步清单中已存在目标路径「${targetRepoPath}」，请更换文件名或直接编辑现有文件。`,
      );
      return;
    }
    const now = Date.now();
    const uniqueKey = `${targetRepoPath ?? `${cleanTargetFolder}/${baseTitle}`}::${now}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: PublishManifestItem = {
      id: makePublishItemId('custom', uniqueKey),
      sourceKind: 'custom',
      folder: cleanTargetFolder,
      title: baseTitle,
      slug: slugifyPublishName(baseTitle),
      language: detectCustomFileLanguage(baseTitle),
      inlineContent: customContent,
      customTargetPath: targetRepoPath,
      addedAt: now,
    };
    onAddItems([newItem]);
    onClose();
  };

  const customResolvedPreviewPath = customToRepoRoot
    ? sanitizeCustomRepoPath(customFilename) || 'README.md'
    : `${cleanTargetFolder}/${sanitizeCustomRepoPath(customFilename) || 'untitled.md'}`;

  const tabs: Array<{
    id: PublishPickerTab;
    label: string;
    count?: number;
    badge?: string;
  }> = [
    {
      id: 'knowledge',
      label: '文档知识库',
      count: librarySnapshot?.documents.length ?? 0,
    },
    { id: 'jupyter', label: 'Jupyter 实验本', count: notebooks.length },
    { id: 'code', label: '编辑器代码' },
    {
      id: 'local',
      label: '本地文件',
      count: stagedLocalFiles.length > 0 ? stagedLocalFiles.length : undefined,
      badge: stagedLocalFiles.length === 0 ? 'HTML' : undefined,
    },
    { id: 'custom', label: '新建自建' },
  ];

  return (
    <div className="pub-modal-backdrop" onMouseDown={onClose}>
      <div
        className="pub-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-label="添加同步文件"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="pub-picker-head">
          <div className="pub-picker-head-lead">
            <span className="pub-picker-head-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.6 4.2A1.4 1.4 0 0 1 4 2.8h2.6l1.3 1.5H12A1.4 1.4 0 0 1 13.4 5.7v6.1A1.4 1.4 0 0 1 12 13.2H4a1.4 1.4 0 0 1-1.4-1.4V4.2Z"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
                <path
                  d="M8 6.8v4M6 8.8h4"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <div className="pub-picker-head-title">
              <strong>添加同步文件</strong>
              <span>
                从知识库、实验本、工程代码或本机 HTML / 任意文件挑选并纳入
                GitHub 同步清单
              </span>
            </div>
          </div>
          <button
            type="button"
            className="pub-picker-close-btn"
            onClick={onClose}
            aria-label="关闭添加弹窗"
          >
            <IdeCloseGlyph size={12} />
          </button>
        </div>

        <div className="pub-picker-controls">
          <div className="pub-picker-tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={sourceTab === t.id}
                className={`pub-picker-tab${sourceTab === t.id ? ' is-active' : ''}`}
                onClick={() => setSourceTab(t.id)}
              >
                <TabIcon tab={t.id} />
                <span>{t.label}</span>
                {typeof t.count === 'number' && <em>{t.count}</em>}
                {t.badge && <i className="pub-picker-tab-tag">{t.badge}</i>}
              </button>
            ))}
          </div>

          <div className="pub-picker-target-row">
            <div className="pub-picker-cat-wrap" ref={folderMenuRef}>
              <span className="pub-picker-cat-prefix">存入分类</span>
              <button
                type="button"
                className={`pub-picker-cat-trigger${folderMenuOpen ? ' is-open' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={folderMenuOpen}
                onClick={() => setFolderMenuOpen((v) => !v)}
              >
                <IdeFolderIcon size={13} />
                <span className="pub-picker-cat-value">
                  {cleanTargetFolder}
                </span>
                <svg
                  className="pub-picker-cat-caret"
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="m4.5 6.3 3.5 3.6 3.5-3.6"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              {folderMenuOpen && (
                <div
                  className="pub-picker-cat-menu"
                  role="listbox"
                  aria-label="选择存入分类"
                >
                  {folderOptions.map((opt) => {
                    const activeOpt = opt.path === cleanTargetFolder;
                    return (
                      <button
                        key={opt.path}
                        type="button"
                        role="option"
                        aria-selected={activeOpt}
                        className={`pub-picker-cat-opt${activeOpt ? ' is-active' : ''}`}
                        style={{
                          paddingLeft: `${10 + opt.depth * 14}px`,
                        }}
                        onClick={() => {
                          setTargetFolder(opt.path);
                          setFolderMenuOpen(false);
                        }}
                      >
                        <IdeFolderIcon size={13} />
                        <span className="pub-picker-cat-opt-name">
                          {opt.name}
                        </span>
                        {activeOpt && (
                          <svg
                            className="pub-picker-cat-check"
                            width="12"
                            height="12"
                            viewBox="0 0 12 12"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M2.4 6.2 4.9 8.7 9.6 3.5"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {sourceTab !== 'custom' ? (
              <div className="pub-picker-search-wrap">
                <svg
                  className="pub-picker-search-icon"
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="7.2"
                    cy="7.2"
                    r="4.6"
                    stroke="currentColor"
                    strokeWidth="1.35"
                  />
                  <path
                    d="m10.7 10.7 2.8 2.8"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                </svg>
                <input
                  type="text"
                  className="pub-picker-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    sourceTab === 'knowledge'
                      ? '搜索知识库笔记标题、分类或标签…'
                      : sourceTab === 'jupyter'
                        ? '搜索 Jupyter 实验本名称或分组…'
                        : sourceTab === 'local'
                          ? '筛选已选中的本地文件…'
                          : '按文件名或路径筛选工程代码…'
                  }
                />
                {query && (
                  <button
                    type="button"
                    className="pub-picker-search-clear"
                    onClick={() => setQuery('')}
                    aria-label="清空搜索"
                  >
                    <IdeCloseGlyph size={10} />
                  </button>
                )}
              </div>
            ) : (
              <span className="pub-custom-path-hint">
                无需依赖磁盘文件，在线编写 README / HTML / 配置文件并推送
              </span>
            )}
          </div>
        </div>

        <div className="pub-picker-body">
          {sourceTab === 'knowledge' && (
            <>
              {knowledgeGroups.length === 0 ? (
                <div className="pub-picker-empty">
                  {librarySnapshot?.documents.length
                    ? '没有匹配的知识库文档'
                    : '当前知识库尚未加载文档，请先在「知识库」中配置本地文件夹。'}
                </div>
              ) : (
                knowledgeGroups.map(([cat, docs]) => {
                  const rootPath = librarySnapshot?.rootPath ?? '';
                  const selectableKeys = docs
                    .filter((d) => {
                      const fp = rootPath
                        ? joinLocalFsPath(rootPath, d.relativePath)
                        : d.relativePath;
                      return !existingKeys.has(
                        `knowledge::${fp.toLowerCase()}`,
                      );
                    })
                    .map((d) => `k:${d.id}`);
                  const allGroupChecked =
                    selectableKeys.length > 0 &&
                    selectableKeys.every((k) => selectedIds.has(k));
                  return (
                    <div key={cat} className="pub-picker-group">
                      <div className="pub-picker-group-head">
                        <IdeFolderIcon size={13} />
                        <strong>{cat}</strong>
                        <span className="pub-picker-group-count">
                          {docs.length}
                        </span>
                        {selectableKeys.length > 0 && (
                          <button
                            type="button"
                            className="pub-picker-group-action"
                            onClick={() => selectAllKeys(selectableKeys)}
                          >
                            {allGroupChecked ? '取消全选' : '全选此目录'}
                          </button>
                        )}
                      </div>
                      <div className="pub-picker-list">
                        {docs.map((doc) => {
                          const fullPath = rootPath
                            ? joinLocalFsPath(rootPath, doc.relativePath)
                            : doc.relativePath;
                          const alreadyAdded = existingKeys.has(
                            `knowledge::${fullPath.toLowerCase()}`,
                          );
                          const key = `k:${doc.id}`;
                          const checked = selectedIds.has(key);
                          return (
                            <label
                              key={doc.id}
                              className={`pub-picker-row${alreadyAdded ? ' is-disabled' : ''}${checked ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                className="pub-picker-native-check"
                                disabled={alreadyAdded}
                                checked={alreadyAdded || checked}
                                onChange={() => toggleKey(key)}
                              />
                              <PickerCheckbox
                                checked={alreadyAdded || checked}
                                disabled={alreadyAdded}
                              />
                              <IdeFileIcon path={doc.relativePath} size={15} />
                              <span className="pub-picker-row-title">
                                {doc.title}
                              </span>
                              <span className="pub-picker-row-meta">
                                {alreadyAdded
                                  ? '已在同步清单'
                                  : doc.kind === 'mindmap'
                                    ? '导图文档'
                                    : doc.relativePath}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {sourceTab === 'jupyter' && (
            <>
              {jupyterGroups.length === 0 ? (
                <div className="pub-picker-empty">
                  {notebooks.length
                    ? '没有匹配的 Jupyter 实验本'
                    : '暂未发现已保存的 Jupyter 实验本。'}
                </div>
              ) : (
                jupyterGroups.map(([folder, nbs]) => {
                  const selectableKeys = nbs
                    .filter((nb) => !existingKeys.has(`jupyter::${nb.id}`))
                    .map((nb) => `j:${nb.id}`);
                  const allGroupChecked =
                    selectableKeys.length > 0 &&
                    selectableKeys.every((k) => selectedIds.has(k));
                  return (
                    <div key={folder} className="pub-picker-group">
                      <div className="pub-picker-group-head">
                        <IdeFolderIcon size={13} />
                        <strong>{folder}</strong>
                        <span className="pub-picker-group-count">
                          {nbs.length}
                        </span>
                        {selectableKeys.length > 0 && (
                          <button
                            type="button"
                            className="pub-picker-group-action"
                            onClick={() => selectAllKeys(selectableKeys)}
                          >
                            {allGroupChecked ? '取消全选' : '全选此笔记本'}
                          </button>
                        )}
                      </div>
                      <div className="pub-picker-list">
                        {nbs.map((nb) => {
                          const alreadyAdded = existingKeys.has(
                            `jupyter::${nb.id}`,
                          );
                          const key = `j:${nb.id}`;
                          const checked = selectedIds.has(key);
                          return (
                            <label
                              key={nb.id}
                              className={`pub-picker-row${alreadyAdded ? ' is-disabled' : ''}${checked ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                className="pub-picker-native-check"
                                disabled={alreadyAdded}
                                checked={alreadyAdded || checked}
                                onChange={() => toggleKey(key)}
                              />
                              <PickerCheckbox
                                checked={alreadyAdded || checked}
                                disabled={alreadyAdded}
                              />
                              <CodeLanguageIcon
                                language={nb.language}
                                size={15}
                              />
                              <span className="pub-picker-row-title">
                                {nb.title}
                              </span>
                              <span className="pub-picker-row-meta">
                                {alreadyAdded
                                  ? '已在同步清单'
                                  : `${nb.language.toUpperCase()} · ${nb.cells.length} 格`}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {sourceTab === 'code' && (
            <div className="pub-picker-code-wrap">
              <div className="pub-picker-project-bar">
                <select
                  className="pub-select pub-picker-project-select"
                  value={selectedProject}
                  onChange={(e) => setSelectedProject(e.target.value)}
                >
                  {recentProjects.length === 0 && (
                    <option value="">请选择本地代码工程…</option>
                  )}
                  {recentProjects.map((dir) => (
                    <option key={dir} value={dir}>
                      {projectFolderName(dir)} — {dir}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="pub-btn"
                  onClick={() => void handleBrowseCodeFolder()}
                >
                  选择工程目录…
                </button>
              </div>

              {projectLoading ? (
                <div className="pub-picker-empty">正在读取工程文件索引…</div>
              ) : !selectedProject ? (
                <div className="pub-picker-empty">
                  请选择一个编辑器工程目录，或切至「本地文件」直接导入 HTML /
                  任意本地文件。
                </div>
              ) : filteredCodeFiles.length === 0 ? (
                <div className="pub-picker-empty">
                  当前筛选条件下无匹配代码文件
                </div>
              ) : (
                <div className="pub-picker-list">
                  {filteredCodeFiles.map((relPath) => {
                    const fullPath = joinLocalFsPath(selectedProject, relPath);
                    const alreadyAdded = existingKeys.has(
                      `code::${fullPath.toLowerCase()}`,
                    );
                    const key = `c:${selectedProject}::${relPath}`;
                    const checked = selectedIds.has(key);
                    return (
                      <label
                        key={relPath}
                        className={`pub-picker-row${alreadyAdded ? ' is-disabled' : ''}${checked ? ' is-selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="pub-picker-native-check"
                          disabled={alreadyAdded}
                          checked={alreadyAdded || checked}
                          onChange={() => toggleKey(key)}
                        />
                        <PickerCheckbox
                          checked={alreadyAdded || checked}
                          disabled={alreadyAdded}
                        />
                        <IdeFileIcon path={relPath} size={15} />
                        <span className="pub-picker-row-title">
                          {relPath.split('/').pop()}
                        </span>
                        <span className="pub-picker-row-meta">
                          {alreadyAdded ? '已在同步清单' : relPath}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {sourceTab === 'local' && (
            <div className="pub-local-wrap">
              <div
                className={`pub-local-dropzone${localDragOver ? ' is-drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setLocalDragOver(true);
                }}
                onDragLeave={() => setLocalDragOver(false)}
                onDrop={(e) => void handleLocalDrop(e)}
              >
                <div className="pub-local-drop-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                    <path
                      d="M10 13V4.2M6.8 7.4 10 4.2l3.2 3.2"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M3.5 13.2v2.1a1.2 1.2 0 0 0 1.2 1.2h10.6a1.2 1.2 0 0 0 1.2-1.2v-2.1"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <div className="pub-local-drop-copy">
                  <strong>导入本机 HTML 页面或任意文件</strong>
                  <span>
                    支持拖拽文件到此处，或通过下方按钮批量选取
                    HTML、CSS、JS、图片、PDF、数据集等（1:1 原样同步）
                  </span>
                </div>
                <div className="pub-local-drop-actions">
                  <button
                    type="button"
                    className="pub-local-pick-btn is-accent"
                    disabled={localImporting}
                    onClick={() => void handlePickLocalFiles('html')}
                  >
                    选择 HTML / 网页
                  </button>
                  <button
                    type="button"
                    className="pub-local-pick-btn"
                    disabled={localImporting}
                    onClick={() => void handlePickLocalFiles('any')}
                  >
                    选择任意本地文件
                  </button>
                  <button
                    type="button"
                    className="pub-local-pick-btn"
                    disabled={localImporting}
                    onClick={() => void handlePickLocalDirectory()}
                  >
                    {localImporting ? '扫描目录中…' : '导入本地文件夹'}
                  </button>
                </div>
              </div>

              {localStatusNote && (
                <div className="pub-local-note">{localStatusNote}</div>
              )}

              {stagedLocalFiles.length > 0 && (
                <div className="pub-picker-group">
                  <div className="pub-picker-group-head">
                    <strong>待加入的本地文件</strong>
                    <span className="pub-picker-group-count">
                      {stagedLocalFiles.length}
                    </span>
                    <button
                      type="button"
                      className="pub-picker-group-action"
                      onClick={() => {
                        setStagedLocalFiles([]);
                        setLocalStatusNote('');
                      }}
                    >
                      清空列表
                    </button>
                  </div>
                  <div className="pub-local-staged-list">
                    {filteredLocalFiles.map((item) => {
                      const targetPath = resolveStagedLocalTargetPath(item);
                      return (
                        <div key={item.id} className="pub-local-staged-row">
                          <IdeFileIcon path={item.fileName} size={15} />
                          <div className="pub-local-staged-main">
                            <div className="pub-local-staged-titleline">
                              <span className="pub-local-staged-name">
                                {item.fileName}
                              </span>
                              <span
                                className={`pub-local-ext-badge${item.isHtml ? ' is-html' : ''}`}
                              >
                                {item.badge}
                              </span>
                            </div>
                            <span
                              className="pub-local-staged-path"
                              title={item.sourcePath ?? item.fileName}
                            >
                              → {targetPath}
                            </span>
                          </div>
                          <button
                            type="button"
                            className={`pub-local-loc-pill${item.placeAtRepoRoot ? ' is-root' : ''}`}
                            title={
                              item.placeAtRepoRoot
                                ? '当前直接放在仓库根目录；点击切换为归入所选分类'
                                : '当前归入所选分类目录；点击切换为直接放到仓库根目录'
                            }
                            onClick={() =>
                              setStagedLocalFiles((prev) =>
                                prev.map((f) =>
                                  f.id === item.id
                                    ? {
                                        ...f,
                                        placeAtRepoRoot: !f.placeAtRepoRoot,
                                      }
                                    : f,
                                ),
                              )
                            }
                          >
                            {item.placeAtRepoRoot ? '仓库根目录' : '分类目录'}
                          </button>
                          <button
                            type="button"
                            className="pub-local-remove-btn"
                            aria-label={`移除 ${item.fileName}`}
                            onClick={() =>
                              setStagedLocalFiles((prev) =>
                                prev.filter((f) => f.id !== item.id),
                              )
                            }
                          >
                            <IdeCloseGlyph size={10} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {sourceTab === 'custom' && (
            <div className="pub-custom-create-wrap">
              <div className="pub-custom-tpl-row">
                {PUBLISH_CUSTOM_FILE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`pub-custom-tpl-chip${customTplId === tpl.id ? ' is-active' : ''}`}
                    title={tpl.summary}
                    onClick={() => applyCustomTemplate(tpl)}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <div className="pub-custom-field-grid">
                <label className="pub-custom-field">
                  <span>文件名（支持相对路径）</span>
                  <input
                    type="text"
                    className="pub-input"
                    value={customFilename}
                    autoFocus
                    placeholder="如 README.md、index.html、requirements.txt"
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomFilename(val);
                      setCustomError('');
                      if (!customRootTouched) {
                        setCustomToRepoRoot(isRootConventionFilename(val));
                      }
                    }}
                  />
                </label>

                <div className="pub-custom-field">
                  <span>发布位置</span>
                  <div className="pub-custom-loc-toggle" role="radiogroup">
                    <button
                      type="button"
                      className={`pub-custom-loc-btn${customToRepoRoot ? ' is-active' : ''}`}
                      onClick={() => {
                        setCustomRootTouched(true);
                        setCustomToRepoRoot(true);
                        setCustomError('');
                      }}
                    >
                      仓库路径
                    </button>
                    <button
                      type="button"
                      className={`pub-custom-loc-btn${!customToRepoRoot ? ' is-active' : ''}`}
                      onClick={() => {
                        setCustomRootTouched(true);
                        setCustomToRepoRoot(false);
                        setCustomError('');
                      }}
                    >
                      分类文档
                    </button>
                  </div>
                </div>
              </div>

              <div className="pub-custom-path-bar">
                <span>目标路径</span>
                <code>{customResolvedPreviewPath}</code>
                {customToRepoRoot &&
                  customResolvedPreviewPath.toLowerCase() === 'readme.md' && (
                    <em>将作为 GitHub 仓库主页 README.md（替代自动索引页）</em>
                  )}
              </div>

              <label className="pub-custom-field is-grow">
                <span>初始内容（创建后仍可在工作区继续实时编辑）</span>
                <textarea
                  className="pub-custom-modal-editor"
                  value={customContent}
                  placeholder="在此编写 README、HTML 页面或配置文件内容…"
                  onChange={(e) => setCustomContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      const next = `${customContent.slice(0, start)}  ${customContent.slice(end)}`;
                      setCustomContent(next);
                      requestAnimationFrame(() => {
                        el.selectionStart = start + 2;
                        el.selectionEnd = start + 2;
                      });
                    }
                  }}
                />
              </label>

              {customError && (
                <div className="pub-modal-error" role="alert">
                  {customError}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="pub-picker-foot">
          {sourceTab === 'custom' ? (
            <>
              <span className="pub-picker-count">
                新建自建文件 → <code>{customResolvedPreviewPath}</code>
              </span>
              <div className="pub-picker-foot-actions">
                <button type="button" className="pub-btn" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="pub-btn is-accent-cta"
                  disabled={!customFilename.trim()}
                  onClick={handleConfirmCreateCustom}
                >
                  创建并加入同步清单
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="pub-picker-foot-summary">
                <span className="pub-picker-count">
                  已选 <strong>{totalSelectedCount}</strong> 项
                </span>
                <span className="pub-picker-target-pill">
                  → {cleanTargetFolder}
                </span>
                {totalSelectedCount > 0 && (
                  <button
                    type="button"
                    className="pub-picker-clear-all"
                    onClick={() => {
                      setSelectedIds(new Set());
                      setStagedLocalFiles([]);
                      setLocalStatusNote('');
                    }}
                  >
                    清空
                  </button>
                )}
              </div>
              <div className="pub-picker-foot-actions">
                <button type="button" className="pub-btn" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="pub-btn is-accent-cta"
                  disabled={totalSelectedCount === 0}
                  onClick={handleConfirmAdd}
                >
                  加入同步清单
                  {totalSelectedCount > 0 ? ` (${totalSelectedCount})` : ''}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
