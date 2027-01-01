/**
 * Runs fn over items with at most `limit` in flight; results keep input order.
 *
 * @param items - Started in order, one as soon as another finishes.
 * @param limit - Values below 1 still run one at a time.
 * @param fn - A rejection or throw is captured in the results and does not stop the others.
 * @returns One settled result per item, as Promise.allSettled gives; the promise never rejects.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  const queue = items.entries(); // One iterator for all workers, so each item is taken once
  const worker = async () => {
    for (const [i, item] of queue) {
      try {
        results[i] = { status: "fulfilled", value: await fn(item, i) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker),
  );
  return results;
}
