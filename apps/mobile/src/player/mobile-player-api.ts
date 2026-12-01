import { invoke } from '@tauri-apps/api/core';

export type MediaKind = 'youtube' | 'dash';

export interface WatchState {
  progressSeconds: number;
  durationSeconds: number | null;
  finished: boolean;
  resumeSeconds: number;
}

export interface MediaItem {
  mediaId: string;
  kind: MediaKind;
  source: string;
  title: string;
  author: string | null;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  lastPlayedAt: number;
  progressSeconds: number | null;
  finished: boolean;
}

export interface Playlist {
  playlistId: string;
  name: string;
  itemCount: number;
}

export interface QueueSnapshot {
  items: MediaItem[];
  activeMediaId: string | null;
}

/** Mobile-only storage; the shapes of progress and resume match desktop playerApi. */
export const mobilePlayerApi = {
  open: (kind: MediaKind, source: string, title: string) =>
    invoke<string>('mobile_player_open', { kind, source, title }),
  watchState: (mediaId: string) =>
    invoke<WatchState | null>('mobile_player_watch_state', { mediaId }),
  saveProgress: (
    mediaId: string,
    progressSeconds: number,
    durationSeconds: number | null,
  ) =>
    invoke<WatchState | null>('mobile_player_save_progress', {
      mediaId,
      progressSeconds,
      durationSeconds,
    }),
  history: () => invoke<MediaItem[]>('mobile_player_history'),
  updateMetadata: (
    mediaId: string,
    metadata: {
      title?: string | null;
      author?: string | null;
      durationSeconds?: number | null;
      thumbnailUrl?: string | null;
    },
  ) => invoke<void>('mobile_player_update_metadata', { mediaId, ...metadata }),
  playlists: () => invoke<Playlist[]>('mobile_player_playlists'),
  playlistCreate: (name: string) =>
    invoke<Playlist>('mobile_player_playlist_create', { name }),
  playlistDelete: (playlistId: string) =>
    invoke<void>('mobile_player_playlist_delete', { playlistId }),
  playlistAdd: (playlistId: string, mediaId: string) =>
    invoke<void>('mobile_player_playlist_add', { playlistId, mediaId }),
  playlistRemove: (playlistId: string, mediaId: string) =>
    invoke<void>('mobile_player_playlist_remove', { playlistId, mediaId }),
  playlistItems: (playlistId: string) =>
    invoke<MediaItem[]>('mobile_player_playlist_items', { playlistId }),
  queueAdd: (mediaId: string) =>
    invoke<void>('mobile_player_queue_add', { mediaId }),
  queueRemove: (mediaId: string) =>
    invoke<void>('mobile_player_queue_remove', { mediaId }),
  queueSetActive: (mediaId: string | null) =>
    invoke<void>('mobile_player_queue_set_active', { mediaId }),
  queueSnapshot: () => invoke<QueueSnapshot>('mobile_player_queue_snapshot'),
};
