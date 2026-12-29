import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Theme } from '../../app/app-storage';
import {
  DOC_VISUAL_PRESETS,
  type DocVisualRecord,
  type DocVisualUserPrefs,
  type DocVisualVersion,
} from './doc-visual-types';
import { DocVisualSandboxRenderer } from './DocVisualSandboxRenderer';
import { DocLab } from './DocLab';
import type { DocLab as LabData } from './doc-lab-model';
import {
  AdjustSvg,
  CloseSvg,
  FullscreenSvg,
  MoreSvg,
  StudioMarkIcon,
} from './DocVisualIcons';

export interface DocVisualPaneProps {
  record: DocVisualRecord;
  activeVersion: DocVisualVersion;
  lab: LabData | null;
  prefs: DocVisualUserPrefs;
  canLink: boolean;
  onRevealAnchor: (node: Element) => void;
  onLocalExample?: () => void;
  onUpgrade: () => void;
  onRebuild: (index: number) => void;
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
  lab,
  prefs,
  canLink,
  onRevealAnchor,
  onLocalExample,
  onUpgrade,
  onRebuild,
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
  const menu = useRef<HTMLDetailsElement>(null);
  const legacy = activeVersion.engine !== 'lab-v1';
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node))
        menu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  // Escape exits fullscreen cleanly back to side-by-side split
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (menu.current?.open) {
          menu.current.open = false;
          menu.current.querySelector('summary')?.focus();
          event.stopPropagation();
          return;
        }
        if (
          !fullscreen ||
          (event.target instanceof Element &&
            event.target.closest('input,textarea,select,.doc-visual-popover'))
        )
          return;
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
          <StudioMarkIcon size={15} />
          <strong className="doc-visual-pane-title" title={activeVersion.title}>
            {activeVersion.title}
          </strong>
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

        <div
          className="doc-visual-pane-tools"
          role="group"
          aria-label="交互工具"
        >
          {legacy && (
            <button
              type="button"
              className="doc-visual-tool-btn dv-upgrade"
              disabled={generating}
              data-doc-visual-trigger="true"
              title="生成新版实验室，保留当前版本"
              onClick={onUpgrade}
            >
              升级实验室
            </button>
          )}
          {legacy && onLocalExample && (
            <button
              type="button"
              className="doc-visual-tool-btn dv-example"
              disabled={generating}
              onClick={onLocalExample}
            >
              循环示例
            </button>
          )}
          <button
            type="button"
            className="doc-visual-tool-btn dv-tune"
            data-doc-visual-trigger="true"
            onClick={onOpenTune}
            aria-label="微调"
            title="选择模型或输入微调指令迭代当前交互"
          >
            <AdjustSvg />
            <span>微调</span>
          </button>
          <details ref={menu} className="dv-history">
            <summary aria-label="版本与更多操作" title="版本与更多操作">
              <MoreSvg />
            </summary>
            <div>
              <strong>{activeVersion.title}</strong>
              <span>
                {presetLabelOf(activeVersion.preset)} ·{' '}
                {activeVersion.providerId} {activeVersion.modelId}
              </span>
              <select
                className="doc-visual-version-select"
                aria-label="切换交互版本"
                disabled={generating || orderedVersions.length < 2}
                value={activeVersion.id}
                onChange={(ev) => {
                  onSelectVersion(ev.target.value);
                  if (menu.current) menu.current.open = false;
                }}
              >
                {orderedVersions.map((ver, idx) => (
                  <option key={ver.id} value={ver.id}>
                    v{orderedVersions.length - idx} ·{' '}
                    {ver.engine === 'lab-v1' ? '实验室' : '沙箱'} · {ver.title}
                  </option>
                ))}
              </select>
              {legacy && (
                <>
                  <button
                    type="button"
                    className="doc-visual-tool-btn"
                    disabled={generating}
                    data-doc-visual-trigger="true"
                    onClick={() => {
                      if (menu.current) menu.current.open = false;
                      onUpgrade();
                    }}
                  >
                    生成新版实验室
                  </button>
                  <button
                    type="button"
                    className="doc-visual-tool-btn"
                    onClick={() => {
                      setReloadNonce((n) => n + 1);
                      if (menu.current) menu.current.open = false;
                    }}
                  >
                    重置交互画布
                  </button>
                </>
              )}
            </div>
          </details>
          <span className="dv-action-divider" aria-hidden="true" />
          <button
            type="button"
            className="doc-visual-tool-btn dv-fullscreen"
            onClick={onToggleFullscreen}
            aria-label={fullscreen ? '退出全屏' : '全屏'}
            title={fullscreen ? '退出全屏 (Esc)' : '全屏查看交互画布'}
          >
            <FullscreenSvg exit={fullscreen} />
            <span>{fullscreen ? '退出全屏' : '全屏'}</span>
          </button>
          <button
            type="button"
            className="doc-visual-icon-btn"
            onClick={onClose}
            aria-label="收起交互分屏"
            title="收起分屏（已保存，下次点顶栏「交互」直接打开）"
          >
            <CloseSvg size={16} />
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

      {lab ? (
        <DocLab
          key={activeVersion.id}
          versionKey={record.docPath + '#' + activeVersion.id}
          data={lab}
          preset={activeVersion.preset}
          prefs={prefs}
          canLink={canLink && !fullscreen}
          onRebuild={
            lab.kind === 'trace' && !generating && !sourceStale
              ? onRebuild
              : undefined
          }
          onRevealAnchor={onRevealAnchor}
        />
      ) : !legacy ? (
        <div role="alert" className="dv-lab-info">
          推演数据无法读取，请切换历史版本或重新生成。
        </div>
      ) : (
        <DocVisualSandboxRenderer
          docPath={record.docPath}
          html={activeVersion.html}
          versionKey={activeVersion.id}
          theme={theme}
          reloadNonce={reloadNonce}
          repairing={generating}
          onRequestRepair={onRepairError}
        />
      )}
    </section>
  );
}
