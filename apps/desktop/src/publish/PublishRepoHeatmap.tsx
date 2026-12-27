import { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { IdeGitHubContributions3D } from '../terminal/ide/IdeGitHubContributions3D';
import {
  computeHeatmapMonthLabels,
  type GitHubContributionPalette,
  type GitHubContributionViewMode,
} from '../terminal/ide/ide-github-model';
import type { IdeGitHubContributionDay } from '../terminal/ide/ide-types';
import '../terminal/ide/ide-github.css';
import { publishApi } from './publish-api';
import type { PublishRepoHeatmap, PublishSiteConfig } from './publish-types';

const HEATMAP_VIEW_KEY = 'seamind.publish.heatmap_view.v1';
const HEATMAP_PALETTE_KEY = 'seamind.publish.heatmap_palette.v1';
const HEATMAP_COLLAPSED_KEY = 'seamind.publish.heatmap_collapsed.v1';

const HEATMAP_CELL = 10;
const HEATMAP_GAP = 3;
const HEATMAP_STEP = HEATMAP_CELL + HEATMAP_GAP;
const HEATMAP_LEFT_PAD = 24;
const HEATMAP_TOP_PAD = 18;

function loadViewMode(): GitHubContributionViewMode {
  try {
    return localStorage.getItem(HEATMAP_VIEW_KEY) === '2d' ? '2d' : '3d';
  } catch {
    return '3d';
  }
}

function loadPalette(): GitHubContributionPalette {
  try {
    return localStorage.getItem(HEATMAP_PALETTE_KEY) === 'accent'
      ? 'accent'
      : 'green';
  } catch {
    return 'green';
  }
}

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(HEATMAP_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function heatmapSourceLabel(source: string): string {
  switch (source) {
    case 'github+local':
      return 'GitHub + 本地镜像';
    case 'github':
      return 'GitHub 远端';
    case 'local':
      return '本地镜像记录';
    default:
      return '暂无提交记录';
  }
}

export interface PublishRepoHeatmapPanelProps {
  projectId: string;
  siteConfig: PublishSiteConfig;
  repoBound: boolean;
  /** Increment to force refresh right after a push / commit / pull. */
  refreshNonce: number;
  onFlashNotice?: (msg: string) => void;
  onBindRepo?: () => void;
}

export function PublishRepoHeatmapPanel({
  projectId,
  siteConfig,
  repoBound,
  refreshNonce,
  onFlashNotice,
  onBindRepo,
}: PublishRepoHeatmapPanelProps) {
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [heatmap, setHeatmap] = useState<PublishRepoHeatmap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredDay, setHoveredDay] = useState<IdeGitHubContributionDay | null>(
    null,
  );
  const [viewMode, setViewMode] =
    useState<GitHubContributionViewMode>(loadViewMode);
  const [palette, setPalette] =
    useState<GitHubContributionPalette>(loadPalette);
  const [collapsed, setCollapsed] = useState<boolean>(loadCollapsed);
  const [resetSignal, setResetSignal] = useState(0);

  // Reset year selection when switching to a different publish project
  useEffect(() => {
    setSelectedYear(null);
    setHoveredDay(null);
    setError(null);
  }, [projectId]);

  const owner = siteConfig.owner.trim();
  const repo = siteConfig.repo.trim();
  const branch = siteConfig.branch.trim() || 'main';

  const fetchHeatmap = useCallback(
    async (targetYear: number | null) => {
      if (!isTauri() || !owner || !repo) {
        setHeatmap(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await publishApi.getRepoHeatmap(siteConfig, targetYear);
        setHeatmap(res);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : '拉取当前仓库提交热力图失败',
        );
      } finally {
        setLoading(false);
      }
    },
    [owner, repo, branch, siteConfig.customDomain],
  );

  useEffect(() => {
    if (!repoBound) {
      setHeatmap(null);
      return;
    }
    void fetchHeatmap(selectedYear);
  }, [fetchHeatmap, refreshNonce, repoBound, selectedYear]);

  const changeViewMode = (next: GitHubContributionViewMode) => {
    setViewMode(next);
    setHoveredDay(null);
    try {
      localStorage.setItem(HEATMAP_VIEW_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const togglePalette = () => {
    const next: GitHubContributionPalette =
      palette === 'green' ? 'accent' : 'green';
    setPalette(next);
    try {
      localStorage.setItem(HEATMAP_PALETTE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(HEATMAP_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const weeks = useMemo(() => heatmap?.weeks ?? [], [heatmap]);
  const monthLabels = useMemo(() => computeHeatmapMonthLabels(weeks), [weeks]);
  const svgWidth =
    HEATMAP_LEFT_PAD + Math.max(weeks.length, 53) * HEATMAP_STEP + 6;
  const svgHeight = HEATMAP_TOP_PAD + 7 * HEATMAP_STEP + 4;

  if (!repoBound) {
    return (
      <section
        className="pub-repo-hm-band is-unbound"
        aria-label="本仓库提交热力图"
      >
        <div className="pub-repo-hm-topbar">
          <div className="pub-repo-hm-title">
            <strong>本仓库提交热力图</strong>
            <span>
              绑定目标 GitHub 仓库后，将仅统计此仓库的 2D/3D 提交活跃度
            </span>
          </div>
          {onBindRepo && (
            <button
              type="button"
              className="pub-inline-link"
              onClick={onBindRepo}
            >
              绑定 GitHub 仓库 →
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="pub-repo-hm-band" aria-label="本仓库提交热力图">
      <div className="pub-repo-hm-topbar">
        <div className="pub-repo-hm-title">
          <strong>本仓库提交热力图</strong>
          <code>
            {owner}/{repo}
          </code>
          <span className="pub-repo-hm-scope-tag">仅统计此仓库</span>
        </div>

        <div className="pub-repo-hm-top-actions">
          <div
            className="pub-repo-hm-years"
            role="tablist"
            aria-label="热力图年份"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedYear === null}
              className={`igh-utab${selectedYear === null ? ' is-active' : ''}`}
              onClick={() => setSelectedYear(null)}
            >
              近一年
            </button>
            {(heatmap?.availableYears ?? []).map((yr) => (
              <button
                key={yr}
                type="button"
                role="tab"
                aria-selected={selectedYear === yr}
                className={`igh-utab${selectedYear === yr ? ' is-active' : ''}`}
                onClick={() => setSelectedYear(yr)}
              >
                {yr}
              </button>
            ))}
          </div>

          <i className="igh-sep" aria-hidden="true" />

          <button
            type="button"
            className="igh-text-btn"
            disabled={loading}
            onClick={() => void fetchHeatmap(selectedYear)}
          >
            {loading ? '刷新中…' : '刷新'}
          </button>
          <button
            type="button"
            className="igh-text-btn"
            onClick={toggleCollapsed}
          >
            {collapsed ? '展开热力图' : '收起'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {error && <div className="pub-repo-hm-error">{error}</div>}

          {/* 4 Tabular KPI Anchors scoped exclusively to this repository */}
          <div className="pub-repo-hm-kpi-grid">
            <div className="igh-kpi-cell">
              <span className="igh-kpi-label">
                {selectedYear ? `${selectedYear} 年提交` : '近 365 天提交'}
              </span>
              <strong className="igh-kpi-num">
                {(heatmap?.totalCommits ?? 0).toLocaleString()}
              </strong>
              <span className="igh-kpi-sub">
                仅计入 {repo} ({heatmap?.branch ?? branch})
              </span>
            </div>

            <div className="igh-kpi-cell">
              <span className="igh-kpi-label">当前连续</span>
              <div className="igh-kpi-value-row">
                <strong className="igh-kpi-num">
                  {heatmap?.currentStreak ?? 0}
                </strong>
                <span className="igh-kpi-unit">天</span>
              </div>
              <span className="igh-kpi-sub">
                活跃 {heatmap?.activeDays ?? 0} 天
              </span>
            </div>

            <div className="igh-kpi-cell">
              <span className="igh-kpi-label">最长连续</span>
              <div className="igh-kpi-value-row">
                <strong className="igh-kpi-num">
                  {heatmap?.longestStreak ?? 0}
                </strong>
                <span className="igh-kpi-unit">天</span>
              </div>
              <span className="igh-kpi-sub">
                单日峰值 {heatmap?.maxDaily ?? 0}
                {heatmap?.busiestDate
                  ? ` (${heatmap.busiestDate.slice(5)})`
                  : ''}
              </span>
            </div>

            <div className="igh-kpi-cell">
              <span className="igh-kpi-label">数据来源</span>
              <strong className="pub-repo-hm-source-val">
                {heatmap ? heatmapSourceLabel(heatmap.source) : '拉取中…'}
              </strong>
              <span className="igh-kpi-sub">推送后自动同步刷新</span>
            </div>
          </div>

          <div className="igh-heatmap-block">
            <div className="igh-heatmap-head">
              <span className="igh-heatmap-readout">
                {hoveredDay
                  ? `${hoveredDay.date} · 本仓库 ${hoveredDay.count} 次提交`
                  : viewMode === '3d'
                    ? '拖拽旋转 · 滚轮缩放 · 悬停查看当日提交'
                    : '悬停任意方格查看本仓库当日提交'}
              </span>

              <div className="igh-heatmap-controls">
                <div
                  className="igh-view-switch"
                  role="tablist"
                  aria-label="贡献图视图模式"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === '2d'}
                    className={`igh-utab${viewMode === '2d' ? ' is-active' : ''}`}
                    onClick={() => changeViewMode('2d')}
                  >
                    2D
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === '3d'}
                    className={`igh-utab${viewMode === '3d' ? ' is-active' : ''}`}
                    onClick={() => changeViewMode('3d')}
                  >
                    3D
                  </button>
                </div>

                {viewMode === '3d' && (
                  <>
                    <i className="igh-sep" aria-hidden="true" />
                    <button
                      type="button"
                      className="igh-text-btn"
                      title="切换 3D 柱体配色（GitHub 绿阶 / 当前主题色）"
                      onClick={togglePalette}
                    >
                      {palette === 'green' ? '绿阶' : '主题色'}
                    </button>
                    <button
                      type="button"
                      className="igh-text-btn"
                      title="重置 3D 视角（也可双击画布）"
                      onClick={() => setResetSignal((v) => v + 1)}
                    >
                      重置视角
                    </button>
                  </>
                )}

                <i className="igh-sep" aria-hidden="true" />
                <div
                  className={`igh-legend${palette === 'accent' && viewMode === '3d' ? ' is-accent' : ''}`}
                  aria-label="贡献热力图例"
                >
                  <span>少</span>
                  <i className="igh-cell-l0" />
                  <i className="igh-cell-l1" />
                  <i className="igh-cell-l2" />
                  <i className="igh-cell-l3" />
                  <i className="igh-cell-l4" />
                  <span>多</span>
                </div>
              </div>
            </div>

            <div className="igh-heatmap-stage">
              {loading && weeks.length === 0 ? (
                <div className="pub-repo-hm-loading">
                  正在统计 {owner}/{repo} 的提交历史…
                </div>
              ) : viewMode === '3d' ? (
                <IdeGitHubContributions3D
                  weeks={weeks}
                  maxDaily={heatmap?.maxDaily ?? 0}
                  palette={palette}
                  resetSignal={resetSignal}
                  onHoverDay={setHoveredDay}
                  onFallbackTo2D={() => {
                    changeViewMode('2d');
                    onFlashNotice?.(
                      '当前 WebGL 不可用，已自动切换至 2D 热力图',
                    );
                  }}
                />
              ) : (
                <div className="igh-heatmap-scroll">
                  <svg
                    width={svgWidth}
                    height={svgHeight}
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    className="igh-heatmap-svg"
                    role="img"
                    aria-label={`${owner}/${repo} 提交热力图`}
                    onMouseLeave={() => setHoveredDay(null)}
                  >
                    {monthLabels.map((m) => (
                      <text
                        key={`${m.weekIndex}-${m.label}`}
                        x={HEATMAP_LEFT_PAD + m.weekIndex * HEATMAP_STEP}
                        y={11}
                        className="igh-svg-axis"
                      >
                        {m.label}
                      </text>
                    ))}
                    {[
                      { row: 1, label: '一' },
                      { row: 3, label: '三' },
                      { row: 5, label: '五' },
                    ].map((wk) => (
                      <text
                        key={wk.row}
                        x={0}
                        y={HEATMAP_TOP_PAD + wk.row * HEATMAP_STEP + 9}
                        className="igh-svg-axis"
                      >
                        {wk.label}
                      </text>
                    ))}

                    {weeks.map((week, wIdx) =>
                      week.map((day) => {
                        const x = HEATMAP_LEFT_PAD + wIdx * HEATMAP_STEP;
                        const y = HEATMAP_TOP_PAD + day.weekday * HEATMAP_STEP;
                        const isHovered = hoveredDay?.date === day.date;
                        return (
                          <rect
                            key={day.date}
                            x={x}
                            y={y}
                            width={HEATMAP_CELL}
                            height={HEATMAP_CELL}
                            rx={2}
                            ry={2}
                            className={`igh-hm-cell is-l${day.level}${isHovered ? ' is-hover' : ''}`}
                            onMouseEnter={() => setHoveredDay(day)}
                          >
                            <title>{`${day.date}: ${day.count} 次提交`}</title>
                          </rect>
                        );
                      }),
                    )}
                  </svg>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
