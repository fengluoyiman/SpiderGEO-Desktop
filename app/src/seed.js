/** 初始数据与工厂函数 */
import { DEFAULT_CONTENT_PROFILE_ID } from './contentProfiles.mjs';
import { DEFAULT_IMAGE_PRESET_ID } from './presets.mjs';

export const PALETTE = ['#534AB7', '#0F6E56', '#185FA5', '#993C1D', '#993556', '#534AB7'];

export function uid(prefix = 'n') {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}

export function newBrand(name, index = 0) {
  return {
    id: uid('b'),
    name: name || '未命名品牌',
    createdAt: new Date().toISOString(),
    color: PALETTE[index % PALETTE.length],
    systemPrompt: '',
    kb: [],
    assets: [],
    outputDir: '',
  };
}

export function imageNodeData(options = {}) {
  return {
    prompt: '', ratio: '1:1', count: 1, images: [], imageSources: [], state: 'idle',
    assetId: '', assetPath: '', referencePath: '', assetRole: 'material',
    ...options,
    presetId: options.presetId || DEFAULT_IMAGE_PRESET_ID,
  };
}

export function migrateWorkflow(workflow) {
  const source = workflow || {};
  const nodes = Array.isArray(source.nodes) ? source.nodes.map(node => {
    if (!node) return node;
    const interrupted = ['running', 'extracting'].includes(node.data?.state);
    if (interrupted || node.data?.referenceAnalysisState === 'running') {
      const error = '上次任务未完成，请重新运行';
      node = { ...node, data: { ...node.data,
        ...(interrupted ? { state: 'error', error, stageText: '', imageProgress: null, progress: null } : {}),
        ...(node.data.referenceAnalysisState === 'running' ? { referenceAnalysisState: 'error', referenceAnalysisError: error } : {}),
      } };
    }
    if (node.type === 'merge') {
      const oldData = node.data || {};
      const oldProfileId = oldData.profileId || (oldData.presetId && oldData.ruleId ? `legacy-profile-${oldData.presetId}-${oldData.ruleId}` : oldData.presetId ? `legacy-profile-preset-${oldData.presetId}` : oldData.ruleId ? `legacy-profile-rule-${oldData.ruleId}` : 'profile-text-geo-qa');
      return {
        ...node,
        type: 'gen',
        data: {
          topic: '', words: 800, count: 1, format: 'Markdown',
          state: 'idle', result: '', profileId: oldProfileId,
          ...oldData,
          profileId: oldProfileId,
        },
      };
    }
    if (node.type === 'gen' && !node.data?.profileId) {
      const data = node.data || {};
      const profileId = data.presetId && data.ruleId ? `legacy-profile-${data.presetId}-${data.ruleId}` : data.presetId ? `legacy-profile-preset-${data.presetId}` : data.ruleId ? `legacy-profile-rule-${data.ruleId}` : 'profile-text-geo-qa';
      return { ...node, data: { ...data, profileId } };
    }
    if (node.type === 'img') {
      const data = node.data || {};
      const legacyPath = data.referencePath || '';
      const assetPath = data.assetPath || legacyPath;
      const imageSources = Array.isArray(data.imageSources) && data.imageSources.length
        ? data.imageSources
        : (assetPath ? [{ path: assetPath, assetId: data.assetId || '', name: '图片素材', role: data.assetRole || (data.assetId ? 'material' : 'reference') }] : []);
      if (!data.assetRole || (legacyPath && !data.assetPath) || (!Array.isArray(data.imageSources) && imageSources.length)) {
        return {
          ...node,
          data: {
            ...data,
            assetPath,
            assetRole: data.assetRole || (data.assetId ? 'material' : 'reference'),
            imageSources,
          },
        };
      }
    }
    return node;
  }) : [];
  return { ...source, nodes, edges: Array.isArray(source.edges) ? source.edges : [] };
}

/** 新品牌 / 首次启动的示例工作流：知识库 → 生成 ← 文本 */
export function seedWorkflow() {
  const kb = uid(), tx = uid(), gen = uid();
  return {
    nodes: [
      { id: kb, type: 'kb', position: { x: 40, y: 80 }, data: {} },
      {
        id: tx, type: 'text', position: { x: 40, y: 360 },
        data: { content: '在这里输入文本，可连接到生成节点作为创作素材或主题依据。' },
      },
      {
        id: gen, type: 'gen', position: { x: 430, y: 120 },
        data: { topic: '', words: 800, count: 1, format: 'Markdown', state: 'idle', result: '', profileId: DEFAULT_CONTENT_PROFILE_ID },
      },
    ],
    edges: [
      { id: uid('e'), source: kb, target: gen },
      { id: uid('e'), source: tx, target: gen },
    ],
  };
}

export function defaultStore() {
  const brand = newBrand('示例品牌', 0);
  const workflow = seedWorkflow();
  const defaultLlm = { id: 'llm-default', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: '', apiKeyEnc: '' };
  return {
    settings: {
      llm: { baseUrl: defaultLlm.baseUrl, apiKey: '', model: defaultLlm.model },
      llms: [defaultLlm],
      activeLlmId: defaultLlm.id,
      image: { provider: 'ark', apiKey: '', apiKeyEnc: '', model: 'doubao-seedream-3-0-t2i', arkUrl: 'https://ark.cn-beijing.volces.com/api/v3/images/generations', localUrl: 'http://127.0.0.1:7860', localApiKey: '', comfyUrl: 'http://127.0.0.1:8188', comfyWorkflow: '' },
      ui: { theme: 'light', outputDir: '' },
    },
    brands: [brand],
    workflows: { [brand.id]: workflow },
    workflowLists: { [brand.id]: [{ id: 'wf-default', name: '默认工作流', createdAt: new Date().toISOString(), ...workflow }] },
    activeWorkflow: { [brand.id]: 'wf-default' },
    activeBrand: brand.id,
  };
}
