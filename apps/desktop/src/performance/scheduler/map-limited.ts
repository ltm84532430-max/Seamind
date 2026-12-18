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
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(items.length, Math.max(1, limit)) }, work),
  );
  return result;
}
