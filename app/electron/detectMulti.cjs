async function runWithConcurrency(items = [], worker, { concurrency = 2, signal = { cancelled: false } } = {}) {
  if (typeof worker !== 'function') throw new Error('runWithConcurrency 需要 worker');
  const list = Array.from(items || []);
  const results = new Array(list.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(list.length || 1, Number(concurrency) || 1));
  const runners = Array.from({ length: limit }, async () => {
    for (;;) {
      if (signal?.cancelled) return;
      const index = cursor++;
      if (index >= list.length) return;
      results[index] = await worker(list[index], index);
    }
  });
  await Promise.all(runners);
  return results.filter(Boolean);
}

module.exports = { runWithConcurrency };
