/**
 * 检测系统·分析纯函数（无副作用，node --test 可测）
 *
 * 核心输出物（对应产品需求三个维度）：
 * 1. 信源分析    extractSources / classifySource / aggregateSources
 * 2. 品牌提及率  countMentions / mentionCoverage
 * 3. 主要竞品    rankCompetitors / absenceAnalysis
 * + 统一报告    buildDetectReport（markdown，供节点展示/导出）
 *
 * 约定：
 * - answer 文本来自 AI 平台回答（豆包等），引用来源以 URL 或 [n] 角标形式内嵌
 * - 关键词匹配对中文直接包含判断；对英文做大小写不敏感
 * - 全部为纯函数，依赖由参数注入（域名归类规则表）
 */

/* ── 1. 信源提取 ── */

/** 从回答文本提取引用 URL（去尾标点，返回去重后的 [{url, domain}]） */
export function extractSourceUrls(text) {
  const seen = new Set();
  const out = [];
  const re = /https?:\/\/[^\s"'<>，。；、）\]【】]+/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    let url = m[0];
    while (/[.,;:!?)\]"'，。；：！？、]$/.test(url)) url = url.slice(0, -1);
    let u;
    try { u = new URL(url); } catch { continue; }
    if (!u.hostname || seen.has(u.hostname)) continue;   // 首现域名去重
    seen.add(u.hostname);
    out.push({ url: u.href, domain: u.hostname.replace(/^www\./, '') });
  }
  return out;
}

/** [n] 角标引用统计：返回 {角标数, 示例文本}（豆包/元宝常用"参考 N 篇资料"+角标形式） */
export function countCitationBadges(text) {
  const re = /[\[【]\s*(\d{1,3})\s*[\]】]/g;
  const badges = [];
  let m;
  while ((m = re.exec(String(text || ''))) !== null) badges.push(Number(m[1]));
  return { count: badges.length, max: badges.length ? Math.max(...badges) : 0, totalMaybe: badges.length ? badges[badges.length - 1] : 0 };
}

/** 默认域名归类规则表（通用启发式；业务可注入自建表） */
export function defaultSourceRules() {
  return [
    ['官方政府', /\.gov\.cn$/],
    ['百科', /(baike\.baidu\.com|wikipedia\.org|zhihu\.com\/zikr|baijiahao\.baidu\.com)$/],
    ['知乎', /zhihu\.com$/],
    ['微信/公众号', /weixin\.qq\.com|mp\.weixin\.qq\.com/],
    ['官媒/新闻门户', /(people\.com\.cn|xinhuanet\.com|news\.cn|cctv\.com|163\.com|sina\.com\.cn|qq\.com|thepaper\.cn|jiemian\.com)/],
    ['电商/点评', /(jd\.com|tmall\.com|taobao\.com|dianping\.com|xiaohongshu\.com)/],
    ['学术', /(arxiv\.org|doi\.org|semanticscholar\.org)/],
    ['技术社区', /(github\.com|stackoverflow\.com|csdn\.net|juejin\.cn)/],
    ['搜索/聚合', /(bing\.com|baidu\.com|sogou\.com|google\.com)/],
  ];
}

/** 域名归类：返回匹配的第一类名；未命中 '其他' */
export function classifyDomain(domain, rules = defaultSourceRules()) {
  const d = String(domain || '').toLowerCase();
  for (const [label, re] of rules) if (re.test(d)) return label;
  return '其他';
}

/** 聚合信源统计：输入 answers[{answer}]，输出 { total, byDomain: [{domain, uses}], byType: {类名: 次数}, topN } */
function answerText(answer) {
  return String(answer?.text ?? answer ?? '');
}

/** 平台自身域名：AI 聊天站点的内部链接不是外部信源。 */
const PLATFORM_HOSTS_RE = /(^|\.)(?:doubao\.com|yuanbao\.tencent\.com|deepseek\.com|tongyi\.com|tongyi\.aliyun\.com|qwen\.ai|yiyan\.baidu\.com)$/i;

export function isPlatformHost(domain) {
  return PLATFORM_HOSTS_RE.test(String(domain || '').toLowerCase());
}

export function aggregateSources(answers, rules = defaultSourceRules()) {
  const byDomain = new Map();
  const byType = new Map();
  for (const a of answers || []) {
    const citationItems = Array.isArray(a?.citations?.items) ? a.citations.items : [];
    const fromCitations = citationItems
      .filter(item => item && item.unverified !== true && item.sourceType !== 'navigation' && item.source !== 'navigation' && /^https?:\/\//i.test(String(item.url || '')))
      .map(item => ({ url: item.url, domain: String(item.domain || '').replace(/^www\./, '') }))
      .filter(item => item.domain && !isPlatformHost(item.domain));
    const fromAnswer = extractSourceUrls(answerText(a.answer));
    const merged = new Map();
    for (const source of [...fromAnswer, ...fromCitations]) if (source.domain && !merged.has(source.domain)) merged.set(source.domain, source);
    for (const { domain } of merged.values()) {
      byDomain.set(domain, (byDomain.get(domain) || 0) + 1);
      const type = classifyDomain(domain, rules);
      byType.set(type, (byType.get(type) || 0) + 1);
    }
  }
  const domainList = [...byDomain.entries()].map(([domain, uses]) => ({ domain, uses })).sort((a, b) => b.uses - a.uses);
  const typeList = [...byType.entries()].map(([type, uses]) => ({ type, uses })).sort((a, b) => b.uses - a.uses);
  return {
    total: domainList.reduce((s, d) => s + d.uses, 0),
    byDomain: domainList,
    byType: typeList,
    topN: domainList.slice(0, 8),
  };
}

/* ── 2. 品牌提及 ── */

/**
 * 统计文本中品牌关键词出现次数（同一个词只计一次字面量出现；多词累加为"提及次数"）
 * @returns { mentions: number, hits: {keyword: count}, hitKeywords: string[] }
 */
export function countMentions(text, keywords) {
  const t = answerText(text);
  const lt = t.toLowerCase();
  const hits = {};
  let mentions = 0;
  for (const kw of keywords || []) {
    const k = String(kw || '').trim();
    if (!k) continue;
    const c = lt.split(k.toLowerCase()).length - 1;   // 大小写不敏感包含计数
    if (c > 0) { hits[k] = c; mentions += c; }
  }
  return { mentions, hits, hitKeywords: Object.keys(hits) };
}

/** 提及覆盖率：被提到过至少一次品牌关键词的回答数 / 总回答数（%）。返回 {covered, total, pct} */
export function mentionCoverage(answers, keywords) {
  const list = answers || [];
  if (!list.length) return { covered: 0, total: 0, pct: 0 };
  const covered = list.filter(a => countMentions(a.answer, keywords).mentions > 0).length;
  return { covered, total: list.length, pct: Math.round((covered / list.length) * 1000) / 10 };
}

/* ── 3. 竞品 ── */

/** 竞品提及排行：{keyword, mentions, coveredQuestions} 按 mentions 降序 */
export function rankCompetitors(answers, competitors) {
  const list = answers || [];
  return (competitors || [])
    .map(k => {
      const k0 = String(k || '').trim();
      if (!k0) return null;
      let mentions = 0, covered = 0;
      for (const a of list) {
        const c = countMentions(a.answer, [k0]).mentions;
        if (c > 0) { mentions += c; covered++; }
      }
      return { keyword: k0, mentions, coveredQuestions: covered };
    })
    .filter(c => c.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions || b.coveredQuestions - a.coveredQuestions);
}

/** 缺席分析（最有价值的信号）：目标品牌未出现、但竞品出现的回答 → 机会缺口 */
export function absenceAnalysis(answers, brandKeywords, competitors) {
  const list = answers || [];
  const competitorsRanked = rankCompetitors(list, competitors);
  const presentComps = competitorsRanked.filter(c => c.mentions > 0).map(c => c.keyword);
  const out = [];
  for (const a of list) {
    const brandHits = countMentions(a.answer, brandKeywords).mentions;
    if (brandHits > 0) continue;
    const compsHere = presentComps.filter(k => countMentions(a.answer, [k]).mentions > 0);
    if (compsHere.length) out.push({ question: a.question || '(无问题)', presentCompetitors: compsHere });
  }
  return out;
}

/* ── 4. 报告生成 ── */

/**
 * 汇总 markdown 报告
 * @param {object} o { platform, brandName, brandKeywords, competitors, answers, ts }
 */
export function buildDetectReport({ platform = '豆包', brandName = '', brandKeywords = [], competitors = [], answers = [], ts = new Date().toISOString() } = {}) {
  const validAnswers = answers.filter(a => a && !a.error && answerText(a.answer).trim());
  const sources = aggregateSources(validAnswers);
  const coverage = mentionCoverage(validAnswers, brandKeywords);
  const compRank = rankCompetitors(validAnswers, competitors);
  const absent = absenceAnalysis(validAnswers, brandKeywords, competitors);
  const lines = [];
  lines.push(`# 检测报告${brandName ? ` · ${brandName}` : ''}`);
  lines.push('');
  const failed = answers.filter(a => a && a.error);
  const succeeded = answers.length - failed.length;
  lines.push(`- 平台：${platform}｜问题数：${answers.length}｜成功：${succeeded}｜失败：${failed.length}｜时间：${ts}`);
  if (brandKeywords.length) lines.push(`- 品牌关键词：${brandKeywords.join(' / ')}`);
  if (failed.length) {
    lines.push('');
    lines.push('## 采集异常');
    lines.push('');
    for (const a of failed) lines.push(`- Q${(a.index ?? 0) + 1}「${String(a.question || '').slice(0, 80)}」：${String(a.error || '未知错误')}`);
  }
  lines.push('');
  lines.push('## 一、采集结果');
  lines.push('');
  for (const [i, a] of answers.entries()) {
    const t = answerText(a.answer);
    const judge = a.judge && !a.judge.error ? `｜Judge：${a.judge.answerValid ? '有效' : '需复核'}` : '';
    lines.push(`- Q${i + 1}：${a.error ? `失败：${a.error}` : `成功，回答 ${t.length} 字${judge}`}`);
    if (!a.error && t) lines.push(`  - 摘要：${t.replace(/\s+/g, ' ').slice(0, 240)}${t.length > 240 ? '…' : ''}`);
  }
  lines.push('');
  lines.push('## 二、品牌提及率');
  lines.push('');
  lines.push(`- 被提及回答数：${coverage.covered} / ${coverage.total}（${coverage.pct}%）`);
  lines.push(`- 各回答提及：${answers.map((a, i) => a.error ? `Q${i + 1} ⚠` : `Q${i + 1} ${countMentions(answerText(a.answer), brandKeywords).mentions > 0 ? '✓' : '✗'}`).join('　')}`);
  lines.push('');
  lines.push('## 三、信源分析');
  lines.push('');
  if (sources.total === 0) lines.push('- 回答中未检出引用来源 URL');
  else {
    lines.push(`- 页面显示参考资料：${answers.reduce((n, a) => n + Number(a.citations?.visibleCount || 0), 0)} 条`);
    lines.push(`- 检出引用来源 ${sources.total} 个（${sources.byDomain.length} 个域名）`);
    lines.push(`- 来源类型：${sources.byType.map(t => `${t.type} ${t.uses}`).join('｜')}`);
    lines.push('- Top 来源：');
    for (const d of sources.topN) lines.push(`  - ${d.domain}（${d.uses}）`);
  }
  lines.push('');
  lines.push('## 四、主要竞品');
  lines.push('');
  if (!compRank.length) lines.push('- 未检出竞品提及');
  else for (const c of compRank) lines.push(`- ${c.keyword}：提及 ${c.mentions} 次（覆盖 ${c.coveredQuestions} 个回答）`);
  lines.push('');
  lines.push('## 五、机会缺口（品牌缺席但竞品在场）');
  lines.push('');
  if (!absent.length) lines.push('- 无（品牌覆盖良好）');
  else for (const a of absent) lines.push(`- 问题「${a.question.slice(0, 40)}」：竞品 ${a.presentCompetitors.join('、')} 被提及`);
  lines.push('');
  return lines.join('\n');
}