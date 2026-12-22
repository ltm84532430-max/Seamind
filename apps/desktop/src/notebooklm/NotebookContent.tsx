import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Transformer } from 'markmap-lib';
import markdownItKatex from '@vscode/markdown-it-katex';
import katex from 'katex';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { DownloadedArtifact } from './types';
import {
  convertMindMapArtifactToMarkdown,
  convertQuizOrFlashcardsToMarkdown,
} from './notebooklm-artifacts';

// Answers are external content. Render formatting without live HTML, embeds or navigation.
const md = new Transformer([]).md as Transformer['md'] & {
  disable(rules: string[]): void;
  render(text: string): string;
};
md.set({ html: false });
md.disable(['image', 'autolink', 'link']);
// The CommonJS build may expose the plugin under a second default export.
const mathPlugin: unknown = markdownItKatex;
md.use(
  typeof mathPlugin === 'function'
    ? mathPlugin
    : (mathPlugin as { default: unknown }).default,
  { katex, trust: false, throwOnError: false },
);

export const NotebookMarkdown = memo(function NotebookMarkdown({
  text,
}: {
  text: string;
}) {
  try {
    const html = md.render(text);
    return (
      <div
        className="nlm-ws-markdown"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch {
    return <div className="nlm-ws-plain">{text}</div>;
  }
});

// Keep frequent stream updates local, including when hundreds of sources are checked.
export const PendingNotebookAnswer = forwardRef<
  (snapshot: string) => void,
  { prompt: string; count: number; active: boolean }
>(function PendingNotebookAnswer({ prompt, count, active }, ref) {
  const latest = useRef('');
  const [start] = useState(Date.now);
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState(0);
  useImperativeHandle(
    ref,
    () => (snapshot) => {
      latest.current = snapshot;
      if (active) setText(snapshot);
    },
    [active],
  );
  useEffect(() => {
    if (!active) return;
    setText(latest.current);
    const tick = () => setSeconds(Math.floor((Date.now() - start) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active, start]);
  return (
    <article className="nlm-ws-turn">
      <div className="nlm-ws-turn-q">{prompt}</div>
      <div className="nlm-ws-turn-a" aria-busy="true">
        {text && <div className="nlm-ws-plain">{text}</div>}
        <div className="nlm-ws-progress" role="status">
          {text ? '正在接收回答' : '正在检索 ' + count + ' 个来源'} · {seconds}{' '}
          秒
        </div>
      </div>
    </article>
  );
});

export interface NotebookPreview {
  title: string;
  text?: string;
  file?: DownloadedArtifact;
  loadSource?: () => Promise<string>;
}

function SourceBody({ load }: { load: () => Promise<string> }) {
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setContent('');
    void load().then(
      (value) => {
        if (active) setContent(value);
      },
      (err) => {
        if (active) setError(String(err));
      },
    );
    return () => {
      active = false;
    };
  }, [load, attempt]);
  if (error)
    return (
      <div className="nlm-ws-retry" role="alert">
        {error}
        <button
          type="button"
          className="nlm-ws-ghost-btn"
          onClick={() => setAttempt((n) => n + 1)}
        >
          重试
        </button>
      </div>
    );
  if (!content) return <div role="status">正在读取来源正文…</div>;
  return <div className="nlm-ws-plain">{content}</div>;
}

function PreviewBody({ text, file, loadSource }: NotebookPreview) {
  const [mediaError, setMediaError] = useState(false);
  if (loadSource) return <SourceBody load={loadSource} />;
  if (!file) return <NotebookMarkdown text={text || '暂无笔记内容'} />;
  const { kind, textContent, title } = file;
  const url = textContent == null ? convertFileSrc(file.localPath) : '';
  if (mediaError) return <p>无法在此预览该格式，文件已保存至下方路径。</p>;
  if (kind === 'infographic')
    return <img src={url} alt={title} onError={() => setMediaError(true)} />;
  if (kind === 'video')
    return <video controls src={url} onError={() => setMediaError(true)} />;
  if (kind === 'audio')
    return <audio controls src={url} onError={() => setMediaError(true)} />;
  if (kind === 'slides' || kind === 'comic')
    return <iframe title={title} src={url} />;
  if (!textContent?.trim())
    return <p>文件已下载，未能读取预览文本。请使用下方路径查看原文件。</p>;
  if (kind === 'site') {
    // Never grant a generated page access to the desktop bridge.
    return (
      <iframe
        title={title}
        sandbox=""
        srcDoc={
          '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">' +
          textContent
        }
      />
    );
  }
  const markdown =
    kind === 'mind_map'
      ? convertMindMapArtifactToMarkdown(textContent, title)
      : kind === 'quiz' || kind === 'flashcards'
        ? convertQuizOrFlashcardsToMarkdown(kind, textContent, title)
        : textContent;
  return <NotebookMarkdown text={markdown} />;
}

export function NotebookPreviewDialog({
  preview,
  onClose,
}: {
  preview: NotebookPreview;
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="nlm-ws-preview"
      aria-label={preview.title}
      onCancel={onClose}
    >
      <header>
        <strong>{preview.title}</strong>
        <button type="button" className="nlm-ws-ghost-btn" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="nlm-ws-preview-body">
        <PreviewBody {...preview} />
      </div>
      {preview.file && (
        <footer>
          {preview.file.kind === 'site' ? '静态预览 · ' : ''}
          {preview.file.localPath}
        </footer>
      )}
    </dialog>
  );
}
