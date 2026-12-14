import katex from 'katex';
import type {
  MathPythonPackagesStatus,
  MathPythonRunOutput,
} from './PythonMathRunner';

interface PythonOutputStageProps {
  running: boolean;
  output: MathPythonRunOutput | null;
  packages: MathPythonPackagesStatus;
  onRun: () => void;
  onCopyInstallCmd: () => void;
}

function renderLatexSafe(tex: string): string {
  try {
    return katex.renderToString(tex, {
      throwOnError: false,
      displayMode: true,
    });
  } catch {
    return tex;
  }
}

export function PythonOutputStage({
  running,
  output,
  packages,
  onRun,
  onCopyInstallCmd,
}: PythonOutputStageProps) {
  const pkgItems: Array<{ label: string; ok: boolean }> = [
    { label: 'NumPy', ok: packages.numpy },
    { label: 'SciPy', ok: packages.scipy },
    { label: 'SymPy', ok: packages.sympy },
    { label: 'Matplotlib', ok: packages.matplotlib },
    { label: 'Plotly', ok: packages.plotly },
  ];

  return (
    <div className="math-python-stage">
      <div className="math-python-stage-bar">
        <div className="math-python-pkg-row">
          {pkgItems.map((pkg) => (
            <span
              key={pkg.label}
              className={`math-pkg-pill${pkg.ok ? ' is-ready' : ''}`}
            >
              {pkg.label}
            </span>
          ))}
        </div>
        <button
          type="button"
          className="math-chip-btn"
          title="复制 pip install numpy scipy sympy matplotlib plotly"
          onClick={onCopyInstallCmd}
        >
          复制安装命令
        </button>
      </div>

      <div className="math-python-stage-body">
        {running && (
          <div className="math-python-empty">
            <div className="math-python-spinner" />
            <p>正在本地 Python 内核中计算并渲染图形…</p>
          </div>
        )}

        {!running && !output && (
          <div className="math-python-empty">
            <p className="math-python-empty-title">
              Python 科学计算可视化输出区
            </p>
            <p className="math-python-empty-desc">
              支持 NumPy / SciPy 数值求解、SymPy 符号推导（KaTeX
              展示）、Matplotlib 科研绘图与 Plotly 3D 交互式图表（安全沙盒
              iframe 渲染）。
            </p>
            <button type="button" className="math-primary-btn" onClick={onRun}>
              立即运行当前 Python 脚本
            </button>
          </div>
        )}

        {!running && output && (
          <div className="math-python-results">
            <div className="math-python-meta">
              <span
                className={`math-python-status${output.ok ? ' is-ok' : ' is-err'}`}
              >
                {output.ok ? '执行成功' : '执行失败'}
              </span>
              <span>耗时 {output.durationMs} ms</span>
              <span>{packages.pythonLabel}</span>
            </div>

            {output.error && (
              <pre className="math-python-error">{output.error}</pre>
            )}

            {output.latexes.length > 0 && (
              <div className="math-python-card">
                <div className="math-python-card-title">
                  SymPy 符号推导 (KaTeX)
                </div>
                {output.latexes.map((tex, idx) => (
                  <div
                    key={idx}
                    className="math-python-latex-block"
                    dangerouslySetInnerHTML={{ __html: renderLatexSafe(tex) }}
                  />
                ))}
              </div>
            )}

            {output.plotlyHtmls.map((html, idx) => (
              <div key={`plotly-${idx}`} className="math-python-card">
                <div className="math-python-card-title">
                  Plotly 交互式图形 #{idx + 1}
                </div>
                <iframe
                  title={`Plotly Math Chart ${idx + 1}`}
                  className="math-plotly-iframe"
                  sandbox="allow-scripts"
                  srcDoc={html}
                />
              </div>
            ))}

            {output.images.map((img, idx) => {
              const src = img.startsWith('data:')
                ? img
                : `data:image/png;base64,${img}`;
              return (
                <div key={`img-${idx}`} className="math-python-card">
                  <div className="math-python-card-title">
                    Matplotlib 科研图像 #{idx + 1}
                  </div>
                  <img
                    src={src}
                    alt={`Matplotlib Output ${idx + 1}`}
                    className="math-python-image"
                  />
                </div>
              );
            })}

            {output.svgs.map((svg, idx) => (
              <div key={`svg-${idx}`} className="math-python-card">
                <div className="math-python-card-title">
                  SVG 矢量输出 #{idx + 1}
                </div>
                <div
                  className="math-python-svg"
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              </div>
            ))}

            {output.stdout && (
              <div className="math-python-card">
                <div className="math-python-card-title">标准输出 (stdout)</div>
                <pre className="math-python-stdout">{output.stdout}</pre>
              </div>
            )}

            {output.stderr && (
              <div className="math-python-card">
                <div className="math-python-card-title">标准错误 (stderr)</div>
                <pre className="math-python-error">{output.stderr}</pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
