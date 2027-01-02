import {
  memo,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
import {
  computeTurnCommitDecision,
  PAGE_TURN_STYLES,
  type PageTurnStyle,
} from './turn-gesture';
import type { DeskPageTurns } from './desk-page-turn';
import { papers, type DeskPaper } from './desk-motion';
import { buildCurvedBookEdgePaths } from './desk-trim';
import type { FolioLightingPreset } from './folio-page-shader';

const SOUND_KEY = 'seamind:epub:folio-sound';
const VOLUME_KEY = 'seamind:epub:folio-volume';
const PAPER_KEY = 'seamind:epub:folio-paper';
const LIGHT_KEY = 'seamind:epub:folio-brightness';

// A lightweight veil dims the desk and paper together, without rewriting
// the EPUB styles or making the renderer lay the chapter out again.
function initialBrightness() {
  try {
    const value = Number(localStorage.getItem(LIGHT_KEY));
    if (value >= 65 && value <= 100) return value;
  } catch {
    // Desktop storage might not be available.
  }
  return 100;
}

type Direction = 'next' | 'prev';
export interface FolioDeskHandle {
  turn: (direction: Direction) => void;
}

export interface FolioEpubBookShellProps {
  turns: DeskPageTurns;
  /** Whether the reader is currently displaying a wide 2-column open spread. */
  isSpread: boolean;
  title: string;
  chapter: string;
  bookmarked: boolean;
  canBookmark: boolean;
  onBookmark: () => void;
  /** Reading progress fraction in [0, 1] — drives dynamic left/right paper stack curves. */
  fraction: number;
  ref?: Ref<FolioDeskHandle>;
  /** Active studio desk lighting mood. */
  lighting: FolioLightingPreset;
  /** Whether user explicitly requested dark pages instead of real physical paper. */
  darkPaper: boolean;
  /** Active page-turn animation mode (`curl` / `slide` / `fade` / `none`). */
  turnStyle: PageTurnStyle;
  /** Optional handler wired to left/right edge drag strips & corner curls. */
  onTurnPage?: (direction: 1 | -1) => void;
  onSelectLighting: (next: FolioLightingPreset) => void;
  onToggleDarkPaper: () => void;
  onSelectTurnStyle: (next: PageTurnStyle) => void;
}

export { buildCurvedBookEdgePaths };

// Both the paper colour and incident light use the same continuous silhouette.
// The central 936 units are reserved for the live, untransformed text.
const Binding = memo(function Binding({
  fraction,
  isSpread,
}: Pick<FolioEpubBookShellProps, 'fraction' | 'isSpread'>) {
  const uid = 'paper-' + useId().replace(/[^a-z0-9_-]/gi, '');
  const edges = useMemo(
    () => ({
      top: buildCurvedBookEdgePaths('top', fraction),
      foot: buildCurvedBookEdgePaths('bottom', fraction),
    }),
    [fraction],
  );
  return (
    <>
      <div className="folio-fore-edge is-left" />
      <div className="folio-fore-edge is-right" />
      <svg
        className="folio-binding"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
      >
        <defs>
          <clipPath id={uid} clipPathUnits="objectBoundingBox">
            <rect x="0" width="1" y="0.031" height="0.938" />
            <path transform="scale(.001)" d={edges.top.paperFillPath} />
            <path
              transform="translate(0 .968) scale(.001)"
              d={edges.foot.paperFillPath}
            />
          </clipPath>
          <linearGradient id={uid + '-edge'}>
            <stop stopColor="var(--edge-lit)" />
            <stop offset=".45" stopColor="var(--edge-mid)" />
            <stop offset=".5" stopColor="var(--edge-shadow)" />
            <stop offset=".53" stopColor="var(--edge-mid)" />
            <stop offset="1" stopColor="var(--edge-shadow)" />
          </linearGradient>
        </defs>
        {isSpread && (
          <g transform="translate(0 968)">
            <path
              d={edges.foot.spineShadowPath + ' V 30 H 0 Z'}
              fill={`url(#${uid}-edge)`}
            />
            {edges.foot.strataPaths.map((d, index) => (
              <path
                key={index}
                d={d}
                fill="none"
                stroke={index % 3 === 0 ? '#fff4ca' : '#271608'}
                strokeOpacity={index % 3 === 0 ? 0.24 : 0.4}
                strokeWidth=".75"
              />
            ))}
            <path
              d="M 478 30 Q 496 8 523 30"
              fill="none"
              stroke="#231918"
              strokeWidth="5"
            />
            <path
              d="M 478 29 Q 496 8 523 29"
              fill="none"
              stroke="#d6b582"
              strokeDasharray="1.5 1.5"
              strokeWidth="3"
            />
          </g>
        )}
      </svg>
      <div
        className="folio-page-bed"
        style={isSpread ? { clipPath: `url(#${uid})` } : undefined}
      />
      <div
        className="folio-page-light"
        style={isSpread ? { clipPath: `url(#${uid})` } : undefined}
      />
    </>
  );
});

function PageCorner({
  next,
  isSpread,
  turnStyle,
  onTurn,
  turns,
}: {
  turns: DeskPageTurns;
  next: boolean;
  isSpread: boolean;
  turnStyle: PageTurnStyle;
  onTurn: (direction: 1 | -1) => void;
}) {
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    width: number;
    height: number;
    grabRatioY: number;
    lastX: number;
    lastTime: number;
    speed: number;
    live?: boolean;
  } | null>(null);
  const dragged = useRef(false);
  const direction = next ? 1 : -1;
  const action = next ? '翻到下一页' : '翻到上一页';
  return (
    <button
      type="button"
      className={`epub-folio-corner-curl is-${next ? 'next' : 'prev'}${turnStyle === 'none' ? ' is-static' : ''}`}
      aria-label={action}
      title={`点击或沿书页边缘向内拖动${action}（${next ? '→' : '←'}）`}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const el = e.currentTarget;
        // Keep pointer clicks out of the keyboard focus ring.
        e.preventDefault();
        delete el.dataset.turned;
        el.setPointerCapture(e.pointerId);
        dragged.current = false;
        const rect = el.getBoundingClientRect();
        const height = Math.max(1, rect.height);
        const grabRatioY = Math.max(
          0,
          Math.min(1, (e.clientY - rect.top) / height),
        );
        drag.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          width: Math.max(
            1,
            (el.parentElement?.clientWidth ?? 400) / (isSpread ? 2 : 1),
          ),
          height,
          grabRatioY,
          lastX: e.clientX,
          lastTime: e.timeStamp,
          speed: 0,
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        if (
          Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 &&
          !dragged.current
        )
          return;
        dragged.current = true;
        const dt = e.timeStamp - d.lastTime;
        if (dt > 0) {
          const velocity = (1000 * (d.lastX - e.clientX)) / (d.width * dt);
          d.speed += (velocity - d.speed) * (1 - Math.exp(-dt / 24));
          d.lastX = e.clientX;
          d.lastTime = e.timeStamp;
        }
        const distance = Math.max(0, direction * (d.x - e.clientX));
        const verticalBias =
          (d.grabRatioY - 0.5) * 0.28 + (d.y - e.clientY) / d.width;
        // Choose one renderer for the gesture. A page becoming available
        // halfway through a drag should not make the paper jump.
        if (
          d.live !== false &&
          (d.live || distance / d.width > 0.003) &&
          turns.drag(
            next ? 'next' : 'prev',
            distance / d.width,
            verticalBias,
            d.speed,
            d.grabRatioY,
          )
        ) {
          d.live = true;
          e.currentTarget.style.setProperty('--peel', '0');
          return;
        }
        if (distance / d.width > 0.003) d.live = false;
        e.currentTarget.style.setProperty(
          '--peel',
          String(Math.min(4, 0.7 + distance / 64)),
        );
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        drag.current = null;
        e.currentTarget.style.removeProperty('--peel');
        const dx = d.x - e.clientX;
        dragged.current ||= Math.hypot(dx, d.y - e.clientY) >= 6;
        if (!dragged.current) return;
        const progress = (next ? 0 : 1) + dx / d.width;
        const speed = e.timeStamp - d.lastTime < 85 ? d.speed : 0;
        const commit =
          Math.abs(dx) >= Math.abs(d.y - e.clientY) * 0.45 &&
          computeTurnCommitDecision(
            next ? 'next' : 'prev',
            progress,
            speed,
            false,
          );
        if (commit) e.currentTarget.dataset.turned = 'true';
        if (d.live) turns.release(commit, direction * speed);
        else if (commit) onTurn(direction);
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        if (drag.current.live) turns.release(false, 0);
        drag.current = null;
        dragged.current = true;
        e.currentTarget.style.removeProperty('--peel');
      }}
      onPointerLeave={(e) => {
        delete e.currentTarget.dataset.turned;
      }}
      onClick={(e) => {
        if (e.detail !== 0 && dragged.current) return;
        if (e.detail !== 0) e.currentTarget.dataset.turned = 'true';
        onTurn(direction);
      }}
    >
      <span className="epub-folio-corner-peel" aria-hidden="true" />
    </button>
  );
}

export const FolioEpubBookShell = memo(function FolioEpubBookShell({
  turns,
  isSpread,
  title,
  chapter,
  bookmarked,
  canBookmark,
  onBookmark,
  fraction,
  ref,
  lighting,
  darkPaper,
  turnStyle,
  onTurnPage,
  onSelectLighting,
  onToggleDarkPaper,
  onSelectTurnStyle,
}: FolioEpubBookShellProps) {
  const [brightness, setBrightness] = useState(initialBrightness);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(LIGHT_KEY, String(brightness));
      } catch {
        // Keep the current setting for this session.
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [brightness]);
  const [sound, setSound] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [volume, setVolume] = useState(() => {
    try {
      const v = Number(localStorage.getItem(VOLUME_KEY) ?? 52);
      if (v > 0 && v <= 100) return v;
    } catch {
      /* Session only */
    }
    return 52;
  });
  const [paper, setPaper] = useState<DeskPaper>(() => {
    try {
      const stored = localStorage.getItem(PAPER_KEY);
      if (stored === 'thin' || stored === 'coated') return stored;
    } catch {
      /* Session only */
    }
    return 'book';
  });
  const [openMenu, setOpenMenu] = useState<
    'lighting' | 'paper' | 'sound' | null
  >(null);
  const deskPillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (
        deskPillRef.current &&
        !deskPillRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);
  useEffect(() => {
    turns.paper = paper;
    turns.sound.configure(sound ? volume / 100 : 0);
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(SOUND_KEY, sound ? '1' : '0');
        localStorage.setItem(VOLUME_KEY, String(volume));
        localStorage.setItem(PAPER_KEY, paper);
      } catch {
        /* Session only */
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [turns, sound, paper, volume]);
  useEffect(() => () => turns.sound.dispose(), [turns]);
  useImperativeHandle(
    ref,
    () => ({
      turn(dir) {
        turns.sound.simple(turns.paper, dir);
      },
    }),
    [turns],
  );

  const bindingStyle = {
    '--stack-left': `${(isSpread ? 4 + fraction * 22 : 4).toFixed(1)}px`,
    '--stack-right': `${(4 + (1 - fraction) * 22).toFixed(1)}px`,
  } as CSSProperties;

  const lightingLabel =
    lighting === 'lamp'
      ? '暖台灯'
      : lighting === 'daylight'
        ? '日光桌'
        : '深夜桌';
  const paperDescriptions: Record<DeskPaper, string> = {
    thin: '轻柔薄页',
    book: '经典胶版',
    coated: '挺括铜版',
  };

  return (
    <>
      <div className="folio-desk-pen" aria-hidden="true">
        <span />
      </div>
      {brightness < 100 && (
        <div
          aria-hidden="true"
          className="folio-desk-dimmer"
          style={{ opacity: (100 - brightness) / 100 }}
        />
      )}
      {/* Compact grouped studio desk control capsule (Lighting / Paper / Sound) */}
      <div
        ref={deskPillRef}
        className={`epub-folio-desk-pill${openMenu ? ' has-open-menu' : ''}`}
        role="toolbar"
        aria-label="书桌环境控制"
      >
        <button
          type="button"
          className={`folio-pill-trigger${openMenu === 'lighting' ? ' is-open' : ''}`}
          aria-expanded={openMenu === 'lighting'}
          aria-haspopup="dialog"
          title={`书桌光影：${lightingLabel} · 亮度 ${brightness}%`}
          onClick={() =>
            setOpenMenu((prev) => (prev === 'lighting' ? null : 'lighting'))
          }
        >
          <svg
            width="12.5"
            height="12.5"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.85"
            fill="none"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2.5v2.2m0 14.6v2.2M2.5 12h2.2m14.6 0h2.2M5.3 5.3l1.5 1.5m10.4 10.4 1.5 1.5M5.3 18.7l1.5-1.5m10.4-10.4 1.5-1.5" />
          </svg>
          <span>{lightingLabel}</span>
          {brightness < 100 && (
            <em className="folio-pill-meta">{brightness}%</em>
          )}
          <i className="folio-pill-caret" aria-hidden="true">
            ▾
          </i>
        </button>

        <span className="epub-folio-desk-pill-sep" aria-hidden="true" />

        <button
          type="button"
          className={`folio-pill-trigger${openMenu === 'paper' ? ' is-open' : ''}`}
          aria-expanded={openMenu === 'paper'}
          aria-haspopup="dialog"
          title={`纸张与内页：${papers[paper].label} · ${darkPaper ? '暗色护眼' : '实体书纸'}`}
          onClick={() =>
            setOpenMenu((prev) => (prev === 'paper' ? null : 'paper'))
          }
        >
          <svg
            width="12.5"
            height="12.5"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3.2 2.4h6.4l3.2 3.2v8a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V3.4a1 1 0 0 1 1-1Z" />
            <path d="M9.4 2.4v3.4h3.4" />
          </svg>
          <span>{papers[paper].label}</span>
          {darkPaper && <em className="folio-pill-meta">暗</em>}
          <i className="folio-pill-caret" aria-hidden="true">
            ▾
          </i>
        </button>

        <span className="epub-folio-desk-pill-sep" aria-hidden="true" />

        <button
          type="button"
          className={`folio-pill-trigger${openMenu === 'sound' ? ' is-open' : ''}${!sound ? ' is-muted' : ''}`}
          aria-expanded={openMenu === 'sound'}
          aria-haspopup="dialog"
          title={sound ? `翻页音效：${volume}%` : '翻页音效：已静音'}
          onClick={() =>
            setOpenMenu((prev) => (prev === 'sound' ? null : 'sound'))
          }
        >
          <svg
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 9h4l5-4v14l-5-4H3z" />
            <path
              d={
                sound
                  ? 'M16 8.5q3.5 3.5 0 7M19 5.5q6 6.5 0 13'
                  : 'M16 9l6 6m0-6-6 6'
              }
            />
          </svg>
          <em className="folio-pill-meta">{sound ? `${volume}%` : '静音'}</em>
          <i className="folio-pill-caret" aria-hidden="true">
            ▾
          </i>
        </button>

        {openMenu === 'lighting' && (
          <div
            className="folio-desk-popover"
            role="dialog"
            aria-label="书桌光影设置"
          >
            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>书桌场景</span>
              </div>
              <div
                className="folio-pop-grid-3"
                role="group"
                aria-label="书桌光照预设"
              >
                {(
                  [
                    { id: 'lamp', label: '暖台灯', swatch: 'is-lamp' },
                    { id: 'daylight', label: '日光桌', swatch: 'is-daylight' },
                    { id: 'night', label: '深夜桌', swatch: 'is-night' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`folio-pop-card${lighting === item.id ? ' is-active' : ''}`}
                    aria-pressed={lighting === item.id}
                    onClick={() => onSelectLighting(item.id)}
                  >
                    <span
                      className={`folio-pop-swatch ${item.swatch}`}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="folio-pop-divider" aria-hidden="true" />

            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>桌面亮度</span>
                <div className="folio-pop-head-right">
                  {brightness < 100 && (
                    <button
                      type="button"
                      className="folio-pop-reset"
                      onClick={() => setBrightness(100)}
                    >
                      复原
                    </button>
                  )}
                  <em className="folio-pop-val">{brightness}%</em>
                </div>
              </div>
              <input
                type="range"
                className="folio-pop-range"
                aria-label="书桌亮度"
                aria-valuetext={`${brightness}%`}
                min="65"
                max="100"
                value={brightness}
                onChange={(event) =>
                  setBrightness(event.currentTarget.valueAsNumber)
                }
                onDoubleClick={() => setBrightness(100)}
              />
            </div>
          </div>
        )}

        {openMenu === 'paper' && (
          <div
            className="folio-desk-popover"
            role="dialog"
            aria-label="纸张与内页设置"
          >
            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>纸张质感</span>
              </div>
              <div
                className="folio-pop-grid-3"
                role="group"
                aria-label="翻页纸张"
              >
                {(
                  Object.entries(papers) as Array<
                    [DeskPaper, (typeof papers)[DeskPaper]]
                  >
                ).map(([key, preset]) => (
                  <button
                    key={key}
                    type="button"
                    className={`folio-pop-card is-paper${paper === key ? ' is-active' : ''}`}
                    aria-pressed={paper === key}
                    onClick={() => setPaper(key)}
                  >
                    <strong>{preset.label}</strong>
                    <small>{paperDescriptions[key]}</small>
                  </button>
                ))}
              </div>
            </div>

            <div className="folio-pop-divider" aria-hidden="true" />

            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>翻页动效</span>
                <em className="folio-pop-val">
                  {PAGE_TURN_STYLES.find((s) => s.id === turnStyle)?.label}
                </em>
              </div>
              <div
                className="folio-pop-grid-4"
                role="radiogroup"
                aria-label="翻页动效风格"
              >
                {PAGE_TURN_STYLES.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={turnStyle === opt.id}
                    className={`folio-pop-card is-turn-style${turnStyle === opt.id ? ' is-active' : ''}`}
                    title={opt.description}
                    onClick={() => onSelectTurnStyle(opt.id)}
                  >
                    <span>{opt.shortLabel}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="folio-pop-divider" aria-hidden="true" />

            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>内页色调</span>
              </div>
              <div
                className="folio-pop-seg-2"
                role="group"
                aria-label="纸张色调"
              >
                <button
                  type="button"
                  className={!darkPaper ? 'is-active' : ''}
                  aria-pressed={!darkPaper}
                  onClick={() => {
                    if (darkPaper) onToggleDarkPaper();
                  }}
                >
                  <span
                    className="folio-tone-dot is-light"
                    aria-hidden="true"
                  />
                  <span>实体书纸</span>
                </button>
                <button
                  type="button"
                  className={darkPaper ? 'is-active' : ''}
                  aria-pressed={darkPaper}
                  onClick={() => {
                    if (!darkPaper) onToggleDarkPaper();
                  }}
                >
                  <span className="folio-tone-dot is-dark" aria-hidden="true" />
                  <span>暗色护眼</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {openMenu === 'sound' && (
          <div
            className="folio-desk-popover is-compact"
            role="dialog"
            aria-label="翻页音效设置"
          >
            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>翻页声效</span>
                <button
                  type="button"
                  className={`folio-pop-switch${sound ? ' is-on' : ''}`}
                  role="switch"
                  aria-checked={sound}
                  onClick={() => setSound((v) => !v)}
                >
                  <span className="folio-pop-switch-thumb" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="folio-pop-divider" aria-hidden="true" />

            <div className="folio-pop-section">
              <div className="folio-pop-head">
                <span>音量大小</span>
                <div className="folio-pop-head-right">
                  {sound && volume !== 52 && (
                    <button
                      type="button"
                      className="folio-pop-reset"
                      onClick={() => {
                        setSound(true);
                        setVolume(52);
                      }}
                    >
                      默认
                    </button>
                  )}
                  <em className="folio-pop-val">{sound ? volume : 0}%</em>
                </div>
              </div>
              <input
                type="range"
                className="folio-pop-range"
                aria-label="翻页音量"
                aria-valuetext={`${sound ? volume : 0}%`}
                min="0"
                max="100"
                value={sound ? volume : 0}
                onChange={(event) => {
                  const v = event.currentTarget.valueAsNumber;
                  if (v > 0) setVolume(v);
                  setSound(v > 0);
                }}
                onDoubleClick={() => {
                  setSound(true);
                  setVolume(52);
                }}
              />
            </div>
          </div>
        )}
      </div>
      <div className="folio-board-bed" aria-hidden="true" style={bindingStyle}>
        <div className="folio-board" />
      </div>
      <div
        className="epub-folio-desk-overlay"
        data-spread={isSpread}
        data-fraction={fraction}
        data-dark-paper={darkPaper}
        style={bindingStyle}
      >
        <div className="folio-bookbinding" aria-hidden="true">
          <Binding fraction={fraction} isSpread={isSpread} />
        </div>
        <div className="folio-running-head" aria-hidden="true">
          {isSpread && (
            <div>
              <span>{title}</span>
            </div>
          )}
          <div>
            <span>{chapter || title}</span>
          </div>
        </div>
        <button
          className="folio-desk-ribbon"
          type="button"
          aria-label="当前页书签"
          aria-pressed={bookmarked}
          disabled={!canBookmark}
          title={bookmarked ? '移除本页书签' : '添加本页书签'}
          onClick={() => onBookmark()}
        >
          <span aria-hidden="true" />
        </button>
        {onTurnPage && (
          <>
            <PageCorner
              turns={turns}
              next={false}
              isSpread={isSpread}
              turnStyle={turnStyle}
              onTurn={onTurnPage}
            />
            <PageCorner
              turns={turns}
              next
              isSpread={isSpread}
              turnStyle={turnStyle}
              onTurn={onTurnPage}
            />
          </>
        )}
      </div>
    </>
  );
});
