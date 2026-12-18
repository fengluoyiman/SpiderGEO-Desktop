'use strict';

/**
 * 主进程侧多模型辅助（纯函数，可测试）：
 * - pickLlmProfile：按节点传入的 llmId 解析实际模型，失效时回退默认模型
 * - encryptLlmSettings：保存前逐模型加密 API Key，并同步 settings.llm 镜像
 */

const text = value => (typeof value === 'string' ? value : String(value ?? ''));

function pickLlmProfile(settings, llmId) {
  const list = (Array.isArray(settings?.llms) ? settings.llms : []).filter(profile => profile && typeof profile === 'object');
  const requested = text(llmId).trim();
  const profile = (requested && list.find(item => text(item.id) === requested))
    || list.find(item => text(item.id) === text(settings?.activeLlmId).trim())
    || list[0];
  if (profile) {
    return {
      id: text(profile.id),
      name: text(profile.name),
      baseUrl: text(profile.baseUrl).trim(),
      model: text(profile.model).trim(),
      apiKeyEnc: text(profile.apiKeyEnc),
    };
  }
  /* 旧版单模型设置兼容：settings.llm 直接作为唯一模型 */
  const legacy = (settings && settings.llm) || {};
  return {
    id: '',
    name: text(legacy.model),
    baseUrl: text(legacy.baseUrl).trim(),
    model: text(legacy.model).trim(),
    apiKeyEnc: text(legacy.apiKeyEnc),
  };
}

/**
 * 保存前处理：逐模型加密 apiKey（明文不落盘），空 key 时沿用旧密文，
 * 并把默认模型的字段镜像到 settings.llm 供旧代码/主进程读取。
 * @param {object} settings 待保存的 settings（原地修改）
 * @param {object} previousSettings 磁盘上的旧 settings
 * @param {(plain: string) => string} encKey 加密函数，返回空字符串表示不可用
 */
function encryptLlmSettings(settings, previousSettings, encKey) {
  if (!settings || typeof settings !== 'object') return settings;
  const profiles = (Array.isArray(settings.llms) ? settings.llms : [])
    .filter(profile => profile && typeof profile === 'object');
  const previousProfiles = (Array.isArray(previousSettings?.llms) ? previousSettings.llms : [])
    .filter(profile => profile && typeof profile === 'object');

  for (const profile of profiles) {
    if (profile.apiKey) {
      const encrypted = encKey(profile.apiKey);
      if (!encrypted) throw new Error('系统密钥加密不可用，未保存 API Key');
      profile.apiKeyEnc = encrypted;
    } else if (!profile.apiKeyEnc) {
      profile.apiKeyEnc = text((previousProfiles.find(item => text(item.id) === text(profile.id)) || {}).apiKeyEnc);
    }
    profile.apiKey = '';
  }

  const active = profiles.find(profile => text(profile.id) === text(settings.activeLlmId)) || profiles[0];
  if (active) {
    settings.activeLlmId = active.id;
    settings.llm = {
      baseUrl: text(active.baseUrl),
      model: text(active.model),
      apiKeyEnc: text(active.apiKeyEnc),
      apiKey: '',
    };
  } else if (settings.llm && typeof settings.llm === 'object') {
    const llm = settings.llm;
    if (llm.apiKey) {
      const encrypted = encKey(llm.apiKey);
      if (!encrypted) throw new Error('系统密钥加密不可用，未保存 API Key');
      llm.apiKeyEnc = encrypted;
    } else if (!llm.apiKeyEnc) {
      llm.apiKeyEnc = text(previousSettings?.llm?.apiKeyEnc);
    }
    llm.apiKey = '';
  }
  return settings;
}

module.exports = { pickLlmProfile, encryptLlmSettings };
