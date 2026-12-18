import { idleTurn } from './idle-queue';
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
  cancelled: () => boolean,
) {
  const result: R[] = [];
  let cursor = 0;
  async function work() {
    while (!cancelled() && cursor < items.length) {
      const index = cursor++;
      result[index] = await run(items[index]);
      if (items.length > 16 && cursor < items.length) await idleTurn();
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(items.length, Math.max(1, limit)) }, work),
  );
  return result;
}
