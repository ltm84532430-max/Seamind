import { invoke } from '@tauri-apps/api/core';

interface NativeMediaStatus {
  active: boolean;
  playing: boolean;
  positionSeconds: number;
  durationSeconds: number | null;
}

/** Media3 background playback for HTTPS DASH on Android. */
export const mobileMediaApi = {
  sync: (
    url: string,
    title: string,
    positionSeconds: number,
    playing: boolean,
  ) =>
    invoke<void>('mobile_media_sync', { url, title, positionSeconds, playing }),
  play: (url: string, title: string, startSeconds: number) =>
    invoke<void>('mobile_media_play', { url, title, startSeconds }),
  pause: () => invoke<void>('mobile_media_pause'),
  status: () => invoke<NativeMediaStatus>('mobile_media_status'),
  stop: () => invoke<void>('mobile_media_stop'),
};
