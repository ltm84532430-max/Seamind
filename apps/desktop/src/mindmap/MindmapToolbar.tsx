import {
  useEffect,
  useRef,
  useState,
  useId,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  defaultMindmapMediaBounds,
  mindmapMediaPresets,
  mindmapStyles,
  normalizeLibraryPath,
  normalizeMindmapMediaBounds,
} from '../app/app-storage';
import type { MindmapWorkspaceSectionProps } from './MindmapWorkspaceSection';
import { SpacingPad } from './SpacingPad';
import { openMindmapViewport, previewMindmapSpacing } from './mindmap-viewport';
import { mapNodeColor } from './map-style-colors';

type ToolbarProps = Pick<
  MindmapWorkspaceSectionProps,
  | 'isHtmlInteractiveCanvas'
  | 'onExitHtmlInteractiveCanvas'
  | 'selectedNodeSource'
  | 'canAddSelectedNode'
  | 'canDeleteSelectedNode'
  | 'canEditSelectedNodeNote'
  | 'onApplySelectedNodeOperation'
  | 'onOpenSelectedNodeNote'
  | 'onOpenImageInsertFlow'
  | 'onOpenCodeBlockInsertDialog'
  | 'onOpenExcelImportFlow'
  | 'onOpenVideoEmbedDialog'
  | 'imageImportLoading'
  | 'excelImportLoading'
  | 'activeNodeSpacing'
  | 'setNodeSpacing'
  | 'mindmapStyle'
  | 'setMindmapStyle'
  | 'mindmapMediaBounds'
  | 'setMindmapMediaBounds'
  | 'markdownEditorRef'
  | 'onZoom'
  | 'pendingInitialFitRef'
  | 'markmapRef'
  | 'readerSplitActive'
  | 'activeBookMindmapTargetRelativePath'
  | 'editorDraft'
  | 'bookMindmapBusy'
  | 'onRefreshBookMindmap'
  | 'onOpenHtmlExportDialog'
  | 'onImportXmind'
  | 'theme'
> & { showStructure: boolean; onToggleStructure: () => void };

type Menu = '新增选项' | '插入' | '布局' | '视图' | '更多';

const mediaDimensions = [
  { field: 'minWidth', label: '最小宽度', min: 80, max: 480 },
  { field: 'maxWidth', label: '最大宽度', min: 160, max: 1200 },
  { field: 'maxHeight', label: '最大高度', min: 120, max: 900 },
] as const;

function MediaDimension({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="canvas-media-row">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={10}
        value={value}
        style={
          {
            '--fill': `${((value - min) / (max - min)) * 100}%`,
          } as CSSProperties
        }
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
      <label className="canvas-media-value">
        <input
          type="number"
          min={min}
          max={max}
          step={10}
          aria-label={label + '像素'}
          value={draft ?? value}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const input = event.currentTarget;
            const next = input.valueAsNumber;
            // Preserve partial numbers while typing, and commit valid values
            // before an outside pointerdown can dismiss the popover.
            setDraft(input.value);
            if (next >= min && next <= max) onChange(next);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          onBlur={(event) => {
            const next = event.currentTarget.valueAsNumber;
            if (draft !== null && next !== value && Number.isFinite(next))
              onChange(next);
            setDraft(null);
          }}
        />
        px
      </label>
    </div>
  );
}

function ToolIcon({ path }: { path: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

export function MindmapToolbar(props: ToolbarProps) {
  const {
    isHtmlInteractiveCanvas,
    onExitHtmlInteractiveCanvas,
    selectedNodeSource,
    canAddSelectedNode,
    canDeleteSelectedNode,
    canEditSelectedNodeNote,
    onApplySelectedNodeOperation,
    onOpenSelectedNodeNote,
    onOpenImageInsertFlow,
    onOpenCodeBlockInsertDialog,
    onOpenExcelImportFlow,
    onOpenVideoEmbedDialog,
    imageImportLoading,
    excelImportLoading,
    activeNodeSpacing,
    setNodeSpacing,
    mindmapStyle,
    setMindmapStyle,
    mindmapMediaBounds,
    setMindmapMediaBounds,
    markdownEditorRef,
    onZoom,
    pendingInitialFitRef,
    markmapRef,
    readerSplitActive,
    activeBookMindmapTargetRelativePath,
    editorDraft,
    bookMindmapBusy,
    onRefreshBookMindmap,
    onOpenHtmlExportDialog,
    onImportXmind,
    theme,
    showStructure,
    onToggleStructure,
  } = props;
  const [menu, setMenu] = useState<Menu | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!menu) return;
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !bar.current?.contains(event.target))
        setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      bar.current
        ?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')
        ?.focus();
      setMenu(null);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);
  const group = (label: Menu, trigger: ReactNode, content: ReactNode) => (
    <div className="map-command-group">
      <button
        type="button"
        aria-label={label}
        aria-expanded={menu === label}
        aria-controls={menu === label ? id : undefined}
        onClick={() => setMenu(menu === label ? null : label)}
      >
        {trigger}
      </button>
      {menu === label && (
        <div
          className="map-command-popover"
          id={id}
          role="group"
          aria-label={label}
        >
          {content}
        </div>
      )}
    </div>
  );
  const command = (
    label: string,
    run: () => void,
    disabled = false,
    icon?: ReactNode,
  ) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        setMenu(null);
        run();
      }}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div
      ref={bar}
      className="map-command-bar"
      role="toolbar"
      aria-label="画布工具"
    >
      {isHtmlInteractiveCanvas && (
        <button
          type="button"
          aria-label="退出 HTML 交互"
          title="退出 HTML 交互"
          onClick={onExitHtmlInteractiveCanvas}
        >
          退出<span className="map-html-label"> HTML 交互</span>
        </button>
      )}
      <div className="map-add-split">
        <button
          type="button"
          className="map-add-primary"
          disabled={!canAddSelectedNode}
          title={
            selectedNodeSource
              ? '添加子节点 · ' + selectedNodeSource.label
              : '选择一个节点'
          }
          onClick={() => {
            setMenu(null);
            onApplySelectedNodeOperation('child');
          }}
        >
          <span aria-hidden="true" className="map-add-symbol">
            <ToolIcon path="M8 3v10M3 8h10" />
          </span>
          新增节点
        </button>
        {group(
          '新增选项',
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="m2 4 4 4 4-4" />
          </svg>,
          <>
            {command(
              '添加子节点',
              () => onApplySelectedNodeOperation('child'),
              !canAddSelectedNode,
            )}
            {command(
              '添加同级节点',
              () => onApplySelectedNodeOperation('sibling'),
              !canAddSelectedNode,
            )}
          </>,
        )}
      </div>
      {group(
        '插入',
        '插入',
        <>
          {command(
            '备注',
            () => onOpenSelectedNodeNote(),
            !canEditSelectedNodeNote,
          )}
          {command(
            '图片',
            () => onOpenImageInsertFlow(),
            !canAddSelectedNode || imageImportLoading,
          )}
          {command('视频', onOpenVideoEmbedDialog, !canAddSelectedNode)}
          {command(
            '代码块',
            () => onOpenCodeBlockInsertDialog(),
            !canAddSelectedNode,
          )}
          {command(
            'Excel / CSV 表格',
            () => onOpenExcelImportFlow(),
            !canAddSelectedNode || excelImportLoading,
          )}
        </>,
      )}
      {(['undo', 'redo'] as const).map((action) => {
        const label = action === 'undo' ? '撤销' : '重做';
        return (
          <button
            type="button"
            key={action}
            className="map-history-action"
            aria-label={label}
            title={label}
            onClick={() => {
              setMenu(null);
              markdownEditorRef.current?.[action]();
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 18 18"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path
                transform={
                  action === 'redo' ? 'translate(18 0) scale(-1 1)' : undefined
                }
                d="M6 3 2 7l4 4M2 7h8a5 5 0 0 1 5 5v2"
              />
            </svg>
          </button>
        );
      })}
      <span className="map-tool-divider" />
      {group(
        '布局',
        '布局',
        <>
          <div className="map-style-grid" role="group" aria-label="导图样式">
            {mindmapStyles.map((style) => (
              <button
                type="button"
                key={style.id}
                aria-pressed={mindmapStyle === style.id}
                onClick={() => setMindmapStyle(style.id)}
              >
                <svg viewBox="0 0 80 36" aria-hidden="true">
                  <g
                    transform={
                      style.direction === 'down'
                        ? 'translate(57 1) rotate(90) scale(.48 1)'
                        : undefined
                    }
                    fill="none"
                  >
                    {[8, 26].map((y, i) => (
                      <g
                        key={y}
                        stroke={mapNodeColor(
                          style.id,
                          1,
                          '1.' + (i + 1),
                          theme,
                        )}
                        strokeWidth="1.5"
                      >
                        <path d={`M5 18 H22 C32 18 31 ${y} 42 ${y} H74`} />
                        <circle cx="42" cy={y} r="2.3" fill="var(--panel)" />
                      </g>
                    ))}
                  </g>
                </svg>
                <span>{style.label}</span>
              </button>
            ))}
          </div>
          <SpacingPad
            value={activeNodeSpacing}
            onCommit={setNodeSpacing}
            onPreview={(next) => {
              const map = markmapRef.current;
              if (map)
                void previewMindmapSpacing(map, next).catch((error) =>
                  console.error('Failed to preview mindmap spacing', error),
                );
            }}
          />
        </>,
      )}
      {group(
        '视图',
        '视图',
        <>
          {command('放大', () => onZoom(1.22))}
          {command('缩小', () => onZoom(0.82))}
          {command('回到根节点', () => {
            const map = markmapRef.current;
            const svg = map?.svg?.node();
            if (map && svg) {
              pendingInitialFitRef.current = false;
              openMindmapViewport(map, svg);
            }
          })}
          {command('适应画布', () => {
            pendingInitialFitRef.current = false;
            void markmapRef.current?.fit();
          })}
          <button
            type="button"
            aria-pressed={showStructure}
            onClick={onToggleStructure}
          >
            节点结构{showStructure && ' ✓'}
          </button>
          {readerSplitActive &&
            activeBookMindmapTargetRelativePath &&
            normalizeLibraryPath(editorDraft.relativePath ?? '') ===
              normalizeLibraryPath(activeBookMindmapTargetRelativePath) && (
              <button
                type="button"
                className="fit-button"
                title="重新读取 EPUB 目录并更新这份书籍导图"
                aria-label="重读 EPUB 目录"
                disabled={bookMindmapBusy}
                onClick={onRefreshBookMindmap}
              >
                <span>{bookMindmapBusy ? '解析中…' : '重读目录'}</span>
              </button>
            )}
        </>,
      )}
      {group(
        '更多',
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="currentColor"
          aria-hidden="true"
        >
          {[3, 8, 13].map((x) => (
            <circle key={x} cx={x} cy="8" r="1.3" />
          ))}
        </svg>,
        <>
          {command(
            '导出 HTML',
            onOpenHtmlExportDialog,
            false,
            <ToolIcon path="M8 2v8m-3-3 3 3 3-3M2 10v3h12v-3" />,
          )}
          {command(
            '导入 XMind',
            () => onImportXmind(),
            false,
            <ToolIcon path="M8 10V2m-3 3 3-3 3 3M2 10v3h12v-3" />,
          )}
          <details>
            <summary>
              <ToolIcon path="M2 2.5h12v11H2zM2 11l3.5-3.5L9 11l2-2 3 3M10 5.5h.5v.5H10z" />
              图片大小
            </summary>
            <div className="map-media-settings">
              <div
                className="canvas-media-presets"
                role="group"
                aria-label="快捷尺寸档位"
              >
                {mindmapMediaPresets.map((preset) => {
                  const active =
                    mindmapMediaBounds.minWidth === preset.minWidth &&
                    mindmapMediaBounds.maxWidth === preset.maxWidth &&
                    mindmapMediaBounds.maxHeight === preset.maxHeight;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setMindmapMediaBounds((curr) => ({
                          ...curr,
                          minWidth: preset.minWidth,
                          maxWidth: preset.maxWidth,
                          maxHeight: preset.maxHeight,
                        }))
                      }
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              {mediaDimensions.map(({ field, ...dimension }) => (
                <MediaDimension
                  key={field}
                  {...dimension}
                  value={mindmapMediaBounds[field]}
                  onChange={(next) =>
                    setMindmapMediaBounds((current) =>
                      normalizeMindmapMediaBounds({
                        ...current,
                        ...(field === 'maxWidth' && {
                          minWidth: Math.min(current.minWidth, next),
                        }),
                        [field]: next,
                      }),
                    )
                  }
                />
              ))}
              <div className="canvas-media-footer">
                <label className="canvas-media-sync-row">
                  <input
                    type="checkbox"
                    checked={mindmapMediaBounds.syncToPreview}
                    onChange={(event) => {
                      const syncToPreview = event.currentTarget.checked;
                      setMindmapMediaBounds((curr) => ({
                        ...curr,
                        syncToPreview,
                      }));
                    }}
                  />
                  同步到 Markdown 预览
                </label>
                <button
                  type="button"
                  className="canvas-media-reset-btn"
                  onClick={() =>
                    setMindmapMediaBounds(defaultMindmapMediaBounds)
                  }
                >
                  恢复默认
                </button>
              </div>
            </div>
          </details>
          <details>
            <summary>
              <ToolIcon path="M14 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0M6.25 6a1.8 1.8 0 1 1 2.6 1.6Q8 8 8 9M8 11v.15" />
              操作帮助
            </summary>
            <div className="map-toolbar-help">
              <p>
                <strong>画布</strong>拖动平移 · 滚轮缩放 · 实时预览
              </p>
              <p>
                <strong>图片</strong>
                拖动图片右下角调整单张尺寸，点右上角「重置」恢复默认范围。
              </p>
              <p>
                <strong>节点</strong>
                双击编辑 · Enter 换行 · Ctrl+Enter 添加同级 · Tab 添加子级
              </p>
              <p>
                <strong>自动换行</strong>约 20 个汉字；短文本按内容宽度显示
              </p>
              <p>
                <strong>内容</strong>支持 Markdown、数学公式、Mermaid、ECharts
                和 Python 代码围栏
              </p>
              {isHtmlInteractiveCanvas && (
                <p className="canvas-help-active">
                  <strong>HTML 交互</strong>
                  组件区域接收鼠标操作；点击节点顶部或工具栏中的退出按钮可恢复画布操作。
                </p>
              )}
            </div>
          </details>
          <button
            type="button"
            className="map-delete-node"
            disabled={!canDeleteSelectedNode}
            onClick={() => {
              setMenu(null);
              onApplySelectedNodeOperation('delete');
            }}
          >
            <ToolIcon path="M2 4h12M6 4V2h4v2M3.5 4l.75 10h7.5l.75-10M6.5 7v4M9.5 7v4" />
            删除节点
          </button>
        </>,
      )}
    </div>
  );
}
