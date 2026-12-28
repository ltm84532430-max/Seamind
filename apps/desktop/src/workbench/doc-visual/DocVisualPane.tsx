import {
  useEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Theme } from '../../app/app-storage';
import {
  DOC_VISUAL_PRESETS,
  type DocVisualRecord,
  type DocVisualVersion,
} from './doc-visual-types';
import { DocVisualSandboxRenderer } from './DocVisualSandboxRenderer';

export interface DocVisualPaneProps {
  record: DocVisualRecord;
  activeVersion: DocVisualVersion;
  theme: Theme;
  fullscreen: boolean;
  sourceStale: boolean;
  generating: boolean;
  progressText: string;
  onSelectVersion: (versionId: string) => void;
  onOpenTune: () => void;
  onRepairError: (errorMessage: string) => void;
  onCancelGenerate: () => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
  onStartResize?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResetResize?: () => void;
}

function presetLabelOf(id: string): string {
  return DOC_VISUAL_PRESETS.find((p) => p.id === id)?.label ?? id;
}

export function DocVisualPane({
  record,
  activeVersion,
  theme,
  fullscreen,
  sourceStale,
  generating,
  progressText,
  onSelectVersion,
  onOpenTune,
  onRepairError,
  onCancelGenerate,
  onToggleFullscreen,
  onClose,
  onStartResize,
  onResetResize,
}: DocVisualPaneProps) {
  const [reloadNonce, setReloadNonce] = useState(0);

  // Escape exits fullscreen cleanly back to side-by-side split
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [fullscreen, onToggleFullscreen]);

  const orderedVersions = record.versions;

  return (
    <section
      className={`doc-visual-pane${fullscreen ? ' is-fullscreen' : ''}`}
      aria-label="文档交互可视化视图"
    >
      {!fullscreen && onStartResize && (
        <div
          className="doc-visual-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整交互分屏宽度"
          title="拖动调整宽度，双击恢复默认比例"
          onPointerDown={onStartResize}
          onDoubleClick={onResetResize}
        />
      )}

      <header className="doc-visual-pane-head">
        <div className="doc-visual-pane-meta">
          <span className="doc-visual-pane-badge">INTERACTIVE</span>
          <strong className="doc-visual-pane-title" title={activeVersion.title}>
            {activeVersion.title}
          </strong>
          {orderedVersions.length > 1 ? (
            <select
              className="doc-visual-version-select"
              aria-label="切换交互版本"
              value={activeVersion.id}
              onChange={(ev) => onSelectVersion(ev.target.value)}
            >
              {orderedVersions.map((ver, idx) => (
                <option key={ver.id} value={ver.id}>
                  v{orderedVersions.length - idx} · {presetLabelOf(ver.preset)}{' '}
                  · {ver.providerId}
                </option>
              ))}
            </select>
          ) : (
            <span className="doc-visual-pane-tag">
              {presetLabelOf(activeVersion.preset)} · {activeVersion.providerId}
            </span>
          )}
          {sourceStale && (
            <button
              type="button"
              className="doc-visual-stale-pill"
              onClick={onOpenTune}
              title="文档正文在生成后发生变更，点击微调同步最新语料"
            >
              原文已更新
            </button>
          )}
        </div>

        <div className="doc-visual-pane-tools">
          <button
            type="button"
            className="doc-visual-tool-btn"
            data-doc-visual-trigger="true"
            onClick={onOpenTune}
            title="选择模型或输入微调指令迭代当前交互"
          >
            微调
          </button>
          <button
            type="button"
            className="doc-visual-tool-btn"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="重置交互画布状态"
          >
            重置
          </button>
          <button
            type="button"
            className={`doc-visual-tool-btn${fullscreen ? ' is-active' : ''}`}
            onClick={onToggleFullscreen}
            title={fullscreen ? '退出全屏 (Esc)' : '全屏查看交互画布'}
          >
            {fullscreen ? '退出全屏' : '全屏'}
          </button>
          <button
            type="button"
            className="doc-visual-icon-btn"
            onClick={onClose}
            aria-label="收起交互分屏"
            title="收起分屏（已保存，下次点顶栏「交互」直接打开）"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {generating && (
        <div className="doc-visual-generating-strip" role="status">
          <span className="doc-visual-pulse" aria-hidden="true" />
          <span className="doc-visual-generating-text">
            {progressText || '正在根据微调要求重新构建交互视图…'}
          </span>
          <button
            type="button"
            className="doc-visual-runtime-btn"
            onClick={onCancelGenerate}
          >
            取消
          </button>
        </div>
      )}

      <DocVisualSandboxRenderer
        docPath={record.docPath}
        html={activeVersion.html}
        versionKey={activeVersion.id}
        theme={theme}
        reloadNonce={reloadNonce}
        repairing={generating}
        onRequestRepair={onRepairError}
      />
    </section>
  );
}
