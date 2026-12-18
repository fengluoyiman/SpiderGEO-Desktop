/**
 * 通用聊天平台适配器工厂
 *
 * 豆包之外的 AI 聊天平台（元宝 / DeepSeek / 通义千问 / 文心一言）共享同一套
 * 采集语义：登录态、输入、发送、流式回答快照、来源面板展开、引用归一化。
 * 各平台只提供配置（域名、选择器、页面杂质行、来源入口文案），避免五份
 * 几乎相同的 DOM 逻辑各自漂移。
 *
 * 平台自有的差异（例如元宝的来源面板、百度的引用角标）通过配置项覆盖。
 */
const {
  CANDIDATE_INPUT_SELECTORS,
  CANDIDATE_SEND_SELECTORS,
  detectVerificationState,
  dismissInformationalDialogs,
  readVerificationEvidence,
  isNonContentSourceUrl,
  sanitizeAnswerText,
  cleanSourceTitle,
} = require('../detectSelectors.cjs');

const isVisibleElement = el => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return el.getClientRects().length > 0 && r.width > 20 && r.height > 10 && s.display !== 'none' && s.visibility !== 'hidden';
};

async function firstVisibleSelector(page, selectors) {
  for (const selector of selectors) {
    try {
      if (typeof page.locator === 'function') {
        const locator = page.locator(selector);
        if (typeof locator.count === 'function') {
          const count = await locator.count();
          for (let i = 0; i < count; i++) {
            if (await locator.nth(i).evaluate(isVisibleElement)) return selector;
          }
        } else if (await page.$eval(selector, isVisibleElement)) return selector;
      } else if (await page.$eval(selector, isVisibleElement)) return selector;
    } catch {}
  }
  return null;
}

async function visible(page, selector) {
  try {
    if (typeof page.locator === 'function') {
      const locator = page.locator(selector);
      if (typeof locator.count === 'function') {
        const count = await locator.count();
        for (let i = 0; i < count; i++) if (await locator.nth(i).evaluate(isVisibleElement)) return true;
        return false;
      }
    }
    return await page.$eval(selector, isVisibleElement);
  } catch { return false; }
}

function normalizeExternalSourceUrl(raw, platformHostRe = /(?!)/) {
  const value = String(raw || '').trim();
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname || platformHostRe.test(url.hostname)) return null;
    if (/^link\.wtturl\.cn$/i.test(url.hostname)) {
      const target = url.searchParams.get('target');
      if (target) return normalizeExternalSourceUrl(target, platformHostRe);
    }
    /* 下载安装包、静态资源和下载 CDN 不是可引用的网页信源。 */
    if (isNonContentSourceUrl(url.href)) return null;
    return url.href;
  } catch { return null; }
}

function isExternalSourceUrl(raw, platformHostRe = /(?!)/) {
  return Boolean(normalizeExternalSourceUrl(raw, platformHostRe));
}

/** 清洗页面壳层文本，保留回答正文与来源入口。 */
function cleanAnswerText(value, question = '', options = {}) {
  const {
    chromeLineRe = /^$/,
    entryRe = null,
    endRe = null,
  } = options;
  const questionLine = String(question || '').trim();
  const lines = sanitizeAnswerText(value).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const entryIndex = entryRe ? lines.findIndex(line => entryRe.test(line)) : -1;
  const meaningfulBeforeEntry = entryIndex > 0
    ? lines.slice(0, entryIndex).filter(line => line !== questionLine && !chromeLineRe.test(line)).join('').length
    : 0;
  /* 来源入口既可能位于页面壳层与正文之间，也可能位于完整回答末尾。
   * 只有入口前没有实际正文时才从入口开始，避免把已经生成的回答整体裁掉。 */
  const start = entryIndex > 0 && meaningfulBeforeEntry < 20 ? entryIndex : 0;
  const answerLines = lines.slice(start);
  const endIndex = endRe ? answerLines.findIndex((line, index) => index > 0 && endRe.test(line)) : -1;
  return answerLines.slice(0, endIndex >= 0 ? endIndex : answerLines.length)
    .filter(line => line !== questionLine && !chromeLineRe.test(line))
    .join('\n').trim();
}

/** 多候选回答容器中选出当前回答（优先完整 + 高优先级 + 最后一个）。 */
function selectAnswerCandidate(data, question = '', options = {}) {
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [data];
  const normalized = candidates.map((candidate, index) => {
    const text = candidate?.cleaned === true
      ? sanitizeAnswerText(candidate?.text || '').trim()
      : cleanAnswerText(candidate?.text, question, options);
    return {
      ...candidate,
      text,
      length: text.length,
      priority: Number(candidate?.priority) || 0,
      candidateIndex: index,
    };
  }).filter(candidate => candidate.text);
  const grouped = [];
  const groupedByKey = new Map();
  for (const candidate of normalized) {
    const key = candidate.messageKey ? `${candidate.messageKey}\u0000${candidate.priority}` : '';
    if (!key || !groupedByKey.has(key)) {
      const copy = { ...candidate };
      grouped.push(copy);
      if (key) groupedByKey.set(key, copy);
      continue;
    }
    const existing = groupedByKey.get(key);
    if (existing.text.includes(candidate.text)) continue;
    if (candidate.text.includes(existing.text)) {
      existing.text = candidate.text;
      existing.html = candidate.html || existing.html;
      existing.length = candidate.text.length;
      existing.candidateIndex = candidate.candidateIndex;
      continue;
    }
    existing.text = `${existing.text}\n${candidate.text}`.trim();
    existing.length = existing.text.length;
    existing.html = `${existing.html || ''}${candidate.html || ''}`;
    existing.candidateIndex = candidate.candidateIndex;
  }
  const complete = grouped.filter(candidate => candidate.length >= 20);
  const viable = complete.length ? complete : grouped;
  const highestPriority = Math.max(...viable.map(candidate => candidate.priority));
  const selected = viable.filter(candidate => candidate.priority === highestPriority).at(-1);
  if (selected) return selected;
  return {
    text: '',
    html: '',
    length: 0,
    selectorMatched: data?.selectorMatched || 'no-answer-region',
    messageKey: '',
    diagnosticText: data?.diagnosticText || '',
    userQuestion: data?.userQuestion || '',
  };
}

function citationItemsFromDescriptors(descriptors = [], { beforeUrls = [], platformHostRe = /(?!)/ } = {}) {
  const before = new Set(beforeUrls);
  const seen = new Set();
  return descriptors.filter(item => item && item.visible !== false).map(item => {
    const url = normalizeExternalSourceUrl(item.url, platformHostRe);
    if (!url || seen.has(url)) return null;
    seen.add(url);
    return {
      index: seen.size,
      title: cleanSourceTitle(item.title || item.visibleText, url),
      url,
      domain: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })(),
      visibleText: String(item.visibleText || '').replace(/\s+/g, ' ').trim().slice(0, 500),
      source: item.source || item.sourceType || 'platform-source-panel',
      sourceType: item.sourceType || item.source || 'platform-source-panel',
      confidence: Number.isFinite(Number(item.confidence)) ? Number(item.confidence) : 0.99,
      unverified: item.unverified === true,
      context: item.context || {},
      newlyAdded: !before.has(url),
    };
  }).filter(Boolean);
}

/**
 * 创建平台适配器。
 * config.platform 平台标识；config.chromeLineRe 页面杂质行；config.entryRe 来源入口；
 * config.answerEndRe 回答结束标记；config.answerContentSelectors 正文直选；
 * config.messageRootSelectors 回答容器候选；config.sourceTriggerRe 来源展开入口文案；
 * config.platformHostRe 平台域名（用于过滤内部链接）。
 */
function createChatAdapter(config = {}) {
  const {
    platform = 'chat',
    displayName = '',
    platformHostRe = /(?!)/,
    loginBtnSelector = '',
    loginWallRe = null,
    loginIndicatorRe = null,
    loginIndicatorSelectors = 'button, [role="button"], a',
    chromeLineRe = /^$/,
    entryRe = null,
    answerEndRe = null,
    answerContentSelectors = [],
    messageRootSelectors = [],
    contentChildSelectors = '[data-testid*="content" i], [data-testid*="answer" i], [class*="markdown" i], [class*="prose" i], [class*="message-content" i], [class*="answer" i]',
    sourceTriggerRe = null,
    suggestionRe = /推荐问题|相关推荐|suggest|recommend|related/i,
    answerPlaceholderRe = /发消息|输入|问点什么|有问题/i,
    answerIgnoreSelectors = [],
    answerStreamingSelectors = [],
    answerCompleteRe = null,
    enableWebSearch = true,
    webSearchLabelRe = /^(?:联网搜索|网页搜索|开启联网|深度搜索|联网问答)$/,
  } = config;
  const platformName = displayName || platform;

  return function build({ page }) {
    if (!page) throw new Error(`${platform}Adapter 需要 page`);
    let sourceExpansion = { beforeUrls: [], triggerText: '', expanded: false };
    let activeQuestion = '';
    const cleanOptions = { chromeLineRe, entryRe, endRe: answerEndRe };

    return {
      platform,
      async resetConversation() {
        return page.evaluate(() => {
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 16 && r.height > 12 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          /* 若当前页面没有任何历史回答节点，说明已是干净新会话，无需再点 */
          const hasExistingAnswer = [...document.querySelectorAll('.ds-markdown, .qk-markdown, .cosd-markdown, .hyc-common-markdown, .hyc-content-md, [data-testid="message_text_content"]')]
            .some(el => visible(el) && (el.innerText || '').trim().length >= 20);
          if (!hasExistingAnswer) return { reset: false, reason: 'already-clean' };
          const newChatRe = /^(?:新对话|新建对话|开启新对话|\+\s*新对话|\+\s*新建对话)$/;
          const avoidWorkRe = /工作任务|工作台|智能体|任务/i;
          const btn = [...document.querySelectorAll('button, [role="button"], a, div[class*="new-chat" i], div[class*="create-chat" i]')]
            .find(el => {
              if (!visible(el)) return false;
              const label = `${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`.replace(/\s+/g, ' ').trim();
              return newChatRe.test(label) && !avoidWorkRe.test(`${label} ${el.getAttribute('href') || ''} ${el.getAttribute('data-testid') || ''}`);
            });
          if (btn) { btn.click(); return { reset: true }; }
          return { reset: false, reason: 'button-not-found' };
        }).catch(() => ({ reset: false }));
      },
      async ensureWebSearchEnabled() {
        if (!enableWebSearch) return { toggled: false };
        return page.evaluate(labelSource => {
          const labelRe = new RegExp(labelSource, 'i');
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 18 && r.height > 14 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const inSidebar = el => Boolean(el.closest('aside, nav, [class*="sidebar" i], [class*="sider" i], [class*="history" i]'));
          const isActiveState = el => {
            let cur = el;
            for (let depth = 0; cur && depth < 4; depth++, cur = cur.parentElement) {
              const ariaPressed = cur.getAttribute?.('aria-pressed');
              const ariaChecked = cur.getAttribute?.('aria-checked');
              const dataState = cur.getAttribute?.('data-state') || cur.getAttribute?.('data-status') || '';
              const dataActive = cur.getAttribute?.('data-active') || '';
              if (ariaPressed === 'true' || ariaChecked === 'true' || /^(?:checked|active|on|open|selected)$/i.test(dataState) || dataActive === 'true') return true;
              const cls = String(cur.className || '');
              if (/(?:^|[\s_-])(?:active|selected|checked|enabled|is-active|is-selected|is-checked|on)(?:$|[\s_-])|--(?:selected|active|checked|on)\b/i.test(cls)) return true;
              if (cur.querySelector?.('input[type="checkbox"]:checked')) return true;
            }
            return false;
          };
          const candidates = [...document.querySelectorAll('button, [role="button"], [role="switch"], [role="checkbox"], label, [class*="toggle" i], [class*="search-btn" i], [class*="net-search" i], [class*="web-search" i]')];
          for (const el of candidates) {
            if (!visible(el) || inSidebar(el)) continue;
            const text = (el.innerText || el.textContent || '').replace(/\s+/g, '').trim();
            const aria = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`.trim();
            if (!labelRe.test(text) && !/联网搜索|网页搜索|开启联网/.test(aria)) continue;
            if (isActiveState(el)) return { toggled: false, alreadyActive: true, label: text || aria };
            el.click();
            return { toggled: true, label: text || aria };
          }
          return { toggled: false, found: false };
        }, webSearchLabelRe.source).catch(() => ({ toggled: false }));
      },
      async loginState() {
        const hasLoginButton = loginBtnSelector ? !!(await page.$(loginBtnSelector).catch(() => null)) : false;
        const inputSelector = await firstVisibleSelector(page, CANDIDATE_INPUT_SELECTORS);
        return { loggedIn: !!inputSelector && !hasLoginButton, inputSelector, hasLoginButton };
      },
      /**
       * 登录墙识别：平台允许匿名浏览（输入框也存在），但发送时才要求登录。
       * 返回 true 表示页面当前被登录/扫码弹层阻塞，必须人工登录。
       */
      async loginWall() {
        if (!loginWallRe && !loginIndicatorRe) return false;
        return page.evaluate(({ wallSource, indicatorSource, indicatorSelectors }) => {
          const wallRe = wallSource ? new RegExp(wallSource, 'i') : null;
          const indicatorRe = indicatorSource ? new RegExp(indicatorSource, 'i') : null;
          const visible = (el, minWidth = 60, minHeight = 20) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > minWidth && r.height > minHeight && s.display !== 'none' && s.visibility !== 'hidden';
          };
          if (wallRe && [...document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="mask" i], [class*="login" i], [class*="sign" i]')]
            .some(el => visible(el) && wallRe.test((el.innerText || '').slice(0, 400)))) return true;
          if (indicatorRe && [...document.querySelectorAll(indicatorSelectors)]
            .some(el => visible(el, 20, 10) && indicatorRe.test(`${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`.trim()))) return true;
          return false;
        }, {
          wallSource: loginWallRe?.source || '',
          indicatorSource: loginIndicatorRe?.source || '',
          indicatorSelectors: loginIndicatorSelectors,
        }).catch(() => false);
      },
      async inputSelector() { return firstVisibleSelector(page, CANDIDATE_INPUT_SELECTORS); },
      async sendSelector() { return firstVisibleSelector(page, CANDIDATE_SEND_SELECTORS); },
      async focusInput(selector) {
        const input = page.locator(selector).first();
        try { await input.click({ timeout: 8000 }); }
        catch { await page.evaluate(sel => document.querySelector(sel)?.focus(), selector).catch(() => {}); }
        return input;
      },
      async fillInput(input, question) {
        let filled = false;
        try {
          await input.fill(question, { timeout: 8000 });
          filled = true;
        } catch {}
        if (filled && typeof input.evaluate === 'function') {
          const verified = await input.evaluate((el, expected) => {
            const val = String(el.value ?? el.innerText ?? el.textContent ?? '').trim();
            return val.length > 0 && val.includes(String(expected || '').trim().slice(0, 8));
          }, question).catch(() => true);
          if (verified) return;
        }
        const fallbackFilled = typeof input.evaluate === 'function' ? await input.evaluate((el, value) => {
          el.focus();
          if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
            const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
            const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, value); else el.value = value;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
          if (!el.isContentEditable) return false;
          try {
            document.execCommand('selectAll', false, null);
            if (document.execCommand('insertText', false, value)) return true;
          } catch {}
          el.textContent = value;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
          return true;
        }, question).catch(() => false) : false;
        if (!fallbackFilled) {
          if (typeof page.keyboard?.insertText === 'function') await page.keyboard.insertText(question).catch(() => {});
          else await page.keyboard?.type?.(question, { delay: 25 }).catch(() => {});
        }
      },
      async sendQuestion(question) {
        activeQuestion = String(question || '').trim();
        await this.dismissBlockingUi();
        const selector = await this.inputSelector();
        if (!selector) throw new Error(`未检测到${platformName}聊天输入框`);
        /* 匿名可浏览但不可提问的平台：输入框存在时也要先确认没有登录墙。 */
        if (await this.loginWall()) {
          const error = new Error(`${platformName}需要登录后才能提问：请先点击“登录${platformName}”完成一次登录`);
          error.code = 'LOGIN_REQUIRED';
          error.requiresHuman = true;
          throw error;
        }
        await this.ensureWebSearchEnabled?.().catch(() => {});
        const baselineLength = await page.evaluate(() => document.body.innerText.length);
        const baselineAnswer = await this.answerSnapshot().catch(() => ({ text: '', length: 0, messageKey: '' }));
        const input = await this.focusInput(selector);
        await this.fillInput(input, question);
        await new Promise(resolve => setTimeout(resolve, 300));
        const sendSelector = await this.sendSelector();
        let sent = false;
        if (sendSelector && await visible(page, sendSelector)) {
          const disabled = await page.evaluate(sel => {
            const el = [...document.querySelectorAll(sel)].find(node => {
              const r = node.getBoundingClientRect();
              const s = getComputedStyle(node);
              return node.getClientRects().length > 0 && r.width > 12 && r.height > 10 && s.display !== 'none' && s.visibility !== 'hidden';
            });
            if (!el) return true;
            return Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true' || /(?:^|[\s_-])disabled(?:$|[\s_-])/i.test(String(el.className || '')));
          }, sendSelector).catch(() => false);
          if (disabled !== true) {
            try { await page.locator(sendSelector).first().click({ timeout: 8000 }); sent = true; } catch {}
          }
        }
        const checkPendingInput = async () => {
          const prefix = activeQuestion.slice(0, Math.min(12, activeQuestion.length));
          if (!prefix) return false;
          const res = await page.evaluate(qPrefix => {
            const inputs = [...document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')];
            const remaining = inputs.some(el => {
              const r = el.getBoundingClientRect();
              const s = getComputedStyle(el);
              if (!el.getClientRects().length || r.width < 20 || r.height < 10 || s.display === 'none' || s.visibility === 'hidden') return false;
              const val = String(el.value ?? el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
              return val.length > 0 && val.includes(qPrefix);
            });
            return { hasPendingInput: remaining };
          }, prefix).catch(() => null);
          return res?.hasPendingInput === true;
        };
        if (!sent) {
          await page.keyboard.press('Enter');
          await new Promise(resolve => setTimeout(resolve, 180));
          if (await checkPendingInput()) await page.keyboard.press('Enter').catch(() => {});
        } else {
          await new Promise(resolve => setTimeout(resolve, 180));
          if (await checkPendingInput()) await page.keyboard.press('Enter').catch(() => {});
        }
        /* 部分平台允许匿名输入，点击发送后才弹出登录框：此时问题没有真正发出。 */
        await new Promise(resolve => setTimeout(resolve, 500));
        if (await this.loginWall()) {
          const error = new Error(`${platformName}在发送时要求登录：请先点击“登录${platformName}”完成一次登录`);
          error.code = 'LOGIN_REQUIRED';
          error.requiresHuman = true;
          throw error;
        }
        return {
          inputSelector: selector,
          sendSelector,
          baselineLength,
          baselineAnswerText: baselineAnswer.text,
          baselineAnswerLength: baselineAnswer.length,
          baselineMessageKey: baselineAnswer.messageKey || '',
          sent: true,
        };
      },
      async pageText() { return page.locator('body').innerText(); },
      async pageTextLength() { return page.evaluate(() => document.body.innerText.length); },
      async answerTextLength() { return (await this.answerSnapshot()).length; },
      async generationState() {
        return page.evaluate(({ answerStreamingSelectors: answerSelectors, answerCompleteSource }) => {
          const controlSelectors = ['button[aria-label*="停止" i]', 'button[class*="stop" i]', '[aria-busy="true"]'];
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 8 && r.height > 8 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const generating = controlSelectors.some(selector => [...document.querySelectorAll(selector)].some(visible));
          const answerNodes = (answerSelectors || []).flatMap(selector => [...document.querySelectorAll(selector)]).filter(visible);
          const latestAnswer = answerNodes.at(-1);
          const answerStillStreaming = Boolean(latestAnswer && (!answerCompleteSource || !new RegExp(answerCompleteSource, 'i').test(String(latestAnswer.className || ''))));
          const copyButton = [...document.querySelectorAll('button, [role="button"]')].some(el => visible(el) && /复制|copy/i.test(`${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-testid') || ''}`));
          return { generating: generating || answerStillStreaming, copyButton, answerStillStreaming };
        }, { answerStreamingSelectors, answerCompleteSource: answerCompleteRe?.source || '' }).catch(() => ({ generating: false, copyButton: false, answerStillStreaming: false }));
      },
      async completionState() {
        return page.evaluate(() => {
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 8 && r.height > 8 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const copyButton = [...document.querySelectorAll('button, [role="button"]')].find(el => visible(el) && /复制|copy/i.test(`${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-testid') || ''}`));
          const stopButton = [...document.querySelectorAll('button, [role="button"], [aria-busy="true"]')].find(el => visible(el) && /停止|stop/i.test(`${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-testid') || ''}`));
          return { streamClosed: false, generating: Boolean(stopButton), copyButton: Boolean(copyButton) };
        }).catch(() => ({ streamClosed: false, generating: false, copyButton: false }));
      },
      async dismissBlockingUi() {
        return dismissInformationalDialogs(page);
      },
      async verificationState() {
        const evidence = await readVerificationEvidence(page);
        return detectVerificationState({ ...evidence, platformName });
      },
      async answerSnapshot() {
        const data = await page.evaluate(cfg => {
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 200 && r.height > 20 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const EXCLUDED_CONTAINER_SELECTOR = [
            '[class*="homepage" i]',
            '[class*="LandingChatGuide" i]',
            '[class*="landing-guide" i]',
            '[class*="welcome-card" i]',
            '[class*="skeleton" i]',
            '[data-landing-chat-guide-skeleton]',
            '[data-cp*="HomePage" i]',
          ].join(', ');
          const SUB_FRAGMENT_CLASS_RE = /__(?:table|code|pre|header|footer|toolbar|action|sticky|copy)\b/i;
          const isExcludedNode = el => {
            if (!el) return true;
            if (el.closest?.(EXCLUDED_CONTAINER_SELECTOR)) return true;
            if (el.querySelector?.('[data-landing-chat-guide-skeleton], [class*="LandingChatGuide" i]')) return true;
            return false;
          };
          const chromeRe = new RegExp(cfg.chromeLineReSource, 'i');
          const suggestionRe = new RegExp(cfg.suggestionReSource, 'i');
          const chromeOnly = value => {
            const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
            return lines.length > 0 && lines.every(line => chromeRe.test(line));
          };
          const DEFAULT_IGNORE_SELECTORS = [
            'script', 'style', 'noscript', 'svg', '[data-copy-ignore]',
            '.ds-markdown-cite', '[data-citation-group]', '.cosd-markdown-research-icon',
            'sup[class*="cite" i]', '[class*="citation-badge" i]',
          ];
          const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'THEAD', 'TBODY', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER']);
          const readText = el => {
            const clone = el.cloneNode(true);
            for (const selector of [...DEFAULT_IGNORE_SELECTORS, ...(cfg.answerIgnoreSelectors || [])]) {
              try { clone.querySelectorAll(selector).forEach(node => node.remove()); } catch {}
            }
            /* 移除回答末尾分割线 <hr> 后的交互式追问按钮块（如千问“要不要… 好的，帮我整理”） */
            const hrs = [...clone.querySelectorAll('hr')];
            const lastHr = hrs.at(-1);
            if (lastHr) {
              const tailNodes = [];
              let cur = lastHr.nextSibling;
              while (cur) { tailNodes.push(cur); cur = cur.nextSibling; }
              const hasBtn = tailNodes.some(node => node.nodeType === 1 && (node.tagName === 'BUTTON' || node.querySelector?.('button, [role="button"]')));
              const tailLen = tailNodes.map(node => node.textContent || '').join('').trim().length;
              if (hasBtn && tailLen < 240) {
                tailNodes.forEach(node => node.remove());
                lastHr.remove();
              }
            }
            const parts = [];
            const walkDom = (node, inCell = false) => {
              if (!node) return;
              if (node.nodeType === 3) {
                parts.push(inCell ? String(node.nodeValue || '').replace(/\s+/g, ' ') : (node.nodeValue || ''));
                return;
              }
              if (node.nodeType !== 1) return;
              const tag = String(node.tagName || '').toUpperCase();
              if (tag === 'BR') { parts.push(inCell ? ' ' : '\n'); return; }
              if (tag === 'HR') { parts.push('\n'); return; }
              if (tag === 'TR') {
                parts.push('\n');
                const cells = [...node.children].filter(c => /^(?:TD|TH)$/i.test(c.tagName));
                if (cells.length) {
                  cells.forEach((cell, idx) => {
                    if (idx > 0) parts.push(' | ');
                    for (let c = cell.firstChild; c; c = c.nextSibling) walkDom(c, true);
                  });
                } else {
                  for (let c = node.firstChild; c; c = c.nextSibling) walkDom(c, inCell);
                }
                parts.push('\n');
                return;
              }
              const isBlock = !inCell && BLOCK_TAGS.has(tag);
              if (isBlock) parts.push('\n');
              for (let c = node.firstChild; c; c = c.nextSibling) walkDom(c, inCell);
              if (isBlock) parts.push('\n');
            };
            walkDom(clone, false);
            return parts.join('')
              .replace(/[ \t]+\n/g, '\n')
              .replace(/\n[ \t]+/g, '\n')
              .replace(/\n{3,}/g, '\n\n')
              .trim();
          };
          const candidates = [];
          const candidateSeen = new Set();
          const messageRoots = [];
          const messageRootSeen = new Set();
          for (const selector of cfg.messageRootSelectors) {
            for (const root of document.querySelectorAll(selector)) {
              if (messageRootSeen.has(root) || isExcludedNode(root)) continue;
              messageRootSeen.add(root);
              messageRoots.push(root);
            }
          }
          const messageRootIndex = new Map(messageRoots.map((root, index) => [root, index]));
          const closestRootSelector = [
            '[data-message-id]',
            '[data-role="assistant"]',
            '[data-testid*="message-assistant" i]',
            '[data-testid*="assistant-message" i]',
            '[data-testid*="message" i]',
            '[class*="assistant" i]',
            '[class*="message" i]',
            ...(cfg.messageRootSelectors || []),
          ].join(', ');
          const userSelector = '[data-role="user"], [data-testid*="message-user" i], [data-testid*="user-message" i], [class*="user-message" i], [class*="question" i]';
          const resolveRoot = (el, root = null) => root || el.closest?.(closestRootSelector) || null;
          const addCandidate = (el, root = null, priority = 1) => {
            if (!el || candidateSeen.has(el) || !visible(el) || isExcludedNode(el)) return;
            const rawText = readText(el);
            if (rawText.length < 20 || chromeOnly(rawText)) return;
            const userRoot = el.closest(userSelector);
            if (userRoot) return;
            candidateSeen.add(el);
            const messageRoot = resolveRoot(el, root);
            const stableMessageKey = messageRoot?.getAttribute('data-message-id')
              || messageRoot?.getAttribute('data-testid')
              || messageRoot?.id
              || (messageRoot ? `message-root-${messageRootIndex.get(messageRoot) ?? candidates.length}` : '');
            candidates.push({
              text: rawText,
              html: el.outerHTML,
              length: rawText.length,
              selectorMatched: el.getAttribute('data-testid') || String(el.className || el.tagName),
              messageKey: stableMessageKey || `assistant-${candidates.length}`,
              priority,
            });
          };
          const directMatched = [];
          const directSeen = new Set();
          for (const selector of cfg.answerContentSelectors) {
            for (const el of document.querySelectorAll(selector)) {
              if (directSeen.has(el) || !visible(el) || isExcludedNode(el)) continue;
              if (SUB_FRAGMENT_CLASS_RE.test(String(el.className || ''))) continue;
              directSeen.add(el);
              directMatched.push(el);
            }
          }
          /* 剔除被同一条回答外层正文容器包含的局部子节点（例如元宝/千问 Markdown 内的局部表格容器），
             避免末尾短表格因独立 messageKey 覆盖整篇回答正文。 */
          const topLevelDirect = directMatched.filter(el => !directMatched.some(outer => {
            if (outer === el || !outer.contains(el)) return false;
            if (outer.querySelector?.(userSelector)) return false;
            const outerRoot = resolveRoot(outer);
            const innerRoot = resolveRoot(el);
            return !outerRoot || !innerRoot || outerRoot === innerRoot || outer.contains(innerRoot);
          }));
          for (const el of topLevelDirect) addCandidate(el, null, 2);
          const roots = [];
          const seen = new Set();
          for (const selector of cfg.messageRootSelectors) {
            for (const root of document.querySelectorAll(selector)) {
              if (seen.has(root) || !visible(root) || isExcludedNode(root)) continue;
              seen.add(root);
              const marker = `${root.getAttribute('data-testid') || ''} ${root.getAttribute('data-role') || ''} ${root.getAttribute('aria-label') || ''} ${String(root.className || '')}`;
              const rootText = (root.innerText || '').trim();
              const userLike = /(^|[\s_-])(user|human|question|prompt)([\s_-]|$)/i.test(marker) && !/assistant|answer|response/i.test(marker);
              if (userLike || chromeOnly(rootText) || suggestionRe.test(marker) || root.querySelector('[data-testid*="suggest" i], [data-testid*="recommend" i]')) continue;
              const contentCandidates = [root, ...root.querySelectorAll(cfg.contentChildSelectors)]
                .filter(el => !isExcludedNode(el) && !SUB_FRAGMENT_CLASS_RE.test(String(el.className || '')))
                .map(el => ({ el, text: readText(el) }))
                .filter(item => visible(item.el) && item.text.length >= 20 && !chromeOnly(item.text) && !suggestionRe.test(`${String(item.el.className || '')} ${item.el.getAttribute('data-testid') || ''}`))
                .sort((a, b) => b.text.length - a.text.length);
              if (contentCandidates[0]) roots.push({ root, candidate: contentCandidates[0] });
            }
          }
          for (const { root, candidate } of roots) addCandidate(candidate.el, root, 1);
          if (candidates.length) return { candidates };
          const bodyText = document.body.innerText || '';
          return { text: '', html: '', length: 0, selectorMatched: bodyText.length > 120 ? 'no-answer-region' : 'page-without-answer', messageKey: '', diagnosticText: bodyText.slice(-1000), userQuestion: '' };
        }, {
          chromeLineReSource: chromeLineRe.source,
          suggestionReSource: suggestionRe.source,
          answerContentSelectors,
          messageRootSelectors,
          contentChildSelectors,
          answerIgnoreSelectors,
        });
        return selectAnswerCandidate(data, activeQuestion, cleanOptions);
      },
      async expandSourcePanel() {
        if (!sourceTriggerRe) return false;
        const scopeToken = `spider-source-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const result = await page.evaluate(({ triggerReSource, scopeToken }) => {
          const re = new RegExp(triggerReSource, 'i');
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 80 && r.height > 12 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const external = () => [...document.querySelectorAll('a[href], [data-url], [data-href]')].map(el => el.href || el.getAttribute('data-url') || el.getAttribute('data-href') || '').filter(url => /^https?:\/\//i.test(url));
          const nodes = [...document.querySelectorAll('button, [role="button"], a, div, span')]
            .filter(el => visible(el) && re.test((el.innerText || '').replace(/\s+/g, ' ').trim()));
          const preferred = nodes.filter(el => el.hasAttribute('data-copy-ignore') && /cursor-pointer/i.test(String(el.className || '')));
          const clickable = nodes.filter(el => /cursor-pointer/i.test(String(el.className || '')));
          const target = preferred.at(-1) || clickable.at(-1) || nodes[nodes.length - 1];
          if (!target) return { found: false, beforeUrls: [], triggerText: '' };
          for (const el of document.querySelectorAll('[data-spider-geo-source-scope]')) el.removeAttribute('data-spider-geo-source-scope');
          const messageRoot = target.closest('[data-message-id], [data-role="assistant"], [data-testid*="message-assistant" i], [data-testid*="assistant-message" i], [class*="assistant" i]')
            || target.closest('[data-testid*="message" i], [class*="message" i]')
            || target.parentElement;
          if (messageRoot) messageRoot.setAttribute('data-spider-geo-source-scope', scopeToken);
          const beforeUrls = external();
          const triggerText = (target.innerText || '').replace(/\s+/g, ' ').trim();
          const controlId = target.getAttribute('aria-controls') || '';
          target.click();
          return { found: true, beforeUrls, triggerText, controlId, scopeToken };
        }, { triggerReSource: sourceTriggerRe.source, scopeToken }).catch(() => ({ found: false, beforeUrls: [], triggerText: '', scopeToken: '' }));
        sourceExpansion = { ...sourceExpansion, ...result, expanded: result.found === true };
        return result.found === true;
      },
      async citationSnapshot() {
        const expandedNow = await this.expandSourcePanel().catch(() => false);
        if (expandedNow) {
          await new Promise(resolve => setTimeout(resolve, 420));
          let prevTotalHeight = -1;
          let idleRounds = 0;
          for (let i = 0; i < 8; i++) {
            const scrollState = await page.evaluate(({ controlId, scopeToken }) => {
              const roots = [
                controlId ? document.getElementById(controlId) : null,
                scopeToken ? document.querySelector(`[data-spider-geo-source-scope="${scopeToken}"]`) : null,
              ].filter(Boolean);
              const scrollables = roots.flatMap(root => [root, ...root.querySelectorAll('*')]).filter(el => {
                const s = getComputedStyle(el);
                return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20;
              });
              let totalHeight = 0;
              let moved = false;
              for (const el of scrollables) {
                totalHeight += el.scrollHeight;
                if (el.scrollTop + el.clientHeight < el.scrollHeight - 4) {
                  el.scrollTop = el.scrollHeight;
                  moved = true;
                }
              }
              return { count: scrollables.length, totalHeight, moved };
            }, { controlId: sourceExpansion.controlId || '', scopeToken: sourceExpansion.scopeToken || '' }).catch(() => ({ count: 0, totalHeight: 0, moved: false }));
            if (!scrollState?.count) break;
            if (!scrollState.moved && scrollState.totalHeight === prevTotalHeight) {
              idleRounds += 1;
              if (idleRounds >= 2) break;
            } else {
              idleRounds = 0;
            }
            prevTotalHeight = scrollState.totalHeight;
            await new Promise(resolve => setTimeout(resolve, 180));
          }
        }
        const snapshot = await page.evaluate(({ platformHostPattern, beforeUrls, triggerText, controlId, scopeToken, expanded, triggerPattern }) => {
          const internalHost = new RegExp(platformHostPattern, 'i');
          const before = new Set(beforeUrls || []);
          const triggerRe = new RegExp(triggerPattern, 'i');
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width > 20 && r.height > 10 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const cleanUrl = raw => {
            const value = String(raw || '').trim();
            if (!/^https?:\/\//i.test(value)) return null;
            try {
              const u = new URL(value);
              if (!u.hostname || internalHost.test(u.hostname)) return null;
              return u.href;
            } catch { return null; }
          };
          const sourceLike = el => /source|citation|reference|referer|来源|信源|参考|资料|搜索结果/i.test(`${String(el.className || '')} ${el.getAttribute('data-testid') || ''} ${el.getAttribute('aria-label') || ''} ${el.innerText || ''}`);
          const scopeRoot = scopeToken ? document.querySelector(`[data-spider-geo-source-scope="${scopeToken}"]`) : null;
          const triggerSearchRoot = scopeRoot || document;
          const trigger = [...triggerSearchRoot.querySelectorAll('button, [role="button"], a, div, span')]
            .filter(el => visible(el) && triggerRe.test((el.innerText || '').replace(/\s+/g, ' ').trim()))
            .sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
          const roots = [];
          const addRoot = root => { if (root && visible(root) && !roots.includes(root)) roots.push(root); };
          if (controlId) addRoot(document.getElementById(controlId));
          addRoot(scopeRoot);
          let ancestor = trigger;
          for (let i = 0; ancestor && i < 8; i++, ancestor = ancestor.parentElement) if (sourceLike(ancestor)) addRoot(ancestor);
          const linkDescriptors = (root, sourceType) => [...root.querySelectorAll('a[href], [data-url], [data-href]')]
            .filter(visible).map(el => ({
              url: cleanUrl(el.href || el.getAttribute('data-url') || el.getAttribute('data-href')),
              title: el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-title') || (el.innerText || '').trim(),
              visibleText: (el.innerText || '').trim(), source: sourceType, sourceType,
              confidence: 0.99, context: { triggerText },
            })).filter(item => item.url);
          let descriptors = [];
          for (const root of roots) descriptors.push(...linkDescriptors(root, 'answer-source-card'));
          if (!descriptors.length) {
            descriptors = [...document.querySelectorAll('a[href], [data-url], [data-href]')].filter(visible).map(el => ({
              url: cleanUrl(el.href || el.getAttribute('data-url') || el.getAttribute('data-href')),
              title: el.getAttribute('aria-label') || el.getAttribute('title') || (el.innerText || '').trim(),
              visibleText: (el.innerText || '').trim(), source: 'newly-added-source-link', sourceType: 'newly-added-source-link', confidence: 0.94, context: { triggerText },
            })).filter(item => item.url && !before.has(item.url));
          }
          const body = document.body.innerText || '';
          const announcement = triggerText || body.match(triggerRe)?.[0] || '';
          const reference = announcement.match(/(?:参考|引用|来源)\s*(\d+)\s*(?:篇|个|条|页)/i);
          const keywords = announcement.match(/搜索\s*(\d+)\s*个关键词/i);
          return {
            announcedCount: reference ? Number(reference[1]) : 0,
            visibleCount: descriptors.length,
            keywordCount: keywords ? Number(keywords[1]) : 0,
            items: descriptors,
            extractedCount: descriptors.length,
            expanded: Boolean(expanded),
            rawText: announcement,
            acquisition: descriptors.length ? (roots.length ? 'expanded-source-panel' : 'newly-added-source-links') : (expanded ? 'expanded-source-panel-empty' : 'not-expanded'),
          };
        }, {
          platformHostPattern: platformHostRe.source,
          beforeUrls: sourceExpansion.beforeUrls,
          triggerText: sourceExpansion.triggerText,
          controlId: sourceExpansion.controlId || '',
          scopeToken: sourceExpansion.scopeToken || '',
          expanded: sourceExpansion.expanded,
          triggerPattern: sourceTriggerRe ? sourceTriggerRe.source : '(?!)',
        }).catch(() => ({ announcedCount: 0, visibleCount: 0, keywordCount: 0, items: [], extractedCount: 0, expanded: false, rawText: '', acquisition: 'snapshot-failed' }));
        return { ...snapshot, items: citationItemsFromDescriptors(snapshot.items, { beforeUrls: sourceExpansion.beforeUrls, platformHostRe }) };
      },
    };
  };
}

module.exports = {
  createChatAdapter,
  firstVisibleSelector,
  normalizeExternalSourceUrl,
  isExternalSourceUrl,
  cleanAnswerText,
  selectAnswerCandidate,
  citationItemsFromDescriptors,
  isVisibleElement,
};
