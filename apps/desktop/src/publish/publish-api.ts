import { invoke } from '@tauri-apps/api/core';
import type {
  PublishExportItemPayload,
  PublishGitActionKind,
  PublishGitActionReport,
  PublishGitRepoState,
  PublishItemDiff,
  PublishPagesStatus,
  PublishPreviewResult,
  PublishRepoBinding,
  PublishRepoHeatmap,
  PublishSiteConfig,
  PublishSyncResult,
} from './publish-types';

export const publishApi = {
  createOrBindRepo: (args: {
    repoName: string;
    description?: string;
    isPrivate: boolean;
    mode: 'create' | 'bind';
  }) =>
    invoke<PublishRepoBinding>('publish_create_or_bind_repo', {
      repoName: args.repoName,
      description: args.description ?? null,
      isPrivate: args.isPrivate,
      mode: args.mode,
    }),

  previewBuild: (
    config: PublishSiteConfig,
    items: PublishExportItemPayload[],
  ) =>
    invoke<PublishPreviewResult>('publish_preview_build', {
      config: {
        ...config,
        customDomain: config.customDomain.trim() || null,
      },
      items,
    }),

  itemDiff: (
    config: PublishSiteConfig,
    items: PublishExportItemPayload[],
    itemId: string,
  ) =>
    invoke<PublishItemDiff>('publish_item_diff', {
      config: {
        ...config,
        customDomain: config.customDomain.trim() || null,
      },
      items,
      itemId,
    }),

  gitInspect: (config: PublishSiteConfig) =>
    invoke<PublishGitRepoState>('publish_git_inspect', {
      config: {
        ...config,
        customDomain: config.customDomain.trim() || null,
      },
    }),

  gitAction: (args: {
    config: PublishSiteConfig;
    items: PublishExportItemPayload[];
    action: PublishGitActionKind;
    commitMessage?: string;
    allowWarnings?: boolean;
    skipWorkflow?: boolean;
  }) =>
    invoke<PublishGitActionReport>('publish_git_action', {
      config: {
        ...args.config,
        customDomain: args.config.customDomain.trim() || null,
      },
      items: args.items,
      action: args.action,
      commitMessage: args.commitMessage?.trim() || null,
      allowWarnings: args.allowWarnings ?? false,
      skipWorkflow: args.skipWorkflow ?? false,
    }),

  syncNow: (args: {
    config: PublishSiteConfig;
    items: PublishExportItemPayload[];
    commitMessage?: string;
    allowWarnings?: boolean;
    skipWorkflow?: boolean;
  }) =>
    invoke<PublishSyncResult>('publish_sync_now', {
      config: {
        ...args.config,
        customDomain: args.config.customDomain.trim() || null,
      },
      items: args.items,
      commitMessage: args.commitMessage?.trim() || null,
      allowWarnings: args.allowWarnings ?? false,
      skipWorkflow: args.skipWorkflow ?? false,
    }),

  getPagesStatus: (owner: string, repo: string) =>
    invoke<PublishPagesStatus>('publish_get_pages_status', { owner, repo }),

  getRepoHeatmap: (config: PublishSiteConfig, year?: number | null) =>
    invoke<PublishRepoHeatmap>('publish_repo_heatmap', {
      config: {
        ...config,
        customDomain: config.customDomain.trim() || null,
      },
      year: year ?? null,
    }),

  readSourcePreview: (sourcePath: string) =>
    invoke<string>('publish_read_source_preview', { sourcePath }),

  openExternalUrl: (url: string) =>
    invoke<void>('publish_open_external_url', { url }),
};
