import { describe, expect, it } from 'vitest';
import {
  authSourceLabel,
  computeHeatmapMonthLabels,
  filterAndSortGitHubRepos,
  formatRelativeIsoTime,
  formatRepoSizeKb,
} from '../src/terminal/ide/ide-github-model';
import type {
  IdeGitHubContributionDay,
  IdeGitHubRepo,
} from '../src/terminal/ide/ide-types';

const SAMPLE_REPOS: IdeGitHubRepo[] = [
  {
    name: 'alpha-quant',
    fullName: 'dev/alpha-quant',
    description: 'High-frequency modeling',
    isPrivate: true,
    isFork: false,
    isArchived: false,
    htmlUrl: 'https://github.com/dev/alpha-quant',
    cloneUrl: 'https://github.com/dev/alpha-quant.git',
    sshUrl: 'git@github.com:dev/alpha-quant.git',
    defaultBranch: 'main',
    stars: 4,
    forks: 0,
    openIssues: 1,
    openPrs: 0,
    pushedAt: '2026-12-20T10:00:00Z',
    updatedAt: '2026-12-20T10:00:00Z',
    diskUsageKb: 2450,
    primaryLanguage: 'Python',
    primaryLanguageColor: '#3572A5',
  },
  {
    name: 'seamind',
    fullName: 'dev/seamind',
    description: 'Research IDE workspace',
    isPrivate: false,
    isFork: false,
    isArchived: false,
    htmlUrl: 'https://github.com/dev/seamind',
    cloneUrl: 'https://github.com/dev/seamind.git',
    sshUrl: 'git@github.com:dev/seamind.git',
    defaultBranch: 'main',
    stars: 128,
    forks: 14,
    openIssues: 3,
    openPrs: 2,
    pushedAt: '2026-12-24T12:00:00Z',
    updatedAt: '2026-12-24T12:00:00Z',
    diskUsageKb: 18500,
    primaryLanguage: 'Rust',
    primaryLanguageColor: '#dea584',
  },
  {
    name: 'nvitop-fork',
    fullName: 'dev/nvitop-fork',
    description: 'Forked GPU monitor',
    isPrivate: false,
    isFork: true,
    isArchived: false,
    htmlUrl: 'https://github.com/dev/nvitop-fork',
    cloneUrl: 'https://github.com/dev/nvitop-fork.git',
    sshUrl: 'git@github.com:dev/nvitop-fork.git',
    defaultBranch: 'main',
    stars: 1,
    forks: 0,
    openIssues: 0,
    openPrs: 0,
    pushedAt: '2026-11-01T08:00:00Z',
    updatedAt: '2026-11-01T08:00:00Z',
    diskUsageKb: 420,
    primaryLanguage: 'Python',
    primaryLanguageColor: '#3572A5',
  },
];

describe('IDE GitHub Hub Model', () => {
  it('computes non-overlapping month labels for 53-week contribution grids', () => {
    const mkWeek = (date: string): IdeGitHubContributionDay[] => [
      { date, count: 1, level: 1, weekday: 0 },
    ];
    const weeks = [
      mkWeek('2026-01-04'),
      mkWeek('2026-01-11'),
      mkWeek('2026-01-18'),
      mkWeek('2026-01-25'),
      mkWeek('2026-02-01'),
      mkWeek('2026-02-08'),
      mkWeek('2026-02-15'),
      mkWeek('2026-02-22'),
      mkWeek('2026-03-01'),
    ];
    expect(computeHeatmapMonthLabels(weeks)).toEqual([
      { weekIndex: 0, label: '1月' },
      { weekIndex: 4, label: '2月' },
      { weekIndex: 8, label: '3月' },
    ]);
  });

  it('filters, sorts, and pins the currently opened project repository', () => {
    const pinned = filterAndSortGitHubRepos(SAMPLE_REPOS, {
      filter: 'all',
      sort: 'stars',
      query: '',
      currentRemoteFullName: 'dev/alpha-quant',
    });
    expect(pinned[0].name).toBe('alpha-quant');
    expect(pinned[1].name).toBe('seamind');

    const sources = filterAndSortGitHubRepos(SAMPLE_REPOS, {
      filter: 'source',
      sort: 'pushed',
      query: 'rust',
    });
    expect(sources.map((r) => r.name)).toEqual(['seamind']);

    const forks = filterAndSortGitHubRepos(SAMPLE_REPOS, {
      filter: 'fork',
      sort: 'name',
      query: '',
    });
    expect(forks.map((r) => r.name)).toEqual(['nvitop-fork']);
  });

  it('formats relative ISO timestamps, repo sizes, and auth source labels', () => {
    const now = Date.parse('2026-12-25T12:00:00Z');
    expect(formatRelativeIsoTime('2026-12-25T11:45:00Z', now)).toBe(
      '15 分钟前',
    );
    expect(formatRelativeIsoTime('2026-12-23T12:00:00Z', now)).toBe('2 天前');
    expect(formatRelativeIsoTime(null, now)).toBe('—');
    expect(formatRepoSizeKb(512)).toBe('512 KB');
    expect(formatRepoSizeKb(2048)).toBe('2.0 MB');
    expect(authSourceLabel('gh_cli')).toBe('gh CLI 已接入');
  });
});
