import { memo } from 'react';
import type { DogBehaviorState, DogSkinId } from './dog-pet-types';

interface DogPalette {
  coat: string;
  coatShade: string;
  coatHighlight: string;
  cream: string;
  innerEar: string;
  outline: string;
  eyeIris: string;
  eyePupil: string;
  nose: string;
  tongue: string;
  scarf: string;
  scarfAccent: string;
  hasBrowDots?: boolean;
  hasBlaze?: boolean;
  corgiEars?: boolean;
  isSketch?: boolean;
}

const DOG_PALETTES: Record<DogSkinId, DogPalette> = {
  shiba: {
    coat: '#e19243',
    coatShade: '#bf6f26',
    coatHighlight: '#f4b772',
    cream: '#fcf3e3',
    innerEar: '#f2b2a8',
    outline: '#583010',
    eyeIris: '#482a12',
    eyePupil: '#181008',
    nose: '#221713',
    tongue: '#ee7b8c',
    scarf: '#c9483b',
    scarfAccent: '#f5cb6b',
    hasBrowDots: true,
  },
  border: {
    coat: '#262e3a',
    coatShade: '#171c25',
    coatHighlight: '#404c5f',
    cream: '#f6f7f9',
    innerEar: '#da9aa5',
    outline: '#10141b',
    eyeIris: '#785430',
    eyePupil: '#13161d',
    nose: '#161920',
    tongue: '#ee8092',
    scarf: '#2563eb',
    scarfAccent: '#bfdbfe',
    hasBlaze: true,
  },
  corgi: {
    coat: '#e6984d',
    coatShade: '#c7762e',
    coatHighlight: '#f6bc80',
    cream: '#fff7ec',
    innerEar: '#f3b1ad',
    outline: '#633513',
    eyeIris: '#4c2e16',
    eyePupil: '#1a110a',
    nose: '#231813',
    tongue: '#f08090',
    scarf: '#2563eb',
    scarfAccent: '#f5cb6b',
    hasBlaze: true,
    corgiEars: true,
  },
  sketch: {
    coat: 'var(--cat-sketch-fill, #f8fafc)',
    coatShade: 'var(--cat-sketch-shade, #e8edf3)',
    coatHighlight: 'var(--cat-sketch-fill, #ffffff)',
    cream: 'var(--cat-sketch-fill, #ffffff)',
    innerEar: 'var(--cat-sketch-ear, #dfa0ac)',
    outline: 'var(--cat-sketch-ink, #1e293b)',
    eyeIris: 'var(--cat-sketch-iris, #2563eb)',
    eyePupil: 'var(--cat-sketch-ink, #0f172a)',
    nose: 'var(--cat-sketch-ink, #1e293b)',
    tongue: '#e57d8e',
    scarf: 'var(--cat-accent, #2563eb)',
    scarfAccent: 'var(--cat-sketch-fill, #ffffff)',
    hasBrowDots: true,
    isSketch: true,
  },
};

export interface DogSpriteSvgProps {
  skin: DogSkinId;
  behavior: DogBehaviorState;
  eyeX: number;
  eyeY: number;
  blinking: boolean;
  /** Render scale factor (0.70 mini default, 0.84 compact, 1.0 classic) */
  sizeScale?: number;
}

/**
 * Chibi high-definition layered vector dog sprite ("哈吉汪", 128×104 coordinate space).
 * All 4 cushioned legs, plush curled tail, bouncy ears & 26 rich behavioral poses.
 * Facing right (+1) by default; parent mirrors via scaleX(-1) when facing left.
 */
export const DogSpriteSvg = memo(function DogSpriteSvg({
  skin,
  behavior,
  eyeX,
  eyeY,
  blinking,
  sizeScale = 0.7,
}: DogSpriteSvgProps) {
  const p = DOG_PALETTES[skin];
  const width = Math.round(74 * sizeScale);
  const height = Math.round(60 * sizeScale);
  const strokeW = p.isSketch ? 2.65 : 2.55;

  const isSleep = behavior === 'sleep' || behavior === 'nap_together';
  const isLieQuiet = behavior === 'lie_quiet';
  const isRollBelly = behavior === 'roll_belly';
  const isStretchBow = behavior === 'stretch_bow';
  const isSniff = behavior === 'sniff_ground';
  const isHeadTilt = behavior === 'head_tilt';
  const isShakeOff = behavior === 'shake_off';
  const isDigExcited = behavior === 'dig_excited';
  const isSpinHappy = behavior === 'spin_happy';
  const isPetted = behavior === 'petted';
  const isPraise = behavior === 'praise';
  const isPlayBow = behavior === 'play_bow';
  const isChase = behavior === 'chase';
  const isTrot = behavior === 'trot';
  const isBlocked = behavior === 'blocked_bark';
  const isLookUp = behavior === 'look_up';
  const isCrouch = behavior === 'crouch';
  const isAir = behavior === 'jump' || behavior === 'fall';
  const isHeld = behavior === 'held';
  const isReading = behavior === 'reading';
  const isGrading = behavior === 'grading';
  const isAlert = behavior === 'mistake_alert';

  const isTeacherFocus = isReading || isGrading;
  const eyesClosed =
    isSleep ||
    isPetted ||
    isRollBelly ||
    isStretchBow ||
    isShakeOff ||
    blinking;
  const showTongue =
    isChase ||
    isPetted ||
    isPraise ||
    isPlayBow ||
    isLookUp ||
    isRollBelly ||
    isDigExcited ||
    isSpinHappy ||
    isHeadTilt;

  // 1. Compact Curled Sleeping Pose (sleep & nap_together)
  if (isSleep) {
    return (
      <svg
        className="dog-svg is-sleep"
        viewBox="0 0 128 104"
        width={width}
        height={height}
        aria-hidden="true"
      >
        <g className="dog-sleep-breath">
          <path
            d="M 28 84 C 14 78, 16 58, 32 58 C 44 58, 46 68, 52 74"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path
            d="M 20 68 C 20 61, 29 59, 36 62"
            fill="none"
            stroke={p.cream}
            strokeWidth="4.2"
            strokeLinecap="round"
            opacity={p.isSketch ? 0.5 : 0.9}
          />
          <ellipse
            cx="62"
            cy="77"
            rx="34"
            ry="18"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
          />
          <path
            d="M 38 69 C 52 60, 72 60, 86 68"
            fill="none"
            stroke={p.coatHighlight}
            strokeWidth="3.2"
            strokeLinecap="round"
            opacity={p.isSketch ? 0.35 : 0.65}
          />
          <path
            d="M 73 67 Q 81 74 78 83"
            fill="none"
            stroke={p.scarf}
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <ellipse
            cx="89"
            cy="75"
            rx="19"
            ry="15"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
          />
          <ellipse cx="95" cy="80" rx="12.5" ry="8" fill={p.cream} />
          <path
            d="M 76 66 L 71 52 L 84 61 Z"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path
            d="M 88 63 L 96 51 L 99 65 Z"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path
            d="M 84 74 Q 88 77.5 92 74"
            fill="none"
            stroke={p.outline}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M 96 74.5 Q 99.5 77.5 103 74.5"
            fill="none"
            stroke={p.outline}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <ellipse cx="105" cy="79" rx="3.5" ry="2.6" fill={p.nose} />
          <ellipse
            cx="86"
            cy="88.5"
            rx="8.5"
            ry="4.2"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="2"
          />
        </g>
        <text className="dog-zzz dog-zzz-1" x="103" y="54">
          z
        </text>
        <text className="dog-zzz dog-zzz-2" x="112" y="42">
          Z
        </text>
      </svg>
    );
  }

  // 2. Adorable Tummy-Up Belly Roll Pose ("翻肚皮求摸")
  if (isRollBelly) {
    return (
      <svg
        className="dog-svg is-roll-belly"
        viewBox="0 0 128 104"
        width={width}
        height={height}
        aria-hidden="true"
      >
        <g className="dog-belly-wiggle">
          {/* Wagging fluffy tail sticking out behind */}
          <g className="dog-tail-group is-turbo">
            <path
              d="M 28 79 C 13 76, 12 60, 24 57 C 32 55, 34 66, 32 74"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
          </g>
          {/* Rounded back resting on ground with plush cream belly facing up */}
          <ellipse
            cx="58"
            cy="77"
            rx="31"
            ry="16"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
          />
          <ellipse cx="58" cy="72" rx="22" ry="10.5" fill={p.cream} />
          {/* Scarf across chest */}
          <path
            d="M 73 65 Q 81 74 78 86"
            fill="none"
            stroke={p.scarf}
            strokeWidth="4.4"
            strokeLinecap="round"
          />
          {/* Four joyful little paws waving in the air! */}
          <g className="dog-belly-paws">
            <ellipse
              cx="39"
              cy="57"
              rx="6.2"
              ry="4"
              transform="rotate(-24 39 57)"
              fill={p.cream}
              stroke={p.outline}
              strokeWidth="2"
            />
            <ellipse
              cx="50"
              cy="55"
              rx="6"
              ry="3.8"
              transform="rotate(-10 50 55)"
              fill={p.cream}
              stroke={p.outline}
              strokeWidth="2"
            />
            <ellipse
              cx="69"
              cy="55"
              rx="6"
              ry="3.8"
              transform="rotate(14 69 55)"
              fill={p.cream}
              stroke={p.outline}
              strokeWidth="2"
            />
            <ellipse
              cx="79"
              cy="58"
              rx="6.2"
              ry="4"
              transform="rotate(26 79 58)"
              fill={p.cream}
              stroke={p.outline}
              strokeWidth="2"
            />
          </g>
          {/* Blissful tilted head resting on floor */}
          <g transform="translate(94, 72) rotate(16)">
            <path
              d="M -14 -8 L -18 -23 L -3 -14 Z"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d="M 4 -14 L 16 -22 L 15 -7 Z"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path d="M -12 -10 L -14 -18 L -6 -13 Z" fill={p.innerEar} />
            <path d="M 6 -13 L 13 -17 L 12 -9 Z" fill={p.innerEar} />
            <ellipse
              cx="0"
              cy="0"
              rx="18.5"
              ry="15"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            <ellipse cx="4" cy="5.5" rx="12.5" ry="8" fill={p.cream} />
            {/* Happy ^ ^ eyes */}
            <path
              d="M -9 -1 Q -5 -5.5 -1 -1"
              fill="none"
              stroke={p.outline}
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <path
              d="M 5 -1 Q 9 -5.5 13 -1"
              fill="none"
              stroke={p.outline}
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <ellipse cx="10.5" cy="4" rx="3.4" ry="2.5" fill={p.nose} />
            <path
              className="dog-tongue-pant"
              d="M 4 8.5 C 4 14.5, 10 14.5, 10 8.5 Z"
              fill={p.tongue}
              stroke={p.outline}
              strokeWidth="1.4"
            />
            <ellipse
              cx="-10"
              cy="4.5"
              rx="3.2"
              ry="1.8"
              fill="#f08a9a"
              opacity="0.6"
            />
          </g>
        </g>
        {/* Happy floating heart */}
        <path
          className="dog-heart-float"
          d="M 60 28 C 60 24, 66 24, 66 28 C 66 32, 60 36, 60 36 C 60 36, 54 32, 54 28 C 54 24, 60 24, 60 28 Z"
          fill="#f27289"
        />
      </svg>
    );
  }

  // 3. Quiet Guardian Sphinx / Lying Pose (watching you work peacefully)
  if (isLieQuiet) {
    return (
      <svg
        className="dog-svg is-lie-quiet"
        viewBox="0 0 128 104"
        width={width}
        height={height}
        aria-hidden="true"
      >
        <g className="dog-tail-group is-slow">
          <path
            d="M 30 78 C 14 74, 10 56, 22 48 C 28 44, 34 50, 32 60"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path
            d="M 18 57 C 19 51, 25 49, 28 53"
            fill="none"
            stroke={p.cream}
            strokeWidth="3.6"
            strokeLinecap="round"
          />
        </g>
        <g className="dog-idle-breath">
          <path
            d="M 28 84 C 26 68, 42 58, 66 60 C 82 61, 90 70, 90 84 L 84 90 L 32 90 Z"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path d="M 68 65 C 80 68, 86 77, 84 89 L 65 89 Z" fill={p.cream} />
          <path
            d="M 65 62 Q 77 68 89 63 L 82 74 Q 76 76 70 72 Z"
            fill={p.scarf}
            stroke={p.outline}
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <ellipse
            cx="96"
            cy="88"
            rx="10"
            ry="4.5"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="2"
          />
          <ellipse
            cx="82"
            cy="89"
            rx="9"
            ry="4.2"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="2"
          />
          <g className="dog-head-group">
            <g className="dog-ear-left">
              <path
                d={
                  p.corgiEars
                    ? 'M 68 42 L 58 15 L 79 34 Z'
                    : 'M 69 40 L 64 20 L 80 34 Z'
                }
                fill={p.coat}
                stroke={p.outline}
                strokeWidth={strokeW}
                strokeLinejoin="round"
              />
              <path
                d={
                  p.corgiEars
                    ? 'M 69 38 L 63 22 L 76 34 Z'
                    : 'M 70 37 L 67 25 L 77 34 Z'
                }
                fill={p.innerEar}
              />
            </g>
            <g className="dog-ear-right">
              <path
                d={
                  p.corgiEars
                    ? 'M 89 35 L 106 15 L 103 42 Z'
                    : 'M 89 34 L 101 19 L 101 41 Z'
                }
                fill={p.coat}
                stroke={p.outline}
                strokeWidth={strokeW}
                strokeLinejoin="round"
              />
              <path
                d={
                  p.corgiEars
                    ? 'M 91 36 L 102 22 L 100 39 Z'
                    : 'M 91 35 L 98 25 L 98 39 Z'
                }
                fill={p.innerEar}
              />
            </g>
            <ellipse
              cx="86"
              cy="50"
              rx="20.5"
              ry="17"
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
            />
            <path
              d="M 70 54 C 74 48, 86 49, 92 48 C 102 47, 108 52, 106 58 C 103 65, 84 67, 72 62 Z"
              fill={p.cream}
            />
            {p.hasBrowDots && (
              <>
                <ellipse cx="80" cy="42" rx="2.4" ry="1.6" fill={p.cream} />
                <ellipse cx="95" cy="42" rx="2.4" ry="1.6" fill={p.cream} />
              </>
            )}
            {p.hasBlaze && (
              <path d="M 85 33.5 L 91 33.5 L 90 48 L 86 48 Z" fill={p.cream} />
            )}
            {eyesClosed ? (
              <>
                <path
                  d="M 77 49 Q 81 52 85 49"
                  fill="none"
                  stroke={p.outline}
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
                <path
                  d="M 92 49 Q 96 52 100 49"
                  fill="none"
                  stroke={p.outline}
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <>
                <circle
                  cx={81 + eyeX * 0.45}
                  cy={49 + eyeY * 0.45}
                  r="3.6"
                  fill={p.eyeIris}
                />
                <circle
                  cx={81.3 + eyeX * 0.65}
                  cy={49 + eyeY * 0.65}
                  r="2.2"
                  fill={p.eyePupil}
                />
                <circle
                  cx={82.4 + eyeX * 0.3}
                  cy={47.6 + eyeY * 0.3}
                  r="1.3"
                  fill="#ffffff"
                />
                <circle
                  cx={96 + eyeX * 0.45}
                  cy={49 + eyeY * 0.45}
                  r="3.6"
                  fill={p.eyeIris}
                />
                <circle
                  cx={96.3 + eyeX * 0.65}
                  cy={49 + eyeY * 0.65}
                  r="2.2"
                  fill={p.eyePupil}
                />
                <circle
                  cx={97.4 + eyeX * 0.3}
                  cy={47.6 + eyeY * 0.3}
                  r="1.3"
                  fill="#ffffff"
                />
              </>
            )}
            <ellipse cx="101.5" cy="54.2" rx="3.8" ry="2.8" fill={p.nose} />
            <ellipse
              cx="100.5"
              cy="53.3"
              rx="1.2"
              ry="0.7"
              fill="#ffffff"
              opacity="0.48"
            />
            <path
              d="M 95 58.2 Q 98.5 60.8 101.5 58 Q 104 60.4 106 58.2"
              fill="none"
              stroke={p.outline}
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </g>
        </g>
      </svg>
    );
  }

  // 4. Dynamic Active / Sitting / Sniffing / Head-Tilt / Stretch / Shake / Dig / Spin / Mentor Pose
  const isBowPose = isPlayBow || isStretchBow;
  const headOffsetY = isBowPose
    ? 12
    : isSniff
      ? 23
      : isCrouch
        ? 6
        : isLookUp
          ? -4
          : isHeld
            ? -2
            : isDigExcited
              ? 4
              : isTeacherFocus
                ? 2
                : 0;
  const headOffsetX = isBowPose
    ? 6
    : isSniff
      ? 9
      : isChase
        ? 5
        : isLookUp
          ? -2
          : 0;
  const headRotate = isLookUp
    ? -18
    : isHeadTilt
      ? -19
      : isSniff
        ? 25
        : isBowPose
          ? 12
          : isBlocked
            ? -6
            : isAlert
              ? -5
              : isTeacherFocus
                ? 6
                : 0;

  const tailSpeedClass =
    isChase || isBowPose || isPetted || isPraise || isDigExcited || isSpinHappy
      ? 'is-turbo'
      : isTrot || isAlert || isSniff || isHeadTilt
        ? 'is-brisk'
        : 'is-gentle';

  const bodyMotionClass = isShakeOff
    ? 'dog-shake-body'
    : isSpinHappy
      ? 'dog-spin-bounce'
      : isTrot || isChase
        ? 'dog-run-bob'
        : !isAir && !isHeld
          ? 'dog-idle-breath'
          : '';

  return (
    <svg
      className={`dog-svg is-${behavior}`}
      viewBox="0 0 128 104"
      width={width}
      height={height}
      aria-hidden="true"
    >
      <g className={bodyMotionClass}>
        {/* Plush Curled Tail */}
        <g
          className={`dog-tail-group ${tailSpeedClass}`}
          transform={
            isBowPose ? 'translate(-4, -10) rotate(-16 34 62)' : undefined
          }
        >
          <path
            d={
              skin === 'border'
                ? 'M 33 67 C 16 70, 10 56, 17 44 C 21 38, 28 42, 26 52 C 25 58, 31 60, 36 60'
                : 'M 33 65 C 15 62, 13 40, 26 35 C 36 32, 41 44, 34 52 C 30 56, 33 60, 38 60'
            }
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path
            d={
              skin === 'border'
                ? 'M 15 47 C 16 42, 21 41, 24 44'
                : 'M 21 43 C 23 37, 30 37, 33 41'
            }
            fill="none"
            stroke={p.cream}
            strokeWidth="3.8"
            strokeLinecap="round"
            opacity={p.isSketch ? 0.55 : 0.92}
          />
        </g>

        {/* Back Leg Far (NEW 4th leg for full realistic gait!) */}
        <g
          className={
            isTrot || isChase
              ? 'dog-leg-back-b'
              : isHeld
                ? 'dog-leg-dangle-b'
                : ''
          }
        >
          <path
            d={
              isAir
                ? 'M 44 72 L 35 88 C 34 91, 39 93, 42 90 L 51 75'
                : isBowPose
                  ? 'M 44 63 L 41 88 C 41 92, 48 92, 49 88 L 51 66'
                  : 'M 45 71 L 44 90 C 44 93, 51 93, 52 89 L 53 72'
            }
            fill={p.coatShade}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <ellipse
            cx={isAir ? 37 : isBowPose ? 45 : 49}
            cy={isAir ? 90 : 91}
            rx="5.1"
            ry="2.9"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="1.7"
          />
        </g>

        {/* Back Leg Near */}
        <g
          className={
            isTrot || isChase
              ? 'dog-leg-back-a'
              : isHeld
                ? 'dog-leg-dangle-a'
                : ''
          }
        >
          <path
            d={
              isAir
                ? 'M 36 72 L 26 88 C 25 91, 30 93, 33 90 L 44 76'
                : isBowPose
                  ? 'M 36 62 L 32 88 C 32 92, 40 92, 41 88 L 44 66'
                  : 'M 38 71 L 36 90 C 36 93, 44 93, 45 89 L 47 72'
            }
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <ellipse
            cx={isAir ? 28 : isBowPose ? 36 : 41}
            cy={isAir ? 90 : 91}
            rx="5.5"
            ry="3.1"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="1.7"
          />
        </g>

        {/* Main Compact Chibi Canine Torso */}
        <g
          transform={
            isBowPose
              ? 'rotate(17 58 66)'
              : isSniff
                ? 'rotate(10 58 66)'
                : isCrouch
                  ? 'translate(0, 5)'
                  : undefined
          }
        >
          <path
            d="M 33 66 C 32 52, 48 47, 71 49 C 85 50, 91 60, 87 73 C 84 81, 65 83, 46 81 C 36 80, 33 74, 33 66 Z"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <path
            d="M 42 54 C 54 50, 68 50, 78 54"
            fill="none"
            stroke={p.coatHighlight}
            strokeWidth="3.2"
            strokeLinecap="round"
            opacity={p.isSketch ? 0.3 : 0.65}
          />
          <path
            d="M 46 76 C 58 81, 77 81, 85 71 C 88 65, 85 56, 77 55 C 73 64, 62 72, 46 76 Z"
            fill={p.cream}
          />
          {/* Academy Bandana / Scarf */}
          <path
            d="M 67 51 Q 78 58 88 53 L 82 67 Q 76 69 70 64 Z"
            fill={p.scarf}
            stroke={p.outline}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle
            cx="78"
            cy="63"
            r="2.4"
            fill={p.scarfAccent}
            stroke={p.outline}
            strokeWidth="1.2"
          />
        </g>

        {/* Front Leg Near */}
        <g
          className={
            isTrot || isChase
              ? 'dog-leg-front-a'
              : isDigExcited
                ? 'dog-dig-paw-a'
                : isHeld
                  ? 'dog-leg-dangle-b'
                  : ''
          }
        >
          <path
            d={
              isAir
                ? 'M 78 69 L 94 82 C 97 84, 94 89, 90 87 L 73 75'
                : isBowPose
                  ? 'M 75 72 L 99 88 C 102 90, 99 94, 93 93 L 72 80'
                  : 'M 73 70 L 74 90 C 74 93, 82 93, 83 89 L 83 70'
            }
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <ellipse
            cx={isAir ? 93 : isBowPose ? 97 : 79}
            cy={isAir ? 86 : 91}
            rx="5.6"
            ry="3.1"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="1.7"
          />
        </g>

        {/* Front Leg Far */}
        <g
          className={
            isTrot || isChase
              ? 'dog-leg-front-b'
              : isDigExcited
                ? 'dog-dig-paw-b'
                : isHeld
                  ? 'dog-leg-dangle-a'
                  : ''
          }
        >
          <path
            d={
              isAir
                ? 'M 68 72 L 82 88 C 84 91, 80 94, 77 91 L 64 76'
                : isBowPose
                  ? 'M 66 75 L 86 90 C 88 92, 85 94, 81 93 L 62 80'
                  : 'M 63 72 L 64 90 C 64 93, 71 93, 72 89 L 72 72'
            }
            fill={p.coatShade}
            stroke={p.outline}
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
          <ellipse
            cx={isAir ? 80 : isBowPose ? 84 : 68}
            cy={isAir ? 91 : 91}
            rx="5.2"
            ry="2.9"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="1.7"
          />
        </g>

        {/* Expressive Chibi Head Assembly */}
        <g
          className={
            isSniff ? 'dog-head-group dog-sniff-head' : 'dog-head-group'
          }
          transform={`translate(${headOffsetX}, ${headOffsetY}) rotate(${headRotate} 86 42)`}
        >
          {/* Back Ear */}
          <g className={isAlert || isChase ? 'dog-ear-perk' : 'dog-ear-left'}>
            <path
              d={
                p.corgiEars
                  ? 'M 67 34 L 55 6 L 78 26 Z'
                  : isHeadTilt
                    ? 'M 68 33 L 58 17 L 79 27 Z'
                    : 'M 69 32 L 62 11 L 80 26 Z'
              }
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d={
                p.corgiEars
                  ? 'M 68 30 L 60 13 L 75 26 Z'
                  : 'M 70 29 L 66 17 L 77 26 Z'
              }
              fill={p.innerEar}
            />
          </g>

          {/* Front Ear */}
          <g className={isAlert || isChase ? 'dog-ear-perk' : 'dog-ear-right'}>
            <path
              d={
                p.corgiEars
                  ? 'M 89 27 L 109 6 L 104 34 Z'
                  : 'M 89 26 L 103 11 L 101 33 Z'
              }
              fill={p.coat}
              stroke={p.outline}
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
            <path
              d={
                p.corgiEars
                  ? 'M 91 28 L 104 13 L 100 32 Z'
                  : 'M 91 27 L 99 17 L 98 31 Z'
              }
              fill={p.innerEar}
            />
          </g>

          {/* Plump Chibi Head Cranium */}
          <ellipse
            cx="86"
            cy="41"
            rx="21.5"
            ry="18"
            fill={p.coat}
            stroke={p.outline}
            strokeWidth={strokeW}
          />
          {/* Fluffy cheek tuft */}
          <path
            d="M 66 45 C 62 48, 64 53.5, 69.5 53.5"
            fill={p.cream}
            stroke={p.outline}
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          {/* Cream face mask & soft snout */}
          <path
            d="M 68 45 C 74 39, 86 40, 93 39 C 103 38, 111.5 43, 109.5 50 C 106.5 57.5, 84 59.5, 70.5 54.5 Z"
            fill={p.cream}
          />
          <path
            d="M 99 39 C 108 39, 112.5 45, 109.5 50 C 107.5 54.5, 101 56, 95 55"
            fill="none"
            stroke={p.outline}
            strokeWidth="1.9"
            strokeLinecap="round"
          />

          {/* Breed markings */}
          {p.hasBrowDots && (
            <>
              <ellipse cx="79.5" cy="33" rx="2.6" ry="1.7" fill={p.cream} />
              <ellipse cx="95.5" cy="33" rx="2.6" ry="1.7" fill={p.cream} />
            </>
          )}
          {p.hasBlaze && (
            <path
              d="M 84.5 24 L 91.5 24 L 90.5 39 L 85.5 39 Z"
              fill={p.cream}
            />
          )}

          {/* Eyes */}
          {isPetted || isPraise || isSpinHappy || isStretchBow ? (
            <>
              <path
                d="M 76 40.5 Q 80.5 35.8 85 40.5"
                fill="none"
                stroke={p.outline}
                strokeWidth="2.25"
                strokeLinecap="round"
              />
              <path
                d="M 92 40.5 Q 96.5 35.8 101 40.5"
                fill="none"
                stroke={p.outline}
                strokeWidth="2.25"
                strokeLinecap="round"
              />
            </>
          ) : isShakeOff ? (
            <>
              <path
                d="M 76 38 L 83 41 L 76 43.5"
                fill="none"
                stroke={p.outline}
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M 101 38 L 94 41 L 101 43.5"
                fill="none"
                stroke={p.outline}
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : eyesClosed ? (
            <>
              <path
                d="M 76 41 Q 80.5 44.2 85 41"
                fill="none"
                stroke={p.outline}
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <path
                d="M 92 41 Q 96.5 44.2 101 41"
                fill="none"
                stroke={p.outline}
                strokeWidth="2.1"
                strokeLinecap="round"
              />
            </>
          ) : (
            <>
              <circle
                cx={80.5 + eyeX * 0.45}
                cy={40 + eyeY * 0.45}
                r="3.8"
                fill={p.eyeIris}
              />
              <circle
                cx={80.9 + eyeX * 0.65}
                cy={40 + eyeY * 0.65}
                r="2.3"
                fill={p.eyePupil}
              />
              <circle
                cx={82.1 + eyeX * 0.3}
                cy={38.5 + eyeY * 0.3}
                r="1.4"
                fill="#ffffff"
              />
              <circle
                cx={79.4 + eyeX * 0.25}
                cy={41.4 + eyeY * 0.25}
                r="0.65"
                fill="#ffffff"
                opacity="0.82"
              />

              <circle
                cx={96 + eyeX * 0.45}
                cy={40 + eyeY * 0.45}
                r="3.8"
                fill={p.eyeIris}
              />
              <circle
                cx={96.4 + eyeX * 0.65}
                cy={40 + eyeY * 0.65}
                r="2.3"
                fill={p.eyePupil}
              />
              <circle
                cx={97.6 + eyeX * 0.3}
                cy={38.5 + eyeY * 0.3}
                r="1.4"
                fill="#ffffff"
              />
              <circle
                cx={94.9 + eyeX * 0.25}
                cy={41.4 + eyeY * 0.25}
                r="0.65"
                fill="#ffffff"
                opacity="0.82"
              />
            </>
          )}

          {/* Code Teacher Round Spectacles */}
          {(isTeacherFocus || isAlert) && (
            <g className="dog-glasses">
              <circle
                cx="80.5"
                cy="40"
                r="6.4"
                fill="rgba(255,255,255,0.16)"
                stroke={isAlert ? '#dc2626' : '#2563eb'}
                strokeWidth="1.75"
              />
              <circle
                cx="96"
                cy="40"
                r="6.4"
                fill="rgba(255,255,255,0.16)"
                stroke={isAlert ? '#dc2626' : '#2563eb'}
                strokeWidth="1.75"
              />
              <line
                x1="86.9"
                y1="40"
                x2="89.6"
                y2="40"
                stroke={isAlert ? '#dc2626' : '#2563eb'}
                strokeWidth="1.7"
              />
            </g>
          )}

          {/* Nose */}
          <ellipse cx="104.5" cy="45.2" rx="4.2" ry="3.1" fill={p.nose} />
          <ellipse
            cx="103.3"
            cy="44"
            rx="1.35"
            ry="0.75"
            fill="#ffffff"
            opacity="0.52"
          />

          {/* Mouth & Happy Tongue */}
          {showTongue ? (
            <>
              <path
                d="M 96 49.5 Q 100.5 52.8 104 49.5 Q 106.8 52 108.5 49.5"
                fill="none"
                stroke={p.outline}
                strokeWidth="1.75"
                strokeLinecap="round"
              />
              <path
                className="dog-tongue-pant"
                d="M 99.5 51.2 C 99.5 58.2, 106.2 58.2, 106.2 51.2 Z"
                fill={p.tongue}
                stroke={p.outline}
                strokeWidth="1.45"
              />
            </>
          ) : (
            <path
              d="M 96 49.5 Q 100 52.2 103.5 49.2 Q 106.2 51.8 108 49.5"
              fill="none"
              stroke={p.outline}
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          )}

          {/* Blush cheeks */}
          {(isPetted || isPraise || isSpinHappy) && (
            <>
              <ellipse
                cx="74"
                cy="46.5"
                rx="3.4"
                ry="1.9"
                fill="#f08a9a"
                opacity="0.58"
              />
              <ellipse
                cx="101"
                cy="46.5"
                rx="2.9"
                ry="1.6"
                fill="#f08a9a"
                opacity="0.48"
              />
            </>
          )}
        </g>
      </g>

      {/* Code Teacher Props & Micro-Action Particles */}
      {isReading && (
        <g className="dog-teacher-book">
          <path
            d="M 94 74 L 111 69 L 119 79 L 102 85 Z"
            fill="#f8fafc"
            stroke={p.outline}
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <line
            x1="102"
            y1="75"
            x2="112"
            y2="72"
            stroke="#2563eb"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <line
            x1="104"
            y1="79"
            x2="114"
            y2="76"
            stroke="#2563eb"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>
      )}

      {isGrading && (
        <g className="dog-grading-pen">
          <line
            x1="98"
            y1="78"
            x2="117"
            y2="62"
            stroke="#dc2626"
            strokeWidth="3.3"
            strokeLinecap="round"
          />
          <polygon points="95,81 100,79 97,75" fill="#1e293b" />
        </g>
      )}

      {/* Compact Crisp Alert Badge */}
      {isAlert && (
        <g className="dog-alert-badge">
          <circle
            cx="111"
            cy="18"
            r="7.6"
            fill="#dc2626"
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <text
            x="111"
            y="22"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="11.5"
            fontWeight="800"
          >
            !
          </text>
        </g>
      )}

      {/* Sniffing tiny scent wisps */}
      {isSniff && (
        <g
          className="dog-sniff-wisps"
          stroke="var(--cat-accent, #2563eb)"
          strokeWidth="1.5"
          fill="none"
          strokeLinecap="round"
        >
          <path d="M 114 78 Q 118 74 115 70" />
          <path d="M 119 82 Q 123 79 121 75" opacity="0.7" />
        </g>
      )}

      {/* Shake-off flying fluff particles */}
      {isShakeOff && (
        <g className="dog-shake-drops" fill="var(--cat-accent, #60a5fa)">
          <circle cx="26" cy="28" r="2.2" />
          <circle cx="114" cy="26" r="2.2" />
          <circle cx="56" cy="16" r="1.8" opacity="0.8" />
        </g>
      )}

      {/* Excited digging mini dust puffs */}
      {isDigExcited && (
        <g className="dog-dig-dust" fill={p.coatHighlight} opacity="0.82">
          <circle cx="94" cy="91" r="2.6" />
          <circle cx="101" cy="88" r="2.0" />
          <circle cx="88" cy="87" r="1.8" />
        </g>
      )}

      {/* Curious head-tilt mark */}
      {isHeadTilt && (
        <text
          className="dog-praise-stars"
          x="111"
          y="24"
          fontSize="13"
          fontWeight="800"
          fill="var(--cat-accent, #2563eb)"
        >
          ?
        </text>
      )}

      {/* Celebration stars for praise & happy spin */}
      {(isPraise || isSpinHappy) && (
        <g className="dog-praise-stars">
          <path
            d="M 107 15 L 109 20 L 114 21 L 109 23 L 107 28 L 105 23 L 100 21 L 105 20 Z"
            fill="#f5b841"
          />
          <path
            d="M 62 12 L 63.6 15.6 L 67.2 16.6 L 63.6 18 L 62 21.4 L 60.4 18 L 56.8 16.6 L 60.4 15.6 Z"
            fill="var(--cat-accent, #3b82f6)"
          />
        </g>
      )}
    </svg>
  );
});
