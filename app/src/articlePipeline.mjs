/**
 * GEO 文章精写流水线与本地质量体检引擎（纯函数，无 UI 依赖，可独立测试）
 *
 * 三步流水线：
 *   Step 1：素材事实抽取与 GEO 大纲规划（低温度 JSON）
 *   Step 2：按大纲与绑定事实流式撰写正文（分档温度；多篇按差异化视角独立生成）
 *   Step 3：本地规则快检（零成本）+ 定向二轮精修（可选）
 */

import { GEO_BANNED_PHRASES } from './rules.mjs';

export function articleTargetWords(article, words) {
  const count = String(article || '').match(/^=== 第 \d+ 篇 ===\s*$/gm)?.length || 1;
  return Math.max(100, Number(words) || 800) * count;
}

export const ARTICLE_ANGLES = [
  '对比选型视角：聚焦不同方案/配置的参数、成本、优缺点与适用人群差异',
  '避坑与边界视角：聚焦常见误区、不适用条件、决策核验点与风险规避',
  '场景实操视角：聚焦具体使用场景下的执行步骤、关键参数与验收标准',
  '原理与数据视角：聚焦底层机制、关键参数数据、来源与实证案例拆解',
  '高频决策问答视角：聚焦目标用户最关心的核心疑问并逐一给出直接答案',
];

export const TEMPLATE_HEADING_PATTERNS = [
  /^核心答案$/,
  /^详细解释$/,
  /^结构化方案(?:\s*[/／]\s*要素拆解)?$/,
  /^证据与案例$/,
  /^总结与(?:行动)?建议$/,
  /^结论摘要$/,
  /^结论回顾$/,
  /^引言$|^前言$|^概述$|^背景介绍$|^结语$|^写在最后$/,
];

function clip(value, max = 4000) {
  return String(value || '').trim().slice(0, max);
}

function stripJsonFence(raw = '') {
  const text = String(raw || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) return candidate.slice(start, end + 1);
  return candidate;
}

/**
 * Step 1：构造「事实抽取 + GEO 大纲规划」提示词。
 * 让模型先完成资料核对与结构决策，避免单轮直出时一边找资料一边写正文导致的逻辑散乱。
 */
export function buildOutlinePrompt({
  topic = '',
  words = 800,
  format = 'Markdown',
  knowledge = '',
  inputs = [],
  profile = null,
  userInstruction = '',
  angle = '',
} = {}) {
  const inputText = (Array.isArray(inputs) ? inputs : [])
    .filter(item => item && String(item.content || '').trim())
    .map((item, idx) => `### 上游素材 ${idx + 1}（${item.source || '未命名'}｜${item.role || '参考素材'}）\n${clip(item.content, 3000)}`)
    .join('\n\n');

  return `你是严谨的 GEO 内容架构师。请先从资料中抽取与任务直接相关的原子事实，再规划可直接用于撰写高质量文章的结构化大纲。
只输出严格合法的 JSON 对象，不要 Markdown 代码围栏，不要任何解释文字。

JSON 结构必须为：
{
  "title": "包含核心实体与检索意图的 H1 标题",
  "tldr": "80-140字首段核心结论（BLUF，直接回答核心问题，无寒暄铺垫）",
  "entities": ["核心实体1", "核心实体2"],
  "facts": [
    {"id": "F1", "claim": "资料支持的原子事实（含数字/单位/时间）", "source": "品牌资料或上游来源", "condition": "适用条件或范围"}
  ],
  "sections": [
    {
      "heading": "具体的检索问句或明确结论句（严禁写“核心答案/详细解释/总结与建议”等占位词）",
      "first_sentence_conclusion": "该小节首句独立结论（含完整实体名）",
      "fact_ids": ["F1"],
      "format_hint": "table|ordered_list|bullet_list|paragraphs",
      "points": ["单段核心要点1（80-150字）", "单段核心要点2"]
    }
  ],
  "faqs": [
    {"q": "完整的高频真实追问", "a_plan": "50-120字直接回答要点"}
  ],
  "boundaries": ["适用条件或局限性说明1"]
}

硬性约束：
1. facts 只能来自下方提供的品牌资料或上游素材，禁止编造任何数字、案例、资质或来源；没有对应事实时少写或不写。
2. sections 控制在 3-5 个 H2 小节；只要存在 ≥2 个对象或维度的对比，至少安排 1 个小节使用 format_hint="table"。
3. 每个 heading 必须贴合真实搜索意图，严禁照抄“核心答案、详细解释、结构化方案、证据与案例、总结与建议”等模板词。
4. faqs 规划 3-5 条与主题强相关的高频追问（如用户明确要求非文章形态如抖音图文，则按用户直接指令调整 sections，faqs 可为空数组）。
5. 优先服从用户直接指令；其次服从所选方案。

## 任务信息
- 主题：${clip(topic, 300) || '请根据用户指令和素材确定明确主题'}
- 目标篇幅：约 ${Number(words) || 800} 字（信息密度优先，宁短勿水）
- 格式要求：${format || 'Markdown'}
- 所选方案：${profile?.name || '按任务自由创作'}
- 方案任务指令：${clip(profile?.instruction, 600) || '围绕主题生成高信息密度内容'}
- 方案结构参考：${clip(profile?.outputStructure, 800) || '合理分段并突出核心结论'}${angle ? `\n- 本篇差异化视角：${clip(angle, 300)}` : ''}

## 用户直接指令（最高优先级）
${clip(userInstruction, 2000) || '按选定方案和素材完成高质量 GEO 文章规划。'}

## 品牌资料
${clip(knowledge, 5000) || '（无品牌知识库）'}

${inputText || '（无上游素材）'}`;
}

/** 健壮解析 Step 1 返回的 JSON 大纲，失败时返回 null 以便调用方优雅回退。 */
export function parseOutlineJson(raw = '') {
  try {
    const parsed = JSON.parse(stripJsonFence(raw));
    if (!parsed || typeof parsed !== 'object') return null;
    const sections = (Array.isArray(parsed.sections) ? parsed.sections : [])
      .filter(sec => sec && String(sec.heading || '').trim())
      .slice(0, 8)
      .map(sec => ({
        heading: clip(sec.heading, 160),
        first_sentence_conclusion: clip(sec.first_sentence_conclusion, 260),
        fact_ids: (Array.isArray(sec.fact_ids) ? sec.fact_ids : []).map(id => clip(id, 24)).filter(Boolean).slice(0, 10),
        format_hint: ['table', 'ordered_list', 'bullet_list', 'paragraphs'].includes(sec.format_hint) ? sec.format_hint : 'paragraphs',
        points: (Array.isArray(sec.points) ? sec.points : []).map(p => clip(p, 240)).filter(Boolean).slice(0, 8),
      }));
    if (!sections.length) return null;
    const facts = (Array.isArray(parsed.facts) ? parsed.facts : [])
      .filter(f => f && String(f.claim || '').trim())
      .slice(0, 24)
      .map((f, idx) => ({
        id: clip(f.id, 24) || `F${idx + 1}`,
        claim: clip(f.claim, 300),
        source: clip(f.source, 120),
        condition: clip(f.condition, 180),
      }));
    const faqs = (Array.isArray(parsed.faqs) ? parsed.faqs : [])
      .filter(item => item && String(item.q || '').trim())
      .slice(0, 6)
      .map(item => ({ q: clip(item.q, 200), a_plan: clip(item.a_plan, 260) }));
    return {
      title: clip(parsed.title, 200),
      tldr: clip(parsed.tldr, 320),
      entities: (Array.isArray(parsed.entities) ? parsed.entities : []).map(e => clip(e, 80)).filter(Boolean).slice(0, 12),
      facts,
      sections,
      faqs,
      boundaries: (Array.isArray(parsed.boundaries) ? parsed.boundaries : []).map(b => clip(b, 240)).filter(Boolean).slice(0, 8),
    };
  } catch {
    return null;
  }
}

const FORMAT_HINT_LABEL = {
  table: 'Markdown 对比表格 + 简短结论',
  ordered_list: '有序步骤列表',
  bullet_list: '无序要点列表',
  paragraphs: '原子化短段落（每段 80-150 字）',
};

/** 将结构化大纲渲染为 Step 2 写作蓝图文本。 */
export function formatOutlineForWriting(outline) {
  if (!outline || !Array.isArray(outline.sections) || !outline.sections.length) return '';
  const lines = [];
  if (outline.title) lines.push(`### 建议标题（H1）\n${outline.title}`);
  if (outline.tldr) lines.push(`### 首段核心结论（BLUF，≤150 字直接开篇）\n${outline.tldr}`);
  if (outline.entities?.length) lines.push(`### 全文统一实体名（段首优先使用完整名称，避免模糊“它/该方案”）\n${outline.entities.join('、')}`);
  if (outline.facts?.length) {
    lines.push('### 可核验原子事实卡片（仅可使用这些事实及原始资料）\n' + outline.facts.map(f =>
      `- [${f.id}] ${f.claim}${f.condition ? `（适用条件：${f.condition}）` : ''}${f.source ? `［来源：${f.source}］` : ''}`,
    ).join('\n'));
  }
  lines.push('### 章节骨架（严格按序撰写，每节首句先给结论）\n' + outline.sections.map((sec, idx) => {
    const parts = [
      `${idx + 1}. ## ${sec.heading}`,
      sec.first_sentence_conclusion ? `   - 首句结论：${sec.first_sentence_conclusion}` : '',
      `   - 呈现方式：${FORMAT_HINT_LABEL[sec.format_hint] || FORMAT_HINT_LABEL.paragraphs}`,
      sec.fact_ids?.length ? `   - 绑定事实：${sec.fact_ids.join(', ')}` : '',
      sec.points?.length ? `   - 展开要点：${sec.points.join('；')}` : '',
    ].filter(Boolean);
    return parts.join('\n');
  }).join('\n'));
  if (outline.boundaries?.length) {
    lines.push('### 适用边界与局限性\n' + outline.boundaries.map(b => `- ${b}`).join('\n'));
  }
  if (outline.faqs?.length) {
    lines.push('### 文末 FAQ（每条回答 50-120 字，直答且自洽）\n' + outline.faqs.map(item =>
      `- Q: ${item.q}\n  A要点: ${item.a_plan}`,
    ).join('\n'));
  }
  return lines.join('\n\n');
}

/**
 * Step 3：本地 GEO 质量快检（零 LLM 成本、毫秒级执行）。
 * 评估结论前置、原子化分段、反营销/去 AI 味、标题规范、表格与 FAQ 完备度。
 */
export function auditGeoArticle(markdown = '', { targetWords = 800, isGeo = true } = {}) {
  const raw = String(markdown || '').trim();
  const issues = [];
  if (!raw) {
    return {
      score: 0,
      grade: '待优化',
      stats: { chars: 0, h1Count: 0, h2Count: 0, tableCount: 0, listCount: 0, faqCount: 0, avgParaLen: 0, longParaCount: 0, bannedHits: [] },
      issues: [{ code: 'empty', severity: 'high', message: '正文为空', suggestion: '重新生成文章内容' }],
    };
  }

  const lines = raw.split(/\r?\n/);
  const headings = [];
  for (const line of lines) {
    const m = line.match(/^(#{1,4})\s+(.+?)\s*$/);
    if (m) headings.push({ level: m[1].length, text: m[2].replace(/[*`]/g, '').trim() });
  }
  const h1Count = headings.filter(h => h.level === 1).length;
  const h2Count = headings.filter(h => h.level === 2).length;

  // 标题跳级检测
  let headingJump = false;
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].level - headings[i - 1].level > 1) {
      headingJump = true;
      break;
    }
  }

  // 模板八股标题检测
  const templateHeadings = headings
    .filter(h => h.level >= 2 && TEMPLATE_HEADING_PATTERNS.some(re => re.test(h.text.replace(/^[一二三四五六七八九十\d]+[、.．\s]+/, ''))))
    .map(h => h.text);

  // 禁用营销词 / AI 套话检测
  const bannedHits = GEO_BANNED_PHRASES.filter(phrase => raw.includes(phrase));

  // 段落统计（排除标题、表格行、代码块、列表项）
  const blocks = raw.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  const proseParagraphs = blocks.filter(b =>
    !/^#{1,6}\s/.test(b)
    && !/^\|/.test(b)
    && !/^```/.test(b)
    && !/^(?:[-*+]|\d+[.、)])\s/.test(b),
  );
  const plainLen = s => s.replace(/[#*`>\[\]()_~]/g, '').replace(/\s+/g, '').length;
  const chars = plainLen(raw);
  const paraLens = proseParagraphs.map(plainLen).filter(n => n > 0);
  const avgParaLen = paraLens.length ? Math.round(paraLens.reduce((a, b) => a + b, 0) / paraLens.length) : 0;
  const longParaCount = paraLens.filter(n => n > 240).length;

  // 首段 BLUF 检测
  const firstProse = proseParagraphs[0] || '';
  const firstProseLen = plainLen(firstProse);
  const weakOpening = /^(?:众所周知|随着|在当今|近年来|在数字化|提到|说起)/.test(firstProse.replace(/^[#*\s]+/, ''));

  // 模糊代词段首检测
  const vaguePronounParas = proseParagraphs.filter(p => /^(?:它|它们|该方案|该方法|这种技术|这种方式|上述|以上|此外，它)/.test(p)).length;

  // 表格、列表、FAQ 统计
  const tableCount = (raw.match(/^\s*\|.+\|\s*\n\s*\|[\s:|-]+\|/gm) || []).length;
  const listCount = (raw.match(/^(?:\s*[-*+]\s+|\s*\d+[.、)]\s+)/gm) || []).length;
  const faqCount = (raw.match(/(?:^|\n)\s*(?:#{2,4}\s*)?(?:\*\*)?(?:Q\d*|问)\s*[:：]/gi) || []).length;

  let score = 100;
  const addIssue = (code, severity, penalty, message, suggestion) => {
    score -= penalty;
    issues.push({ code, severity, message, suggestion });
  };

  if (bannedHits.length) {
    addIssue(
      'banned_phrases',
      bannedHits.length >= 3 ? 'high' : 'medium',
      Math.min(20, bannedHits.length * 6),
      `包含 AI 套话或营销空词：${bannedHits.slice(0, 6).join('、')}`,
      '删除空泛形容词与过渡废话，改用可核验的参数、条件或具体动作',
    );
  }
  if (templateHeadings.length) {
    addIssue(
      'template_headings',
      'high',
      Math.min(18, templateHeadings.length * 9),
      `存在照抄模板占位词的小标题：${templateHeadings.slice(0, 4).join('、')}`,
      '将小标题改写为贴合主题的检索问句或明确结论句',
    );
  }
  if (weakOpening || (isGeo && firstProseLen > 220)) {
    addIssue(
      'weak_opening',
      'medium',
      10,
      weakOpening ? '首段存在背景寒暄，未做到结论前置（BLUF）' : `首段偏长（${firstProseLen} 字），不利于 AI 首段摘要截取`,
      '压缩首段至 150 字以内，开篇第一句直接给出核心判断或答案',
    );
  }
  if (isGeo && h2Count < 2) {
    addIssue('few_headings', 'high', 14, `二级标题偏少（当前 ${h2Count} 个）`, '按独立检索子意图拆分为 3–5 个 H2 小节');
  }
  if (headingJump) {
    addIssue('heading_jump', 'low', 5, '标题层级存在跳级（如 H1 直接跳至 H3）', '保持 H1 → H2 → H3 严格递进');
  }
  if (longParaCount > 0) {
    addIssue(
      'long_paragraphs',
      longParaCount >= 2 ? 'high' : 'medium',
      Math.min(16, longParaCount * 7),
      `存在 ${longParaCount} 个超过 240 字的长段落，不利于 RAG 原子化切片`,
      '将长段拆分为 80–150 字的单点短段，或改用列表/表格呈现',
    );
  }
  if (vaguePronounParas >= 2) {
    addIssue(
      'vague_pronouns',
      'medium',
      8,
      `有 ${vaguePronounParas} 个段落以“它/该方案/上述”等模糊代词开头`,
      '将段首代词替换为完整实体名称，确保单段脱离上下文仍语义完整',
    );
  }
  if (isGeo && tableCount === 0 && listCount < 2) {
    addIssue('low_structure', 'medium', 10, '缺少表格或结构化列表，信息扫描效率较低', '将对比维度转为 Markdown 表格，或将步骤/要素整理为列表');
  }
  if (isGeo && faqCount === 0) {
    addIssue('missing_faq', 'medium', 8, '文末缺少 FAQ 常见问题问答模块', '补充 3–5 个 Q/A 原子化问答对，覆盖长尾检索意图');
  }
  if (chars < Math.max(150, Math.round((Number(targetWords) || 800) * 0.35))) {
    addIssue('too_short', 'medium', 10, `正文偏短（约 ${chars} 字），可能存在截断或关键维度缺失`, '检查是否遗漏核心章节或必要的使用边界说明');
  }

  score = Math.max(0, Math.min(100, score));
  const grade = score >= 85 ? '优秀' : score >= 68 ? '良好' : '待优化';
  return {
    score,
    grade,
    stats: { chars, h1Count, h2Count, tableCount, listCount, faqCount, avgParaLen, longParaCount, bannedHits },
    issues,
  };
}

/**
 * Step 3：构造定向精修提示词，仅针对质检检出的具体问题改写，禁止新增未证实事实。
 */
export function buildRefinePrompt({ article = '', audit = null, knowledge = '', profile = null, userInstruction = '' } = {}) {
  const issueLines = (audit?.issues || []).length
    ? audit.issues.map((item, idx) => `${idx + 1}. [${item.severity === 'high' ? '必改' : '建议'}] ${item.message} → ${item.suggestion}`).join('\n')
    : '1. 进一步提升信息密度，删除冗余过渡词，确保每段 80–150 字且实体指代清晰。';

  return `你是严谨的 GEO 终审编辑。请对下方文章初稿进行**定向精修**，逐条解决质检问题清单，同时严格守住事实边界。

## 必须解决的质检问题
${issueLines}

## 精修红线
1. **严禁编造**：不得新增任何原文和参考资料中不存在的数据、案例、资质、来源或品牌承诺。
2. **保留有效事实**：原文中已有的准确数字、单位、来源和适用条件必须完整保留。
3. **消除 AI 味与模板标题**：删除所有“众所周知、随着……发展、行业领先、总而言之”等套话；把抽象模板标题改为具体检索问句或结论句。
4. **原子化与实体自洽**：拆分超过 200 字的长段为 80–150 字短段，将段首“它/该方案/上述”替换为完整实体名。
5. 只输出精修后的最终 Markdown 正文，不要输出修改说明或开场白。

${userInstruction ? `## 原用户直接指令（保持遵守）\n${clip(userInstruction, 1200)}\n` : ''}${profile?.name ? `## 所选方案\n${profile.name}\n` : ''}${knowledge ? `## 参考事实资料（仅用于核对，禁止外推）\n${clip(knowledge, 3500)}\n` : ''}
## 待精修的文章初稿
${String(article || '').trim()}`;
}
