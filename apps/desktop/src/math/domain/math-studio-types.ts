import type { MathProcessConfig } from '../step-through/math-process-types';
import type { MathStoryDeck } from '../step-through/story-deck-types';
import type {
  MathCoordinateView,
  MathObjectKind,
  MathSceneObject,
} from '../scene-graph/math-scene-types';

export type MathDomainKind =
  | 'calculus'
  | 'linear-algebra'
  | 'gradient-3d'
  | 'probability'
  | 'graph-theory'
  | 'vector-field-3d';

export type MathEngineMode = 'realtime' | 'python';
export type MathStudioMiddleTab = 'process' | 'lab' | 'formula' | 'python';

export interface FormulaExpressionItem {
  id: string;
  raw: string;
  color: string;
  visible: boolean;
}

export interface FormulaParameterItem {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  playMode?: 'oscillate' | 'loop' | 'once';
  speed?: number;
}

export type CalculusSubMode = 'integral' | 'tangent' | 'fourier';
export type RiemannMethod = 'left' | 'midpoint' | 'right';
export type FourierWaveKind = 'square' | 'sawtooth' | 'triangle';

export interface CalculusConfig {
  mode: CalculusSubMode;
  expression: string;
  xMin: number;
  xMax: number;
  integralA: number;
  integralB: number;
  riemannSteps: number;
  riemannMethod: RiemannMethod;
  tangentX: number;
  fourierWave: FourierWaveKind;
  fourierTerms: number;
}

export interface LinearAlgebraVector {
  id: string;
  label: string;
  coords: [number, number, number];
  color: string;
}

export interface LinearAlgebraConfig {
  dimension: 2 | 3;
  /** 3x3 row-major matrix; in 2D mode only top-left 2x2 is applied */
  matrix: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  /** Animation interpolation t in [0, 1] from I to A */
  t: number;
  showGrid: boolean;
  showUnitRegion: boolean;
  showEigenvectors: boolean;
  showSvdEllipse?: boolean;
  vectors: LinearAlgebraVector[];
}

export type GradientOptimizerKind = 'sgd' | 'momentum' | 'adam';

export interface Gradient3dConfig {
  expression: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  resolution: number;
  startX: number;
  startY: number;
  learningRate: number;
  steps: number;
  currentStep: number;
  optimizers: GradientOptimizerKind[];
  showTangentPlane: boolean;
  showContours: boolean;
}

export type ProbabilityDistributionKind =
  'normal' | 'binomial' | 'poisson' | 'exponential' | 'beta';

export type ProbabilityMode = 'distribution' | 'clt';
export type CltParentKind = 'exponential' | 'uniform' | 'bimodal' | 'dice';

export interface ProbabilityConfig {
  mode?: ProbabilityMode;
  distribution: ProbabilityDistributionKind;
  /** Normal: mu, sigma */
  mu: number;
  sigma: number;
  /** Binomial: n, p */
  trials: number;
  prob: number;
  /** Poisson / Exponential: lambda */
  lambda: number;
  /** Beta: alpha, beta */
  alpha: number;
  beta: number;
  /** Shaded interval [rangeA, rangeB] for P(a <= X <= b) */
  rangeA: number;
  rangeB: number;
  showCdf: boolean;
  monteCarloSamples: number;
  monteCarloSeed: number;
  /** Central Limit Theorem (Seeing Theory mode) */
  cltParent?: CltParentKind;
  cltSampleSize?: number;
  cltDraws?: number;
}

export type GraphAlgorithmKind = 'bfs' | 'dfs' | 'dijkstra' | 'prim';

export interface GraphTheoryConfig {
  directed: boolean;
  algorithm: GraphAlgorithmKind;
  startNode: string;
  /** Edge list lines: "A B 4" or "A -> B 3" */
  edgesText: string;
  currentStep: number;
  /** Optional user-dragged node positions normalized to [0.08, 0.92] */
  nodePositions?: Record<string, { x: number; y: number }>;
}

export interface VectorField3dConfig {
  uExpr: string;
  vExpr: string;
  wExpr: string;
  bound: number;
  density: number;
  showStreamlines: boolean;
}

export interface MathExperimentDoc {
  id: string;
  folderId: string;
  title: string;
  domain: MathDomainKind;
  engineMode: MathEngineMode;
  middleTab?: MathStudioMiddleTab;
  notes: string;
  calculus: CalculusConfig;
  linearAlgebra: LinearAlgebraConfig;
  gradient3d: Gradient3dConfig;
  probability: ProbabilityConfig;
  graphTheory: GraphTheoryConfig;
  vectorField3d: VectorField3dConfig;
  formulaExpressions?: FormulaExpressionItem[];
  formulaParams?: FormulaParameterItem[];
  surfaceSections?: import('../solvers/surface-analysis').SavedSection[];
  fieldProblem?: import('../solvers/field-equations').FieldProblem;
  sceneObjects?: MathSceneObject[];
  coordinateView?: MathCoordinateView;
  storyDeck?: MathStoryDeck;
  processConfig?: MathProcessConfig;
  pythonCode: string;
  pythonCustomized: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MathFolder {
  id: string;
  name: string;
  domainHint?: MathDomainKind;
  createdAt: number;
}

export interface MathStudioVault {
  version: 1;
  folders: MathFolder[];
  experiments: MathExperimentDoc[];
  activeExperimentId: string;
}

export interface MathFavoriteItem {
  id: string;
  title: string;
  note?: string;
  kind: MathObjectKind;
  latex: string;
  object: MathSceneObject;
  params?: FormulaParameterItem[];
  createdAt: number;
  updatedAt: number;
}

export const MATH_FAVORITE_DND_MIME = 'application/x-seamind-math-favorite';

export interface MathDomainMeta {
  kind: MathDomainKind;
  label: string;
  shortLabel: string;
  engineBadge: string;
  description: string;
  defaultFolderName: string;
}

export const MATH_DOMAIN_LIST: readonly MathDomainMeta[] = [
  {
    kind: 'calculus',
    label: '微积分与积分',
    shortLabel: '微积分',
    engineBadge: 'ECharts 2D',
    description: '函数曲线、动态导数切线、黎曼和定积分与傅里叶级数分解',
    defaultFolderName: '微积分与积分',
  },
  {
    kind: 'linear-algebra',
    label: '线性代数与变换',
    shortLabel: '线代矩阵',
    engineBadge: 'Three.js 3D',
    description: '2×2 / 3×3 矩阵线性变换网格形变、基向量、特征向量与行列式',
    defaultFolderName: '线性代数与矩阵',
  },
  {
    kind: 'gradient-3d',
    label: '3D 曲面与梯度下降',
    shortLabel: '曲面优化',
    engineBadge: 'Three.js 3D',
    description:
      '多元损失曲面、等高线、切平面与 SGD / Momentum / Adam 轨迹对比',
    defaultFolderName: '曲面与梯度下降',
  },
  {
    kind: 'probability',
    label: '概率论与分布',
    shortLabel: '概率统计',
    engineBadge: 'ECharts 2D',
    description:
      '正态/二项/泊松/指数/Beta 分布 PDF/CDF、区间概率与蒙特卡洛抽样',
    defaultFolderName: '概率论与随机过程',
  },
  {
    kind: 'graph-theory',
    label: '图论与算法',
    shortLabel: '图论算法',
    engineBadge: 'SVG 图引擎',
    description:
      '有向/无向带权图编辑、可拖拽布局与 BFS / DFS / Dijkstra / Prim 步进',
    defaultFolderName: '图论与离散结构',
  },
  {
    kind: 'vector-field-3d',
    label: '三维向量场',
    shortLabel: '3D 向量场',
    engineBadge: 'Three.js 3D',
    description: '空间三维向量场箭头阵列、旋度/散度感知与 RK4 流线轨迹',
    defaultFolderName: '向量场与场论',
  },
];

export const MATH_DOMAIN_BY_KIND: Record<MathDomainKind, MathDomainMeta> =
  Object.fromEntries(
    MATH_DOMAIN_LIST.map((item) => [item.kind, item]),
  ) as Record<MathDomainKind, MathDomainMeta>;

export const SEAMIND_MATH_STUDIO_OPEN_EVENT = 'seamind:math-studio-open';
export const SEAMIND_MATH_STUDIO_CHANGED_EVENT = 'seamind:math-studio-changed';

export interface MathStudioOpenEventDetail {
  experimentId?: string;
}

export function createDefaultCalculusConfig(): CalculusConfig {
  return {
    mode: 'integral',
    expression: 'sin(x) + 0.35 * x^2 / 4 + 1.2',
    xMin: -4,
    xMax: 6,
    integralA: 0,
    integralB: 4,
    riemannSteps: 16,
    riemannMethod: 'midpoint',
    tangentX: 1.2,
    fourierWave: 'square',
    fourierTerms: 5,
  };
}

export function createDefaultLinearAlgebraConfig(): LinearAlgebraConfig {
  return {
    dimension: 2,
    matrix: [
      [1.8, 0.7, 0],
      [0.4, 1.2, 0],
      [0, 0, 1],
    ],
    t: 1,
    showGrid: true,
    showUnitRegion: true,
    showEigenvectors: true,
    showSvdEllipse: false,
    vectors: [
      { id: 'v1', label: 'v₁', coords: [1, 1, 0], color: '#f59e0b' },
      { id: 'v2', label: 'v₂', coords: [-1, 1.5, 0], color: '#ec4899' },
    ],
  };
}

export function createDefaultGradient3dConfig(): Gradient3dConfig {
  return {
    expression: '0.28 * x^2 + 0.85 * y^2 + 0.25 * sin(1.6 * x) * cos(1.6 * y)',
    xMin: -3.2,
    xMax: 3.2,
    yMin: -3.2,
    yMax: 3.2,
    resolution: 40,
    startX: -2.6,
    startY: 2.3,
    learningRate: 0.14,
    steps: 45,
    currentStep: 45,
    optimizers: ['sgd', 'momentum', 'adam'],
    showTangentPlane: true,
    showContours: true,
  };
}

export function createDefaultProbabilityConfig(): ProbabilityConfig {
  return {
    mode: 'distribution',
    distribution: 'normal',
    mu: 0,
    sigma: 1,
    trials: 20,
    prob: 0.45,
    lambda: 4,
    alpha: 2.5,
    beta: 5,
    rangeA: -1,
    rangeB: 1.5,
    showCdf: true,
    monteCarloSamples: 1200,
    monteCarloSeed: 42,
    cltParent: 'exponential',
    cltSampleSize: 8,
    cltDraws: 1200,
  };
}

export const FORMULA_EXPRESSION_PALETTE = [
  '#0ea5e9',
  '#f59e0b',
  '#10b981',
  '#a855f7',
  '#ec4899',
  '#ef4444',
] as const;

export function createDefaultFormulaExpressions(): FormulaExpressionItem[] {
  return [
    {
      id: 'fx-1',
      raw: 'a * sin(k * x)',
      color: FORMULA_EXPRESSION_PALETTE[0],
      visible: true,
    },
    {
      id: 'fx-2',
      raw: 'd/dx (a * sin(k * x))',
      color: FORMULA_EXPRESSION_PALETTE[1],
      visible: true,
    },
  ];
}

export function createDefaultFormulaParams(): FormulaParameterItem[] {
  return [
    { name: 'a', value: 1.4, min: -4, max: 4, step: 0.1 },
    { name: 'k', value: 1.5, min: 0.2, max: 5, step: 0.1 },
  ];
}

export function createDefaultGraphTheoryConfig(): GraphTheoryConfig {
  return {
    directed: false,
    algorithm: 'dijkstra',
    startNode: 'A',
    edgesText: [
      'A B 4',
      'A C 2',
      'B C 1',
      'B D 5',
      'C D 8',
      'C E 10',
      'D E 2',
      'D F 6',
      'E F 3',
    ].join('\n'),
    currentStep: 0,
  };
}

export function createDefaultVectorField3dConfig(): VectorField3dConfig {
  return {
    uExpr: '-y',
    vExpr: 'x',
    wExpr: '0.35 * sin(x) * cos(y) - 0.15 * z',
    bound: 2.2,
    density: 5,
    showStreamlines: true,
  };
}
