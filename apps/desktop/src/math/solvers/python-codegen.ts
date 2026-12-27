import type {
  FormulaParameterItem,
  MathExperimentDoc,
} from '../domain/math-studio-types';
import type {
  MathCoordinateView,
  MathSceneObject,
} from '../scene-graph/math-scene-types';
import type { MathStoryDeck } from '../step-through/story-deck-types';
import {
  DISK_WARP_INSET,
  resolveSurfaceDomain,
} from '../scene-graph/surface-domain';

function pythonDiskCoordinates(u: string, v: string, radius: number) {
  const coord = (a: string, b: string) =>
    `${a} * np.sqrt(1 - 0.5 * (${b} / ${radius})**2) * np.where(${b} == 0, 1, ${DISK_WARP_INSET})`;
  return `${coord(u, v)}, ${coord(v, u)}`;
}

function toPythonExpr(expr: string): string {
  return expr
    .replace(/\^/g, '**')
    .replace(/\bpi\b/g, 'np.pi')
    .replace(/\bsin\(/g, 'np.sin(')
    .replace(/\bcos\(/g, 'np.cos(')
    .replace(/\btan\(/g, 'np.tan(')
    .replace(/\bexp\(/g, 'np.exp(')
    .replace(/\blog\(/g, 'np.log(')
    .replace(/\bln\(/g, 'np.log(')
    .replace(/\bsqrt\(/g, 'np.sqrt(')
    .replace(/\babs\(/g, 'np.abs(');
}

function toSympyExpr(expr: string): string {
  return expr.replace(/\^/g, '**').replace(/\bln\(/g, 'log(');
}

function formatPyMatrix(
  m: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ],
  dim: 2 | 3,
): string {
  return dim === 2
    ? `[ [${m[0][0]}, ${m[0][1]}], [${m[1][0]}, ${m[1][1]}] ]`
    : `[ [${m[0].join(', ')}], [${m[1].join(', ')}], [${m[2].join(', ')}] ]`;
}

export function generatePythonForSceneObjects(
  title: string,
  objects: readonly MathSceneObject[],
  view: MathCoordinateView,
  params: readonly FormulaParameterItem[],
): string {
  const lines: string[] = [
    `# Seamind Math 工坊 · 对象工坊同步脚本 (${title})`,
    `import numpy as np`,
    `import matplotlib.pyplot as plt`,
    ``,
    `# 自由参数`,
  ];
  if (params.length === 0) {
    lines.push(`# (无自由参数)`);
  } else {
    for (const p of params) {
      lines.push(`${p.name} = ${p.value}`);
    }
  }
  lines.push(``);

  const visible = objects.filter((o) => o.visible);
  const is3d =
    view.space === 'cartesian-3d' ||
    view.space === 'spherical' ||
    view.space === 'stereographic' ||
    visible.some(
      (o) =>
        o.kind === 'surface-3d' ||
        o.kind === 'ode-system' ||
        o.kind === 'parametric-curve' ||
        o.kind === 'vector-field',
    );

  if (is3d) {
    lines.push(`fig = plt.figure(figsize=(8.2, 6.2), dpi=130)`);
    lines.push(`ax = fig.add_subplot(111, projection='3d')`);
  } else {
    lines.push(`fig, ax = plt.subplots(figsize=(8.2, 5.2), dpi=130)`);
  }

  visible.forEach((obj, idx) => {
    lines.push(``, `# 对象 ${idx + 1}: ${obj.label} (${obj.kind})`);
    if (obj.kind === 'explicit-2d') {
      const rhs =
        obj.raw.replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '').trim() || '0';
      lines.push(
        `x_${idx} = np.linspace(${obj.domain.min}, ${obj.domain.max}, ${obj.domain.samples})`,
      );
      lines.push(
        `y_${idx} = ${toPythonExpr(rhs).replace(/\bx\b/g, `x_${idx}`)}`,
      );
      lines.push(
        `ax.plot(x_${idx}, y_${idx}, color="${obj.color}", lw=${obj.style.lineWidth}, label=${JSON.stringify(obj.label)})`,
      );
    } else if (obj.kind === 'polar-2d') {
      const rhs =
        obj.raw.replace(/^r\s*(?:\(\s*theta\s*\))?\s*=\s*/i, '').trim() || '1';
      lines.push(
        `theta_${idx} = np.linspace(${obj.domain.min}, ${obj.domain.max}, ${obj.domain.samples})`,
      );
      lines.push(
        `r_${idx} = ${toPythonExpr(rhs).replace(/\btheta\b/g, `theta_${idx}`)}`,
      );
      lines.push(
        `ax.plot(r_${idx} * np.cos(theta_${idx}), r_${idx} * np.sin(theta_${idx}), color="${obj.color}", lw=${obj.style.lineWidth}, label=${JSON.stringify(obj.label)})`,
      );
    } else if (obj.kind === 'surface-3d') {
      const rhs =
        obj.raw.replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i, '').trim() ||
        'x**2 - y**2';
      const domain = resolveSurfaceDomain(obj.domain);
      lines.push(
        `xs = np.linspace(${domain.min}, ${domain.max}, ${domain.samples + 1})`,
        `ys = np.linspace(${domain.min2 ?? domain.min}, ${domain.max2 ?? domain.max}, ${domain.samples + 1})`,
        `X, Y = np.meshgrid(xs, ys)`,
      );
      if (domain.surfaceBoundary === 'disk') {
        lines.push(`X, Y = ${pythonDiskCoordinates('X', 'Y', domain.max)}`);
      }
      lines.push(
        `Z = ${toPythonExpr(rhs).replace(/\bx\b/g, 'X').replace(/\by\b/g, 'Y')}`,
        `ax.plot_surface(X, Y, np.broadcast_to(Z, X.shape), cmap="viridis", alpha=${obj.style.opacity}, rstride=1, cstride=1, linewidth=0)`,
      );
    } else if (obj.kind === 'ode-system' && obj.odeData) {
      const ode = obj.odeData;
      lines.push(`def ode_${idx}(state):`);
      lines.push(`    x, y, z = state`);
      lines.push(
        `    return np.array([${toPythonExpr(ode.dxExpr)}, ${toPythonExpr(ode.dyExpr)}, ${toPythonExpr(ode.dzExpr)}], dtype=float)`,
      );
      lines.push(`pts_${idx} = np.zeros((${ode.steps}, 3))`);
      lines.push(`pts_${idx}[0] = [${ode.initial.join(', ')}]`);
      lines.push(`dt_${idx} = ${ode.dt}`);
      lines.push(`for i in range(1, ${ode.steps}):`);
      lines.push(`    s = pts_${idx}[i - 1]`);
      lines.push(`    k1 = ode_${idx}(s)`);
      lines.push(`    k2 = ode_${idx}(s + 0.5 * dt_${idx} * k1)`);
      lines.push(`    k3 = ode_${idx}(s + 0.5 * dt_${idx} * k2)`);
      lines.push(`    k4 = ode_${idx}(s + dt_${idx} * k3)`);
      lines.push(
        `    pts_${idx}[i] = s + (dt_${idx} / 6.0) * (k1 + 2*k2 + 2*k3 + k4)`,
      );
      lines.push(
        `ax.plot(pts_${idx}[:, 0], pts_${idx}[:, 1], pts_${idx}[:, 2], color="${obj.color}", lw=1.2, label=${JSON.stringify(obj.label)})`,
      );
    } else if (obj.kind === 'vector' && obj.vectorData) {
      const [ox, oy, oz] = obj.vectorData.origin;
      const [tx, ty, tz] = obj.vectorData.tip;
      if (is3d) {
        lines.push(
          `ax.quiver(${ox}, ${oy}, ${oz}, ${tx - ox}, ${ty - oy}, ${tz - oz}, color="${obj.color}")`,
        );
      } else {
        lines.push(
          `ax.quiver(${ox}, ${oy}, ${tx - ox}, ${ty - oy}, angles='xy', scale_units='xy', scale=1, color="${obj.color}")`,
        );
      }
    } else if (obj.kind === 'matrix-transform' && obj.matrixData) {
      lines.push(
        `M_${idx} = np.array(${formatPyMatrix(obj.matrixData.matrix, obj.matrixData.dimension)}, dtype=float)`,
      );
      lines.push(
        `print(${JSON.stringify(obj.label)}, "det =", np.linalg.det(M_${idx}), "eigvals =", np.linalg.eigvals(M_${idx}))`,
      );
    }
  });

  if (!is3d) {
    lines.push(``, `ax.axhline(0, color="#888", lw=0.7)`);
    lines.push(`ax.axvline(0, color="#888", lw=0.7)`);
    lines.push(`ax.grid(alpha=0.25)`);
  }
  lines.push(`ax.set_title(${JSON.stringify(title)})`);
  lines.push(`try: ax.legend()`);
  lines.push(`except Exception: pass`);
  lines.push(`plt.tight_layout()`);
  lines.push(`plt.show()`);
  return lines.join('\n');
}

export function generateManimCeScript(
  title: string,
  objects: readonly MathSceneObject[],
  view: MathCoordinateView,
  storyDeck?: MathStoryDeck,
): string {
  const is3d =
    view.space === 'cartesian-3d' ||
    view.space === 'spherical' ||
    objects.some(
      (o) =>
        o.kind === 'surface-3d' ||
        o.kind === 'ode-system' ||
        o.kind === 'parametric-curve',
    );

  const lines: string[] = [
    `# Seamind Math 工坊 · Manim Community Edition (ManimCE) 动画脚本`,
    `# 本地运行命令: manim -pql scene.py SeamindMathScene`,
    `from manim import *`,
    `import numpy as np`,
    ``,
    `class SeamindMathScene(${is3d ? 'ThreeDScene' : 'Scene'}):`,
    `    def construct(self):`,
    `        title = Text(${JSON.stringify(title)}, font_size=28).to_edge(UP)`,
    `        self.play(Write(title))`,
  ];

  if (is3d) {
    lines.push(
      `        self.set_camera_orientation(phi=65 * DEGREES, theta=-45 * DEGREES)`,
    );
    lines.push(
      `        axes = ThreeDAxes(x_range=[-4, 4, 1], y_range=[-4, 4, 1], z_range=[-3, 3, 1])`,
    );
  } else {
    lines.push(
      `        axes = Axes(x_range=[-5, 5, 1], y_range=[-4, 4, 1], axis_config={"include_tip": True})`,
    );
  }
  lines.push(`        self.play(Create(axes))`);

  objects
    .filter((o) => o.visible)
    .slice(0, 6)
    .forEach((obj, idx) => {
      lines.push(`        # ${obj.label}: ${obj.raw}`);
      if (obj.kind === 'explicit-2d') {
        const rhs =
          obj.raw.replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '').trim() ||
          'np.sin(x)';
        lines.push(
          `        curve_${idx} = axes.plot(lambda x: ${toPythonExpr(rhs)}, color="${obj.color}", stroke_width=2.2)`,
        );
        lines.push(`        self.play(Create(curve_${idx}), run_time=1.4)`);
      } else if (obj.kind === 'polar-2d') {
        const rhs =
          obj.raw.replace(/^r\s*(?:\(\s*theta\s*\))?\s*=\s*/i, '').trim() ||
          'np.cos(3*theta)';
        lines.push(
          `        polar_${idx} = ParametricFunction(lambda t: axes.c2p((${toPythonExpr(rhs).replace(/\btheta\b/g, 't')}) * np.cos(t), (${toPythonExpr(rhs).replace(/\btheta\b/g, 't')}) * np.sin(t)), t_range=[${obj.domain.min}, ${obj.domain.max}], color="${obj.color}")`,
        );
        lines.push(`        self.play(Create(polar_${idx}), run_time=1.8)`);
      } else if (obj.kind === 'surface-3d') {
        const rhs =
          obj.raw
            .replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i, '')
            .trim() || '0.25*(x**2 - y**2)';
        const domain = resolveSurfaceDomain(obj.domain);
        const coordinates =
          domain.surfaceBoundary === 'disk'
            ? pythonDiskCoordinates('u', 'v', domain.max)
            : 'u, v';
        lines.push(
          `        def point_${idx}(u, v):`,
          `            x, y = ${coordinates}`,
          `            return axes.c2p(x, y, ${toPythonExpr(rhs)})`,
          `        surf_${idx} = Surface(point_${idx}, u_range=[${domain.min}, ${domain.max}], v_range=[${domain.min2 ?? domain.min}, ${domain.max2 ?? domain.max}], resolution=(24, 24))`,
        );
        lines.push(`        self.play(Create(surf_${idx}), run_time=2.0)`);
      } else if (obj.kind === 'vector' && obj.vectorData) {
        const [tx, ty] = obj.vectorData.tip;
        lines.push(
          `        vec_${idx} = Arrow(axes.c2p(0, 0), axes.c2p(${tx}, ${ty}), buff=0, color="${obj.color}", stroke_width=2.5)`,
        );
        lines.push(`        self.play(GrowArrow(vec_${idx}))`);
      }
    });

  if (storyDeck && storyDeck.slides.length > 0) {
    lines.push(``);
    lines.push(
      `        # 故事板推演步骤注释（共 ${storyDeck.slides.length} 步）`,
    );
    for (const sl of storyDeck.slides) {
      lines.push(`        # [${sl.phaseLabel}] ${sl.title}: ${sl.narration}`);
    }
  }
  lines.push(`        self.wait(1.5)`);
  return lines.join('\n');
}

export function generatePythonCodeForExperiment(
  doc: MathExperimentDoc,
): string {
  if (
    doc.middleTab === 'formula' &&
    doc.sceneObjects &&
    doc.sceneObjects.length > 0 &&
    doc.coordinateView
  ) {
    return generatePythonForSceneObjects(
      doc.title,
      doc.sceneObjects,
      doc.coordinateView,
      doc.formulaParams ?? [],
    );
  }
  if (doc.middleTab === 'process' && doc.processConfig) {
    const pc = doc.processConfig;
    if (pc.kind === 'story-deck' && doc.storyDeck) {
      return generatePythonForSceneObjects(
        doc.storyDeck.title,
        doc.storyDeck.objects,
        doc.storyDeck.view,
        doc.storyDeck.params,
      );
    }
    if (pc.kind === 'matrix-chain' && pc.matrixChain) {
      const mc = pc.matrixChain;
      const defs = mc.factors
        .map(
          (f, i) =>
            `M_${i + 1} = np.array(${formatPyMatrix(f.matrix, mc.dimension)}, dtype=float)  # ${f.label}`,
        )
        .join('\n');
      const prodExpr = mc.factors
        .map((_, i) => `M_${i + 1}`)
        .reverse()
        .join(' @ ');
      return [
        `# Seamind Math 工坊 · 任意长度矩阵连乘链校验 (${doc.title})`,
        `import numpy as np`,
        ``,
        defs,
        `P = ${prodExpr}`,
        `print("最终复合矩阵 P =\\n", P)`,
        `print("det(P) =", round(float(np.linalg.det(P)), 6))`,
      ].join('\n');
    }
    switch (pc.kind) {
      case 'matrix-multiply': {
        const { dimension: dim, matrixA, matrixB } = pc.matrixMultiply;
        return [
          `# Seamind Math 工坊 · 分步推演验证: 矩阵乘法 A · B (${doc.title})`,
          `import numpy as np`,
          `import matplotlib.pyplot as plt`,
          ``,
          `A = np.array(${formatPyMatrix(matrixA, dim)}, dtype=float)`,
          `B = np.array(${formatPyMatrix(matrixB, dim)}, dtype=float)`,
          `C_ab = A @ B`,
          `C_ba = B @ A`,
          ``,
          `print("步骤 1 · 右乘矩阵 B =\\n", B)`,
          `print("步骤 2 · 复合矩阵 A @ B =\\n", C_ab)`,
          `print("交换对比 B @ A =\\n", C_ba)`,
          `print(f"det(A)={np.linalg.det(A):.4f}, det(B)={np.linalg.det(B):.4f}, det(A@B)={np.linalg.det(C_ab):.4f}")`,
          `print("逐格点积校验:")`,
          `for i in range(A.shape[0]):`,
          `    for j in range(B.shape[1]):`,
          `        print(f"  C[{i+1},{j+1}] = Row_{i+1}(A) · Col_{j+1}(B) = {float(np.dot(A[i, :], B[:, j])):.4f}")`,
          ``,
          `if A.shape == (2, 2):`,
          `    sq = np.array([[0, 1, 1, 0, 0], [0, 0, 1, 1, 0]], dtype=float)`,
          `    fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.6), dpi=130)`,
          `    for ax, mat, title, col in [`,
          `        (axes[0], B, "Step 1: B (Apply First)", "#0ea5e9"),`,
          `        (axes[1], C_ab, "Step 2: A @ B", "#f59e0b"),`,
          `        (axes[2], C_ba, "Compare: B @ A", "#a855f7"),`,
          `    ]:`,
          `        t_sq = mat @ sq`,
          `        ax.fill(t_sq[0], t_sq[1], alpha=0.22, color=col)`,
          `        ax.plot(t_sq[0], t_sq[1], color=col, lw=2)`,
          `        ax.axhline(0, color="#888", lw=0.7)`,
          `        ax.axvline(0, color="#888", lw=0.7)`,
          `        ax.set_aspect("equal")`,
          `        ax.grid(alpha=0.25)`,
          `        ax.set_title(title)`,
          `    plt.tight_layout()`,
          `    plt.show()`,
        ].join('\n');
      }

      case 'svd-decompose': {
        const mat = pc.svdDecompose?.matrix ?? [
          [1.9, 0.9, 0],
          [0.3, 0.85, 0],
          [0, 0, 1],
        ];
        return [
          `# Seamind Math 工坊 · SVD 奇异值分解 UΣV^T 三阶段推演 (${doc.title})`,
          `import numpy as np`,
          `import matplotlib.pyplot as plt`,
          ``,
          `A = np.array(${formatPyMatrix(mat, 2)}, dtype=float)`,
          `U, S, Vt = np.linalg.svd(A)`,
          `Sigma = np.diag(S)`,
          `print("U =\\n", U)`,
          `print("Singular values σ =", S)`,
          `print("V^T =\\n", Vt)`,
          `print("重构误差 ||U @ Σ @ V^T - A|| =", np.linalg.norm(U @ Sigma @ Vt - A))`,
          ``,
          `theta = np.linspace(0, 2 * np.pi, 180)`,
          `circle = np.vstack([np.cos(theta), np.sin(theta)])`,
          `fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.6), dpi=130)`,
          `for ax, M, title, col in [`,
          `    (axes[0], Vt, "Stage 1: V^T (Rotate)", "#0ea5e9"),`,
          `    (axes[1], Sigma @ Vt, "Stage 2: Σ V^T (Stretch)", "#f59e0b"),`,
          `    (axes[2], U @ Sigma @ Vt, "Stage 3: U Σ V^T = A", "#10b981"),`,
          `]:`,
          `    ell = M @ circle`,
          `    ax.plot(ell[0], ell[1], color=col, lw=2.2)`,
          `    ax.quiver(0, 0, M[0,0], M[1,0], angles='xy', scale_units='xy', scale=1, color='#ef4444')`,
          `    ax.quiver(0, 0, M[0,1], M[1,1], angles='xy', scale_units='xy', scale=1, color='#22c55e')`,
          `    ax.set_aspect("equal"); ax.grid(alpha=0.25); ax.set_title(title)`,
          `plt.tight_layout()`,
          `plt.show()`,
        ].join('\n');
      }

      case 'integral-process': {
        const ip = pc.integralProcess;
        const pyExpr = toPythonExpr(ip.expression);
        return [
          `# Seamind Math 工坊 · 定积分四阶段推演 (${doc.title})`,
          `import numpy as np`,
          `from scipy.integrate import quad`,
          ``,
          `def f(x):`,
          `    return ${pyExpr}`,
          ``,
          `exact, err_est = quad(f, ${ip.a}, ${ip.b})`,
          `print(f"Gauss-Kronrod 精确积分 = {exact:.8f} (估计误差 {err_est:.2e})")`,
          `for n in [${ip.subintervals}, ${ip.subintervals * 2}, ${ip.subintervals * 4}, 100]:`,
          `    dx = (${ip.b} - ${ip.a}) / n`,
          `    xm = np.linspace(${ip.a} + 0.5 * dx, ${ip.b} - 0.5 * dx, n)`,
          `    rsum = float(np.sum(f(xm)) * dx)`,
          `    print(f"  n={n:3d}: 黎曼中点和 = {rsum:.6f}, 误差 = {abs(rsum - exact):.6e}")`,
        ].join('\n');
      }

      case 'taylor-expansion': {
        const tp = pc.taylorExpansion;
        const spExpr = toSympyExpr(tp.expression);
        return [
          `# Seamind Math 工坊 · SymPy 精确泰勒级数推演 (${doc.title})`,
          `import sympy as sp`,
          `x = sp.Symbol('x')`,
          `f = sp.sympify("${spExpr.replace(/"/g, '\\"')}")`,
          `series_expr = sp.series(f, x, x0=${tp.center}, n=${tp.maxOrder + 1}).removeO()`,
          `print("f(x) =", f)`,
          `print(f"Taylor T_${tp.maxOrder}(x) =", series_expr)`,
          `_seamind_latex(f"T_{{{tp.maxOrder}}}(x) = " + sp.latex(series_expr))`,
        ].join('\n');
      }

      case 'gaussian-elimination': {
        const ge = pc.gaussianElimination;
        const dim = ge.dimension;
        const rows = ge.augmented
          .slice(0, dim)
          .map((r) => `[${r.slice(0, dim).join(', ')}, ${r[3]}]`)
          .join(', ');
        return [
          `# Seamind Math 工坊 · SymPy 精确行简化阶梯形 RREF (${doc.title})`,
          `import sympy as sp`,
          `M = sp.Matrix([${rows}])`,
          `rref_mat, pivots = M.rref()`,
          `print("增广矩阵 [A | b] =")`,
          `sp.pprint(M)`,
          `print("简化行阶梯形 RREF =")`,
          `sp.pprint(rref_mat)`,
          `_seamind_latex(r"\\text{RREF}(A|b) = " + sp.latex(rref_mat))`,
        ].join('\n');
      }
    }
  }

  switch (doc.domain) {
    case 'calculus': {
      const c = doc.calculus;
      const pyExpr = toPythonExpr(c.expression);
      const spExpr = toSympyExpr(c.expression);
      return [
        `# Seamind Math 工坊 · 微积分与积分 (${doc.title})`,
        `import numpy as np`,
        `import matplotlib.pyplot as plt`,
        ``,
        `# 1. SymPy 符号求导与积分（如本机已安装 sympy）`,
        `try:`,
        `    import sympy as sp`,
        `    x_sym = sp.Symbol('x', real=True)`,
        `    f_sym = sp.sympify("${spExpr.replace(/"/g, '\\"')}")`,
        `    df_sym = sp.diff(f_sym, x_sym)`,
        `    print("f(x)  =", f_sym)`,
        `    print("f'(x) =", df_sym)`,
        `    # 输出 KaTeX 公式给右侧舞台`,
        `    _seamind_latex(r"f'(x) = " + sp.latex(df_sym))`,
        `except Exception as exc:`,
        `    print("SymPy 跳过:", exc)`,
        ``,
        `# 2. NumPy 数值积分与绘图`,
        `def f(x):`,
        `    return ${pyExpr}`,
        ``,
        `xs = np.linspace(${c.xMin}, ${c.xMax}, 400)`,
        `ys = f(xs)`,
        `xi = np.linspace(${c.integralA}, ${c.integralB}, 200)`,
        `yi = f(xi)`,
        `area = float(np.trapezoid(yi, xi)) if hasattr(np, "trapezoid") else float(np.trapz(yi, xi))`,
        `print(f"定积分 ∫[${c.integralA}, ${c.integralB}] f(x)dx ≈ {area:.6f}")`,
        ``,
        `fig, ax = plt.subplots(figsize=(7.2, 4.2), dpi=130)`,
        `ax.plot(xs, ys, lw=2.2, label="f(x)")`,
        `ax.fill_between(xi, 0, yi, alpha=0.28, label=f"Integral ≈ {area:.4f}")`,
        `ax.axhline(0, color="#888", lw=0.8)`,
        `ax.axvline(0, color="#888", lw=0.8)`,
        `ax.grid(alpha=0.25)`,
        `ax.legend()`,
        `ax.set_title("${doc.title.replace(/"/g, '\\"')}")`,
        `plt.tight_layout()`,
        `plt.show()`,
      ].join('\n');
    }

    case 'linear-algebra': {
      const la = doc.linearAlgebra;
      const m =
        la.dimension === 2
          ? `[ [${la.matrix[0][0]}, ${la.matrix[0][1]}], [${la.matrix[1][0]}, ${la.matrix[1][1]}] ]`
          : `[ [${la.matrix[0].join(', ')}], [${la.matrix[1].join(', ')}], [${la.matrix[2].join(', ')}] ]`;
      return [
        `# Seamind Math 工坊 · 线性代数与特征分解 (${doc.title})`,
        `import numpy as np`,
        `import matplotlib.pyplot as plt`,
        ``,
        `A = np.array(${m}, dtype=float)`,
        `det_A = np.linalg.det(A)`,
        `eigvals, eigvecs = np.linalg.eig(A)`,
        `print("Matrix A:\\n", A)`,
        `print(f"det(A) = {det_A:.6f}, trace(A) = {np.trace(A):.6f}")`,
        `print("Eigenvalues:", eigvals)`,
        `print("Eigenvectors (columns):\\n", eigvecs)`,
        ``,
        `if A.shape == (2, 2):`,
        `    fig, ax = plt.subplots(figsize=(6.4, 5.2), dpi=130)`,
        `    for g in range(-3, 4):`,
        `        p = np.vstack([np.linspace(-3, 3, 20), np.full(20, g)])`,
        `        q = A @ p`,
        `        ax.plot(q[0], q[1], color="#3b82f6", alpha=0.35, lw=1)`,
        `        p2 = np.vstack([np.full(20, g), np.linspace(-3, 3, 20)])`,
        `        q2 = A @ p2`,
        `        ax.plot(q2[0], q2[1], color="#10b981", alpha=0.35, lw=1)`,
        `    ax.quiver(0, 0, A[0, 0], A[1, 0], angles='xy', scale_units='xy', scale=1, color='#ef4444', label='A·i')`,
        `    ax.quiver(0, 0, A[0, 1], A[1, 1], angles='xy', scale_units='xy', scale=1, color='#22c55e', label='A·j')`,
        `    ax.set_aspect('equal')`,
        `    ax.grid(alpha=0.2)`,
        `    ax.legend()`,
        `    ax.set_title(f"Linear Transformation (det = {det_A:.2f})")`,
        `    plt.tight_layout()`,
        `    plt.show()`,
      ].join('\n');
    }

    case 'gradient-3d': {
      const g = doc.gradient3d;
      const pyExpr = toPythonExpr(g.expression);
      return [
        `# Seamind Math 工坊 · 3D 损失曲面与梯度下降 (${doc.title})`,
        `import numpy as np`,
        ``,
        `def loss(x, y):`,
        `    return ${pyExpr}`,
        ``,
        `def grad(x, y, eps=1e-5):`,
        `    gx = (loss(x + eps, y) - loss(x - eps, y)) / (2 * eps)`,
        `    gy = (loss(x, y + eps) - loss(x, y - eps)) / (2 * eps)`,
        `    return np.array([gx, gy])`,
        ``,
        `# SGD 轨迹`,
        `pt = np.array([${g.startX}, ${g.startY}], dtype=float)`,
        `lr = ${g.learningRate}`,
        `path = [pt.copy()]`,
        `for _ in range(${g.steps}):`,
        `    pt = pt - lr * grad(pt[0], pt[1])`,
        `    path.append(pt.copy())`,
        `path = np.array(path)`,
        `print(f"起点: ({path[0,0]:.3f}, {path[0,1]:.3f}) -> 终点: ({path[-1,0]:.3f}, {path[-1,1]:.3f}), Loss={loss(path[-1,0], path[-1,1]):.5f}")`,
        ``,
        `X = np.linspace(${g.xMin}, ${g.xMax}, 50)`,
        `Y = np.linspace(${g.yMin}, ${g.yMax}, 50)`,
        `XX, YY = np.meshgrid(X, Y)`,
        `ZZ = loss(XX, YY)`,
        ``,
        `# 优先使用 Plotly 生成交互式 3D 图，未安装则自动降级 Matplotlib`,
        `try:`,
        `    import plotly.graph_objects as go`,
        `    fig = go.Figure(data=[`,
        `        go.Surface(x=XX, y=YY, z=ZZ, colorscale="Viridis", opacity=0.86),`,
        `        go.Scatter3d(x=path[:,0], y=path[:,1], z=loss(path[:,0], path[:,1]),`,
        `                     mode="lines+markers", marker=dict(size=3, color="#f97316"),`,
        `                     line=dict(color="#f97316", width=5), name="SGD")`,
        `    ])`,
        `    fig.update_layout(title="${doc.title.replace(/"/g, '\\"')}", margin=dict(l=0,r=0,b=0,t=36), height=520)`,
        `    _seamind_plotly(fig)`,
        `except Exception:`,
        `    import matplotlib.pyplot as plt`,
        `    fig = plt.figure(figsize=(7, 5), dpi=130)`,
        `    ax = fig.add_subplot(111, projection='3d')`,
        `    ax.plot_surface(XX, YY, ZZ, cmap='viridis', alpha=0.8)`,
        `    ax.plot(path[:,0], path[:,1], loss(path[:,0], path[:,1]), 'r.-', lw=2)`,
        `    plt.tight_layout()`,
        `    plt.show()`,
      ].join('\n');
    }

    case 'probability': {
      const p = doc.probability;
      return [
        `# Seamind Math 工坊 · 概率分布与蒙特卡洛仿真 (${doc.title})`,
        `import numpy as np`,
        `import matplotlib.pyplot as plt`,
        ``,
        `rng = np.random.default_rng(${p.monteCarloSeed})`,
        `N = ${Math.max(500, p.monteCarloSamples)}`,
        `dist = "${p.distribution}"`,
        `if dist == "normal":`,
        `    samples = rng.normal(${p.mu}, ${p.sigma}, size=N)`,
        `elif dist == "binomial":`,
        `    samples = rng.binomial(${p.trials}, ${p.prob}, size=N)`,
        `elif dist == "poisson":`,
        `    samples = rng.poisson(${p.lambda}, size=N)`,
        `elif dist == "exponential":`,
        `    samples = rng.exponential(1.0 / max(1e-6, ${p.lambda}), size=N)`,
        `else:`,
        `    samples = rng.beta(${p.alpha}, ${p.beta}, size=N)`,
        ``,
        `in_range = np.mean((samples >= ${p.rangeA}) & (samples <= ${p.rangeB}))`,
        `print(f"样本均值 = {samples.mean():.4f}, 样本标准差 = {samples.std():.4f}")`,
        `print(f"蒙特卡洛估计 P(${p.rangeA} <= X <= ${p.rangeB}) ≈ {in_range:.4f}")`,
        ``,
        `fig, ax = plt.subplots(figsize=(7.2, 4.2), dpi=130)`,
        `ax.hist(samples, bins=32, density=True, alpha=0.65, color="#3b82f6", edgecolor="white")`,
        `ax.axvline(${p.rangeA}, color="#f59e0b", ls="--", lw=1.6)`,
        `ax.axvline(${p.rangeB}, color="#f59e0b", ls="--", lw=1.6)`,
        `ax.set_title(f"{dist.title()} Monte Carlo (N={N})")`,
        `ax.grid(alpha=0.25)`,
        `plt.tight_layout()`,
        `plt.show()`,
      ].join('\n');
    }

    case 'graph-theory': {
      const g = doc.graphTheory;
      const escapedEdges = g.edgesText.replace(/"""/g, '\\"\\"\\"');
      return [
        `# Seamind Math 工坊 · 图论最短路与最小生成树 (${doc.title})`,
        `import heapq`,
        `from collections import defaultdict`,
        ``,
        `edges_text = """${escapedEdges}"""`,
        `directed = ${g.directed ? 'True' : 'False'}`,
        `start = "${g.startNode}"`,
        ``,
        `adj = defaultdict(list)`,
        `for line in edges_text.strip().splitlines():`,
        `    parts = line.replace("->", " ").split()`,
        `    if len(parts) < 2: continue`,
        `    u, v = parts[0], parts[1]`,
        `    w = float(parts[2]) if len(parts) >= 3 else 1.0`,
        `    adj[u].append((v, w))`,
        `    if not directed: adj[v].append((u, w))`,
        ``,
        `dist = {start: 0.0}`,
        `pq = [(0.0, start)]`,
        `while pq:`,
        `    d, u = heapq.heappop(pq)`,
        `    if d > dist.get(u, float("inf")): continue`,
        `    for v, w in adj[u]:`,
        `        if d + w < dist.get(v, float("inf")):`,
        `            dist[v] = d + w`,
        `            heapq.heappush(pq, (d + w, v))`,
        ``,
        `print(f"从 {start} 出发的 Dijkstra 最短距离:")`,
        `for node, d in sorted(dist.items()):`,
        `    print(f"  {start} -> {node}: {d}")`,
      ].join('\n');
    }

    case 'vector-field-3d': {
      const vf = doc.vectorField3d;
      return [
        `# Seamind Math 工坊 · 3D 向量场 (${doc.title})`,
        `import numpy as np`,
        `import matplotlib.pyplot as plt`,
        ``,
        `grid = np.linspace(${-vf.bound}, ${vf.bound}, ${Math.min(6, vf.density)})`,
        `x, y, z = np.meshgrid(grid, grid, grid)`,
        `u = ${toPythonExpr(vf.uExpr)}`,
        `v = ${toPythonExpr(vf.vExpr)}`,
        `w = ${toPythonExpr(vf.wExpr)}`,
        ``,
        `fig = plt.figure(figsize=(7, 5.2), dpi=130)`,
        `ax = fig.add_subplot(111, projection='3d')`,
        `ax.quiver(x, y, z, u, v, w, length=0.45, normalize=True, color="#0ea5e9")`,
        `ax.set_title("${doc.title.replace(/"/g, '\\"')}")`,
        `plt.tight_layout()`,
        `plt.show()`,
      ].join('\n');
    }
  }
}
