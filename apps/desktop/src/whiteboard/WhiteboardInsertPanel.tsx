import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { IconPlus, IconTrash } from './WhiteboardIcons';
import type { WhiteboardLibraryItem } from './whiteboard-drafts';
import { WHITEBOARD_EXAMPLES } from './whiteboard-examples';
import {
  computeContentBounds,
  computeEdgePath,
  getNodeAnchorPoint,
  pointsToSmoothSvgPath,
} from './whiteboard-geometry';
import {
  isWhiteboardShape,
  shapeOutline,
  validWhiteboardImage,
  WHITEBOARD_SHAPES,
} from './whiteboard-primitives';
import type {
  WhiteboardDocument,
  WhiteboardShape,
  WhiteboardTool,
} from './whiteboard-types';

const SECTIONS = [
  ['shapes', '图形'],
  ['examples', '示例'],
  ['library', '我的组件'],
] as const;

export type WhiteboardInsertSection = (typeof SECTIONS)[number][0];
type Graphic = WhiteboardShape | 'text' | 'image' | 'web';
const GRAPHICS: readonly { id: Graphic; label: string }[] = [
  ...Object.entries(WHITEBOARD_SHAPES).map(([id, label]) => ({
    id: id as WhiteboardShape,
    label,
  })),
  { id: 'text', label: '文本' },
  { id: 'image', label: '插入图片…' },
  { id: 'web', label: '嵌入网页…' },
];

interface Props {
  section: WhiteboardInsertSection | null;
  disabled: boolean;
  tool: WhiteboardTool;
  library: readonly WhiteboardLibraryItem[];
  canSaveSelection: boolean;
  importingImages: boolean;
  onSectionChange: (section: WhiteboardInsertSection | null) => void;
  onDraw: (tool: Exclude<Graphic, 'image' | 'web'>) => void;
  onPickImage: () => void;
  onInsertWeb: () => void;
  onInsertScene: (scene: WhiteboardDocument) => void;
  onSaveSelection: () => void;
  onRemoveItem: (id: string) => void;
}

function GraphicIcon({ graphic }: { graphic: Graphic }) {
  return (
    <svg
      viewBox="0 0 44 32"
      width="44"
      height="32"
      fill="none"
      aria-hidden="true"
    >
      {graphic === 'text' ? (
        <path d="M13 10h18M22 10v14M19 24h6" />
      ) : graphic === 'image' ? (
        <>
          <rect x="10" y="7" width="24" height="18" rx="2" />
          <circle cx="17" cy="13" r="2" />
          <path d="m12 23 7-5 4 3 5-6 4 8" />
        </>
      ) : graphic === 'web' ? (
        <>
          <rect x="9" y="7" width="26" height="18" rx="2" />
          <path d="M9 12h26" />
          <circle cx="22" cy="18.5" r="4.2" />
          <path d="M18 18.5h8" />
        </>
      ) : (
        <path
          transform="translate(9 7)"
          d={shapeOutline(graphic, 26, 18, graphic === 'line')}
          className={graphic === 'line' ? undefined : 'wb-insert-shape-fill'}
        />
      )}
    </svg>
  );
}

function ScenePreview({ scene }: { scene: WhiteboardDocument }) {
  const marker = useId();
  const bounds = computeContentBounds(scene.nodes, scene.strokes);
  if (!bounds) return null;
  const byId = new Map(scene.nodes.map((node) => [node.id, node]));
  return (
    <svg
      className="wb-insert-scene"
      viewBox={`${bounds.x - 12} ${bounds.y - 12} ${bounds.width + 24} ${bounds.height + 24}`}
      aria-hidden="true"
    >
      <defs>
        <marker
          id={marker}
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="8"
          markerHeight="8"
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d="M0 0L8 4 0 8z" className="wb-insert-arrow" />
        </marker>
      </defs>
      {scene.edges.map((edge) => {
        const start = byId.get(edge.fromNode);
        const end = byId.get(edge.toNode);
        if (!start || !end) return null;
        const { d, mid } = computeEdgePath(
          getNodeAnchorPoint(start, edge.fromSide),
          edge.fromSide,
          getNodeAnchorPoint(end, edge.toSide),
          edge.toSide,
          edge.style,
          edge.bends,
        );
        return (
          <g key={edge.id}>
            <path
              d={d}
              className="wb-insert-preview-edge"
              markerEnd={edge.arrow ? `url(#${marker})` : undefined}
            />
            {edge.label && (
              <text
                x={mid.x + 4}
                y={mid.y - 5}
                className="wb-insert-preview-label"
              >
                {edge.label}
              </text>
            )}
          </g>
        );
      })}
      {scene.strokes.map((stroke) => (
        <path
          key={stroke.id}
          d={pointsToSmoothSvgPath(stroke.points)}
          stroke={stroke.color}
          strokeWidth={stroke.width}
          fill="none"
        />
      ))}
      {scene.nodes.map((node) => (
        <g
          key={node.id}
          className="wb-insert-preview-node"
          data-tone={node.tone}
          transform={`translate(${node.x} ${node.y})`}
        >
          {node.type === 'image' && validWhiteboardImage(node.imageData) ? (
            <image
              href={node.imageData}
              width={node.width}
              height={node.height}
            />
          ) : (
            node.type !== 'text' && (
              <path
                d={shapeOutline(
                  node.shape ?? 'rectangle',
                  node.width,
                  node.height,
                  node.reverseLine,
                )}
                className={
                  node.shape === 'line'
                    ? 'wb-insert-preview-line'
                    : 'wb-insert-preview-fill'
                }
              />
            )
          )}
          {node.title && node.type !== 'image' && (
            <text
              x={node.width / 2}
              y={node.height / 2}
              dominantBaseline="central"
              textAnchor="middle"
              className="wb-insert-preview-label"
            >
              {node.title.split('\n')[0]}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

export function WhiteboardInsertPanel({
  section,
  disabled,
  tool,
  library,
  canSaveSelection,
  importingImages,
  onSectionChange,
  onDraw,
  onPickImage,
  onInsertWeb,
  onInsertScene,
  onSaveSelection,
  onRemoveItem,
}: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = section !== null && !disabled;
  const insertToolActive = isWhiteboardShape(tool) || tool === 'text';
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);

  useLayoutEffect(() => {
    const surface = panel.current;
    if (!surface || !open) return;
    const onToggle = () => {
      if (!surface.matches(':popover-open')) onSectionChange(null);
    };
    surface.addEventListener('toggle', onToggle);
    return () => surface.removeEventListener('toggle', onToggle);
  }, [open, onSectionChange]);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const surface = panel.current;
    if (!anchor || !surface) return;
    if (!open) {
      if (surface.matches(':popover-open')) surface.hidePopover();
      setPendingRemoval(null);
      return;
    }
    if (!surface.matches(':popover-open')) surface.showPopover();
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const below = Math.max(0, clientHeight - rect.bottom - 14);
      const above = Math.max(0, rect.top - 14);
      const openBelow = surface.scrollHeight <= below || below >= above;
      const room = Math.max(below, above);
      const height = Math.min(surface.scrollHeight, openBelow ? below : above);
      surface.style.maxHeight = `${Math.max(1, room)}px`;
      surface.style.left = `${Math.max(8, Math.min(rect.left, clientWidth - surface.offsetWidth - 8))}px`;
      surface.style.top = `${Math.max(8, openBelow ? rect.bottom + 6 : rect.top - height - 6)}px`;
    };
    place();
    surface
      .querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(anchor);
    resize.observe(surface);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, section]);

  const chooseSection = (next: WhiteboardInsertSection) => {
    setPendingRemoval(null);
    onSectionChange(next);
  };
  const close = (restoreFocus = true) => {
    onSectionChange(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  };
  const handleTabs = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !section ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    )
      return;
    event.preventDefault();
    const current = SECTIONS.findIndex(([key]) => key === section);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? SECTIONS.length - 1
          : (current + (event.key === 'ArrowLeft' ? -1 : 1) + SECTIONS.length) %
            SECTIONS.length;
    chooseSection(SECTIONS[next][0]);
  };

  return (
    <div className="wb-insert-control">
      <button
        ref={trigger}
        type="button"
        className={`wb-tool-btn wb-insert-trigger${open ? ' is-active' : ''}${!open && insertToolActive ? ' is-tool-active' : ''}`}
        aria-controls={id}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="插入图形、示例或组件"
        title="插入图形、图片、网页、示例或我的组件"
        disabled={disabled}
        onClick={() => (open ? close() : chooseSection('shapes'))}
      >
        <IconPlus size={15} />
        <span>插入</span>
        <svg
          viewBox="0 0 12 12"
          width="12"
          height="12"
          aria-hidden="true"
          className="wb-insert-caret"
        >
          <path
            d="m3 4.5 3 3 3-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      </button>
      <div
        ref={panel}
        id={id}
        aria-label="插入到白板"
        role="dialog"
        popover="auto"
        className="wb-insert-panel"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
        }}
      >
        <div
          className="wb-insert-tabs"
          role="tablist"
          aria-label="插入类型"
          onKeyDown={handleTabs}
        >
          {SECTIONS.map(([key, label]) => (
            <button
              key={key}
              id={`${id}-${key}`}
              type="button"
              role="tab"
              tabIndex={section === key ? 0 : -1}
              aria-selected={section === key}
              aria-controls={`${id}-body`}
              onClick={() => chooseSection(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          id={`${id}-body`}
          className="wb-insert-body"
          role="tabpanel"
          aria-labelledby={section ? `${id}-${section}` : undefined}
        >
          {section === 'shapes' && (
            <>
              <div className="wb-graphic-grid">
                {GRAPHICS.map(({ id: graphic, label }) => (
                  <button
                    key={graphic}
                    type="button"
                    className="wb-graphic-option"
                    aria-pressed={
                      graphic === 'image' || graphic === 'web'
                        ? undefined
                        : tool === graphic
                    }
                    disabled={graphic === 'image' && importingImages}
                    onClick={() => {
                      close();
                      if (graphic === 'image') onPickImage();
                      else if (graphic === 'web') onInsertWeb();
                      else onDraw(graphic);
                    }}
                  >
                    <GraphicIcon graphic={graphic} />
                    {label}
                  </button>
                ))}
              </div>
              <p className="wb-insert-image-hint">
                可多选文件、拖入图片，或用 Ctrl+V 粘贴截图
              </p>
            </>
          )}
          {section === 'examples' && (
            <div className="wb-examples-grid">
              {WHITEBOARD_EXAMPLES.map(({ title, description, scene }) => (
                <button
                  key={scene.id}
                  className="wb-example-option"
                  type="button"
                  aria-label={`插入${title}`}
                  onClick={() => {
                    close(false);
                    onInsertScene(scene);
                  }}
                >
                  <ScenePreview scene={scene} />
                  <span className="wb-example-caption">
                    <strong>{title}</strong>
                    <small>{description}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
          {section === 'library' && (
            <div className="wb-insert-library">
              <button
                className="wb-tool-btn wb-library-save"
                type="button"
                disabled={!canSaveSelection}
                onClick={onSaveSelection}
              >
                <IconPlus size={14} /> 将选区保存为组件
              </button>
              {library.length === 0 && (
                <p className="wb-insert-library-empty">
                  画布上的图形和连线可以保存到这里，供其他白板复用。
                </p>
              )}
              {library.map((item) => (
                <div className="wb-library-row" key={item.id}>
                  <button
                    type="button"
                    className="wb-library-item"
                    onClick={() => {
                      close(false);
                      onInsertScene(item.scene);
                    }}
                  >
                    <ScenePreview scene={item.scene} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.scene.nodes.length} 个对象</small>
                    </span>
                  </button>
                  {pendingRemoval === item.id ? (
                    <div className="wb-library-remove-confirm">
                      <button
                        type="button"
                        className="wb-tool-btn"
                        onClick={() => {
                          onRemoveItem(item.id);
                          setPendingRemoval(null);
                        }}
                      >
                        移除
                      </button>
                      <button
                        type="button"
                        className="wb-tool-btn"
                        onClick={() => setPendingRemoval(null)}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="wb-tool-btn is-icon-only"
                      aria-label={`移除组件 ${item.title}`}
                      onClick={() => setPendingRemoval(item.id)}
                    >
                      <IconTrash size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
