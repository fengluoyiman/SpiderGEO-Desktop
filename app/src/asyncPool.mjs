export async function mapWithConcurrency(items = [], limit = 1, worker) {
  if (typeof worker !== 'function') throw new Error('mapWithConcurrency 需要 worker');
  const list = Array.from(items || []);
  const results = new Array(list.length);
  let cursor = 0;
  const concurrency = Math.max(1, Math.min(list.length || 1, Number(limit) || 1));
  const runners = Array.from({ length: concurrency }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= list.length) return;
      results[index] = await worker(list[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}
