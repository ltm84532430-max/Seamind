import { useId, type CSSProperties } from 'react';
import type { FolioLightingPreset } from './folio-page-shader';

export interface FolioEpubBookShellProps {
  /** Whether the reader is currently displaying a wide 2-column open spread. */
  isSpread: boolean;
  /** Reading progress fraction in [0, 1] — drives dynamic left/right paper stack curves. */
  fraction: number;
  /** Hardcover cloth primary hex color sampled from the book cover. */
  clothHex: string;
  /** Deeper cloth shade for spine trough & beveled cover edge. */
  clothDeepHex: string;
  /** Active studio desk lighting mood. */
  lighting: FolioLightingPreset;
  /** Whether user explicitly requested dark pages instead of real physical paper. */
  darkPaper: boolean;
  /** Active page turn pulse for 3D hinged sheet flip feedback. */
  turnPulse: { dir: 'next' | 'prev'; nonce: number } | null;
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
  const w = 1000;
  const mid = 500;
  // Slightly asymmetric arch amplitude reflecting heavier paper stack on each side
  const leftArch = 6.5 + f * 5.2;
  const rightArch = 6.5 + (1 - f) * 5.2;

  if (edge === 'top') {
    // ViewBox: 0 0 1000 32. y=32 meets the open page; y=0 is the outer cloth board top edge.
    const yOuterL = 13.5 - f * 2.2;
    const yOuterR = 13.5 - (1 - f) * 2.2;
    const yNotch = 27.5;
    const yCrestL = yOuterL - leftArch * 0.48;
    const yCrestR = yOuterR - rightArch * 0.48;

    const topProfile = `M 0 ${yOuterL.toFixed(1)} C 130 ${(yOuterL - 1.4).toFixed(1)}, 315 ${yCrestL.toFixed(1)}, 442 ${(yCrestL + 3.2).toFixed(1)} C 474 ${(yCrestL + 7.2).toFixed(1)}, 490 ${(yNotch - 2.4).toFixed(1)}, ${mid} ${yNotch.toFixed(1)} C 510 ${(yNotch - 2.4).toFixed(1)}, 526 ${(yCrestR + 7.2).toFixed(1)}, 558 ${(yCrestR + 3.2).toFixed(1)} C 685 ${yCrestR.toFixed(1)}, 870 ${(yOuterR - 1.4).toFixed(1)}, ${w} ${yOuterR.toFixed(1)}`;
    const paperFillPath = `${topProfile} L ${w} 32 L 0 32 Z`;

    const strataPaths: string[] = [];
    const layers = 5;
    for (let i = 1; i <= layers; i += 1) {
      const k = i / (layers + 1);
      const dyL = 3.2 + k * 6.8;
      const dyR = 3.2 + k * 6.8;
      const yL = Math.max(4, yOuterL - dyL * 0.55);
      const yR = Math.max(4, yOuterR - dyR * 0.55);
      const yNL = Math.max(12, yNotch - k * 8.5);
      strataPaths.push(
        `M ${(k * 4).toFixed(1)} ${yL.toFixed(1)} C 145 ${(yL - 1.2).toFixed(1)}, 320 ${(yCrestL - k * 2.2).toFixed(1)}, 445 ${(yCrestL + 1.8 - k * 2.0).toFixed(1)} C 475 ${(yCrestL + 5.2 - k * 2.5).toFixed(1)}, 490 ${(yNL - 1.5).toFixed(1)}, ${mid} ${yNL.toFixed(1)} C 510 ${(yNL - 1.5).toFixed(1)}, 525 ${(yCrestR + 5.2 - k * 2.5).toFixed(1)}, 555 ${(yCrestR + 1.8 - k * 2.0).toFixed(1)} C 680 ${(yCrestR - k * 2.2).toFixed(1)}, 855 ${(yR - 1.2).toFixed(1)}, ${(w - k * 4).toFixed(1)} ${yR.toFixed(1)}`,
      );
    }

    const spineShadowPath = `M 446 32 C 475 29, 490 26, ${mid} ${yNotch.toFixed(1)} C 510 26, 525 29, 554 32 Z`;
    return { paperFillPath, strataPaths, spineShadowPath };
  }

  // Bottom edge — ViewBox: 0 0 1000 32. y=0 meets the open page; y=32 is the outer cloth board bottom edge.
  const yOuterL = 17.5 + f * 2.4;
  const yOuterR = 17.5 + (1 - f) * 2.4;
  const yNotch = 5.5;
  const yCrestL = yOuterL + leftArch * 0.45;
  const yCrestR = yOuterR + rightArch * 0.45;

  const botProfile = `M 0 ${yOuterL.toFixed(1)} C 130 ${(yOuterL + 1.4).toFixed(1)}, 315 ${yCrestL.toFixed(1)}, 442 ${(yCrestL - 3.0).toFixed(1)} C 474 ${(yCrestL - 7.0).toFixed(1)}, 490 ${(yNotch + 2.6).toFixed(1)}, ${mid} ${yNotch.toFixed(1)} C 510 ${(yNotch + 2.6).toFixed(1)}, 526 ${(yCrestR - 7.0).toFixed(1)}, 558 ${(yCrestR - 3.0).toFixed(1)} C 685 ${yCrestR.toFixed(1)}, 870 ${(yOuterR + 1.4).toFixed(1)}, ${w} ${yOuterR.toFixed(1)}`;
  const paperFillPath = `M 0 0 L ${w} 0 L ${w} ${yOuterR.toFixed(1)} C 870 ${(yOuterR + 1.4).toFixed(1)}, 685 ${yCrestR.toFixed(1)}, 558 ${(yCrestR - 3.0).toFixed(1)} C 526 ${(yCrestR - 7.0).toFixed(1)}, 510 ${(yNotch + 2.6).toFixed(1)}, ${mid} ${yNotch.toFixed(1)} C 490 ${(yNotch + 2.6).toFixed(1)}, 474 ${(yCrestL - 7.0).toFixed(1)}, 442 ${(yCrestL - 3.0).toFixed(1)} C 315 ${yCrestL.toFixed(1)}, 130 ${(yOuterL + 1.4).toFixed(1)}, 0 ${yOuterL.toFixed(1)} Z`;

  const strataPaths: string[] = [];
  const layers = 6;
  for (let i = 1; i <= layers; i += 1) {
    const k = i / (layers + 1);
    const yL = Math.min(28.5, yOuterL + k * 6.8);
    const yR = Math.min(28.5, yOuterR + k * 6.8);
    const yNL = Math.min(22, yNotch + k * 9.5);
    strataPaths.push(
      `M ${(k * 3).toFixed(1)} ${yL.toFixed(1)} C 145 ${(yL + 1.2).toFixed(1)}, 320 ${Math.min(29, yCrestL + k * 3.4).toFixed(1)}, 445 ${(yCrestL - 1.5 + k * 2.8).toFixed(1)} C 475 ${(yCrestL - 5.2 + k * 3.2).toFixed(1)}, 490 ${(yNL + 1.4).toFixed(1)}, ${mid} ${yNL.toFixed(1)} C 510 ${(yNL + 1.4).toFixed(1)}, 525 ${(yCrestR - 5.2 + k * 3.2).toFixed(1)}, 555 ${(yCrestR - 1.5 + k * 2.8).toFixed(1)} C 680 ${Math.min(29, yCrestR + k * 3.4).toFixed(1)}, 855 ${(yR + 1.2).toFixed(1)}, ${(w - k * 3).toFixed(1)} ${yR.toFixed(1)}`,
    );
  }
  const spineShadowPath = `${botProfile}`;
  return { paperFillPath, strataPaths, spineShadowPath };
}

export function FolioEpubBookShell({
  isSpread,
  fraction,
  clothHex,
  clothDeepHex,
  lighting,
  darkPaper,
  turnPulse,
  onTurnPage,
  onSelectLighting,
  onToggleDarkPaper,
}: FolioEpubBookShellProps) {
  const uid = useId().replace(/:/g, '');
  const topGeo = buildCurvedBookEdgePaths('top', fraction);
  const botGeo = buildCurvedBookEdgePaths('bottom', fraction);

  const paperTone = darkPaper
    ? lighting === 'night'
      ? '#1c1b18'
      : '#23211d'
    : lighting === 'daylight'
      ? '#f6f3eb'
      : lighting === 'night'
        ? '#d6c8ae'
        : '#ece0c9';

  const paperEdgeShade = darkPaper
    ? '#3a352c'
    : lighting === 'daylight'
      ? '#ded9ce'
      : lighting === 'night'
        ? '#ab9b80'
        : '#cbbba0';

  const paperEdgeLine = darkPaper
    ? 'rgba(18, 15, 11, 0.52)'
    : lighting === 'daylight'
      ? 'rgba(72, 76, 82, 0.22)'
      : 'rgba(68, 52, 34, 0.28)';

  const headbandCream = darkPaper ? '#c6baa4' : '#efe3c8';

  return (
    <>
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
      </div>

      {/* Physical optical lighting, curved gull-wing top/bottom edges & braided headbands */}
      <div
        className="epub-folio-desk-overlay"
        data-spread={isSpread ? 'true' : 'false'}
        data-dark-paper={darkPaper ? 'true' : 'false'}
        data-turn={turnPulse?.dir}
        aria-hidden="true"
      >
        {/* Sculpted top curved page silhouette & tucked braided silk headband */}
        {isSpread && (
          <svg
            className="epub-folio-edge-svg is-top"
            viewBox="0 0 1000 32"
            preserveAspectRatio="none"
          >
            <defs>
              <pattern
                id={`hb-top-${uid}`}
                width="10"
                height="10"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(28)"
              >
                <rect width="5" height="10" fill={clothHex} />
                <rect x="5" width="5" height="10" fill={headbandCream} />
                <rect
                  x="1.5"
                  width="1.5"
                  height="10"
                  fill="rgba(255,255,255,0.22)"
                />
              </pattern>
              <linearGradient
                id={`top-paper-grad-${uid}`}
                x1="0"
                y1="0"
                x2="1"
                y2="0"
              >
                <stop offset="0%" stopColor={paperTone} />
                <stop offset="44%" stopColor={paperTone} />
                <stop offset="49.5%" stopColor={paperEdgeShade} />
                <stop offset="50.5%" stopColor={paperEdgeShade} />
                <stop offset="57%" stopColor={paperTone} />
                <stop offset="100%" stopColor={paperTone} />
              </linearGradient>
              <linearGradient
                id={`top-strata-bg-${uid}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={clothDeepHex} stopOpacity="0.88" />
                <stop
                  offset="45%"
                  stopColor={paperEdgeShade}
                  stopOpacity="0.96"
                />
                <stop
                  offset="100%"
                  stopColor={paperEdgeShade}
                  stopOpacity="1"
                />
              </linearGradient>
            </defs>

            {/* Stacked upper curved paper-edge deck visible above the top page */}
            <path
              d="M 0 5 L 474 5 Q 500 15, 526 5 L 1000 5 L 1000 32 L 0 32 Z"
              fill={`url(#top-strata-bg-${uid})`}
              opacity="0.88"
            />
            {topGeo.strataPaths.map((d, idx) => (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke={paperEdgeLine}
                strokeWidth="0.85"
              />
            ))}

            {/* Recessed dark hollow + curved braided silk headband inside the top V-notch */}
            <path
              d="M 468 5 Q 500 3, 532 5 L 536 28 Q 500 25, 464 28 Z"
              fill="#19130e"
              opacity="0.9"
            />
            <path
              d="M 472 22 Q 500 13, 528 22 L 526 13 Q 500 6, 474 13 Z"
              fill={`url(#hb-top-${uid})`}
              stroke="rgba(18,12,6,0.52)"
              strokeWidth="0.9"
            />
            <path
              d="M 475 14 Q 500 7.5, 525 14"
              fill="none"
              stroke="rgba(255,250,238,0.38)"
              strokeWidth="1.2"
            />

            {/* Curved top silhouette of the open reading page itself (frontmost) */}
            <path
              d={topGeo.paperFillPath}
              fill={`url(#top-paper-grad-${uid})`}
            />
            {/* Crisp paper-edge highlight along top curved rim */}
            <path
              d={topGeo.paperFillPath.split(' L 1000 32')[0]}
              fill="none"
              stroke="rgba(255,252,244,0.42)"
              strokeWidth="1"
            />
            {/* Soft spine trough shadow dipping down from top notch */}
            <path d={topGeo.spineShadowPath} fill="rgba(24, 16, 8, 0.22)" />
          </svg>
        )}

        {/* Asymmetric real-world tungsten desk-lamp illumination & gutter AO across open spread */}
        <div className="epub-folio-optical-field" />

        {/* Subtle tactile uncoated cotton/book-paper fiber grain */}
        <svg className="epub-folio-paper-grain" aria-hidden="true">
          <filter id={`paper-grain-${uid}`}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.72"
              numOctaves="3"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect
            width="100%"
            height="100%"
            filter={`url(#paper-grain-${uid})`}
          />
        </svg>

        {/* Sculpted bottom curved page silhouette, stacked curved sheets & braided tailband */}
        {isSpread && (
          <svg
            className="epub-folio-edge-svg is-bottom"
            viewBox="0 0 1000 32"
            preserveAspectRatio="none"
          >
            <defs>
              <pattern
                id={`hb-bot-${uid}`}
                width="10"
                height="10"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(-28)"
              >
                <rect width="5" height="10" fill={clothHex} />
                <rect x="5" width="5" height="10" fill={headbandCream} />
                <rect
                  x="1.5"
                  width="1.5"
                  height="10"
                  fill="rgba(255,255,255,0.22)"
                />
              </pattern>
              <linearGradient
                id={`bot-paper-grad-${uid}`}
                x1="0"
                y1="0"
                x2="1"
                y2="0"
              >
                <stop offset="0%" stopColor={paperTone} />
                <stop offset="44%" stopColor={paperTone} />
                <stop offset="49.5%" stopColor={paperEdgeShade} />
                <stop offset="50.5%" stopColor={paperEdgeShade} />
                <stop offset="57%" stopColor={paperTone} />
                <stop offset="100%" stopColor={paperTone} />
              </linearGradient>
              <linearGradient
                id={`bot-deck-grad-${uid}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={paperEdgeShade} />
                <stop offset="72%" stopColor={paperEdgeShade} />
                <stop offset="100%" stopColor="#6c5e4c" stopOpacity="0.92" />
              </linearGradient>
            </defs>

            {/* Stacked lower curved paper-block thickness beneath the bottom page curve */}
            <path
              d="M 0 0 L 1000 0 L 1000 29 C 860 30, 680 31, 554 27 C 524 24, 510 19, 500 18 C 490 19, 476 24, 446 27 C 320 31, 140 30, 0 29 Z"
              fill={`url(#bot-deck-grad-${uid})`}
            />

            {/* Individual curved sheet strata along the thick bottom edge */}
            {botGeo.strataPaths.map((d, idx) => (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke={paperEdgeLine}
                strokeWidth="0.85"
              />
            ))}

            {/* Recessed spine hollow + arched braided silk tailband seated cleanly inside the bottom notch */}
            <path
              d="M 466 6 Q 500 3, 534 6 L 538 30 Q 500 32, 462 30 Z"
              fill="#19130e"
              opacity="0.9"
            />
            <path
              d="M 472 24 Q 500 16, 528 24 L 526 15 Q 500 8, 474 15 Z"
              fill={`url(#hb-bot-${uid})`}
              stroke="rgba(18,12,6,0.52)"
              strokeWidth="0.9"
            />
            <path
              d="M 475 16 Q 500 9.5, 525 16"
              fill="none"
              stroke="rgba(255,248,234,0.38)"
              strokeWidth="1.2"
            />

            {/* Curved bottom silhouette of the open reading page itself (frontmost) */}
            <path
              d={botGeo.paperFillPath}
              fill={`url(#bot-paper-grad-${uid})`}
            />
            {/* Crisp shaded bottom page rim casting micro-shadow onto the stack below */}
            <path
              d={botGeo.spineShadowPath}
              fill="none"
              stroke="rgba(34, 24, 14, 0.28)"
              strokeWidth="1.15"
            />
          </svg>
        )}

        {/* True 3D hinged double-sided paper sheet flip + two-stage cast shadow */}
        {turnPulse && (
          <div
            key={turnPulse.nonce}
            className={`epub-folio-turn-stage is-${turnPulse.dir}`}
            aria-hidden="true"
          >
            <div className="epub-folio-turn-shadow-under" />
            <div
              className="epub-folio-turn-leaf"
              style={
                {
                  '--turn-paper': paperTone,
                  '--turn-paper-back': paperEdgeShade,
                } as CSSProperties
              }
            >
              <div className="epub-folio-turn-face is-front" />
              <div className="epub-folio-turn-face is-back" />
            </div>
            <div className="epub-folio-desk-turn-sweep" />
          </div>
        )}

        {/* Interactive bottom-corner dog-ear peel hotspots (zero interference with reading text!) */}
        {onTurnPage && (
          <>
            <button
              type="button"
              className="epub-folio-corner-curl is-prev"
              aria-label="翻到上一页"
              title="点击翻到上一页（←）"
              onClick={() => onTurnPage(-1)}
            >
              <span className="epub-folio-corner-peel" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="epub-folio-corner-curl is-next"
              aria-label="翻到下一页"
              title="点击翻到下一页（→）"
              onClick={() => onTurnPage(1)}
            >
              <span className="epub-folio-corner-peel" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </>
  );
}
