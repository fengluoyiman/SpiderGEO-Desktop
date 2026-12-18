/** GEO Monitor prompt layers L0-L3, versioned as code. */
export const MONITOR_PROMPT_VERSION = '2.0.0';
export const INTENTS = ['category_awareness', 'scenario_recommendation', 'brand_reputation', 'brand_direct', 'comparison'];

export function buildL0Prompt({ brand, industry, goal }) {
  return `你是 GEO 检测的问题集设计专家。只输出 JSON 数组。
目标品牌：${brand || '未提供'}
行业：${industry || '未提供'}
检测目标：${goal || '品牌认知与购买决策'}
生成 15-25 条真实用户问题，覆盖四类 intent：${INTENTS.join(' / ')}，每条为 {"id":"Q01","question":"...","intent":"..."}。
category_awareness 和 scenario_recommendation 严禁出现任何品牌名，包括目标品牌和竞品；brand_reputation 用于“品牌怎么样/靠谱吗/口碑如何”等可信度问题；brand_direct 必须点名目标品牌；comparison 用于横向比较。
禁止营销话术、重复问题、解释文字。行业信息不足时仍生成通用问题，并在数组末尾增加 {"warning":"..."}。`;
}

export function buildL1Prompt({ meta = {}, targetBrands = [], competitors = [], citations = [], answer = '' }) {
  const compactCitations = (Array.isArray(citations) ? citations : []).slice(0, 15).map((item, index) => ({
    index: Number(item?.index) || index + 1,
    url: String(item?.url || '').slice(0, 240),
    domain: String(item?.domain || '').slice(0, 120),
    title: String(item?.title || item?.visibleText || '').replace(/\s+/g, ' ').trim().slice(0, 100),
  }));
  return `你是 GEO 检测系统的内容抽取引擎。只输出单行紧凑的严格 JSON，不要缩进换行，不要 Markdown 代码块。
只能从回答原文抽取事实，禁止补全、猜测或使用常识。来源中的品牌名不算品牌提及，除非正文单独讨论。
<meta>${JSON.stringify(meta)}</meta>
<target_brands>${JSON.stringify(targetBrands)}</target_brands>
<known_competitors>${JSON.stringify(competitors)}</known_competitors>
<captured_citations>${JSON.stringify(compactCitations)}</captured_citations>
<answer>${String(answer || '')}</answer>
输出结构必须严格符合：
{
  "answer_id":"",
  "platform":"",
  "question":"",
  "question_intent":"",
  "brand_in_question":false,
  "has_valid_content":true,
  "empty_reason":"",
  "sources":[{
    "url":"",
    "domain":"",
    "publisher":"",
    "source_type":"official|government|academic|media|industry_media|encyclopedia|community|commerce|social|other",
    "ownership":"target|competitor|third_party",
    "cited_brand":"",
    "supports_answer":true,
    "authority_score":0
  }],
  "brands":[{
    "canonical_name":"",
    "is_target":false,
    "mention_texts":[],
    "mention_count":0,
    "is_recommended":false,
    "rank":null,
    "mention_position":"opening|middle|ending|unknown",
    "sentiment":"positive|neutral|negative|mixed|unknown"
  }],
  "target_content_adoption":{
    "adopted":false,
    "form":"core_claim|supporting_data|link_mention|none",
    "evidence":"",
    "reason":""
  },
  "content_traits":[],
  "target_metrics":{"any_target_mentioned":false,"target_mention_count":0,"all_brand_mention_count":0,"target_share_of_voice":0},
  "confidence":0
}
规则：
1. 同一处中英文别名只计一次；mention_texts 必须逐字来自回答原文；若命中目标品牌或其别名，canonical_name 统一写目标品牌主名称且 is_target=true；
2. captured_citations 中没有 URL 时不得编造 URL；sources 最多保留最关键的 10 条（其余由程序自动归并），无法验证时 unverified=true；
3. ownership 仅根据目标品牌域名、已知竞品及回答证据判断，不能确认则 third_party；
4. authority_score 为 0-100，只评估信源权威性，不评估观点是否正确；
5. target_content_adoption.evidence 必须是回答原文中的短句；未采纳目标内容时 form=none；
6. content_traits 只写回答中实际被使用的内容形态，例如：明确结论、量化数据、步骤清单、对比表述、专家观点、案例证据、FAQ；
7. mention_position 按品牌第一次在回答正文出现的位置判断：前 25%=opening，中间=middle，后 25%=ending；
8. target_share_of_voice 必须等于目标品牌提及处数/全部品牌提及处数；拒答或空回答 has_valid_content=false；
9. JSON 字符串值内部如需加引号，一律使用中文引号「」，严禁出现未转义英文双引号 "。`;
}

export function buildL2Prompt({ brand = '', stats = {}, platformMetrics = [], contentPreferences = [], samples = [], trend = [] }) {
  return `你是资深 GEO 检测数据分析师。只输出结构清晰的中文专业分析 Markdown，不要重算或改写任何数字，不要直接粘贴原始 JSON 代码段。
品牌：${brand}
全盘统计 JSON：${JSON.stringify(stats)}
分平台指标 JSON：${JSON.stringify(platformMetrics)}
分平台信源偏好 JSON：${JSON.stringify(contentPreferences)}
历史趋势 JSON：${JSON.stringify(trend)}
代表样本：${JSON.stringify(samples)}
固定输出五个逻辑递进的小节：核心判断、跨平台分化与竞品格局、高权重信源生态、内容采纳规律、优先行动抓手。
要求：
1. 分别解读自然提及率、品牌直达提及率、自有内容引用率、引用质量分和品牌可见度，禁止合并；并将“是否进入回答”与“是否进入开头首选/自有信源背书”结合起来分析；
2. 若分平台指标中有多个有效平台，必须对比强弱平台的可见度、提及率与信源生态差异；
3. 解释哪些内容形态更容易进入 AI 回答，并引用 content_adoption/content_traits 作为依据；
4. 点名主要竞品和机会缺口，但不得补充统计 JSON 之外的品牌；
5. 所有数字必须逐字来自统计 JSON、分平台指标 JSON 或趋势 JSON，用自然中文指标名陈述依据（禁止输出英文字段名或反引号代码）；
6. valid_samples 小于 20 时必须提示样本量偏小；趋势少于 2 期时不得声称上升或下降；
7. 统计为空时输出“本次未采集到有效样本，无法生成洞察”。`;
}

export function buildL3Prompt({
  brandProfile = {},
  stats = {},
  platformMetrics = [],
  clusterMetrics = [],
  contentPreferences = [],
  technicalAudit = [],
  opportunities = [],
  insights = '',
  meta = {},
}) {
  const clusterBlock = Array.isArray(clusterMetrics) && clusterMetrics.length >= 2
    ? `\n用户决策链路分环节可见度 JSON：${JSON.stringify(clusterMetrics.map(c => ({
      stage: c.title,
      questions: c.questionCount,
      valid_samples: c.valid_samples,
      brand_visibility_score: c.brand_visibility_score,
      brand_mention_rate: c.brand_mention_rate,
      owned_content_citation_rate: c.owned_content_citation_rate,
      opportunity_count: c.opportunity_count,
      top_competitors: c.topCompetitors,
      status: c.toneLabel,
    })))}`
    : '';
  return `你是首席 GEO 品牌战略诊断顾问，读者是品牌方市场负责人与管理层。请产出一份前后呼应、因果严密、行文连贯的顾问级诊断结果。只输出严格合法的 JSON，不要 Markdown 代码块。
品牌档案：${JSON.stringify(brandProfile)}
全盘统计 JSON：${JSON.stringify(stats)}
分平台表现 JSON：${JSON.stringify(platformMetrics)}${clusterBlock}
分平台信源结构偏好 JSON：${JSON.stringify(contentPreferences)}
官网技术检查摘要 JSON：${JSON.stringify(technicalAudit)}
竞品在场而品牌缺席的机会问题 JSON：${JSON.stringify(opportunities)}
前置分析洞察：${insights}
元数据：${JSON.stringify(meta)}
输出结构：
{
  "executive_judgement":"160–240字的管理层定性总评：先给出品牌当前在 AI 搜索生态中的站位定性，再指出核心结构性矛盾，最后点明第一破局抓手；行文流畅凝练，避免机械罗列一串零散数字",
  "diagnostic_essay":"750–1200字的连续诊断正文（分4个有清晰逻辑衔接词的自然段，段落间用\\n\\n分隔）：第1段锚定品牌认知基本盘与真实站位；第2段深入拆解核心落差（如提及率与可见度/开篇定调位的落差、被第三方转述与自有官网失语的落差）；第3段结合竞品声量及高权重信源占位做竞争归因；第4段结合跨平台生态差异与样本边界收束全篇，为下文内容策略铺垫",
  "platform_narratives":[{"platform":"必须填写具体平台中文名（如豆包、腾讯元宝、DeepSeek、通义千问、文心一言）","analysis":"160–280字连贯诊断：结合该平台真实有效样本数、品牌可见度、提及率、自有引用率及该平台偏好的信源家族，解释该平台表现强弱的原因与针对性打法"}],
  "content_strategy_essay":"650–1000字的连续内容策略正文（分3–4个自然段，段落间用\\n\\n分隔，直接承接 diagnostic_essay 暴露的结构短板）：依次讲清如何抢占回答开篇定调句与场景收尾位、如何协同自有官网事实页与高权重第三方垂媒建立证据锚点、以及如何按 AI 偏好的内容形态重构内容资产",
  "example_recommendations":[{"scenario":"具体业务提问或内容改造场景","example":"可直接复用的示范写法原文（如首段结论句、量化事实模块、场景对比收尾段）","rationale":"结合本次指标短板说明为什么这样写更容易被 AI 采纳"}],
  "strategic_findings":[{"title":"直指症结的专业判断标题","evidence":"用自然中文准确引用的核心数据证据","implication":"对品牌获客心智与内容投放的具体业务含义"}],
  "risk_notes":["数据口径与样本结论边界说明"]
}
要求：
1. strategic_findings 输出 3–5 条，分别覆盖可见性与推荐位次、竞品挤压、信源结构失衡及内容采纳效率，且与 diagnostic_essay 的论点保持一致，不自相矛盾；
2. 若分平台表现 JSON 中存在多个 valid_samples > 0 的平台，platform_narratives 必须逐个覆盖每一个有效平台并对比差异，严禁笼统合并写成“全平台综合”或声称“未按单一平台拆分”；
3. 所有数字只能取自 stats 或 platformMetrics，禁止自行计算、补充行业基准或虚构因果关系；
4. 把内部字段全部转化为规范中文专业术语（如品牌可见度、自然提及率、自有内容引用率、引用质量分、回答开头出现率、品牌声量占比），严禁输出任何下划线英文变量名、反引号、null、JSON 字段名或程序术语；
5. diagnostic_essay 和 content_strategy_essay 必须使用有因果递进与段落过渡的连续自然段，解释“数据现象是什么 → 背后的信源与内容机制原因是什么 → 对品牌意味着什么”，严禁写成项目符号清单或生硬的数字流水账；
6. example_recommendations 给出 3–4 个紧贴该品牌行业与地域场景的具体例子，例如文章首屏怎么给直接结论、核验证据怎么组织、场景推荐怎么收尾、高权重垂媒稿怎么结构化；
7. JSON 字符串内部如需引用短语，一律使用中文引号「」或“”，严禁在字符串值内使用未转义英文双引号 "；
8. 不输出 90 天行动清单，优先级路线图由程序结合你的诊断结论与数据证据生成；样本不足时明确提示结论边界。`;
}

export function parseIntentQuestions(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.filter(x => x && typeof x.question === 'string' && INTENTS.includes(x.intent)).map((x, i) => ({ id: x.id || `Q${String(i + 1).padStart(2, '0')}`, question: x.question.trim(), intent: x.intent }));
}
