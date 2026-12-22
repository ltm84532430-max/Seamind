import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import type {
  DownloadedArtifact,
  ExportedEpubSource,
  NotebookArtifact,
  NotebookDescription,
  NotebookEnvironment,
  NotebookMcpConfig,
  NotebookNote,
  NotebookQueryResult,
  NotebookSource,
  NotebookSummary,
} from './types';

function optionalProfile(profile?: string | null): string | null {
  const clean = profile?.trim() ?? '';
  return clean ? clean : null;
}

type AnswerUpdate = { partial: string } | { delta: string };

export const notebookLmApi = {
  getEnvironment(): Promise<NotebookEnvironment> {
    return invoke<NotebookEnvironment>('notebooklm_get_environment');
  },

  launchLogin(profile?: string | null): Promise<string> {
    return invoke<string>('notebooklm_launch_login', {
      profile: optionalProfile(profile),
    });
  },

  async pickCookieFile(): Promise<string | null> {
    const selected = await openFileDialog({
      multiple: false,
      directory: false,
      title: '选择 Chrome 导出的 Cookie 文件（cookies.txt 或 JSON）',
      filters: [{ name: 'Cookies', extensions: ['txt', 'json'] }],
    });
    return typeof selected === 'string' ? selected : null;
  },

  importCookies(filePath: string, profile?: string | null): Promise<string> {
    return invoke<string>('notebooklm_import_cookies', {
      filePath,
      profile: optionalProfile(profile),
    });
  },

  loginWithCdp(cdpUrl: string, profile?: string | null): Promise<string> {
    return invoke<string>('notebooklm_login_cdp', {
      cdpUrl,
      profile: optionalProfile(profile),
    });
  },

  listNotebooks(profile?: string | null): Promise<NotebookSummary[]> {
    return invoke<NotebookSummary[]>('notebooklm_list_notebooks', {
      profile: optionalProfile(profile),
    });
  },

  createNotebook(
    title: string,
    profile?: string | null,
  ): Promise<NotebookSummary> {
    return invoke<NotebookSummary>('notebooklm_create_notebook', {
      title,
      profile: optionalProfile(profile),
    });
  },

  sourceContent(sourceId: string, profile?: string | null): Promise<string> {
    return invoke<string>('notebooklm_source_content', {
      sourceId,
      profile: optionalProfile(profile),
    });
  },

  listSources(
    notebookId: string,
    profile?: string | null,
  ): Promise<NotebookSource[]> {
    return invoke<NotebookSource[]>('notebooklm_list_sources', {
      notebookId,
      profile: optionalProfile(profile),
    });
  },

  addSourceFile(
    notebookId: string,
    filePath: string,
    title?: string | null,
    profile?: string | null,
  ): Promise<NotebookSource> {
    return invoke<NotebookSource>('notebooklm_add_source_file', {
      notebookId,
      filePath,
      title: title?.trim() || null,
      profile: optionalProfile(profile),
    });
  },

  addSourceUrl(
    notebookId: string,
    url: string,
    profile?: string | null,
  ): Promise<NotebookSource> {
    return invoke<NotebookSource>('notebooklm_add_source_url', {
      notebookId,
      url,
      profile: optionalProfile(profile),
    });
  },

  exportEpubSource(
    relativePath: string,
    chapterIndex?: number | null,
  ): Promise<ExportedEpubSource> {
    return invoke<ExportedEpubSource>('notebooklm_export_epub_source', {
      relativePath,
      chapterIndex:
        typeof chapterIndex === 'number' && Number.isFinite(chapterIndex)
          ? chapterIndex
          : null,
    });
  },

  exportMarkdownSource(
    title: string,
    markdown: string,
  ): Promise<ExportedEpubSource> {
    return invoke<ExportedEpubSource>('notebooklm_export_markdown_source', {
      title,
      markdown,
    });
  },

  query(
    notebookId: string,
    question: string,
    options?:
      | string
      | null
      | {
          sourceIds?: string[];
          conversationId?: string | null;
          onAnswer?: (text: string) => void;
          profile?: string | null;
        },
  ): Promise<NotebookQueryResult> {
    const resolved =
      typeof options === 'string' || options == null
        ? {
            profile: options ?? null,
            sourceIds: undefined,
            conversationId: null,
            onAnswer: undefined,
          }
        : options;
    let preview = '';
    const onAnswer = new Channel<AnswerUpdate>((frame) => {
      preview = 'delta' in frame ? preview + frame.delta : frame.partial;
      resolved.onAnswer?.(preview);
    });
    return invoke<NotebookQueryResult>('notebooklm_query', {
      notebookId,
      question,
      sourceIds:
        resolved.sourceIds && resolved.sourceIds.length > 0
          ? resolved.sourceIds
          : null,
      conversationId: resolved.conversationId?.trim() || null,
      onAnswer,
      profile: optionalProfile(resolved.profile),
    });
  },

  describeNotebook(
    notebookId: string,
    profile?: string | null,
  ): Promise<NotebookDescription> {
    return invoke<NotebookDescription>('notebooklm_describe_notebook', {
      notebookId,
      profile: optionalProfile(profile),
    });
  },

  listNotes(
    notebookId: string,
    profile?: string | null,
  ): Promise<NotebookNote[]> {
    return invoke<NotebookNote[]>('notebooklm_list_notes', {
      notebookId,
      profile: optionalProfile(profile),
    });
  },

  createNote(
    notebookId: string,
    title: string,
    content: string,
    profile?: string | null,
  ): Promise<NotebookNote> {
    return invoke<NotebookNote>('notebooklm_create_note', {
      notebookId,
      title,
      content,
      profile: optionalProfile(profile),
    });
  },

  startResearch(
    notebookId: string,
    query: string,
    options?: {
      source?: 'web' | 'drive';
      mode?: 'fast' | 'deep';
      profile?: string | null;
    },
  ): Promise<string> {
    return invoke<string>('notebooklm_start_research', {
      notebookId,
      query,
      source: options?.source ?? 'web',
      mode: options?.mode ?? 'fast',
      profile: optionalProfile(options?.profile),
    });
  },

  async pickLocalSourceFile(): Promise<string | null> {
    const selected = await openFileDialog({
      multiple: false,
      directory: false,
      title: '选择要添加为 NotebookLM 来源的本地文件',
      filters: [
        {
          name: '文档',
          extensions: ['pdf', 'md', 'markdown', 'txt', 'csv', 'docx'],
        },
      ],
    });
    return typeof selected === 'string' ? selected : null;
  },

  listArtifacts(
    notebookId: string,
    profile?: string | null,
  ): Promise<NotebookArtifact[]> {
    return invoke<NotebookArtifact[]>('notebooklm_list_artifacts', {
      notebookId,
      profile: optionalProfile(profile),
    });
  },

  createArtifact(
    notebookId: string,
    kind: string,
    options?: {
      instructions?: string | null;
      language?: string | null;
      sourceIds?: string[];
      profile?: string | null;
    },
  ): Promise<NotebookArtifact> {
    return invoke<NotebookArtifact>('notebooklm_create_artifact', {
      notebookId,
      kind,
      instructions: options?.instructions?.trim() || null,
      language: options?.language?.trim() || null,
      sourceIds:
        options?.sourceIds && options.sourceIds.length > 0
          ? options.sourceIds
          : null,
      profile: optionalProfile(options?.profile),
    });
  },

  downloadArtifact(
    notebookId: string,
    artifactId: string,
    kind: string,
    title: string,
    profile?: string | null,
  ): Promise<DownloadedArtifact> {
    return invoke<DownloadedArtifact>('notebooklm_download_artifact', {
      notebookId,
      artifactId,
      kind,
      title,
      profile: optionalProfile(profile),
    });
  },

  getMcpConfig(profile?: string | null): Promise<NotebookMcpConfig> {
    return invoke<NotebookMcpConfig>('notebooklm_get_mcp_config', {
      profile: optionalProfile(profile),
    });
  },

  toPlayableAudioUrl(localPath: string): string {
    return convertFileSrc(localPath);
  },
};
