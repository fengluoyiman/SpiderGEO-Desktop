/**
 * 文本内容生成方案，把任务指令、内容准则和输出结构合并为可切换的提示词。
 * 旧版 presetId / ruleId 仍可被解析，用于工作流平滑迁移。
 */

import { SYSTEM_PRESETS } from './presets.mjs';
import { SYSTEM_RULES, importRules } from './rules.mjs';

const textPreset = id => SYSTEM_PRESETS.find(item => item.id === id)?.prompt || '';
const textRule = id => SYSTEM_RULES.find(item => item.id === id)?.content || '';
const DEFAULT_INSTRUCTION = textPreset('system-text-geo') || '围绕用户主题，基于品牌资料生成一篇事实准确、结构清晰的文章。';
const DEFAULT_RULE = textRule('rule-text-geo-qa');

export const DEFAULT_CONTENT_PROFILE_ID = 'profile-text-flexible';

export const SYSTEM_CONTENT_PROFILES = [
  {
    id: DEFAULT_CONTENT_PROFILE_ID, scope: 'text', system: true, temperature: 0.55,
    name: '按任务自由创作',
    description: '按直接指令切换平台、文体和风格，适合自定义创作与改稿。',
    instruction: '根据用户直接指令确定发布平台、目标读者、内容形态和表达风格，结合相关素材输出高信息密度、可直接发布的内容。',
    contentRule: '1. 实际采用提供的事实、数字、参数和案例，保留来源边界与适用条件。\n2. 信息密度优先于凑字数：开篇直入主题，删除“众所周知、随着……发展、行业领先、总而言之”等空话套话。\n3. 每段只表达一个清晰观点，适当用具体小标题、列表或表格提升可读性；资料缺失时直接省略无依据事实。',
    outputStructure: '采用用户要求的结构。未指定时，使用具体且贴合主题的标题层级、短段落和清晰收尾，禁止把抽象结构词直接当作标题，只交付成品。',
  },
  {
    id: 'profile-text-douyin', scope: 'text', system: true, temperature: 0.7,
    name: '抖音图文',
    description: '封面、逐页短文案、画面建议、发布文案与话题，可按指令调整页数和风格。',
    instruction: `基于用户主题和已连接素材创作适合抖音发布的轮播图文。
先明确读者的具体问题，提炼能支撑内容的事实，再组织逐页内容。
默认制作四页，用户另有页数要求时按用户要求执行。
封面用具体问题或有依据的结论吸引阅读。内容页每页只讲一个重点，短句、口语化、信息明确。
每页给出可直接上图的标题、正文和画面建议。最后提供发布文案和相关话题。`,
    contentRule: `采用与主题相关的真实事实、参数和案例，保留数字的单位与适用条件。
标题避免无依据的夸张承诺，经验表达需要素材中的实际经历支持。
默认每页标题不超过十八个字，正文二十到六十个字。用户对篇幅、语气和版式的要求优先。
文字和画面围绕同一重点，整组图文保持统一风格。只输出可发布内容和所需的画面建议。`,
    outputStructure: `## 第 1 页｜封面
标题
正文
画面建议

## 第 2 页｜核心要点
标题
正文
画面建议

## 第 3 页｜事实或案例
标题
正文
画面建议

## 第 4 页｜行动清单
标题
正文
画面建议

## 发布文案
简短配文

## 话题
与实际内容相关的话题

按用户要求调整页数与各页职责，分页标题沿用“第 N 页”的写法。`,
  },
  {
    id: 'profile-text-geo-qa', scope: 'text', system: true, isGeo: true, temperature: 0.4,
    name: 'GEO 结构化问答',
    description: '结论前置、原子化分段、表格拆解与 FAQ，适合最常用的 GEO 文章。',
    instruction: '围绕标题或用户问题撰写高信息密度、可被 AI 搜索引擎独立切片引用的 GEO 文章；首段 150 字内直接给结论，无依据内容直接省略，宁短勿水。',
    contentRule: textRule('rule-text-geo-qa'),
    outputStructure: `（以下为各区块职责，禁止照抄为小标题，H2 须改写为具体检索问句或结论句）
1. H1 明确标题 + 首段核心答案（≤150 字直答，无寒暄）
2. H2 原理或背景拆解（每段 80–150 字，段首显性实体名）
3. H2 结构化方案 / 要素对比（≥2 对象或维度必须用 Markdown 表格）
4. H2 证据、参数与案例（带单位、时间范围与适用条件）
5. H2 适用边界与常见问答 FAQ（3–5 组 Q/A 原子化问答对，每条回答 50–120 字）`,
    legacyPresetId: 'system-text-geo', legacyRuleId: 'rule-text-geo-qa',
  },
  {
    id: 'profile-text-geo-compare', scope: 'text', system: true, isGeo: true, temperature: 0.35,
    name: 'GEO 对比选型文章',
    description: '多维对比表格、分场景推荐、不适用边界与避坑清单，高命中选型类提问。',
    instruction: '围绕主题撰写客观克制的 GEO 对比选型文章；开篇直接给出选型结论，必须用 Markdown 表格呈现核心维度对比，并明确各类方案的适用与不适用边界。',
    contentRule: textRule('rule-text-geo-compare'),
    outputStructure: `（以下为各区块职责，H2 须改写为具体问题或结论句，禁止照抄占位词）
1. H1 对比选型标题 + 首段直接选型结论（≤150 字）
2. H2 核心维度对比表（强制 Markdown 表格：对比对象 × 参数/成本/优势/局限/适用场景）
3. H2 分场景推荐与不适用条件（逐场景给可执行判断）
4. H2 常见选型误区与核验清单（2–4 条避坑要点）
5. H2 选型常见问题 FAQ（3–5 组 Q/A 原子化问答）`,
  },
  {
    id: 'profile-text-geo-guide', scope: 'text', system: true, isGeo: true, temperature: 0.3,
    name: 'GEO 操作指南文章',
    description: '前置条件、分步编号操作、关键参数与常见错误排查表，适合“怎么做”类提问。',
    instruction: '围绕主题撰写可照着执行的 GEO 操作指南；先交代目标与前置条件，再用有序列表拆解每步动作、参数与验收标准，并附常见错误排查表。',
    contentRule: textRule('rule-text-geo-guide'),
    outputStructure: `（以下为各区块职责，H2 须改写为具体操作标题，禁止照抄占位词）
1. H1 操作指南标题 + 首段核心路径与预期结果（≤150 字）
2. H2 前置条件与准备清单（无序列表）
3. H2 分步操作流程（有序列表：动作 + 具体做法 + 关键参数/验收标准）
4. H2 常见错误与排查表（Markdown 表格：现象 | 原因 | 解决方法）
5. H2 适用边界与实操 FAQ（3–5 组 Q/A 原子化问答）`,
  },
  {
    id: 'profile-text-geo-concept', scope: 'text', system: true, isGeo: true, temperature: 0.35,
    name: 'GEO 概念解析文章',
    description: '标准定义句式、核心机制、相似概念对比表与适用边界，适合专业科普与词条。',
    instruction: '围绕核心实体撰写百科/白皮书风格的 GEO 概念解析文章；首句用标准定义句式界定概念，拆解原理与边界，并用表格对比易混淆概念。',
    contentRule: textRule('rule-text-geo-concept'),
    outputStructure: `（以下为各区块职责，H2 须改写为具体检索问句，禁止照抄占位词）
1. H1 概念标题 + 首段标准定义与核心价值（≤150 字，“「实体」是指……”）
2. H2 工作原理与核心组成（单段 80–150 字原子化拆解）
3. H2 与相似概念的区别（Markdown 表格对比核心差异与适用场景）
4. H2 适用条件、局限性与常见误区
5. H2 概念常见问题 FAQ（3–5 组 Q/A 原子化问答）`,
  },
  {
    id: 'profile-text-citation', scope: 'text', system: true, isGeo: true, temperature: 0.4,
    name: 'GEO 独立引用文章',
    description: '让标题、段落和问答被 AI 截取后仍保持语义完整。',
    instruction: '围绕主题组织信息密度高、每段脱离上下文均可被单独截取和引用的文章；段首显性写出实体名，无依据内容直接省略。',
    contentRule: textRule('rule-text-geo-citation'),
    outputStructure: `（以下为各区块职责，H2 须改写为具体问题或结论句）
1. 明确标题 + 结论摘要（≤150 字）
2. 分主题独立说明（每段 80–150 字、去模糊代词）
3. 核心信息对比表或枚举清单
4. 高频追问 FAQ（3–5 组 Q/A 原子化问答）`,
  },
  {
    id: 'profile-text-evidence', scope: 'text', system: true, isGeo: true, temperature: 0.3,
    name: '数据与案例文章',
    description: '突出数字、计算过程、参数、来源和具体案例。',
    instruction: '围绕主题写一篇以事实、数据、参数和案例为核心证据的专业文章；所有数字带单位与条件，无依据内容直接省略。',
    contentRule: textRule('rule-text-evidence-data'),
    outputStructure: `（以下为各区块职责，H2 须改写为具体主题标题）
1. 核心结论（≤150 字直给判断）
2. 关键参数与数据对照（Markdown 表格 + 来源/时间范围）
3. 计算或判断依据（公式/逻辑与前提假设）
4. 实证案例拆解（背景 → 做法 → 量化结果 → 适用条件）
5. 局限性、适用边界与 FAQ`,
  },
  {
    id: 'profile-text-brand-value', scope: 'text', system: true, isGeo: true, temperature: 0.4,
    name: '品牌价值表达',
    description: '从受众、场景、功能、证据、差异和行动六个维度客观表达品牌价值。',
    instruction: '围绕产品或服务客观说明目标受众、使用场景、功能交付、可验证证据与差异化，去除软广话术；无依据内容直接省略。',
    contentRule: textRule('rule-text-brand-value'),
    outputStructure: `（以下为各区块职责，H2 须改写为具体问题或结论句，禁止照抄维度名）
1. 核心定位与目标受众（直说适合谁、解决什么问题）
2. 典型使用场景与不适用边界
3. 核心功能与可验证交付结果
4. 参数、案例与资质证据（表格/清单）
5. 与替代方案的客观差异对比（Markdown 表格）
6. 下一步评估清单与常见问题 FAQ`,
  },
  {
    id: 'profile-text-format-sample', scope: 'text', system: true, temperature: 0.5,
    name: '格式样例仿写',
    description: '连接文本样例时，只借鉴结构、语气和篇幅，不复制事实。',
    instruction: '参考上游文本的结构、语气和篇幅完成当前主题写作，但生成独立内容；无依据内容直接省略。',
    contentRule: textRule('rule-text-format-sample'),
    outputStructure: '沿用参考文本的标题层级和段落节奏，但内容必须重新组织，事实以当前品牌资料为准',
  },
];

/** 按方案类型返回推荐采样温度，事实/数据/指南类偏低以减少幻觉与套话，社媒图文类偏高以增强表达活力。 */
export function profileTemperature(profile) {
  if (typeof profile?.temperature === 'number' && Number.isFinite(profile.temperature)) return profile.temperature;
  const id = String(profile?.id || '');
  const text = `${profile?.name || ''} ${profile?.instruction || ''}`;
  if (/douyin|抖音|小红书|社媒/.test(id) || /抖音|小红书|口语化/.test(text)) return 0.7;
  if (/evidence|guide|compare|concept|数据|指南|对比|概念/.test(id)) return 0.35;
  if (/geo|citation|brand-value|问答|引用/.test(id)) return 0.4;
  return 0.5;
}

/** 判断所选方案是否属于 GEO 结构化文章体系（用于启用 GEO 示范与质检权重）。 */
export function isGeoProfile(profile) {
  if (!profile) return false;
  if (typeof profile.isGeo === 'boolean') return profile.isGeo;
  return /geo|citation|evidence|brand-value/i.test(String(profile.id || ''))
    || /GEO|独立引用|结论前置|FAQ/i.test(`${profile.name || ''} ${profile.instruction || ''}`);
}

export function normalizeContentProfile(value) {
  if (!value || typeof value !== 'object' || typeof value.name !== 'string' || !value.name.trim()) return null;
  const instruction = String(value.instruction || value.prompt || '').trim();
  const contentRule = String(value.contentRule || value.rules || value.rule || '').replaceAll('待补充', '直接省略').trim();
  if (!instruction && !contentRule) return null;
  return {
    id: String(value.id || `profile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    scope: 'text',
    name: value.name.trim().slice(0, 80),
    description: String(value.description || '').slice(0, 300),
    instruction: instruction.slice(0, 10000),
    contentRule: contentRule.slice(0, 16000),
    outputStructure: String(value.outputStructure || value.format || '').slice(0, 5000),
    legacyPresetId: value.legacyPresetId ? String(value.legacyPresetId) : '',
    legacyRuleId: value.legacyRuleId ? String(value.legacyRuleId) : '',
    legacy: Boolean(value.legacy),
    system: Boolean(value.system),
  };
}

export function importContentProfiles(value, existing = []) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.profiles) ? value.profiles : [value];
  const usedIds = new Set(existing.map(profile => profile.id));
  return list.map(normalizeContentProfile).filter(Boolean).map(profile => {
    const item = usedIds.has(profile.id) ? { ...copyContentProfile(profile), name: profile.name } : profile;
    usedIds.add(item.id);
    return item;
  });
}

export function copyContentProfile(profile) {
  if (!profile) return null;
  return normalizeContentProfile({
    ...profile,
    id: '',
    name: `${profile.name}（副本）`,
    system: false,
    legacy: false,
    legacyPresetId: '',
    legacyRuleId: '',
  });
}

export function profilesForScope(profiles, scope = 'text') {
  return (Array.isArray(profiles) ? profiles : []).filter(profile => profile.scope === scope);
}

function legacyProfile({ preset, rule, id }) {
  return normalizeContentProfile({
    id,
    name: [preset?.name, rule?.name].filter(Boolean).join(' · ') || '兼容旧版文本方案',
    description: '由旧版文本指令与文本准则自动合并，可继续编辑为新的内容生成方案。',
    instruction: preset?.prompt || DEFAULT_INSTRUCTION,
    contentRule: rule?.content || DEFAULT_RULE,
    outputStructure: '根据任务要求组织清晰标题、分段、列表和总结',
    legacyPresetId: preset?.id || '',
    legacyRuleId: rule?.id || '',
    legacy: true,
  });
}

/**
 * 生成新的方案清单，并为旧版文本 preset/rule 及其组合创建兼容方案。
 * 旧数据不删除，便于用户回滚或继续使用图片/导出预设。
 */
export function buildContentProfiles({ profiles = [], presets = [], rules = [], legacyPairs = [] } = {}) {
  const result = [...SYSTEM_CONTENT_PROFILES];
  const add = profile => {
    if (!profile || result.some(item => item.id === profile.id)) return;
    result.push(profile);
  };
  importContentProfiles(profiles).filter(profile => !profile.system).forEach(add);
  const oldPresets = (Array.isArray(presets) ? presets : []).filter(item => item?.kind === 'text');
  const oldRules = importRules(rules).filter(rule => rule.scope === 'text');
  const defaultPreset = oldPresets.find(item => item.id === 'system-text-geo') || { id: 'system-text-geo', name: '默认文本指令', prompt: DEFAULT_INSTRUCTION };
  const defaultRule = oldRules.find(item => item.id === 'rule-text-geo-qa') || { id: 'rule-text-geo-qa', name: '默认 GEO 准则', content: DEFAULT_RULE };
  oldPresets.filter(item => !item.system).forEach(preset => add(legacyProfile({ preset, rule: defaultRule, id: `legacy-profile-preset-${preset.id}` })));
  oldRules.filter(rule => !rule.system).forEach(rule => add(legacyProfile({ preset: defaultPreset, rule, id: `legacy-profile-rule-${rule.id}` })));
  const presetMap = new Map(oldPresets.map(item => [item.id, item]));
  const ruleMap = new Map(oldRules.map(item => [item.id, item]));
  for (const pair of legacyPairs) {
    const preset = presetMap.get(pair.presetId) || (pair.presetId === defaultPreset.id ? defaultPreset : null);
    const rule = ruleMap.get(pair.ruleId) || (pair.ruleId === defaultRule.id ? defaultRule : null);
    if (!preset && !rule) continue;
    add(legacyProfile({ preset: preset || defaultPreset, rule: rule || defaultRule, id: `legacy-profile-${pair.presetId || 'default'}-${pair.ruleId || 'default'}` }));
  }
  return result;
}

export function selectedContentProfile({ profiles = [], id = '', presetId = '', ruleId = '', presets = [], rules = [] } = {}) {
  const list = profilesForScope(profiles);
  if (id) {
    const direct = list.find(profile => profile.id === id);
    if (direct) return direct;
  }
  const byLegacy = list.find(profile => profile.legacyPresetId === presetId && profile.legacyRuleId === ruleId && (presetId || ruleId));
  if (byLegacy) return byLegacy;
  const oldPreset = presets.find(item => item?.id === presetId);
  const oldRule = importRules(rules).find(item => item.id === ruleId);
  if (oldPreset || oldRule) return legacyProfile({ preset: oldPreset, rule: oldRule, id: `legacy-runtime-${presetId || 'default'}-${ruleId || 'default'}` });
  return list.find(profile => profile.id === DEFAULT_CONTENT_PROFILE_ID) || list[0] || SYSTEM_CONTENT_PROFILES[0];
}

export function buildContentProfilePrompt(profile) {
  if (!profile) return '';
  return `【内容生成方案 ${profile.name}】\n\n【任务指令】\n${profile.instruction || '根据用户要求完成内容生成。'}\n\n【内容准则】\n${profile.contentRule || '根据相关资料创作，保持事实准确。'}\n\n【输出结构】\n${profile.outputStructure || '采用用户要求的结构与表达方式。'}`;
}
