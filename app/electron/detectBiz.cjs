/**
 * 检测系统·Electron IPC 编排层
 *
 * 职责：
 * - 平台驱动注册表（由 platformRegistry 派生：豆包 / 元宝 / DeepSeek / 通义千问 / 文心一言）
 * - detect:login / detect:status / detect:logout / detect:run / detect:cancel
 * - run 复用 detectDriver.askQuestion + detectRun.runDetection（顺序、失败隔离、取消）
 * - 进度通过 webContents.send('detect:progress', ...) 推送（reqId 区分并发）
 * - 截图落盘 artifacts/品牌名/detect/<序号>-<时间戳>.png
 *
 * 由 main.js 在 app ready 后调用 register()；不注册则不占用 IPC。
 */
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { runDetection } = require('./detectRun.cjs');
const { expandQuestionRuns } = require('./detectPlan.cjs');
const { runWithConcurrency } = require('./detectMulti.cjs');
const {
  normalizeArchiveStore, listMonitorArchives, addMonitorArchive, deleteMonitorArchive,
} = require('./monitorArchive.cjs');
const driver = require('./detectDriver.cjs');
const { createLoginSessionController } = require('./loginSessions.cjs');
const { PLATFORMS: PLATFORM_SPECS } = require('./platformRegistry.cjs');

const loginSessions = createLoginSessionController(driver);
let closingLoginSessions = false;

app.on('before-quit', event => {
  if (closingLoginSessions || !loginSessions.hasOpenSessions()) return;
  event.preventDefault();
  closingLoginSessions = true;
  void loginSessions.closeAll().finally(() => app.quit());
});

/* 平台驱动注册表：name → { displayName, ask: async ({question, platformCtx, screenshotFile}) => result }
   所有平台共用 detectDriver.askQuestion，平台差异由 platformRegistry 注入。 */
const PLATFORMS = {};
for (const spec of Object.values(PLATFORM_SPECS)) {
  PLATFORMS[spec.name] = {
    name: spec.name,
    displayName: spec.displayName,
    home: spec.home,
    async ask({ question, platformCtx, screenshotFile, evidenceMode = 'full' }) {
      if (!platformCtx?.page) throw new Error(`${spec.displayName}会话未初始化`);
      return driver.askQuestion({ page: platformCtx.page, platform: spec.name, question, screenshotFile, evidenceMode });
    },
  };
}

function platformSpec(name = 'doubao') {
  const resolved = driver.getPlatform(name);
  if (!resolved) throw new Error(`未知平台：${name}`);
  const spec = PLATFORMS[resolved.name];
  if (!spec) throw new Error(`未知平台：${name}`);
  return spec;
}

function normalizePlatformNames(values = []) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map(value => driver.getPlatform(value)?.name)
    .filter(Boolean))];
}

/* ── 运行期状态（单实例：一次只跑一个巡检；并发由 UI 防重入） ── */
let running = null;          // { reqId, signal: {cancelled}, sender }

function artifactsDetectDir(brandDir) {
  const raw = String(brandDir || '').trim();
  const root = path.isAbsolute(raw) ? raw : path.join(appUserData(), 'artifacts', raw.replace(/[\\/:*?"<>|]/g, '_'));
  const dir = path.join(root, 'detect');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
let appUserData = () => '';  // 由 register() 注入（app.getPath('userData')）

function archiveFile() {
  return path.join(appUserData(), 'geo-monitor-archives.json');
}

function loadArchiveStore() {
  try { return normalizeArchiveStore(JSON.parse(fs.readFileSync(archiveFile(), 'utf8'))); }
  catch { return normalizeArchiveStore({}); }
}

function saveArchiveStore(store) {
  const file = archiveFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(normalizeArchiveStore(store), null, 2), 'utf8');
}

function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function executePlatformRun({
  platform = 'doubao', questions = [], brandDir = '默认', browser = 'edge',
  minimizeBrowser = true, rounds = 1, evidenceMode = 'full',
  platformQuestionsOverride = null,
  signal = { cancelled: false }, push = () => {},
} = {}) {
  const spec = platformSpec(platform);
  const repeatCount = Math.max(1, Math.min(20, Number(rounds) || 1));
  const expandedQuestions = Array.isArray(platformQuestionsOverride)
    ? platformQuestionsOverride.map(q => String(q || '').trim()).filter(Boolean)
    : expandQuestionRuns(questions, repeatCount);
  if (!expandedQuestions.length) {
    return { platform, displayName: spec.displayName, results: [], cancelled: false, blocked: false, requiresHuman: false };
  }
  /* 启动监控前先关闭同平台遗留的登录窗口，避免共用同一个 persistent profile 目录触发浏览器锁冲突 */
  await loginSessions.close(spec.name).catch(() => {});
  const { ctx, page } = await driver.openBrowser({ browser, headless: false, platform });
  const platformCtx = { page };
  try {
    const s = await driver.detectLoginState({ page, platform });
    push({ platform, platformLabel: spec.displayName, stage: 'login', loggedIn: s.loggedIn });
    if (!s.loggedIn) {
      const detail = s.loginWall ? '页面要求登录（扫码/账号登录）' : '未检测到可用登录态';
      const error = new Error(`${spec.displayName}未登录（${detail}）：请先点击“登录${spec.displayName}”完成一次登录`);
      error.code = 'LOGIN_REQUIRED';
      error.requiresHuman = true;
      throw error;
    }
    if (minimizeBrowser) {
      const windowState = await driver.setBrowserWindowState({ ctx, page, state: 'minimized' }).catch(error => ({ applied: false, reason: String(error?.message || error) }));
      push({ platform, platformLabel: spec.displayName, stage: 'browser-window', minimized: windowState.applied === true, windowState: windowState.state || '', reason: windowState.reason || '' });
    }
    const results = await runDetection({
      questions: expandedQuestions, signal,
      minIntervalMs: 2500,
      /* 首条问题直接复用 openBrowser + 登录检查已经确认可用的输入框，
         避免浏览器打开后再次整页导航。后续样本仍创建独立新对话。 */
      beforeAsk: async (_question, index) => {
        if (index === 0 && s.inputSel) {
          /* 确保豆包等平台从默认的「新工作任务」切换到标准「新对话」，避免消耗工作任务免费额度 */
          await driver.ensureChatMode?.({ page, platform }).catch(() => {});
          push({ platform, platformLabel: spec.displayName, stage: 'conversation-ready', reusedInitialPage: true, index });
          return;
        }
        await driver.startNewConversation({ page, platform });
      },
      ask: async question => {
        const dir = artifactsDetectDir(brandDir);
        const file = evidenceMode === 'none'
          ? ''
          : path.join(dir, `${platform}-${stamp()}-${String(question).slice(0, 20).replace(/[\\/:*?"<>|]/g, '_')}.png`);
        return spec.ask({ question, platformCtx, screenshotFile: file, evidenceMode });
      },
      onProgress: (index, total, question, stage) => push({ platform, platformLabel: spec.displayName, stage, index, total, question }),
      onResult: result => push({ platform, platformLabel: spec.displayName, stage: 'result', result }),
    });
    results.results = results.results.map(item => ({ ...item, platform }));
    return { platform, displayName: spec.displayName, ...results, cancelled: results.cancelled, blocked: results.blocked, requiresHuman: results.requiresHuman };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function executeMultiPlatformRun({
  selected = [], questions = [], brandDir = '默认', browser = 'edge',
  minimizeBrowser = true, rounds = 1, evidenceMode = 'full',
  platformQuestionsMap = null,
  signal = { cancelled: false }, push = () => {}, concurrency = 3,
} = {}) {
  const outputs = await runWithConcurrency(selected, async platform => {
    try {
      const override = platformQuestionsMap && Array.isArray(platformQuestionsMap[platform])
        ? platformQuestionsMap[platform]
        : null;
      return await executePlatformRun({
        platform, questions, brandDir, browser, minimizeBrowser, rounds, evidenceMode,
        platformQuestionsOverride: override, signal, push,
      });
    } catch (error) {
      const spec = platformSpec(platform);
      const message = String(error?.message || error).slice(0, 300);
      push({ platform, platformLabel: spec.displayName, stage: 'platform-error', error: message });
      return { platform, displayName: spec.displayName, results: [], error: message, blocked: error?.requiresHuman === true, requiresHuman: error?.requiresHuman === true, cancelled: signal.cancelled === true };
    }
  }, { concurrency: Math.max(1, Math.min(5, Number(concurrency) || 3)), signal });
  return {
    platform: 'all',
    platforms: outputs,
    results: outputs.flatMap(output => output.results || []),
    cancelled: signal.cancelled === true || outputs.some(output => output.cancelled),
    blocked: outputs.some(output => output.blocked),
    requiresHuman: outputs.some(output => output.requiresHuman),
  };
}

/**
 * 注册 IPC（main.js 调用）。opts.appUserDataPath：() => app.getPath('userData')
 * 返回平台列表（供 UI 查询可用平台）。
 */
function register(opts = {}) {
  appUserData = opts.appUserDataPath || (() => opts.userData || '');

  ipcMain.handle('detect:platforms', () =>
    Object.entries(PLATFORMS).map(([name, spec]) => ({ name, displayName: spec.displayName })));

  ipcMain.handle('detect:login', async (e, { platform = 'doubao' } = {}) => {
    const spec = platformSpec(platform);
    return loginSessions.open({ platform: spec.name, displayName: spec.displayName, home: spec.home });
  });

  ipcMain.handle('detect:status', async (_e, { platform = 'doubao' } = {}) => {
    const spec = platformSpec(platform);
    return loginSessions.status({ platform: spec.name, displayName: spec.displayName });
  });

  ipcMain.handle('detect:logout', async (_e, { platform = 'doubao' } = {}) => {
    const spec = platformSpec(platform);
    await loginSessions.close(spec.name);
    fs.rmSync(driver.profileDirFor(spec.name), { recursive: true, force: true });
    return { cleared: true, platform: spec.name };
  });

  ipcMain.handle('detect:archive-list', (_e, { brandKey = 'default' } = {}) => ({
    archives: listMonitorArchives(loadArchiveStore(), brandKey),
  }));

  ipcMain.handle('detect:archive-save', (_e, { brandKey = 'default', archive = {} } = {}) => {
    const saved = addMonitorArchive(loadArchiveStore(), brandKey, archive);
    saveArchiveStore(saved.store);
    return { archive: saved.archive, archives: saved.archives };
  });

  ipcMain.handle('detect:archive-delete', (_e, { brandKey = 'default', archiveId = '' } = {}) => {
    const deleted = deleteMonitorArchive(loadArchiveStore(), brandKey, archiveId);
    saveArchiveStore(deleted.store);
    return { archives: deleted.archives };
  });

  ipcMain.handle('detect:run', async (e, { questions = [], brandDir = '默认', platform = 'doubao', platforms = [], browser = 'edge', headless = false, minimizeBrowser = true, name = '', reqId, rounds = 1, concurrency = 3, evidenceMode = 'full', platformQuestionsMap = null } = {}) => {
    if (running) throw new Error('已有巡检在运行，请等待完成');
    const runId = String(reqId || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    const signal = { cancelled: false };
    running = { reqId: runId, signal, sender: e.sender };
    const sender = e.sender;
    const push = payload => { try { sender.send('detect:progress', { reqId: runId, ...payload }); } catch {} };

    try {
      const selected = normalizePlatformNames(platforms);
      if (selected.length > 1) return { reqId: runId, ...(await executeMultiPlatformRun({ selected, questions, brandDir, browser, minimizeBrowser, rounds, evidenceMode, platformQuestionsMap, signal, push, concurrency })) };
      if (selected.length === 1) platform = selected[0];
      const override = platformQuestionsMap && Array.isArray(platformQuestionsMap[platform]) ? platformQuestionsMap[platform] : null;
      return { reqId: runId, ...(await executePlatformRun({ platform, questions, brandDir, browser, headless, minimizeBrowser, rounds, evidenceMode, platformQuestionsOverride: override, signal, push })) };
    } finally { running = null; }
  });

  ipcMain.handle('detect:run-multi', async (e, { questions = [], brandDir = '默认', platforms = [], browser = 'edge', headless = false, minimizeBrowser = true, reqId, rounds = 1, concurrency = 3, evidenceMode = 'full', platformQuestionsMap = null } = {}) => {
    if (running) throw new Error('已有巡检在运行，请等待完成');
    const selected = normalizePlatformNames(platforms);
    if (!selected.length) throw new Error('未选择可用检测平台');
    const runId = String(reqId || 'dm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    const signal = { cancelled: false };
    running = { reqId: runId, signal, sender: e.sender };
    const sender = e.sender;
    const push = payload => { try { sender.send('detect:progress', { reqId: runId, ...payload }); } catch {} };
    try {
      return { reqId: runId, ...(await executeMultiPlatformRun({ selected, questions, brandDir, browser, minimizeBrowser, rounds, evidenceMode, platformQuestionsMap, signal, push, concurrency })) };
    } finally { running = null; }
  });

  ipcMain.handle('detect:cancel', () => {
    if (running) { running.signal.cancelled = true; return { cancelled: true }; }
    return { cancelled: false };
  });

  return { platforms: Object.entries(PLATFORMS).map(([name, spec]) => ({ name, displayName: spec.displayName })) };
}

module.exports = { register, PLATFORMS };
