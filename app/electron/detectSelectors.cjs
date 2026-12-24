/**
 * 豆包驱动纯函数工具（不依赖 playwright，可单测）
 * - createStabilityDetector：流式回答"结束判定"（文本停止增长超过静默窗口）
 * - decideLoginState：登录态判定（登录按钮存在性 + 输入框）
 * - 候选选择器：豆包/通用聊天页的多策略回退（类名混淆时代最好的防御）
 */

/** 登录态特征：豆包顶栏"登录"按钮；登录后消失 */
const LOGIN_BTN_SELECTOR = 'button[data-testid="to_login_button"]';

/** 聊天输入框候选（按优先级：稳定锚点优先，类名混淆兜底）
 *  覆盖：豆包 data-testid、元宝 Quill、千问 contenteditable、文心 textarea */
const CANDIDATE_INPUT_SELECTORS = [
  'textarea[data-testid*="chat_input"]',
  'div[contenteditable="true"][data-testid*="chat_input" i]',
  'div.tiptap.ProseMirror[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'textarea.ci-textarea',
  '[role="textbox"][contenteditable="true"]',
  '[data-testid*="chat_input"]',
  'div[contenteditable="true"][class*="editor" i]',
  'textarea[placeholder*="输入"]',
  'textarea[placeholder*="提问"]',
  'textarea[placeholder*="发消息"]',
  'textarea',
  'div[contenteditable="true"]',
  'input[type="text"]',
];

/** 发送按钮候选 */
const CANDIDATE_SEND_SELECTORS = [
  'button[data-testid*="send" i]',
  'div[data-testid*="send" i]',
  '[class*="SendButton" i]',
  '.ci-submit-button',
  'button[aria-label*="发送"]',
  'button[aria-label*="Send"]',
  'div[aria-label*="发送"]',
  'div[aria-label*="发送消息"]',
  '[aria-label*="发送消息"]',
  'button[class*="send" i]',
  'button[class*="submit" i]',
  '[class*="submit-button" i]',
  'button[type="submit"]',
];

/** 生成中"停止"按钮候选（存在 = 生成中；消失 + 文本稳定 = 完成） */
const CANDIDATE_STOP_SELECTORS = [
  'button[aria-label*="停止"]',
  'button[aria-label*="停止生成"]',
  '[data-testid*="stop" i]',
  'button[class*="stop" i]',
  'div[aria-label*="停止"]',
  'svg[aria-label*="停止"]',
];

/** 安装包、压缩包和静态资源不是可引用信源；元宝下载 CDN 的 .dmg/.exe 曾大量混入。 */
const NON_CONTENT_FILE_RE = /\.(?:dmg|exe|msi|pkg|apk|ipa|zip|rar|7z|tar|gz|bz2|xz|iso|deb|rpm|crx|png|jpe?g|gif|webp|svg|ico|bmp|avif|css|js|mjs|map|woff2?|ttf|otf|eot)(?:$|[?#])/i;
const DOWNLOAD_HOST_RE = /^(?:cdn(?:[-.]|$)|static[-.]|assets?[-.]|downloads?[-.]|dl[-.]|res[-.]|package[-.]|pkg[-.])/i;
const DOWNLOAD_PATH_RE = /(?:^|\/)(?:desktop|download|downloads|installer|installers|install|update|updates|package|packages|release|releases|channels?)\//i;
const DOWNLOAD_ENDPOINT_RE = /\/(?:api\/(?:[^/?#]+\/)*)?(?:download|resource\/download)(?:\/|$)/i;
const DOWNLOAD_QUERY_RE = /[?&](?:resourceid|resource_id|fileid|file_id|attachmentid|attachment_id|download)=/i;

function isNonContentSourceUrl(raw = '') {
  try {
    const url = new URL(String(raw || '').trim());
    const path = decodeURIComponent(url.pathname);
    // 千问来源卡片的站点图标由图片代理返回，URL 没有图片后缀。
    if (/(^|\.)zimgs\.cn$/i.test(url.hostname) && /^\/ims\/?$/i.test(path)) return true;
    if (NON_CONTENT_FILE_RE.test(path)) return true;
    if (DOWNLOAD_ENDPOINT_RE.test(path) || DOWNLOAD_QUERY_RE.test(url.search)) return true;
    return DOWNLOAD_HOST_RE.test(url.hostname) && DOWNLOAD_PATH_RE.test(path);
  } catch { return false; }
}

const MOJIBAKE_HINT_RE = /[ÃÂÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿƒ˜]/;
const CJK_RE = /[㐀-鿿]/g;
const CP1252_BYTES = new Map([
  [0x20AC, 0x80], [0x201A, 0x82], [0x0192, 0x83], [0x201E, 0x84], [0x2026, 0x85],
  [0x2020, 0x86], [0x2021, 0x87], [0x02C6, 0x88], [0x2030, 0x89], [0x0160, 0x8A],
  [0x2039, 0x8B], [0x0152, 0x8C], [0x017D, 0x8E], [0x2018, 0x91], [0x2019, 0x92],
  [0x201C, 0x93], [0x201D, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02DC, 0x98], [0x2122, 0x99], [0x0161, 0x9A], [0x203A, 0x9B], [0x0153, 0x9C],
  [0x017E, 0x9E], [0x0178, 0x9F],
]);

function countCjk(value) {
  return (String(value || '').match(CJK_RE) || []).length;
}

function decodeMojibakeCandidate(value, windows1252 = false) {
  const codePoints = [...String(value || '')].map(char => {
    const code = char.codePointAt(0);
    if (windows1252 && CP1252_BYTES.has(code)) return CP1252_BYTES.get(code);
    return code <= 0xFF ? code : -1;
  });
  if (codePoints.some(code => code < 0)) return '';
  const decoded = Buffer.from(codePoints).toString('utf8');
  return decoded.includes('�') ? '' : decoded;
}

/** 修复“UTF-8 中文被按 Latin-1/Windows-1252 解码”的常见乱码标题。 */
function repairMojibake(raw = '') {
  const text = String(raw || '');
  if (!MOJIBAKE_HINT_RE.test(text)) return text;
  const originalCjk = countCjk(text);
  const candidates = [decodeMojibakeCandidate(text, false), decodeMojibakeCandidate(text, true)]
    .filter(Boolean)
    .sort((a, b) => countCjk(b) - countCjk(a));
  const decoded = candidates[0] || '';
  return countCjk(decoded) > originalCjk ? decoded : text;
}

function decodeHtmlEntities(text = '') {
  return String(text || '')
    .replace(/&#x([0-9a-f]{1,6});?/gi, (full, code) => {
      const cp = parseInt(code, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : full;
    })
    .replace(/&#(\d{1,7});?/g, (full, code) => {
      const cp = Number(code);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : full;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&#39;|&apos;|&lsquo;|&rsquo;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&middot;/gi, '·')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

/**
 * 清理零宽控制符（如文心 \u200c、元宝 \u200b、BOM \uFEFF）和私有区字体图标乱码（\uE000-\uF8FF）。
 */
function stripInvisibleAndNoiseChars(raw = '') {
  return String(raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\uE000-\uF8FF]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

const PURE_BADGE_TITLE_RE = /^[-–—\[\]【】()\s]*\d{1,3}(?:[\].、)）\s]*)$/;

/** 信源标题恢复；标题缺失、纯角标数字或本身就是 URL 时回退为可读域名。 */
function cleanSourceTitle(rawTitle = '', rawUrl = '') {
  let title = stripInvisibleAndNoiseChars(repairMojibake(decodeHtmlEntities(rawTitle)))
    .replace(/\uFFFD+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/%[0-9a-f]{2}/i.test(title)) {
    try {
      const decoded = stripInvisibleAndNoiseChars(decodeURIComponent(title)).trim();
      if (countCjk(decoded) >= countCjk(title)) title = decoded;
    } catch { /* 保留原标题 */ }
  }
  const fallback = (() => {
    try { return new URL(String(rawUrl || '')).hostname.replace(/^www\./, ''); }
    catch { return ''; }
  })();
  if (!title || PURE_BADGE_TITLE_RE.test(title) || /^https?:\/\//i.test(title) || /^www\./i.test(title)) return fallback;
  if (MOJIBAKE_HINT_RE.test(title) && countCjk(title) === 0) return fallback || title;
  return title.slice(0, 240);
}

/**
 * 清洗聊天平台可能混入回答正文的传输层内容、隐藏角标残余、零宽字符及字体图标私有区乱码。
 * 部分平台会把初始化响应/视频笔记 JSON 直接挂进可见容器，
 * 以及把 UTF-8 中文错误按 Latin-1/Windows-1252 解码。
 */
function sanitizeAnswerText(raw = '') {
  const repaired = stripInvisibleAndNoiseChars(
    repairMojibake(String(raw || ''))
      .replace(/&#x[eE][0-9a-fA-F]{3};?/g, '')
  )
    /* 清理 DeepSeek 等内联透明角标在 innerText 中留下的 "-\n1\n-\n8" 残余 */
    .replace(/(?:[ \t]*-[ \t]*\r?\n[ \t]*\d{1,3}[ \t]*(?:\r?\n(?=[ \t]*-[ \t]*\r?\n[ \t]*\d{1,3}))*)+/g, '')
    .replace(/\uFFFD+/g, '');
  const transportMarker = /\{\s*["']?(?:data|initialData|originalData|chatId|agentId|user_agent|runtimeEnabled)["']?\s*:/i;
  const markerIndex = repaired.search(transportMarker);
  if (markerIndex >= 5) {
    const tail = repaired.slice(markerIndex, markerIndex + 700);
    if (/(?:initialData|originalData|video_note_list|runtimeEnabled|debugEnabled|user_agent)/i.test(tail)) {
      return repaired.slice(0, markerIndex).trim();
    }
  }
  return repaired;
}

/**
 * 平台风控/人机验证提示。这里只负责识别并暂停任务，不尝试绕过验证。
 * 文本规则尽量要求上下文，避免把回答正文里的普通“验证”误判为验证页。
 */
const VERIFICATION_PATTERNS = [
  /滑块验证|人机验证|安全验证|访问受限|异常流量|请求过于频繁|操作频繁/i,
  /(?:请输入|输入|获取|填写|校验).{0,12}验证码/i,
  /请(?:完成|进行|通过).{0,16}(?:验证|人机|滑块)/i,
  /verify\s+(?:you\s+are\s+)?human|captcha|robot\s+check|security\s+check/i,
];

/* 只自动处理明确的产品宣传/更新弹层，不关闭登录、授权或安全验证弹层。 */
const INFORMATIONAL_DIALOG_PATTERN = /hy\s*4|快速回答|深度思考|新功能|功能升级|功能更新|版本更新|更新公告|现已支持|下载(?:电脑版|客户端)|安装(?:电脑版|客户端)|新用户(?:限时|福利)|立即下载/i;
const SENSITIVE_DIALOG_PATTERN = /微信登录|扫码登录|手机号登录|qq登录|登录|验证码|滑块|人机验证|安全验证|访问受限|异常流量|请求过于频繁|操作频繁|账号|密码|授权|隐私|协议|实名|支付/i;
const DIALOG_DISMISS_PATTERN = /^(?:我知道了|知道了|好的|稍后再说|下次再说|跳过|不再提醒|关闭|取消|×|✕|close)$/i;

function isDismissibleInformationalDialog(text = '') {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return Boolean(value && INFORMATIONAL_DIALOG_PATTERN.test(value) && !SENSITIVE_DIALOG_PATTERN.test(value));
}

function informationalDialogOptions() {
  return {
    informationalSource: INFORMATIONAL_DIALOG_PATTERN.source,
    sensitiveSource: SENSITIVE_DIALOG_PATTERN.source,
    dismissSource: DIALOG_DISMISS_PATTERN.source,
  };
}

/* 此函数会被序列化到浏览器执行；第二个参数仅用于 Node DOM 回归测试。 */
function dismissInformationalDialogsInPage(options = {}, doc = globalThis.document) {
  if (!doc) return '';
  const informationalRe = new RegExp(options.informationalSource || '(?!)', 'i');
  const sensitiveRe = new RegExp(options.sensitiveSource || '(?!)', 'i');
  const dismissRe = new RegExp(options.dismissSource || '(?!)', 'i');
  const visible = el => {
    const rect = el.getBoundingClientRect();
    const style = doc.defaultView?.getComputedStyle?.(el) || { display: '', visibility: '' };
    return el.getClientRects().length > 0 && rect.width > 20 && rect.height > 12
      && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const candidates = [...doc.querySelectorAll('[role="dialog"], [aria-modal="true"], [class*="dialog" i], [class*="modal" i], [class*="popup" i]')];
  const dialogs = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
  for (const dialog of dialogs) {
    if (!visible(dialog)) continue;
    const text = String(dialog.innerText || dialog.textContent || '').replace(/\s+/g, ' ').trim();
    if (!informationalRe.test(text) || sensitiveRe.test(text)) continue;
    const controls = [...dialog.querySelectorAll('button, [role="button"], a')].filter(visible);
    const target = controls.find(el => [
      el.innerText || el.textContent || '', el.getAttribute('aria-label') || '', el.getAttribute('title') || '',
    ].some(label => dismissRe.test(String(label).replace(/\s+/g, ' ').trim())));
    if (target) { target.click(); return 'informational-dialog-dismissed'; }
  }
  return '';
}

async function dismissInformationalDialogs(page) {
  return page.evaluate(dismissInformationalDialogsInPage, informationalDialogOptions()).catch(() => '');
}

/**
 * 弹层/验证码区域存在时，只检查这些区域；否则才使用整页文本兜底。
 * 有聊天输入框时不再扫描 body，避免左侧历史问题或回答中的“操作频繁”
 * 被误当成当前页面的安全验证。
 */
function selectVerificationEvidence({ texts = [], bodyText = '', hasChatInput = false, title = '', url = '' } = {}) {
  const scopedTexts = (Array.isArray(texts) ? texts : [])
    .map(text => String(text || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const fallbackText = hasChatInput ? '' : bodyText;
  return {
    text: (scopedTexts.length ? scopedTexts : [fallbackText]).join('\n').slice(0, 6000),
    title,
    url,
  };
}

/* 取最内层弹层，避免外层 modal 容器把整个聊天页和历史记录一起纳入。 */
function collectVerificationEvidenceInPage(doc = globalThis.document) {
  if (!doc) return { texts: [], bodyText: '', hasChatInput: false, title: '', url: '' };
  const visible = el => {
    const rect = el.getBoundingClientRect();
    const style = doc.defaultView?.getComputedStyle?.(el) || { display: '', visibility: '' };
    return el.getClientRects().length > 0 && rect.width > 20 && rect.height > 12
      && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const candidates = [...doc.querySelectorAll('[role="dialog"], [aria-modal="true"], [class*="captcha" i], [id*="captcha" i], iframe[src*="captcha" i], [class*="verify" i], [class*="security" i], [class*="modal" i]')]
    .filter(visible);
  const innermost = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
  const texts = innermost.map(el => {
    const text = String(el.innerText || el.textContent || '').trim();
    const marker = `${el.getAttribute('src') || ''} ${el.getAttribute('class') || ''} ${el.getAttribute('id') || ''}`;
    return text || (/captcha/i.test(marker) ? 'captcha' : '');
  }).filter(Boolean);
  const hasChatInput = [...doc.querySelectorAll('textarea, [contenteditable="true"], input[type="text"], [role="textbox"]')].some(visible);
  return {
    texts,
    bodyText: String(doc.body?.innerText || '').slice(0, 6000),
    hasChatInput,
    title: doc.title || '',
    url: doc.location?.href || '',
  };
}

async function readVerificationEvidence(page) {
  const evidence = await page.evaluate(collectVerificationEvidenceInPage).catch(() => ({}));
  return selectVerificationEvidence(evidence);
}

function detectVerificationState({ text = '', title = '', url = '', platformName = '' } = {}) {
  const pageText = String(text || '').slice(0, 6000);
  const heading = `${String(title || '')} ${String(url || '')}`;
  const matched = VERIFICATION_PATTERNS.find(pattern => pattern.test(pageText) || pattern.test(heading));
  const name = String(platformName || '').trim();
  return {
    required: Boolean(matched),
    reason: matched ? `${name || '平台'}要求完成安全/人机验证，任务已暂停，请在登录窗口中手动完成后重试` : '',
  };
}

/**
 * 流式回答结束判定器（纯逻辑，now 可注入便于测试）
 * 语义：每次调用传入最新文本长度；文本一旦增长记录 lastGrowAt；
 *      连续 quietMs 无增长即判定 done（空回答从首采基线起计时，同样会判 done）。
 */
function createStabilityDetector({ quietMs = 2500, now = () => Date.now() } = {}) {
  let lastLen = -1;
  let lastGrowAt = null;
  let startedAt = null;
  return {
    startedAt() { return startedAt; },
    sample(len) {
      const t = now();
      if (startedAt === null) startedAt = t;
      const grown = lastLen >= 0 && len > lastLen;
      if (grown) { lastGrowAt = t; lastLen = len; return { grown: true, done: false, stableMs: 0 }; }
      if (lastLen < 0) lastLen = len;           // 基线
      const stableMs = lastGrowAt === null ? t - startedAt : t - lastGrowAt;
      return { grown: false, done: stableMs >= quietMs, stableMs };
    },
  };
}

/**
 * 登录态判定（纯逻辑，可测）
 * 依据：豆包顶栏"登录"按钮（data-testid=to_login_button）存在与否 + 是否有聊天输入框。
 * @returns {'logged-in'|'logged-out'|'unknown'}
 */
function decideLoginState({ hasLoginBtn, hasInput }) {
  if (hasInput) return hasLoginBtn ? 'logged-out' : 'logged-in';
  return 'unknown';
}

module.exports = {
  CANDIDATE_INPUT_SELECTORS, CANDIDATE_SEND_SELECTORS, CANDIDATE_STOP_SELECTORS,
  LOGIN_BTN_SELECTOR, VERIFICATION_PATTERNS, detectVerificationState,
  isNonContentSourceUrl,
  repairMojibake, decodeHtmlEntities, stripInvisibleAndNoiseChars, sanitizeAnswerText, cleanSourceTitle,
  isDismissibleInformationalDialog, dismissInformationalDialogs,
  selectVerificationEvidence, collectVerificationEvidenceInPage, readVerificationEvidence,
  createStabilityDetector, decideLoginState,
};
