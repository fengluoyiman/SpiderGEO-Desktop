/**
 * 多模型配置（纯函数，可测试）
 *
 * 数据结构：
 *   settings.llms = [{ id, name, baseUrl, model, apiKey, apiKeyEnc }]
 *   settings.activeLlmId = 默认模型 id（节点未指定模型时使用）
 *   settings.llm = 默认模型的镜像（兼容旧版单模型代码与主进程调用）
 */

export const LLM_PROVIDERS = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: 'Kimi（月之暗面）', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { name: '自定义（OpenAI 兼容）', baseUrl: '', model: '' },
];

const text = value => (typeof value === 'string' ? value : String(value ?? ''));

const trimUrl = value => text(value).trim().replace(/\/+$/, '').toLowerCase();

/** 按 API 地址匹配内置服务商，自定义地址返回 null */
export function providerPreset(baseUrl) {
  const url = trimUrl(baseUrl);
  if (!url) return null;
  return LLM_PROVIDERS.find(p => p.baseUrl && trimUrl(p.baseUrl) === url) || null;
}

export function defaultLlmName(profile = {}) {
  const preset = providerPreset(profile.baseUrl);
  if (preset) return preset.name;
  return text(profile.model).trim() || '自定义模型';
}

export function createLlmProfile(partial = {}) {
  const baseUrl = text(partial.baseUrl).trim();
  const model = text(partial.model).trim();
  return {
    id: text(partial.id).trim() || `llm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: text(partial.name).trim() || defaultLlmName({ baseUrl, model }),
    baseUrl,
    model,
    apiKey: text(partial.apiKey),
    apiKeyEnc: text(partial.apiKeyEnc),
  };
}

function normalizeProfile(profile = {}, index = 0, usedIds = new Set()) {
  const normalized = createLlmProfile(profile);
  if (usedIds.has(normalized.id)) normalized.id = `${normalized.id}-${index + 1}`;
  usedIds.add(normalized.id);
  return normalized;
}

/** settings.llm 镜像：主进程与旧代码只读取这四个字段 */
export function mirrorProfile(profile) {
  return {
    baseUrl: text(profile?.baseUrl).trim(),
    model: text(profile?.model).trim(),
    apiKey: text(profile?.apiKey),
    apiKeyEnc: text(profile?.apiKeyEnc),
  };
}

/**
 * 归一化设置：迁移旧版单模型 settings.llm → settings.llms，并保证默认模型有效。
 * 返回 { llms, activeLlmId, llm }，不修改入参。
 */
export function normalizeLlmSettings(settings = {}) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const usedIds = new Set();
  let llms = (Array.isArray(source.llms) ? source.llms : [])
    .filter(profile => profile && typeof profile === 'object')
    .map((profile, index) => normalizeProfile(profile, index, usedIds));

  if (!llms.length) {
    const legacy = source.llm && typeof source.llm === 'object' ? source.llm : {};
    llms = [createLlmProfile({
      id: 'llm-default',
      baseUrl: text(legacy.baseUrl).trim() || 'https://api.deepseek.com/v1',
      model: text(legacy.model).trim() || 'deepseek-chat',
      apiKey: legacy.apiKey,
      apiKeyEnc: legacy.apiKeyEnc,
    })];
  }

  const requestedActive = text(source.activeLlmId).trim();
  const activeLlmId = llms.some(profile => profile.id === requestedActive) ? requestedActive : llms[0].id;
  return { llms, activeLlmId, llm: mirrorProfile(llms.find(profile => profile.id === activeLlmId)) };
}

/** 让 settings.llm / activeLlmId 与 llms 保持一致（原地修改，用于 store 副本） */
export function syncActiveLlm(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const llms = Array.isArray(settings.llms) ? settings.llms.filter(Boolean) : [];
  if (!llms.length) return settings;
  const active = llms.find(profile => profile.id === settings.activeLlmId) || llms[0];
  settings.activeLlmId = active.id;
  settings.llm = mirrorProfile(active);
  return settings;
}

/** 节点选择的模型 id → 实际生效模型 id（无效值回退到默认模型） */
export function resolveLlmId(llms, activeLlmId, nodeLlmId) {
  const list = Array.isArray(llms) ? llms.filter(Boolean) : [];
  const nodeId = text(nodeLlmId).trim();
  if (nodeId && list.some(profile => profile.id === nodeId)) return nodeId;
  const activeId = text(activeLlmId).trim();
  if (activeId && list.some(profile => profile.id === activeId)) return activeId;
  return list[0]?.id || '';
}

/** 解析节点最终使用的模型配置 */
export function llmProfileFor(settings, nodeLlmId) {
  const llms = Array.isArray(settings?.llms) ? settings.llms.filter(Boolean) : [];
  const id = resolveLlmId(llms, settings?.activeLlmId, nodeLlmId);
  return { id, profile: llms.find(profile => profile.id === id) || null };
}

export function llmHasKey(profile) {
  return Boolean(profile && (profile.apiKey || profile.apiKeyEnc));
}
