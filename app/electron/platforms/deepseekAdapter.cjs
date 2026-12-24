/**
 * DeepSeek（chat.deepseek.com）适配器
 *
 * 页面特征：聊天页为单列 Markdown；回答正文在 .ds-markdown 容器内，流式时
 * 有“停止生成”按钮。DeepSeek 默认不开联网，但开启后会在回答下方给出
 * “N 个网页”来源卡片。
 */
const { createChatAdapter } = require('./chatAdapterFactory.cjs');

const PLATFORM_HOST_RE = /(^|\.)deepseek\.com$/i;
const SOURCE_TRIGGER_RE = /(?:已)?(?:搜索|参考|找到)\s*(?:\d+\s*)?(?:个|篇|条)?\s*(?:网页|结果|资料|来源)|(\d+)\s*(?:个)?网页/i;

const CHROME_LINE_RE = /^\s*(?:DeepSeek|深度求索|新对话|新建对话|开启新对话|对话|历史记录|最近|登录|注册|下载 App|下载客户端|我的|设置|删除|重命名|导出|分享|复制|重新生成|停止生成|继续生成|联网搜索|深度思考|上传附件|文件|语音输入|你可能想问|相关推荐|内容由 AI 生成.*|.*仅供参考.*|.*请仔细甄别.*)\s*$/i;

const ENTRY_RE = SOURCE_TRIGGER_RE;
const ANSWER_END_RE = /^\s*(?:重新生成|复制|分享|你可能想问|相关推荐)\s*$/i;

const ANSWER_CONTENT_SELECTORS = [
  '.ds-markdown',
  '[class*="ds-markdown" i]',
  '[data-testid*="answer" i]',
  '[class*="answer-content" i]',
];

const DEEPSEEK_ANSWER_IGNORE_SELECTORS = [
  '.ds-markdown-cite',
  '[data-citation-group]',
];

const MESSAGE_ROOT_SELECTORS = [
  '[class*="ds-message" i]',
  '[data-testid*="message" i]',
  '[class*="message" i]',
  '[class*="chat-item" i]',
  '._4f9bf79',
];

const buildDeepseekAdapter = createChatAdapter({
  platform: 'deepseek',
  platformHostRe: PLATFORM_HOST_RE,
  loginBtnSelector: '[class*="login" i] button, button[class*="login" i], a[href*="sign_in"]',
  loginWallRe: /注册登录即代表|忘记密码|使用\s*(?:Google|Apple)\s*账号登录/,
  loginIndicatorRe: /^(?:登录|立即登录|Log in|Sign in)$/,
  loginIndicatorSelectors: 'button, [role="button"], a[href*="sign_in"], [class*="login" i]',
  chromeLineRe: CHROME_LINE_RE,
  entryRe: ENTRY_RE,
  answerEndRe: ANSWER_END_RE,
  answerContentSelectors: ANSWER_CONTENT_SELECTORS,
  answerIgnoreSelectors: DEEPSEEK_ANSWER_IGNORE_SELECTORS,
  messageRootSelectors: MESSAGE_ROOT_SELECTORS,
  sourceTriggerRe: SOURCE_TRIGGER_RE,
  suggestionRe: /推荐|相关推荐|你可能想问|suggest|recommend|related/i,
});

module.exports = { buildDeepseekAdapter, DEEPSEEK_HOST_RE: PLATFORM_HOST_RE };
