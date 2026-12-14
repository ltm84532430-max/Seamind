import {
  terminalApi,
  type PythonEnvInfo,
  type PythonEvalResult,
} from '../../terminal/terminal-api';
import {
  executeMindmapPythonCode,
  resetMindmapPythonKernel,
} from '../../workbench/code-execution-service';

export interface MathPythonPackagesStatus {
  numpy: boolean;
  scipy: boolean;
  sympy: boolean;
  matplotlib: boolean;
  plotly: boolean;
  pythonLabel: string;
}

export interface MathPythonRunOutput {
  ok: boolean;
  stdout: string;
  stderr: string;
  error?: string | null;
  durationMs: number;
  images: string[];
  svgs: string[];
  latexes: string[];
  plotlyHtmls: string[];
  rawHtmls: string[];
}

const MATH_KERNEL_SESSION_ID = 'seamind-math-studio-py';
let activeKernelId: string | null = null;
let activePythonPath: string | null = null;

/**
 * Wraps user Python code with lightweight Seamind Math Studio hooks:
 * - `_seamind_latex(expr)` emits a LaTeX marker rendered via KaTeX on the right stage
 * - `_seamind_plotly(fig)` converts a Plotly Figure into interactive standalone HTML
 */
const MATH_STUDIO_PRELUDE = `
import base64 as _sm_b64
def _seamind_latex(expr):
    try:
        import sympy as _sp
        if not isinstance(expr, str):
            expr = _sp.latex(expr)
    except Exception:
        expr = str(expr)
    enc = _sm_b64.b64encode(expr.encode("utf-8")).decode("ascii")
    print("__SM_MATH_LATEX__:" + enc)

def _seamind_plotly(fig):
    html = fig.to_html(include_plotlyjs="cdn", full_html=True)
    enc = _sm_b64.b64encode(html.encode("utf-8")).decode("ascii")
    print("__SM_MATH_PLOTLY__:" + enc)
`;

function decodeBase64Utf8(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

export async function detectMathPythonStatus(): Promise<{
  envs: PythonEnvInfo[];
  selectedEnv: PythonEnvInfo | null;
  packages: MathPythonPackagesStatus;
}> {
  const pyodideFallbackEnv: PythonEnvInfo = {
    id: 'pyodide',
    label: '内置 Pyodide (WASM)',
    pythonPath: 'pyodide',
    envType: 'pyodide',
    version: 'WebAssembly',
    hasNumpy: true,
    hasScipy: true,
    hasMatplotlib: true,
    hasPandas: false,
    hasPyarrow: false,
    hasDuckdb: false,
    hasPolars: false,
    hasSqlalchemy: false,
  };
  try {
    const envs = await terminalApi.detectPythonEnvs();
    const richLocal =
      envs.find((e) => e.hasNumpy && e.hasMatplotlib) ??
      envs.find((e) => e.hasNumpy) ??
      null;
    const allEnvs = [...envs, pyodideFallbackEnv];
    const selected = richLocal ?? pyodideFallbackEnv;
    activePythonPath = selected.pythonPath;
    const isPyodide = selected.pythonPath === 'pyodide';
    return {
      envs: allEnvs,
      selectedEnv: selected,
      packages: {
        numpy: Boolean(selected.hasNumpy),
        scipy: isPyodide || Boolean(selected.hasScipy),
        sympy: isPyodide || Boolean(selected.hasNumpy),
        matplotlib: Boolean(selected.hasMatplotlib),
        plotly: false,
        pythonLabel: isPyodide
          ? '内置 Pyodide (WASM 科学沙盒)'
          : `${selected.label}${selected.version ? ` (${selected.version})` : ''}`,
      },
    };
  } catch {
    activePythonPath = 'pyodide';
    return {
      envs: [pyodideFallbackEnv],
      selectedEnv: pyodideFallbackEnv,
      packages: {
        numpy: true,
        scipy: true,
        sympy: true,
        matplotlib: true,
        plotly: false,
        pythonLabel: '内置 Pyodide (WASM 科学沙盒)',
      },
    };
  }
}

export async function probeMathPythonPackages(
  pythonPath?: string | null,
): Promise<Partial<MathPythonPackagesStatus>> {
  if (!pythonPath || pythonPath === 'pyodide') {
    return {
      numpy: true,
      scipy: true,
      sympy: true,
      matplotlib: true,
      plotly: false,
    };
  }
  try {
    const kernelId = await ensureMathKernel(pythonPath);
    const res = await terminalApi.evalPythonKernel({
      kernelId,
      code: [
        'import importlib.util as _u, json as _j',
        '_mods = ["numpy", "scipy", "sympy", "matplotlib", "plotly"]',
        'print("__SM_PKG__:" + _j.dumps({m: _u.find_spec(m) is not None for m in _mods}))',
      ].join('\n'),
    });
    const line = res.stdout
      .split(/\r?\n/)
      .find((l) => l.startsWith('__SM_PKG__:'));
    if (!line) return {};
    const parsed = JSON.parse(line.slice('__SM_PKG__:'.length)) as Record<
      string,
      boolean
    >;
    return {
      numpy: Boolean(parsed.numpy),
      scipy: Boolean(parsed.scipy),
      sympy: Boolean(parsed.sympy),
      matplotlib: Boolean(parsed.matplotlib),
      plotly: Boolean(parsed.plotly),
    };
  } catch {
    return {};
  }
}

async function ensureMathKernel(pythonPath?: string | null): Promise<string> {
  if (pythonPath && pythonPath !== activePythonPath && activeKernelId) {
    try {
      await terminalApi.closePythonKernel({ kernelId: activeKernelId });
    } catch {
      // ignore close errors
    }
    activeKernelId = null;
    activePythonPath = pythonPath;
  }
  if (!activeKernelId) {
    activeKernelId = await terminalApi.startPythonKernel({
      pythonPath: pythonPath ?? activePythonPath ?? null,
      sessionId: MATH_KERNEL_SESSION_ID,
    });
  }
  return activeKernelId;
}

export async function runMathPythonCode(
  code: string,
  pythonPath?: string | null,
): Promise<MathPythonRunOutput> {
  const started = performance.now();
  const effectivePath = pythonPath ?? activePythonPath;

  if (effectivePath === 'pyodide') {
    try {
      const wrapped = `${MATH_STUDIO_PRELUDE}\n${code}`;
      const pyRes = await executeMindmapPythonCode({
        source: wrapped,
        runtime: 'pyodide',
      });
      const cleanStdoutLines: string[] = [];
      const latexes: string[] = [];
      const plotlyHtmls: string[] = [];
      const rawHtmls: string[] = [];
      const images: string[] = [];
      const svgs: string[] = [];
      const stderrLines: string[] = [];

      for (const item of pyRes.outputs) {
        if (item.kind === 'stream') {
          if (item.name === 'stderr') {
            stderrLines.push(item.text);
          } else {
            for (const line of item.text.split(/\r?\n/)) {
              if (line.startsWith('__SM_MATH_LATEX__:')) {
                const decoded = decodeBase64Utf8(
                  line.slice('__SM_MATH_LATEX__:'.length),
                );
                if (decoded) latexes.push(decoded);
              } else if (line.startsWith('__SM_MATH_PLOTLY__:')) {
                const decoded = decodeBase64Utf8(
                  line.slice('__SM_MATH_PLOTLY__:'.length),
                );
                if (decoded) plotlyHtmls.push(decoded);
              } else {
                cleanStdoutLines.push(line);
              }
            }
          }
        } else if (item.kind === 'text') {
          cleanStdoutLines.push(item.text);
        } else if (item.kind === 'text/latex') {
          latexes.push(item.latex);
        } else if (item.kind === 'text/html') {
          if (item.html.includes('plotly') || item.html.includes('Plotly')) {
            plotlyHtmls.push(item.html);
          } else {
            rawHtmls.push(item.html);
          }
        } else if (item.kind === 'image/png') {
          images.push(item.dataUrl);
        } else if (item.kind === 'image/svg+xml') {
          svgs.push(item.svg);
        } else if (item.kind === 'error') {
          stderrLines.push(item.message);
        }
      }

      return {
        ok: pyRes.ok,
        stdout: cleanStdoutLines.join('\n').trim(),
        stderr: stderrLines.join('\n').trim(),
        error: pyRes.ok ? null : pyRes.errorText || 'Pyodide 执行失败',
        durationMs: pyRes.durationMs,
        images,
        svgs,
        latexes,
        plotlyHtmls,
        rawHtmls,
      };
    } catch (err) {
      return {
        ok: false,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : String(err),
        durationMs: Math.round(performance.now() - started),
        images: [],
        svgs: [],
        latexes: [],
        plotlyHtmls: [],
        rawHtmls: [],
      };
    }
  }

  try {
    const kernelId = await ensureMathKernel(pythonPath);
    const wrapped = `${MATH_STUDIO_PRELUDE}\n${code}`;
    const res: PythonEvalResult = await terminalApi.evalPythonKernel({
      kernelId,
      code: wrapped,
    });

    const cleanStdoutLines: string[] = [];
    const latexes: string[] = [...(res.latexes ?? [])];
    const plotlyHtmls: string[] = [];
    const rawHtmls: string[] = [];

    for (const line of (res.stdout ?? '').split(/\r?\n/)) {
      if (line.startsWith('__SM_MATH_LATEX__:')) {
        const decoded = decodeBase64Utf8(
          line.slice('__SM_MATH_LATEX__:'.length),
        );
        if (decoded) latexes.push(decoded);
      } else if (line.startsWith('__SM_MATH_PLOTLY__:')) {
        const decoded = decodeBase64Utf8(
          line.slice('__SM_MATH_PLOTLY__:'.length),
        );
        if (decoded) plotlyHtmls.push(decoded);
      } else {
        cleanStdoutLines.push(line);
      }
    }

    for (const h of res.htmls ?? []) {
      if (h.includes('plotly') || h.includes('Plotly')) {
        plotlyHtmls.push(h);
      } else {
        rawHtmls.push(h);
      }
    }

    const stdoutText = [
      cleanStdoutLines.join('\n').trim(),
      res.resultText?.trim(),
    ]
      .filter(Boolean)
      .join('\n');

    return {
      ok: res.ok,
      stdout: stdoutText,
      stderr: res.stderr ?? '',
      error: res.error ?? null,
      durationMs: res.durationMs || Math.round(performance.now() - started),
      images: res.images ?? [],
      svgs: res.svgs ?? [],
      latexes,
      plotlyHtmls,
      rawHtmls,
    };
  } catch (err) {
    activeKernelId = null;
    return {
      ok: false,
      stdout: '',
      stderr: '',
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round(performance.now() - started),
      images: [],
      svgs: [],
      latexes: [],
      plotlyHtmls: [],
      rawHtmls: [],
    };
  }
}

export async function resetMathPythonKernel(
  pythonPath?: string | null,
): Promise<void> {
  if ((pythonPath ?? activePythonPath) === 'pyodide') {
    await resetMindmapPythonKernel('pyodide');
    return;
  }
  if (!activeKernelId) return;
  try {
    await terminalApi.resetPythonKernel({ kernelId: activeKernelId });
  } catch {
    activeKernelId = null;
  }
}
