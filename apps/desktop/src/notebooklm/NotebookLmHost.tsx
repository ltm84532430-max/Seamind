import { useEffect } from 'react';
import { useFeedAudio } from '../feed/FeedAudioEngine';
import type { FeedArticle } from '../feed/types';
import { libraryApi } from '../library/library-api';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import { registerNotebookHostHandlers } from './notebooklm-host-bridge';
import { NotebookLmModal } from './NotebookLmModal';

export interface NotebookLmHostProps {
  onRefreshLibrary: () => Promise<void>;
  onOpenMindmap: (markdown: string, title: string) => void;
  onNotify: (message: string) => void;
}

export function NotebookLmHost({
  onRefreshLibrary,
  onOpenMindmap,
  onNotify,
}: NotebookLmHostProps) {
  const { playArticle } = useFeedAudio();

  useEffect(() => {
    registerNotebookHostHandlers({
      onRefreshLibrary,
      onOpenMindmap,
      onNotify,
    });
    return () => registerNotebookHostHandlers(null);
  }, [onRefreshLibrary, onOpenMindmap, onNotify]);

  return (
    <NotebookLmModal
      onPlayAudio={({ id, title, audioUrl, subtitle }) => {
        const syntheticEpisode: FeedArticle = {
          id,
          channelId: 'notebooklm-audio',
          channelTitle: subtitle || 'NotebookLM 音频概览',
          guid: id,
          title,
          author: 'NotebookLM Studio',
          url: '',
          content: '',
          summary: '由 Google NotebookLM 生成并已下载到本地的音频概览。',
          publishedAt: Math.floor(Date.now() / 1000),
          readStatus: 'unread',
          starred: false,
          readingTimeMin: 0,
          createdAt: Math.floor(Date.now() / 1000),
          audioUrl,
          audioType: 'audio/mp4',
        };
        playArticle(syntheticEpisode);
        useWorkspaceStore.getState().setFeedSection('podcasts');
        onNotify(`正在播放 NotebookLM 音频概览「${title}」`);
      }}
      onOpenMindmap={(markdown, title) => {
        onOpenMindmap(markdown, title);
        onNotify(`已将 NotebookLM 导图「${title}」导入思维导图工作区`);
      }}
      onSaveKnowledgeDoc={async (title, markdown, category) => {
        await libraryApi.createTextDocument({
          kind: 'doc',
          category: category || 'NotebookLM',
          title: title.trim() || 'NotebookLM 笔记',
          source: markdown,
        });
        await onRefreshLibrary();
        onNotify(`已保存「${title}」到知识库（${category}）`);
      }}
    />
  );
}
