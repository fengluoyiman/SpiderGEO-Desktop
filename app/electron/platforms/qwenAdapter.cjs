/**
 * 通义千问（www.qianwen.com）适配器
 *
 * 2026-11 实测：tongyi.com/qianwen 已 302 到 www.qianwen.com，页面标题“千问-阿里 AI 助手”。
 * 输入框是 contenteditable DIV（Tailwind 类名，无 data-testid），发送按钮带 aria-label="发送消息"。
 * 匿名可进入首页（输入框可见），实际提问需登录；登录墙由扫码/登录弹层识别。
 */
const { createChatAdapter } = require('./chatAdapterFactory.cjs');

/* 只过滤千问聊天站点；阿里云文档等仍是回答可引用的外部信源。 */
const PLATFORM_HOST_RE = /(^|\.)(qianwen\.com|tongyi\.com|qwen\.ai)$/i;
const SOURCE_TRIGGER_RE = /(?:已)?(?:搜索|参考|找到|引用)\s*(?:\d+\s*)?(?:个|篇|条)?\s*(?:网页|来源|结果|资料)|\d+\s*条来源/i;

const CHROME_LINE_RE = /^\s*(?:新对话|云空间|千问创作|定时任务|新定时任务|暂无对话|关于千问|Qwen[-－].*|Qwen|API 服务|下载电脑端|下载电脑版|登录|注册|你好，我是千问|向千问提问|快速|千问Go!|工作|AI生视频|PPT创作|AI生图|更多|代码|翻译|AI写作|录音纪要|千问高考|音视频速读|为你推荐|继续使用即表示您同意|用户协议|和|隐私政策|千问\s*[-－].*阿里.*|内容由 AI 生成.*|.*仅供参考.*)\s*$/i;

const ENTRY_RE = SOURCE_TRIGGER_RE;
const QWEN_ANSWER_END_RE = /^\s*(?:重新生成|复制|分享|你可能还想问|相关推荐|猜你想问|为你推荐|要不要(?:用|再|继续).*|要不要.{2,90}[？?]|是否需要.{2,90}[？?]|需要我(?:再|继续|帮|为你).*|想不想(?:了解|继续).*|好的[，,]\s*(?:帮我|讲讲|给我|整理|看看).*)\s*$/i;

const QWEN_ANSWER_CONTENT_SELECTORS = [
  '[class*="answer-common-card" i]',
  '[class*="qk-markdown" i]',
  '[class*="markdown" i]',
  '[class*="qwen-markdown" i]',
  '[class*="message-content" i]',
  '[class*="bubble" i] [class*="content" i]',
];
const QWEN_ANSWER_IGNORE_SELECTORS = ['[class*="options-item" i]'];
const QWEN_ANSWER_STREAMING_SELECTORS = ['[class*="qk-markdown" i]'];
const QWEN_ANSWER_COMPLETE_RE = /qk-markdown-complete/i;

const MESSAGE_ROOT_SELECTORS = [
  '[class*="message" i]',
  '[class*="chat-item" i]',
  '[class*="bubble" i]',
  '[class*="conversation-item" i]',
];

const LOGIN_WALL_RE = /扫码登录|手机号登录|请登录|登录后|登录即|微信登录|登录以继续|登录千问/i;

const buildQwenAdapter = createChatAdapter({
  platform: 'qwen',
  displayName: '通义千问',
  platformHostRe: PLATFORM_HOST_RE,
  loginBtnSelector: '',
  loginWallRe: LOGIN_WALL_RE,
  /* 游客首页显示登录按钮，也覆盖滚动改版后使用链接或普通容器的入口。 */
  loginIndicatorRe: /^(?:登录|登录\s*\/\s*注册|注册\s*\/\s*登录)$/,
  loginIndicatorSelectors: 'button, [role="button"], a, [class*="login" i]',
  chromeLineRe: CHROME_LINE_RE,
  entryRe: ENTRY_RE,
  answerEndRe: QWEN_ANSWER_END_RE,
  answerContentSelectors: QWEN_ANSWER_CONTENT_SELECTORS,
  answerIgnoreSelectors: QWEN_ANSWER_IGNORE_SELECTORS,
  answerStreamingSelectors: QWEN_ANSWER_STREAMING_SELECTORS,
  answerCompleteRe: QWEN_ANSWER_COMPLETE_RE,
  messageRootSelectors: MESSAGE_ROOT_SELECTORS,
  sourceTriggerRe: SOURCE_TRIGGER_RE,
  suggestionRe: /推荐|相关推荐|你可能还想问|猜你想问|为你推荐|suggest|recommend|related/i,
});

module.exports = {
  buildQwenAdapter,
  QWEN_HOST_RE: PLATFORM_HOST_RE,
  QWEN_ANSWER_END_RE,
  QWEN_ANSWER_CONTENT_SELECTORS,
  QWEN_ANSWER_IGNORE_SELECTORS,
  QWEN_ANSWER_STREAMING_SELECTORS,
  QWEN_ANSWER_COMPLETE_RE,
};
