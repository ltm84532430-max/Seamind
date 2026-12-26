import type { Matrix3x3 } from '../step-through/math-process-types';
import { defaultSurfaceDomain } from './surface-domain';
import {
  FORMULA_EXPRESSION_PALETTE,
  type FormulaExpressionItem,
  type FormulaParameterItem,
} from '../domain/math-studio-types';

export type MathCoordSpace =
  'cartesian-2d' | 'cartesian-3d' | 'polar' | 'spherical' | 'stereographic';

export type MathTickUnit = 'decimal' | 'pi' | 'log';

export type MathViewportToolMode = 'orbit' | 'drag' | 'probe';

export type MathStrokeStyle = 'solid' | 'dashed' | 'dotted';

export type MathObjectKind =
  | 'explicit-2d'
  | 'implicit-2d'
  | 'polar-2d'
  | 'parametric-curve'
  | 'surface-3d'
  | 'matrix-transform'
  | 'vector'
  | 'vector-field'
  | 'ode-system'
  | 'point-plane'
  | 'inequality-2d';

export interface MathClipPlaneConfig {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  value: number;
}

export interface MathCoordinateView {
  space: MathCoordSpace;
  /** MathBox-style continuous coordinate bend: 0 = Euclidean Cartesian, 1 = full Polar/Spherical/Stereographic */
  bend: number;
  /** [xMin, xMax], [yMin, yMax], [zMin, zMax] */
  range: [[number, number], [number, number], [number, number]];
  tickUnit: MathTickUnit;
  showGrid: boolean;
  showAxes: boolean;
  aspectLock: boolean;
  clipPlane: MathClipPlaneConfig;
}

export interface MathObjectStyle {
  lineWidth: number;
  stroke: MathStrokeStyle;
  opacity: number;
  wireframe?: boolean;
  showContours?: boolean;
  showSurfaceGrid?: boolean;
  showKeyPoints?: boolean;
  showDerivative?: boolean;
  showIntegral?: boolean;
  integralA?: number;
  integralB?: number;
}

export interface MathObjectDomain {
  min: number;
  max: number;
  min2?: number;
  max2?: number;
  samples: number;
  surfaceBoundary?: 'disk' | 'square' | 'custom';
  customBounds?: [number, number, number, number];
}

export interface MathMatrixObjectData {
  dimension: 2 | 3;
  matrix: Matrix3x3;
  t: number;
  showGrid: boolean;
  showUnitRegion: boolean;
  showSvd: boolean;
  showEigen: boolean;
}

export interface MathVectorObjectData {
  origin: [number, number, number];
  tip: [number, number, number];
  is3d: boolean;
}

export interface MathPointPlaneData {
  mode: 'point' | 'plane';
  coords: [number, number, number];
  normal: [number, number, number];
  rhs: number;
  /** Draw origin-to-plane piercing normal vector & foot marker (default true) */
  showNormal?: boolean;
}

export interface MathOdeObjectData {
  dxExpr: string;
  dyExpr: string;
  dzExpr: string;
  initial: [number, number, number];
  dt: number;
  steps: number;
  /** Fraction [0.05..1] of trail drawn with fading opacity (MathBox history wake) */
  trailFraction: number;
  is3d: boolean;
}

export interface MathSceneObject {
  id: string;
  kind: MathObjectKind;
  label: string;
  /** Formula / LaTeX / concise expression text */
  raw: string;
  color: string;
  visible: boolean;
  style: MathObjectStyle;
  domain: MathObjectDomain;
  /** 0..1 progressive arc-length reveal (Manim Create / MathBox reveal) */
  revealProgress?: number;
  matrixData?: MathMatrixObjectData;
  vectorData?: MathVectorObjectData;
  pointPlaneData?: MathPointPlaneData;
  odeData?: MathOdeObjectData;
  inequalityOp?: '<=' | '>=' | '<' | '>';
}

export interface MathObjectKindMeta {
  kind: MathObjectKind;
  label: string;
  shortTag: string;
  category: 'curve' | 'space3d' | 'linalg' | 'dynamics';
  description: string;
  defaultRaw: string;
}

export const MATH_OBJECT_KIND_LIST: readonly MathObjectKindMeta[] = [
  {
    kind: 'explicit-2d',
    label: '显式函数 y = f(x)',
    shortTag: '函数',
    category: 'curve',
    description: '支持符号求导、定积分阴影、零点与极值探针',
    defaultRaw: 'a * sin(k * x)',
  },
  {
    kind: 'implicit-2d',
    label: '隐函数 F(x, y) = 0',
    shortTag: '隐式',
    category: 'curve',
    description: '等值线追踪，支持心形线、椭圆曲线与双曲线',
    defaultRaw: '(x^2 + y^2 - a)^3 - x^2 * y^3 = 0',
  },
  {
    kind: 'polar-2d',
    label: '极坐标曲线 r(θ)',
    shortTag: '极坐标',
    category: 'curve',
    description: '支持笛卡尔展开 ↔ 极坐标连续弯曲形变',
    defaultRaw: 'r(theta) = a * cos(k * theta)',
  },
  {
    kind: 'inequality-2d',
    label: '不等式可行域',
    shortTag: '区域',
    category: 'curve',
    description: 'y ≤ f(x) 或 F(x,y) ≤ 0 半透明阴影区域',
    defaultRaw: 'y <= a * cos(x) + 0.5',
  },
  {
    kind: 'parametric-curve',
    label: '参数曲线 r(t)',
    shortTag: '参数',
    category: 'space3d',
    description: '2D/3D 空间参数曲线、切向量与路径渐生动画',
    defaultRaw: 'r(t) = (a * cos(t), a * sin(t), 0.22 * t)',
  },
  {
    kind: 'surface-3d',
    label: '3D 曲面 z = f(x, y)',
    shortTag: '曲面',
    category: 'space3d',
    description: '抗锯齿等高线着色、线框叠层与 X/Y/Z 剖切面',
    defaultRaw: 'z = a * (x^2 - y^2) * 0.25 + 0.35 * sin(k * x)',
  },
  {
    kind: 'matrix-transform',
    label: '矩阵线性变换',
    shortTag: '矩阵',
    category: 'linalg',
    description: '可视化格子编辑、网格形变、基向量拖拽与 SVD 椭圆',
    defaultRaw: 'A = [[1.6, 0.5], [0.2, 1.2]]',
  },
  {
    kind: 'vector',
    label: '交互向量',
    shortTag: '向量',
    category: 'linalg',
    description: '画布直接拖拽端点，实时读出模长与夹角',
    defaultRaw: 'v = (2, 1.5, 0)',
  },
  {
    kind: 'point-plane',
    label: '空间点 / 平面',
    shortTag: '点面',
    category: 'linalg',
    description: '可拖拽控制点或三维方程平面 ax + by + cz = d',
    defaultRaw: 'x + y + z = 1',
  },
  {
    kind: 'vector-field',
    label: '三维向量场 F(x,y,z)',
    shortTag: '场',
    category: 'dynamics',
    description: '空间箭头阵列与 RK4 流线轨迹',
    defaultRaw: 'F(x,y,z) = (-y, x, 0.35 * sin(x) * cos(y) - 0.15 * z)',
  },
  {
    kind: 'ode-system',
    label: 'ODE 动力系统 (Lorenz)',
    shortTag: 'ODE',
    category: 'dynamics',
    description: 'RK4 常微分方程轨线与渐隐历史尾迹',
    defaultRaw: 'lorenz(10, 28, 8/3)',
  },
];

export const MATH_OBJECT_KIND_BY_ID: Record<
  MathObjectKind,
  MathObjectKindMeta
> = Object.fromEntries(MATH_OBJECT_KIND_LIST.map((m) => [m.kind, m])) as Record<
  MathObjectKind,
  MathObjectKindMeta
>;

export function createDefaultCoordinateView(
  space: MathCoordSpace = 'cartesian-2d',
): MathCoordinateView {
  return {
    space,
    bend:
      space === 'polar' || space === 'spherical' || space === 'stereographic'
        ? 1
        : 0,
    range: [
      [-5, 5],
      [-5, 5],
      [-4, 4],
    ],
    tickUnit: 'decimal',
    showGrid: true,
    showAxes: true,
    aspectLock: true,
    clipPlane: {
      enabled: false,
      axis: 'z',
      value: 0,
    },
  };
}

export function createSceneObjectByKind(
  kind: MathObjectKind,
  index = 0,
  overrides?: Partial<MathSceneObject>,
): MathSceneObject {
  const meta = MATH_OBJECT_KIND_BY_ID[kind];
  const color =
    overrides?.color ??
    FORMULA_EXPRESSION_PALETTE[index % FORMULA_EXPRESSION_PALETTE.length]!;
  const id =
    overrides?.id ??
    `mo-${kind.slice(0, 3)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

  const base: MathSceneObject = {
    id,
    kind,
    label: overrides?.label ?? `${meta.shortTag} ${index + 1}`,
    raw: overrides?.raw ?? meta.defaultRaw,
    color,
    visible: overrides?.visible ?? true,
    revealProgress: overrides?.revealProgress ?? 1,
    style: {
      lineWidth: kind === 'vector' || kind === 'matrix-transform' ? 2.2 : 1.9,
      stroke: 'solid',
      opacity:
        kind === 'surface-3d' ? 1 : kind === 'inequality-2d' ? 0.28 : 0.96,
      wireframe: false,
      showContours: kind === 'surface-3d',
      showKeyPoints: kind === 'explicit-2d',
      showDerivative: false,
      showIntegral: false,
      integralA: 0,
      integralB: 3.14,
      ...overrides?.style,
    },
    domain:
      kind === 'surface-3d'
        ? defaultSurfaceDomain(overrides?.domain)
        : {
            min: kind === 'polar-2d' ? 0 : kind === 'parametric-curve' ? 0 : -5,
            max:
              kind === 'polar-2d'
                ? Number((2 * Math.PI).toFixed(3))
                : kind === 'parametric-curve'
                  ? Number((4 * Math.PI).toFixed(3))
                  : 5,
            min2: -3.5,
            max2: 3.5,
            samples:
              kind === 'implicit-2d' ? 72 : kind === 'vector-field' ? 5 : 240,
            ...overrides?.domain,
          },
  };

  if (kind === 'matrix-transform') {
    base.matrixData = overrides?.matrixData ?? {
      dimension: 2,
      matrix: [
        [1.6, 0.5, 0],
        [0.2, 1.2, 0],
        [0, 0, 1],
      ],
      t: 1,
      showGrid: true,
      showUnitRegion: true,
      showSvd: true,
      showEigen: false,
    };
  } else if (kind === 'vector') {
    base.vectorData = overrides?.vectorData ?? {
      origin: [0, 0, 0],
      tip: [2, 1.5, 0],
      is3d: false,
    };
  } else if (kind === 'point-plane') {
    base.pointPlaneData = overrides?.pointPlaneData ?? {
      mode: 'plane',
      coords: [1, 1, 1],
      normal: [1, 1, 1],
      rhs: 1.2,
    };
  } else if (kind === 'ode-system') {
    base.odeData = overrides?.odeData ?? {
      dxExpr: '10 * (y - x)',
      dyExpr: 'x * (28 - z) - y',
      dzExpr: 'x * y - (8 / 3) * z',
      initial: [0.1, 0.0, 0.0],
      dt: 0.008,
      steps: 2200,
      trailFraction: 0.72,
      is3d: true,
    };
  } else if (kind === 'inequality-2d') {
    base.inequalityOp = overrides?.inequalityOp ?? '<=';
  }

  return {
    ...base,
    ...overrides,
    style: { ...base.style, ...overrides?.style },
    domain: { ...base.domain, ...overrides?.domain },
  };
}

/**
 * Infers the most accurate MathObjectKind from a raw user formula string so
 * legacy FormulaExpressionItem entries migrate losslessly into MathSceneObjects.
 */
export function inferObjectKindFromRaw(raw: string): MathObjectKind {
  const s = raw.trim();
  if (!s) return 'explicit-2d';
  if (/^lorenz\s*\(/i.test(s) || /^ode\s*:/i.test(s)) return 'ode-system';
  if (/^(?:F|V)\s*\(\s*x\s*,\s*y\s*,\s*z\s*\)\s*=/i.test(s))
    return 'vector-field';
  if (/^[a-zA-Z]\s*\(\s*t\s*\)\s*=\s*\(/i.test(s)) return 'parametric-curve';
  if (
    /^r\s*\(\s*(?:theta|θ|\\theta)\s*\)\s*=/i.test(s) ||
    (/^r\s*=/i.test(s) && /(?:theta|θ|\\theta)/i.test(s))
  ) {
    return 'polar-2d';
  }
  if (/^z\s*=/i.test(s) || /^f\s*\(\s*x\s*,\s*y\s*\)\s*=/i.test(s))
    return 'surface-3d';
  if (/\[\[[\s\S]+\]\]/.test(s) || /\\begin\{[pbv]?matrix\}/.test(s)) {
    return 'matrix-transform';
  }
  if (/^(?:v|u|w)\s*=\s*\(\s*[^,]+,\s*[^,]+\)/i.test(s)) return 'vector';
  if (/(<=|>=|≤|≥)/.test(s)) return 'inequality-2d';
  if (
    s.includes('=') &&
    !/^(?:y|f\s*\(\s*x\s*\))\s*=/i.test(s) &&
    !/^int\s*\(/i.test(s) &&
    !/^sum\s*\(/i.test(s) &&
    /\by\b/.test(s)
  ) {
    return 'implicit-2d';
  }
  return 'explicit-2d';
}

export function migrateLegacyExpressionToSceneObject(
  item: FormulaExpressionItem,
  index: number,
): MathSceneObject {
  const kind = inferObjectKindFromRaw(item.raw);
  return createSceneObjectByKind(kind, index, {
    id: item.id,
    raw: item.raw,
    color: item.color,
    visible: item.visible,
  });
}

export interface MathScenePreset {
  id: string;
  label: string;
  category: string;
  description: string;
  view: MathCoordinateView;
  objects: MathSceneObject[];
  params: FormulaParameterItem[];
}

export function getMathScenePresets(): MathScenePreset[] {
  return [
    {
      id: 'preset-polar-bend',
      label: '极坐标弯曲展开',
      category: '坐标变换',
      description: '拖动 Bend 0→1，直观观察笛卡尔正弦波实时弯曲为极坐标玫瑰线',
      view: {
        ...createDefaultCoordinateView('polar'),
        bend: 0.85,
        tickUnit: 'pi',
        range: [
          [-Math.PI, Math.PI],
          [-3.2, 3.2],
          [-3, 3],
        ],
      },
      objects: [
        createSceneObjectByKind('polar-2d', 0, {
          id: 'obj-polar-rose',
          label: '玫瑰曲线 r(θ)',
          raw: 'r(theta) = a * cos(k * theta) + 0.6',
          color: '#0ea5e9',
        }),
        createSceneObjectByKind('polar-2d', 1, {
          id: 'obj-polar-card',
          label: '心形参考线',
          raw: 'r(theta) = 1.2 + 0.8 * sin(theta)',
          color: '#f59e0b',
          style: { lineWidth: 1.5, stroke: 'dashed', opacity: 0.78 },
        }),
      ],
      params: [
        { name: 'a', value: 1.5, min: 0.2, max: 3.0, step: 0.05 },
        { name: 'k', value: 3, min: 1, max: 8, step: 1 },
      ],
    },
    {
      id: 'preset-lorenz-chaos',
      label: '洛伦兹混沌吸引子 (ODE)',
      category: '动力系统',
      description:
        '双初值 RK4 三维轨线 + 历史尾迹，直观展示蝴蝶效应对初值的敏感性',
      view: {
        ...createDefaultCoordinateView('cartesian-3d'),
        range: [
          [-3.5, 3.5],
          [-3.5, 3.5],
          [-3.5, 3.5],
        ],
      },
      objects: [
        createSceneObjectByKind('ode-system', 0, {
          id: 'obj-lorenz-a',
          label: '轨线 A (x₀=0.10)',
          raw: 'lorenz(10, 28, 8/3)',
          color: '#0ea5e9',
          odeData: {
            dxExpr: '10 * (y - x)',
            dyExpr: 'x * (28 - z) - y',
            dzExpr: 'x * y - (8 / 3) * z',
            initial: [0.1, 0, 0],
            dt: 0.008,
            steps: 2400,
            trailFraction: 0.78,
            is3d: true,
          },
        }),
        createSceneObjectByKind('ode-system', 1, {
          id: 'obj-lorenz-b',
          label: '扰动轨线 B (x₀=0.11)',
          raw: 'lorenz(10, 28, 8/3)',
          color: '#ec4899',
          odeData: {
            dxExpr: '10 * (y - x)',
            dyExpr: 'x * (28 - z) - y',
            dzExpr: 'x * y - (8 / 3) * z',
            initial: [0.11, 0, 0],
            dt: 0.008,
            steps: 2400,
            trailFraction: 0.78,
            is3d: true,
          },
        }),
      ],
      params: [],
    },
    {
      id: 'preset-calculus-suite',
      label: '函数 + 符号导 + 积分面积',
      category: '微积分',
      description: '含自动零点/极值探针、精确符号导数与 QUADPACK 定积分阴影',
      view: {
        ...createDefaultCoordinateView('cartesian-2d'),
        tickUnit: 'pi',
        range: [
          [-6.28, 6.28],
          [-3.5, 3.5],
          [-3, 3],
        ],
      },
      objects: [
        createSceneObjectByKind('explicit-2d', 0, {
          id: 'obj-calc-f',
          label: '原函数 f(x)',
          raw: 'a * sin(k * x) + 0.3 * cos(x)',
          color: '#0ea5e9',
          style: {
            lineWidth: 2.2,
            stroke: 'solid',
            opacity: 1,
            showKeyPoints: true,
            showIntegral: true,
            integralA: 0,
            integralB: 3.14,
          },
        }),
        createSceneObjectByKind('explicit-2d', 1, {
          id: 'obj-calc-df',
          label: "一阶导 f'(x)",
          raw: 'd/dx (a * sin(k * x) + 0.3 * cos(x))',
          color: '#f59e0b',
          style: { lineWidth: 1.7, stroke: 'dashed', opacity: 0.88 },
        }),
      ],
      params: [
        { name: 'a', value: 1.5, min: -3, max: 3, step: 0.05 },
        { name: 'k', value: 1.2, min: 0.2, max: 4, step: 0.05 },
      ],
    },
    {
      id: 'preset-3d-mixed',
      label: '3D 曲面 + 螺旋曲线 + 空间向量',
      category: '多对象混排',
      description: '多几何原语同屏混排：等高线曲面 + 空间参数轨线 + 可拖拽向量',
      view: createDefaultCoordinateView('cartesian-3d'),
      objects: [
        createSceneObjectByKind('surface-3d', 0, {
          id: 'obj-mix-surf',
          label: '鞍面 z = f(x,y)',
          raw: 'z = 0.22 * a * (x^2 - y^2) + 0.3 * cos(k * x)',
          color: '#0ea5e9',
          style: {
            lineWidth: 1.5,
            stroke: 'solid',
            opacity: 0.82,
            showContours: true,
            wireframe: false,
          },
        }),
        createSceneObjectByKind('parametric-curve', 1, {
          id: 'obj-mix-curve',
          label: '空间螺旋线 r(t)',
          raw: 'r(t) = (2 * cos(t), 2 * sin(t), 0.16 * t - 1.2)',
          color: '#f59e0b',
          style: { lineWidth: 2.3, stroke: 'solid', opacity: 1 },
        }),
        createSceneObjectByKind('vector', 2, {
          id: 'obj-mix-vec',
          label: '法向参考向量',
          raw: 'v = (1.5, 1.2, 2.0)',
          color: '#10b981',
          vectorData: {
            origin: [0, 0, 0],
            tip: [1.5, 1.2, 2.0],
            is3d: true,
          },
        }),
      ],
      params: [
        { name: 'a', value: 1.0, min: -2, max: 2, step: 0.05 },
        { name: 'k', value: 1.5, min: 0.5, max: 4, step: 0.05 },
      ],
    },
    {
      id: 'preset-matrix-svd',
      label: '矩阵变换 + 可拖拽交互向量',
      category: '线性代数',
      description:
        '画布直接拖动向量末端或编辑矩阵格子，实时联动 SVD 奇异椭圆与特征值',
      view: createDefaultCoordinateView('cartesian-2d'),
      objects: [
        createSceneObjectByKind('matrix-transform', 0, {
          id: 'obj-mat-main',
          label: '变换矩阵 A',
          raw: 'A = [[1.7, 0.6], [0.3, 1.2]]',
          color: '#0ea5e9',
          matrixData: {
            dimension: 2,
            matrix: [
              [1.7, 0.6, 0],
              [0.3, 1.2, 0],
              [0, 0, 1],
            ],
            t: 1,
            showGrid: true,
            showUnitRegion: true,
            showSvd: true,
            showEigen: true,
          },
        }),
        createSceneObjectByKind('vector', 1, {
          id: 'obj-vec-probe',
          label: '测试向量 v',
          raw: 'v = (1.2, 1.0, 0)',
          color: '#f59e0b',
          vectorData: {
            origin: [0, 0, 0],
            tip: [1.2, 1.0, 0],
            is3d: false,
          },
        }),
      ],
      params: [],
    },
    {
      id: 'preset-implicit-ineq',
      label: '心形隐函数 + 不等式区域',
      category: '解析几何',
      description: 'Marching Squares 隐函数轮廓与半透明可行域叠加',
      view: createDefaultCoordinateView('cartesian-2d'),
      objects: [
        createSceneObjectByKind('implicit-2d', 4, {
          id: 'obj-cardioid',
          label: '心形隐函数',
          raw: '(x^2 + y^2 - a)^3 - x^2 * y^3 = 0',
          color: '#ec4899',
        }),
        createSceneObjectByKind('inequality-2d', 2, {
          id: 'obj-ineq-region',
          label: '抛物可行域',
          raw: 'y <= -0.35 * x^2 + 1.6',
          color: '#10b981',
          inequalityOp: '<=',
        }),
      ],
      params: [{ name: 'a', value: 1.2, min: 0.4, max: 2.4, step: 0.05 }],
    },
  ];
}
