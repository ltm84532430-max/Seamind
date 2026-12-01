import { useEffect, useState } from 'react';
import { libraryApi, libraryStorageLabel } from './library-api';
import {
  NOTE_TEMPLATES,
  formatLibraryTime,
  mindmapMarkdown,
  type NoteKind,
  type NoteSummary,
  type NoteTemplate,
} from './library-model';

interface LibraryScreenProps {
  activeId: string | null;
  revision: number;
  onOpen(id: string): void;
  onCreated(id: string): void;
}

type KindFilter = 'all' | NoteKind;

export default function LibraryScreen({
  activeId,
  revision,
  onOpen,
  onCreated,
}: LibraryScreenProps) {
  const [documents, setDocuments] = useState<NoteSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [category, setCategory] = useState('');
  const [creating, setCreating] = useState<NoteKind | null>(null);
  const [templateId, setTemplateId] = useState(NOTE_TEMPLATES[0].id);
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void libraryApi
        .list(query)
        .then((list) => {
          setDocuments(list.documents);
          setCategories(list.categories);
          setError('');
        })
        .catch((cause: unknown) => {
          setError(cause instanceof Error ? cause.message : '读取文库失败');
        });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [query, revision]);

  const visible = documents.filter((document) => {
    if (kind !== 'all' && document.kind !== kind) return false;
    if (category && document.category !== category) return false;
    return true;
  });

  const startCreate = (next: NoteKind) => {
    setCreating(next);
    setTitle(next === 'mindmap' ? '未命名导图' : NOTE_TEMPLATES[0].title);
    setFolder('');
    setTemplateId(NOTE_TEMPLATES[0].id);
    setError('');
  };

  const create = async () => {
    const template: NoteTemplate =
      NOTE_TEMPLATES.find((item) => item.id === templateId) ??
      NOTE_TEMPLATES[0];
    const noteTitle =
      title.trim() || (creating === 'doc' ? template.title : '未命名导图');
    const markdown =
      creating === 'mindmap'
        ? mindmapMarkdown(noteTitle)
        : template.markdown.replace(/^# .+$/m, `# ${noteTitle}`);
    setBusy(true);
    try {
      const saved = await libraryApi.save({
        id: null,
        title: noteTitle,
        category: folder,
        kind: creating ?? 'mindmap',
        mapType: creating === 'doc' ? '文档' : '通用',
        tags: creating === 'doc' ? template.tags : ['导图'],
        markdown,
      });
      setCreating(null);
      onCreated(saved.id);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '新建失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="library-screen" aria-labelledby="library-title">
      <header className="library-heading">
        <div>
          <p className="kicker">知识库</p>
          <h1 id="library-title">文库</h1>
        </div>
        <p className="library-count">{visible.length} 篇</p>
      </header>
      <form
        className="library-search"
        role="search"
        onSubmit={(event) => event.preventDefault()}
      >
        <label className="sr-only" htmlFor="library-query">
          搜索文库
        </label>
        <input
          id="library-query"
          value={query}
          placeholder="搜索标题、分类或正文"
          enterKeyHint="search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </form>
      <div className="chip-row" role="toolbar" aria-label="筛选">
        {(
          [
            ['all', '全部'],
            ['mindmap', '导图'],
            ['doc', '笔记'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
          >
            {label}
          </button>
        ))}
        {categories.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={category === item}
            onClick={() =>
              setCategory((current) => (current === item ? '' : item))
            }
          >
            {item}
          </button>
        ))}
      </div>
      <div className="create-row">
        <button
          className="is-primary"
          type="button"
          onClick={() => startCreate('mindmap')}
        >
          新建导图
        </button>
        <button type="button" onClick={() => startCreate('doc')}>
          新建笔记
        </button>
      </div>
      {creating ? (
        <form
          className="create-sheet"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label>
            标题
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            分类
            <input
              value={folder}
              placeholder="例如 阅读/论文"
              onChange={(event) => setFolder(event.target.value)}
            />
          </label>
          {creating === 'doc' ? (
            <div className="chip-row" role="radiogroup" aria-label="笔记模板">
              {NOTE_TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  aria-checked={templateId === template.id}
                  role="radio"
                  onClick={() => {
                    setTemplateId(template.id);
                    setTitle(template.title);
                  }}
                >
                  {template.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="create-actions">
            <button className="is-primary" type="submit" disabled={busy}>
              创建
            </button>
            <button type="button" onClick={() => setCreating(null)}>
              取消
            </button>
          </div>
        </form>
      ) : null}
      {error ? <p className="library-error">{error}</p> : null}
      {visible.length === 0 ? (
        <p className="library-empty">没有符合条件的文库文件。</p>
      ) : (
        <ul className="note-list">
          {visible.map((document) => (
            <li key={document.id}>
              <button
                type="button"
                className={document.id === activeId ? 'is-active' : undefined}
                onClick={() => onOpen(document.id)}
              >
                <span className="note-kind">
                  {document.kind === 'doc' ? '笔记' : '导图'}
                </span>
                <strong>{document.title}</strong>
                <span className="note-meta">
                  {[
                    document.category || '未分类',
                    formatLibraryTime(document.updatedAt),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="library-footnote">{libraryStorageLabel()}</p>
    </section>
  );
}
