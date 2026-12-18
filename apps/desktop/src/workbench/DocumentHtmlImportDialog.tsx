import { useId, useLayoutEffect, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { libraryApi } from '../library/library-api';
import {
  DEFAULT_DOC_HTML_HEIGHT,
  formatHtmlCardMarkdownBlock,
} from '../knowledge/document-html-embed';
import '../knowledge/document-html-embed.css';

export interface DocumentHtmlImportDialogProps {
  documentRelativePath: string;
  onEnsureSaved(): Promise<boolean>;
  onInsert(markdownBlock: string): void;
  onClose(): void;
}

const HEIGHT_PRESETS = [
  { value: 360, label: '紧凑 (360px)' },
  { value: 480, label: '标准 (480px)' },
  { value: 640, label: '宽阔 (640px)' },
] as const;

function fileNameFromPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  return normalized.split('/').pop() ?? rawPath;
}

export default function DocumentHtmlImportDialog({
  documentRelativePath,
  onEnsureSaved,
  onInsert,
  onClose,
}: DocumentHtmlImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [sourcePath, setSourcePath] = useState('');
  const [title, setTitle] = useState('');
  const [singleFile, setSingleFile] = useState(true);
  const [height, setHeight] = useState<number>(DEFAULT_DOC_HTML_HEIGHT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const modal = dialogRef.current;
    if (!modal) return;
    if (!modal.open) modal.showModal();
  }, []);

  const handleChooseFile = async () => {
    setError('');
    try {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: '选择本地 HTML 文件',
        filters: [{ name: 'HTML 文件', extensions: ['html', 'htm'] }],
      });
      if (typeof selected !== 'string') return;
      setSourcePath(selected);
      if (!title.trim()) {
        const stem = fileNameFromPath(selected).replace(/\.html?$/i, '');
        setTitle(stem);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法打开文件选择器。');
    }
  };

  const handleSubmit = async () => {
    if (!sourcePath.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const saved = await onEnsureSaved();
      if (!saved) {
        setError('请先保存当前文档，再嵌入本地 HTML 文件。');
        setBusy(false);
        return;
      }
      const imported = await libraryApi.importHtmlAsset({
        documentRelativePath,
        sourcePath: sourcePath.trim(),
        singleFile,
      });
      const block = formatHtmlCardMarkdownBlock({
        assetId: imported.assetId,
        entryPath: imported.entryPath,
        title: title.trim() || imported.title,
        height,
      });
      onInsert(block);
      dialogRef.current?.close();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : String(err || '导入 HTML 失败。'),
      );
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="kb-html-import-dialog"
      aria-labelledby={headingId}
      onClose={onClose}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <header className="kb-html-import-head">
          <span className="kb-html-embed-tag" aria-hidden="true">
            HTML
          </span>
          <h2 id={headingId}>嵌入本地 HTML 文件</h2>
          <button
            type="button"
            className="kb-html-import-dismiss"
            aria-label="关闭嵌入本地 HTML"
            onClick={() => dialogRef.current?.close()}
          >
            ×
          </button>
        </header>

        <div className="kb-html-import-body">
          <div className="kb-html-import-field">
            <span className="kb-html-import-label">本地 HTML 文件</span>
            <div className="kb-html-import-picker-row">
              <input
                type="text"
                className="kb-html-import-input"
                value={sourcePath}
                readOnly
                placeholder="点击右侧选择本地 .html / .htm 文件…"
                onClick={() => void handleChooseFile()}
              />
              <button
                type="button"
                className="kb-html-import-choose-btn"
                disabled={busy}
                onClick={() => void handleChooseFile()}
              >
                选择文件
              </button>
            </div>
          </div>

          <div className="kb-html-import-field">
            <span className="kb-html-import-label">导入方式</span>
            <div
              className="kb-html-import-mode-grid"
              role="radiogroup"
              aria-label="导入方式"
            >
              <button
                type="button"
                role="radio"
                aria-checked={singleFile}
                className={`kb-html-import-mode-card${singleFile ? ' is-selected' : ''}`}
                onClick={() => setSingleFile(true)}
              >
                <strong>单文件导入（推荐）</strong>
                <span>仅复制所选 HTML 文件，支持桌面/任意位置导入</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!singleFile}
                className={`kb-html-import-mode-card${!singleFile ? ' is-selected' : ''}`}
                onClick={() => setSingleFile(false)}
              >
                <strong>整目录资源包</strong>
                <span>连同所在文件夹的本地 JS / CSS / 图片一并打包</span>
              </button>
            </div>
          </div>

          <div className="kb-html-import-row-two">
            <label className="kb-html-import-field">
              <span className="kb-html-import-label">显示标题</span>
              <input
                type="text"
                className="kb-html-import-input"
                value={title}
                maxLength={120}
                placeholder="例如：三维梯度下降交互演示"
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>

            <label className="kb-html-import-field">
              <span className="kb-html-import-label">初始高度</span>
              <select
                className="kb-html-import-select"
                value={height}
                onChange={(event) => setHeight(Number(event.target.value))}
              >
                {HEIGHT_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {error && (
            <p className="kb-html-import-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="kb-html-import-actions">
          <button
            type="button"
            className="kb-html-embed-action-btn"
            disabled={busy}
            onClick={() => dialogRef.current?.close()}
          >
            取消
          </button>
          <button
            type="submit"
            className="kb-html-embed-action-btn is-primary"
            disabled={!sourcePath.trim() || busy}
          >
            {busy ? '正在导入嵌入…' : '导入并嵌入文档'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
