/**
 * 腾讯元宝（yuanbao.tencent.com）适配器
 *
 * 页面特征：左侧会话列表 + 右侧回答区；回答正文在 .hyc-content-md / agent-chat__bubble
 * 系列容器内；顶部有“已搜索 N 个网页”的来源入口，点开后是卡片列表。
 * 未登录时页面上有“登录”按钮，登录态可由输入框可用性判断。
 */
const { createChatAdapter, citationItemsFromDescriptors } = require('./chatAdapterFactory.cjs');

/* 只过滤元宝聊天站；腾讯新闻、腾讯云等是回答可引用的外部信源。 */
const PLATFORM_HOST_RE = /(^|\.)yuanbao\.tencent\.com$/i;
const SOURCE_TRIGGER_RE = /(?:已)?(?:搜索|查阅|参考)\s*(?:\d+\s*)?(?:个|篇|条)?\s*(?:网页|资料|来源|结果)|参考\s*\d+\s*(?:篇|条|个)/i;

const CHROME_LINE_RE = /^\s*(?:腾讯元宝|元宝|Hi,\s*我是元宝|今天能帮你做什么？?|聊天、写作、搜索都在行.*|下载元宝电脑版.*|智能联网.*|无需手动切换|我知道了|新对话|新建对话|对话|历史对话|最近|登录|注册|下载|下载客户端|前往下载中心|安装电脑版|腾讯元宝 App|打开 App|我的|设置|帮助|反馈|更多|收起|展开|复制|分享|重新生成|停止生成|取消|发送|换一换|你可能还想问|相关推荐|猜你想问|已深度思考.*|内容由\s*AI\s*生成.*|.*仅供参考.*)\s*$/i;

const ENTRY_RE = SOURCE_TRIGGER_RE;
const ANSWER_END_RE = /^\s*(?:重新生成|复制|分享|赞|踩|你可能还想问|相关推荐|猜你想问)\s*$/i;

const ANSWER_CONTENT_SELECTORS = [
  '.hyc-content-md',
  '.hyc-common-markdown',
  '.agent-chat__bubble--ai [class*="hyc-content-text" i]',
  '[class*="markdown-body" i]',
];

const MESSAGE_ROOT_SELECTORS = [
  '[class*="agent-chat__bubble" i]',
  '[class*="agent-chat__list__item" i]',
  '[class*="chat-item" i]',
  '[class*="message" i]',
];

const createYuanbao = createChatAdapter({
  platform: 'yuanbao',
  displayName: '腾讯元宝',
  platformHostRe: PLATFORM_HOST_RE,
  loginBtnSelector: '.agent-dialogue__tool__login, button[class*="login" i], [class*="login" i] button',
  loginWallRe: /微信登录|请使用微信扫描二维码登录|手机号登录|QQ登录|扫码默认已阅读/,
  chromeLineRe: CHROME_LINE_RE,
  entryRe: ENTRY_RE,
  answerEndRe: ANSWER_END_RE,
  answerContentSelectors: ANSWER_CONTENT_SELECTORS,
  answerStreamingSelectors: ['.agent-chat__bubble--ai .hyc-content-md'],
  answerCompleteRe: /\bhyc-content-md-done\b/i,
  messageRootSelectors: MESSAGE_ROOT_SELECTORS,
  sourceTriggerRe: SOURCE_TRIGGER_RE,
  suggestionRe: /推荐|猜你想问|可能还想问|suggest|recommend|related/i,
});

function buildYuanbaoAdapter(options) {
  const adapter = createYuanbao(options);
  const loginWall = adapter.loginWall.bind(adapter);
  adapter.sessionTimeout = () => options.page.evaluate(() => {
    const text = document.body?.innerText || '';
    return !document.querySelector('.agent-chat__bubble--ai')
      && /获取登录态超时[，,]请刷新后重试/.test(text) && /(?:^|\n)\s*刷新\s*(?:\n|$)/.test(text);
  }).catch(() => false);
  adapter.loginWall = async () => await loginWall() || await adapter.sessionTimeout() ||
    options.page.evaluate(() => !document.querySelector('.agent-chat__bubble--ai')
      && /(?:^|\n)\s*未登录\s*(?:\n|$)/.test(document.body?.innerText || '')).catch(() => false);
  const legacySnapshot = adapter.citationSnapshot.bind(adapter);
  adapter.citationSnapshot = async () => {
    const { page } = options;
    const trigger = page.locator?.('.agent-chat__bubble--ai').last()
      .locator('[class*="ToolbarSearchGuid_searchGuidTool"]').first();
    if (!trigger || !await trigger.isVisible().catch(() => false)) return legacySnapshot();
    const panel = page.locator('.agent-dialogue-references:visible').last();
    if (await panel.count()) {
      await trigger.click({ timeout: 3000 });
      await panel.waitFor({ state: 'hidden', timeout: 3000 });
    }
    await trigger.click({ timeout: 3000 });
    await panel.locator('a[href], [data-url], [data-href]').first().waitFor({ timeout: 5000 });
    const { rawText, cards } = await panel.evaluate(root => ({
      rawText: root.innerText.split('\n')[0],
      cards: [...root.querySelectorAll('a[href], [data-url], [data-href]')].map(el => ({
        url: el.href || el.dataset.url || el.dataset.href,
        title: el.title || el.innerText.split('\n').filter(Boolean)[1] || el.innerText,
        visibleText: el.innerText, visible: el.getClientRects().length > 0,
      })),
    }));
    const items = citationItemsFromDescriptors(cards, { platformHostRe: PLATFORM_HOST_RE });
    return {
      announcedCount: Number(rawText.match(/\d+/)?.[0]) || 0,
      visibleCount: items.length, extractedCount: items.length, expanded: true,
      items, rawText, acquisition: 'expanded-source-panel',
    };
  };
  const generationState = adapter.generationState.bind(adapter);
  adapter.generationState = async () => {
    const state = await generationState();
    // 搜索前的说明段也带 md-done，需等待本条 AI 消息的操作栏。
    const ready = await options.page.evaluate(() => {
      const last = [...document.querySelectorAll('.agent-chat__bubble--ai')].at(-1);
      if (!last) return null;
      return Boolean(last.querySelector('.agent-chat__conv--ai__toolbar .agent-chat__question-toolbar__copy-wrapper, .agent-chat__toolbar [class*="ToolbarCopy"]'));
    }).catch(() => null);
    if (ready === false) return { ...state, generating: true, answerStillStreaming: true };
    return state;
  };
  return adapter;
}

module.exports = { buildYuanbaoAdapter, YUANBAO_HOST_RE: PLATFORM_HOST_RE };
