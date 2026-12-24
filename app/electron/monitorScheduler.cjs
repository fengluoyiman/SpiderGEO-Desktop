'use strict';

// 续跑传入的是未完成的题目列表，同题出现几次就只补几份。
function planBatches(expanded, size = 10) {
  const counts = new Map();
  for (const q of expanded) counts.set(q, (counts.get(q) || 0) + 1);
  const questions = [...counts.keys()];
  const batches = [];
  let index = 0;
  for (let i = 0; i < questions.length; i += size) {
    const group = questions.slice(i, i + size);
    const jobs = [];
    for (let round = 1; round <= Math.max(...group.map(q => counts.get(q))); round++) {
      for (const question of group) {
        if (counts.get(question) >= round) jobs.push({ question, index: index++ });
      }
    }
    batches.push(jobs);
  }
  return batches;
}

async function pause(signal) {
  for (let i = 0; i < 40 && !signal.cancelled; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}

function classifySample(result) {
  if (result.meta?.requiresHuman || ['LOGIN_REQUIRED', 'VERIFICATION_REQUIRED', 'QUOTA_EXHAUSTED'].includes(result.meta?.code)) return 'blocked';
  if (result.error || result.status !== 'complete' || !result.answer?.text?.trim()
    || result.validation?.valid === false || result.meta?.stable === false
    || result.answer.text.trim() === result.question.trim()
    || (result.platform === 'yuanbao' && result.answer.text.length < 200 && /^我(?:先|会|将|来)/.test(result.answer.text))) return 'retry';
  return 'ok';
}

// 每批使用独立浏览器会话。正常结果立即存档，普通失败在批末重开一次。
// 人工验证、账号额度和主动取消均不能触发自动补发。
async function schedulePlatform({ platform, displayName, expanded, signal, push, execute, delay = pause }) {
  const batches = planBatches(expanded);
  const results = new Map();
  const emitted = new Set();
  let blocked = false, requiresHuman = false, error = '', started = false;
  const send = event => push({ platform, platformLabel: displayName, ...event });
  function emit(index) {
    if (emitted.has(index) || !results.has(index)) return;
    emitted.add(index);
    send({ stage: 'result', result: results.get(index) });
  }
  for (const [i, batch] of batches.entries()) {
    let queue = batch;
    for (let pass = 0; pass < 2 && queue.length && !blocked && !signal.cancelled; pass++) {
      const first = queue[0];
      const progress = { batch: i + 1, batches: batches.length, index: first.index, total: expanded.length };
      send({ ...progress, stage: pass ? 'recovery' : 'batch' });
      if (started) await delay(signal);
      if (signal.cancelled) break;
      started = true;
      let consecutive = 0, restart = false;
      const control = { get cancelled() { return signal.cancelled || restart || blocked; }, retries: signal.retries ||= new Map() };
      const capture = event => {
        if (event.stage !== 'result') {
          send({ ...progress, ...event, total: expanded.length, index: queue[event.index]?.index ?? first.index });
          return;
        }
        const slot = queue[event.result.index];
        if (!slot || emitted.has(slot.index)) return;
        const result = { ...event.result, platform, index: slot.index };
        const state = classifySample(result);
        if (state !== 'ok') {
          result.status = 'failed';
          result.error ||= result.meta?.warning || '正文不完整，待补采';
          result.validation = { ...result.validation, valid: false, retryRequired: true };
        }
        results.set(slot.index, result);
        if (state === 'blocked') {
          blocked = true;
          requiresHuman = result.meta?.code !== 'QUOTA_EXHAUSTED';
          error = result.error;
        }
        if (state !== 'retry' || pass) emit(slot.index);
        consecutive = state === 'retry' ? consecutive + 1 : 0;
        if (consecutive >= 2) restart = true;
      };
      try {
        const run = await execute(queue.map(j => j.question), control, capture);
        blocked ||= !!run.blocked;
        requiresHuman ||= !!run.requiresHuman;
        if (pass && restart) error = '重新打开后仍连续采集失败，已保存断点';
      } catch (err) {
        requiresHuman = !!err.requiresHuman;
        const transient = /timeout|超时|net::ERR_|browser has been closed|page.*closed|disconnected/i.test(err.message);
        if (pass || requiresHuman || !transient) {
          error = String(err.message).slice(0, 240);
          blocked = true;
        }
      }
      queue = queue.filter(j => !emitted.has(j.index));
    }
    for (const job of batch) emit(job.index);
    if (signal.cancelled || blocked || error) break;
  }
  if (error && !signal.cancelled) send({ stage: 'platform-error', error });
  return { platform, displayName, results: [...results.values()].sort((a,b) => a.index-b.index),
    blocked, requiresHuman, cancelled: signal.cancelled, error };
}

module.exports = { planBatches, schedulePlatform, classifySample };
