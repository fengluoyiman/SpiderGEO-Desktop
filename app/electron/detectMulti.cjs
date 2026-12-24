async function runWithConcurrency(items = [], worker, { concurrency = 2, signal = { cancelled: false } } = {}) {
  if (typeof worker !== 'function') throw new Error('runWithConcurrency 需要 worker');
  const list = Array.from(items || []);
  let available = Math.max(1, Math.min(list.length || 1, Math.floor(Number(concurrency) || 1)));
  const waiting = [];
  const acquire = () => new Promise(resolve => {
    if (available > 0) { available--; resolve(); }
    else waiting.push(resolve);
  });
  const release = () => {
    if (waiting.length) waiting.shift()();
    else available++;
  };
  const results = await Promise.all(list.map(async (item, index) => {
    await acquire();
    let held = true;
    // 尚未打开浏览器的任务可让出名额。重新启动之前必须先取回名额。
    const yieldSlot = async wait => {
      held = false;
      release();
      await wait();
      await acquire();
      held = true;
      if (signal?.cancelled) throw Error('已停止监控');
    };
    try {
      if (!signal?.cancelled) return await worker(item, index, yieldSlot);
    } finally {
      if (held) release();
    }
  }));
  return results.filter(Boolean);
}

module.exports = { runWithConcurrency };
