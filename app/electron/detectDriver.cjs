/**
 * 检测驱动（共享核心，CLI 与 IPC detectBiz 复用）
 *
 * 依赖 playwright-core 驱动系统 Edge/Chrome（免下载浏览器）。
 * 会话：每平台独立持久化 profile（应用数据目录/detect-profile-<平台>），
 * 首次手动登录后复用 cookie。
 *
 * 平台差异全部来自 platformRegistry：首页、适配器、网络采集层。
 *
 * 对外函数：
 * - openBrowser({ platform })          → { ctx, page }  持久会话浏览器（可见，除非 headless=true）
 * - detectLoginState({ page, platform })
 * - startNewConversation({ page, platform })
 * - askQuestion({ page, platform, question, ... }) → 统一检测结果
 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const { getAppDataDir, getBrowserCandidates, normalizeBrowser, resolveBrowserExecutable } = require('./platformPaths.cjs');
const {
  CANDIDATE_INPUT_SELECTORS,
  LOGIN_BTN_SELECTOR, createStabilityDetector, decideLoginState,
  dismissInformationalDialogs, sanitizeAnswerText, isNonContentSourceUrl,
} = require('./detectSelectors.cjs');
const { resolvePlatform, listPlatforms, getPlatform } = require('./platformRegistry.cjs');
const { normalizeDetectionResult } = require('./detectionSchema.cjs');

const { profileError } = require('./monitorWait.cjs');
const DEFAULT_HOME = 'https://www.doubao.com/chat/';
const DEFAULT_PROFILE_ROOT = getAppDataDir();
const DEFAULT_PROFILE = path.join(DEFAULT_PROFILE_ROOT, 'detect-profile');
const EDGE_EXECUTABLES = getBrowserCandidates({ browser: 'edge' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
// 同一次登录态加载故障只刷新一次，恢复后才允许处理下一次独立的超时。
const refreshedSessions = new WeakSet();

function resolveEdgeExecutable() {
  return EDGE_EXECUTABLES.find(fs.existsSync) || null;
}

function resolveExecutable({ browser = 'edge', fallback = false } = {}) {
  return resolveBrowserExecutable({ browser, fallback })?.executablePath || null;
}

/** 平台独立 profile：各站点 cookie 互不干扰，登录态可并存。 */
function profileDirFor(platform) {
  const spec = resolvePlatform(platform);
  return path.join(DEFAULT_PROFILE_ROOT, spec.profileName || `detect-profile-${spec.name}`);
}

const isVisibleElement = el => {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return el.getClientRects().length > 0 && r.width > 20 && r.height > 10
    && cs.visibility !== 'hidden' && cs.display !== 'none';
};

async function firstVisibleSelector(page, selectors) {
  for (const sel of selectors) {
    try {
      const locator = page.locator(sel);
      const count = await locator.count();
      for (let i = 0; i < count; i++) {
        if (await locator.nth(i).evaluate(isVisibleElement)) return sel;
      }
    } catch { /* 未命中 */ }
  }
  return null;
}

/** 打开持久会话浏览器；默认可见（登录需要）。传 headless:true 跳过可见窗口。 */
async function openBrowser({ headless = false, browser = 'edge', platform = 'doubao', profileDir = '', home = '' } = {}) {
  const spec = resolvePlatform(platform);
  const selected = resolveBrowserExecutable({ browser });
  if (!selected) {
    const err = new Error('未找到 Microsoft Edge 或 Google Chrome，请安装其中一个浏览器');
    err.browser = normalizeBrowser(browser);
    err.code = 'NO_BROWSER';
    throw err;
  }
  const { browser: selectedBrowser, executablePath: exe } = selected;
  const targetProfile = profileDir || profileDirFor(spec.name);
  const targetHome = home || spec.home || DEFAULT_HOME;
  fs.mkdirSync(targetProfile, { recursive: true });
  const ctx = await chromium.launchPersistentContext(targetProfile, {
    executablePath: exe,
    chromiumSandbox: true,
    headless,
    viewport: null,
    args: [
      process.platform === 'darwin' ? '--window-size=1360,900' : '--start-maximized',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  }).catch(error => { throw profileError(error, spec.displayName); });
  const page = ctx.pages()[0] || await ctx.newPage();
  /* 首页只需开始响应即可；输入框就绪由 detectLoginState 精确判断。
     等完整 DOMContentLoaded 会被平台大量异步脚本拖慢。 */
  await page.goto(targetHome, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
  return { ctx, page, home: targetHome, browser: selectedBrowser, executablePath: exe, platform: spec.name, profileDir: targetProfile };
}

/**
 * 检测登录态（打开持久会话；必须先过 openBrowser）。
 * 判定顺序：先确认登录墙（扫码/登录弹层），再看是否有可用输入框。
 * 只有存在可用输入框且没有登录墙时才视为已登录。
 */
async function detectLoginState({ page, platform = 'doubao', waitMs = 15000 } = {}) {
  const spec = resolvePlatform(platform);
  const isDoubao = spec.name === 'doubao';
  const adapter = spec.buildAdapter({ page });
  const t0 = Date.now();
  while (Date.now() - t0 < waitMs) {
    /* 登录检查前先关闭明确的产品宣传层；登录/验证层保持人工处理。 */
    await adapter.dismissBlockingUi?.();
    if (adapter.sessionTimeout && await adapter.sessionTimeout()) {
      if (!refreshedSessions.has(page) && !(await adapter.verificationState()).required) {
        refreshedSessions.add(page);
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
        continue;
      }
      return { loggedIn: false, usable: false, inputSel: null, loginWall: true };
    }
    const loginSel = isDoubao ? await firstVisibleSelector(page, [LOGIN_BTN_SELECTOR]) : null;
    const inputSel = await firstVisibleSelector(page, CANDIDATE_INPUT_SELECTORS);
    /* 已登录账号也可能保留“登录”入口；真正决定能否提问的是可用聊天输入框。 */
    if (inputSel) {
      const loginWall = await adapter.loginWall?.().catch(() => false);
      /* 非豆包平台：匿名可看到输入框，登录墙存在才算未登录 */
      const hasLoginButton = isDoubao ? Boolean(loginSel) : Boolean(loginWall);
      if (!hasLoginButton) refreshedSessions.delete(page);
      return { loggedIn: !hasLoginButton, usable: true, inputSel, loginBtn: Boolean(loginSel), loginWall };
    }
    if (isDoubao) {
      const state = decideLoginState({ hasLoginBtn: Boolean(loginSel), hasInput: false });
      if (state === 'logged-out') return { loggedIn: false, usable: false, inputSel: null, loginBtn: true };
    }
    await sleep(300);
  }
  return { loggedIn: false, usable: false, inputSel: null, loginBtn: false };
}

async function ensureChatMode({ page, platform = 'doubao', waitMs = 6000 } = {}) {
  if (!page) return { reset: false };
  const spec = resolvePlatform(platform);
  const adapter = spec.buildAdapter({ page });
  if (typeof adapter.ensureChatMode !== 'function') return { reset: false };
  const res = await adapter.ensureChatMode({ forceNew: false }).catch(() => ({ reset: false }));
  if (res?.reset) {
    await detectLoginState({ page, platform: spec.name, waitMs }).catch(() => {});
  }
  return res;
}

async function startNewConversation({ page, platform = 'doubao', home = '', waitMs = 10000 } = {}) {
  if (!page) throw new Error('新建对话需要 page');
  const spec = resolvePlatform(platform);
  const targetHome = home || spec.home || DEFAULT_HOME;
  const adapter = spec.buildAdapter({ page });
  let spaResetDone = false;
  /* 若当前标签页已停留在同平台域名下，优先点击 SPA 侧栏“新对话”快速切会话，避免整页重刷耗时 2–4 秒 */
  try {
    const currentUrl = typeof page.url === 'function' ? String(page.url() || '') : '';
    const sameHost = currentUrl && new URL(currentUrl).hostname === new URL(targetHome).hostname;
    if (sameHost && typeof adapter.resetConversation === 'function') {
      const resetRes = await adapter.resetConversation().catch(() => ({ reset: false }));
      if (resetRes?.reset === true) {
        await sleep(350);
        spaResetDone = true;
      }
    }
  } catch {}
  if (!spaResetDone) {
    await page.goto(targetHome, { waitUntil: 'commit', timeout: 30000 });
  }
  if (spec.name === 'yuanbao') {
    // 元宝有时在新对话输入框出现后才移除上一条回答，导致较短的新回复无法超过旧基线。
    const oldAnswer = page.locator('.agent-chat__bubble--ai .hyc-content-md').last();
    if (!await oldAnswer.waitFor({ state: 'hidden', timeout: 2500 }).then(() => true, () => false)) {
      await page.goto(targetHome, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await oldAnswer.waitFor({ state: 'hidden', timeout: 5000 });
    }
  }
  await adapter.dismissBlockingUi?.();
  const state = await detectLoginState({ page, platform: spec.name, waitMs });
  if (!spaResetDone && state.inputSel && typeof adapter.ensureChatMode === 'function') {
    await adapter.ensureChatMode({ forceNew: false }).catch(() => {});
  }
  if (!state.inputSel) {
    if (spaResetDone) {
      await page.goto(targetHome, { waitUntil: 'commit', timeout: 30000 });
      await adapter.dismissBlockingUi?.();
      const retryState = await detectLoginState({ page, platform: spec.name, waitMs });
      if (retryState.inputSel) {
        if (typeof adapter.ensureChatMode === 'function') {
          await adapter.ensureChatMode({ forceNew: false }).catch(() => {});
        }
        return { ...retryState, url: page.url?.() || targetHome };
      }
    }
    const error = new Error(`新对话已打开，但未检测到${spec.displayName}输入框`);
    error.code = 'NEW_CONVERSATION_UNAVAILABLE';
    throw error;
  }
  return { ...state, url: page.url?.() || targetHome };
}

async function setBrowserWindowState({ ctx, page, state = 'minimized' } = {}) {
  const allowed = new Set(['normal', 'minimized', 'maximized', 'fullscreen']);
  const windowState = allowed.has(state) ? state : 'minimized';
  if (!ctx?.newCDPSession || !page) return { applied: false, state: '', reason: 'cdp-unavailable' };
  const session = await ctx.newCDPSession(page);
  try {
    const { windowId } = await session.send('Browser.getWindowForTarget');
    await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
    const current = await session.send('Browser.getWindowBounds', { windowId }).catch(() => null);
    return { applied: true, windowId, state: current?.bounds?.windowState || windowState };
  } finally {
    await session.detach().catch(() => {});
  }
}

/** 只有回答正文相对发送前发生增长后，稳定判定才有资格结束。 */
function shouldFinishAnswer({ baselineLen, currentLen, baselineAnswerLength = null, currentAnswerLength = 0, answerStarted, stableDone, generating = false }) {
  const answerGrew = baselineAnswerLength != null && currentAnswerLength > baselineAnswerLength;
  const startedEvidence = answerStarted || (baselineAnswerLength == null && currentLen > baselineLen) || answerGrew;
  return startedEvidence && stableDone && !generating;
}

/**
 * 双速回答完成判定（纯函数，可单测）：
 * - 当平台给出明确完成信号（停止按钮消失 + 网络流完成 或 出现复制/重新生成操作栏，且无流式未完标记）时，
 *   静默确认窗口缩短为 fastQuietMs（默认 1800ms），避免每题无意义死等 10 秒；
 * - 缺少明确完成信号时，仍保持 conservativeQuietMs（默认 10000ms）防长回答中途截断。
 */
function isAnswerComplete({
  answerReady = false,
  generating = false,
  answerStillStreaming = false,
  stableMs = 0,
  fastQuietMs = 1800,
  conservativeQuietMs = 10000,
  strongCompletionSignal = false,
} = {}) {
  if (!answerReady || generating || answerStillStreaming) return false;
  if (strongCompletionSignal && stableMs >= fastQuietMs) return true;
  return stableMs >= conservativeQuietMs;
}

const QUOTA_EXHAUSTED_RE = /(?:近\s*\d+\s*天免费额度已用完|免费额度已用完|额度已用完.*(?:开通订阅|恢复)|开通豆包订阅|今日(?:免费)?(?:对话|提问|任务)次数已(?:用完|达上限))/i;

function detectQuotaExhaustedMessage(text = '') {
  const cleaned = sanitizeAnswerText(text).trim();
  if (!cleaned || cleaned.length > 220) return false;
  return QUOTA_EXHAUSTED_RE.test(cleaned);
}

function isNewChatPage(platform, before, current) {
  if (current === before) return false;
  try {
    const url = new URL(current);
    const allowed = {
      qwen: /(^|\.)qianwen\.com$/,
      doubao: /(^|\.)doubao\.com$/,
      deepseek: /^chat\.deepseek\.com$/,
    }[platform];
    return url.protocol === 'https:' && Boolean(allowed?.test(url.hostname))
      && /^\/(?:chat|c|conversation|a\/chat\/s)\/[\w-]+\/?$/.test(url.pathname);
  } catch { return false; }
}

function matchesAnswer(text, reference) {
  const compact = value => String(value || '').replace(/\s+/g, '');
  const key = compact(reference).slice(0, 48);
  return key.length >= 16 && !/<(?:script|html|!doctype)\b|window\[['"]javaToNodeDataList/i.test(text) && compact(text).includes(key);
}

function chooseAnswerSnapshot(domAnswer = {}, fallbackAnswer = {}, networkText = '') {
  const domText = sanitizeAnswerText(domAnswer?.text || '');
  const fallbackText = sanitizeAnswerText(fallbackAnswer?.text || '');
  /* 若最终快照意外回退成短片段（如局部表格），优先保留流式过程中采集到的更长快照 */
  const preferred = domText.length >= 20 && domText.length >= fallbackText.length * 0.75
    ? { ...domAnswer, text: domText }
    : (fallbackText.length >= 20 ? { ...fallbackAnswer, text: fallbackText } : { ...domAnswer, text: domText });
  const preferredText = preferred.text || '';
  const networkAnswer = sanitizeAnswerText(networkText);
  if (networkAnswer.length <= preferredText.length + 40 || networkAnswer.length < 120) {
    return { ...preferred, text: preferredText, length: preferredText.length };
  }
  const prefix = preferredText.slice(0, Math.min(120, preferredText.length));
  const snippet = preferredText.slice(0, Math.min(60, preferredText.length));
  const sameAnswer = (prefix && networkAnswer.startsWith(prefix))
    || (preferredText.length >= 40 && preferredText.length < 420 && snippet && networkAnswer.includes(snippet));
  if (sameAnswer && matchesAnswer(networkAnswer, preferredText)) {
    return {
      ...preferred,
      text: networkAnswer,
      length: networkAnswer.length,
      selectorMatched: `${preferred.selectorMatched || 'answer'}+network-extended`,
    };
  }
  return { ...preferred, text: preferredText, length: preferredText.length };
}

function canonicalCitationUrlKey(raw = '') {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    u.hash = '';
    return u.href;
  } catch {
    return value.replace(/#\d+$/, '');
  }
}

function isDomainOnlyTitle(title = '', domain = '', url = '') {
  const clean = String(title || '').trim().toLowerCase().replace(/^www\./, '');
  if (!clean) return true;
  if (/^[-–—\[\]【】()\s]*\d{1,3}[\].、)）\s]*$/.test(clean)) return true;
  const host = String(domain || '').trim().toLowerCase().replace(/^www\./, '')
    || (() => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } })();
  return Boolean(host && clean === host);
}

function mergeCitationSnapshots(domCitations = {}, networkItems = []) {
  const dedupe = input => {
    const items = [];
    const seen = new Map();
    for (const item of input || []) {
      const rawUrl = String(item?.url || '').trim();
      if (rawUrl && isNonContentSourceUrl(rawUrl)) continue;
      const urlKey = canonicalCitationUrlKey(rawUrl);
      const cleanUrl = urlKey || rawUrl;
      const key = cleanUrl || `${item?.title || ''}\n${item?.visibleText || ''}`;
      if (!key) continue;
      const existingIndex = seen.get(key);
      if (existingIndex != null) {
        const existing = items[existingIndex];
        const useNewTitle = isDomainOnlyTitle(existing.title, existing.domain, existing.url)
          && !isDomainOnlyTitle(item.title, item.domain, cleanUrl);
        items[existingIndex] = {
          ...item,
          ...existing,
          url: existing.url ? (canonicalCitationUrlKey(existing.url) || existing.url) : cleanUrl,
          title: useNewTitle ? (item.title || existing.title || '') : (existing.title || item.title || ''),
          domain: existing.domain || item.domain || '',
          visibleText: existing.visibleText || item.visibleText || '',
          context: { ...(item.context || {}), ...(existing.context || {}) },
          index: existing.index,
        };
        continue;
      }
      seen.set(key, items.length);
      items.push({ ...item, ...(cleanUrl ? { url: cleanUrl } : {}), index: items.length + 1 });
    }
    return items;
  };
  const network = dedupe(networkItems);
  const networkByUrl = new Map(network.map(item => [canonicalCitationUrlKey(item.url), item]));
  const announcedCount = Number(domCitations?.announcedCount ?? domCitations?.visibleCount) || 0;
  const domCandidates = dedupe(domCitations?.items);
  const scopedDom = announcedCount > 0 ? domCandidates.slice(0, announcedCount) : domCandidates;
  const dom = scopedDom.map((item, index) => {
    const urlKey = canonicalCitationUrlKey(item?.url);
    const matchingNetwork = networkByUrl.get(urlKey) || {};
    const domTitleIsFallback = isDomainOnlyTitle(item.title, item.domain, item.url);
    const bestTitle = (!domTitleIsFallback ? item.title : '')
      || (!isDomainOnlyTitle(matchingNetwork.title, matchingNetwork.domain, item.url) ? matchingNetwork.title : '')
      || item.title
      || matchingNetwork.title
      || '';
    return {
      ...matchingNetwork,
      ...item,
      title: bestTitle,
      domain: item.domain || matchingNetwork.domain || '',
      visibleText: (!isDomainOnlyTitle(item.visibleText, item.domain, item.url) ? item.visibleText : '') || matchingNetwork.visibleText || item.visibleText || '',
      context: { ...(matchingNetwork.context || {}), ...(item.context || {}) },
      index: index + 1,
    };
  });
  /*
   * 网页当前回答的来源面板是展示口径和事实来源；网络响应只补字段。
   * 只有网页完全没有提取到来源时，才使用网络候选作为降级结果。
   */
  const items = dom.length ? dom : network;
  const usingDom = dom.length > 0;
  return {
    ...domCitations,
    visibleCount: items.length,
    announcedCount,
    extractedCount: items.length,
    expanded: domCitations?.expanded === true,
    acquisition: usingDom ? (domCitations?.acquisition || 'current-answer-source-panel') : (network.length ? 'network-response-fallback' : (domCitations?.acquisition || '')),
    items,
  };
}

/**
 * 提问一次并等到回答稳定 → 返回统一检测结果。
 * 失败（超时/选择器缺失）抛错由调用方捕获。
 */
async function askQuestion({
  page, platform = 'doubao', question, screenshotFile, quietMs = 3000, answerTimeoutMs = 150000,
  evidenceMode = 'full', waitForVerification, signal,
}) {
  const spec = resolvePlatform(platform);
  const platformName = spec.displayName;
  const platformId = spec.name;
  const adapter = spec.buildAdapter({ page });
  await adapter.dismissBlockingUi?.();
  const initialBlock = await adapter.verificationState?.().catch(() => ({ required: false }));
  if (initialBlock?.required && waitForVerification) {
    await waitForVerification(adapter);
  } else if (initialBlock?.required) {
    const error = new Error(initialBlock.reason || `${platformName}要求安全验证：请先点击“登录${platformName}”打开可见窗口完成验证，再重新开始检测`);
    error.code = 'VERIFICATION_REQUIRED';
    error.requiresHuman = true;
    throw error;
  }
  /* 网络监听必须先于发送挂载，避免漏掉首帧。 */
  const network = spec.createNetwork({ page });
  const beforeUrl = page.url();
  const submission = await adapter.sendQuestion(question).catch(error => { network.dispose(); throw error; });
  const { baselineLength: baselineLen, baselineAnswerLength = 0, baselineMessageKey = '' } = submission;
  const inputSel = submission.inputSelector;
  const sendSel = submission.sendSelector;

  /* 流式等待只观察当前 assistant 回答，并结合网络流完成/操作栏信号采用双速静默确认窗口：
     明确完成信号命中时只需 1.8 秒静默确认，大幅消除百题群每题 10 秒死等；否则保守等待 10 秒。 */
  const conservativeQuietMs = Math.max(quietMs, 10000);
  const fastQuietMs = Math.max(1500, Math.min(2200, Number(quietMs) || 1800));
  const det = createStabilityDetector({ quietMs: conservativeQuietMs });
  let t0 = Date.now();
  const submittedAt = new Date().toISOString();
  let answerStarted = false;
  let answerStartedAt = '';
  let done = false;
  let fastCompleted = false;
  let timedOutWithContent = false;
  let reopened = false;
  let lastRecordCount = -1;
  let netSnap = {};
  let lastAnswer = { text: '', html: '', length: 0, messageKey: '' };
  const timeline = [];
  while (Date.now() - t0 < answerTimeoutMs) {
    /* 回答期间出现的普通宣传层可以安全关闭；登录/验证层不自动处理。 */
    await dismissInformationalDialogs(page);
    const blocked = await adapter.verificationState?.().catch(() => ({ required: false }));
    if (signal?.cancelled) { network.dispose(); throw new Error('已停止监控'); }
    if (['deepseek', 'yuanbao'].includes(platformId) && await adapter.loginWall().catch(() => false)) {
      network.dispose();
      throw Object.assign(new Error(platformName + ' 登录状态失效，请登录后补测'), { code: 'LOGIN_REQUIRED', requiresHuman: true });
    }
    if (blocked?.required && waitForVerification) {
      const pausedAt = Date.now();
      try { await waitForVerification(adapter); }
      catch (error) { network.dispose(); throw error; }
      t0 += Date.now() - pausedAt;
      continue;
    }
    if (blocked?.required) {
      network.dispose();
      const error = new Error(blocked.reason || `${platformName}要求安全验证：请先点击“登录${platformName}”打开可见窗口完成验证，再重新开始检测`);
      error.code = 'VERIFICATION_REQUIRED';
      error.requiresHuman = true;
      throw error;
    }
    lastAnswer = await adapter.answerSnapshot();
    const generation = await adapter.generationState?.().catch(() => ({ generating: false, copyButton: false, answerStillStreaming: false }));
    const count = network.recordCount();
    if (count !== lastRecordCount) {
      lastRecordCount = count;
      netSnap = network.snapshot();
    }
    const len = Number(lastAnswer?.length) || 0;
    const hasAnswerRegion = lastAnswer?.selectorMatched && lastAnswer.selectorMatched !== 'no-answer-region' && lastAnswer.selectorMatched !== 'page-without-answer';
    const elapsedMs = Date.now() - t0;
    const messageChanged = Boolean(lastAnswer?.messageKey && lastAnswer.messageKey !== baselineMessageKey);
    if ((len > baselineAnswerLength || messageChanged) && !answerStarted) {
      answerStarted = true;
      answerStartedAt = new Date().toISOString();
    }
    // 平台已创建对话但正文仍停在加载页，只回读本次新生成的地址一次，不重发问题。
    const currentUrl = page.url();
    if (!reopened && !answerStarted && elapsedMs > 45000 && isNewChatPage(platformId, beforeUrl, currentUrl)
      && !generation?.generating && !generation?.answerStillStreaming) {
      reopened = true;
      await page.goto(currentUrl, { waitUntil: 'commit', timeout: 15000 }).catch(() => {});
      continue;
    }
    const s = det.sample(len);
    const answerReady = hasAnswerRegion && len >= Math.max(20, baselineAnswerLength + 1);
    const strongCompletionSignal = Boolean(
      !generation?.generating
      && !generation?.answerStillStreaming
      && (netSnap?.completed === true || (generation?.copyButton === true && elapsedMs >= 2500))
    );
    const completedNow = isAnswerComplete({
      answerReady,
      generating: Boolean(generation?.generating),
      answerStillStreaming: Boolean(generation?.answerStillStreaming),
      stableMs: s.stableMs,
      fastQuietMs,
      conservativeQuietMs,
      strongCompletionSignal,
    });
    timeline.push({ elapsedMs, answerLength: len, answerStarted, answerReady, messageChanged, generating: Boolean(generation?.generating), strongCompletionSignal, stableMs: Math.round(s.stableMs), done: completedNow });
    if (completedNow) {
      done = true;
      fastCompleted = strongCompletionSignal && s.stableMs < conservativeQuietMs;
      break;
    }
    await sleep(400);
  }
  if (!done) {
    const diagnostic = await adapter.answerSnapshot().catch(() => ({ text: '', selectorMatched: '' }));
    const networkDiagnostic = network.snapshot();
    const networkAnswer = sanitizeAnswerText(networkDiagnostic.answer || '');
    if ((diagnostic.length || diagnostic.text?.length || 0) >= 20) {
      lastAnswer = diagnostic;
      timedOutWithContent = true;
    } else {
      network.dispose();
      const error = new Error(`回答生成超时，未等到当前回答稳定（当前内容 ${diagnostic.length || diagnostic.text?.length || 0} 字，选择器 ${diagnostic.selectorMatched || 'none'}）`);
      error.code = 'ANSWER_TIMEOUT';
      error.diagnostic = { ...diagnostic, networkAnswerLength: networkAnswer.length, networkRecords: networkDiagnostic.records?.length || 0 };
      throw error;
    }
  }

  const completedAt = new Date().toISOString();
  if (!lastAnswer?.text || lastAnswer.text.length < 20) {
    network.dispose();
    throw new Error('回答区域为空，未保存截图');
  }
  const answerSnapshot = await adapter.answerSnapshot().catch(() => lastAnswer);
  const networkResult = network.snapshot();
  const finalAnswer = chooseAnswerSnapshot(answerSnapshot, lastAnswer, networkResult.answer);
  if (reopened) {
    const matched = await page.evaluate(q => document.body.innerText.replace(/\s/g, '').includes(q), question.replace(/\s/g, '')).catch(() => false);
    if (!matched) { network.dispose(); throw Error('重新打开的对话未匹配本次问题'); }
  }
  if (/<(?:script|html|!doctype)\b|^\[未支持的消息类型\]/i.test(finalAnswer.text?.trim().slice(0, 25) || '')) {
    network.dispose();
    throw Error('未取得有效回答正文');
  }
  if (detectQuotaExhaustedMessage(finalAnswer.text)) {
    network.dispose();
    const error = new Error(`${platformName}返回额度耗尽提示（${finalAnswer.text.slice(0, 80)}），未将其计为有效回答`);
    error.code = 'QUOTA_EXHAUSTED';
    throw error;
  }
  /* 当前回答的网页来源为准；网络响应只补字段或在网页来源为空时兜底。 */
  const domCitations = await adapter.citationSnapshot().catch(() => ({ items: [], acquisition: 'snapshot-failed' }));
  network.dispose();
  // 仅使用与当前可见回答吻合的网络内容。来源面板完整时不再逐一请求无关候选链接。
  const related = matchesAnswer(networkResult.answer, finalAnswer.text) || matchesAnswer(finalAnswer.text, networkResult.answer);
  const candidates = related ? networkResult.citations || [] : [];
  const networkCitations = domCitations.items?.length ? candidates
    : typeof network.resolveCitationUrls === 'function' ? await network.resolveCitationUrls(candidates) : candidates;
  const citations = mergeCitationSnapshots(domCitations, networkCitations);
  let screenshotPath = '';
  let fullPageScreenshotPath = '';
  let domSnapshotPath = '';
  let timelinePath = '';
  const mode = ['full', 'viewport', 'none'].includes(evidenceMode) ? evidenceMode : 'full';
  if (screenshotFile && mode !== 'none') {
    fs.mkdirSync(path.dirname(screenshotFile), { recursive: true });
    await page.screenshot({ path: screenshotFile, fullPage: false });
    screenshotPath = screenshotFile;
    if (mode === 'full') {
      fullPageScreenshotPath = screenshotFile.replace(/\.png$/i, '-full.png');
      domSnapshotPath = screenshotFile.replace(/\.png$/i, '.html');
      timelinePath = screenshotFile.replace(/\.png$/i, '.timeline.json');
      await page.screenshot({ path: fullPageScreenshotPath, fullPage: true });
      fs.writeFileSync(domSnapshotPath, finalAnswer.html || '', 'utf8');
      fs.writeFileSync(timelinePath, JSON.stringify(timeline, null, 2), 'utf8');
    }
  }
  return normalizeDetectionResult({
    platform: platformId, question, status: 'complete',
    answer: { text: finalAnswer.text, html: finalAnswer.html },
    citations, screenshotPath,
    evidence: { answerScreenshotPath: screenshotPath, fullPageScreenshotPath, domSnapshotPath, timelinePath },
    timing: { submittedAt, answerStartedAt, answerCompletedAt: completedAt, durationMs: Date.parse(completedAt) - Date.parse(submittedAt) },
    meta: {
      quietMs,
      fastCompleted,
      evidenceMode: mode,
      stable: !timedOutWithContent, recovered: reopened,
      warning: timedOutWithContent ? '回答已采集，但未满足稳定窗口；已保留当前完整内容与可用信源' : '',
      inputSelector: inputSel,
      sendSelector: sendSel,
      timeline: mode === 'full' ? timeline : timeline.slice(-6),
      network: { completed: networkResult.completed === true, completionReason: networkResult.completionReason || '', records: networkResult.records?.length || 0, timedOut: networkResult.timedOut === true },
    },
  }, { platform: platformId, question });
}

module.exports = {
  DEFAULT_HOME, DEFAULT_PROFILE, DEFAULT_PROFILE_ROOT, EDGE_EXECUTABLES,
  resolveEdgeExecutable, resolveExecutable, normalizeBrowser, openBrowser, detectLoginState,
  ensureChatMode, startNewConversation, setBrowserWindowState, askQuestion, firstVisibleSelector,
  shouldFinishAnswer, isAnswerComplete, detectQuotaExhaustedMessage, isNewChatPage, matchesAnswer, chooseAnswerSnapshot, mergeCitationSnapshots, profileDirFor,
  listPlatforms, getPlatform, resolvePlatform,
};
