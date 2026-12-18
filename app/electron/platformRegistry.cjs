/**
 * 检测平台注册表
 *
 * 一处定义各 AI 平台的：显示名、首页、登录等待域名、适配器工厂、网络层配置。
 * detectDriver / detectBiz / CLI 全部从这里取，新增平台只改这个文件。
 */
const { createDoubaoAdapter } = require('./platforms/doubaoAdapter.cjs');
const { buildYuanbaoAdapter, YUANBAO_HOST_RE } = require('./platforms/yuanbaoAdapter.cjs');
const { buildDeepseekAdapter, DEEPSEEK_HOST_RE } = require('./platforms/deepseekAdapter.cjs');
const { buildQwenAdapter, QWEN_HOST_RE } = require('./platforms/qwenAdapter.cjs');
const { buildErnieAdapter, ERNIE_HOST_RE } = require('./platforms/ernieAdapter.cjs');
const { createNetworkCapture } = require('./chatNetwork.cjs');
const { createDoubaoNetworkCapture, resolveCitationUrls: resolveDoubaoCitationUrls } = require('./doubaoNetwork.cjs');

/** 平台级资源域名（图片/音视频/CDN），引用采集时过滤 */
const COMMON_ASSET_HOST_RE = /(?:byteimg\.com|bytednsdoc\.com|douyinpic\.com|douyinvod\.com|pstatp\.com|gtimg\.com|qpic\.cn|qlogo\.cn|aliyuncs\.com|alicdn\.com|bdimg\.com|bdstatic\.com|baidu\.com\.bdstatic\.com|hdslb\.com|bilivideo\.com|qq\.com\.gtimg\.cn|w3\.org|gstatic\.com|googleapis\.com)$/i;

/** 通用网络层工厂：返回 ({page}) => capture（与豆包 capture 同接口） */
function genericNetwork(options) {
  const layer = createNetworkCapture(options);
  return ({ page }) => layer.createCapture({ page });
}

const BASE_PLATFORMS = {
  doubao: {
    name: 'doubao',
    displayName: '豆包',
    home: 'https://www.doubao.com/chat/',
    profileName: 'detect-profile',
    buildAdapter: ({ page }) => createDoubaoAdapter({ page }),
    /* 豆包网络层已有结构化搜索引用解析，继续使用专用实现 */
    createNetwork: ({ page }) => {
      const capture = createDoubaoNetworkCapture({ page });
      capture.resolveCitationUrls = items => resolveDoubaoCitationUrls(page, items);
      return capture;
    },
  },
  yuanbao: {
    name: 'yuanbao',
    displayName: '腾讯元宝',
    home: 'https://yuanbao.tencent.com/chat/',
    profileName: 'detect-profile-yuanbao',
    buildAdapter: buildYuanbaoAdapter,
    createNetwork: genericNetwork({
      platform: 'yuanbao', platformHostRe: YUANBAO_HOST_RE, assetHostRe: COMMON_ASSET_HOST_RE,
      pageChromeRe: /腾讯元宝|新对话|历史对话|内容由 AI 生成/,
    }),
  },
  deepseek: {
    name: 'deepseek',
    displayName: 'DeepSeek',
    home: 'https://chat.deepseek.com/',
    profileName: 'detect-profile-deepseek',
    buildAdapter: buildDeepseekAdapter,
    createNetwork: genericNetwork({
      platform: 'deepseek', platformHostRe: DEEPSEEK_HOST_RE, assetHostRe: COMMON_ASSET_HOST_RE,
      pageChromeRe: /DeepSeek|新对话|历史记录/,
    }),
  },
  qwen: {
    name: 'qwen',
    displayName: '通义千问',
    /* 2026-11 实测：tongyi.com/qianwen 已重定向到 www.qianwen.com，直接用新域名避免多一跳。 */
    home: 'https://www.qianwen.com/',
    profileName: 'detect-profile-qwen',
    buildAdapter: buildQwenAdapter,
    createNetwork: genericNetwork({
      platform: 'qwen', platformHostRe: QWEN_HOST_RE, assetHostRe: COMMON_ASSET_HOST_RE,
      pageChromeRe: /千问|通义千问|新对话|为你推荐/,
    }),
  },
  ernie: {
    name: 'ernie',
    displayName: '文心一言',
    /* 2026-11 实测：yiyan.baidu.com 已重定向到 wenxin.baidu.com。 */
    home: 'https://wenxin.baidu.com/',
    profileName: 'detect-profile-ernie',
    buildAdapter: buildErnieAdapter,
    createNetwork: genericNetwork({
      platform: 'ernie', platformHostRe: ERNIE_HOST_RE, assetHostRe: COMMON_ASSET_HOST_RE,
      pageChromeRe: /文心一言|文心助手|新对话|参考资料/,
    }),
  },
};

const PLATFORMS = BASE_PLATFORMS;

function listPlatforms() {
  return Object.values(PLATFORMS).map(item => ({ name: item.name, displayName: item.displayName }));
}

function getPlatform(name) {
  const raw = String(name || '').trim();
  if (!raw) return null;
  const direct = PLATFORMS[raw];
  if (direct) return direct;
  const lowered = raw.toLowerCase();
  return Object.values(PLATFORMS).find(item =>
    item.displayName === raw || String(item.displayName || '').toLowerCase() === lowered) || null;
}

/** 默认平台：保持既有调用不传 platform 时仍走豆包。 */
function resolvePlatform(name) {
  return getPlatform(name) || PLATFORMS.doubao;
}

module.exports = { PLATFORMS, listPlatforms, getPlatform, resolvePlatform, COMMON_ASSET_HOST_RE };
