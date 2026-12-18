/** 豆包平台适配器：集中管理页面选择器、当前回答和来源面板采集。 */
const {
  CANDIDATE_INPUT_SELECTORS,
  CANDIDATE_SEND_SELECTORS,
  LOGIN_BTN_SELECTOR,
  detectVerificationState,
  dismissInformationalDialogs,
  readVerificationEvidence,
  isNonContentSourceUrl,
  sanitizeAnswerText,
  cleanSourceTitle,
} = require('../detectSelectors.cjs');

const PLATFORM_HOST_RE = /(^|\.)doubao\.com$/i;
const SOURCE_TRIGGER_RE = /搜索\s*\d+\s*个关键词[，,]?\s*参考\s*\d+\s*篇(?:资料|内容)?/i;
const WORK_TASK_RE = /新工作任务|工作任务|工作台|豆包工作|work[-_]?task|\/claw(?:\/|$|\?)|\/task(?:\/|$|\?)|\/work(?:\/|$|\?)|agent/i;
const STANDARD_NEW_CHAT_RE = /^(?:新对话|新建对话|开启新对话|\+\s*新对话)$/;
const ANSWER_CHROME_LINE_RE = /^\s*(?:豆包|新工作任务|新对话|下载豆包电脑版|下载电脑版|更多技能|输入消息|Ctrl(?:\s+Shift)?\s+J?|关于豆包|对话|快速|项目|最近|更多|登录|技能|有什么我能帮你的吗？?|写方案、做 PPT、资料帮都能用|工作更高效|更多任务额度|登录即到账|新用户限时福利|使用更畅快|高峰时段优先使用|立即下载)\s*$/i;
const ANSWER_END_RE = /^\s*(?:下载豆包电脑版|对话|项目|PPT 生成|图像生成|帮我写作|视频生成|录音转写|更多技能|快速)\s*$/i;
const ANSWER_ENTRY_RE = /搜索\s*\d+\s*个关键词[，,]?\s*参考\s*\d+\s*篇(?:资料|内容)?/i;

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

function normalizeExternalSourceUrl(raw, platformHostRe = PLATFORM_HOST_RE) {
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

function isExternalSourceUrl(raw, platformHostRe = PLATFORM_HOST_RE) {
  return Boolean(normalizeExternalSourceUrl(raw, platformHostRe));
}

function cleanAnswerText(value, question = '') {
  const questionLine = String(question || '').trim();
  const lines = sanitizeAnswerText(value).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const entryIndex = lines.findIndex(line => ANSWER_ENTRY_RE.test(line));
  const meaningfulBeforeEntry = entryIndex > 0
    ? lines.slice(0, entryIndex).filter(line => line !== questionLine && !ANSWER_CHROME_LINE_RE.test(line)).join('').length
    : 0;
  /*
   * 来源入口既可能位于页面壳层与正文之间，也可能位于完整回答末尾。
   * 只有入口前没有实际正文时才从入口开始，避免把已经生成的回答整体裁掉。
   */
  const start = entryIndex > 0 && meaningfulBeforeEntry < 20 ? entryIndex : 0;
  const answerLines = lines.slice(start);
  const endIndex = answerLines.findIndex((line, index) => index > 0 && ANSWER_END_RE.test(line));
  return answerLines.slice(0, endIndex >= 0 ? endIndex : answerLines.length)
    .filter(line => line !== questionLine && !ANSWER_CHROME_LINE_RE.test(line))
    .join('\n').trim();
}

function selectAnswerCandidate(data, question = '') {
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [data];
  const normalized = candidates.map((candidate, index) => {
    const text = cleanAnswerText(candidate?.text, question);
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

function citationItemsFromDescriptors(descriptors = [], { beforeUrls = [] } = {}) {
  const before = new Set(beforeUrls);
  const seen = new Set();
  return descriptors.filter(item => item && item.visible !== false).map(item => {
    const url = normalizeExternalSourceUrl(item.url);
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

function createDoubaoAdapter({ page }) {
  if (!page) throw new Error('DoubaoAdapter 需要 page');
  let sourceExpansion = { beforeUrls: [], triggerText: '', expanded: false };
  let activeQuestion = '';

  return {
    platform: 'doubao',
    async loginState() {
      const hasLoginButton = !!(await page.$(LOGIN_BTN_SELECTOR).catch(() => null));
      const inputSelector = await firstVisibleSelector(page, CANDIDATE_INPUT_SELECTORS);
      return { loggedIn: !!inputSelector && !hasLoginButton, inputSelector, hasLoginButton };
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
      try { await input.fill(question, { timeout: 8000 }); }
      catch {
        const filled = await input.evaluate((el, value) => {
          el.focus();
          if (!el.isContentEditable) return false;
          el.textContent = value;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
          return true;
        }, question).catch(() => false);
        if (!filled) await page.keyboard.type(question, { delay: 25 }).catch(() => {});
      }
    },
    async sendQuestion(question) {
      activeQuestion = String(question || '').trim();
      await this.dismissBlockingUi();
      const selector = await this.inputSelector();
      if (!selector) throw new Error('未检测到豆包聊天输入框');
      const baselineLength = await page.evaluate(() => document.body.innerText.length);
      const baselineAnswer = await this.answerSnapshot().catch(() => ({ text: '', length: 0, messageKey: '' }));
      const input = await this.focusInput(selector);
      await this.fillInput(input, question);
      await new Promise(resolve => setTimeout(resolve, 300));
      const sendSelector = await this.sendSelector();
      let sent = false;
      if (sendSelector && await visible(page, sendSelector)) {
        try { await page.locator(sendSelector).first().click({ timeout: 8000 }); sent = true; } catch {}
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
        await new Promise(resolve => setTimeout(resolve, 300));
        if (await checkPendingInput()) await page.keyboard.press('Enter').catch(() => {});
      } else {
        await new Promise(resolve => setTimeout(resolve, 180));
        if (await checkPendingInput()) await page.keyboard.press('Enter').catch(() => {});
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
      return page.evaluate(() => {
        const selectors = [
          'button[aria-label*="停止" i]',
          'button[class*="stop" i]',
          '[aria-busy="true"]',
        ];
        const visible = el => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return el.getClientRects().length > 0 && r.width > 8 && r.height > 8 && s.display !== 'none' && s.visibility !== 'hidden';
        };
        const generating = selectors.some(selector => [...document.querySelectorAll(selector)].some(visible));
        const copyButton = [...document.querySelectorAll('button, [role="button"]')].some(el => visible(el) && /复制|copy/i.test(`${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-testid') || ''}`));
        return { generating, copyButton };
      }).catch(() => ({ generating: false, copyButton: false }));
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
      return detectVerificationState(await readVerificationEvidence(page));
    },
    async answerSnapshot() {
      const data = await page.evaluate(() => {
        const visible = el => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return el.getClientRects().length > 0 && r.width > 200 && r.height > 20 && s.display !== 'none' && s.visibility !== 'hidden';
        };
        const chromeLine = /^(?:豆包|新工作任务|新对话|项目|工作台|下载电脑版|更多技能|输入消息|有什么我能帮你的吗？?|新用户领|立即下载)$/i;
        const chromeOnly = value => {
          const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
          return lines.length > 0 && lines.every(line => chromeLine.test(line));
        };
        const suggestionText = /推荐问题|相关推荐|suggest|recommend|related/i;
        const directContentSelectors = [
          '[data-testid="message_text_content"]',
          '[data-testid*="message_text_content" i]',
          '[data-testid*="answer-content" i]',
          '[data-testid*="answer_content" i]',
          '[data-streaming][class*="md-box-root" i]',
        ];
        const candidates = [];
        const candidateSeen = new Set();
        const addCandidate = (el, root = null, priority = 1) => {
          if (!el || candidateSeen.has(el) || !visible(el)) return;
          const rawText = (el.innerText || '').trim();
          if (rawText.length < 20 || chromeOnly(rawText)) return;
          const userRoot = el.closest('[data-role="user"], [data-testid*="message-user" i], [data-testid*="user-message" i]');
          if (userRoot) return;
          candidateSeen.add(el);
          const messageRoot = root || el.closest('[data-message-id], [data-role="assistant"], [data-testid*="message-assistant" i], [data-testid*="assistant-message" i], [data-testid*="message" i]');
          candidates.push({
            text: rawText,
            html: el.outerHTML,
            length: rawText.length,
            selectorMatched: el.getAttribute('data-testid') || String(el.className || el.tagName),
            messageKey: messageRoot?.getAttribute('data-message-id') || messageRoot?.getAttribute('data-testid') || messageRoot?.id || `assistant-${candidates.length}`,
            priority,
          });
        };
        const directMatched = [];
        const directSeen = new Set();
        for (const selector of directContentSelectors) {
          for (const el of document.querySelectorAll(selector)) {
            if (directSeen.has(el) || !visible(el)) continue;
            directSeen.add(el);
            directMatched.push(el);
          }
        }
        const topLevelDirect = directMatched.filter(el => !directMatched.some(outer =>
          outer !== el && outer.contains(el) && !outer.querySelector?.('[data-role="user"], [data-testid*="message-user" i], [data-testid*="user-message" i]')
        ));
        for (const el of topLevelDirect) addCandidate(el, null, 2);
        const rootSelectors = [
          '[data-testid*="message" i]',
          '[data-role="assistant"]',
          '[role="article"]',
          '[class*="v_list_row" i]',
          '[class*="message" i]',
        ];
        const contentSelectors = '[data-testid*="content" i], [data-testid*="answer" i], [class*="markdown" i], [class*="prose" i], [class*="message-content" i], [class*="answer" i]';
        const roots = [];
        const seen = new Set();
        for (const selector of rootSelectors) {
          for (const root of document.querySelectorAll(selector)) {
            if (seen.has(root) || !visible(root)) continue;
            seen.add(root);
            const marker = `${root.getAttribute('data-testid') || ''} ${root.getAttribute('data-role') || ''} ${root.getAttribute('aria-label') || ''} ${String(root.className || '')}`;
            const rootText = (root.innerText || '').trim();
            const rootMarker = `${marker} ${root.getAttribute('data-testid') || ''}`;
            const userLike = /(^|[\s_-])(user|human|question|prompt)([\s_-]|$)/i.test(marker) && !/assistant|answer|response/i.test(marker);
            if (userLike || chromeOnly(rootText) || suggestionText.test(rootMarker) || root.querySelector('[data-testid*="suggest" i], [data-testid*="recommend" i]')) continue;
            const contentCandidates = [root, ...root.querySelectorAll(contentSelectors)]
              .map(el => ({ el, text: (el.innerText || '').trim() }))
              .filter(item => visible(item.el) && item.text.length >= 20 && !chromeOnly(item.text) && !suggestionText.test(`${String(item.el.className || '')} ${item.el.getAttribute('data-testid') || ''}`))
              .sort((a, b) => b.text.length - a.text.length);
            if (contentCandidates[0]) roots.push({ root, candidate: contentCandidates[0] });
          }
        }
        for (const { root, candidate } of roots) addCandidate(candidate.el, root, 1);
        if (candidates.length) return { candidates };
        const bodyText = document.body.innerText || '';
        const userQuestion = [...document.querySelectorAll('[data-testid*="message" i], [class*="message" i]')]
          .map(el => (el.innerText || '').trim()).filter(Boolean).pop() || '';
        return { text: '', html: '', length: 0, selectorMatched: bodyText.length > 120 ? 'no-answer-region' : 'page-without-answer', messageKey: '', diagnosticText: bodyText.slice(-1000), userQuestion };
      });
      return selectAnswerCandidate(data, activeQuestion);
    },
    async expandSourcePanel() {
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
        /*
         * 豆包的搜索块外层和可点击标题拥有相同的 innerText。外层
         * data-render-engine=node 点击不会展开，真正的 React 触发器是
         * 带 data-copy-ignore / cursor-pointer 的子节点；优先命中它。
         */
        const preferred = nodes.filter(el => el.hasAttribute('data-copy-ignore') && /cursor-pointer/i.test(String(el.className || '')));
        const clickable = nodes.filter(el => /cursor-pointer/i.test(String(el.className || '')));
        const target = preferred.at(-1)
          || clickable.at(-1)
          || nodes[nodes.length - 1];
        if (!target) return { found: false, beforeUrls: [], triggerText: '' };
        for (const el of document.querySelectorAll('[data-spider-geo-source-scope]')) el.removeAttribute('data-spider-geo-source-scope');
        const messageRoot = target.closest('[data-message-id], [data-role="assistant"], [data-testid*="message-assistant" i], [data-testid*="assistant-message" i]')
          || target.closest('[data-testid*="message" i]')
          || target.parentElement;
        if (messageRoot) messageRoot.setAttribute('data-spider-geo-source-scope', scopeToken);
        const beforeUrls = external();
        const triggerText = (target.innerText || '').replace(/\s+/g, ' ').trim();
        const controlId = target.getAttribute('aria-controls') || '';
        target.click();
        return { found: true, beforeUrls, triggerText, controlId, scopeToken };
      }, { triggerReSource: SOURCE_TRIGGER_RE.source, scopeToken }).catch(() => ({ found: false, beforeUrls: [], triggerText: '', scopeToken: '' }));
      sourceExpansion = { ...sourceExpansion, ...result, expanded: result.found === true };
      return result.found === true;
    },
    async ensureChatMode({ forceNew = false } = {}) {
      const tryClickStandardNewChat = async () => page.evaluate(({ forceNewArg, workTaskSource, standardNewChatSource }) => {
        const workRe = new RegExp(workTaskSource, 'i');
        const newChatRe = new RegExp(standardNewChatSource);
        const visible = el => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return el.getClientRects().length > 0 && r.width > 12 && r.height > 10 && s.display !== 'none' && s.visibility !== 'hidden';
        };
        const cleanText = el => String(el?.innerText || '').replace(/\s+/g, ' ').trim();
        const isInMessageBody = el => Boolean(el.closest('[data-testid="message_text_content"], [data-role="assistant"], [data-role="user"]'));
        const isWorkModeNow = () => {
          if (workRe.test(String(location.href || ''))) return true;
          const bodyHead = String(document.body?.innerText || '').slice(0, 1200);
          if (/近\s*\d+\s*天免费额度已用完|开通豆包订阅|使用重置机会/.test(bodyHead)) return true;
          const activeItems = [...document.querySelectorAll('[aria-current="page"], [aria-selected="true"], [data-active="true"], [class*="active" i], [class*="selected" i]')];
          return activeItems.some(el => {
            if (!visible(el)) return false;
            const r = el.getBoundingClientRect();
            return r.left < 380 && /新工作任务|工作任务/.test(cleanText(el));
          });
        };
        const hasExistingAnswer = [...document.querySelectorAll('[data-testid="message_text_content"], [data-testid*="answer" i]')]
          .some(el => visible(el) && (el.innerText || '').trim().length >= 20);

        /* 严格查找侧栏中带明确可见文字「新对话」的入口，绝不点击顶部无文字图标或任何「新工作任务」入口 */
        const rawCandidates = [...document.querySelectorAll('a, button, [role="button"], [role="menuitem"], li, div, span')]
          .filter(el => {
            if (!visible(el) || isInMessageBody(el)) return false;
            const txt = cleanText(el);
            if (!newChatRe.test(txt)) return false;
            const meta = `${txt} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.getAttribute('data-testid') || ''} ${el.getAttribute('href') || ''}`;
            if (workRe.test(meta)) return false;
            return true;
          });

        const sidebarCandidates = rawCandidates.filter(el => {
          const r = el.getBoundingClientRect();
          return r.left < 380 || Boolean(el.closest('aside, nav, [class*="sidebar" i], [class*="sider" i], [data-testid*="sidebar" i]'));
        });
        const pool = sidebarCandidates.length ? sidebarCandidates : rawCandidates;
        pool.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return (ra.width * ra.height) - (rb.width * rb.height);
        });

        const leaf = pool[0] || null;
        if (!leaf) {
          return { clicked: false, reason: 'new-chat-not-found', inWorkMode: isWorkModeNow(), hasExistingAnswer };
        }
        /* 向上找到可点击的整行包装元素，但严格限制文案不能扩大到包含「新工作任务」 */
        let target = leaf;
        let cur = leaf.parentElement;
        for (let depth = 0; cur && depth < 4; depth++, cur = cur.parentElement) {
          const txt = cleanText(cur);
          const meta = `${txt} ${cur.getAttribute('aria-label') || ''} ${cur.getAttribute('title') || ''} ${cur.getAttribute('data-testid') || ''} ${cur.getAttribute('href') || ''}`;
          if (!newChatRe.test(txt) || workRe.test(meta)) break;
          if (cur.matches('a, button, [role="button"], [role="menuitem"], li, [tabindex], [data-testid], [class*="cursor-pointer" i]')) {
            target = cur;
          }
        }
        const inWorkMode = isWorkModeNow();
        if (!forceNewArg && !inWorkMode && !hasExistingAnswer) {
          /* 即便刚打开首页无回答，若豆包默认落在工作任务态（首页未必带高亮 class），点击一次侧栏「新对话」也是幂等安全的 */
          target.click();
          return { clicked: true, mode: 'standard-chat', reason: 'ensured-standard-chat', label: cleanText(target) };
        }
        target.click();
        return { clicked: true, mode: 'standard-chat', reason: inWorkMode ? 'exited-work-task' : 'new-conversation', label: cleanText(target) };
      }, { forceNewArg: forceNew, workTaskSource: WORK_TASK_RE.source, standardNewChatSource: STANDARD_NEW_CHAT_RE.source }).catch(() => ({ clicked: false, reason: 'eval-error' }));

      let res = await tryClickStandardNewChat();
      if (!res?.clicked && res?.reason === 'new-chat-not-found') {
        /* 若左侧栏处于折叠态，尝试仅点击最左上角的侧栏展开按钮（严格排除新工作任务/新建图标），再点击「新对话」 */
        const expanded = await page.evaluate(workTaskSource => {
          const workRe = new RegExp(workTaskSource, 'i');
          const visible = el => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return el.getClientRects().length > 0 && r.width >= 16 && r.width <= 48 && r.height >= 16 && r.height <= 48 && r.left < 90 && r.top < 90 && s.display !== 'none' && s.visibility !== 'hidden';
          };
          const toggle = [...document.querySelectorAll('button, [role="button"], div[data-testid*="sidebar" i]')]
            .find(el => {
              if (!visible(el)) return false;
              const meta = `${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.getAttribute('data-testid') || ''} ${String(el.className || '')}`;
              if (workRe.test(meta) || /create|new|新建|任务/i.test(meta)) return false;
              return /侧边栏|sidebar|sider|展开|收起|collapse|expand/i.test(meta);
            });
          if (!toggle) return false;
          toggle.click();
          return true;
        }, WORK_TASK_RE.source).catch(() => false);
        if (expanded) {
          await new Promise(resolve => setTimeout(resolve, 300));
          res = await tryClickStandardNewChat();
        }
      }
      if (res?.clicked) await new Promise(resolve => setTimeout(resolve, 350));
      return { reset: res?.clicked === true, ...res };
    },
    async resetConversation() {
      return this.ensureChatMode({ forceNew: true });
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
      const snapshot = await page.evaluate(({ platformHostPattern, beforeUrls, triggerText, controlId, scopeToken, expanded }) => {
        const internalHost = new RegExp(platformHostPattern, 'i');
        const before = new Set(beforeUrls || []);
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
          .filter(el => visible(el) && /搜索\s*\d+\s*个关键词[，,]?\s*参考\s*\d+\s*篇(?:资料|内容)?/i.test((el.innerText || '').replace(/\s+/g, ' ').trim()))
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
        const announcement = triggerText || body.match(/搜索\s*\d+\s*个关键词[，,]?\s*参考\s*\d+\s*篇(?:资料|内容)?/i)?.[0] || '';
        const reference = announcement.match(/参考\s*(\d+)\s*篇/i);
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
      }, { platformHostPattern: PLATFORM_HOST_RE.source, beforeUrls: sourceExpansion.beforeUrls, triggerText: sourceExpansion.triggerText, controlId: sourceExpansion.controlId || '', scopeToken: sourceExpansion.scopeToken || '', expanded: sourceExpansion.expanded }).catch(() => ({ announcedCount: 0, visibleCount: 0, keywordCount: 0, items: [], extractedCount: 0, expanded: false, rawText: '', acquisition: 'snapshot-failed' }));
      return { ...snapshot, items: citationItemsFromDescriptors(snapshot.items, { beforeUrls: sourceExpansion.beforeUrls }) };
    },
  };
}

module.exports = {
  createDoubaoAdapter,
  normalizeExternalSourceUrl,
  isExternalSourceUrl,
  cleanAnswerText,
  selectAnswerCandidate,
  citationItemsFromDescriptors,
  WORK_TASK_RE,
  STANDARD_NEW_CHAT_RE,
};
