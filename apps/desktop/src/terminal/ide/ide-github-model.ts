import type { IdeGitHubContributionDay, IdeGitHubRepo } from './ide-types';

export type GitHubRepoFilter = 'all' | 'public' | 'private' | 'source' | 'fork';
export type GitHubRepoSort = 'pushed' | 'stars' | 'name';

export interface HeatmapMonthLabel {
  weekIndex: number;
  label: string;
}

const MONTH_ZH = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
] as const;

/**
 * Computes clean non-overlapping month column indices across the 53-week GitHub calendar.
 */
export function computeHeatmapMonthLabels(
  weeks: readonly (readonly IdeGitHubContributionDay[])[],
): HeatmapMonthLabel[] {
  const labels: HeatmapMonthLabel[] = [];
  let prevMonth = -1;
  let lastWeekIdx = -4;

  for (let w = 0; w < weeks.length; w += 1) {
    const firstDay = weeks[w]?.[0];
    if (!firstDay?.date) continue;
    const parts = firstDay.date.split('-');
    const monthNum = Number(parts[1]);
    if (!Number.isFinite(monthNum) || monthNum < 1 || monthNum > 12) continue;
    if (monthNum !== prevMonth) {
      if (w - lastWeekIdx >= 3) {
        labels.push({ weekIndex: w, label: MONTH_ZH[monthNum - 1] });
        lastWeekIdx = w;
      }
      prevMonth = monthNum;
    }
  }
  return labels;
}

export function formatRelativeIsoTime(
  iso: string | null | undefined,
  nowMs = Date.now(),
): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso.slice(0, 10);
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth} 个月前`;
  return iso.slice(0, 10);
}

export function formatRepoSizeKb(kb: number): string {
  if (!Number.isFinite(kb) || kb <= 0) return '0 KB';
  if (kb >= 1024 * 1024) return `${(kb / (1024 * 1024)).toFixed(1)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${Math.round(kb)} KB`;
}

export function filterAndSortGitHubRepos(
  repos: readonly IdeGitHubRepo[],
  options: {
    filter: GitHubRepoFilter;
    sort: GitHubRepoSort;
    query: string;
    currentRemoteFullName?: string | null;
  },
): IdeGitHubRepo[] {
  const q = options.query.trim().toLowerCase();
  const curFull = options.currentRemoteFullName?.toLowerCase() ?? '';

  const filtered = repos.filter((r) => {
    if (options.filter === 'public' && r.isPrivate) return false;
    if (options.filter === 'private' && !r.isPrivate) return false;
    if (options.filter === 'source' && r.isFork) return false;
    if (options.filter === 'fork' && !r.isFork) return false;
    if (!q) return true;
    return (
      r.name.toLowerCase().includes(q) ||
      r.fullName.toLowerCase().includes(q) ||
      (r.description?.toLowerCase().includes(q) ?? false) ||
      (r.primaryLanguage?.toLowerCase().includes(q) ?? false)
    );
  });

  return [...filtered].sort((a, b) => {
    // Pin the currently opened local repository to the very top for instant visibility
    if (curFull) {
      const aCur = a.fullName.toLowerCase() === curFull ? 1 : 0;
      const bCur = b.fullName.toLowerCase() === curFull ? 1 : 0;
      if (aCur !== bCur) return bCur - aCur;
    }
    if (options.sort === 'stars') {
      return b.stars - a.stars || a.name.localeCompare(b.name);
    }
    if (options.sort === 'name') {
      return a.name.localeCompare(b.name);
    }
    const ta = a.pushedAt ? Date.parse(a.pushedAt) : 0;
    const tb = b.pushedAt ? Date.parse(b.pushedAt) : 0;
    return tb - ta;
  });
}

export function authSourceLabel(source: string): string {
  if (source === 'gh_cli') return 'gh CLI 已接入';
  if (source === 'pat') return '个人令牌 PAT';
  if (source === 'env') return '环境变量令牌';
  return '未连接';
}

export type GitHubContributionViewMode = '2d' | '3d';
export type GitHubContributionPalette = 'green' | 'accent';

export const CONTRIBUTION_BAR_STEP = 0.88;
export const CONTRIBUTION_BAR_BASE_HEIGHT = 0.14;
export const CONTRIBUTION_BAR_MIN_ACTIVE_HEIGHT = 0.42;
export const CONTRIBUTION_BAR_MAX_EXTRA_HEIGHT = 6.2;

export interface ContributionBarLayoutItem {
  day: IdeGitHubContributionDay;
  weekIndex: number;
  weekday: number;
  x: number;
  z: number;
  targetHeight: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ContributionBarLayout {
  items: ContributionBarLayoutItem[];
  weekCount: number;
  gridWidth: number;
  gridDepth: number;
}

/**
 * Maps daily contribution counts to architectural bar heights using a concave
 * power curve so low-count days remain clearly visible beside peak commit days.
 */
export function computeContributionBarHeight(
  count: number,
  maxDaily: number,
): number {
  if (!Number.isFinite(count) || count <= 0) {
    return CONTRIBUTION_BAR_BASE_HEIGHT;
  }
  const safeMax = Math.max(1, Number.isFinite(maxDaily) ? maxDaily : 1);
  const ratio = Math.min(1, count / safeMax);
  return (
    CONTRIBUTION_BAR_MIN_ACTIVE_HEIGHT +
    Math.pow(ratio, 0.56) * CONTRIBUTION_BAR_MAX_EXTRA_HEIGHT
  );
}

export function buildContributionBarLayout(
  weeks: readonly (readonly IdeGitHubContributionDay[])[],
  maxDaily: number,
): ContributionBarLayout {
  const weekCount = Math.max(1, weeks.length);
  const gridWidth = weekCount * CONTRIBUTION_BAR_STEP;
  const gridDepth = 7 * CONTRIBUTION_BAR_STEP;
  const originX = -((weekCount - 1) * CONTRIBUTION_BAR_STEP) / 2;
  const originZ = -(6 * CONTRIBUTION_BAR_STEP) / 2;
  const items: ContributionBarLayoutItem[] = [];

  for (let w = 0; w < weeks.length; w += 1) {
    const week = weeks[w] ?? [];
    for (const day of week) {
      const weekday = Math.max(0, Math.min(6, Math.round(day.weekday)));
      const clampedLevel = Math.max(0, Math.min(4, Math.round(day.level))) as
        0 | 1 | 2 | 3 | 4;
      items.push({
        day,
        weekIndex: w,
        weekday,
        x: originX + w * CONTRIBUTION_BAR_STEP,
        z: originZ + weekday * CONTRIBUTION_BAR_STEP,
        targetHeight: computeContributionBarHeight(day.count, maxDaily),
        level: clampedLevel,
      });
    }
  }

  return { items, weekCount, gridWidth, gridDepth };
}
