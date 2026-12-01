import type { TaskResource } from '../tasks/types';
import type { WhiteboardEntityRef } from '../whiteboard/whiteboard-types';

export interface NavigationHandlers {
  openWhiteboardEntityRef?: (
    ref: WhiteboardEntityRef,
    options?: { split?: boolean },
  ) => void;
  openWhiteboardBacklink?: (boardId: string, nodeId: string) => void;
  openTaskResource?: (resource: TaskResource) => Promise<boolean> | void;
  createResourceTask?: (resource: TaskResource, title?: string) => void;
  openYouTubeVideoInPlayer?: (
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ) => void;
  openWikilinkTarget?: (target: string) => Promise<void> | void;
  openMindmapDraft?: (markdown: string, title: string) => void;
}

const activeHandlers: NavigationHandlers = {};

export function registerNavigationHandlers(
  handlers: NavigationHandlers,
): () => void {
  const keys = Object.keys(handlers) as Array<keyof NavigationHandlers>;
  for (const key of keys) {
    if (handlers[key]) {
      activeHandlers[key] = handlers[key] as never;
    }
  }
  return () => {
    for (const key of keys) {
      if (activeHandlers[key] === handlers[key]) {
        delete activeHandlers[key];
      }
    }
  };
}

export const navigationBus = {
  openWhiteboardEntityRef(
    ref: WhiteboardEntityRef,
    options?: { split?: boolean },
  ): void {
    activeHandlers.openWhiteboardEntityRef?.(ref, options);
  },

  openWhiteboardBacklink(boardId: string, nodeId: string): void {
    activeHandlers.openWhiteboardBacklink?.(boardId, nodeId);
  },

  openTaskResource(resource: TaskResource): Promise<boolean> | void {
    return activeHandlers.openTaskResource?.(resource);
  },

  createResourceTask(resource: TaskResource, title?: string): void {
    activeHandlers.createResourceTask?.(resource, title);
  },

  openYouTubeVideoInPlayer(
    videoId: string,
    startSeconds: number,
    fallbackTitle?: string,
  ): void {
    activeHandlers.openYouTubeVideoInPlayer?.(
      videoId,
      startSeconds,
      fallbackTitle,
    );
  },

  openWikilinkTarget(target: string): Promise<void> | void {
    return activeHandlers.openWikilinkTarget?.(target);
  },

  openMindmapDraft(markdown: string, title: string): void {
    activeHandlers.openMindmapDraft?.(markdown, title);
  },
};
