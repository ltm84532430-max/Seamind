import {
  memo,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { sourceKindBadge } from './notebooklm-artifacts';
import type { NotebookNote, NotebookSource } from './types';

const sourceLabels: Record<string, string> = {
  YT: 'YouTube',
  WEB: '网页',
  GD: 'Google Drive',
  PDF: 'PDF',
  AUD: '音频',
  DOC: '文档',
  TXT: '文本',
  MD: '其他文档',
};

const icons: Record<string, ReactNode> = {
  YT: (
    <>
      <rect
        x="1"
        y="4"
        width="22"
        height="16"
        rx="4.5"
        stroke="none"
        fill="#ff0000"
      />
      <path d="M10 8.5v7l6-3.5z" stroke="none" fill="white" />
    </>
  ),
  WEB: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <ellipse cx="12" cy="12" rx="4.2" ry="9.5" />
      <path d="M3 9h18M3 15h18" />
    </>
  ),
  GD: <path d="M8 3h8l7 12-4 6H5l-4-6zM8 3l7 12h8M5 21l7-11M1 15h14" />,
  PDF: (
    <path d="M6 9V3h9l4 4v2m-5-6v5h5M6 20v1h13v-1M3 18v-6h2a1.5 1.5 0 0 1 0 3H3m7-3v6h1a3 3 0 0 0 0-6zm8 6v-6h3m-3 3h2" />
  ),
  AUD: <path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4" />,
  DOC: <path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h6" />,
  TXT: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M7.5 8h9m-9 4h9m-9 4h5" />
    </>
  ),
  group: <path d="m12 3 9 6-9 6-9-6zM3 14l9 6 9-6" />,
  filter: <path d="M3 6h18M3 12h12M3 18h6" />,
  research: (
    <>
      <path d="M11 4a7.5 7.5 0 1 0 7 8m-2 5 5 5" />
      <path
        fill="currentColor"
        stroke="none"
        d="M18 0q.5 5.5 6 6-5.5.5-6 6-.5-5.5-6-6 5.5-.5 6-6Z"
      />
    </>
  ),
  chevron: <path d="m5 9 7 7 7-7" />,
};

export function SourceGlyph({ kind }: { kind: string }) {
  return (
    <svg
      className="nlm-ws-source-glyph"
      data-kind={kind}
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[kind] ?? icons.DOC}
    </svg>
  );
}

function SelectionBox({
  title,
  checked,
  mixed = false,
  disabled,
  onToggle,
  children,
}: {
  title: string;
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <label className="nlm-ws-check-label" title={title}>
      {children}
      <input
        ref={(input) => {
          if (input) input.indeterminate = mixed;
        }}
        className="nlm-ws-source-check"
        type="checkbox"
        aria-label={title}
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
      />
    </label>
  );
}

function SourceGroup({
  title,
  controls,
  children,
}: {
  title: string;
  controls: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="nlm-ws-source-group">
      <div className="nlm-ws-source-row">
        <button
          type="button"
          className="nlm-ws-source-name"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <SourceGlyph kind="chevron" />
          <span>{title}</span>
        </button>
        {controls}
      </div>
      {open && <div className="nlm-ws-source-children">{children}</div>}
    </div>
  );
}

type NoteProps = {
  notes: NotebookNote[];
  previewNote: (note: NotebookNote) => void;
  saveToKnowledgeBase: (title: string, markdown: string) => Promise<void>;
};

// Notebook notes are not queryable source IDs. Keep their selection local to the import action.
const NotesGroup = memo(function NotesGroup({
  notes,
  previewNote,
  saveToKnowledgeBase,
}: NoteProps) {
  const [marked, setMarked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const ids = new Set(marked);
  const available = notes.filter((n) => n.content.trim());
  const selected = available.filter((n) => ids.has(n.id));
  const all = available.length > 0 && selected.length === available.length;

  async function save(items: NotebookNote[]) {
    if (saving || !items.length) return;
    setSaving(true);
    setError('');
    try {
      const title =
        items.length === 1
          ? items[0].title
          : items[0].title + ' 等 ' + items.length + ' 条笔记';
      await saveToKnowledgeBase(
        title,
        items
          .map((n) => '# ' + n.title + '\n\n' + n.content)
          .join('\n\n---\n\n'),
      );
      const saved = new Set(items.map((n) => n.id));
      setMarked((prev) => prev.filter((id) => !saved.has(id)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SourceGroup
      title="笔记"
      controls={
        <>
          {selected.length > 0 && (
            <button
              type="button"
              className="nlm-ws-ghost-btn"
              disabled={saving}
              onClick={() => void save(selected)}
            >
              {selected.length > 1 ? '合并入库' : '入库'} ({selected.length})
            </button>
          )}
          <SelectionBox
            title="全选笔记以存入知识库"
            checked={all}
            mixed={!all && selected.length > 0}
            disabled={saving || !available.length}
            onToggle={() => setMarked(all ? [] : available.map((n) => n.id))}
          />
        </>
      }
    >
      {error && (
        <div role="alert" className="nlm-ws-note-error">
          {error}
        </div>
      )}
      {notes.map((note) => (
        <div key={note.id} className="nlm-ws-source-row">
          <button
            type="button"
            className="nlm-ws-source-name"
            title={note.title}
            onClick={() => previewNote(note)}
          >
            <SourceGlyph kind="TXT" />
            <span>{note.title}</span>
          </button>
          <button
            type="button"
            className="nlm-ws-ghost-btn nlm-ws-note-save"
            title={'存入知识库 · ' + note.title}
            disabled={saving || !note.content.trim()}
            onClick={() => void save([note])}
          >
            入库
          </button>
          <SelectionBox
            title={'选择笔记入库 · ' + note.title}
            checked={ids.has(note.id)}
            disabled={saving || !note.content.trim()}
            onToggle={() => setMarked((prev) => toggleId(prev, note.id))}
          />
        </div>
      ))}
    </SourceGroup>
  );
});

function toggleId(prev: string[], id: string) {
  return prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
}

type PreviewSource = (id: string, title: string) => void;

const SourceRow = memo(function SourceRow({
  src,
  checked,
  toggleSourceId,
  previewSource,
}: {
  src: NotebookSource;
  checked: boolean;
  toggleSourceId: (id: string) => void;
  previewSource: PreviewSource;
}) {
  const kind = sourceKindBadge(src.kind, src.url);
  return (
    <div className="nlm-ws-source-row">
      <button
        type="button"
        className="nlm-ws-source-name"
        title={'查看来源正文 · ' + src.title}
        onClick={() => previewSource(src.id, src.title)}
      >
        <SourceGlyph kind={kind} />
        <span>{src.title}</span>
      </button>
      <SelectionBox
        title={'选择来源 · ' + src.title}
        checked={checked}
        onToggle={() => toggleSourceId(src.id)}
      />
    </div>
  );
});

export const SourcePicker = memo(function SourcePicker({
  sources,
  sourcesLoading,
  ready,
  selectedSourceIds,
  setSelectedSourceIds,
  previewSource,
  notes,
  previewNote,
  saveToKnowledgeBase,
}: NoteProps & {
  sources: NotebookSource[];
  sourcesLoading: boolean;
  ready: boolean;
  selectedSourceIds: string[];
  setSelectedSourceIds: Dispatch<SetStateAction<string[]>>;
  previewSource: PreviewSource;
}) {
  const [grouped, setGrouped] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sourceFilter, setSourceFilter] = useState('');
  const filterButton = useRef<HTMLButtonElement>(null);
  const selectedIds = useMemo(
    () => new Set(selectedSourceIds),
    [selectedSourceIds],
  );
  const needle = sourceFilter.trim().toLowerCase();
  const filteredSources = useMemo(
    () =>
      needle
        ? sources.filter((s) => s.title.toLowerCase().includes(needle))
        : sources,
    [sources, needle],
  );
  const groups = useMemo(() => {
    if (!grouped) return null;
    const byKind = new Map<string, NotebookSource[]>();
    for (const source of filteredSources) {
      const kind = sourceKindBadge(source.kind, source.url);
      const items = byKind.get(kind);
      if (items) items.push(source);
      else byKind.set(kind, [source]);
    }
    return Array.from(byKind);
  }, [grouped, filteredSources]);

  const allChecked = sources.length > 0 && selectedIds.size === sources.length;
  const toggleSourceId = useCallback(
    (id: string) => {
      setSelectedSourceIds((prev) => toggleId(prev, id));
    },
    [setSelectedSourceIds],
  );

  function toggleFilter() {
    if (filterOpen) {
      setSourceFilter('');
      filterButton.current?.focus();
    }
    setFilterOpen(!filterOpen);
  }

  const renderRow = (src: NotebookSource) => (
    <SourceRow
      key={src.id}
      src={src}
      checked={selectedIds.has(src.id)}
      toggleSourceId={toggleSourceId}
      previewSource={previewSource}
    />
  );

  return (
    <div className="nlm-ws-source-list">
      <div className="nlm-ws-select-all-row">
        <button
          type="button"
          className="nlm-ws-icon-btn"
          aria-label="按类型分组"
          aria-pressed={grouped}
          title={grouped ? '取消来源分组' : '按类型分组'}
          onClick={() => setGrouped(!grouped)}
        >
          <SourceGlyph kind="group" />
        </button>
        <button
          type="button"
          className="nlm-ws-icon-btn"
          ref={filterButton}
          title={filterOpen ? '关闭筛选' : '筛选来源'}
          aria-label="筛选来源"
          aria-expanded={filterOpen}
          onClick={toggleFilter}
        >
          <SourceGlyph kind="filter" />
        </button>
        <SelectionBox
          title={'全选来源 · 已选 ' + selectedIds.size + ' / ' + sources.length}
          checked={allChecked}
          mixed={selectedIds.size > 0 && !allChecked}
          disabled={!sources.length}
          onToggle={() =>
            setSelectedSourceIds(allChecked ? [] : sources.map((s) => s.id))
          }
        >
          <span>全选</span>
        </SelectionBox>
      </div>
      {filterOpen && (
        <div className="nlm-ws-source-filter">
          <input
            type="search"
            className="nlm-ws-input"
            autoFocus
            aria-label="筛选当前来源"
            placeholder="筛选当前来源"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                toggleFilter();
              }
            }}
          />
          {needle && filteredSources.length > 0 && (
            <button
              type="button"
              className="nlm-ws-ghost-btn"
              title="只勾选匹配当前筛选的来源"
              onClick={() =>
                setSelectedSourceIds(filteredSources.map((s) => s.id))
              }
            >
              仅选匹配项 ({filteredSources.length})
            </button>
          )}
        </div>
      )}
      {notes.length > 0 && (
        <div hidden={!!needle}>
          <NotesGroup
            notes={notes}
            previewNote={previewNote}
            saveToKnowledgeBase={saveToKnowledgeBase}
          />
        </div>
      )}
      {sources.length === 0 ? (
        <div className="nlm-ws-empty">
          {sourcesLoading
            ? '正在读取来源…'
            : ready
              ? '此笔记本暂无来源。点击上方「+ 添加来源」或在书架右键发送书籍。'
              : '登录 NotebookLM 后显示当前笔记本来源。'}
        </div>
      ) : !filteredSources.length ? (
        <div className="nlm-ws-empty">没有匹配的来源</div>
      ) : groups ? (
        groups.map(([kind, items]) => {
          const count = items.reduce(
            (sum, src) => sum + Number(selectedIds.has(src.id)),
            0,
          );
          const all = count === items.length;
          return (
            <SourceGroup
              key={kind}
              title={sourceLabels[kind]}
              controls={
                <SelectionBox
                  title={
                    '全选' +
                    sourceLabels[kind] +
                    '来源 · 已选 ' +
                    count +
                    ' / ' +
                    items.length
                  }
                  checked={all}
                  mixed={count > 0 && !all}
                  onToggle={() =>
                    setSelectedSourceIds((prev) => {
                      const next = new Set(prev);
                      for (const src of items) {
                        if (all) next.delete(src.id);
                        else next.add(src.id);
                      }
                      return Array.from(next);
                    })
                  }
                />
              }
            >
              {items.map(renderRow)}
            </SourceGroup>
          );
        })
      ) : (
        filteredSources.map(renderRow)
      )}
    </div>
  );
});
