import type { FormulaParameterItem } from '../domain/math-studio-types';
import {
  evaluateMathScene,
  type EvaluatedMathScene,
} from '../scene-graph/math-scene-evaluator';
import {
  createDefaultCoordinateView,
  createSceneObjectByKind,
  type MathCoordinateView,
  type MathSceneObject,
} from '../scene-graph/math-scene-types';
import type {
  MathStoryDeck,
  MathStoryEase,
  MathStorySlide,
  MathStoryTrack,
} from './story-deck-types';

export interface EvaluatedStoryFrame {
  slide: MathStorySlide;
  slideIndex: number;
  totalSlides: number;
  tau: number;
  effectiveObjects: MathSceneObject[];
  effectiveView: MathCoordinateView;
  effectiveParams: FormulaParameterItem[];
  evaluatedScene: EvaluatedMathScene;
}

export function applyStoryEase(
  t: number,
  ease: MathStoryEase = 'cubicInOut',
): number {
  const x = Math.max(0, Math.min(1, t));
  if (ease === 'linear') return x;
  if (ease === 'quadOut') return 1 - (1 - x) * (1 - x);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerpNum(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/**
 * Evaluates a MathStoryDeck at (slideIndex, tau in [0, 1]), applying MathBox-style
 * slide visibility (reveal) and continuous property tracks (param / bend / reveal / opacity / matrixT).
 */
export function evaluateStoryDeckAt(
  deck: MathStoryDeck,
  slideIndex: number,
  tau: number,
): EvaluatedStoryFrame {
  const safeIdx = Math.max(
    0,
    Math.min(Math.max(0, deck.slides.length - 1), slideIndex),
  );
  const slide = deck.slides[safeIdx] ?? {
    id: 'fallback',
    phaseLabel: '演示',
    title: '初始画布',
    narration: '当前步骤无脚本配置。',
    formulaLatex: '',
    visibleObjectIds: deck.objects.map((o) => o.id),
    tracks: [],
  };

  // Start from deck baseline + apply final values of ALL prior slides' tracks so state accumulates cleanly!
  const effectiveView: MathCoordinateView = {
    ...deck.view,
    clipPlane: { ...deck.view.clipPlane },
  };
  const paramMap = new Map<string, FormulaParameterItem>(
    deck.params.map((p) => [p.name, { ...p }]),
  );
  const objMap = new Map<string, MathSceneObject>(
    deck.objects.map((o) => [
      o.id,
      {
        ...o,
        style: { ...o.style },
        domain: { ...o.domain },
        matrixData: o.matrixData ? { ...o.matrixData } : undefined,
      },
    ]),
  );

  const applyTrackValue = (track: MathStoryTrack, val: number) => {
    if (track.target === 'view:bend') {
      effectiveView.bend = Math.max(0, Math.min(1, val));
      return;
    }
    if (track.target.startsWith('param:')) {
      const name = track.target.slice(6);
      const existing = paramMap.get(name);
      if (existing) {
        existing.value = val;
      } else {
        paramMap.set(name, {
          name,
          value: val,
          min: Math.min(track.from, track.to) - 1,
          max: Math.max(track.from, track.to) + 1,
          step: 0.05,
        });
      }
      return;
    }
    if (track.target.startsWith('object:')) {
      const [, objId, prop] = track.target.split(':');
      if (!objId) return;
      const obj = objMap.get(objId);
      if (!obj) return;
      if (prop === 'reveal') {
        obj.revealProgress = Math.max(0.01, Math.min(1, val));
      } else if (prop === 'opacity') {
        obj.style.opacity = Math.max(0, Math.min(1, val));
      } else if (prop === 'matrixT' && obj.matrixData) {
        obj.matrixData.t = Math.max(0, Math.min(1, val));
      }
    }
  };

  // Accumulate finished state of previous slides
  for (let i = 0; i < safeIdx; i += 1) {
    const prevSlide = deck.slides[i];
    if (!prevSlide) continue;
    for (const tr of prevSlide.tracks) {
      applyTrackValue(tr, tr.to);
    }
  }

  // Apply current slide's interpolated tracks at tau
  for (const tr of slide.tracks) {
    const eased = applyStoryEase(tau, tr.ease ?? 'cubicInOut');
    applyTrackValue(tr, lerpNum(tr.from, tr.to, eased));
  }

  // Apply MathBox reveal visibility filter
  const visibleSet = new Set(slide.visibleObjectIds);
  const effectiveObjects = Array.from(objMap.values()).map((obj) => ({
    ...obj,
    visible: visibleSet.has(obj.id),
  }));
  const effectiveParams = Array.from(paramMap.values());
  const evaluatedScene = evaluateMathScene(
    effectiveObjects,
    effectiveParams,
    effectiveView,
  );

  return {
    slide,
    slideIndex: safeIdx,
    totalSlides: deck.slides.length,
    tau,
    effectiveObjects,
    effectiveView,
    effectiveParams,
    evaluatedScene,
  };
}

/**
 * Compiles any arbitrary user-authored Object Workbench scene into an editable multi-step
 * MathStoryDeck (progressive object reveal + optional coordinate bend + parameter sweep).
 */
export function composeStoryDeckFromScene(
  title: string,
  objects: readonly MathSceneObject[],
  view: MathCoordinateView,
  params: readonly FormulaParameterItem[],
): MathStoryDeck {
  const safeObjects =
    objects.length > 0
      ? objects.map((o) => ({
          ...o,
          style: { ...o.style },
          domain: { ...o.domain },
        }))
      : [createSceneObjectByKind('explicit-2d', 0)];
  const safeParams = params.map((p) => ({ ...p }));
  const slides: MathStorySlide[] = [];
  const revealedIds: string[] = [];

  const isBendable =
    view.space === 'polar' ||
    view.space === 'spherical' ||
    view.space === 'stereographic';

  // Step-by-step reveal of each object in the scene
  safeObjects.forEach((obj, idx) => {
    revealedIds.push(obj.id);
    const tracks: MathStoryTrack[] = [];
    if (obj.kind === 'matrix-transform') {
      tracks.push({
        target: `object:${obj.id}:matrixT`,
        label: `${obj.label} 线性形变 t`,
        from: 0,
        to: 1,
        ease: 'cubicInOut',
      });
    } else if (
      obj.kind === 'explicit-2d' ||
      obj.kind === 'polar-2d' ||
      obj.kind === 'parametric-curve' ||
      obj.kind === 'ode-system'
    ) {
      tracks.push({
        target: `object:${obj.id}:reveal`,
        label: `${obj.label} 路径生长`,
        from: 0.02,
        to: 1,
        ease: 'cubicInOut',
      });
    } else {
      tracks.push({
        target: `object:${obj.id}:opacity`,
        label: `${obj.label} 渐显`,
        from: 0.05,
        to: obj.style.opacity,
        ease: 'quadOut',
      });
    }

    if (idx === 0 && isBendable) {
      tracks.push({
        target: 'view:bend',
        label: '笛卡尔初始展开',
        from: 0,
        to: 0,
        ease: 'linear',
      });
    }

    slides.push({
      id: `sl-obj-${idx + 1}`,
      phaseLabel: idx === 0 ? '构造基底' : `叠加对象 ${idx + 1}`,
      title: `引入「${obj.label}」`,
      narration:
        idx === 0
          ? `首先在坐标系中绘制「${obj.label}」（${obj.raw}），建立核心几何参照。`
          : `在保留已有几何对象的基础上，叠加上「${obj.label}」观察两者空间关系。`,
      formulaLatex: obj.raw || obj.label,
      changedTokens: [obj.label],
      visibleObjectIds: [...revealedIds],
      tracks,
    });
  });

  // Add MathBox coordinate bend morph slide if Polar/Spherical/Stereographic
  if (isBendable) {
    slides.push({
      id: 'sl-coord-bend',
      phaseLabel: '空间弯曲',
      title: `连续弯曲变换：笛卡尔 → ${view.space === 'polar' ? '极坐标' : view.space === 'spherical' ? '球坐标' : '球极投影'}`,
      narration:
        '沿着 Bend 0 → 1 连续形变，直观理解同一解析方程在平直空间与弯曲坐标系之间的拓扑对应。',
      formulaLatex:
        view.space === 'polar'
          ? '(x, y) = (r\\cos\\theta,\\; r\\sin\\theta)'
          : '(\\theta, \\phi, r) \\mapsto (r\\cos\\phi\\cos\\theta,\\; r\\cos\\phi\\sin\\theta,\\; r\\sin\\phi)',
      changedTokens: ['Bend: 0 → 1'],
      visibleObjectIds: [...revealedIds],
      tracks: [
        {
          target: 'view:bend',
          label: '坐标系连续弯曲 Bend',
          from: 0,
          to: 1,
          ease: 'cubicInOut',
        },
      ],
    });
  }

  // Add parameter sweep slide if free parameters exist
  if (safeParams.length > 0) {
    const p0 = safeParams[0]!;
    slides.push({
      id: `sl-param-${p0.name}`,
      phaseLabel: '参数扰动',
      title: `连续调节参数 ${p0.name} 观察形态演化`,
      narration: `将自由参数 ${p0.name} 从 ${p0.min} 连续扫描至 ${p0.max}，检验几何特征随参数变化的灵敏度。`,
      formulaLatex: `${p0.name} \\in [${p0.min},\\; ${p0.max}]`,
      changedTokens: [`${p0.name}: ${p0.min} → ${p0.max}`],
      visibleObjectIds: [...revealedIds],
      tracks: [
        {
          target: `param:${p0.name}`,
          label: `参数 ${p0.name}`,
          from: Math.max(p0.min, p0.value - (p0.max - p0.min) * 0.35),
          to: Math.min(p0.max, p0.value + (p0.max - p0.min) * 0.35),
          ease: 'cubicInOut',
        },
      ],
    });
  }

  return {
    id: `deck-${Date.now().toString(36)}`,
    title: `${title} · 推演故事板`,
    source: 'custom',
    objects: safeObjects,
    view: { ...view, bend: isBendable ? 0 : view.bend },
    params: safeParams,
    slides,
    currentSlideIndex: 0,
  };
}

export type BuiltinStoryTemplateId =
  'polar-bend-story' | 'fourier-square-story' | 'lorenz-butterfly-story';

export function createBuiltinStoryDeck(
  id: BuiltinStoryTemplateId,
): MathStoryDeck {
  if (id === 'polar-bend-story') {
    const rose = createSceneObjectByKind('polar-2d', 0, {
      id: 'st-polar-rose',
      label: '玫瑰曲线 r(θ)',
      raw: 'r(theta) = a * cos(k * theta) + 0.5',
      color: '#0ea5e9',
    });
    const refCircle = createSceneObjectByKind('polar-2d', 1, {
      id: 'st-polar-ref',
      label: '参考基圆 r=1.5',
      raw: 'r(theta) = 1.5',
      color: '#f59e0b',
      style: { lineWidth: 1.4, stroke: 'dashed', opacity: 0.72 },
    });
    const view: MathCoordinateView = {
      ...createDefaultCoordinateView('polar'),
      bend: 0,
      tickUnit: 'pi',
      range: [
        [-Math.PI, Math.PI],
        [-3, 3],
        [-3, 3],
      ],
    };
    return {
      id: 'deck-polar-bend',
      title: '极坐标连续弯曲推演',
      source: 'preset',
      objects: [rose, refCircle],
      view,
      params: [
        { name: 'a', value: 1.5, min: 0.2, max: 3, step: 0.05 },
        { name: 'k', value: 3, min: 1, max: 7, step: 1 },
      ],
      currentSlideIndex: 0,
      slides: [
        {
          id: 'pb-1',
          phaseLabel: '平直展开',
          title: 'Step 1 · 笛卡尔坐标下的余弦波',
          narration:
            '在 Bend=0 时，横轴是角度 θ、纵轴是半径 r，r(θ)=1.5cos(3θ)+0.5 只是一条普通的周期余弦波。',
          formulaLatex: 'r(\\theta) = 1.5\\cos(3\\theta) + 0.5',
          changedTokens: ['θ ∈ [0, 2π]'],
          visibleObjectIds: [rose.id],
          tracks: [
            { target: 'view:bend', label: '平直展开', from: 0, to: 0 },
            {
              target: `object:${rose.id}:reveal`,
              label: '曲线描边生长',
              from: 0.02,
              to: 1,
              ease: 'cubicInOut',
            },
          ],
        },
        {
          id: 'pb-2',
          phaseLabel: '空间弯曲',
          title: 'Step 2 · 将横轴 θ 连续卷曲成极坐标圆环',
          narration:
            '拖动时间轴观察：当空间弯曲度 Bend 从 0 连续升到 1，原本水平的 θ 轴收拢为圆周，波峰自然化作玫瑰花瓣！',
          formulaLatex:
            '(x, y) = \\big(r(\\theta)\\cos\\theta,\\; r(\\theta)\\sin\\theta\\big)',
          changedTokens: ['Bend: 0 → 1'],
          visibleObjectIds: [rose.id, refCircle.id],
          tracks: [
            {
              target: 'view:bend',
              label: '空间弯曲 Bend',
              from: 0,
              to: 1,
              ease: 'cubicInOut',
            },
          ],
          guess: {
            id: 'pb-guess-1',
            prompt:
              '当 k = 3 且弯曲完成（Bend = 1）时，cos(3θ) 会形成几片主花瓣？',
            hint: '奇数 k 的玫瑰线 r = a cos(kθ) 在 [0, π] 就已完成一次闭合。',
            expectedNumber: 3,
            tolerance: 0.1,
            answerDisplay: '3 片主花瓣',
          },
        },
        {
          id: 'pb-3',
          phaseLabel: '频率演化',
          title: 'Step 3 · 提高角频率 k: 3 → 6 观察花瓣倍增',
          narration:
            '保持极坐标形态不变，把频率参数 k 从 3 提高到 6，直观对比奇偶频率对应的花瓣对称性变化。',
          formulaLatex:
            'r(\\theta) = 1.5\\cos(k\\theta) + 0.5,\\quad k: 3 \\to 6',
          changedTokens: ['k: 3 → 6'],
          visibleObjectIds: [rose.id, refCircle.id],
          tracks: [
            {
              target: 'param:k',
              label: '角频率 k',
              from: 3,
              to: 6,
              ease: 'cubicInOut',
            },
          ],
        },
      ],
    };
  }

  if (id === 'fourier-square-story') {
    const h1 = createSceneObjectByKind('explicit-2d', 0, {
      id: 'fs-h1',
      label: '基频 N=1',
      raw: '(4/pi) * sin(x)',
      color: '#94a3b8',
      style: {
        lineWidth: 1.5,
        stroke: 'dashed',
        opacity: 0.72,
        showKeyPoints: false,
      },
      domain: { min: -6.28, max: 6.28, samples: 280 },
    });
    const h3 = createSceneObjectByKind('explicit-2d', 1, {
      id: 'fs-h3',
      label: '3 阶部分和',
      raw: '(4/pi) * sum(k=1..3, sin((2*k-1)*x)/(2*k-1))',
      color: '#0ea5e9',
      style: {
        lineWidth: 2.0,
        stroke: 'solid',
        opacity: 0.95,
        showKeyPoints: false,
      },
      domain: { min: -6.28, max: 6.28, samples: 300 },
    });
    const h9 = createSceneObjectByKind('explicit-2d', 2, {
      id: 'fs-h9',
      label: '9 阶部分和 (Gibbs)',
      raw: '(4/pi) * sum(k=1..9, sin((2*k-1)*x)/(2*k-1))',
      color: '#f59e0b',
      style: {
        lineWidth: 2.1,
        stroke: 'solid',
        opacity: 1,
        showKeyPoints: false,
      },
      domain: { min: -6.28, max: 6.28, samples: 360 },
    });
    return {
      id: 'deck-fourier-square',
      title: '傅里叶级数逼近方波推演',
      source: 'preset',
      objects: [h1, h3, h9],
      view: {
        ...createDefaultCoordinateView('cartesian-2d'),
        tickUnit: 'pi',
        range: [
          [-6.28, 6.28],
          [-2.2, 2.2],
          [-2, 2],
        ],
      },
      params: [],
      currentSlideIndex: 0,
      slides: [
        {
          id: 'fs-1',
          phaseLabel: '基频分解',
          title: 'Step 1 · 仅保留第一项基频正弦波',
          narration:
            '方波是奇函数，傅里叶展开仅含奇数次正弦项；第 1 项 (4/π)sin(x) 给出主周期轮廓。',
          formulaLatex: 'S_1(x) = \\frac{4}{\\pi}\\sin x',
          changedTokens: ['N = 1'],
          visibleObjectIds: [h1.id],
          tracks: [
            {
              target: `object:${h1.id}:reveal`,
              label: '基频生长',
              from: 0.02,
              to: 1,
            },
          ],
        },
        {
          id: 'fs-2',
          phaseLabel: '高频叠加',
          title: 'Step 2 · 叠加 3 次与 5 次谐波削平波顶',
          narration:
            '加入高频奇次谐波后，原本圆润的波峰迅速变平，过零点边缘明显变陡。',
          formulaLatex:
            'S_3(x) = \\frac{4}{\\pi}\\left(\\sin x + \\frac{\\sin 3x}{3} + \\frac{\\sin 5x}{5}\\right)',
          changedTokens: ['+ sin(3x)/3', '+ sin(5x)/5'],
          visibleObjectIds: [h1.id, h3.id],
          tracks: [
            {
              target: `object:${h3.id}:reveal`,
              label: '3 阶部分和生长',
              from: 0.02,
              to: 1,
            },
          ],
        },
        {
          id: 'fs-3',
          phaseLabel: 'Gibbs 现象',
          title: 'Step 3 · 9 阶逼近与间断点吉布斯过冲',
          narration:
            '即使叠加到 9 项，在 x = 0, ±π 跳变间断点附近仍存在约 9% 的固定过冲尖角，这就是著名的 Gibbs 现象。',
          formulaLatex:
            'S_9(x) = \\frac{4}{\\pi}\\sum_{k=1}^{9}\\frac{\\sin((2k-1)x)}{2k-1}',
          changedTokens: ['N = 9', 'Gibbs ~9% 过冲'],
          visibleObjectIds: [h1.id, h3.id, h9.id],
          tracks: [
            {
              target: `object:${h9.id}:reveal`,
              label: '9 阶波形生长',
              from: 0.02,
              to: 1,
            },
          ],
        },
      ],
    };
  }

  // Lorenz Butterfly Chaos Story
  const trajA = createSceneObjectByKind('ode-system', 0, {
    id: 'st-lor-a',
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
  });
  const trajB = createSceneObjectByKind('ode-system', 1, {
    id: 'st-lor-b',
    label: '微扰轨线 B (x₀=0.11)',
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
  });

  return {
    id: 'deck-lorenz-butterfly',
    title: '洛伦兹混沌与蝴蝶效应推演',
    source: 'preset',
    objects: [trajA, trajB],
    view: createDefaultCoordinateView('cartesian-3d'),
    params: [],
    currentSlideIndex: 0,
    slides: [
      {
        id: 'lor-1',
        phaseLabel: '奇异吸引子',
        title: 'Step 1 · 追踪单条洛伦兹相空间轨线',
        narration:
          '在 σ=10, ρ=28, β=8/3 下，轨迹在左右两个不稳定平衡点之间非周期盘旋，构成蝴蝶状奇异吸引子。',
        formulaLatex:
          '\\dot{x}=10(y-x),\\; \\dot{y}=x(28-z)-y,\\; \\dot{z}=xy-\\tfrac{8}{3}z',
        changedTokens: ['x₀ = 0.10'],
        visibleObjectIds: [trajA.id],
        tracks: [
          {
            target: `object:${trajA.id}:reveal`,
            label: '轨线 A 时间演化',
            from: 0.04,
            to: 0.55,
            ease: 'linear',
          },
        ],
      },
      {
        id: 'lor-2',
        phaseLabel: '初值敏感性',
        title: 'Step 2 · 注入 Δx₀ = 0.01 微扰观察双轨同步',
        narration:
          '初期两条轨线几乎完全重合，说明短时间尺度内非线性系统仍是确定且可预测的。',
        formulaLatex: '\\Delta \\mathbf{r}_0 = (0.01,\\; 0,\\; 0)',
        changedTokens: ['+ 扰动轨线 B'],
        visibleObjectIds: [trajA.id, trajB.id],
        tracks: [
          {
            target: `object:${trajA.id}:reveal`,
            label: '轨线 A 前半程',
            from: 0.04,
            to: 0.42,
            ease: 'linear',
          },
          {
            target: `object:${trajB.id}:reveal`,
            label: '轨线 B 前半程',
            from: 0.04,
            to: 0.42,
            ease: 'linear',
          },
        ],
      },
      {
        id: 'lor-3',
        phaseLabel: '指数分岔',
        title: 'Step 3 · 穿越鞍点后的混沌分道扬镳',
        narration:
          '继续演化到 t 后期，0.01 的微小差异按正李雅普诺夫指数放大，两条轨线落入完全不同的蝴蝶翅膀！',
        formulaLatex:
          '\\|\\delta \\mathbf{r}(t)\\| \\approx \\|\\delta \\mathbf{r}_0\\| e^{\\lambda t},\\quad \\lambda > 0',
        changedTokens: ['混沌分岔 λ > 0'],
        visibleObjectIds: [trajA.id, trajB.id],
        tracks: [
          {
            target: `object:${trajA.id}:reveal`,
            label: '轨线 A 完整演化',
            from: 0.42,
            to: 1,
            ease: 'linear',
          },
          {
            target: `object:${trajB.id}:reveal`,
            label: '轨线 B 完整演化',
            from: 0.42,
            to: 1,
            ease: 'linear',
          },
        ],
      },
    ],
  };
}
