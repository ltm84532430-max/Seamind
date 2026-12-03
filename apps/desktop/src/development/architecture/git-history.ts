import { invoke } from '@tauri-apps/api/core';

export interface GitRef {
  name: string;
  kind: 'branch' | 'remote' | 'tag';
}

export interface GitCommit {
  id: string;
  parents: string[];
  author: string;
  committedAt: string;
  subject: string;
  refs: GitRef[];
}

export interface GitHistoryPage {
  repository: string;
  branch: string | null;
  head: string | null;
  revision: string;
  offset: number;
  hasMore: boolean;
  commits: GitCommit[];
}

export interface GitCommitDetails {
  message: string;
  parents: string[];
  files: Array<{
    status: string;
    path: string;
    previousPath: string | null;
    projectPath: string | null;
  }>;
}

export const gitHistoryApi = {
  list: (
    root: string,
    path: string | null,
    offset = 0,
    revision: string | null = null,
  ) =>
    invoke<GitHistoryPage | null>('development_git_history', {
      root,
      path,
      offset,
      revision,
    }),
  details: (root: string, id: string) =>
    invoke<GitCommitDetails>('development_git_commit', { root, id }),
};

export interface GitLaneRow {
  lane: number;
  incoming: boolean;
  through: number[];
  parents: number[];
}

export function layoutGitHistory(commits: GitCommit[]) {
  const lanes: Array<string | null> = [];
  function add(id: string, preferred?: number) {
    const vacant = preferred ?? lanes.indexOf(null);
    const slot = vacant < 0 ? lanes.length : vacant;
    lanes[slot] = id;
    return slot;
  }
  let columns = 1;
  const rows = commits.map((commit): GitLaneRow => {
    const incomingLane = lanes.indexOf(commit.id);
    const incoming = incomingLane >= 0;
    const lane = incoming ? incomingLane : add(commit.id);
    const through = lanes.flatMap((item, index) =>
      item !== null && index !== lane ? [index] : [],
    );
    lanes[lane] = null;
    const parents = [...new Set(commit.parents)].map((parent, index) => {
      const existing = lanes.indexOf(parent);
      if (existing >= 0) return existing;
      return add(parent, index === 0 ? lane : undefined);
    });
    columns = Math.max(columns, lanes.length);
    return { lane, incoming, through, parents };
  });
  return { rows, columns };
}
