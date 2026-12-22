import { describe, expect, it, vi } from 'vitest';
import { NotebookReads } from '../src/notebooklm/notebooklm-reads';

describe('NotebookReads', () => {
  it('skips in-flight and recent reads but manual refresh always goes through', async () => {
    const reads = new NotebookReads();
    const load = vi.fn(async () => 'text');
    const apply = vi.fn();
    const run = (force = false) =>
      reads.read('overview', load, apply, vi.fn(), { force });
    await Promise.all([run(), run()]);
    await run();
    expect(load).toHaveBeenCalledTimes(1);
    await run(true);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('retries just failed or expired sections and invalidates after writes', async () => {
    const reads = new NotebookReads();
    const onError = vi.fn();
    const notes = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue([]);
    const artifacts = vi.fn(async () => []);
    const read = () =>
      Promise.all([
        reads.read('artifacts', artifacts, vi.fn(), onError, {
          freshMs: 10_000,
        }),
        reads.read('notes', notes, vi.fn(), onError),
      ]);
    vi.useFakeTimers();
    try {
      await read();
      await read();
      expect(onError).toHaveBeenCalledOnce();
      expect(notes).toHaveBeenCalledTimes(2);
      expect(artifacts).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(11_000);
      await read();
      expect(artifacts).toHaveBeenCalledTimes(2);
      expect(notes).toHaveBeenCalledTimes(2);
      reads.invalidate('notes');
      await read();
      expect(notes).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('discards late responses across a notebook switch or forced refresh', async () => {
    const reads = new NotebookReads();
    const apply = vi.fn();
    const onError = vi.fn();
    const run = (text: string, force = false) =>
      reads.read('sources', async () => text, apply, onError, { force });
    const first = run('first');
    reads.clear();
    await Promise.all([first, run('old'), run('new', true)]);
    expect(apply.mock.calls).toEqual([['new']]);
    expect(onError).not.toHaveBeenCalled();
  });
});
