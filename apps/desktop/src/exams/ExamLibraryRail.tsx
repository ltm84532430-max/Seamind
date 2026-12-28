import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
} from '../components/WorkspaceSidebarRail';
import {
  examLinks,
  registerExamBook,
  storeLinks,
  type ExamBook,
  type ExamGroup,
} from './exam-library';
import type { EpubExamSummary } from './epub-exams';

export function RailIcon({
  name,
  size = 14,
}: {
  name:
    'folder' | 'add' | 'right' | 'down' | 'file' | 'create' | 'book' | 'close';
  size?: number;
}) {
  const paths = {
    folder: 'M3 6V4h6l2 3h10v12H3V6M3 9h18',
    add: 'M12 4v16M4 12h16',
    right: 'm9 6 6 6-6 6',
    down: 'm6 9 6 6 6-6',
    file: 'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6',
    create: 'M13 5H4v15h15v-9M10 11l8-8 3 3-8 8-4 1z',
    book: 'M12 6v15M3 4q5-1 9 2 4-3 9-2v15q-5-1-9 2-4-3-9-2z',
    close: 'm6 6 12 12M18 6 6 18',
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

interface Props {
  active?: boolean;
  root: string;
  groups: ExamGroup[];
  books: ExamBook[];
  selected: string;
  opened: EpubExamSummary | null;
  onOpen: (exam: EpubExamSummary) => void;
  onBrowse: (key: string) => void;
  onRead: (book: ExamBook) => void;
  onImport: () => Promise<ExamBook | null>;
  onGenerate: (book: ExamBook, key: string) => void;
  reveal: { key: string } | null;
  navigate: (action: () => void) => void;
}
interface Layout {
  width: number;
  collapsed: boolean;
  expanded: string[];
}
const DEFAULT_RAIL_WIDTH = 204;
const LEGACY_DEFAULT_RAIL_WIDTH = 244;
const MIN_RAIL_WIDTH = 176;
const MAX_RAIL_WIDTH = 320;

function loadLayout(key: string): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(saved?.expanded) && Number.isFinite(saved.width)) {
      const normalizedWidth =
        saved.width === LEGACY_DEFAULT_RAIL_WIDTH
          ? DEFAULT_RAIL_WIDTH
          : Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, saved.width));
      return {
        ...saved,
        width: normalizedWidth,
      };
    }
  } catch {
    /* Use default layout. */
  }
  return { width: DEFAULT_RAIL_WIDTH, collapsed: false, expanded: [] };
}

export function ExamLibraryRail({
  active = true,
  root,
  groups,
  books,
  selected,
  opened,
  onOpen,
  onBrowse,
  onRead,
  onImport,
  onGenerate,
  reveal,
  navigate,
}: Props) {
  const layoutKey = 'seamind.exams.tree:' + root;
  const [layout, setLayout] = useState(() => loadLayout(layoutKey));
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState('');
  const [picker, setPicker] = useState<ExamGroup | null | undefined>(undefined);
  const [bookQuery, setBookQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const rail = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const showPicker = (target: ExamGroup | null) => {
    setBookQuery('');
    setError('');
    setPicker(target);
    setDrawer(false);
    dialog.current?.showModal();
  };
  const hidePicker = () => {
    dialog.current?.close();
    setPicker(undefined);
  };
  const expand = (key: string) =>
    setLayout((old) =>
      old.expanded.includes(key)
        ? old
        : { ...old, expanded: [...old.expanded, key] },
    );
  useEffect(() => {
    try {
      localStorage.setItem(layoutKey, JSON.stringify(layout));
    } catch {
      /* preferences are optional */
    }
  }, [layout, layoutKey]);
  useEffect(() => {
    if (!reveal) return;
    setQuery('');
    expand(reveal.key);
    setLayout((prev) => ({ ...prev, collapsed: false }));
    const id = requestAnimationFrame(() =>
      rail.current
        ?.querySelector('.exam-rail-book[aria-current="true"]')
        ?.scrollIntoView({ block: 'nearest' }),
    );
    return () => cancelAnimationFrame(id);
  }, [reveal]);
  useEffect(() => {
    if (opened) expand(opened.bookKey);
  }, [opened]);
  const choose = (book: ExamBook, generate = false) => {
    try {
      const existing = groups.find(
        (g) => g.book?.relativePath === book.relativePath,
      );
      if (picker && existing && existing.key !== picker.key)
        throw new Error('该书已关联另一组试卷，请选择其他来源。');
      const key = registerExamBook(root, book, picker?.key ?? existing?.key);
      expand(key);
      setLayout((old) => ({ ...old, collapsed: false }));
      setQuery('');
      hidePicker();
      if (generate) onGenerate(book, key);
      else onBrowse(key);
    } catch (e) {
      setError(String(e));
    }
  };
  const importLocal = async () => {
    setBusy(true);
    setError('');
    try {
      const book = await onImport();
      if (!book) return;
      if (picker && picker.kind !== book.kind)
        throw new Error('已加入电子书架，请选择原书相同格式重新关联。');
      choose(book);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const needle = query.trim().toLowerCase();
  const filter = bookQuery.trim().toLowerCase();
  const options = books.filter(
    (b) =>
      (!picker || picker.kind === b.kind) &&
      (b.title + ' ' + b.relativePath).toLowerCase().includes(filter),
  );
  const shown = groups.filter(
    (g) =>
      g.title.toLowerCase().includes(needle) ||
      g.exams.some((e) => e.sourceSectionLabel.toLowerCase().includes(needle)),
  );
  const act = (fn: () => void) =>
    navigate(() => {
      setDrawer(false);
      fn();
    });
  const resize = (width: number) =>
    setLayout((old) => ({
      ...old,
      width: Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, width)),
    }));
  useSidebarCollapseShortcut(
    () => {
      setDrawer(false);
      setLayout((old) => ({ ...old, collapsed: !old.collapsed }));
    },
    active,
    'exams',
  );
  return (
    <>
      <aside
        ref={rail}
        aria-label="试卷书库"
        className={
          'exam-rail' +
          (layout.collapsed ? ' collapsed' : '') +
          (drawer ? ' drawer' : '')
        }
        style={{ '--rail-size': layout.width + 'px' } as CSSProperties}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setDrawer(false);
        }}
      >
        <SidebarCollapseButton
          collapsed={true}
          className="exam-rail-launch"
          title="展开试卷书库 (Ctrl+B)"
          ariaLabel="展开试卷书库"
          onClick={() => {
            setLayout({ ...layout, collapsed: false });
            setDrawer(true);
          }}
        />
        {drawer && (
          <button
            className="exam-rail-shade"
            aria-label="关闭书库"
            onClick={() => setDrawer(false)}
          />
        )}
        <div className="exam-rail-panel">
          <header>
            <strong>试卷书库</strong>
            <button
              title="添加书籍"
              aria-label="添加书籍"
              onClick={() => act(() => showPicker(null))}
            >
              <RailIcon name="add" />
            </button>
            <SidebarCollapseButton
              collapsed={false}
              title="收起试卷书库 (Ctrl+B)"
              ariaLabel="收起试卷书库"
              onClick={() => {
                setDrawer(false);
                setLayout({ ...layout, collapsed: true });
              }}
            />
          </header>
          <input
            type="search"
            placeholder="搜索书籍或试卷…"
            aria-label="搜索书籍或试卷"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className="exam-rail-all"
            aria-pressed={!selected && !opened}
            onClick={() => act(() => onBrowse(''))}
          >
            <RailIcon name="book" />
            全部试卷
            <span>{groups.reduce((n, g) => n + g.exams.length, 0)}</span>
          </button>
          <div className="exam-rail-scroll">
            {shown.map((g) => {
              const expanded = !!needle || layout.expanded.includes(g.key);
              const book = g.book;
              const current = (opened?.bookKey || selected) === g.key;
              return (
                <section key={g.key}>
                  <div className="exam-rail-book" aria-current={current}>
                    <button
                      aria-expanded={expanded}
                      title={expanded ? '收起' : '展开'}
                      aria-label={(expanded ? '收起' : '展开') + g.title}
                      onClick={() => {
                        setQuery('');
                        if (expanded)
                          setLayout({
                            ...layout,
                            expanded: layout.expanded.filter(
                              (k) => k !== g.key,
                            ),
                          });
                        else expand(g.key);
                      }}
                    >
                      <RailIcon name={expanded ? 'down' : 'right'} />
                    </button>
                    <button
                      className="exam-rail-name"
                      title={
                        book
                          ? '阅读《' + g.title + '》 · ' + book.relativePath
                          : '原书缺失或已更换，点击重新关联'
                      }
                      onClick={() =>
                        act(() => (book ? onRead(book) : showPicker(g)))
                      }
                    >
                      <RailIcon name="folder" />
                      <span>{g.title}</span>
                    </button>
                    {book ? (
                      <button
                        className="exam-rail-create"
                        aria-label={'从' + g.title + '生成试卷'}
                        title="生成试卷"
                        onClick={() => act(() => onGenerate(book, g.key))}
                      >
                        <RailIcon name="create" />
                      </button>
                    ) : (
                      <button
                        className="exam-rail-missing"
                        title="重新关联原书"
                        onClick={() => act(() => showPicker(g))}
                      >
                        缺失
                      </button>
                    )}
                    <button
                      title="查看本书试卷"
                      aria-label={'查看' + g.title + '的全部试卷'}
                      onClick={() =>
                        act(() => {
                          expand(g.key);
                          onBrowse(g.key);
                        })
                      }
                    >
                      {g.exams.length}
                    </button>
                  </div>
                  {expanded && (
                    <div className="exam-rail-children">
                      {g.exams
                        .filter(
                          (e) =>
                            g.title.toLowerCase().includes(needle) ||
                            e.sourceSectionLabel.toLowerCase().includes(needle),
                        )
                        .map((exam) => (
                          <button
                            key={exam.id}
                            className="exam-rail-paper"
                            aria-current={opened?.id === exam.id}
                            title={
                              exam.sourceSectionLabel +
                              ' · ' +
                              new Date(exam.createdAt).toLocaleString()
                            }
                            onClick={() => act(() => onOpen(exam))}
                          >
                            <RailIcon name="file" />
                            <span>
                              {exam.sourceSectionLabel || '未命名试卷'}
                            </span>
                            <small>
                              {exam.status === 'submitted'
                                ? (exam.reviewCount ?? 0) > 0
                                  ? '需复习'
                                  : (exam.masteredCount ?? 0) >=
                                      exam.questionCount * 0.7
                                    ? '已掌握'
                                    : '已交'
                                : (exam.answeredCount ?? 0) +
                                  '/' +
                                  exam.questionCount}
                            </small>
                          </button>
                        ))}
                      {book && (
                        <button
                          className="exam-rail-generate"
                          onClick={() => act(() => onGenerate(book, g.key))}
                        >
                          <RailIcon name="add" />
                          生成试卷
                        </button>
                      )}
                      {!book && (
                        <button
                          className="exam-rail-generate"
                          onClick={() => act(() => showPicker(g))}
                        >
                          重新关联原书
                        </button>
                      )}
                      {!g.exams.length && (
                        <button
                          className="exam-rail-remove"
                          title="保留电子书架中的原书"
                          onClick={() => {
                            storeLinks(
                              root,
                              examLinks(root).filter((l) => l.key !== g.key),
                            );
                            if (current) onBrowse('');
                          }}
                        >
                          从试卷书库移除
                        </button>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
            {!shown.length && (
              <p>
                {needle
                  ? '未找到匹配内容'
                  : '添加书籍后，可在这里生成第一份试卷。'}
              </p>
            )}
          </div>
          <button
            className="exam-rail-add"
            onClick={() => act(() => showPicker(null))}
          >
            <RailIcon name="add" />
            添加书籍
          </button>
          <div
            className="exam-rail-resizer"
            role="separator"
            tabIndex={0}
            aria-label="调整书库宽度"
            aria-orientation="vertical"
            aria-valuenow={layout.width}
            aria-valuemin={MIN_RAIL_WIDTH}
            aria-valuemax={MAX_RAIL_WIDTH}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                resize(layout.width + (e.key === 'ArrowLeft' ? -10 : 10));
              }
            }}
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, width: layout.width };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (drag.current)
                resize(drag.current.width + e.clientX - drag.current.x);
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
          />
        </div>
      </aside>
      <dialog
        ref={dialog}
        className="exam-lib-dialog"
        aria-label={picker ? '重新关联原书' : '添加书籍'}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) hidePicker();
        }}
      >
        <header>
          <strong>{picker ? '重新关联原书' : '添加书籍'}</strong>
          <button disabled={busy} aria-label="关闭" onClick={hidePicker}>
            <RailIcon name="close" />
          </button>
        </header>
        <div className="exam-lib-dialog-body">
          {picker && (
            <small>
              为《{picker.title}
              》选择相同版本的书籍。试卷和作答记录会保留，不同版本的页码可能有变化。
            </small>
          )}
          <input
            type="search"
            placeholder="搜索电子书架…"
            aria-label="搜索电子书架"
            value={bookQuery}
            onChange={(e) => setBookQuery(e.target.value)}
          />
          <div className="exam-lib-options">
            {picker !== undefined &&
              options.map((book) => (
                <div key={book.relativePath}>
                  <span title={book.relativePath}>
                    {book.title}
                    <small>
                      {book.kind.toUpperCase()} · {book.relativePath}
                    </small>
                  </span>
                  <button disabled={busy} onClick={() => choose(book)}>
                    {picker ? '关联' : '添加'}
                  </button>
                  {!picker && (
                    <button disabled={busy} onClick={() => choose(book, true)}>
                      出题
                    </button>
                  )}
                </div>
              ))}
            {!options.length && <small>暂无匹配的书，可从本地导入。</small>}
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void importLocal()}
          >
            {busy ? '正在导入…' : '导入本地 PDF / EPUB'}
          </button>
        </footer>
      </dialog>
    </>
  );
}
