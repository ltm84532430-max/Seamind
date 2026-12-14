import type { FormulaParameterItem } from '../domain/math-studio-types';
import type {
  MathCoordinateView,
  MathSceneObject,
} from '../scene-graph/math-scene-types';
import type {
  MathGuessChallenge,
  MathProcessAlgebraPayload,
  Matrix3x3,
} from './math-process-types';

/**
 * MathBox Present / Slide / Step / Track inspired universal mathematical story protocol.
 * Replaces rigid hardcoded templates with composable slides driving arbitrary scene objects,
 * free parameters, coordinate space bending, reveal progress, and camera keyframes.
 */
export type MathStoryEase = 'linear' | 'cubicInOut' | 'quadOut';

export interface MathStoryTrack {
  /**
   * Target path:
   * - `param:<name>` (animate free slider parameter)
   * - `view:bend` (animate coordinate bend 0 -> 1)
   * - `object:<id>:reveal` (animate Manim-style arc-length progressive drawing 0 -> 1)
   * - `object:<id>:opacity` (fade in/out 0 -> 1)
   * - `object:<id>:matrixT` (animate matrix transform t 0 -> 1)
   */
  target: string;
  label?: string;
  from: number;
  to: number;
  ease?: MathStoryEase;
}

export interface MathStoryCameraKeyframe {
  position: [number, number, number];
  target: [number, number, number];
}

export interface MathStorySlide {
  id: string;
  phaseLabel: string;
  title: string;
  narration: string;
  formulaLatex: string;
  /** Tokens newly introduced or transformed vs previous slide (TransformMatchingTex style) */
  changedTokens?: string[];
  /** Explicit subset of object IDs visible during this slide (MathBox reveal) */
  visibleObjectIds: string[];
  /** Continuous property tracks animated as tau progresses 0 -> 1 */
  tracks: MathStoryTrack[];
  camera?: MathStoryCameraKeyframe;
  guess?: MathGuessChallenge;
  algebraOverlay?: MathProcessAlgebraPayload;
}

export interface MatrixChainFactor {
  id: string;
  label: string;
  matrix: Matrix3x3;
  color: string;
}

export interface MatrixChainProcessConfig {
  dimension: 2 | 3;
  /** Applied right-to-left: factors[0] is applied first, then factors[1], etc. */
  factors: MatrixChainFactor[];
  showReverseCompare: boolean;
}

export interface MathStoryDeck {
  id: string;
  title: string;
  source: 'custom' | 'agent' | 'matrix-chain' | 'preset';
  objects: MathSceneObject[];
  view: MathCoordinateView;
  params: FormulaParameterItem[];
  slides: MathStorySlide[];
  currentSlideIndex: number;
}
