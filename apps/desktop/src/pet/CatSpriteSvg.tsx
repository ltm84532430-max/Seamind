import { memo } from 'react';
import type { CatBehaviorState, CatSkinId } from './cat-pet-types';

interface CatPalette {
  coat: string;
  coatShade: string;
  coatHighlight: string;
  belly: string;
  innerEar: string;
  outline: string;
  eyeIris: string;
  eyePupil: string;
  nose: string;
  collar: string;
  stripes?: string;
  isSketch?: boolean;
}

const SKIN_PALETTES: Record<CatSkinId, CatPalette> = {
  obsidian: {
    coat: '#242a35',
    coatShade: '#171c24',
    coatHighlight: '#3d4657',
    belly: '#323a49',
    innerEar: '#df8f9f',
    outline: '#0d1016',
    eyeIris: '#f6bc48',
    eyePupil: '#12151b',
    nose: '#e99ba9',
    collar: '#3b82f6',
  },
  tuxedo: {
    coat: '#202630',
    coatShade: '#141820',
    coatHighlight: '#364050',
    belly: '#f6f4ee',
    innerEar: '#e69ba9',
    outline: '#0f1319',
    eyeIris: '#3cc48b',
    eyePupil: '#11141a',
    nose: '#ef9ca9',
    collar: '#e0694b',
  },
  ginger: {
    coat: '#e6964d',
    coatShade: '#c6732d',
    coatHighlight: '#f6bc82',
    belly: '#fcedd8',
    innerEar: '#f2b1ac',
    outline: '#734018',
    eyeIris: '#64aa5a',
    eyePupil: '#1d1814',
    nose: '#e68486',
    collar: '#2563eb',
    stripes: '#b8601e',
  },
  sketch: {
    coat: 'var(--cat-sketch-fill, #f8fafc)',
    coatShade: 'var(--cat-sketch-shade, #e8edf3)',
    coatHighlight: 'var(--cat-sketch-fill, #ffffff)',
    belly: 'var(--cat-sketch-fill, #ffffff)',
    innerEar: 'var(--cat-sketch-ear, #dfa2ad)',
    outline: 'var(--cat-sketch-ink, #1e293b)',
    eyeIris: 'var(--cat-sketch-iris, #2563eb)',
    eyePupil: 'var(--cat-sketch-ink, #0f172a)',
    nose: 'var(--cat-sketch-ink, #1e293b)',
    collar: 'var(--cat-accent, #2563eb)',
    isSketch: true,
  },
};

export interface CatSpriteSvgProps {
  skin: CatSkinId;
  behavior: CatBehaviorState;
  eyeX: number;
  eyeY: number;
  blinking: boolean;
  /** Render scale factor (0.70 mini default, 0.84 compact, 1.0 classic) */
  sizeScale?: number;
}

/**
 * Chibi high-definition layered vector cat sprite ("哈吉米", 120×100 coordinate space).
 * Optical outline weight & 2-head chibi proportions stay crisp even at 48×40px mini size.
 * Facing right (+1) by default; parent mirrors via scaleX(-1) when facing left.
 */
export const CatSpriteSvg = memo(function CatSpriteSvg({
  skin,
  behavior,
  eyeX,
  eyeY,
  blinking,
  sizeScale = 0.7,
}: CatSpriteSvgProps) {
  const p = SKIN_PALETTES[skin];
  const width = Math.round(68 * sizeScale);
  const height = Math.round(56 * sizeScale);
  const pawFill = skin === 'tuxedo' ? p.belly : p.coat;
  const pawHighlight = skin === 'tuxedo' ? p.belly : p.coatHighlight;
  const strokeW = p.isSketch ? 2.6 : 2.5;

  const isSleep = behavior === 'sleep';
  const isLoaf = behavior === 'loaf';
  const isStretch = behavior === 'stretch';
  const isYawn = behavior === 'yawn';
  const isHeadTilt = behavior === 'head_tilt';
  const isPounce = behavior === 'pounce_stalk';
  const isKnead = behavior === 'knead';
  const isChaseTail = behavior === 'chase_tail';
  const isPetted = behavior === 'petted';
  const isBlocked = behavior === 'blocked';
  const isCrouch = behavior === 'crouch';
  const isAir = behavior === 'jump' || behavior === 'fall';
  const isHeld = behavior === 'held';
  const isWalk = behavior === 'walk';
  const isGroom = behavior === 'groom';
  const isWorking = behavior === 'working';
  const isAlert = behavior === 'alert';

  const eyesClosed =
    isSleep || isPetted || isYawn || isStretch || isKnead || blinking;

  // 1. Compact Sleeping Crescent Ball Pose
  if (isSleep) {
    return (
      <svg
        className="cat-svg is-sleep"
        viewBox="0 0 120 100"
        width={width}
        height={height}
        aria-hidden="true"
      >
        <g className="cat-sleep-breath">
          {/* Plush curled tail */}
          <path
            d="M 27 86 C 12 83, 13 66, 28 65 C 40 64, 44 75, 58 80"
            fill="none"
            stroke={p.outline}
            strokeWidth="12.5"
            strokeLinecap="round"
          />
          <path
            d="M 27 86 C 12 83, 13 66, 28 65 C 40 64, 44 75, 58 80"
            fill="none"
            stroke={p.coat}
            strokeWidth="7.5"
            strokeLinecap="round"
          />
          {/* Rounded sleeping body loaf */}
          <ellipse
            cx="57"
            cy="74"
            rx="33"
            ry="19"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
          />
          {p.stripes && (
            <g
              stroke={p.stripes}
              strokeWidth="2.8"
              strokeLinecap="round"
              opacity="0.65"
            >
              <path d="M 41 59 C 45 64, 45 69, 43 74" fill="none" />
              <path d="M 53 56 C 57 62, 57 68, 55 73" fill="none" />
              <path d="M 65 58 C 68 63, 68 68, 66 73" fill="none" />
            </g>
          )}
          {/* Tucked sleeping chibi head */}
          <g transform="translate(80, 68)">
            <path
              d="M -16 -9 L -18 -24 L -4 -15 Z"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d="M 4 -15 L 16 -24 L 17 -9 Z"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path d="M -14 -12 L -15 -20 L -6 -14 Z" fill={p.innerEar} />
            <path d="M 6 -14 L 13 -20 L 14 -12 Z" fill={p.innerEar} />
            <ellipse
              cx="0"
              cy="0"
              rx="20.5"
              ry="16"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            {skin === 'tuxedo' && (
              <ellipse cx="4" cy="7.5" rx="11" ry="6.5" fill={p.belly} />
            )}
            <path
              d="M -10 1 Q -5.5 5 -1 1"
              fill="none"
              stroke={p.isSketch ? p.outline : p.eyeIris}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M 5 1 Q 9.5 5 14 1"
              fill="none"
              stroke={p.isSketch ? p.outline : p.eyeIris}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="2" cy="5.5" r="1.9" fill={p.nose} />
          </g>
          <ellipse
            cx="74"
            cy="88"
            rx="8.5"
            ry="4.5"
            fill={pawHighlight}
            stroke={p.outline}
            strokeWidth={strokeW}
          />
        </g>
        <g className="cat-sleep-zzz" fill="var(--cat-accent, #2563eb)">
          <text x="97" y="40" fontSize="10" fontWeight="700">
            z
          </text>
          <text x="105" y="29" fontSize="12" fontWeight="700" opacity="0.82">
            Z
          </text>
        </g>
      </svg>
    );
  }

  // 2. Ultra-Compact Cat Loaf Pose ("揣手面包卷" — minimal vertical profile while user types)
  if (isLoaf) {
    return (
      <svg
        className="cat-svg is-loaf"
        viewBox="0 0 120 100"
        width={width}
        height={height}
        aria-hidden="true"
      >
        {/* Gentle low curled tail tip */}
        <g className="cat-tail-group is-loaf-tail">
          <path
            d="M 28 84 C 15 84, 14 71, 24 68"
            fill="none"
            stroke={p.outline}
            strokeWidth="10.5"
            strokeLinecap="round"
          />
          <path
            d="M 28 84 C 15 84, 14 71, 24 68"
            fill="none"
            stroke={p.coat}
            strokeWidth="6"
            strokeLinecap="round"
          />
        </g>
        <g className="cat-idle-breath">
          {/* Cozy low loaf silhouette */}
          <path
            d="M 26 84 C 24 64, 42 56, 66 56 C 85 56, 94 66, 94 82 C 94 90, 82 92, 58 92 C 36 92, 26 90, 26 84 Z"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <ellipse
            cx="72"
            cy="83"
            rx="14"
            ry="7.5"
            fill={p.belly}
            opacity={skin === 'tuxedo' || skin === 'ginger' ? 0.95 : 0.48}
          />
          {p.stripes && (
            <g
              stroke={p.stripes}
              strokeWidth="2.6"
              strokeLinecap="round"
              opacity="0.62"
            >
              <path d="M 42 59 C 45 64, 45 69, 43 74" fill="none" />
              <path d="M 53 57 C 56 63, 56 68, 54 73" fill="none" />
              <path d="M 64 58 C 66 63, 66 68, 64 72" fill="none" />
            </g>
          )}
          {/* Tucked little paws tucked under chest */}
          <ellipse
            cx="68"
            cy="90"
            rx="7"
            ry="3.6"
            fill={pawHighlight}
            stroke={p.outline}
            strokeWidth="2.1"
          />
          <ellipse
            cx="82"
            cy="90"
            rx="7"
            ry="3.6"
            fill={pawHighlight}
            stroke={p.outline}
            strokeWidth="2.1"
          />
          {/* Collar + tiny bell */}
          <path
            d="M 68 65 Q 80 71 90 66"
            fill="none"
            stroke={p.collar}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <circle
            cx="81"
            cy="70"
            r="2.9"
            fill="#f7d16c"
            stroke={p.outline}
            strokeWidth="1.2"
          />
          {/* Calm nestled chibi head */}
          <g className="cat-head-group" transform="translate(82, 54)">
            <g className="cat-ear-left">
              <path
                d="M -16 -9 L -18 -25 L -4 -16 Z"
                fill={p.coat}
                stroke={p.outline}
                strokeWidth={strokeW}
                strokeLinejoin="round"
              />
              <path d="M -14 -12 L -15 -21 L -6 -15 Z" fill={p.innerEar} />
            </g>
            <g className="cat-ear-right">
              <path
                d="M 4 -16 L 16 -25 L 17 -9 Z"
                fill={p.coat}
                stroke={p.outline}
                strokeWidth={strokeW}
                strokeLinejoin="round"
              />
              <path d="M 6 -15 L 14 -21 L 14 -12 Z" fill={p.innerEar} />
            </g>
            <ellipse
              cx="0"
              cy="0"
              rx="21.5"
              ry="17"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            {skin === 'tuxedo' && (
              <path
                d="M -8 4 C -6 14, 14 14, 16 4 C 12 1, 8 2, 4 4 C 0 2, -4 1, -8 4 Z"
                fill={p.belly}
              />
            )}
            {blinking ? (
              <g
                fill="none"
                stroke={p.isSketch ? p.outline : p.eyeIris}
                strokeWidth="2.3"
                strokeLinecap="round"
              >
                <path d="M -10 0 Q -5 3.5 0 0" />
                <path d="M 6 0 Q 11 3.5 16 0" />
              </g>
            ) : (
              <g
                fill="none"
                stroke={p.isSketch ? p.outline : p.eyeIris}
                strokeWidth="2.3"
                strokeLinecap="round"
              >
                {/* Cozy relaxed half-smiling loaf eyes */}
                <path d="M -10 1 Q -5 -2.5 0 1" />
                <path d="M 6 1 Q 11 -2.5 16 1" />
              </g>
            )}
            <path d="M 1.5 4.4 L 5 4.4 L 3.25 6.6 Z" fill={p.nose} />
            <path
              d="M 0 8.2 Q 1.7 9.8 3.3 7.4 Q 4.9 9.8 6.6 8.2"
              fill="none"
              stroke={p.isSketch ? p.outline : '#c8b8b8'}
              strokeWidth="1.45"
              strokeLinecap="round"
            />
          </g>
        </g>
      </svg>
    );
  }

  // 3. Classic Cat Yoga Stretch Pose ("弓背伸懒腰" — waking up / limbering up)
  if (isStretch) {
    return (
      <svg
        className="cat-svg is-stretch"
        viewBox="0 0 120 100"
        width={width}
        height={height}
        aria-hidden="true"
      >
        <g className="cat-stretch-body">
          {/* High perky vertical curved tail */}
          <g className="cat-tail-group is-stretch-tail">
            <path
              d="M 30 56 C 18 44, 20 22, 32 18 C 38 16, 40 23, 35 26"
              fill="none"
              stroke={p.outline}
              strokeWidth="10.5"
              strokeLinecap="round"
            />
            <path
              d="M 30 56 C 18 44, 20 22, 32 18 C 38 16, 40 23, 35 26"
              fill="none"
              stroke={p.coat}
              strokeWidth="6"
              strokeLinecap="round"
            />
          </g>
          {/* Elevated hind leg */}
          <path
            d="M 32 58 L 28 89"
            stroke={p.outline}
            strokeWidth="10"
            strokeLinecap="round"
          />
          <path
            d="M 32 58 L 28 89"
            stroke={pawFill}
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          {/* Deep sloping yoga torso */}
          <path
            d="M 24 58 C 28 42, 46 44, 58 60 C 68 72, 82 74, 88 76 C 86 86, 68 88, 52 78 C 38 70, 26 70, 24 58 Z"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          {p.stripes && (
            <g
              stroke={p.stripes}
              strokeWidth="2.4"
              strokeLinecap="round"
              opacity="0.6"
            >
              <path d="M 36 49 L 38 59" />
              <path d="M 46 53 L 47 64" />
              <path d="M 56 61 L 56 71" />
            </g>
          )}
          {/* Far-extended stretching front paws */}
          <path
            d="M 78 82 L 107 88"
            stroke={p.outline}
            strokeWidth="9.5"
            strokeLinecap="round"
          />
          <path
            d="M 78 82 L 107 88"
            stroke={pawHighlight}
            strokeWidth="5.2"
            strokeLinecap="round"
          />
          {/* Low blissful head */}
          <g transform="translate(82, 68) rotate(12)">
            <path
              d="M -15 -9 L -18 -24 L -4 -15 Z"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d="M 4 -15 L 16 -24 L 16 -9 Z"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path d="M -13 -12 L -15 -19 L -6 -14 Z" fill={p.innerEar} />
            <path d="M 6 -14 L 13 -19 L 13 -12 Z" fill={p.innerEar} />
            <ellipse
              cx="0"
              cy="0"
              rx="19.5"
              ry="15.5"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            <g
              fill="none"
              stroke={p.isSketch ? p.outline : p.eyeIris}
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <path d="M -9 0 Q -4.5 -3.5 0 0" />
              <path d="M 5 0 Q 9.5 -3.5 14 0" />
            </g>
            <path d="M 1.5 4.2 L 5 4.2 L 3.25 6.4 Z" fill={p.nose} />
          </g>
        </g>
      </svg>
    );
  }

  // Head offset per dynamic behavior for lifelike expressiveness
  const headTransform =
    isCrouch || isPounce
      ? 'translate(83, 56) rotate(9)'
      : isHeadTilt
        ? 'translate(81, 41) rotate(15)'
        : isYawn
          ? 'translate(79, 39) rotate(-12)'
          : isChaseTail
            ? 'translate(74, 42) rotate(-14)'
            : isBlocked
              ? 'translate(82, 41) rotate(-6)'
              : isWorking
                ? 'translate(83, 45) rotate(7)'
                : isAlert
                  ? 'translate(81, 38) rotate(-4)'
                  : isAir
                    ? 'translate(87, 37) rotate(-8)'
                    : isHeld
                      ? 'translate(74, 32) rotate(5)'
                      : isGroom
                        ? 'translate(78, 43) rotate(12)'
                        : isKnead
                          ? 'translate(81, 43) rotate(4)'
                          : 'translate(81, 41)';

  const bodyPath = isAir
    ? 'M 30 56 C 42 42, 68 42, 82 48 C 86 56, 80 68, 66 68 C 50 68, 34 68, 30 56 Z'
    : isCrouch || isPounce
      ? 'M 26 75 C 32 58, 66 57, 83 64 C 86 76, 76 86, 55 86 C 36 86, 25 84, 26 75 Z'
      : isHeld
        ? 'M 46 38 C 44 54, 44 72, 54 78 C 68 82, 78 72, 76 52 C 74 40, 56 34, 46 38 Z'
        : isWalk
          ? 'M 30 62 C 36 47, 65 46, 81 53 C 86 63, 79 76, 61 77 C 44 78, 28 74, 30 62 Z'
          : 'M 34 72 C 33 50, 52 44, 72 48 C 82 56, 82 78, 72 86 C 58 90, 34 88, 34 72 Z';

  return (
    <svg
      className={`cat-svg is-${behavior}`}
      viewBox="0 0 120 100"
      width={width}
      height={height}
      aria-hidden="true"
    >
      <g
        className={
          isWalk
            ? 'cat-walk-bob'
            : isPounce
              ? 'cat-pounce-rump'
              : isChaseTail
                ? 'cat-spin-body'
                : !isAir && !isHeld
                  ? 'cat-idle-breath'
                  : ''
        }
      >
        {/* Animated Tail */}
        <g
          className={`cat-tail-group${isChaseTail ? ' is-fast-tail' : isPounce ? ' is-twitch-tail' : ''}`}
        >
          <path
            d={
              isCrouch || isPounce
                ? 'M 28 75 C 12 72, 9 56, 19 46'
                : isAir
                  ? 'M 32 58 C 16 54, 8 44, 14 32'
                  : isChaseTail
                    ? 'M 34 72 C 12 68, 12 40, 34 36 C 46 34, 52 42, 46 48'
                    : 'M 36 74 C 16 74, 10 52, 20 34 C 24 27, 31 28, 28 35'
            }
            fill="none"
            stroke={p.outline}
            strokeWidth="11"
            strokeLinecap="round"
          />
          <path
            d={
              isCrouch || isPounce
                ? 'M 28 75 C 12 72, 9 56, 19 46'
                : isAir
                  ? 'M 32 58 C 16 54, 8 44, 14 32'
                  : isChaseTail
                    ? 'M 34 72 C 12 68, 12 40, 34 36 C 46 34, 52 42, 46 48'
                    : 'M 36 74 C 16 74, 10 52, 20 34 C 24 27, 31 28, 28 35'
            }
            fill="none"
            stroke={p.coat}
            strokeWidth="6.4"
            strokeLinecap="round"
          />
        </g>

        {/* Far curved legs while walking */}
        {isWalk && (
          <>
            <g className="cat-leg-back-far">
              <path
                d="M 41 72 Q 37 81 39 89"
                fill="none"
                stroke={p.outline}
                strokeWidth="10"
                strokeLinecap="round"
              />
              <path
                d="M 41 72 Q 37 81 39 89"
                fill="none"
                stroke={skin === 'tuxedo' ? p.belly : p.coatShade}
                strokeWidth="5.4"
                strokeLinecap="round"
              />
            </g>
            <g className="cat-leg-front-far">
              <path
                d="M 70 70 Q 75 80 74 89"
                fill="none"
                stroke={p.outline}
                strokeWidth="10"
                strokeLinecap="round"
              />
              <path
                d="M 70 70 Q 75 80 74 89"
                fill="none"
                stroke={skin === 'tuxedo' ? p.belly : p.coatShade}
                strokeWidth="5.4"
                strokeLinecap="round"
              />
            </g>
          </>
        )}

        {/* Main Chibi Body */}
        <path
          d={bodyPath}
          fill={p.coat}
          stroke={p.outline}
          strokeWidth={strokeW}
          strokeLinejoin="round"
        />

        {/* Soft Back Highlight */}
        {!isAir && !isHeld && (
          <path
            d={
              isWalk
                ? 'M 40 53 C 52 49, 64 49, 74 53'
                : 'M 42 54 C 50 49, 60 49, 68 52'
            }
            fill="none"
            stroke={p.coatHighlight}
            strokeWidth="2.8"
            strokeLinecap="round"
            opacity={p.isSketch ? 0.3 : 0.55}
          />
        )}

        {/* Belly / Fluffy Chest Bib */}
        {!isAir && (
          <ellipse
            cx={isHeld ? 61 : isWalk ? 59 : 67}
            cy={isHeld ? 64 : isCrouch || isPounce ? 76 : 72}
            rx={isWalk ? 14 : 11.5}
            ry={isCrouch || isPounce ? 6.8 : 11}
            fill={p.belly}
            opacity={skin === 'tuxedo' || skin === 'ginger' ? 0.95 : 0.45}
          />
        )}

        {/* Ginger Tabby Stripes */}
        {p.stripes && (
          <g
            stroke={p.stripes}
            strokeWidth="2.6"
            strokeLinecap="round"
            opacity="0.65"
          >
            <path d="M 46 53 C 49 58, 49 63, 47 68" fill="none" />
            <path d="M 56 50 C 59 56, 59 61, 57 67" fill="none" />
            <path d="M 66 52 C 68 57, 68 62, 66 66" fill="none" />
          </g>
        )}

        {/* Collar & Seamind Bell */}
        {!isCrouch && !isPounce && (
          <g>
            <path
              d={isHeld ? 'M 52 44 Q 64 49 74 44' : 'M 63 52 Q 75 58 84 52'}
              fill="none"
              stroke={p.collar}
              strokeWidth="3.8"
              strokeLinecap="round"
            />
            <circle
              cx={isHeld ? 64 : 76}
              cy={isHeld ? 49 : 57}
              r="3.2"
              fill="#f7d16c"
              stroke={p.outline}
              strokeWidth="1.3"
            />
          </g>
        )}

        {/* Near curved cushioned legs while walking */}
        {isWalk && (
          <>
            <g className="cat-leg-back-near">
              <path
                d="M 48 72 Q 45 81 47 89"
                fill="none"
                stroke={p.outline}
                strokeWidth="10.5"
                strokeLinecap="round"
              />
              <path
                d="M 48 72 Q 45 81 47 89"
                fill="none"
                stroke={pawFill}
                strokeWidth="6"
                strokeLinecap="round"
              />
              <ellipse cx="48.5" cy="90" rx="4.2" ry="2.4" fill={p.belly} />
            </g>
            <g className="cat-leg-front-near">
              <path
                d="M 74 68 Q 76 79 73 89"
                fill="none"
                stroke={p.outline}
                strokeWidth="10.5"
                strokeLinecap="round"
              />
              <path
                d="M 74 68 Q 76 79 73 89"
                fill="none"
                stroke={pawFill}
                strokeWidth="6"
                strokeLinecap="round"
              />
              <ellipse cx="75" cy="90" rx="4.2" ry="2.4" fill={p.belly} />
            </g>
          </>
        )}

        {/* Airborne leap stretched paws */}
        {isAir && (
          <g>
            <path
              d="M 36 62 Q 28 69 21 76"
              fill="none"
              stroke={p.outline}
              strokeWidth="9.8"
              strokeLinecap="round"
            />
            <path
              d="M 36 62 Q 28 69 21 76"
              fill="none"
              stroke={pawFill}
              strokeWidth="5.4"
              strokeLinecap="round"
            />
            <path
              d="M 80 58 Q 88 64 96 70"
              fill="none"
              stroke={p.outline}
              strokeWidth="9.8"
              strokeLinecap="round"
            />
            <path
              d="M 80 58 Q 88 64 96 70"
              fill="none"
              stroke={pawFill}
              strokeWidth="5.4"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Held dangling paws */}
        {isHeld && (
          <g className="cat-held-legs">
            <path
              d="M 52 75 Q 49 84 48 92"
              fill="none"
              stroke={p.outline}
              strokeWidth="9.5"
              strokeLinecap="round"
            />
            <path
              d="M 52 75 Q 49 84 48 92"
              fill="none"
              stroke={pawFill}
              strokeWidth="5.2"
              strokeLinecap="round"
            />
            <path
              d="M 68 75 Q 71 84 72 92"
              fill="none"
              stroke={p.outline}
              strokeWidth="9.5"
              strokeLinecap="round"
            />
            <path
              d="M 68 75 Q 71 84 72 92"
              fill="none"
              stroke={pawFill}
              strokeWidth="5.2"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Blocked wall-tapping paws */}
        {isBlocked && (
          <g>
            <ellipse
              cx="50"
              cy="88"
              rx="8.5"
              ry="4.8"
              fill={pawFill}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            <g className="cat-paw-tap">
              <path
                d="M 78 64 Q 88 60 97 56"
                fill="none"
                stroke={p.outline}
                strokeWidth="9.8"
                strokeLinecap="round"
              />
              <path
                d="M 78 64 Q 88 60 97 56"
                fill="none"
                stroke={pawHighlight}
                strokeWidth="5.4"
                strokeLinecap="round"
              />
            </g>
            <path
              d="M 76 74 L 92 78"
              stroke={p.outline}
              strokeWidth="9.2"
              strokeLinecap="round"
            />
            <path
              d="M 76 74 L 92 78"
              stroke={pawFill}
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Grounded seated / kneading / working / grooming / head-tilt / yawn paws */}
        {(behavior === 'sit' ||
          behavior === 'land' ||
          behavior === 'petted' ||
          isWorking ||
          isAlert ||
          isCrouch ||
          isPounce ||
          isGroom ||
          isYawn ||
          isHeadTilt ||
          isKnead ||
          isChaseTail) && (
          <g>
            <ellipse
              cx="48"
              cy="88"
              rx="8.8"
              ry="4.8"
              fill={pawFill}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            {isKnead ? (
              <>
                <ellipse
                  className="cat-knead-paw-a"
                  cx="70"
                  cy="87"
                  rx="7.5"
                  ry="4.5"
                  fill={pawHighlight}
                  stroke={p.outline}
                  strokeWidth={strokeW}
                />
                <ellipse
                  className="cat-knead-paw-b"
                  cx="82"
                  cy="87"
                  rx="7.5"
                  ry="4.5"
                  fill={pawHighlight}
                  stroke={p.outline}
                  strokeWidth={strokeW}
                />
              </>
            ) : (
              <ellipse
                cx="75"
                cy="88"
                rx="8"
                ry="4.7"
                fill={pawHighlight}
                stroke={p.outline}
                strokeWidth={strokeW}
              />
            )}

            {isWorking && (
              <g className="cat-working-paws">
                <path
                  d="M 76 74 L 94 78"
                  stroke={p.outline}
                  strokeWidth="8.5"
                  strokeLinecap="round"
                />
                <path
                  d="M 76 74 L 94 78"
                  stroke={pawHighlight}
                  strokeWidth="4.8"
                  strokeLinecap="round"
                />
                {/* Sleek Institutional Sapphire Mini Terminal Pad */}
                <path
                  d="M 90 87 L 111 87 L 115 73 L 96 73 Z"
                  fill="var(--cat-accent-soft, rgba(37,99,235,0.16))"
                  stroke="var(--cat-accent, #2563eb)"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
                <line
                  x1="98"
                  y1="78"
                  x2="108"
                  y2="78"
                  stroke="var(--cat-accent, #2563eb)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <line
                  x1="96"
                  y1="82"
                  x2="104"
                  y2="82"
                  stroke="var(--cat-accent, #2563eb)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </g>
            )}

            {isGroom && (
              <g className="cat-paw-groom">
                <path
                  d="M 72 68 Q 77 60 83 54"
                  fill="none"
                  stroke={p.outline}
                  strokeWidth="9.2"
                  strokeLinecap="round"
                />
                <path
                  d="M 72 68 Q 77 60 83 54"
                  fill="none"
                  stroke={pawHighlight}
                  strokeWidth="5"
                  strokeLinecap="round"
                />
              </g>
            )}
          </g>
        )}

        {/* Expressive Chibi Head (Plump cheeks + Asynchronous Ear Twitches + Sparkle Eyes) */}
        <g className="cat-head-group" transform={headTransform}>
          {/* Left (back) ear */}
          <g className="cat-ear-left">
            <path
              d={
                isYawn
                  ? 'M -16 -6 L -22 -19 L -5 -15 Z'
                  : 'M -16 -9 L -18 -27 L -3 -16 Z'
              }
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d={
                isYawn
                  ? 'M -14 -9 L -18 -16 L -7 -14 Z'
                  : 'M -14 -12 L -15 -22 L -6 -15 Z'
              }
              fill={p.innerEar}
            />
          </g>
          {/* Right (front) ear */}
          <g className="cat-ear-right">
            <path
              d={
                isYawn
                  ? 'M 5 -15 L 21 -19 L 17 -6 Z'
                  : 'M 3 -16 L 16 -27 L 17 -9 Z'
              }
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d={
                isYawn
                  ? 'M 7 -14 L 17 -16 L 15 -9 Z'
                  : 'M 6 -15 L 14 -22 L 14 -12 Z'
              }
              fill={p.innerEar}
            />
          </g>

          {/* Rounded Chibi Head Silhouette */}
          <ellipse
            cx="0"
            cy="0"
            rx="21.5"
            ry="17.5"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
          />

          {/* Forehead Highlight or Tabby M-mark */}
          {p.stripes ? (
            <path
              d="M -5 -12 L -2 -7 L 1 -12 L 4 -7 L 7 -12"
              fill="none"
              stroke={p.stripes}
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <ellipse
              cx="-4"
              cy="-9.5"
              rx="7.5"
              ry="3.1"
              fill={p.coatHighlight}
              opacity="0.46"
            />
          )}

          {/* Tuxedo White Muzzle */}
          {skin === 'tuxedo' && (
            <path
              d="M -9 4 C -7 14.5, 14 14.5, 16.5 4 C 12 1, 8 2, 4 4 C 0 2, -4 1, -9 4 Z"
              fill={p.belly}
            />
          )}

          {/* Eyes (Double catchlight sparkle eyes for mini readability!) */}
          {eyesClosed ? (
            <g
              fill="none"
              stroke={p.isSketch ? p.outline : p.eyeIris}
              strokeWidth="2.4"
              strokeLinecap="round"
            >
              <path
                d={
                  isPetted || isKnead || isYawn
                    ? 'M -10.5 1 Q -5 -4.2 0.5 1'
                    : 'M -10.5 0 Q -5 4.2 0.5 0'
                }
              />
              <path
                d={
                  isPetted || isKnead || isYawn
                    ? 'M 5.5 1 Q 11 -4.2 16.5 1'
                    : 'M 5.5 0 Q 11 4.2 16.5 0'
                }
              />
            </g>
          ) : (
            <g>
              {/* Left eye */}
              <ellipse
                cx="-5"
                cy="0"
                rx="4.9"
                ry={isBlocked || isCrouch || isPounce || isHeadTilt ? 5.5 : 5}
                fill={p.eyeIris}
                stroke={p.outline}
                strokeWidth="1.3"
              />
              <ellipse
                cx={-5 + eyeX}
                cy={eyeY}
                rx={isCrouch || isBlocked || isPounce ? 2.9 : 2.3}
                ry={isCrouch || isBlocked || isPounce ? 3.8 : 3.4}
                fill={p.eyePupil}
              />
              <circle
                cx={-6.4 + eyeX * 0.4}
                cy={-1.7 + eyeY * 0.4}
                r="1.45"
                fill="#ffffff"
              />
              <circle
                cx={-3.5 + eyeX * 0.3}
                cy={1.6 + eyeY * 0.3}
                r="0.7"
                fill="#ffffff"
                opacity="0.82"
              />

              {/* Right eye */}
              <ellipse
                cx="10.8"
                cy="0"
                rx="4.9"
                ry={isBlocked || isCrouch || isPounce || isHeadTilt ? 5.5 : 5}
                fill={p.eyeIris}
                stroke={p.outline}
                strokeWidth="1.3"
              />
              <ellipse
                cx={10.8 + eyeX}
                cy={eyeY}
                rx={isCrouch || isBlocked || isPounce ? 2.9 : 2.3}
                ry={isCrouch || isBlocked || isPounce ? 3.8 : 3.4}
                fill={p.eyePupil}
              />
              <circle
                cx={9.4 + eyeX * 0.4}
                cy={-1.7 + eyeY * 0.4}
                r="1.45"
                fill="#ffffff"
              />
              <circle
                cx={12.2 + eyeX * 0.3}
                cy={1.6 + eyeY * 0.3}
                r="0.7"
                fill="#ffffff"
                opacity="0.82"
              />
            </g>
          )}

          {/* Rosy cheeks when petted or kneading */}
          {(isPetted || isKnead || isChaseTail) && (
            <g fill="#f48fb1" opacity="0.58">
              <ellipse cx="-11.5" cy="5.8" rx="3.6" ry="2.1" />
              <ellipse cx="15.5" cy="5.8" rx="3.6" ry="2.1" />
            </g>
          )}

          {/* Nose & Mouth (open pink yawn vs classic :3) */}
          <path d="M 1.5 4.2 L 5.2 4.2 L 3.35 6.5 Z" fill={p.nose} />
          {isYawn ? (
            <ellipse
              className="cat-yawn-mouth"
              cx="3.5"
              cy="10.2"
              rx="4.4"
              ry="4.8"
              fill="#ec7b92"
              stroke={p.outline}
              strokeWidth="1.4"
            />
          ) : (
            <path
              d="M 0 8.3 Q 1.7 9.9 3.4 7.5 Q 5 9.9 6.8 8.3"
              fill="none"
              stroke={p.isSketch ? p.outline : '#c8b8b8'}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          )}

          {/* Fine Whiskers */}
          <g
            stroke={p.isSketch ? p.outline : '#b8c4d4'}
            strokeWidth="1.25"
            strokeLinecap="round"
            opacity="0.72"
          >
            <line x1="-13.5" y1="4" x2="-24" y2="2" />
            <line x1="-13.5" y1="7.2" x2="-24" y2="8.2" />
            <line x1="16.5" y1="4" x2="27" y2="2" />
            <line x1="16.5" y1="7.2" x2="27" y2="8.2" />
          </g>

          {/* Institutional Cool-Sapphire Researcher Spectacles when working */}
          {isWorking && (
            <g
              fill="rgba(255,255,255,0.12)"
              stroke="var(--cat-accent, #2563eb)"
              strokeWidth="1.65"
              opacity="0.95"
            >
              <circle cx="-5" cy="0" r="6.3" />
              <circle cx="10.8" cy="0" r="6.3" />
              <line x1="1.3" y1="0" x2="4.5" y2="0" />
            </g>
          )}
        </g>
      </g>

      {/* Micro-Expression Particle Effects */}
      {isWorking && (
        <g className="cat-working-sparkles" fill="var(--cat-accent, #2563eb)">
          <circle cx="104" cy="24" r="2.2" />
          <circle cx="111" cy="17" r="1.6" opacity="0.75" />
          <circle cx="97" cy="14" r="1.4" opacity="0.65" />
        </g>
      )}

      {isAlert && (
        <g className="cat-alert-badge">
          <circle
            cx="106"
            cy="18"
            r="7.4"
            fill="var(--cat-accent, #2563eb)"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
          <text
            x="106"
            y="22"
            textAnchor="middle"
            fontSize="11"
            fontWeight="800"
            fill="#ffffff"
          >
            !
          </text>
        </g>
      )}

      {isPetted && (
        <path
          className="cat-pet-heart"
          d="M 99 20 C 99 16, 105 16, 105 20 C 105 24, 99 28, 99 28 C 99 28, 93 24, 93 20 C 93 16, 99 16, 99 20 Z"
          fill="#f27289"
        />
      )}

      {isKnead && (
        <text
          className="cat-pet-heart"
          x="102"
          y="24"
          fontSize="12"
          fontWeight="700"
          fill="#f27289"
        >
          ♪
        </text>
      )}

      {isChaseTail && (
        <g className="cat-working-sparkles" fill="#f5b841">
          <path d="M 103 14 L 105 18 L 109 19 L 105 21 L 103 25 L 101 21 L 97 19 L 101 18 Z" />
          <circle cx="20" cy="22" r="2.1" fill="var(--cat-accent, #2563eb)" />
        </g>
      )}

      {(isBlocked || isHeadTilt) && (
        <text
          className="cat-wall-mark"
          x="105"
          y="25"
          fontSize="13"
          fontWeight="800"
          fill="var(--cat-accent, #2563eb)"
        >
          ?
        </text>
      )}
    </svg>
  );
});
