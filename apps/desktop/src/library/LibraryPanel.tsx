import { latestFrame } from '../performance/scheduler/interaction-scheduler';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type {
  EpubBookDocument,
  LibrarySnapshot,
  MapDocument,
  PlantUmlDocument,
  TextDocument,
} from './library';
import {
  buildLibraryFolderTree,
  type LibraryFolderNode,
} from './library-folder-tree';
import {
  RailFolderIcon,
  RailListIcon,
  RailOutlineIcon,
  RailPlusIcon,
  RailSparklesIcon,
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import type { NewFileKind } from '../workbench/templates';
import { clampKnowledgeSidebarWidth } from '../workbench/workbench-pane-resize';
import {
  resolveNewKnowledgeCategoryPath,
  UNFILED_FOLDER,
} from '../knowledge/knowledge-notes';
import { formatRelativeDate } from '../knowledge/knowledge-completions';

export interface LibraryPanelProps {
  snapshot: LibrarySnapshot | null;
  documents: MapDocument[];
  docCount?: number;
  onSwitchToDocuments?: () => void;
  selectedPath: string | null;
  /** The .puml file open in the PlantUML canvas, if any. */
  selectedPlantUmlPath?: string | null;
  /** The .mmd diagram open in the diagram workbench, if any. */
  selectedTextPath?: string | null;
  collapsed: boolean;
  sidebarWidth?: number;
  onSidebarWidthChange?: (width: number) => void;
  shortcutActive?: boolean;
  categoryFilter: string;
  query: string;
  busy: boolean;
  showBooks?: boolean;
  showDocumentCreation?: boolean;
  summarizeEpubOnImport: boolean;
  currentMarkdown?: string;
  onSearch: (value: string) => void;
  onChooseRoot: () => void;
  onRefresh: () => void;
  onCreateDocument: (folder?: string) => void;
  onCreateWithAi: () => void;
  onImportEpub: () => void;
  onImportXmind?: (folder?: string) => void;
  onOpenBook: (book: EpubBookDocument) => void;
  onOpenPlantUmlFile: (file: PlantUmlDocument) => void;
  onDeletePlantUmlFile: (file: PlantUmlDocument) => void;
  onOpenTextDocument: (file: TextDocument) => void;
  onDeleteTextDocument: (file: TextDocument) => void;
  /** Creates an empty file of the chosen kind in the target folder and opens it. */
  onCreateOfKind: (kind: NewFileKind, folder?: string) => void;
  onToggleEpubSummary: (enabled: boolean) => void;
  onCreateCategory: (category: string) => Promise<boolean>;
  onRenameFolder: (path: string, newName: string) => Promise<boolean>;
  onSelectCategory: (category: string) => void;
  onOpenDocument: (document: MapDocument) => void;
  onDeleteDocument: (document: MapDocument) => void;
  onToggleCollapse: () => void;
  onNavigateToLine?: (lineIndex: number) => void;
}

export interface OutlineItem {
  lineIndex: number;
  depth: number;
  text: string;
}

const COLLAPSED_FOLDERS_STORAGE_KEY = 'seamind.mindmap.collapsedFolders';

function readCollapsedFolders(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_FOLDERS_STORAGE_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function writeCollapsedFolders(folders: Set<string>): void {
  try {
    localStorage.setItem(
      COLLAPSED_FOLDERS_STORAGE_KEY,
      JSON.stringify([...folders]),
    );
  } catch {
    // Ignore storage errors
  }
}

function FolderIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.3 1.5h5.4A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FolderPlusIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.3 1.5h5.4A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M8 7v3.6M6.2 8.8h3.6"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MindmapNoteIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="2.2"
        y="2.7"
        width="11.6"
        height="10.6"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path
        d="M5 6.2h6M5 9.4h4"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

function BookOutlineIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.2 3.5A1.4 1.4 0 0 1 3.6 2.1H7v11.8H3.6a1.4 1.4 0 0 1-1.4-1.4v-9Zm11.6 0a1.4 1.4 0 0 0-1.4-1.4H9v11.8h3.4a1.4 1.4 0 0 0 1.4-1.4v-9Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DiagramNodeIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2.5"
        width="4.5"
        height="3.5"
        rx="0.8"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <rect
        x="9.5"
        y="10"
        width="4.5"
        height="3.5"
        rx="0.8"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M4.25 6v2.5a1.5 1.5 0 0 0 1.5 1.5h3.75"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PumlFileIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3.5 2.5h6.3L12.5 5.2v8.3a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 2.6v2.8h2.8M5.2 8.4h5.6M5.2 11h3.8"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronRightIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      className={`kb-svg-icon kb-chevron${expanded ? ' is-expanded' : ''}`}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 4.2 9.8 8 6 11.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 3.2v9.6M3.2 8h9.6"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      className="kb-svg-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3.2 4.4h9.6M6.2 4.4V3.1a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.3M4.6 4.4l.6 8.3a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.6-8.3"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      className="kb-svg-icon kb-search-icon"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.3" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="m10.3 10.3 3.2 3.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function parseMarkdownOutline(markdown: string): OutlineItem[] {
  if (!markdown) return [];
  const lines = markdown.split(/\r?\n/);
  const items: OutlineItem[] = [];
  let inCode = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const headingMatch = rawLine.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const depth = headingMatch[1].length;
      const cleanText = headingMatch[2]
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/[*_~]/g, '')
        .trim();
      if (cleanText) {
        items.push({ lineIndex: i, depth, text: cleanText });
      }
      continue;
    }

    const listMatch = rawLine.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      const indent = listMatch[1].length;
      const depth = Math.min(6, Math.floor(indent / 2) + 2);
      const cleanText = listMatch[3]
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/[*_~]/g, '')
        .trim();
      if (
        cleanText &&
        !cleanText.startsWith('<!--') &&
        cleanText.length <= 60
      ) {
        items.push({ lineIndex: i, depth, text: cleanText });
      }
    }
  }

  if (items.length === 0) {
    let inCodeFallback = false;
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();
      if (trimmed.startsWith('```')) {
        inCodeFallback = !inCodeFallback;
        continue;
      }
      if (inCodeFallback) continue;
      const listMatch = rawLine.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (listMatch) {
        const indent = listMatch[1].length;
        const depth = Math.min(6, Math.floor(indent / 2) + 1);
        const cleanText = listMatch[3]
          .replace(/\[(.*?)\]\(.*?\)/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/[*_~]/g, '')
          .trim();
        if (cleanText && !cleanText.startsWith('<!--')) {
          items.push({ lineIndex: i, depth, text: cleanText });
        }
      }
    }
  }

  return items;
}

type SortMode = 'updated' | 'title' | 'category';
type DeleteConfirmation =
  | { kind: 'map'; document: MapDocument }
  | { kind: 'plantuml'; document: PlantUmlDocument }
  | { kind: 'text'; document: TextDocument };
type FolderContextMenu = {
  path: string;
  name: string;
  canRename: boolean;
  x: number;
  y: number;
};

export default function LibraryPanel({
  snapshot,
  documents,
  docCount = 0,
  onSwitchToDocuments,
  selectedPath,
  selectedPlantUmlPath = null,
  selectedTextPath = null,
  collapsed,
  sidebarWidth = 264,
  onSidebarWidthChange,
  shortcutActive = false,
  categoryFilter,
  query,
  busy,
  showBooks = true,
  showDocumentCreation = true,
  summarizeEpubOnImport,
  currentMarkdown,
  onSearch,
  onChooseRoot,
  onRefresh,
  onCreateDocument,
  onCreateWithAi,
  onImportEpub,
  onImportXmind,
  onOpenBook,
  onOpenPlantUmlFile,
  onDeletePlantUmlFile,
  onOpenTextDocument,
  onDeleteTextDocument,
  onCreateOfKind,
  onToggleEpubSummary,
  onCreateCategory,
  onRenameFolder,
  onSelectCategory,
  onOpenDocument,
  onDeleteDocument,
  onToggleCollapse,
  onNavigateToLine,
}: LibraryPanelProps) {
  const [activeTab, setActiveTab] = useState<'files' | 'outline'>('files');
  useSidebarCollapseShortcut(onToggleCollapse, shortcutActive);
  const [sortMode, setSortMode] = useState<SortMode>('updated');
  const [collapsedFolders, setCollapsedFolders] =
    useState<Set<string>>(readCollapsedFolders);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [categoryInput, setCategoryInput] = useState('');
  const [categorySubmitting, setCategorySubmitting] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] =
    useState<DeleteConfirmation | null>(null);
  const [outlineFilter, setOutlineFilter] = useState('');
  const [folderContextMenu, setFolderContextMenu] =
    useState<FolderContextMenu | null>(null);
  const [renameFolder, setRenameFolder] = useState<Pick<
    FolderContextMenu,
    'path' | 'name'
  > | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renamePending, setRenamePending] = useState(false);

  const fabContainerRef = useRef<HTMLDivElement>(null);
  const categoryInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const folderContextMenuRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const resizeDragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    latestWidth: number;
  } | null>(null);

  const effectiveSelectedFolder =
    selectedFolder && selectedFolder !== UNFILED_FOLDER ? selectedFolder : null;
  const effectiveFolder = effectiveSelectedFolder ?? UNFILED_FOLDER;

  const clampSidebarWidth = (value: number) =>
    clampKnowledgeSidebarWidth(
      value,
      typeof window !== 'undefined' ? window.innerWidth : undefined,
    );

  const handleResizerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !onSidebarWidthChange) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      resizeDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth: sidebarWidth,
        latestWidth: sidebarWidth,
      };
    },
    [onSidebarWidthChange, sidebarWidth],
  );

  const widthPreview = useMemo(
    () =>
      latestFrame<number>((width) =>
        sidebarRef.current
          ?.closest<HTMLElement>('.app-shell')
          ?.style.setProperty('--sidebar-preview', width + 'px'),
      ),
    [],
  );
  useEffect(() => {
    const shell = sidebarRef.current?.closest<HTMLElement>('.app-shell');
    return () => {
      widthPreview.cancel();
      shell?.style.removeProperty('--sidebar-preview');
    };
  }, [widthPreview]);
  const handleResizerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId || !onSidebarWidthChange)
        return;
      const nextWidth = clampSidebarWidth(
        drag.startWidth + (event.clientX - drag.startX),
      );
      drag.latestWidth = nextWidth;
      widthPreview.update(nextWidth);
    },
    [onSidebarWidthChange, widthPreview],
  );

  const finishResize = useCallback(
    (pointerId: number) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== pointerId) return;
      resizeDragRef.current = null;
      widthPreview.cancel();
      sidebarRef.current
        ?.closest<HTMLElement>('.app-shell')
        ?.style.removeProperty('--sidebar-preview');
      onSidebarWidthChange?.(drag.latestWidth);
    },
    [widthPreview, onSidebarWidthChange],
  );

  const resetSidebarWidth = useCallback(() => {
    onSidebarWidthChange?.(264);
  }, [onSidebarWidthChange]);

  // Close FAB popover on outside click
  useEffect(() => {
    if (!fabMenuOpen && !creatingCategory) return;
    const handleOutsidePointer = (event: PointerEvent) => {
      if (
        fabContainerRef.current &&
        !fabContainerRef.current.contains(event.target as Node)
      ) {
        setFabMenuOpen(false);
        setCreatingCategory(false);
        setCategoryInput('');
      }
    };
    window.addEventListener('pointerdown', handleOutsidePointer, true);
    return () =>
      window.removeEventListener('pointerdown', handleOutsidePointer, true);
  }, [fabMenuOpen, creatingCategory]);

  // Focus inline folder name input when opened
  useEffect(() => {
    if (!creatingCategory) return;
    const frame = window.requestAnimationFrame(() => {
      categoryInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [creatingCategory]);

  // Focus folder rename input when modal opens
  useEffect(() => {
    if (!renameFolder) return;
    const frame = window.requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [renameFolder]);

  // Dismiss folder context menu on outside click or Escape
  useEffect(() => {
    if (!folderContextMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!folderContextMenuRef.current?.contains(event.target as Node)) {
        setFolderContextMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFolderContextMenu(null);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [folderContextMenu]);

  // Global Escape handler for FAB popover
  useEffect(() => {
    if (!fabMenuOpen && !creatingCategory) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (creatingCategory) {
        setCreatingCategory(false);
        setCategoryInput('');
      } else {
        setFabMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fabMenuOpen, creatingCategory]);

  // Reveal the PUML or diagram file that was opened
  const revealedPath = selectedPlantUmlPath ?? selectedTextPath;
  useEffect(() => {
    if (!revealedPath) return undefined;
    const file = [
      ...(snapshot?.plantumlFiles ?? []),
      ...(snapshot?.textDocuments ?? []),
    ].find((candidate) => candidate.relativePath === revealedPath);
    const folder =
      file?.category ?? revealedPath.split('/').slice(0, -1).join('/');
    const ancestors = folder
      .split('/')
      .filter(Boolean)
      .map((_, index, parts) => parts.slice(0, index + 1).join('/'));
    setCollapsedFolders((previous) => {
      if (!ancestors.some((path) => previous.has(path))) return previous;
      const next = new Set(
        [...previous].filter((path) => !ancestors.includes(path)),
      );
      writeCollapsedFolders(next);
      return next;
    });
    const frame = window.requestAnimationFrame(() =>
      sidebarRef.current
        ?.querySelector(
          '.library-puml-row.is-selected, .library-text-row.is-selected',
        )
        ?.scrollIntoView({ block: 'nearest' }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [revealedPath]);

  const rootName =
    snapshot?.rootPath?.split(/[\\/]/).filter(Boolean).at(-1) ?? '未设置位置';

  const outlineItems = useMemo(() => {
    return parseMarkdownOutline(currentMarkdown || '');
  }, [currentMarkdown]);

  const filteredOutline = useMemo(() => {
    if (!outlineFilter.trim()) return outlineItems;
    const q = outlineFilter.toLowerCase();
    return outlineItems.filter((item) => item.text.toLowerCase().includes(q));
  }, [outlineItems, outlineFilter]);

  const sortedDocuments = useMemo(() => {
    const list = [...documents];
    if (sortMode === 'updated') {
      return list.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    if (sortMode === 'title') {
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    }
    if (sortMode === 'category') {
      return list.sort((a, b) =>
        (a.category || '').localeCompare(b.category || '', 'zh-CN'),
      );
    }
    return list;
  }, [documents, sortMode]);

  const visibleBooks = useMemo(() => {
    if (!showBooks) return [];
    const queryText = query.trim().toLocaleLowerCase();
    const categoryText = categoryFilter.trim();
    const list = (snapshot?.books ?? []).filter((book) => {
      const matchesCategory =
        !categoryText ||
        book.category === categoryText ||
        book.category.startsWith(`${categoryText}/`);
      const matchesQuery =
        !queryText ||
        book.title.toLocaleLowerCase().includes(queryText) ||
        book.relativePath.toLocaleLowerCase().includes(queryText);
      return matchesCategory && matchesQuery;
    });
    if (sortMode === 'updated')
      return list.sort((a, b) => b.updatedAt - a.updatedAt);
    if (sortMode === 'title')
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    return list.sort((a, b) => a.category.localeCompare(b.category, 'zh-CN'));
  }, [snapshot?.books, categoryFilter, query, sortMode, showBooks]);

  const visiblePlantUmlFiles = useMemo(() => {
    const queryText = query.trim().toLocaleLowerCase();
    const categoryText = categoryFilter.trim();
    const list = (snapshot?.plantumlFiles ?? []).filter((file) => {
      const matchesCategory =
        !categoryText ||
        file.category === categoryText ||
        file.category.startsWith(`${categoryText}/`);
      const matchesQuery =
        !queryText ||
        file.title.toLocaleLowerCase().includes(queryText) ||
        file.relativePath.toLocaleLowerCase().includes(queryText);
      return matchesCategory && matchesQuery;
    });
    if (sortMode === 'updated')
      return list.sort((a, b) => b.updatedAt - a.updatedAt);
    if (sortMode === 'title')
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    return list.sort((a, b) => a.category.localeCompare(b.category, 'zh-CN'));
  }, [snapshot?.plantumlFiles, categoryFilter, query, sortMode]);

  const visibleTextDocuments = useMemo(() => {
    const queryText = query.trim().toLocaleLowerCase();
    const categoryText = categoryFilter.trim();
    const list = (snapshot?.textDocuments ?? []).filter((file) => {
      const matchesCategory =
        !categoryText ||
        file.category === categoryText ||
        file.category.startsWith(`${categoryText}/`);
      const matchesQuery =
        !queryText ||
        file.title.toLocaleLowerCase().includes(queryText) ||
        file.relativePath.toLocaleLowerCase().includes(queryText);
      return matchesCategory && matchesQuery;
    });
    if (sortMode === 'updated')
      return list.sort((a, b) => b.updatedAt - a.updatedAt);
    if (sortMode === 'title')
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    return list.sort((a, b) => a.category.localeCompare(b.category, 'zh-CN'));
  }, [snapshot?.textDocuments, categoryFilter, query, sortMode]);

  const folderTree = useMemo(
    () =>
      buildLibraryFolderTree(
        snapshot?.mindmapCategories ?? [],
        sortedDocuments,
        visibleBooks,
        [],
        [],
      ),
    [snapshot?.mindmapCategories, sortedDocuments, visibleBooks],
  );

  const allFolderPaths = useMemo(() => {
    const paths: string[] = [];
    const walk = (nodes: readonly LibraryFolderNode[]) => {
      for (const node of nodes) {
        paths.push(node.path);
        walk(node.children);
      }
    };
    walk(folderTree);
    return paths;
  }, [folderTree]);

  const toggleAllFolders = useCallback(() => {
    if (activeTab !== 'files') {
      setActiveTab('files');
    }
    setCollapsedFolders((prev) => {
      const next = prev.size > 0 ? new Set<string>() : new Set(allFolderPaths);
      writeCollapsedFolders(next);
      return next;
    });
  }, [activeTab, allFolderPaths]);

  const expandFolderAncestors = useCallback((folderPath: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      const segments = folderPath.split('/').filter(Boolean);
      let prefix = '';
      let changed = false;
      for (const seg of segments) {
        prefix = prefix ? `${prefix}/${seg}` : seg;
        if (next.delete(prefix)) changed = true;
      }
      if (!changed) return prev;
      writeCollapsedFolders(next);
      return next;
    });
  }, []);

  const toggleFolder = useCallback((folderPath: string) => {
    setSelectedFolder(folderPath === UNFILED_FOLDER ? null : folderPath);
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      writeCollapsedFolders(next);
      return next;
    });
  }, []);

  const cycleSortMode = () => {
    setSortMode((prev) => {
      if (prev === 'updated') return 'title';
      if (prev === 'title') return 'category';
      return 'updated';
    });
  };

  const sortLabel =
    sortMode === 'updated' ? '最新' : sortMode === 'title' ? '名称' : '分类';

  const submitCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const targetCategory = resolveNewKnowledgeCategoryPath(
      categoryInput,
      effectiveSelectedFolder,
    );
    if (!targetCategory || categorySubmitting) return;
    setCategorySubmitting(true);
    try {
      const created = await onCreateCategory(targetCategory);
      if (created) {
        setSelectedFolder(targetCategory);
        expandFolderAncestors(targetCategory);
        setCategoryInput('');
        setCreatingCategory(false);
        setFabMenuOpen(false);
      }
    } finally {
      setCategorySubmitting(false);
    }
  };

  const handleCreateMapInFolder = useCallback(
    (folderPath?: string) => {
      const target = folderPath ?? effectiveFolder;
      if (target && target !== UNFILED_FOLDER) {
        setSelectedFolder(target);
        expandFolderAncestors(target);
      }
      setFabMenuOpen(false);
      setCreatingCategory(false);
      onCreateDocument(target);
    },
    [effectiveFolder, expandFolderAncestors, onCreateDocument],
  );

  const submitFolderRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!renameFolder || renamePending) return;
    const nextName = renameValue
      .trim()
      .replaceAll('\\', '/')
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean)
      .join('');
    if (!nextName) {
      setRenameError('文件夹名称不能为空');
      return;
    }
    if (nextName === renameFolder.name) {
      setRenameFolder(null);
      return;
    }
    setRenamePending(true);
    setRenameError('');
    try {
      const oldPath = renameFolder.path;
      const parent = oldPath.includes('/')
        ? oldPath.slice(0, oldPath.lastIndexOf('/'))
        : '';
      const nextPath = parent ? `${parent}/${nextName}` : nextName;
      const ok = await onRenameFolder(oldPath, nextName);
      if (!ok) {
        setRenameError('重命名失败，请检查名称是否冲突或包含非法字符');
        return;
      }
      setSelectedFolder((prev) => {
        if (!prev) return prev;
        if (prev === oldPath) return nextPath;
        if (prev.startsWith(`${oldPath}/`)) {
          return `${nextPath}${prev.slice(oldPath.length)}`;
        }
        return prev;
      });
      setCollapsedFolders((previous) => {
        const remapped = new Set<string>();
        for (const path of previous) {
          remapped.add(
            path === oldPath
              ? nextPath
              : path.startsWith(`${oldPath}/`)
                ? `${nextPath}${path.slice(oldPath.length)}`
                : path,
          );
        }
        writeCollapsedFolders(remapped);
        return remapped;
      });
      setRenameFolder(null);
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : String(error));
    } finally {
      setRenamePending(false);
    }
  };

  const renderFolder = (folder: LibraryFolderNode, depth = 0) => {
    const isFolderCollapsed = collapsedFolders.has(folder.path);
    const isSelected = selectedFolder === folder.path;
    const isRealFolder = folder.path !== UNFILED_FOLDER;
    const canRename =
      isRealFolder &&
      Boolean(
        snapshot?.categories.includes(folder.path) ||
        snapshot?.mindmapCategories?.includes(folder.path),
      );
    const isEmpty =
      folder.children.length === 0 &&
      folder.documents.length === 0 &&
      folder.books.length === 0 &&
      folder.plantumlFiles.length === 0 &&
      folder.textDocuments.length === 0;

    return (
      <section
        className={`knowledge-group${isFolderCollapsed ? ' is-collapsed' : ''}${depth > 0 ? ' is-subfolder' : ''}`}
        key={folder.path}
      >
        <div
          className={`knowledge-folder-row${isSelected ? ' is-selected' : ''}`}
          onContextMenu={(event) => {
            if (!isRealFolder) return;
            event.preventDefault();
            event.stopPropagation();
            setSelectedFolder(folder.path);
            setFolderContextMenu({
              path: folder.path,
              name: folder.name,
              canRename,
              x: Math.max(8, Math.min(event.clientX, window.innerWidth - 216)),
              y: Math.max(8, Math.min(event.clientY, window.innerHeight - 190)),
            });
          }}
        >
          <button
            type="button"
            className="knowledge-folder-toggle"
            aria-expanded={!isFolderCollapsed}
            title={
              isRealFolder
                ? `${folder.path}（点击选中目录 · 右键重命名或新建子目录）`
                : folder.path
            }
            onClick={() => toggleFolder(folder.path)}
          >
            <ChevronRightIcon expanded={!isFolderCollapsed} />
            <FolderIcon />
            <span className="knowledge-folder-name">{folder.name}</span>
            <span
              className="knowledge-folder-count"
              title="包含子文件夹中的文件"
            >
              {folder.documentCount}
            </span>
          </button>
          <button
            type="button"
            className="knowledge-folder-add"
            title={`在「${folder.path}」中新建导图`}
            aria-label={`在 ${folder.path} 中新建导图`}
            onClick={(event) => {
              event.stopPropagation();
              handleCreateMapInFolder(folder.path);
            }}
          >
            <PlusIcon />
          </button>
        </div>

        {!isFolderCollapsed && (
          <div
            className={
              depth > 0 ? 'knowledge-folder-children' : 'knowledge-folder-notes'
            }
          >
            {folder.children.map((child) => renderFolder(child, depth + 1))}
            {folder.documents.map((doc) =>
              renderDocumentRow(
                doc,
                selectedPath,
                false,
                onOpenDocument,
                (document) => setDeleteConfirmation({ kind: 'map', document }),
              ),
            )}
            {folder.books.map((book) => renderEpubRow(book, onOpenBook))}
            {folder.plantumlFiles.map((file) =>
              renderPlantUmlRow(
                file,
                selectedPlantUmlPath,
                false,
                onOpenPlantUmlFile,
                (document) =>
                  setDeleteConfirmation({ kind: 'plantuml', document }),
              ),
            )}
            {folder.textDocuments.map((file) =>
              renderTextDocumentRow(
                file,
                selectedTextPath,
                false,
                onOpenTextDocument,
                (document) => setDeleteConfirmation({ kind: 'text', document }),
              ),
            )}
            {isEmpty && (
              <div className="knowledge-folder-empty">
                <span>空分类</span>
                <button
                  type="button"
                  onClick={() => handleCreateMapInFolder(folder.path)}
                >
                  新建导图
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    );
  };

  if (collapsed) {
    return (
      <aside
        ref={sidebarRef}
        className="library-sidebar is-collapsed"
        aria-label="思维导图导航与目录"
      >
        <WorkspaceSidebarRail
          ariaLabel="已收起的思维导图导航"
          expandTitle="展开侧边栏 (快捷键 Ctrl+B)"
          expandAriaLabel="展开侧边栏"
          ariaControls="library-content-body"
          headerHeight={36}
          onExpand={onToggleCollapse}
          sections={[
            ...(onSwitchToDocuments
              ? [
                  {
                    key: 'surface-switch',
                    items: [
                      {
                        key: 'surface:doc',
                        label: `切换到文档 (${docCount})`,
                        active: false,
                        thumb: {
                          name: '文',
                          shape: 'square' as const,
                          tone: 'index' as const,
                        },
                        onClick: onSwitchToDocuments,
                      },
                      {
                        key: 'surface:mindmap',
                        label: `导图 (${documents.length})`,
                        active: true,
                        thumb: {
                          name: '导',
                          shape: 'square' as const,
                          tone: 'index' as const,
                        },
                        onClick: () => setActiveTab('files'),
                      },
                    ],
                  },
                ]
              : []),
            {
              key: 'tabs',
              items: [
                {
                  key: 'tab-files',
                  label: `导图文件 (${documents.length})`,
                  active: activeTab === 'files',
                  icon: <RailListIcon />,
                  onClick: () => setActiveTab('files'),
                },
                {
                  key: 'tab-outline',
                  label: `当前导图大纲 (${outlineItems.length})`,
                  active: activeTab === 'outline',
                  icon: <RailOutlineIcon />,
                  onClick: () => {
                    setActiveTab('outline');
                    onToggleCollapse();
                  },
                },
              ],
            },
            {
              key: 'folders',
              items: [
                ...(folderTree.length > 0
                  ? [
                      {
                        key: 'cat-all',
                        label: '全部分类',
                        active: categoryFilter === '' && !selectedFolder,
                        icon: <RailFolderIcon />,
                        onClick: () => {
                          setSelectedFolder(null);
                          if (categoryFilter) onSelectCategory('');
                        },
                      },
                    ]
                  : []),
                ...folderTree.map((folder) => ({
                  key: `folder:${folder.path}`,
                  label: `${folder.name} (${folder.documentCount})`,
                  active:
                    selectedFolder === folder.path ||
                    categoryFilter === folder.path,
                  thumb: {
                    name: folder.name,
                    shape: 'square' as const,
                    tone: 'index' as const,
                  },
                  onClick: () => {
                    setSelectedFolder((prev) =>
                      prev === folder.path ? null : folder.path,
                    );
                    onToggleCollapse();
                  },
                })),
              ],
            },
          ]}
          footerItems={[
            {
              key: 'new-doc',
              label: '新建空白思维导图',
              icon: <RailPlusIcon />,
              onClick: () => handleCreateMapInFolder(),
            },
            {
              key: 'ai-doc',
              label: 'AI 智能构图…',
              icon: <RailSparklesIcon />,
              onClick: onCreateWithAi,
            },
          ]}
        />
      </aside>
    );
  }

  const portalHost =
    typeof document !== 'undefined'
      ? (document.querySelector('.app-shell') ?? document.body)
      : null;

  return (
    <aside
      ref={sidebarRef}
      className="library-sidebar"
      aria-label="思维导图导航与目录"
    >
      {/* 顶栏：与文档库完全对齐的 36px 高度与极简工具按钮 */}
      <div className="library-header">
        <div
          className="library-tabs"
          role="tablist"
          aria-label="知识库模式切换"
        >
          {onSwitchToDocuments && (
            <button
              type="button"
              role="tab"
              aria-selected={false}
              className="library-tab"
              title="切换到知识库文档工作台"
              onClick={onSwitchToDocuments}
            >
              <span>文档</span>
              <span className="library-tab-badge">{docCount}</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="library-tab is-active"
            onClick={() => setActiveTab('files')}
          >
            <span>导图</span>
            <span className="library-tab-badge">{documents.length}</span>
          </button>
        </div>
        <div className="library-head-tools">
          <button
            type="button"
            className={`kb-icon-btn${activeTab === 'outline' ? ' is-active' : ''}`}
            title={
              activeTab === 'outline'
                ? '返回导图目录'
                : `查看当前导图结构大纲（${outlineItems.length} 个节点）`
            }
            aria-label="切换当前导图大纲"
            aria-pressed={activeTab === 'outline'}
            onClick={() =>
              setActiveTab((tab) => (tab === 'outline' ? 'files' : 'outline'))
            }
          >
            <RailOutlineIcon />
          </button>
          <button
            type="button"
            className="kb-icon-btn"
            disabled={busy}
            title="扫描文件库并重建索引"
            aria-label="刷新索引"
            onClick={onRefresh}
          >
            <svg
              className={`kb-svg-icon${busy ? ' is-spinning' : ''}`}
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 2.5m0 0v4m0-4h-4"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="kb-icon-btn"
            title={collapsedFolders.size > 0 ? '展开全部目录' : '折叠全部目录'}
            aria-label="展开或折叠全部目录"
            onClick={toggleAllFolders}
          >
            <svg
              className="kb-svg-icon"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              {collapsedFolders.size > 0 ? (
                <path
                  d="m5.2 6 2.8-2.6L10.8 6M5.2 10l2.8 2.6L10.8 10"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : (
                <path
                  d="m5.2 3.6 2.8 2.6 2.8-2.6M5.2 12.4 8 9.8l2.8 2.6"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>
          </button>
          <SidebarCollapseButton
            collapsed={false}
            onClick={onToggleCollapse}
            title="收起侧边栏 (快捷键 Ctrl+B)"
            ariaLabel="收起侧边栏"
            ariaControls="library-content-body"
            className="kb-icon-btn library-collapse-button"
          />
        </div>
      </div>

      <div className="library-content-body" id="library-content-body">
        {activeTab === 'files' ? (
          <>
            {/* 搜索栏：对齐文档库 knowledge-toolbar 样式 */}
            {snapshot?.rootPath && (
              <div className="library-search-toolbar">
                <div className="library-search-row">
                  <div className="knowledge-search-box library-search-box">
                    <SearchIcon />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => onSearch(e.target.value)}
                      placeholder="搜索标题、路径或 #标签…"
                      aria-label="搜索思维导图"
                    />
                    {query && (
                      <button
                        type="button"
                        className="knowledge-search-clear"
                        onClick={() => onSearch('')}
                        aria-label="清空搜索"
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="library-sort-trigger"
                    onClick={cycleSortMode}
                    title={`当前排序：${sortLabel}，点击切换（最新 / 名称 / 分类）`}
                    aria-label={`排序方式：${sortLabel}`}
                  >
                    <svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M4 6l2-2 2 2M6 4v8M12 10l-2 2-2-2M10 12V4"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>{sortLabel}</span>
                  </button>
                </div>
                {categoryFilter && (
                  <button
                    type="button"
                    className="knowledge-search-scope is-active"
                    onClick={() => onSelectCategory('')}
                    title="点击清除目录筛选，显示全部分类"
                  >
                    筛选目录：{categoryFilter} ×
                  </button>
                )}
              </div>
            )}

            {/* 文件树或搜索结果列表（与文档库共用目录树视觉规范） */}
            <div
              className="knowledge-groups library-tree"
              role="tree"
              aria-label="思维导图列表"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  setSelectedFolder(null);
                }
              }}
            >
              {!snapshot?.rootPath ? (
                <div className="knowledge-sidebar-empty">
                  <p>尚未绑定本地文件库目录。</p>
                  <button
                    type="button"
                    className="knowledge-secondary-btn"
                    disabled={busy}
                    onClick={onChooseRoot}
                  >
                    <FolderIcon />
                    <span>选择目录</span>
                  </button>
                </div>
              ) : query ? (
                <div className="library-search-results">
                  <div className="tree-section-title">
                    <span>
                      搜索匹配 (
                      {sortedDocuments.length +
                        visibleBooks.length +
                        visiblePlantUmlFiles.length +
                        visibleTextDocuments.length}
                      )
                    </span>
                  </div>
                  {visibleBooks.map((book) => renderEpubRow(book, onOpenBook))}
                  {sortedDocuments.length > 0 && (
                    <div className="tree-section-title">
                      导图 ({sortedDocuments.length})
                    </div>
                  )}
                  {sortedDocuments.map((doc) =>
                    renderDocumentRow(
                      doc,
                      selectedPath,
                      true,
                      onOpenDocument,
                      (document) =>
                        setDeleteConfirmation({ kind: 'map', document }),
                    ),
                  )}
                  {visiblePlantUmlFiles.length + visibleTextDocuments.length >
                    0 && (
                    <div className="tree-section-title">
                      图表 (
                      {visiblePlantUmlFiles.length +
                        visibleTextDocuments.length}
                      )
                    </div>
                  )}
                  {visiblePlantUmlFiles.map((file) =>
                    renderPlantUmlRow(
                      file,
                      selectedPlantUmlPath,
                      true,
                      onOpenPlantUmlFile,
                      (document) =>
                        setDeleteConfirmation({ kind: 'plantuml', document }),
                    ),
                  )}
                  {visibleTextDocuments.map((file) =>
                    renderTextDocumentRow(
                      file,
                      selectedTextPath,
                      true,
                      onOpenTextDocument,
                      (document) =>
                        setDeleteConfirmation({ kind: 'text', document }),
                    ),
                  )}
                  {sortedDocuments.length === 0 &&
                    visibleBooks.length === 0 &&
                    visiblePlantUmlFiles.length === 0 &&
                    visibleTextDocuments.length === 0 && (
                      <div className="knowledge-sidebar-empty">
                        <p>没有找到与 “{query}” 相关的导图</p>
                        <button
                          type="button"
                          className="kb-mini-btn"
                          onClick={() => onSearch('')}
                        >
                          清除筛选
                        </button>
                      </div>
                    )}
                </div>
              ) : (
                <>
                  {folderTree.map((folder) => renderFolder(folder, 0))}
                  {visiblePlantUmlFiles.length + visibleTextDocuments.length >
                    0 && (
                    <div
                      className="library-diagram-group"
                      role="group"
                      aria-label="图表"
                    >
                      <div className="tree-section-title">
                        图表 (
                        {visiblePlantUmlFiles.length +
                          visibleTextDocuments.length}
                        )
                      </div>
                      {visiblePlantUmlFiles.map((file) =>
                        renderPlantUmlRow(
                          file,
                          selectedPlantUmlPath,
                          false,
                          onOpenPlantUmlFile,
                          (document) =>
                            setDeleteConfirmation({
                              kind: 'plantuml',
                              document,
                            }),
                        ),
                      )}
                      {visibleTextDocuments.map((file) =>
                        renderTextDocumentRow(
                          file,
                          selectedTextPath,
                          false,
                          onOpenTextDocument,
                          (document) =>
                            setDeleteConfirmation({ kind: 'text', document }),
                        ),
                      )}
                    </div>
                  )}

                  {documents.length === 0 &&
                    visibleBooks.length === 0 &&
                    visiblePlantUmlFiles.length === 0 &&
                    visibleTextDocuments.length === 0 &&
                    folderTree.length === 0 &&
                    !busy && (
                      <div
                        className="knowledge-sidebar-empty"
                        onMouseDown={() => setSelectedFolder(null)}
                      >
                        <p>暂无思维导图，可点击右下角 + 新建导图或文件夹。</p>
                      </div>
                    )}
                </>
              )}
            </div>

            {/* 右下角悬浮 + 按钮、新建菜单与内联文件夹创建（与文档库 1:1 一致） */}
            {snapshot?.rootPath && (
              <div className="knowledge-fab-container" ref={fabContainerRef}>
                {(fabMenuOpen || creatingCategory) && (
                  <div
                    className="knowledge-fab-popover"
                    role="dialog"
                    aria-label="新建思维导图或文件夹"
                  >
                    <div className="knowledge-fab-context-bar">
                      <div className="knowledge-fab-context-main">
                        <span
                          className={`knowledge-fab-context-dot${effectiveSelectedFolder ? ' is-scoped' : ''}`}
                          aria-hidden="true"
                        />
                        <span className="knowledge-fab-context-label">
                          {effectiveSelectedFolder ? (
                            <>
                              目录 · <strong>{effectiveSelectedFolder}</strong>
                            </>
                          ) : (
                            <>
                              位置 · <strong>根目录</strong>
                            </>
                          )}
                        </span>
                      </div>
                      {effectiveSelectedFolder && (
                        <button
                          type="button"
                          className="knowledge-fab-clear-sel"
                          title="清除目录选中状态，切换为根目录新建"
                          onClick={() => setSelectedFolder(null)}
                        >
                          置空
                        </button>
                      )}
                    </div>

                    {creatingCategory ? (
                      <form
                        className="knowledge-fab-folder-form"
                        onSubmit={(event) => void submitCategory(event)}
                      >
                        <div className="knowledge-fab-folder-prefix">
                          <FolderPlusIcon />
                          <span>
                            {effectiveSelectedFolder
                              ? `${effectiveSelectedFolder} /`
                              : '根目录 /'}
                          </span>
                        </div>
                        <input
                          ref={categoryInputRef}
                          type="text"
                          className="knowledge-fab-folder-input"
                          value={categoryInput}
                          maxLength={80}
                          placeholder={
                            effectiveSelectedFolder
                              ? '输入子文件夹名称（支持 a/b）…'
                              : '输入全新根目录名称（支持 a/b）…'
                          }
                          aria-label="新文件夹名称"
                          disabled={categorySubmitting}
                          onChange={(event) =>
                            setCategoryInput(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                              event.stopPropagation();
                              setCreatingCategory(false);
                              setCategoryInput('');
                            }
                          }}
                        />
                        <div className="knowledge-category-form-actions">
                          <button
                            type="button"
                            className="kb-mini-btn"
                            onClick={() => {
                              setCreatingCategory(false);
                              setCategoryInput('');
                            }}
                          >
                            返回
                          </button>
                          <button
                            type="submit"
                            className="kb-mini-btn is-primary"
                            disabled={
                              !categoryInput.trim() || categorySubmitting
                            }
                          >
                            {effectiveSelectedFolder
                              ? '创建子目录'
                              : '创建根目录'}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="knowledge-fab-actions-list">
                          <button
                            type="button"
                            className="knowledge-fab-action-item"
                            onClick={() => handleCreateMapInFolder()}
                          >
                            <span className="knowledge-fab-action-icon">
                              <MindmapNoteIcon />
                            </span>
                            <span className="knowledge-fab-action-body">
                              <strong>新建思维导图</strong>
                              <span>保存至「{effectiveFolder}」</span>
                            </span>
                            <span
                              className="knowledge-fab-action-arrow"
                              aria-hidden="true"
                            >
                              →
                            </span>
                          </button>

                          <button
                            type="button"
                            className="knowledge-fab-action-item"
                            onClick={() => setCreatingCategory(true)}
                          >
                            <span className="knowledge-fab-action-icon is-folder">
                              <FolderPlusIcon />
                            </span>
                            <span className="knowledge-fab-action-body">
                              <strong>
                                {effectiveSelectedFolder
                                  ? '新建子文件夹'
                                  : '新建文件夹'}
                              </strong>
                              <span>
                                {effectiveSelectedFolder
                                  ? `创建于「${effectiveSelectedFolder}」`
                                  : '新建顶级分类目录'}
                              </span>
                            </span>
                            <span
                              className="knowledge-fab-action-arrow"
                              aria-hidden="true"
                            >
                              →
                            </span>
                          </button>
                        </div>

                        <div
                          className="knowledge-fab-template-drawer"
                          aria-label="更多新建与工具"
                        >
                          <div className="knowledge-fab-template-head">
                            <span>更多构图</span>
                            <small>{effectiveFolder}</small>
                          </div>
                          <div className="knowledge-fab-templates">
                            <button
                              type="button"
                              className="knowledge-fab-template-chip"
                              title="输入主题由 AI 生成结构化思维导图"
                              onClick={() => {
                                setFabMenuOpen(false);
                                onCreateWithAi();
                              }}
                            >
                              AI 智能构图
                            </button>
                            <button
                              type="button"
                              className="knowledge-fab-template-chip"
                              title={`在「${effectiveFolder}」新建 Pele 图表 (.mmd)`}
                              onClick={() => {
                                setFabMenuOpen(false);
                                onCreateOfKind('mermaid', effectiveFolder);
                              }}
                            >
                              Pele (.mmd)
                            </button>
                            <button
                              type="button"
                              className="knowledge-fab-template-chip"
                              title={`在「${effectiveFolder}」新建 PlantUML 图表 (.puml)`}
                              onClick={() => {
                                setFabMenuOpen(false);
                                onCreateOfKind('plantuml', effectiveFolder);
                              }}
                            >
                              PlantUML
                            </button>
                            <button
                              type="button"
                              className="knowledge-fab-template-chip"
                              title="解析 EPUB 书籍目录并生成导图"
                              onClick={() => {
                                setFabMenuOpen(false);
                                onImportEpub();
                              }}
                            >
                              EPUB 转导图
                            </button>
                            {onImportXmind && (
                              <button
                                type="button"
                                className="knowledge-fab-template-chip"
                                title={`支持单个或批量导入 .xmind 文件到「${effectiveFolder}」`}
                                onClick={() => {
                                  setFabMenuOpen(false);
                                  onImportXmind(
                                    effectiveSelectedFolder || undefined,
                                  );
                                }}
                              >
                                导入 XMind
                              </button>
                            )}
                            {showDocumentCreation && (
                              <button
                                type="button"
                                className="knowledge-fab-template-chip"
                                title={`在「${effectiveFolder}」新建 Markdown 文档`}
                                onClick={() => {
                                  setFabMenuOpen(false);
                                  onCreateOfKind('doc', effectiveFolder);
                                }}
                              >
                                新建文档
                              </button>
                            )}
                          </div>
                          <div className="library-fab-meta-row">
                            <label className="library-fab-checkbox">
                              <input
                                type="checkbox"
                                checked={summarizeEpubOnImport}
                                onChange={(e) =>
                                  onToggleEpubSummary(e.target.checked)
                                }
                              />
                              <span>EPUB 附 AI 摘要</span>
                            </label>
                            <button
                              type="button"
                              className="library-fab-root-btn"
                              title={`当前文件库：${snapshot.rootPath}（点击切换位置）`}
                              onClick={() => {
                                setFabMenuOpen(false);
                                onChooseRoot();
                              }}
                            >
                              {rootName} · 切换
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="knowledge-fab-trigger-row">
                  {effectiveSelectedFolder &&
                    !fabMenuOpen &&
                    !creatingCategory && (
                      <button
                        type="button"
                        className="knowledge-fab-scope-pill"
                        title={`当前已选中「${effectiveSelectedFolder}」，点击取消选中恢复根目录状态`}
                        onClick={() => setSelectedFolder(null)}
                      >
                        <FolderIcon />
                        <span>{effectiveSelectedFolder}</span>
                        <i aria-hidden="true">×</i>
                      </button>
                    )}

                  <button
                    type="button"
                    className={`knowledge-fab-btn${fabMenuOpen || creatingCategory ? ' is-open' : ''}${effectiveSelectedFolder ? ' is-scoped' : ''}`}
                    title={
                      effectiveSelectedFolder
                        ? `新建导图或在「${effectiveSelectedFolder}」下新建子目录`
                        : '新建思维导图或全新根目录文件夹'
                    }
                    aria-label="新建思维导图或文件夹"
                    aria-expanded={fabMenuOpen || creatingCategory}
                    onClick={() => {
                      if (creatingCategory) {
                        setCreatingCategory(false);
                        setFabMenuOpen(false);
                        setCategoryInput('');
                      } else {
                        setFabMenuOpen((open) => !open);
                      }
                    }}
                  >
                    <PlusIcon />
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          /* 大纲速览视图（可一键返回导图文件树） */
          <div className="library-outline-pane">
            <div className="library-outline-head">
              <button
                type="button"
                className="library-outline-back-btn"
                onClick={() => setActiveTab('files')}
              >
                <span>← 返回目录</span>
              </button>
              <span className="library-outline-head-title">
                导图大纲 ({outlineItems.length})
              </span>
            </div>
            <div className="library-search-toolbar">
              <div className="knowledge-search-box">
                <SearchIcon />
                <input
                  type="text"
                  value={outlineFilter}
                  onChange={(e) => setOutlineFilter(e.target.value)}
                  placeholder="筛选大纲节点…"
                  aria-label="筛选当前大纲"
                />
                {outlineFilter && (
                  <button
                    type="button"
                    className="knowledge-search-clear"
                    onClick={() => setOutlineFilter('')}
                    aria-label="清空大纲筛选"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            <div
              className="library-outline-list"
              role="tree"
              aria-label="当前导图大纲结构"
            >
              {filteredOutline.map((item, idx) => (
                <div
                  key={`${item.lineIndex}-${idx}`}
                  className={`outline-row outline-depth-${item.depth}`}
                  style={{
                    paddingLeft: `${Math.max(8, (item.depth - 1) * 14 + 10)}px`,
                  }}
                  onClick={() => onNavigateToLine?.(item.lineIndex)}
                  title={`第 ${item.lineIndex + 1} 行 · 点击跳转定位`}
                  role="treeitem"
                >
                  <span className={`outline-level-tag is-depth-${item.depth}`}>
                    {item.depth === 1
                      ? 'H1'
                      : item.depth === 2
                        ? 'H2'
                        : item.depth === 3
                          ? 'H3'
                          : '•'}
                  </span>
                  <span className="outline-text">{item.text}</span>
                  <span className="outline-line-hint">
                    L{item.lineIndex + 1}
                  </span>
                </div>
              ))}

              {filteredOutline.length === 0 && (
                <div className="knowledge-sidebar-empty">
                  <p>
                    {outlineFilter
                      ? '未匹配到大纲节点'
                      : '当前导图暂无大纲结构，输入 # 标题或列表项即可自动解析。'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {onSidebarWidthChange && (
        <div
          className="knowledge-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整导图侧边栏宽度"
          title="拖拽调节宽度，双击恢复默认宽度"
          onPointerDown={handleResizerPointerDown}
          onPointerMove={handleResizerPointerMove}
          onPointerUp={(event) => finishResize(event.pointerId)}
          onPointerCancel={(event) => finishResize(event.pointerId)}
          onLostPointerCapture={(event) => finishResize(event.pointerId)}
          onDoubleClick={resetSidebarWidth}
        />
      )}

      {/* 删除二次确认弹层（对齐知识库弹窗样式） */}
      {deleteConfirmation &&
        portalHost &&
        createPortal(
          <div
            className="knowledge-rename-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setDeleteConfirmation(null);
              }
            }}
          >
            <div
              className="knowledge-rename-modal-card"
              onClick={(e) => e.stopPropagation()}
            >
              <h3>
                {deleteConfirmation.kind === 'map'
                  ? deleteConfirmation.document.kind === 'doc'
                    ? '确认删除文档？'
                    : '确认删除导图？'
                  : deleteConfirmation.kind === 'text'
                    ? '确认删除图表文件？'
                    : '确认删除 PUML 文件？'}
              </h3>
              <p className="knowledge-rename-modal-path">
                确定要删除 <strong>{deleteConfirmation.document.title}</strong>{' '}
                吗？此操作将移出本地文件库，无法直接撤销。
              </p>
              <div className="knowledge-rename-modal-actions">
                <button
                  type="button"
                  className="kb-mini-btn"
                  onClick={() => setDeleteConfirmation(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="kb-mini-btn is-danger"
                  onClick={() => {
                    if (deleteConfirmation.kind === 'map') {
                      onDeleteDocument(deleteConfirmation.document);
                    } else if (deleteConfirmation.kind === 'text') {
                      onDeleteTextDocument(deleteConfirmation.document);
                    } else {
                      onDeletePlantUmlFile(deleteConfirmation.document);
                    }
                    setDeleteConfirmation(null);
                  }}
                >
                  确认删除
                </button>
              </div>
            </div>
          </div>,
          portalHost,
        )}

      {/* 文件夹重命名弹层（与文档库 1:1 一致） */}
      {renameFolder &&
        portalHost &&
        createPortal(
          <div
            className="knowledge-rename-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !renamePending) {
                setRenameFolder(null);
              }
            }}
          >
            <form
              className="knowledge-rename-modal-card"
              onSubmit={(event) => void submitFolderRename(event)}
            >
              <h3>重命名文件夹</h3>
              <p className="knowledge-rename-modal-path">
                当前路径：{renameFolder.path}
              </p>
              <input
                ref={renameInputRef}
                type="text"
                className="knowledge-rename-modal-input"
                value={renameValue}
                maxLength={80}
                disabled={renamePending}
                placeholder="输入新的文件夹名称"
                aria-label="新的文件夹名称"
                onChange={(event) => {
                  setRenameValue(event.target.value);
                  if (renameError) setRenameError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !renamePending) {
                    event.stopPropagation();
                    setRenameFolder(null);
                  }
                }}
              />
              {renameError && (
                <p className="knowledge-rename-modal-error" role="alert">
                  {renameError}
                </p>
              )}
              <div className="knowledge-rename-modal-actions">
                <button
                  type="button"
                  className="kb-mini-btn"
                  disabled={renamePending}
                  onClick={() => setRenameFolder(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="kb-mini-btn is-primary"
                  disabled={renamePending || !renameValue.trim()}
                >
                  {renamePending ? '重命名中…' : '确认重命名'}
                </button>
              </div>
            </form>
          </div>,
          portalHost,
        )}

      {/* 文件夹右键菜单（与文档库 1:1 一致） */}
      {folderContextMenu &&
        portalHost &&
        createPortal(
          <div
            ref={folderContextMenuRef}
            className="knowledge-folder-context-menu"
            role="menu"
            aria-label={`文件夹 ${folderContextMenu.path} 操作菜单`}
            style={{
              left: `${folderContextMenu.x}px`,
              top: `${folderContextMenu.y}px`,
            }}
          >
            <div className="knowledge-folder-context-head">
              <FolderIcon />
              <span>{folderContextMenu.path}</span>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetPath = folderContextMenu.path;
                setFolderContextMenu(null);
                handleCreateMapInFolder(targetPath);
              }}
            >
              <MindmapNoteIcon />
              <span>在此新建导图</span>
            </button>
            {onImportXmind && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetPath = folderContextMenu.path;
                  setFolderContextMenu(null);
                  setSelectedFolder(targetPath);
                  expandFolderAncestors(targetPath);
                  onImportXmind(targetPath);
                }}
              >
                <MindmapNoteIcon />
                <span>导入 XMind 到此文件夹…</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetPath = folderContextMenu.path;
                setFolderContextMenu(null);
                setSelectedFolder(targetPath);
                setFabMenuOpen(true);
                setCreatingCategory(true);
              }}
            >
              <FolderPlusIcon />
              <span>在此新建子文件夹…</span>
            </button>
            {folderContextMenu.canRename && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setRenameFolder({
                    path: folderContextMenu.path,
                    name: folderContextMenu.name,
                  });
                  setRenameValue(folderContextMenu.name);
                  setRenameError('');
                  setFolderContextMenu(null);
                }}
              >
                <FolderIcon />
                <span>重命名文件夹…</span>
              </button>
            )}
            <div className="knowledge-folder-context-sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setFolderContextMenu(null);
                setSelectedFolder(null);
              }}
            >
              <span>取消选中（恢复根目录态）</span>
            </button>
          </div>,
          portalHost,
        )}
    </aside>
  );
}

function renderTextDocumentRow(
  file: TextDocument,
  selectedTextPath: string | null,
  showFolderHint: boolean,
  onOpen: (file: TextDocument) => void,
  onDeleteRequest: (file: TextDocument) => void,
) {
  const isSelected = selectedTextPath === file.relativePath;
  const sizeLabel =
    file.fileSize >= 1024 * 1024
      ? `${(file.fileSize / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(file.fileSize / 1024))} KB`;

  return (
    <div
      className={`knowledge-note-row library-text-row${isSelected ? ' is-active is-selected' : ''}`}
      key={`text:${file.relativePath}`}
      role="treeitem"
      aria-selected={isSelected}
      title={`打开图表 ${file.relativePath}`}
    >
      <button
        type="button"
        className="knowledge-note-main"
        onClick={() => onOpen(file)}
      >
        <div className="knowledge-note-line">
          <DiagramNodeIcon />
          <span className="knowledge-note-title">{file.title}</span>
        </div>
        <div className="knowledge-note-sub">
          <span className="knowledge-note-date">
            {formatRelativeDate(file.updatedAt)}
          </span>
          <div className="knowledge-note-tags">
            <span className="knowledge-tag-chip">#MMD</span>
            <span className="knowledge-tag-chip">{sizeLabel}</span>
            {showFolderHint &&
              file.category &&
              file.category !== UNFILED_FOLDER && (
                <span className="knowledge-tag-chip">{file.category}</span>
              )}
          </div>
        </div>
      </button>
      <div className="knowledge-note-actions">
        <button
          type="button"
          className="knowledge-note-trash"
          title="删除此图表文件"
          aria-label={`删除 ${file.title}`}
          onClick={(event) => {
            event.stopPropagation();
            onDeleteRequest(file);
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}

function renderPlantUmlRow(
  file: PlantUmlDocument,
  selectedPlantUmlPath: string | null,
  showFolderHint: boolean,
  onOpen: (file: PlantUmlDocument) => void,
  onDeleteRequest: (file: PlantUmlDocument) => void,
) {
  const isSelected = selectedPlantUmlPath === file.relativePath;
  const sizeLabel =
    file.fileSize >= 1024 * 1024
      ? `${(file.fileSize / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(file.fileSize / 1024))} KB`;

  return (
    <div
      className={`knowledge-note-row library-puml-row${isSelected ? ' is-active is-selected' : ''}`}
      key={`puml:${file.relativePath}`}
      role="treeitem"
      aria-selected={isSelected}
      title={`打开 PUML 图表 ${file.relativePath}`}
    >
      <button
        type="button"
        className="knowledge-note-main"
        onClick={() => onOpen(file)}
      >
        <div className="knowledge-note-line">
          <PumlFileIcon />
          <span className="knowledge-note-title">{file.title}</span>
        </div>
        <div className="knowledge-note-sub">
          <span className="knowledge-note-date">
            {formatRelativeDate(file.updatedAt)}
          </span>
          <div className="knowledge-note-tags">
            <span className="knowledge-tag-chip">#PUML</span>
            <span className="knowledge-tag-chip">{sizeLabel}</span>
            {showFolderHint &&
              file.category &&
              file.category !== UNFILED_FOLDER && (
                <span className="knowledge-tag-chip">{file.category}</span>
              )}
          </div>
        </div>
      </button>
      <div className="knowledge-note-actions">
        <button
          type="button"
          className="knowledge-note-trash"
          title="删除此 PUML 文件"
          aria-label={`删除 ${file.title}`}
          onClick={(event) => {
            event.stopPropagation();
            onDeleteRequest(file);
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}

function renderDocumentRow(
  doc: MapDocument,
  selectedPath: string | null,
  showFolderHint: boolean,
  onOpen: (doc: MapDocument) => void,
  onDeleteRequest: (doc: MapDocument) => void,
) {
  const isSelected = selectedPath === doc.relativePath;
  const isEpub = doc.mapType === 'EPUB 目录';
  const isDocument = doc.kind === 'doc';
  const cleanTags = (doc.tags ?? []).filter(
    (tag) => tag && tag !== doc.category,
  );
  const visibleTags = cleanTags.slice(0, 2);
  const extraTagCount = cleanTags.length - visibleTags.length;

  return (
    <div
      className={`knowledge-note-row${isSelected ? ' is-active is-selected' : ''}`}
      key={doc.relativePath}
      role="treeitem"
      aria-selected={isSelected}
      title={doc.relativePath}
    >
      <button
        type="button"
        className="knowledge-note-main"
        onClick={() => onOpen(doc)}
      >
        <div className="knowledge-note-line">
          {isEpub ? <BookOutlineIcon /> : <MindmapNoteIcon />}
          <span className="knowledge-note-title">{doc.title}</span>
        </div>
        <div className="knowledge-note-sub">
          <span className="knowledge-note-date">
            {formatRelativeDate(doc.updatedAt)}
          </span>
          <div className="knowledge-note-tags">
            {isEpub && <span className="knowledge-tag-chip">#EPUB</span>}
            {isDocument && <span className="knowledge-tag-chip">#DOC</span>}
            {showFolderHint &&
              doc.category &&
              doc.category !== UNFILED_FOLDER && (
                <span className="knowledge-tag-chip">{doc.category}</span>
              )}
            {visibleTags.map((tag) => (
              <span className="knowledge-tag-chip" key={tag}>
                #{tag}
              </span>
            ))}
            {extraTagCount > 0 && (
              <span className="knowledge-tag-overflow">+{extraTagCount}</span>
            )}
          </div>
        </div>
      </button>
      <div className="knowledge-note-actions">
        <button
          type="button"
          className="knowledge-note-trash"
          title="删除此导图"
          aria-label={`删除 ${doc.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onDeleteRequest(doc);
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}

function renderEpubRow(
  book: EpubBookDocument,
  onOpen: (book: EpubBookDocument) => void,
) {
  const sizeLabel =
    book.fileSize >= 1024 * 1024
      ? `${(book.fileSize / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(book.fileSize / 1024))} KB`;

  return (
    <div
      className="knowledge-note-row library-epub-row"
      key={`epub:${book.relativePath}`}
      role="treeitem"
      title={`阅读 ${book.relativePath}`}
    >
      <button
        type="button"
        className="knowledge-note-main"
        onClick={() => onOpen(book)}
      >
        <div className="knowledge-note-line">
          <BookOutlineIcon />
          <span className="knowledge-note-title">{book.title}</span>
        </div>
        <div className="knowledge-note-sub">
          <span className="knowledge-note-date">
            {formatRelativeDate(book.updatedAt)}
          </span>
          <div className="knowledge-note-tags">
            <span className="knowledge-tag-chip">#EPUB</span>
            <span className="knowledge-tag-chip">{sizeLabel}</span>
          </div>
        </div>
      </button>
    </div>
  );
}
