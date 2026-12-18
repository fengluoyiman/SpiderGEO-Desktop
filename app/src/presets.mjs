import { SYSTEM_RULES, importRules } from './rules.mjs';

export const PRESET_KINDS = ['text', 'image', 'export'];
export const DEFAULT_IMAGE_PRESET_ID = 'system-image-brand';

function combineImagePrompts(instruction, rule) {
  return `图片生成指令\n${instruction}\n\n辅助要求\n${rule}\n\n图片生成指令中的文字、主体和版式要求优先，辅助要求补充其余部分。`;
}

const imageRule = id => SYSTEM_RULES.find(rule => rule.id === id)?.content || '';

export const SYSTEM_PRESETS = [
  { id: 'system-text-geo', kind: 'text', system: true, name: 'GEO 标准文章', description: '结合品牌信源，按 GEO 规范生成结构化文章。', prompt: '请确保结构清晰，优先使用可核验的品牌信源，不要虚构事实。' },
  {
    id: DEFAULT_IMAGE_PRESET_ID, kind: 'image', role: 'material', system: true,
    name: '品牌配图', description: '生成主体清晰、风格统一的品牌配图。',
    prompt: combineImagePrompts('画面简洁、主体突出、适合内容平台发布，避免生成文字和水印。', imageRule('rule-image-brand-editorial')),
    legacyPresetId: DEFAULT_IMAGE_PRESET_ID, legacyRuleId: 'rule-image-brand-editorial',
  },
  {
    id: 'system-image-douyin', kind: 'image', role: 'material', system: true,
    name: '抖音图文卡片',
    description: '按上游逐页脚本制作清晰可读、风格统一的图文卡片。',
    prompt: `制作适合抖音轮播发布的图文卡片，每次仅完成当前页。
采用上游当前页的标题、正文和画面建议，标题和正文需要准确呈现在图片中。
封面突出主题与主标题，内容页保持一个重点，字号清晰、层级明确、留白充分。
整组使用统一配色、字体和版式节奏。用户指定的视觉风格与参考图要求优先。
产品和案例画面依据提供的素材，指定文字逐字准确呈现。`,
  },
  {
    id: 'system-image-reference', kind: 'image', role: 'reference', system: true,
    name: '参考图一致性', description: '参考图片的构图、光线和配色，制作当前主题的画面。',
    prompt: imageRule('rule-image-reference'),
    legacyPresetId: '', legacyRuleId: 'rule-image-reference',
  },
  { id: 'system-export-pdf', kind: 'export', system: true, name: '标准 PDF', description: '文章导出为标准 PDF。', format: 'pdf', ratio: '1:1' },
];

export function applyPresetTemplate(template, variables = {}) {
  return String(template || '').replace(/\{([a-zA-Z][\w]*)\}/g, (match, key) => variables[key] == null ? match : String(variables[key])).trim();
}

export function normalizePreset(value) {
  if (!value || typeof value !== 'object' || !PRESET_KINDS.includes(value.kind) || typeof value.name !== 'string' || !value.name.trim()) return null;
  return {
    id: String(value.id || `preset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    kind: value.kind,
    name: value.name.trim().slice(0, 80),
    description: String(value.description || '').slice(0, 300),
    prompt: String(value.prompt || '').slice(0, value.kind === 'image' ? 24000 : 10000),
    role: value.kind === 'image' && value.role === 'reference' ? 'reference' : 'material',
    format: value.format === 'pdf' || value.format === 'img' || value.format === 'md' ? value.format : undefined,
    ratio: ['1:1', '16:9', '9:16', '3:4'].includes(value.ratio) ? value.ratio : undefined,
    system: Boolean(value.system),
    legacyPresetId: String(value.legacyPresetId || ''),
    legacyRuleId: String(value.legacyRuleId || ''),
  };
}

export function importPresets(value, existing = []) {
  const packaged = [
    ...(Array.isArray(value?.presets) ? value.presets : []),
    ...(Array.isArray(value?.rules) ? value.rules : []),
  ];
  const list = Array.isArray(value) ? value : packaged.length ? packaged : [value];
  const usedIds = new Set(existing.map(preset => preset.id));
  return list.map(item => {
    const converted = item?.scope === 'image' || item?.scope === 'all'
      ? { ...item, kind: 'image', prompt: item.content || item.prompt }
      : item;
    return normalizePreset(converted && { ...converted, legacyPresetId: '', legacyRuleId: '' });
  }).filter(Boolean).map(preset => {
    const item = usedIds.has(preset.id) ? { ...copyPreset(preset), name: preset.name } : preset;
    usedIds.add(item.id);
    return item;
  });
}

export function copyPreset(preset) {
  if (!preset) return null;
  return normalizePreset({
    ...preset, id: '', name: `${preset.name}（副本）`, system: false, legacyPresetId: '', legacyRuleId: '',
  });
}

/** 将旧图片准则与实际使用的预设组合转换为单一图片方案。 */
export function buildImagePresets({ presets = [], rules = [], legacyPairs = [] } = {}) {
  const result = SYSTEM_PRESETS.map(normalizePreset);
  const savedPresets = Array.isArray(presets) ? presets : [];
  for (const item of savedPresets.map(normalizePreset).filter(Boolean)) {
    if (!item.system && !result.some(preset => preset.id === item.id)) result.push(item);
  }
  const imageRules = [...SYSTEM_RULES, ...importRules(rules).filter(rule => !rule.system)]
    .filter(rule => rule.scope === 'image' || rule.scope === 'all');
  const addLegacy = item => {
    if (result.some(preset => preset.kind === 'image'
      && preset.legacyPresetId === item.legacyPresetId && preset.legacyRuleId === item.legacyRuleId)) return;
    let id = item.id;
    let suffix = 2;
    while (result.some(preset => preset.id === id)) id = `${item.id}-${suffix++}`;
    result.push(normalizePreset({ ...item, id, kind: 'image', system: false }));
  };
  for (const rule of imageRules) {
    if (rule.id === 'rule-image-brand-editorial' || rule.id === 'rule-image-reference') continue;
    addLegacy({
      id: `image-rule-${encodeURIComponent(rule.id)}`, name: rule.name, description: rule.description,
      prompt: rule.content, legacyPresetId: '', legacyRuleId: rule.id,
    });
  }
  for (const pair of legacyPairs) {
    if (!pair?.presetId || !pair.ruleId) continue;
    const preset = result.find(item => item.kind === 'image' && item.id === pair.presetId);
    const rule = imageRules.find(item => item.id === pair.ruleId);
    if (!preset || !rule) continue;
    const original = savedPresets.find(item => item?.id === pair.presetId && item.kind === 'image');
    addLegacy({
      id: `image-combined-${encodeURIComponent(preset.id)}-${encodeURIComponent(rule.id)}`,
      name: `${preset.name} · ${rule.name}`,
      description: '由原图片预设和图片准则合并，可直接编辑整份提示词。',
      prompt: combineImagePrompts(original?.prompt || preset.prompt, rule.content),
      legacyPresetId: preset.id, legacyRuleId: rule.id,
    });
  }
  return result;
}

export function findImagePreset(presets, presetId = '', ruleId = '') {
  if (ruleId) {
    const combined = presets.find(item => item.kind === 'image'
      && item.legacyPresetId === presetId && item.legacyRuleId === ruleId);
    if (combined) return combined;
    if (!presetId && ruleId === 'rule-image-brand-editorial') {
      return presets.find(item => item.id === DEFAULT_IMAGE_PRESET_ID);
    }
  }
  return presets.find(item => item.kind === 'image' && item.id === presetId)
    || (ruleId && presets.find(item => item.kind === 'image' && !item.legacyPresetId && item.legacyRuleId === ruleId))
    || presets.find(item => item.id === DEFAULT_IMAGE_PRESET_ID);
}

export function selectedImagePreset({ presets = [], rules = [], presetId = '', ruleId = '' } = {}) {
  return findImagePreset(buildImagePresets({ presets, rules, legacyPairs: [{ presetId, ruleId }] }), presetId, ruleId);
}

export function migrateImagePresetSelections(workflow, { presets = [], rules = [] } = {}) {
  if (!Array.isArray(workflow?.nodes)) return workflow;
  const catalog = buildImagePresets({
    presets, rules, legacyPairs: workflow.nodes.filter(node => node?.type === 'img').map(node => node.data || {}),
  });
  const knownRules = new Set([...SYSTEM_RULES, ...importRules(rules)].map(rule => rule.id));
  return {
    ...workflow,
    nodes: workflow.nodes.map(node => {
      if (node?.type !== 'img') return node;
      const data = node.data || {};
      if (data.presetId && !catalog.some(item => item.id === data.presetId)) return node;
      if (data.ruleId && !knownRules.has(data.ruleId)) return node;
      const preset = findImagePreset(catalog, data.presetId, data.ruleId);
      if (data.presetId === preset.id && !data.ruleId) return node;
      return { ...node, data: { ...data, presetId: preset.id, ruleId: '' } };
    }),
  };
}
