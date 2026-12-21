import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  CodeLanguageIcon,
  DevelopmentFileIcon,
} from '../development/DevelopmentFileIcon';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import {
  LabChevronDownIcon,
  LabChevronRightIcon,
  LabCloseIcon,
  LabStarIcon,
} from '../terminal/CodeLabIcons';
import { openCodeLabSourceNotebook } from '../terminal/codelab-live-bridge';
import {
  CODELAB_COLLECTION_EVENT,
  CODELAB_COLLECTION_STORAGE_KEY,
  CODELAB_FOLDERS_STORAGE_KEY,
  UNCATEGORIZED_CODELAB_FOLDER,
  codeLabFolderName,
  codeLabFolderParent,
  groupCodeLabFilesByFolder,
  loadCodeLabCollection,
  type CodeLabSavedFile,
} from '../terminal/terminal-codelab-model';
import { editorLinkPrefix } from './editor-file-link';
import { parseGraphDocument } from './graph-link-parser';
import './editor-file-links.css';

type FileInfo = Pick<
  CodeLabSavedFile,
  'id' | 'title' | 'folder' | 'language' | 'starred' | 'updatedAt'
>;

function fileInfo({
  id,
  title,
  folder,
  language,
  starred,
  updatedAt,
}: CodeLabSavedFile): FileInfo {
  return {
    id,
    title,
    folder: folder.trim() || UNCATEGORIZED_CODELAB_FOLDER,
    language,
    starred,
    updatedAt,
  };
}

export interface LinkedEditorFile {
  fileId: string;
  label: string;
  file?: FileInfo;
}

function useEditorCollectionRevision(enabled: boolean) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setRevision((i) => i + 1);
    const external = (event: StorageEvent) => {
      if (
        event.key === CODELAB_COLLECTION_STORAGE_KEY ||
        event.key === CODELAB_FOLDERS_STORAGE_KEY
      )
        refresh();
    };
    window.addEventListener(CODELAB_COLLECTION_EVENT, refresh);
    window.addEventListener('storage', external);
    return () => {
      window.removeEventListener(CODELAB_COLLECTION_EVENT, refresh);
      window.removeEventListener('storage', external);
    };
  }, [enabled]);
  return revision;
}

export function useLinkedEditorFiles(markdown: string): LinkedEditorFile[] {
  const refs = useMemo(
    () =>
      markdown.includes(editorLinkPrefix)
        ? (parseGraphDocument(markdown).editorFiles ?? [])
        : [],
    [markdown],
  );
  const enabled = refs.length > 0;
  const revision = useEditorCollectionRevision(enabled);
  const files = useMemo(() => {
    const byId = new Map<string, FileInfo>();
    if (enabled) {
      for (const file of loadCodeLabCollection())
        byId.set(file.id, fileInfo(file));
    }
    return byId;
  }, [enabled, revision]);
  return useMemo(
    () => refs.map((ref) => ({ ...ref, file: files.get(ref.fileId) })),
    [refs, files],
  );
}

export function openEditorFile(fileId: string) {
  if (!loadCodeLabCollection().some((file) => file.id === fileId)) return false;
  if (!openCodeLabSourceNotebook({ fileId })) return false;
  useWorkspaceStore.getState().setActiveWorkspace('lab');
  return true;
}

function languageLabel(language: FileInfo['language']) {
  return language === 'cpp' ? 'C++' : language.toUpperCase();
}

function FileRow({
  file,
  fallback,
  compact,
}: {
  file?: FileInfo;
  fallback?: string;
  compact?: boolean;
}) {
  return (
    <>
      {file && (
        <CodeLanguageIcon language={file.language} size={compact ? 15 : 17} />
      )}
      <span className="kb-editor-file-name">
        <strong>{file?.title || fallback || '未命名文件'}</strong>
        {!compact && (
          <small>{file ? file.folder : '文件已移除，请重新插入链接'}</small>
        )}
      </span>
      {compact && file?.starred && <LabStarIcon size={11} filled />}
      {file && (
        <span className="kb-editor-file-lang">
          {languageLabel(file.language)}
        </span>
      )}
    </>
  );
}

interface PickerFolder {
  folder: string;
  items: FileInfo[];
  children: PickerFolder[];
  count: number;
}

function pickerTree(
  groups: Pick<PickerFolder, 'folder' | 'items'>[],
  query: string,
) {
  const terms = query.toLowerCase().split(/\s+/);
  const byParent = new Map<string, PickerFolder[]>();
  const folders = new Set<string>();
  let count = 0;
  let first: FileInfo | undefined;
  for (const group of groups) {
    const { folder } = group;
    const items = query
      ? group.items.filter((file) => {
          const text = [
            folder + '/' + file.title,
            file.language,
            languageLabel(file.language),
          ]
            .join(' ')
            .toLowerCase();
          return terms.every((term) => text.includes(term));
        })
      : group.items;
    first ??= items[0];
    count += items.length;
    const parent = codeLabFolderParent(folder);
    const siblings = byParent.get(parent) ?? [];
    siblings.push({ folder, items, children: [], count: items.length });
    byParent.set(parent, siblings);
  }
  // Keep ancestors of hits even when all their files are in subfolders.
  function collect(parent: string): PickerFolder[] {
    return (byParent.get(parent) ?? []).filter((node) => {
      node.children = collect(node.folder);
      for (const child of node.children) node.count += child.count;
      if (node.count) folders.add(node.folder);
      return node.count > 0;
    });
  }
  const roots = collect('');
  return { roots, folders, count, first };
}

export function EditorFilePicker({
  onInsert,
  onClose,
  atCursor,
}: {
  onInsert: (file: FileInfo) => void;
  onClose: () => void;
  atCursor: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const browseTop = useRef(0);
  const revision = useEditorCollectionRevision(true);
  const groups = useMemo(
    () =>
      groupCodeLabFilesByFolder(loadCodeLabCollection(), '').map(
        ({ folder, items }) => ({ folder, items: items.map(fileInfo) }),
      ),
    [revision],
  );
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [searchExpanded, setSearchExpanded] = useState<Set<string> | null>(
    null,
  );
  const search = query.trim();
  const { roots, folders, count, first } = useMemo(
    () => pickerTree(groups, search),
    [groups, search],
  );
  const openFolders = search ? (searchExpanded ?? folders) : expanded;
  const setOpenFolders = search ? setSearchExpanded : setExpanded;
  const allOpen = [...folders].every((folder) => openFolders.has(folder));
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = search ? 0 : browseTop.current;
  }, [search]);
  function renderFolder(
    { folder, items, children, count }: PickerFolder,
    depth: number,
  ): ReactElement {
    const open = openFolders.has(folder);
    const Chevron = open ? LabChevronDownIcon : LabChevronRightIcon;
    return (
      <div
        key={folder}
        className="kb-editor-folder"
        style={{ marginInlineStart: depth > 0 && depth <= 8 ? 13 : 0 }}
      >
        <button
          type="button"
          className="kb-editor-folder-row"
          aria-expanded={open}
          title={folder}
          onClick={() => {
            const next = new Set(openFolders);
            if (open) next.delete(folder);
            else next.add(folder);
            setOpenFolders(next);
          }}
        >
          <Chevron size={11} />
          <DevelopmentFileIcon name={folder} kind="folder" size={15} />
          <span className="kb-editor-folder-name">
            {codeLabFolderName(folder)}
          </span>
          <span className="kb-editor-folder-count">{count}</span>
        </button>
        {open &&
          items.map((file) => (
            <button
              key={file.id}
              type="button"
              className="kb-editor-file-row"
              title={folder + '/' + file.title}
              onClick={() => onInsert(file)}
            >
              <FileRow file={file} compact />
            </button>
          ))}
        {open && children.map((child) => renderFolder(child, depth + 1))}
      </div>
    );
  }
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, []);
  return (
    <dialog
      className="kb-editor-picker"
      aria-label="插入代码文件链接"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <strong>插入代码文件链接</strong>
        <span className="kb-editor-picker-count" aria-live="polite">
          {count} 个文件
        </span>
        <button
          className="kb-editor-fold-all"
          type="button"
          disabled={!count}
          onClick={() => setOpenFolders(allOpen ? new Set<string>() : folders)}
        >
          {count > 0 && allOpen ? '全部收起' : '全部展开'}
        </button>
        <button type="button" onClick={onClose} aria-label="关闭">
          <LabCloseIcon size={16} />
        </button>
      </header>
      <input
        type="search"
        value={query}
        aria-label="搜索编辑器文件"
        placeholder="搜索文件名、目录或语言"
        onChange={(event) => {
          if (!search) browseTop.current = list.current?.scrollTop ?? 0;
          setQuery(event.target.value);
          setSearchExpanded(null);
        }}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            !event.nativeEvent.isComposing &&
            count === 1 &&
            first
          ) {
            event.preventDefault();
            onInsert(first);
          }
        }}
      />
      <div className="kb-editor-picker-list" ref={list}>
        {roots.map((node) => renderFolder(node, 0))}
        {!count && (
          <p>
            {search ? '没有匹配的代码文件' : '请先在编辑器中保存代码文件。'}
          </p>
        )}
      </div>
      <footer>
        选择后{atCursor ? '插入光标处' : '追加到文末'}
        ，只链接原文件，不复制代码。
      </footer>
    </dialog>
  );
}

export function EditorFileReferences({
  links,
  query,
  onOpen,
}: {
  links: readonly LinkedEditorFile[];
  query: string;
  onOpen: (fileId: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const visible = links.filter(({ file, label }) =>
    [label, file?.title, file?.folder, file?.language]
      .join(' ')
      .toLowerCase()
      .includes(query),
  );
  if (!visible.length) return null;
  return (
    <section className="kb-bl-section">
      <button
        type="button"
        className="kb-bl-section-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="kb-bl-chevron">{expanded ? '▾' : '▸'}</span>
        <span className="kb-bl-section-title">编辑器文件</span>
        <span className="kb-bl-badge">{visible.length}</span>
      </button>
      {expanded && (
        <div className="kb-bl-section-list">
          {visible.map(({ fileId, label, file }) => (
            <button
              type="button"
              key={fileId}
              className="kb-editor-file-row"
              title={
                file
                  ? '在编辑器打开 · ' +
                    [file.folder, file.title].filter(Boolean).join('/')
                  : label
              }
              onClick={() => onOpen(fileId)}
              disabled={!file}
            >
              <FileRow file={file} fallback={label} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
