import { useEffect, useRef, useState } from 'react';
import type { INode } from 'markmap-common';
import { Transformer } from 'markmap-lib';
import { Markmap } from 'markmap-view';
import { libraryApi } from '../library/library-api';
import type { NoteSummary } from '../library/library-model';

const WARM = ['#c25e38', '#b57c26', '#5d7d4c', '#4a6f94', '#845893', '#b34d5c'];

function nodeColor(node: INode): string {
  const depth = node.state.depth;
  if (depth === 0) return '#0f172a';
  const branch = Number(node.state.path.split('.')[1] || 1);
  return WARM[(branch - 1) % WARM.length];
}

interface MindmapScreenProps {
  noteId: string | null;
  onBack(): void;
  onSaved(): void;
}

export default function MindmapScreen({
  noteId,
  onBack,
  onSaved,
}: MindmapScreenProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const mapRef = useRef<Markmap | null>(null);
  const transformerRef = useRef<Transformer | null>(null);
  const [note, setNote] = useState<NoteSummary | null>(null);
  const [markdown, setMarkdown] = useState('');
  const [savedMarkdown, setSavedMarkdown] = useState('');
  const [mode, setMode] = useState<'map' | 'source'>('map');
  const [status, setStatus] = useState('点圆点折叠，双指缩放');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!noteId) {
      setNote(null);
      setMarkdown('');
      setSavedMarkdown('');
      return;
    }
    let cancelled = false;
    void libraryApi
      .open(noteId)
      .then((opened) => {
        if (cancelled) return;
        setNote(opened.document);
        setMarkdown(opened.markdown);
        setSavedMarkdown(opened.markdown);
        setMode(opened.document.kind === 'doc' ? 'source' : 'map');
        setError('');
        setStatus(
          opened.document.kind === 'doc'
            ? '笔记可以切到导图看大纲'
            : '点圆点折叠，双指缩放',
        );
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(cause instanceof Error ? cause.message : '打开失败');
      });
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  useEffect(() => {
    if (mode !== 'map' || !svgRef.current || !note) return;
    const svg = svgRef.current;
    const transformer = (transformerRef.current ??= new Transformer());
    const map = Markmap.create(svg, {
      autoFit: true,
      duration: 180,
      direction: 'right',
      linkShape: 'orthogonal',
      linkRadius: 0,
      maxWidth: 240,
      spacingHorizontal: 72,
      spacingVertical: 8,
      fitRatio: 0.92,
      pan: true,
      zoom: true,
      color: nodeColor,
      lineWidth: (node: INode) => {
        const depth = node.state.depth;
        if (depth === 0) return 2.4;
        if (depth === 1) return 1.9;
        return 1.5;
      },
    });
    mapRef.current = map;
    const { root } = transformer.transform(markdown);
    void map.setData(root).then(() => map.fit());
    return () => {
      map.destroy();
      mapRef.current = null;
    };
  }, [mode, markdown, note]);

  const save = async () => {
    if (!note) return;
    setBusy(true);
    try {
      const saved = await libraryApi.save({
        id: note.id,
        title: note.title,
        category: note.category,
        kind: note.kind,
        mapType: note.mapType,
        tags: note.tags,
        markdown,
      });
      setNote(saved);
      setSavedMarkdown(markdown);
      setStatus('已保存');
      setError('');
      onSaved();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!note) return;
    if (!window.confirm(`删除「${note.title}」？文件会从手机文库移除。`))
      return;
    setBusy(true);
    try {
      await libraryApi.remove(note.id);
      onSaved();
      onBack();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : '删除失败');
    } finally {
      setBusy(false);
    }
  };

  if (!noteId || !note) {
    return (
      <section
        className="map-screen map-empty"
        aria-labelledby="map-empty-title"
      >
        <p className="kicker">导图</p>
        <h1 id="map-empty-title">从文库打开</h1>
        <p>
          导图和笔记都由 Markdown 展开。先在文库里打开一篇，或新建一张导图。
        </p>
        <button className="is-primary" type="button" onClick={onBack}>
          去文库
        </button>
        {error ? <p className="library-error">{error}</p> : null}
      </section>
    );
  }

  const dirty = markdown !== savedMarkdown;

  return (
    <section className="map-screen" aria-labelledby="map-title">
      <header className="map-heading">
        <button type="button" onClick={onBack}>
          文库
        </button>
        <div>
          <p className="kicker">{note.kind === 'doc' ? '笔记' : '导图'}</p>
          <h1 id="map-title">{note.title}</h1>
        </div>
        <button
          className="is-primary"
          type="button"
          disabled={!dirty || busy}
          onClick={() => void save()}
        >
          保存
        </button>
      </header>
      <div className="map-toolbar" role="toolbar" aria-label="导图操作">
        <button type="button" onClick={() => void mapRef.current?.fit()}>
          适应
        </button>
        <button
          type="button"
          onClick={() => void mapRef.current?.rescale(1.25)}
        >
          放大
        </button>
        <button type="button" onClick={() => void mapRef.current?.rescale(0.8)}>
          缩小
        </button>
        <div className="segmented" role="tablist" aria-label="查看方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'map'}
            onClick={() => setMode('map')}
          >
            导图
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'source'}
            onClick={() => setMode('source')}
          >
            原文
          </button>
        </div>
      </div>
      <div className={mode === 'map' ? 'map-canvas' : 'map-canvas is-hidden'}>
        <svg
          ref={svgRef}
          className="markmap"
          role="img"
          aria-label={`${note.title}导图`}
        />
      </div>
      {mode === 'source' ? (
        <textarea
          className="map-source"
          aria-label="Markdown 原文"
          value={markdown}
          spellCheck={false}
          onChange={(event) => {
            setMarkdown(event.target.value);
            setStatus('未保存');
          }}
        />
      ) : null}
      <footer className="map-status">
        <span>{error || status}</span>
        <button type="button" disabled={busy} onClick={() => void remove()}>
          删除
        </button>
      </footer>
    </section>
  );
}
