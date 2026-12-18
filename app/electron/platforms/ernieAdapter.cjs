/**
 * 文心一言 / 百度文心（wenxin.baidu.com）适配器
 *
 * 2026-11 实测：yiyan.baidu.com 已 302 到 wenxin.baidu.com，标题“百度文心助手”。
 * 输入框是 textarea.ci-textarea，正文容器带 cos-* / _chat-* 前缀的 CSS Modules 类名。
 * 匿名可浏览首页，提问需登录百度账号。
 */
const { createChatAdapter } = require('./chatAdapterFactory.cjs');

/* 只把文心聊天站点视为平台内部：
 * 百度百科 / 百度知道 / 百家号等都是回答真正引用的外部信源，不能一并过滤。 */
const PLATFORM_HOST_RE = /(^|\.)(wenxin\.baidu\.com|yiyan\.baidu\.com)$/i;
const SOURCE_TRIGGER_RE = /(?:参考|引用|搜索|找到)\s*(?:\d+\s*)?(?:篇|个|条)?\s*(?:资料|网页|来源|结果)|参考资料|\d+\s*篇资料/i;

const CHROME_LINE_RE = /^\s*(?:百度文心助手|文心助手|文心一言|文心|新对话|新任务|定时任务|技能广场|知识库|收藏夹|对话历史|登录同步历史对话|请登录|百度首页|更多|登录|注册|对话|任务|图片生成|帮我写作|PPT生成|内容由AI生成.*|.*仅供参考.*|.*京ICP.*|《用户协议》|用户协议|隐私政策|早上好.*|热点：.*|生成一张.*|常见生僻字.*|生成一段.*)\s*$/i;

const ENTRY_RE = SOURCE_TRIGGER_RE;
const ANSWER_END_RE = /^\s*(?:重新生成|复制|分享|你可能还想问|相关推荐|猜你想问)\s*$/i;

const ERNIE_ANSWER_CONTENT_SELECTORS = [
  '[class*="cosd-markdown" i]',
  '[class*="markdown-pc" i]',
  '[class*="ai-markdown" i]',
  '[class*="answer-content" i]',
  '[class*="chat-answer" i]',
  '[class*="message-content" i]',
];

const ERNIE_ANSWER_IGNORE_SELECTORS = [
  '.cosd-markdown-research-icon',
  '[class*="research-icon" i]',
];

const MESSAGE_ROOT_SELECTORS = [
  '[class*="ai-entry-block" i]',
  '[class*="chat-message" i]',
  '[class*="cos-message" i]',
  '[class*="message" i]',
  '[class*="chat-item" i]',
  '[class*="bubble" i]',
];

const LOGIN_WALL_RE = /请登录|登录同步历史对话|扫码登录|手机号登录|百度账号登录|登录后/;

const buildErnieAdapter = createChatAdapter({
  platform: 'ernie',
  displayName: '文心一言',
  platformHostRe: PLATFORM_HOST_RE,
  loginBtnSelector: '',
  loginWallRe: LOGIN_WALL_RE,
  loginIndicatorRe: /^(?:请登录|登录|注册|登录同步历史对话)$/,
  loginIndicatorSelectors: 'button, [role="button"], a, [class*="login" i], [class*="unlogin" i]',
  chromeLineRe: CHROME_LINE_RE,
  entryRe: ENTRY_RE,
  answerEndRe: ANSWER_END_RE,
  answerContentSelectors: ERNIE_ANSWER_CONTENT_SELECTORS,
  answerIgnoreSelectors: ERNIE_ANSWER_IGNORE_SELECTORS,
  messageRootSelectors: MESSAGE_ROOT_SELECTORS,
  sourceTriggerRe: SOURCE_TRIGGER_RE,
  suggestionRe: /推荐|相关推荐|你可能还想问|猜你想问|热点|建议|suggest|recommend|related/i,
});

module.exports = {
  buildErnieAdapter,
  ERNIE_HOST_RE: PLATFORM_HOST_RE,
  ERNIE_ANSWER_CONTENT_SELECTORS,
};
