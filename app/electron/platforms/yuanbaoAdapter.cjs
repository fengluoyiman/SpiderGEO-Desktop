/**
 * 腾讯元宝（yuanbao.tencent.com）适配器
 *
 * 页面特征：左侧会话列表 + 右侧回答区；回答正文在 .hyc-content-md / agent-chat__bubble
 * 系列容器内；顶部有“已搜索 N 个网页”的来源入口，点开后是卡片列表。
 * 未登录时页面上有“登录”按钮，登录态可由输入框可用性判断。
 */
const { createChatAdapter } = require('./chatAdapterFactory.cjs');

/* 只过滤元宝聊天站；腾讯新闻、腾讯云等是回答可引用的外部信源。 */
const PLATFORM_HOST_RE = /(^|\.)yuanbao\.tencent\.com$/i;
const SOURCE_TRIGGER_RE = /(?:已)?(?:搜索|查阅|参考)\s*(?:\d+\s*)?(?:个|篇|条)?\s*(?:网页|资料|来源|结果)|参考\s*\d+\s*(?:篇|条|个)/i;

const CHROME_LINE_RE = /^\s*(?:腾讯元宝|元宝|Hi,\s*我是元宝|今天能帮你做什么？?|聊天、写作、搜索都在行.*|下载元宝电脑版.*|智能联网.*|无需手动切换|我知道了|新对话|新建对话|对话|历史对话|最近|登录|注册|下载|下载客户端|前往下载中心|安装电脑版|腾讯元宝 App|打开 App|我的|设置|帮助|反馈|更多|收起|展开|复制|分享|重新生成|停止生成|取消|发送|换一换|你可能还想问|相关推荐|猜你想问|已深度思考.*|内容由\s*AI\s*生成.*|.*仅供参考.*)\s*$/i;

const ENTRY_RE = SOURCE_TRIGGER_RE;
const ANSWER_END_RE = /^\s*(?:重新生成|复制|分享|赞|踩|你可能还想问|相关推荐|猜你想问)\s*$/i;

const ANSWER_CONTENT_SELECTORS = [
  '.hyc-content-md',
  '.hyc-common-markdown',
  '[class*="hyc-content-text" i]',
  '[class*="markdown-body" i]',
];

const MESSAGE_ROOT_SELECTORS = [
  '[class*="agent-chat__bubble" i]',
  '[class*="agent-chat__list__item" i]',
  '[class*="chat-item" i]',
  '[class*="message" i]',
];

const buildYuanbaoAdapter = createChatAdapter({
  platform: 'yuanbao',
  displayName: '腾讯元宝',
  platformHostRe: PLATFORM_HOST_RE,
  loginBtnSelector: '.agent-dialogue__tool__login, button[class*="login" i], [class*="login" i] button',
  loginWallRe: /微信登录|请使用微信扫描二维码登录|手机号登录|QQ登录|扫码默认已阅读/,
  chromeLineRe: CHROME_LINE_RE,
  entryRe: ENTRY_RE,
  answerEndRe: ANSWER_END_RE,
  answerContentSelectors: ANSWER_CONTENT_SELECTORS,
  messageRootSelectors: MESSAGE_ROOT_SELECTORS,
  sourceTriggerRe: SOURCE_TRIGGER_RE,
  suggestionRe: /推荐|猜你想问|可能还想问|suggest|recommend|related/i,
});

module.exports = { buildYuanbaoAdapter, YUANBAO_HOST_RE: PLATFORM_HOST_RE };
