const text = value => String(value || '').trim();

export const REPORT_MODES = {
  brand_reputation: {
    label: '品牌口碑与可信度诊断',
    titleSuffix: 'AI 口碑与可信度诊断报告',
    subtitle: '品牌印象、信任证据、推荐条件与风险边界分析',
  },
  comparison: {
    label: '竞品对标诊断',
    titleSuffix: 'GEO 竞品对标报告',
    subtitle: '品牌差距、推荐位置、证据强弱与替代策略分析',
  },
  scenario_recommendation: {
    label: '品类推荐诊断',
    titleSuffix: 'GEO 品类推荐与竞争报告',
    subtitle: '品类可见度、平台推荐逻辑与竞争份额分析',
  },
  category_awareness: {
    label: '品类认知诊断',
    titleSuffix: 'GEO 品类认知报告',
    subtitle: '行业话题、内容权威性与用户决策信息分析',
  },
  comprehensive: {
    label: '综合诊断',
    titleSuffix: 'GEO 全平台诊断报告',
    subtitle: '生成式引擎品牌可见度、引用表现与竞争格局分析',
  },
};

function includesBrand(question, brandNames = []) {
  const value = text(question).toLowerCase();
  return brandNames.filter(Boolean).some(name => value.includes(text(name).toLowerCase()));
}

export function classifyQuestionIntent(question = '', brandNames = []) {
  const value = text(question);
  const hasBrand = includesBrand(value, brandNames);
  if (/(?:对比|相比|区别|差别|差距|差多少|哪家好|哪个好|哪个更|哪种更|(?:选|买|用|做|找).{1,36}还是|和.{1,30}(?:比|相比|哪个|差)|vs\.?|VS)/i.test(value)) return 'comparison';
  if (hasBrand && /(?:怎么样|靠谱吗|靠不靠谱|口碑|评价|好不好|值得|可信|正规|实力|质量如何|服务如何)/i.test(value)) return 'brand_reputation';
  if (hasBrand) return 'brand_direct';
  if (/(?:推荐|哪家|怎么选|选择什么|品牌排行|品牌排名|值得买|(?:有哪些|有没有).{0,45}(?:品牌|牌子|工厂|厂家|商家|工作室|门店|方案)|(?:品牌|牌子|工厂|厂家|商家|工作室|门店)有哪些)/i.test(value)) return 'scenario_recommendation';
  return 'category_awareness';
}

export function summarizeQuestionIntents(results = [], brandNames = []) {
  const questions = new Map();
  for (const result of results || []) {
    const question = text(result?.question);
    if (!question || questions.has(question)) continue;
    const reported = text(result?.question_intent || result?.l1?.question_intent);
    questions.set(question, reported && REPORT_MODES[reported] ? reported : classifyQuestionIntent(question, brandNames));
  }
  const counts = new Map();
  for (const intent of questions.values()) counts.set(intent, (counts.get(intent) || 0) + 1);
  const ranking = [...counts.entries()].map(([intent, count]) => ({ intent, count, label: REPORT_MODES[intent]?.label || intent })).sort((a, b) => b.count - a.count);
  const total = questions.size;
  const dominant = ranking[0];
  let mode = 'comprehensive';
  if (dominant && (total === 1 || dominant.count / total >= 0.6)) {
    mode = dominant.intent === 'brand_direct' ? 'brand_reputation' : dominant.intent;
  }
  if (!REPORT_MODES[mode]) mode = 'comprehensive';
  return {
    mode,
    totalQuestions: total,
    ranking,
    counts: Object.fromEntries(ranking.map(item => [item.intent, item.count])),
    config: REPORT_MODES[mode],
  };
}
