import { expect, it, vi } from 'vitest';
import { notebookLmApi } from '../src/notebooklm/notebooklm-api';

it('orders channel updates, appends deltas and replaces corrections without touching citations', async () => {
  let deliver: (frame: unknown) => void;
  const final = {
    answer: '修订稿',
    citations: [{ sourceId: 's1', label: '[1]', text: '示例' }],
  };
  const invoke = vi.fn(async () => {
    deliver({ index: 1, message: { delta: '\n  第二行' } });
    deliver({ index: 0, message: { partial: '第一行' } });
    deliver({ index: 2, message: { partial: '修订' } });
    deliver({ index: 3, message: { delta: '稿' } });
    deliver({ index: 4, end: true });
    return final;
  });
  const unregisterCallback = vi.fn();
  vi.stubGlobal('window', {
    __TAURI_INTERNALS__: {
      transformCallback: (cb: typeof deliver) => {
        deliver = cb;
        return 42;
      },
      invoke,
      unregisterCallback,
    },
  });
  try {
    const sourceIds = Array.from({ length: 173 }, (_, i) => 's' + i);
    const snapshots: string[] = [];
    const result = await notebookLmApi.query('n1', '问题', {
      sourceIds,
      onAnswer: (answer) => snapshots.push(answer),
    });
    expect(invoke).toHaveBeenCalledWith(
      'notebooklm_query',
      expect.objectContaining({ sourceIds }),
      undefined,
    );
    expect(snapshots).toEqual(['第一行', '第一行\n  第二行', '修订', '修订稿']);
    expect(result).toEqual(final);
    expect(unregisterCallback).toHaveBeenCalledWith(42);
  } finally {
    vi.unstubAllGlobals();
  }
});
