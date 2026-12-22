import type { CSSProperties, ReactNode } from 'react';
import { paletteContrast, type ResolvedThemeTokens } from './theme-engine';

export const SCENES = ['界面', '阅读', '代码', '图表'] as const;
export type Scene = (typeof SCENES)[number];

const paths = {
  界面: 'M3 4h18v16H3z M3 9h18 M9 9v11',
  阅读: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5Q16 3 12 6v14',
  代码: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  图表: 'M3 3v18h18M8 16v-4m5 4V6m5 10V9',
  undo: 'M4 10h10a6 6 0 0 1 0 12 M9 5l-5 5 5 5',
  redo: 'M20 10H10a6 6 0 0 0 0 12 M15 5l5 5-5 5',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  check: 'm5 12 4 4 10-10',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  link: 'M6 18 18 6M7 6h11v11',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  close: 'M5 5l14 14M19 5 5 19',
};

export function StudioIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function SceneContent({ scene }: { scene: Scene }) {
  switch (scene) {
    case '阅读':
      return (
        <div className="tp-paper">
          <small>第三章 · 数据结构</small>
          <strong>用哈希表快速查找</strong>
          <span>
            把键映射到数组下标，通过 <code>get(key)</code> 取回对应的值。
          </span>
          <span className="tp-paper-link">下一节：处理冲突 →</span>
        </div>
      );
    case '代码':
      return (
        <div className="tp-code" lang="en">
          <div>
            <i>1</i>
            <span className="kw">def</span>{' '}
            <span className="fn">moving_average</span>(prices, n=
            <span className="num">7</span>)<span>:</span>
          </div>
          <div>
            <i>2</i> <span className="cmt"># 计算最近 n 天的均值</span>
          </div>
          <div>
            <i>3</i> <span className="kw">return</span>{' '}
            <span className="fn">sum</span>(prices[-n:]) / n
          </div>
          <div>
            <i>4</i>
            <span className="fn">print</span>(
            <span className="str">"均值"</span>, moving_average(prices))
          </div>
        </div>
      );
    case '图表':
      return (
        <div className="tp-chart">
          <div>
            <strong>本周阅读</strong>
            <span>每日时长 · 分钟</span>
          </div>
          <div className="tp-bars">
            {[25, 42, 30, 48, 15, 38].map((value, i) => (
              <span key={i}>
                <b>{value}</b>
                <i
                  style={{
                    height: value + '%',
                    background: 'var(--ui-viz-' + (i + 1) + ')',
                  }}
                />
              </span>
            ))}
          </div>
        </div>
      );
    default:
      return (
        <div className="tp-workspace">
          <div className="tp-mini-sidebar">
            <strong>知识库</strong>
            <span>数据分析</span>
            <span>读书笔记</span>
          </div>
          <div className="tp-mini-card">
            <div>
              <strong>数据清洗</strong>
              <span className="tp-mini-status">
                <StudioIcon name="check" /> 已保存
              </span>
            </div>
            <div className="tp-mini-actions">
              <span>
                <StudioIcon name="search" /> 搜索文档
              </span>
              <span>分享</span>
              <b>编辑</b>
            </div>
          </div>
        </div>
      );
  }
}

export function PalettePreview({
  tokens,
  scene,
  onScene,
  rightSlot,
}: {
  tokens: ResolvedThemeTokens;
  scene: Scene;
  onScene: (scene: Scene) => void;
  rightSlot?: ReactNode;
}) {
  return (
    <div className="tp-stage" style={tokens.cssVars as CSSProperties}>
      <div className="tp-stage-bar">
        <div className="tp-scenes" role="group" aria-label="预览场景">
          {SCENES.map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={item === scene}
              onClick={() => onScene(item)}
            >
              <StudioIcon name={item} />
              {item}
            </button>
          ))}
        </div>
        {rightSlot && <div className="tp-stage-right">{rightSlot}</div>}
      </div>
      <div className="tp-sample" aria-hidden="true">
        <SceneContent scene={scene} />
      </div>
    </div>
  );
}

export function PaletteReadout({
  tokens,
  preview,
  statusMessage,
  onFix,
}: {
  tokens: ResolvedThemeTokens;
  preview: boolean;
  statusMessage?: string | null;
  onFix: () => void;
}) {
  const { metrics, minimum, level } = paletteContrast(tokens.cssVars);
  const values = Object.entries(metrics);
  const weakest = values.reduce(
    (acc, cur) => (cur[1] < acc[1] ? cur : acc),
    values[0],
  );
  const detail = values
    .map(([label, ratio]) => label + ' ' + ratio.toFixed(2) + ':1')
    .join(' · ');
  const minFormatted = (Math.floor(minimum * 10) / 10).toFixed(1);

  return (
    <div className="tp-readout" title={detail}>
      <div className="tp-readout-left">
        <b
          className={`tp-grade${level === 'LOW' ? ' is-low' : ''}`}
          aria-label={'最低对比度等级 ' + level}
        >
          {level === 'LOW' ? '对比度偏低' : `WCAG ${level}`}
        </b>
        <span className="tp-readout-summary">
          {preview ? '预览 · ' : ''}最低 {weakest[0]} {minFormatted}:1
        </span>
        {statusMessage && (
          <span className="tp-toast" role="status">
            · {statusMessage}
          </span>
        )}
      </div>
      <div className="tp-readout-right">
        {level === 'LOW' && !preview ? (
          <button type="button" className="tp-fix" onClick={onFix}>
            一键修正
          </button>
        ) : (
          <span className="tp-readout-hint">悬停查看 7 项对比度明细</span>
        )}
      </div>
    </div>
  );
}
