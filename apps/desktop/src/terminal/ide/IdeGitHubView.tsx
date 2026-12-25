import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { ideApi } from './ide-api';
import {
  authSourceLabel,
  computeHeatmapMonthLabels,
  filterAndSortGitHubRepos,
  formatRelativeIsoTime,
  formatRepoSizeKb,
  type GitHubContributionPalette,
  type GitHubContributionViewMode,
  type GitHubRepoFilter,
  type GitHubRepoSort,
} from './ide-github-model';
import { IdeGitHubContributions3D } from './IdeGitHubContributions3D';
import { projectFolderName } from './ide-model';
import type {
  IdeGitHubAuthStatus,
  IdeGitHubContributionDay,
  IdeGitHubLocalRemote,
  IdeGitHubOverview,
  IdeGitHubRepo,
  IdeGitStatus,
} from './ide-types';
import { IdeRefreshIcon } from './IdeFileIcons';

export interface IdeGitHubViewProps {
  projectRoot: string;
  gitStatus: IdeGitStatus | null;
  onOpenProjectRoot: (path: string) => void;
  onSyncLocalGit: (action: 'fetch' | 'pull' | 'push') => Promise<void>;
  onFlashNotice: (msg: string) => void;
  onClose: () => void;
}

const HEATMAP_CELL = 11;
const HEATMAP_GAP = 3;
const HEATMAP_STEP = HEATMAP_CELL + HEATMAP_GAP;
const HEATMAP_LEFT_PAD = 26;
const HEATMAP_TOP_PAD = 18;
const VIEW_MODE_KEY = 'seamind:github-contrib-view:v1';
const PALETTE_KEY = 'seamind:github-contrib-palette:v1';

function readStoredViewMode(): GitHubContributionViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === '2d' ? '2d' : '3d';
  } catch {
    return '3d';
  }
}

function readStoredPalette(): GitHubContributionPalette {
  try {
    return localStorage.getItem(PALETTE_KEY) === 'accent' ? 'accent' : 'green';
  } catch {
    return 'green';
  }
}

export const IdeGitHubView = memo(function IdeGitHubView({
  projectRoot,
  gitStatus,
  onOpenProjectRoot,
  onSyncLocalGit,
  onFlashNotice,
  onClose,
}: IdeGitHubViewProps) {
  const [authStatus, setAuthStatus] = useState<IdeGitHubAuthStatus | null>(
    null,
  );
  const [overview, setOverview] = useState<IdeGitHubOverview | null>(null);
  const [localRemote, setLocalRemote] = useState<IdeGitHubLocalRemote | null>(
    null,
  );
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [hoveredDay, setHoveredDay] = useState<IdeGitHubContributionDay | null>(
    null,
  );
  const [contribView, setContribView] =
    useState<GitHubContributionViewMode>(readStoredViewMode);
  const [contribPalette, setContribPalette] =
    useState<GitHubContributionPalette>(readStoredPalette);
  const [resetSignal, setResetSignal] = useState(0);

  const changeContribView = useCallback((mode: GitHubContributionViewMode) => {
    setContribView(mode);
    setHoveredDay(null);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleContribPalette = useCallback(() => {
    setContribPalette((prev) => {
      const next = prev === 'green' ? 'accent' : 'green';
      try {
        localStorage.setItem(PALETTE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  // Token management drawer (collapsed by default)
  const [tokenPanelOpen, setTokenPanelOpen] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);

  // Publish local project inline form
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishName, setPublishName] = useState('');
  const [publishDesc, setPublishDesc] = useState('');
  const [publishPrivate, setPublishPrivate] = useState(true);
  const [publishBusy, setPublishBusy] = useState(false);

  // Sync / Clone busy indicators
  const [syncBusy, setSyncBusy] = useState<string | null>(null);
  const [cloningRepo, setCloningRepo] = useState<string | null>(null);

  // Repo table filter & sort
  const [repoFilter, setRepoFilter] = useState<GitHubRepoFilter>('all');
  const [repoSort, setRepoSort] = useState<GitHubRepoSort>('pushed');
  const [repoQuery, setRepoQuery] = useState('');

  const loadGitHubData = useCallback(async (year: number | null) => {
    if (!isTauri()) return;
    setLoading(true);
    setError(null);
    try {
      const auth = await ideApi.githubAuthStatus();
      setAuthStatus(auth);
      if (!auth.authenticated) {
        setOverview(null);
        setTokenPanelOpen(true);
        return;
      }
      const data = await ideApi.githubOverview(year);
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 GitHub 数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshLocalRemote = useCallback(async () => {
    if (!isTauri() || !projectRoot) {
      setLocalRemote(null);
      return;
    }
    try {
      const remote = await ideApi.githubLocalRemote(projectRoot);
      setLocalRemote(remote);
    } catch {
      setLocalRemote(null);
    }
  }, [projectRoot]);

  useEffect(() => {
    void loadGitHubData(selectedYear);
  }, [loadGitHubData, selectedYear]);

  useEffect(() => {
    void refreshLocalRemote();
    if (projectRoot) {
      const cleanName = projectFolderName(projectRoot)
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      setPublishName(cleanName || 'my-project');
    }
  }, [projectRoot, refreshLocalRemote]);

  const handleSaveToken = async () => {
    if (!tokenDraft.trim() || tokenBusy) return;
    setTokenBusy(true);
    setError(null);
    try {
      const next = await ideApi.githubSaveToken(tokenDraft.trim());
      setAuthStatus(next);
      setTokenDraft('');
      setTokenPanelOpen(false);
      onFlashNotice('已将 GitHub Token 存入系统凭据管理器');
      await loadGitHubData(selectedYear);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存 Token 失败');
    } finally {
      setTokenBusy(false);
    }
  };

  const handleClearToken = async () => {
    if (tokenBusy) return;
    setTokenBusy(true);
    try {
      const next = await ideApi.githubClearToken();
      setAuthStatus(next);
      onFlashNotice(
        next.authenticated
          ? '已清除自定义 PAT，回退到本机 gh CLI 凭据'
          : '已清除保存的 GitHub Token',
      );
      if (next.authenticated) {
        await loadGitHubData(selectedYear);
      } else {
        setOverview(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '清除 Token 失败');
    } finally {
      setTokenBusy(false);
    }
  };

  const handleCloneAndOpen = async (repo: IdeGitHubRepo) => {
    if (cloningRepo) return;
    try {
      const chosen = await openFileDialog({
        title: `选择克隆 ${repo.name} 的本地父目录`,
        directory: true,
        multiple: false,
      });
      if (typeof chosen !== 'string' || !chosen) return;
      setCloningRepo(repo.fullName);
      const localPath = await ideApi.githubCloneRepo({
        cloneUrl: repo.cloneUrl,
        parentDir: chosen,
        folderName: repo.name,
      });
      onFlashNotice(`已克隆 ${repo.fullName} 并在编辑器打开`);
      onOpenProjectRoot(localPath);
      onClose();
    } catch (err) {
      onFlashNotice(err instanceof Error ? err.message : '克隆仓库失败');
    } finally {
      setCloningRepo(null);
    }
  };

  const handlePublishProject = async () => {
    if (!projectRoot || !publishName.trim() || publishBusy) return;
    setPublishBusy(true);
    setError(null);
    try {
      const res = await ideApi.githubPublishProject({
        root: projectRoot,
        repoName: publishName.trim(),
        description: publishDesc.trim() || null,
        isPrivate: publishPrivate,
      });
      onFlashNotice(res.message);
      setPublishOpen(false);
      setPublishDesc('');
      await Promise.all([refreshLocalRemote(), loadGitHubData(selectedYear)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '发布到 GitHub 失败');
    } finally {
      setPublishBusy(false);
    }
  };

  const handleLocalSync = async (action: 'fetch' | 'pull' | 'push') => {
    if (syncBusy) return;
    setSyncBusy(action);
    try {
      await onSyncLocalGit(action);
      await loadGitHubData(selectedYear);
    } finally {
      setSyncBusy(null);
    }
  };

  const weeks = overview?.contributions.weeks ?? [];
  const monthLabels = useMemo(() => computeHeatmapMonthLabels(weeks), [weeks]);
  const svgWidth = HEATMAP_LEFT_PAD + Math.max(1, weeks.length) * HEATMAP_STEP;
  const svgHeight = HEATMAP_TOP_PAD + 7 * HEATMAP_STEP + 2;

  const filteredRepos = useMemo(
    () =>
      filterAndSortGitHubRepos(overview?.repos ?? [], {
        filter: repoFilter,
        sort: repoSort,
        query: repoQuery,
        currentRemoteFullName: localRemote?.fullName ?? null,
      }),
    [localRemote?.fullName, overview?.repos, repoFilter, repoQuery, repoSort],
  );

  const sourceRepoCount = useMemo(
    () => (overview?.repos ?? []).filter((r) => !r.isFork).length,
    [overview?.repos],
  );
  const forkRepoCount = useMemo(
    () => (overview?.repos ?? []).filter((r) => r.isFork).length,
    [overview?.repos],
  );

  const availableYears = overview?.contributions.availableYears ?? [];

  return (
    <section className="igh-stage" aria-label="GitHub 个人主页与远端仓库工作台">
      {/* Row 1: Single-line Hairline Header */}
      <header className="igh-topbar">
        <div className="igh-topbar-left">
          <strong className="igh-title">GitHub 主页</strong>
          {overview && (
            <>
              <button
                type="button"
                className="igh-login-link"
                title={`在浏览器打开 ${overview.profile.htmlUrl}`}
                onClick={() =>
                  void ideApi.githubOpenExternal(overview.profile.htmlUrl)
                }
              >
                @{overview.profile.login}
              </button>
              <span className="igh-meta-line">
                {authSourceLabel(overview.authSource)}
                {overview.profile.followers > 0
                  ? ` · ${overview.profile.followers} 关注者`
                  : ''}
              </span>
            </>
          )}
          {!overview && authStatus && (
            <span className="igh-meta-line">
              {authSourceLabel(authStatus.source)}
            </span>
          )}
        </div>

        <div className="igh-topbar-right">
          {availableYears.length > 0 && (
            <div className="igh-year-tabs" role="tablist" aria-label="贡献年份">
              <button
                type="button"
                className={`igh-utab${selectedYear === null ? ' is-active' : ''}`}
                onClick={() => setSelectedYear(null)}
              >
                近一年
              </button>
              {availableYears.slice(0, 4).map((y) => (
                <button
                  key={y}
                  type="button"
                  className={`igh-utab${selectedYear === y ? ' is-active' : ''}`}
                  onClick={() => setSelectedYear(y)}
                >
                  {y}
                </button>
              ))}
            </div>
          )}
          <span className="igh-sep" aria-hidden="true" />
          <button
            type="button"
            className={`igh-text-btn${tokenPanelOpen ? ' is-active' : ''}`}
            onClick={() => setTokenPanelOpen((v) => !v)}
          >
            凭据
          </button>
          <button
            type="button"
            className="igh-text-btn is-icon"
            title="刷新 GitHub 数据"
            disabled={loading}
            onClick={() => void loadGitHubData(selectedYear)}
          >
            <IdeRefreshIcon />
          </button>
          <span className="igh-sep" aria-hidden="true" />
          <button
            type="button"
            className="igh-text-btn is-return"
            onClick={onClose}
          >
            返回代码
          </button>
        </div>
      </header>

      {/* Optional Compact Token Bar */}
      {tokenPanelOpen && (
        <div className="igh-token-strip">
          <div className="igh-token-info">
            <strong>GitHub 连接方式</strong>
            <span>
              {authStatus?.hasGhCli
                ? '已自动检测到本机 gh CLI 登录凭据；如需覆盖可存入个人 PAT（Windows 凭据管理器加密存储）。'
                : '在终端运行 `gh auth login` 即可免密接入，或填入具备 repo / read:user 权限的 Fine-Grained PAT。'}
            </span>
          </div>
          <div className="igh-token-form">
            <input
              type="password"
              className="igh-minimal-input"
              placeholder="ghp_... / github_pat_..."
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSaveToken();
              }}
            />
            <button
              type="button"
              className="igh-action-link is-primary"
              disabled={!tokenDraft.trim() || tokenBusy}
              onClick={() => void handleSaveToken()}
            >
              {tokenBusy ? '保存中…' : '保存 PAT'}
            </button>
            {authStatus?.hasSavedPat && (
              <button
                type="button"
                className="igh-action-link is-danger"
                disabled={tokenBusy}
                onClick={() => void handleClearToken()}
              >
                清除 PAT
              </button>
            )}
          </div>
        </div>
      )}

      {error && <div className="igh-error-strip">{error}</div>}

      {loading && !overview ? (
        <div className="igh-empty-state">
          正在通过 GitHub GraphQL 拉取你的贡献热力图与仓库列表…
        </div>
      ) : !overview ? (
        <div className="igh-empty-state">
          尚未连接 GitHub 账号。请在上方输入 Personal Access Token，或在终端执行{' '}
          <code>gh auth login</code> 后点击刷新。
        </div>
      ) : (
        <>
          {/* Upper Seamless Band: Left Contribution Heatmap | 1px Hairline | Right Languages & Sync */}
          <div className="igh-instrument-band">
            <div className="igh-contrib-zone">
              {/* 4 Tabular KPI Anchors */}
              <div className="igh-kpi-grid">
                <div className="igh-kpi-cell">
                  <span className="igh-kpi-label">
                    {selectedYear ? `${selectedYear} 年贡献` : '近 365 天贡献'}
                  </span>
                  <strong className="igh-kpi-num">
                    {overview.contributions.totalContributions.toLocaleString()}
                  </strong>
                  <span className="igh-kpi-sub">
                    提交 {overview.contributions.commitContributions} · PR{' '}
                    {overview.contributions.prContributions}
                    {overview.contributions.restrictedContributions > 0
                      ? ` · 私有 ${overview.contributions.restrictedContributions}`
                      : ''}
                  </span>
                </div>

                <div className="igh-kpi-cell">
                  <span className="igh-kpi-label">当前连续</span>
                  <div className="igh-kpi-value-row">
                    <strong className="igh-kpi-num">
                      {overview.contributions.currentStreak}
                    </strong>
                    <span className="igh-kpi-unit">天</span>
                  </div>
                  <span className="igh-kpi-sub">
                    活跃 {overview.contributions.activeDays} 天
                  </span>
                </div>

                <div className="igh-kpi-cell">
                  <span className="igh-kpi-label">最长连续</span>
                  <div className="igh-kpi-value-row">
                    <strong className="igh-kpi-num">
                      {overview.contributions.longestStreak}
                    </strong>
                    <span className="igh-kpi-unit">天</span>
                  </div>
                  <span className="igh-kpi-sub">
                    单日峰值 {overview.contributions.maxDaily}
                    {overview.contributions.busiestDate
                      ? ` (${overview.contributions.busiestDate.slice(5)})`
                      : ''}
                  </span>
                </div>

                <div className="igh-kpi-cell">
                  <span className="igh-kpi-label">远端仓库</span>
                  <div className="igh-kpi-value-row">
                    <strong className="igh-kpi-num">
                      {overview.totalRepoCount}
                    </strong>
                    <span className="igh-kpi-unit">
                      ★ {overview.totalStars}
                    </span>
                  </div>
                  <span className="igh-kpi-sub">
                    公开 {overview.publicRepoCount} · 私有{' '}
                    {overview.privateRepoCount}
                  </span>
                </div>
              </div>

              {/* 53-Week Contribution Calendar (2D Heatmap / 3D Skyline Bars) */}
              <div className="igh-heatmap-block">
                <div className="igh-heatmap-head">
                  <span className="igh-heatmap-readout">
                    {hoveredDay
                      ? `${hoveredDay.date} · ${hoveredDay.count} 次贡献`
                      : contribView === '3d'
                        ? '拖拽旋转 · 滚轮缩放 · 悬停查看当日提交'
                        : '悬停任意方格查看当日提交详情'}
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
                        aria-selected={contribView === '2d'}
                        className={`igh-utab${contribView === '2d' ? ' is-active' : ''}`}
                        onClick={() => changeContribView('2d')}
                      >
                        2D
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={contribView === '3d'}
                        className={`igh-utab${contribView === '3d' ? ' is-active' : ''}`}
                        onClick={() => changeContribView('3d')}
                      >
                        3D
                      </button>
                    </div>
                    {contribView === '3d' && (
                      <>
                        <i className="igh-sep" aria-hidden="true" />
                        <button
                          type="button"
                          className="igh-text-btn"
                          title="切换 3D 柱体配色（GitHub 绿阶 / 当前主题色）"
                          onClick={toggleContribPalette}
                        >
                          {contribPalette === 'green' ? '绿阶' : '主题色'}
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
                      className={`igh-legend${contribPalette === 'accent' && contribView === '3d' ? ' is-accent' : ''}`}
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
                  {contribView === '3d' ? (
                    <IdeGitHubContributions3D
                      weeks={weeks}
                      maxDaily={overview.contributions.maxDaily}
                      palette={contribPalette}
                      resetSignal={resetSignal}
                      onHoverDay={setHoveredDay}
                      onFallbackTo2D={() => {
                        changeContribView('2d');
                        onFlashNotice(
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
                        aria-label="GitHub 贡献热力图"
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
                            const y =
                              HEATMAP_TOP_PAD + day.weekday * HEATMAP_STEP;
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
                              />
                            );
                          }),
                        )}
                      </svg>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Precision Rail: Language Breakdown + Local Project Sync / Publish */}
            <aside
              className="igh-side-rail"
              aria-label="语言分布与本地远端同步"
            >
              <div className="igh-rail-section">
                <div className="igh-rail-head">
                  <span>语言栈分布</span>
                  <span className="igh-mono-muted">原创仓库统计</span>
                </div>
                {overview.languages.length === 0 ? (
                  <span className="igh-mono-muted">暂无语言统计</span>
                ) : (
                  <>
                    <div className="igh-lang-bar" aria-hidden="true">
                      {overview.languages.map((lang) => (
                        <i
                          key={lang.name}
                          style={{
                            width: `${Math.max(1.5, lang.percent)}%`,
                            background: lang.color,
                          }}
                          title={`${lang.name} ${lang.percent}%`}
                        />
                      ))}
                    </div>
                    <div className="igh-lang-grid">
                      {overview.languages.slice(0, 6).map((lang) => (
                        <div key={lang.name} className="igh-lang-item">
                          <i
                            className="igh-lang-dot"
                            style={{ background: lang.color }}
                          />
                          <span className="igh-lang-name">{lang.name}</span>
                          <span className="igh-lang-pct">
                            {lang.percent.toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="igh-rail-section is-sync">
                <div className="igh-rail-head">
                  <span>当前本地工程</span>
                  {projectRoot && (
                    <span className="igh-mono-muted">
                      {projectFolderName(projectRoot)}
                    </span>
                  )}
                </div>

                {!projectRoot ? (
                  <span className="igh-mono-muted">
                    尚未打开本地项目目录，可在下方直接克隆远端仓库。
                  </span>
                ) : localRemote ? (
                  <div className="igh-sync-linked">
                    <div className="igh-sync-repo-row">
                      <strong title={localRemote.remoteUrl}>
                        {localRemote.fullName}
                      </strong>
                      {localRemote.branch && (
                        <span className="igh-mono-muted">
                          ⎇ {localRemote.branch}
                          {gitStatus && gitStatus.ahead > 0
                            ? ` ↑${gitStatus.ahead}`
                            : ''}
                          {gitStatus && gitStatus.behind > 0
                            ? ` ↓${gitStatus.behind}`
                            : ''}
                        </span>
                      )}
                    </div>
                    <div className="igh-sync-actions">
                      <button
                        type="button"
                        className="igh-action-link"
                        disabled={Boolean(syncBusy)}
                        onClick={() => void handleLocalSync('fetch')}
                      >
                        {syncBusy === 'fetch' ? '抓取中…' : '抓取'}
                      </button>
                      <span className="igh-sep" aria-hidden="true" />
                      <button
                        type="button"
                        className="igh-action-link"
                        disabled={Boolean(syncBusy)}
                        onClick={() => void handleLocalSync('pull')}
                      >
                        {syncBusy === 'pull' ? '拉取中…' : '拉取 Pull'}
                      </button>
                      <span className="igh-sep" aria-hidden="true" />
                      <button
                        type="button"
                        className="igh-action-link is-primary"
                        disabled={Boolean(syncBusy)}
                        onClick={() => void handleLocalSync('push')}
                      >
                        {syncBusy === 'push' ? '推送中…' : '推送 Push'}
                      </button>
                      <span className="igh-sep" aria-hidden="true" />
                      <button
                        type="button"
                        className="igh-action-link"
                        onClick={() =>
                          void ideApi.githubOpenExternal(
                            `https://github.com/${localRemote.fullName}`,
                          )
                        }
                      >
                        主页 ↗
                      </button>
                    </div>
                  </div>
                ) : publishOpen ? (
                  <div className="igh-publish-form">
                    <input
                      type="text"
                      className="igh-minimal-input"
                      placeholder="新仓库名称（英文/数字/-）"
                      value={publishName}
                      onChange={(e) => setPublishName(e.target.value)}
                    />
                    <input
                      type="text"
                      className="igh-minimal-input"
                      placeholder="仓库简介（可选）"
                      value={publishDesc}
                      onChange={(e) => setPublishDesc(e.target.value)}
                    />
                    <div className="igh-publish-foot">
                      <div className="igh-vis-toggle">
                        <button
                          type="button"
                          className={`igh-utab${publishPrivate ? ' is-active' : ''}`}
                          onClick={() => setPublishPrivate(true)}
                        >
                          私有
                        </button>
                        <button
                          type="button"
                          className={`igh-utab${!publishPrivate ? ' is-active' : ''}`}
                          onClick={() => setPublishPrivate(false)}
                        >
                          公开
                        </button>
                      </div>
                      <div className="igh-publish-btns">
                        <button
                          type="button"
                          className="igh-action-link"
                          disabled={publishBusy}
                          onClick={() => setPublishOpen(false)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="igh-action-link is-primary"
                          disabled={!publishName.trim() || publishBusy}
                          onClick={() => void handlePublishProject()}
                        >
                          {publishBusy ? '发布中…' : '创建并推送'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="igh-sync-unlinked">
                    <span className="igh-mono-muted">
                      当前目录尚未关联 GitHub 远端仓库。
                    </span>
                    <button
                      type="button"
                      className="igh-action-link is-primary"
                      onClick={() => setPublishOpen(true)}
                    >
                      + 发布当前工程到 GitHub
                    </button>
                  </div>
                )}
              </div>
            </aside>
          </div>

          {/* Lower Full-Height Quiet Repositories Table */}
          <div className="igh-table-zone">
            <div className="igh-table-toolbar">
              <div className="igh-table-toolbar-left">
                <span className="igh-table-label">
                  远端仓库 ({filteredRepos.length})
                </span>
                <div className="igh-utabs" role="tablist">
                  <button
                    type="button"
                    className={`igh-utab${repoFilter === 'all' ? ' is-active' : ''}`}
                    onClick={() => setRepoFilter('all')}
                  >
                    全部 {overview.repos.length}
                  </button>
                  <button
                    type="button"
                    className={`igh-utab${repoFilter === 'source' ? ' is-active' : ''}`}
                    onClick={() => setRepoFilter('source')}
                  >
                    原创 {sourceRepoCount}
                  </button>
                  <button
                    type="button"
                    className={`igh-utab${repoFilter === 'private' ? ' is-active' : ''}`}
                    onClick={() => setRepoFilter('private')}
                  >
                    私有 {overview.privateRepoCount}
                  </button>
                  <button
                    type="button"
                    className={`igh-utab${repoFilter === 'public' ? ' is-active' : ''}`}
                    onClick={() => setRepoFilter('public')}
                  >
                    公开 {overview.publicRepoCount}
                  </button>
                  <button
                    type="button"
                    className={`igh-utab${repoFilter === 'fork' ? ' is-active' : ''}`}
                    onClick={() => setRepoFilter('fork')}
                  >
                    Fork {forkRepoCount}
                  </button>
                </div>
              </div>

              <div className="igh-table-toolbar-right">
                <input
                  type="text"
                  className="igh-minimal-search"
                  placeholder="筛选仓库名、简介或语言…"
                  value={repoQuery}
                  onChange={(e) => setRepoQuery(e.target.value)}
                />
                <select
                  className="igh-minimal-select"
                  aria-label="仓库排序"
                  value={repoSort}
                  onChange={(e) =>
                    setRepoSort(e.target.value as GitHubRepoSort)
                  }
                >
                  <option value="pushed">最近推送</option>
                  <option value="stars">按 Stars</option>
                  <option value="name">按名称</option>
                </select>
              </div>
            </div>

            <div className="igh-table-scroll">
              <div className="igh-table-head">
                <span>仓库与简介</span>
                <span>语言</span>
                <span className="is-num">Stars</span>
                <span className="is-num">PR / Issue</span>
                <span className="is-num">体积</span>
                <span className="is-num">最近推送</span>
                <span className="is-right">操作</span>
              </div>

              {filteredRepos.length === 0 ? (
                <div className="igh-empty-inline">
                  当前筛选条件下无匹配仓库。
                </div>
              ) : (
                filteredRepos.map((repo) => {
                  const isCurrentLocal =
                    localRemote?.fullName.toLowerCase() ===
                    repo.fullName.toLowerCase();
                  const isCloning = cloningRepo === repo.fullName;

                  return (
                    <div
                      key={repo.fullName}
                      className={`igh-trow${isCurrentLocal ? ' is-current' : ''}`}
                    >
                      <div className="igh-repo-main">
                        <div className="igh-repo-name-row">
                          <strong title={repo.fullName}>{repo.name}</strong>
                          <span className="igh-repo-vis">
                            {repo.isPrivate ? '私有' : '公开'}
                          </span>
                          {repo.isFork && (
                            <span className="igh-repo-vis">Fork</span>
                          )}
                          {repo.isArchived && (
                            <span className="igh-repo-vis">归档</span>
                          )}
                          {isCurrentLocal && (
                            <span className="igh-repo-current-tag">
                              当前工程
                            </span>
                          )}
                        </div>
                        {repo.description && (
                          <span
                            className="igh-repo-desc"
                            title={repo.description}
                          >
                            {repo.description}
                          </span>
                        )}
                      </div>

                      <div className="igh-lang-cell">
                        {repo.primaryLanguage ? (
                          <>
                            <i
                              className="igh-lang-dot"
                              style={{
                                background:
                                  repo.primaryLanguageColor || '#64748b',
                              }}
                            />
                            <span>{repo.primaryLanguage}</span>
                          </>
                        ) : (
                          <span className="igh-mono-muted">—</span>
                        )}
                      </div>

                      <span className="igh-cell-mono is-num">
                        {repo.stars > 0 ? `★ ${repo.stars}` : '—'}
                      </span>

                      <span className="igh-cell-mono is-num">
                        {repo.openPrs > 0 || repo.openIssues > 0
                          ? `${repo.openPrs} / ${repo.openIssues}`
                          : '—'}
                      </span>

                      <span className="igh-cell-mono is-num">
                        {formatRepoSizeKb(repo.diskUsageKb)}
                      </span>

                      <span className="igh-cell-mono is-num">
                        {formatRelativeIsoTime(repo.pushedAt)}
                      </span>

                      <div
                        className={`igh-row-actions${isCloning ? ' is-visible' : ''}`}
                      >
                        <button
                          type="button"
                          className="igh-row-link is-primary"
                          disabled={Boolean(cloningRepo)}
                          onClick={() => void handleCloneAndOpen(repo)}
                        >
                          {isCloning ? '克隆中…' : '克隆打开'}
                        </button>
                        <button
                          type="button"
                          className="igh-row-link"
                          onClick={() =>
                            void ideApi.githubOpenExternal(repo.htmlUrl)
                          }
                        >
                          主页 ↗
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
});
