'use strict';

// node scripts/monitorBatch.cjs <run directory> <platform> ...
// Each directory has its own plan.json and immutable, per-attempt evidence.
const fs = require('node:fs');
const path = require('node:path');
const { runDetection } = require('../electron/detectRun.cjs');
const { waitForHuman } = require('../electron/monitorWait.cjs');
const driver = require('../electron/detectDriver.cjs');
const { replaceFile } = require('../electron/monitorWrite.cjs');

function makeJobs(plan, platform) {
  const { rounds, batchSize, categories, platforms } = plan;
  const questions = categories.flatMap(c => c.questions);
  if (!platforms.includes(platform) || !driver.listPlatforms().some(p => p.name === platform)
    || !Number.isInteger(batchSize) || batchSize < 1 || !Number.isInteger(rounds) || rounds < 1 || rounds > 20
    || !questions.length || questions.some(q => !q.trim() || q !== q.trim()) || questions.length !== new Set(questions).size) {
    throw Error('平台、批次、轮次或问题清单不合法');
  }
  const jobs = [];
  for (let start = 0; start < questions.length; start += batchSize) {
    for (let round = 1; round <= rounds; round++) {
      questions.slice(start, start + batchSize).forEach((question, i) => {
        const number = start + i + 1;
        jobs.push({ key: [platform, number, round].join('-'), platform, number, question, round, batch: 1 + start / batchSize });
      });
    }
  }
  return jobs;
}

function accepted(result) {
  const text = result.answer?.text?.trim() || '';
  if (result.platform === 'yuanbao' && text.length < 200 && /^我(?:会|先|将|来)/.test(text)) return false;
  return result.status === 'complete' && result.validation?.valid === true && !result.error
    && result.meta?.stable === true && text.length >= 20 && text !== result.question;
}

function loadRun(dir) {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  const jobs = plan.platforms.flatMap(p => makeJobs(plan, p));
  const byKey = new Map(jobs.map(j => [j.key, j]));
  const records = [];
  const done = new Map();
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sample.json'))) {
    const { job, result } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const current = byKey.get(job.key);
    if (!current || current.question !== result.question || current.platform !== result.platform
      || current.number !== job.number || current.round !== job.round || job.question !== result.question) {
      throw Error('样本与计划不匹配 ' + file);
    }
    const record = { job: current, result, file };
    // 仅关联逐字核对过的原对话回读信源，保留首次采集的原始证据。
    const supplement = path.join(dir, file + '.sources.json');
    if (fs.existsSync(supplement)) {
      const extra = JSON.parse(fs.readFileSync(supplement, 'utf8'));
      if (extra.key !== job.key || !extra.id || extra.id !== result.id) throw Error('信源与样本不匹配 ' + file);
      record.sourceFile = file + '.sources.json';
      record.panel = extra.citations;
    }
    records.push(record);
    if (accepted(result)) {
      if (done.has(job.key)) throw Error('有效样本重复 ' + job.key);
      done.set(job.key, record);
    }
  }
  return { plan, jobs, records, done };
}

function save(dir, file, value) {
  const target = path.join(dir, file);
  fs.writeFileSync(target + '.tmp', JSON.stringify(value));
  replaceFile(target + '.tmp', target);
}

async function runBatches(pending, run, signal, pause = () => new Promise(resolve => setTimeout(resolve, 20000))) {
  let first = true;
  for (const batch of Object.values(Object.groupBy(pending, job => job.batch))) {
    if (signal.cancelled) break;
    if (!first) await pause();
    first = false;
    if (signal.cancelled) break;
    const { results } = await run(batch);
    const retry = batch.filter((_, index) => results[index] && !accepted(results[index]));
    if (retry.length && !signal.cancelled) {
      await pause();
      if (!signal.cancelled) await run(retry);
    }
  }
}

async function collect(dir, platform) {
  const { jobs, done } = loadRun(dir);
  const pending = jobs.filter(j => j.platform === platform && !done.has(j.key));
  if (!pending.length) return;
  const signal = { get cancelled() {
    return stopped || fs.existsSync(path.join(dir, 'STOP')) || fs.existsSync(path.join(dir, 'STOP-' + platform));
  } };
  let stopped = false, recoverable = false, failures = 0, current = pending[0], ctx;
  const log = (stage, message = '') => {
    const state = { ts: new Date().toISOString(), pid: process.pid, platform, stage, key: current.key, message };
    save(dir, platform + '.state.json', state);
    fs.appendFileSync(path.join(dir, platform + '.log'), JSON.stringify(state) + '\n');
  };
  try {
    if (signal.cancelled) return;
    log('opening');
    const browser = await driver.openBrowser({ platform });
    ctx = browser.ctx;
    const page = browser.page;
    const windowState = state => driver.setBrowserWindowState({ ctx, page, state }).catch(() => {});
    const wait = async (code, check) => {
      await windowState('normal');
      await page.bringToFront().catch(() => {});
      await waitForHuman({ code, signal, check, message: code, closed: () => page.isClosed(),
        timeoutMs: 30 * 60 * 1000, notify: m => log(m ? 'waiting' : 'checking', m) });
      await windowState('minimized');
    };
    const login = async () => wait('LOGIN_REQUIRED', async () =>
      (await driver.detectLoginState({ page, platform, waitMs: 1000 })).loggedIn);
    if (!(await driver.detectLoginState({ page, platform })).loggedIn) await login();
    await windowState('minimized');
    const run = async list => runDetection({
      questions: list.map(j => j.question), minIntervalMs: 20000, cooldownMs: 5000, signal,
      beforeAsk: async (_, index) => {
        current = list[index];
        log('preparing');
        const state = await driver.startNewConversation({ page, platform });
        if (!state.loggedIn) await login();
        if (signal.cancelled) throw Error('已停止监控');
      },
      ask: async question => {
        log('asking');
        const ask = () => driver.askQuestion({ page, platform, question, signal, evidenceMode: 'none',
          waitForVerification: adapter => wait('VERIFICATION_REQUIRED', async () =>
            (await adapter.verificationState())?.required === false &&
            await page.evaluate(() => document.readyState !== 'loading' && !!document.body?.innerText)) });
        try { return await ask(); }
        catch (error) {
          if (error.code !== 'LOGIN_REQUIRED') throw error;
          await login();
          await driver.startNewConversation({ page, platform });
          return ask();
        }
      },
      onResult: result => {
        result.platform = platform;
        result.index = current.number - 1;
        save(dir, current.key + '.' + Date.now() + '.sample.json', { job: current, result });
        const valid = accepted(result);
        log(valid ? 'saved' : 'failed', result.error || result.meta?.warning);
        failures = valid ? 0 : failures + 1;
        const restricted = result.meta?.requiresHuman || ['LOGIN_REQUIRED', 'VERIFICATION_REQUIRED', 'QUOTA_EXHAUSTED'].includes(result.meta?.code);
        if (failures >= 2 || restricted || page.isClosed()) {
          recoverable = failures >= 2 && !restricted && !signal.cancelled && !page.isClosed();
          stopped = true;
        }
      },
    });
    await runBatches(pending, run, signal);
    log(signal.cancelled ? 'paused' : 'finished');
    return recoverable;
  } catch (error) {
    log('blocked', String(error.message).slice(0, 300));
    process.exitCode = 1;
  } finally {
    await ctx?.close().catch(() => {});
  }
}

// 仅对普通故障重开原平台。跨会话读取磁盘断点，绝不重新发送已通过校验的样本。
async function resumeAfterOutage(collectOnce, cancelled, onBackoff, sleep = ms => new Promise(r => setTimeout(r, ms))) {
  for (const wait of [0, 180, 300]) {
    if (cancelled()) return;
    if (wait) {
      onBackoff(wait);
      for (let i = 0; i < wait && !cancelled(); i++) await sleep(1000);
    }
    if (cancelled() || !await collectOnce()) return;
  }
}

if (require.main === module) {
  const [dir, ...platforms] = process.argv.slice(2);
  if (!platforms.length) throw Error('请指定要测量的平台');
  const plan = loadRun(dir).plan;
  for (const platform of platforms) makeJobs(plan, platform);
  Promise.all([...new Set(platforms)].map(p => resumeAfterOutage(
    () => collect(dir, p),
    () => ['STOP', 'STOP-' + p].some(file => fs.existsSync(path.join(dir, file))),
    wait => {
      const file = p + '.state.json';
      const last = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      save(dir, file, { ...last, ts: new Date().toISOString(), stage: 'backoff', message: wait + ' 秒后重开' });
    },
  ))).catch(e => {
    console.error(e);
    process.exitCode = 1;
  });
}
module.exports = { makeJobs, accepted, loadRun, save, runBatches, resumeAfterOutage };
