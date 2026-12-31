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
import { computeTurnCommitDecision } from './turn-gesture';
import type { FolioLightingPreset } from './folio-page-shader';

const TURN_SOUND = new URL('./paper-turn.wav', import.meta.url).href;
const SOUND_KEY = 'seamind:epub:folio-sound';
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
  /** Optional handler wired to bottom-left/bottom-right interactive corner curls. */
  onTurnPage?: (direction: 1 | -1) => void;
  onSelectLighting: (next: FolioLightingPreset) => void;
  onToggleDarkPaper: () => void;
}

/**
 * Generates curved gull-wing SVG Bézier contour paths for the top or bottom edge
 * of an open hardcover book, dipping into the central spine V-notch and arching
 * gracefully over the inner third of each open page.
 */
export function buildCurvedBookEdgePaths(
  edge: 'top' | 'bottom',
  fraction: number,
): {
  paperFillPath: string;
  strataPaths: string[];
  spineShadowPath: string;
} {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  // Local 1000 x 32 edge, mirrored across the fold. More accumulated leaves
  // lift that page towards the viewer and reveal a deeper fore-edge.
  const top = edge === 'top';
  const left = top ? 17 - 10 * f : 22 - 14 * f;
  const right = top ? 7 + 10 * f : 8 + 14 * f;
  const fold = top ? 27.5 : 5.5;
  const profile = (depth: number) => {
    const l = left + (29 - left) * depth;
    const r = right + (29 - right) * depth;
    const h = fold + (20 - fold) * depth;
    const arch = top ? -6 : -4;
    return `M 0 ${l} C 180 ${l - 1} 340 ${l + 4} 435 ${l + arch}
      Q 486 ${l + arch - 2} 500 ${h}
      Q 516 ${r + arch - 2} 565 ${r + arch}
      C 670 ${r + 3} 840 ${r - 2} 1000 ${r}`;
  };
  const y = top ? 32 : 0;
  const surface = profile(0);
  return {
    paperFillPath: `${surface} V ${y} H 0 Z`,
    strataPaths: Array.from({ length: 9 }, (_, i) => profile((i + 1) / 10)),
    spineShadowPath: surface,
  };
}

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
        className="folio-page-light"
        style={isSpread ? { clipPath: `url(#${uid})` } : undefined}
      />
    </>
  );
});

function PageCorner({
  next,
  isSpread,
  onTurn,
}: {
  next: boolean;
  isSpread: boolean;
  onTurn: (direction: 1 | -1) => void;
}) {
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    width: number;
    lastX: number;
    lastTime: number;
    speed: number;
  } | null>(null);
  const dragged = useRef(false);
  const direction = next ? 1 : -1;
  const action = next ? '翻到下一页' : '翻到上一页';
  return (
    <button
      type="button"
      className={`epub-folio-corner-curl is-${next ? 'next' : 'prev'}`}
      aria-label={action}
      title={`点击或向书内拖动${action}（${next ? '→' : '←'}）`}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        dragged.current = false;
        drag.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          width: Math.max(
            1,
            (el.parentElement?.clientWidth ?? 400) / (isSpread ? 2 : 1),
          ),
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
          d.speed = (1000 * (d.lastX - e.clientX)) / (d.width * dt);
          d.lastX = e.clientX;
          d.lastTime = e.timeStamp;
        }
        const distance = Math.max(0, direction * (d.x - e.clientX));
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
        if (!dragged.current || Math.abs(dx) < Math.abs(d.y - e.clientY) * 0.5)
          return;
        const progress = (next ? 0 : 1) + dx / d.width;
        const speed = e.timeStamp - d.lastTime < 85 ? d.speed : 0;
        if (
          computeTurnCommitDecision(
            next ? 'next' : 'prev',
            progress,
            speed,
            false,
          )
        ) {
          onTurn(direction);
        }
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        drag.current = null;
        dragged.current = true;
        e.currentTarget.style.removeProperty('--peel');
      }}
      onClick={(e) => {
        if (e.detail === 0 || !dragged.current) onTurn(direction);
      }}
    >
      <span className="epub-folio-corner-peel" aria-hidden="true" />
    </button>
  );
}

export const FolioEpubBookShell = memo(function FolioEpubBookShell({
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
  onTurnPage,
  onSelectLighting,
  onToggleDarkPaper,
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
  const audio = useRef<HTMLAudioElement>(null);
  const sequence = useRef(0);
  useImperativeHandle(
    ref,
    () => ({
      turn(dir) {
        const nonce = ++sequence.current;
        const player = audio.current;
        if (!player || !sound) return;
        player.volume = 0.52;
        player.playbackRate = (dir === 'next' ? 1 : 0.94) + (nonce % 3) * 0.025;
        player.currentTime = 0;
        // Autoplay restrictions or missing audio devices must never block reading.
        void player.play().catch(() => {});
      },
    }),
    [sound],
  );

  const bindingStyle = {
    '--stack-left': `${(isSpread ? 4 + fraction * 22 : 4).toFixed(1)}px`,
    '--stack-right': `${(4 + (1 - fraction) * 22).toFixed(1)}px`,
  } as CSSProperties;

  return (
    <>
      {sound && <audio hidden preload="auto" ref={audio} src={TURN_SOUND} />}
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
      {/* Studio desk lighting bar positioned cleanly in top desk margin above the book */}
      <div
        className="epub-folio-desk-pill"
        role="group"
        aria-label="书桌光照与纸张"
      >
        {(['lamp', 'daylight', 'night'] as const).map((preset) => (
          <button
            key={preset}
            type="button"
            className={lighting === preset ? 'is-active' : ''}
            aria-pressed={lighting === preset}
            onClick={() => onSelectLighting(preset)}
          >
            {preset === 'lamp'
              ? '暖台灯'
              : preset === 'daylight'
                ? '日光桌'
                : '深夜桌'}
          </button>
        ))}
        <label
          className="folio-brightness"
          title={`书桌亮度 ${brightness}% · 双击恢复`}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.8"
            fill="none"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4L19 5" />
          </svg>
          <input
            type="range"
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
        </label>
        <span className="epub-folio-desk-pill-sep" aria-hidden="true" />
        <button
          type="button"
          className={darkPaper ? 'is-active' : ''}
          aria-pressed={darkPaper}
          title={
            darkPaper
              ? '切回真实实体书纸张'
              : '切换为深色护眼内页（保留实体书壳）'
          }
          onClick={onToggleDarkPaper}
        >
          {darkPaper ? '实体纸' : '暗色纸'}
        </button>
        <span className="epub-folio-desk-pill-sep" aria-hidden="true" />
        <button
          type="button"
          className={sound ? 'is-active' : ''}
          aria-label="翻页声"
          aria-pressed={sound}
          title={sound ? '关闭翻页声' : '开启翻页声'}
          onClick={() => {
            if (sound) audio.current?.pause();
            setSound(!sound);
            try {
              localStorage.setItem(SOUND_KEY, sound ? '0' : '1');
            } catch {
              /* Session only */
            }
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 9h4l5-4v14l-5-4H3z" />
            <path
              d={sound ? 'M16 8q4 4 0 8M19 5q7 7 0 14' : 'M16 9l6 6m0-6-6 6'}
            />
          </svg>
        </button>
      </div>
      <div className="folio-board-bed" aria-hidden="true" style={bindingStyle}>
        <div className="folio-board" />
      </div>
      <div
        className="epub-folio-desk-overlay"
        data-spread={isSpread}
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
            <PageCorner next={false} isSpread={isSpread} onTurn={onTurnPage} />
            <PageCorner next isSpread={isSpread} onTurn={onTurnPage} />
          </>
        )}
      </div>
    </>
  );
});
