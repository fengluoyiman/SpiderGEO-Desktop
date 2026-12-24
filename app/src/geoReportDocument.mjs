import { REPORT_MODES, summarizeQuestionIntents } from './reportIntent.mjs';
import { aggregateClusterMetrics } from './questionClusters.mjs';

const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const pct = value => value == null ? '暂无数据' : `${Math.round(n(value) * 100) / 100}%`;
const score = value => value == null ? '暂无数据' : `${Math.round(n(value) * 10) / 10}`;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const clamp = value => Math.max(0, Math.min(100, n(value)));
const formatDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString('zh-CN', { hour12: false });
};
const formatDuration = value => {
  const seconds = Math.round(n(value) / 1000);
  if (!seconds) return '暂无记录';
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
};
const INTERNAL_METRIC_LABELS = {
  brand_visibility_score: '品牌可见度',
  brand_mention_rate: '品牌提及率',
  natural_mention_rate: '自然提及率',
  brand_direct_mention_rate: '品牌直达提及率',
  owned_content_citation_rate: '自有内容引用率',
  competitor_citation_rate: '竞品引用率',
  citation_quality_score: '引用质量分',
  citation_rate: '回答引用率',
  top_recommended_rate: '首选推荐率',
  target_first_rank_rate: '首位推荐率',
  target_average_rank: '平均推荐位次',
  opening_mention_rate: '回答开头出现率',
  positive_sentiment_rate: '正面语境占比',
  target_share_of_voice: '品牌声量占比',
  share_of_voice: '声量占比',
  authority_score: '信源权威分',
  valid_samples: '有效样本数',
  total_samples: '总样本数',
  failed_samples: '失败样本数',
  brand_direct_sample_count: '品牌直达样本数',
  natural_sample_count: '自然提问样本数',
  opportunity_count: '机会缺口数',
  competitor_count: '识别竞品数',
  source_count: '引用信源总数',
  core_claim: '核心观点采纳',
  supporting_data: '补充数据采纳',
  link_mention: '链接提及',
};

const cleanNarrative = value => String(value || '')
  .replace(/`/g, '')
  .replace(/\b([a-z]+(?:_[a-z0-9]+)+)\b/gi, (_, token) => INTERNAL_METRIC_LABELS[String(token).toLowerCase()] || '核心指标')
  .replace(/\bnull\b/gi, '暂无数据')
  .replace(/[ \t]+\n/g, '\n')
  .trim();

const SOURCE_LABELS = {
  official: '品牌官方',
  government: '政府机构',
  academic: '学术研究',
  media: '权威媒体',
  industry_media: '行业媒体',
  encyclopedia: '百科知识',
  community: '专业社区',
  commerce: '电商平台',
  social: '社交内容',
  other: '其他来源',
};

const ADOPTION_LABELS = {
  core_claim: '核心观点',
  supporting_data: '补充数据',
  link_mention: '链接提及',
  none: '未采纳',
};

function grade(value) {
  if (value == null) return { label: '待建立基线', tone: 'neutral' };
  if (value >= 75) return { label: '表现稳健', tone: 'good' };
  if (value >= 50) return { label: '具备基础', tone: 'medium' };
  if (value >= 25) return { label: '需要提升', tone: 'warning' };
  return { label: '优先修复', tone: 'critical' };
}

function opportunityRows(results = []) {
  return results.filter(item => {
    const extraction = item?.l1 || {};
    const targetMentioned = extraction.target_metrics?.any_target_mentioned === true;
    const competitor = (extraction.brands || []).some(brand => brand.is_target !== true && Number(brand.mention_count) > 0);
    return !item?.error && !targetMentioned && competitor;
  }).slice(0, 12).map(item => ({
    platform: String(item.platform || ''),
    question: String(item.question || ''),
    competitors: (item.l1?.brands || []).filter(brand => brand.is_target !== true && Number(brand.mention_count) > 0).map(brand => brand.canonical_name).filter(Boolean),
  }));
}

function recommendations(stats = {}, opportunities = [], mode = 'comprehensive', context = {}) {
  const {
    brandName = '目标品牌',
    validPlatforms = [],
    competitors = [],
    sources = [],
    technicalAudit = [],
    answerConcerns = [],
  } = context;
  const topCompetitorNames = competitors.filter(item => !item.is_target).slice(0, 3).map(item => item.brand).filter(Boolean);
  const topThirdPartyDomains = sources.filter(item => item.ownership === 'third_party' && item.authority_score >= 60).slice(0, 3).map(item => item.domain || item.title).filter(Boolean);
  const weakestPlatform = [...validPlatforms].sort((a, b) => n(a.brand_visibility_score) - n(b.brand_visibility_score))[0];
  const strongestPlatform = [...validPlatforms].sort((a, b) => n(b.brand_visibility_score) - n(a.brand_visibility_score))[0];
  const topConcernLabels = answerConcerns.slice(0, 3).map(item => item.topic).filter(Boolean);
  const failedTechLabels = technicalAudit.flatMap(d => (d.checks || []).filter(c => c.status === 'fail' || c.status === 'warning').map(c => `${d.domain} 的${c.label}`)).slice(0, 3);

  const items = [];
  if (mode === 'brand_reputation') items.push({
    priority: 'P0',
    window: '0–30 天',
    title: '建立“品牌靠谱吗”可信证据页',
    problem: `用户已经主动询问「${brandName}」口碑，品牌是否被提及不再是核心；当前正面语境占比为 ${pct(stats.positive_sentiment_rate)}，自有内容引用率为 ${pct(stats.owned_content_citation_rate)}${topConcernLabels.length ? `，AI 重点核查「${topConcernLabels.join('、')}」等维度` : ''}。`,
    action: `围绕「${brandName}怎么样/是否靠谱」发布结构化官方事实总览页，首段给出明确适用人群与预算定位，依次列出核心工艺/产品参数、第三方检测与资质编号、透明价格区间、交付售后承诺、本地真实案例及不适合边界。`,
    deliverable: '品牌可信度事实总览页、资质与检测报告索引页、透明计价与售后边界说明、3 个可核验交付案例。',
    validation: '复测“怎么样、靠谱吗、口碑如何”问题，观察正面语境占比、自有与权威第三方引用率及首选推荐率。',
  });
  if (mode !== 'brand_reputation' && ((stats.brand_mention_rate ?? 0) < 40 || (stats.opening_mention_rate ?? 0) < 25 || opportunities.length)) items.push({
    priority: 'P0',
    window: '0–30 天',
    title: (stats.brand_mention_rate ?? 0) >= 40 && (stats.opening_mention_rate ?? 0) < 25
      ? '抢占高意图问题“开篇定调位”与场景收尾位'
      : '建立高机会问题内容战役',
    problem: `当前品牌提及率为 ${pct(stats.brand_mention_rate)}，回答开头出现率为 ${pct(stats.opening_mention_rate)}，识别到 ${opportunities.length || stats.opportunity_count || 0} 个“竞品在场、品牌缺席”的机会样本${topCompetitorNames.length ? `（主要由 ${topCompetitorNames.join('、')} 占据）` : ''}${weakestPlatform ? `，且在 ${weakestPlatform.label} 上可见度仅 ${score(weakestPlatform.brand_visibility_score)}/100` : ''}。`,
    action: `针对高频品类与场景推荐问题，逐题生产“首段一句话定调结论 + 关键决策参数对比 + 分预算/分场景适配建议”的独立问题事实页${topConcernLabels.length ? `，重点覆盖 AI 反复核验的「${topConcernLabels.join('、')}」` : ''}，让 AI 既能在开头直接摘引品牌定位，也能在结尾按场景推荐「${brandName}」。`,
    deliverable: `优先上线 ${Math.max(5, Math.min(12, opportunities.length || 6))} 篇问题型直答事实页，配套每篇 120 字首屏标准摘要与场景适配表。`,
    validation: `同题复测${weakestPlatform ? `（重点跟踪 ${weakestPlatform.label}）` : ''}，观察品牌提及率、回答开头出现率、首位推荐率与机会缺口收敛幅度。`,
  });
  if ((stats.owned_content_citation_rate ?? 0) < 30) items.push({
    priority: 'P0',
    window: '0–30 天',
    title: '建设品牌官网可引用事实锚点库',
    problem: `自有内容引用率为 ${pct(stats.owned_content_citation_rate)}，AI 回答中的品牌信息高度依赖第三方转述，品牌对核心口径缺少源头控制力${failedTechLabels.length ? `；同时技术检查发现 ${failedTechLabels.join('、')} 待完善` : ''}。`,
    action: `将官网从纯视觉展示改造为 AI 易于抓取和核验的知识原子化事实库：围绕核心产品/工艺标准、透明报价构成、质保条款、本地交付周期与常见问题建立独立静态 HTML 模块，每个核心数据标注口径、时间与凭证编号${failedTechLabels.length ? '，并同步修复站点技术可解析性与结构化标记' : ''}。`,
    deliverable: '1 个品牌核心事实中心页、8–10 个原子化问答与参数模块、结构化 Schema/llms 索引说明及统一更新时间戳。',
    validation: '跟踪自有内容引用率、核心观点采纳占比及品牌事实表述准确率。',
  });
  if ((stats.citation_quality_score ?? 0) < 75) items.push({
    priority: 'P1',
    window: '31–60 天',
    title: '补强高权重行业垂媒与权威第三方信源矩阵',
    problem: `当前引用质量分为 ${score(stats.citation_quality_score)}/100，信源结构偏重低权威或碎片化渠道，权威背书厚度不足以支撑高置信度首位推荐。`,
    action: `参考本次 AI 高频采信的权威/行业渠道${topThirdPartyDomains.length ? `（如 ${topThirdPartyDomains.join('、')} 等同级高权重媒体与专业社区）` : '（行业垂直媒体、权威资讯门户与专业社区）'}，布局横向评测、选购标准解读与真实交付案例稿件，并确保第三方稿件中的核心事实口径与官网事实库严格一致。`,
    deliverable: '分平台高权重目标媒体投放清单、3–5 篇行业标准/横评深度稿、第三方事实口径一致性核对表。',
    validation: '观察引用质量分、权威/行业媒体信源占比及跨平台可见度提升幅度。',
  });
  if ((stats.competitor_citation_rate ?? 0) > (stats.owned_content_citation_rate ?? 0) || (stats.competitor_count || 0) > 0) items.push({
    priority: 'P1',
    window: '31–60 天',
    title: '建立分场景竞品差异化对比证据矩阵',
    problem: `本次共识别 ${stats.competitor_count || 0} 个竞争品牌${topCompetitorNames.length ? `（头部竞品包括 ${topCompetitorNames.join('、')}）` : ''}，竞品内容引用率为 ${pct(stats.competitor_citation_rate)}。`,
    action: `摒弃无法核验的绝对化营销口号，按用户真实决策分流维度（预算档位、适用场景、核心工艺/服务模式差异）建立「${brandName}」与头部竞品的客观选型对照页，清晰界定各自适用边界与「${brandName}」的差异化确定性优势。`,
    deliverable: `1 套核心维度选型对比总表、3–5 篇细分场景选型对比指南及统一对外事实口径卡。`,
    validation: '观察目标品牌声量占比、对比与推荐类问题首位推荐率及竞品独占样本占比。',
  });
  items.push({
    priority: 'P2',
    window: '61–90 天',
    title: '建立跨平台固定基线复测与内容迭代闭环',
    problem: `${strongestPlatform && weakestPlatform && strongestPlatform.platform !== weakestPlatform.platform ? `当前 ${strongestPlatform.label} 与 ${weakestPlatform.label} 表现存在明显分化，且` : ''}各 AI 平台的联网检索索引与排序偏好持续演进，单点优化需通过周期复测验证闭环。`,
    action: '固定核心问题集、目标平台、重复轮次与品牌别名口径，按双周/月度执行同口径复测；对提及率下滑或新出现的竞品占位问题及时触发内容补位。',
    deliverable: '固定基线问题库与复测日历、分平台可见度追踪看板、季度 GEO 内容资产复盘报告。',
    validation: '持续跟踪品牌综合可见度、自然提及率、自有内容引用率与各平台水位收敛情况。',
  });
  return items.slice(0, 5);
}

function buildEffectivePlatformNarratives(rawNarratives = [], validPlatforms = [], platformContentPreferences = [], brandName = '目标品牌') {
  const cleaned = (Array.isArray(rawNarratives) ? rawNarratives : []).slice(0, 10).map(item => ({
    platform: cleanNarrative(item?.platform),
    analysis: cleanNarrative(item?.analysis),
  })).filter(item => item.platform && item.analysis);

  /* 若只有单平台或模型已按具体平台给出有效分项解读，优先保留并补齐漏掉的活跃平台 */
  const genericOnly = cleaned.length === 1 && /全平台|综合|整体|全部平台/.test(cleaned[0].platform) && validPlatforms.length > 1;
  const byPlatform = new Map();
  if (!genericOnly) {
    for (const entry of cleaned) byPlatform.set(entry.platform.toLowerCase(), entry);
  }
  if (validPlatforms.length <= 1 && cleaned.length) return cleaned;

  const avgVisibility = validPlatforms.length
    ? validPlatforms.reduce((sum, item) => sum + n(item.brand_visibility_score), 0) / validPlatforms.length
    : 0;

  const output = [...cleaned.filter(() => !genericOnly)];
  for (const pf of validPlatforms) {
    const label = String(pf.label || pf.platform || '').trim();
    const key = label.toLowerCase();
    const idKey = String(pf.platform || '').toLowerCase();
    const alreadyCovered = [...byPlatform.keys()].some(k => k === key || k === idKey || k.includes(key) || key.includes(k));
    if (alreadyCovered) continue;

    const pref = platformContentPreferences.find(item => item.platform === pf.platform || item.label === label);
    const topFamilies = (pref?.families || []).slice(0, 3).map(f => f.name).filter(Boolean);
    const topStructures = (pref?.structures || []).slice(0, 3).map(s => s.name).filter(Boolean);
    const vis = n(pf.brand_visibility_score);
    const positionTone = validPlatforms.length > 1
      ? (vis >= avgVisibility + 5 ? '处于跨平台相对优势梯队' : vis <= avgVisibility - 5 ? '属于当前跨平台短板洼地' : '处于跨平台中游水位')
      : '构成当前单平台监测基线';
    const citeNote = pf.owned_content_citation_rate > 0
      ? `自有内容引用率为 ${pct(pf.owned_content_citation_rate)}（引用质量分 ${score(pf.citation_quality_score)}/100），已初步建立官方信源触达`
      : (pf.citation_quality_score != null
        ? `自有内容引用率为 0%（外部引用质量分 ${score(pf.citation_quality_score)}/100），回答完全依赖第三方信源转述`
        : '本次回答未检出显式外部网页引用卡片，模型更多依赖内置知识与联网摘要合成');
    const prefNote = topFamilies.length
      ? `从实际打开的引用样本看，该平台偏好采信${topFamilies.join('、')}等来源${topStructures.length ? `，且更青睐「${topStructures.join('、')}」类文章结构` : ''}；建议针对该生态精准投放结构化事实稿。`
      : '建议优先在该平台高频采信的行业垂媒与官方阵地补齐“首段直接结论 + 可核验参数”内容，提升检索召回权重。';
    output.push({
      platform: label,
      analysis: `${label}本次共采集 ${pf.valid_samples} 条有效回答，「${brandName}」品牌可见度为 ${score(pf.brand_visibility_score)}/100（品牌提及率 ${pct(pf.brand_mention_rate)}），${positionTone}。在信源支撑上，${citeNote}。${prefNote}`,
    });
  }
  return output;
}

function buildFallbackDiagnosticNarrative({ brandName = '目标品牌', stats = {}, validPlatforms = [], clusterMetrics = [], competitors = [], sources = [], opportunities = [], isBrandReputation = false } = {}) {
  if (!n(stats.valid_samples)) return { diagnosticEssay: '', contentStrategyEssay: '' };
  const topComps = competitors.filter(item => !item.is_target).slice(0, 3);
  const topSources = sources.slice(0, 3);
  const strongest = [...validPlatforms].sort((a, b) => n(b.brand_visibility_score) - n(a.brand_visibility_score))[0];
  const weakest = [...validPlatforms].sort((a, b) => n(a.brand_visibility_score) - n(b.brand_visibility_score))[0];
  const activeClusters = (clusterMetrics || []).filter(item => item.valid_samples > 0);
  const strongestCluster = [...activeClusters].sort((a, b) => n(b.brand_visibility_score) - n(a.brand_visibility_score))[0];
  const weakestCluster = [...activeClusters].sort((a, b) => n(a.brand_visibility_score) - n(b.brand_visibility_score))[0];

  const p1 = isBrandReputation
    ? `从本次 ${stats.valid_samples} 条品牌口碑与可信度有效样本来看，「${brandName}」在用户主动点名咨询场景下的正面语境占比为 ${pct(stats.positive_sentiment_rate)}，首选推荐率为 ${pct(stats.top_recommended_rate)}，可信证据引用质量分为 ${score(stats.citation_quality_score)}/100。在品牌已被明确点名的前提下，AI 是否提及品牌不再构成区分度，真正决定用户转化信心的是回答能否给出可交叉核验的产品参数、资质报告、真实交付口碑与清晰适用边界。`
    : `从本次覆盖 ${Math.max(1, validPlatforms.length)} 个平台、共 ${stats.valid_samples} 条有效样本的整体盘面来看，「${brandName}」综合品牌可见度为 ${score(stats.brand_visibility_score)}/100，整体品牌提及率为 ${pct(stats.brand_mention_rate)}${stats.natural_mention_rate != null ? `（其中非品牌词自然提及率为 ${pct(stats.natural_mention_rate)}）` : ''}，在全部品牌提及中占据 ${pct(stats.target_share_of_voice)} 的声量份额。这一表现说明品牌在当前 AI 生成式检索生态中${n(stats.brand_mention_rate) >= 50 ? '已建立起被模型主动召回的认知基本盘' : n(stats.brand_mention_rate) >= 20 ? '具备初步曝光触点但尚未进入稳定推荐池' : '仍处于明显失语状态，亟需补齐基础事实触点'}。`;

  const p2 = `深入拆解指标内部结构，可以清晰看到“被提及”与“强推荐、强背书”之间的双重结构性落差。其一是位置与首位度落差：当前品牌回答开头出现率为 ${pct(stats.opening_mention_rate)}，首位推荐率为 ${pct(stats.target_first_rank_rate)}${stats.target_average_rank != null ? `（平均推荐位次第 ${score(stats.target_average_rank)} 位）` : ''}，反映出品牌更多是在回答中后段作为补充选项出现，尚未稳定抢占首段定调位；其二是信源控制力落差：虽然回答整体引用率达 ${pct(stats.citation_rate)}，但品牌自有内容引用率仅为 ${pct(stats.owned_content_citation_rate)}，意味着 AI 对「${brandName}」的描述主要依赖外部渠道二手转述，品牌官方事实源尚未成为模型的直接定锚依据。`;

  const compClause = topComps.length
    ? `头部竞品如 ${topComps.map(c => `${c.brand}（声量占比 ${c.sharePct}%）`).join('、')} 已形成持续同场挤压，并在 ${opportunities.length || stats.opportunity_count || 0} 个有效样本中实现了“竞品在场而${brandName}缺席”的独占曝光`
    : `当前识别到 ${stats.competitor_count || 0} 个同场竞争品牌，市场推荐位争夺呈现多品牌分流态势`;
  const sourceClause = topSources.length
    ? `同时，高权重引用集中于 ${topSources.map(s => `${s.domain || s.title}（${s.typeLabel}，权重 ${s.authority_score}）`).join('、')} 等来源`
    : '同时，现有外部引用信源的权威层级仍有较大上探空间';
  const platformClause = strongest && weakest && strongest.platform !== weakest.platform
    ? `跨平台维度上，${strongest.label}（可见度 ${score(strongest.brand_visibility_score)}/100）与 ${weakest.label}（可见度 ${score(weakest.brand_visibility_score)}/100）分化显著，背后对应各平台检索信源池与结构偏好的差异。`
    : '后续需持续固定问题基线开展多轮跨平台追踪，以巩固统计稳定性。';
  const clusterClause = activeClusters.length >= 2 && strongestCluster && weakestCluster && strongestCluster.id !== weakestCluster.id
    ? `从用户决策链路拆解，品牌在「${strongestCluster.shortTitle}」环节相对占优（可见度 ${score(strongestCluster.brand_visibility_score)}/100），但在「${weakestCluster.shortTitle}」环节明显失守（可见度仅 ${score(weakestCluster.brand_visibility_score)}/100，机会缺口 ${weakestCluster.opportunity_count || 0} 条），成为拖累整体转化的核心短板。`
    : '';
  const p3 = `从竞争格局与信源生态进一步归因，${compClause}。${sourceClause}，决定了谁能率先在权威行业媒体与官方事实页铺设高密度、可核验的结构化证据，谁就能在模型检索重排中占据更高置信度。${platformClause}${clusterClause}`;

  const traits = (stats.content_traits || []).slice(0, 4).map(t => t.trait).filter(Boolean);
  const s1 = `围绕上述诊断暴露的“开篇定调不足”与“自有信源失语”两大核心症结，「${brandName}」的内容策略应从传统的泛品牌宣传转向面向 AI 检索与摘引的“知识原子化事实工程”。第一步是重构首屏直答结构：针对用户高频选型与对比提问，用 80–120 字在文章首段直接给出包含品牌定位、核心差异化优势与明确适用人群的结论句，降低大模型抽取首段定调观点的语义成本。`;
  const s2 = `第二步是打通“官网事实锚点 + 高权重第三方信源放大”的双层证据链。一方面在品牌官网建设独立静态问答页与参数核验表，将工艺标准、价格区间、检测认证编号与质保边界结构化呈现，补齐 ${pct(stats.owned_content_citation_rate)} 的自有引用短板；另一方面围绕 AI 高频采信的行业垂直媒体与权威资讯渠道同步投放同口径横评与案例实证稿，形成多源交叉印证。`;
  const s3 = `第三步是严格对齐 AI 偏好的高采纳内容形态${traits.length ? `（本次高采纳回答高频呈现「${traits.join('、')}」等特征）` : ''}。每篇内容资产均应配备分场景选型对照表、量化事实清单与标准 FAQ 模块，剔除无依据的空泛修辞，使每一处品牌主张都能作为独立事实块被不同平台稳定检索、核验与推荐。`;

  return {
    diagnosticEssay: [p1, p2, p3].join('\n\n'),
    contentStrategyEssay: [s1, s2, s3].join('\n\n'),
  };
}

function buildFallbackContentIntelligenceFromResults({ brandName = '目标品牌', results = [], stats = {}, opportunities = [], sourceResearch = [] } = {}) {
  const validAnswers = (results || []).filter(r => !r?.error && String(r?.answer?.text ?? r?.answer ?? '').trim().length >= 30);
  if (!validAnswers.length) return { answerConcerns: [], professionalTerms: [], queryBriefs: [] };

  const CONCERN_PATTERNS = [
    { topic: '环保等级与检测报告核验', re: /环保|甲醛|检测报告|ENF|F4星|CMA|CNAS|无醛|净醛/i, why: 'AI 将可核验的环保等级与批次检测编号作为推荐安全底线。' },
    { topic: '透明报价与增项边界管控', re: /报价|价格|单价|预算|增项|闭口合同|套餐|性价比|元\/㎡/i, why: '计价口径与隐形增项边界直接决定 AI 在预算分档推荐中的归类。' },
    { topic: '核心工艺与材料耐用防潮', re: /工艺|封边|PUR|激光封边|板材|五金|防潮|梅雨|厚度|背板/i, why: '具体工艺参数是模型区分品牌专业度与地域适配性的核心硬指标。' },
    { topic: '本地工厂产能与交付周期', re: /本地工厂|自有工厂|源头工厂|直营|交付|工期|验厂|车间/i, why: '供应链直营与确定性工期是本土品牌建立差异化推荐位的关键证据。' },
    { topic: '自有安装团队与售后质保条款', re: /安装|售后|质保|返工|响应|合同|验收|维权/i, why: '交付落地与明确质保年限能够显著降低 AI 推荐时的风险保留表述。' },
    { topic: '空间方案设计与一体化落地', re: /设计|门墙柜|一体化|收纳|小户型|老房|大平层|别墅|还原度/i, why: '按户型与居住场景细分适配能力有助于抢占场景化收尾推荐位。' },
  ];

  const TERM_PATTERNS = [
    { term: 'ENF级环保标准', re: /ENF\s*级?/i, advice: '明确标注基材环保等级并附带 CMA/CNAS 检测报告编号与适用系列。' },
    { term: 'PUR / 激光封边', re: /PUR|激光封边/i, advice: '对比说明封边工艺的耐湿热与防开胶参数，绑定梅雨季等高湿地域场景。' },
    { term: '闭口合同零增项', re: /闭口合同|零增项|0增项/i, advice: '列出标准报价包含的五金、抽屉、见光板与安装明细，明确不加价承诺。' },
    { term: '投影面积 / 展开面积计价', re: /投影面积|展开面积|投影单价/i, advice: '清晰给出不同系列按投影/展开面积的透明价格区间与换算规则。' },
    { term: '门墙柜一体化', re: /门墙柜一体|柜墙门一体/i, advice: '结合实景完工案例说明同色配套、收口工艺与交付协同流程。' },
    { term: 'CMA / CNAS 检测认证', re: /CMA|CNAS|第三方检测/i, advice: '在官网事实页提供可查询的检测证书摘要、检测时间与批次同源说明。' },
    { term: '自有安装班组', re: /自有安装|自有团队|自有技师/i, advice: '量化说明安装团队管理标准、验收节点及售后响应时效（如 24–48 小时）。' },
    { term: '板材品牌授权可溯源', re: /授权|可溯源|爱格|克诺斯邦|万华|兔宝宝/i, advice: '公示合作品牌官方授权链路与防伪查询方式，增强第三方可信背书。' },
  ];

  const answerConcerns = CONCERN_PATTERNS.map(item => {
    const matched = validAnswers.filter(r => item.re.test(String(r?.answer?.text ?? r?.answer ?? '')));
    return { topic: item.topic, evidence_count: matched.length, why_it_matters: item.why };
  }).filter(item => item.evidence_count > 0).sort((a, b) => b.evidence_count - a.evidence_count);

  /* 若通用行业未命中预设家装词条，则从 L1 抽取的高频内容形态生成决策关注点 */
  if (!answerConcerns.length && (stats.content_traits || []).length) {
    for (const trait of stats.content_traits.slice(0, 6)) {
      answerConcerns.push({
        topic: `${trait.trait}型可核验证据`,
        evidence_count: trait.count,
        why_it_matters: 'AI 在整合多源信息时优先采信结构清晰、可独立核验的事实表达。',
      });
    }
  }

  const professionalTerms = TERM_PATTERNS.map(item => {
    const matched = validAnswers.filter(r => item.re.test(String(r?.answer?.text ?? r?.answer ?? '')));
    return { term: item.term, evidence_count: matched.length, content_advice: item.advice };
  }).filter(item => item.evidence_count > 0).sort((a, b) => b.evidence_count - a.evidence_count);

  const uniqueQuestions = [...new Set(validAnswers.map(r => String(r.question || '').trim()).filter(Boolean))].slice(0, 6);
  const openedDomains = [...new Set((sourceResearch || []).filter(s => s.opened && s.domain).map(s => s.domain))].slice(0, 3);
  const defaultConcerns = answerConcerns.slice(0, 4).map(c => c.topic);
  const defaultTerms = professionalTerms.slice(0, 5).map(t => t.term);

  const queryBriefs = uniqueQuestions.map(question => {
    const opp = opportunities.find(o => o.question === question);
    const missing = [];
    if ((stats.owned_content_citation_rate ?? 0) < 20) missing.push(`官网针对「${question}」的独立直答事实页`);
    if (opp?.competitors?.length) missing.push(`与 ${opp.competitors.slice(0, 3).join('、')} 的客观参数与适用场景对照表`);
    missing.push('带编号的资质/检测凭证与透明计价边界说明');
    return {
      question,
      intent: '选型决策与品牌对比',
      ai_concerns: defaultConcerns.length ? defaultConcerns : ['适用人群与核心定位', '关键参数与价格透明度', '交付保障与真实案例'],
      missing_evidence: missing,
      local_factors: [],
      recommended_title: `${question.replace(/[？?]+$/, '')}：核心筛选标准、预算分档与「${brandName}」核验指南`,
      recommended_structure: [
        `首屏直接结论（100 字内点明选型主线与「${brandName}」适配人群）`,
        '关键决策维度与量化核验标准对照表',
        `分预算/分需求梯队客观对比（明确「${brandName}」差异化优势与适用边界）`,
        '交付流程、质保条款与本地完工实证案例',
        '高频避坑 FAQ（签约前必核清单）',
      ],
      required_terms: defaultTerms.length ? defaultTerms : ['适用场景', '核心参数', '透明计价', '质保承诺'],
      source_targets: ['品牌官网事实中心', ...(openedDomains.length ? openedDomains : ['行业垂直媒体评测频道', '权威资讯门户'])],
    };
  });

  return { answerConcerns, professionalTerms, queryBriefs };
}

function reportLinks(results, research, platforms) {
  const urls = new Map();
  for (const item of results) {
    if (item.error || item.status === 'failed') continue;
    for (const source of item.citations?.items || []) {
      let url;
      try { url = new URL(source.url); } catch { continue; }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      const key = url.href;
      const row = urls.get(key) || { url: key, title: source.title || url.hostname, labels: new Set(), status: '未读取正文' };
      row.labels.add(platforms.find(p => p.platform === item.platform)?.label || item.platform);
      const reading = research.find(entry => entry.url === source.url);
      if (reading?.opened) row.status = '已读取正文';
      else if (reading && row.status !== '已读取正文') row.status = '未取得正文';
      urls.set(key, row);
    }
  }
  return [...urls.values()].map(row => ({ ...row, labels: [...row.labels].join('、') }));
}

export function buildProfessionalGeoReportData({
  brandName = '目标品牌',
  platforms = [],
  createdAt = new Date().toISOString(),
  stats = {},
  platformMetrics = [],
  clusterMetrics = null,
  results = [],
  technicalAudit = [],
  modelNarrative = null,
  contentPreferences = [],
  contentIntelligence = null,
  sourceResearch = [],
  sampleMaturity = null,
  analysisError = '',
} = {}) {
  const intentSummary = summarizeQuestionIntents(results, [brandName]);
  const reportMode = intentSummary.mode;
  const modeConfig = REPORT_MODES[reportMode] || REPORT_MODES.comprehensive;
  const isBrandReputation = reportMode === 'brand_reputation';
  const opportunities = opportunityRows(results);
  const resolvedClusterMetrics = Array.isArray(clusterMetrics) && clusterMetrics.length
    ? clusterMetrics
    : aggregateClusterMetrics(results, [brandName]);
  const visibilityGrade = grade(stats.brand_visibility_score);
  const reportGrade = isBrandReputation ? grade(stats.citation_quality_score) : visibilityGrade;
  const validPlatforms = platformMetrics.filter(item => item.valid_samples > 0);
  const strongest = [...validPlatforms].sort((a, b) => n(b.brand_visibility_score) - n(a.brand_visibility_score))[0];
  const weakest = [...validPlatforms].sort((a, b) => n(a.brand_visibility_score) - n(b.brand_visibility_score))[0];
  const sources = (stats.source_authority_ranking || []).slice(0, 10).map(item => ({ ...item, typeLabel: SOURCE_LABELS[item.source_type] || '其他来源' }));
  const competitors = (stats.brand_voice_ranking || []).slice(0, 10).map(item => ({ ...item, sharePct: Math.round(n(item.share_of_voice) * 10000) / 100 }));
  const topRivals = competitors.filter(item => !item.is_target).slice(0, 3).map(item => item.brand).filter(Boolean);
  const modelJudgement = cleanNarrative(modelNarrative?.executive_judgement);
  const semanticPreferences = Array.isArray(contentIntelligence?.platform_preferences) ? contentIntelligence.platform_preferences : [];
  const platformContentPreferences = (contentPreferences || []).map(item => {
    const semantic = semanticPreferences.find(entry => entry.platform === item.label || entry.platform === item.platform);
    return { ...item, semantic: semantic || null };
  });

  const fallbackCI = buildFallbackContentIntelligenceFromResults({ brandName, results, stats, opportunities, sourceResearch });
  const answerConcerns = (Array.isArray(contentIntelligence?.answer_concerns) && contentIntelligence.answer_concerns.length)
    ? contentIntelligence.answer_concerns
    : fallbackCI.answerConcerns;
  const professionalTerms = (Array.isArray(contentIntelligence?.professional_terms) && contentIntelligence.professional_terms.length)
    ? contentIntelligence.professional_terms
    : fallbackCI.professionalTerms;
  const queryBriefs = (Array.isArray(contentIntelligence?.query_briefs) && contentIntelligence.query_briefs.length)
    ? contentIntelligence.query_briefs
    : fallbackCI.queryBriefs;

  const fallbackNarrative = buildFallbackDiagnosticNarrative({
    brandName, stats, validPlatforms, clusterMetrics: resolvedClusterMetrics, competitors, sources, opportunities, isBrandReputation,
  });
  const diagnosticEssay = cleanNarrative(modelNarrative?.diagnostic_essay) || fallbackNarrative.diagnosticEssay;
  const contentStrategyEssay = cleanNarrative(modelNarrative?.content_strategy_essay) || fallbackNarrative.contentStrategyEssay;
  const effectivePlatformNarratives = buildEffectivePlatformNarratives(
    modelNarrative?.platform_narratives, validPlatforms, platformContentPreferences, brandName,
  );
  const builtRecommendations = recommendations(stats, opportunities, reportMode, {
    brandName, validPlatforms, competitors, sources, technicalAudit, answerConcerns,
  });

  const executive = isBrandReputation ? [
    `本次针对「${brandName}」的品牌认知与信任判断共采集 ${stats.valid_samples || 0} 条有效回答；由于用户已在问题中点名品牌，品牌提及率不用于判断自然曝光，诊断聚焦于 AI 的评价倾向、推荐优先级与可核验证据链。`,
    modelJudgement || `当前正面语境占比为 ${pct(stats.positive_sentiment_rate)}，首选推荐率为 ${pct(stats.top_recommended_rate)}，回答引用率为 ${pct(stats.citation_rate)}，自有内容引用率为 ${pct(stats.owned_content_citation_rate)}（引用质量分 ${score(stats.citation_quality_score)}/100）。`,
    `要让 AI 给出更具确定性的“靠谱”判断，关键在于补齐官网与权威第三方同口径的资质检测报告、透明价格边界、交付售后条款及本地真实案例。`,
  ] : (modelJudgement ? [
    `本次针对「${brandName}」覆盖 ${platforms.length || validPlatforms.length || 1} 个 AI 平台、共获得 ${stats.valid_samples || 0} 条有效回答，综合品牌可见度为 ${score(stats.brand_visibility_score)}/100（当前评级：${visibilityGrade.label}）。`,
    modelJudgement,
    strongest && weakest && strongest.platform !== weakest.platform
      ? `跨平台表现呈现分化：${strongest.label} 可见度相对领先（${score(strongest.brand_visibility_score)}/100），${weakest.label} 相对薄弱（${score(weakest.brand_visibility_score)}/100）；建议结合下文分平台信源偏好与 90 天路线图优先执行「${builtRecommendations[0]?.title || '高机会问题内容补位'}」。`
      : `下一步建议围绕下文识别的结构短板与逐题内容方案，优先推进「${builtRecommendations[0]?.title || '可引用事实库建设'}」，并以固定问题基线周期复测。`,
  ] : [
    `本次针对「${brandName}」覆盖 ${platforms.length || validPlatforms.length || 1} 个 AI 平台，共获得 ${stats.valid_samples || 0} 条有效回答；品牌综合可见度为 ${score(stats.brand_visibility_score)}/100，整体处于“${visibilityGrade.label}”阶段。`,
    `核心结构矛盾体现在“提及”与“首位背书”的脱节：品牌提及率为 ${pct(stats.brand_mention_rate)}（回答开头出现率 ${pct(stats.opening_mention_rate)}），而自有内容引用率为 ${pct(stats.owned_content_citation_rate)}（引用质量分 ${score(stats.citation_quality_score)}/100）${topRivals.length ? `，同时面临 ${topRivals.join('、')} 等竞品的同场声量分流` : ''}。`,
    strongest && weakest && strongest.platform !== weakest.platform
      ? `跨平台对比上，${strongest.label}（可见度 ${score(strongest.brand_visibility_score)}/100）表现最优，${weakest.label}（可见度 ${score(weakest.brand_visibility_score)}/100）有待重点补强；建议优先落地「${builtRecommendations[0]?.title || '高机会问题事实页'}」以打通首段定调与官方信源引用。`
      : `当前平台样本聚焦于建立监测基线，建议优先推进「${builtRecommendations[0]?.title || '品牌可引用事实库建设'}」并保持同题周期复测。`,
  ]);
  return {
    brandName,
    title: `${brandName} ${modeConfig.titleSuffix}`,
    subtitle: modeConfig.subtitle,
    reportMode,
    reportModeLabel: modeConfig.label,
    intentSummary,
    createdAt,
    platformNames: platforms,
    stats,
    sourceLinks: reportLinks(results, sourceResearch, platformMetrics),
    platformMetrics: platformMetrics.map(item => item.valid_samples ? item : {
      ...item, brand_visibility_score: null, brand_mention_rate: null, owned_content_citation_rate: null, citation_quality_score: null,
    }),
    clusterMetrics: resolvedClusterMetrics,
    executive,
    grade: reportGrade,
    headlineScore: isBrandReputation ? stats.citation_quality_score : stats.brand_visibility_score,
    headlineLabel: isBrandReputation ? '可信证据质量 / 100' : '品牌可见度 / 100',
    kpis: isBrandReputation ? [
      { label: '正面语境占比', value: pct(stats.positive_sentiment_rate), note: 'AI 提及品牌时采用正面评价的比例' },
      { label: '回答引用率', value: pct(stats.citation_rate), note: '回答是否给出可核验来源' },
      { label: '自有内容引用率', value: pct(stats.owned_content_citation_rate), note: '品牌官网或自有资料成为依据的比例' },
      { label: '引用质量分', value: score(stats.citation_quality_score), unit: '/ 100', note: '来源权威性与答案支撑力度' },
      { label: '首选推荐率', value: pct(stats.top_recommended_rate), note: '品牌被作为优先选择推荐的比例' },
    ] : [
      { label: '品牌可见度', value: score(stats.brand_visibility_score), unit: '/ 100', note: '提及、推荐与声量综合表现' },
      { label: '品牌提及率', value: pct(stats.brand_mention_rate), note: '有效回答中出现品牌的比例' },
      { label: '自有内容引用率', value: pct(stats.owned_content_citation_rate), note: '品牌自有域名成为信源的比例' },
      { label: '引用质量分', value: score(stats.citation_quality_score), unit: '/ 100', note: '来源权威性与支撑力度' },
      { label: '竞品引用率', value: pct(stats.competitor_citation_rate), note: '竞品内容进入答案信源的比例' },
    ],
    visibilityDiagnostics: isBrandReputation ? [
      { label: '平均推荐位次', value: stats.target_average_rank == null ? '暂无数据' : `第 ${score(stats.target_average_rank)} 位`, note: '仅统计回答中可识别的品牌排序' },
      { label: '首位推荐率', value: pct(stats.target_first_rank_rate), note: '品牌被列为第一选择的比例' },
      { label: '回答开头出现率', value: pct(stats.opening_mention_rate), note: '品牌首次出现在回答前 25% 的比例' },
      { label: '正面语境占比', value: pct(stats.positive_sentiment_rate), note: '品牌提及语境为正面的比例' },
      { label: '回答引用率', value: pct(stats.citation_rate), note: '回答提供可核验来源的比例' },
      { label: '自有内容引用率', value: pct(stats.owned_content_citation_rate), note: '品牌官网与自有证据成为依据的比例' },
    ] : [
      { label: '平均推荐位次', value: stats.target_average_rank == null ? '暂无数据' : `第 ${score(stats.target_average_rank)} 位`, note: '仅统计回答中可识别的品牌排序' },
      { label: '首位推荐率', value: pct(stats.target_first_rank_rate), note: '被提及时位列第一的比例' },
      { label: '回答开头出现率', value: pct(stats.opening_mention_rate), note: '品牌首次出现在回答前 25% 的比例' },
      { label: '正面语境占比', value: pct(stats.positive_sentiment_rate), note: '品牌提及语境为正面的比例' },
      { label: '自然提及率', value: pct(stats.natural_mention_rate), note: '问题未点名品牌时的提及表现' },
      { label: '品牌直达提及率', value: pct(stats.brand_direct_mention_rate), note: '问题点名品牌时的提及表现' },
    ],
    scoringMethodology: isBrandReputation ? [
      { metric: '正面语境占比', formula: '正面评价样本 ÷ 有品牌评价的有效样本', reason: '判断 AI 对品牌的整体印象，而不是只判断品牌是否被点名' },
      { metric: '可信证据质量', formula: '来源权威性 + 对答案的支撑关系 − 未验证来源', reason: '“靠谱”结论必须建立在检测报告、案例、官方说明或可信第三方证据上' },
      { metric: '首选推荐率', formula: '品牌被列为优先选择的样本 ÷ 有效样本', reason: '区分“被讨论”与“被实际推荐”' },
    ] : [
      { metric: '品牌可见度', formula: '品牌提及率 45% + 首选推荐率 25% + 品牌声量占比 30%', reason: '同时衡量是否出现、是否优先推荐、在竞争品牌中的相对份额' },
      { metric: '引用质量分', formula: '来源类型基础分 + 答案支撑加分 − 未验证来源扣分', reason: '政府/学术/官方/权威媒体权重高于社区、聚合和不可验证来源' },
      { metric: '平台综合结果', formula: '各平台真实有效样本合并统计，同时保留平台分项', reason: '综合值用于管理层概览，分平台值用于定位差异与制定策略' },
    ],
    sources,
    competitors,
    adoption: (stats.content_adoption || []).map(item => ({ ...item, label: ADOPTION_LABELS[item.form] || item.form })),
    traits: (stats.content_traits || []).slice(0, 10),
    opportunities,
    recommendations: builtRecommendations,
    brandTrust: isBrandReputation ? {
      explanation: '品牌认知问题中，品牌名称由用户主动提供，因此“是否提及品牌”天然偏高。可信度诊断应重点观察评价语气、推荐条件、证据来源和是否说明限制条件。',
      evidenceChain: [
        { label: '品牌自有证据', value: pct(stats.owned_content_citation_rate), note: '官网、产品页、检测报告和服务说明' },
        { label: '第三方可信证据', value: `${(stats.source_authority_ranking || []).filter(item => item.ownership === 'third_party' && item.authority_score >= 75).length} 个`, note: '权威媒体、行业机构、政府或研究来源' },
        { label: '正面评价', value: pct(stats.positive_sentiment_rate), note: 'AI 对品牌特点、质量和服务的正面表达' },
        { label: '优先推荐', value: pct(stats.top_recommended_rate), note: 'AI 是否把品牌列为优先选择' },
      ],
      answerFramework: [
        '先给出有条件的直接结论：在什么需求和预算下值得考虑。',
        '说明品牌特点与目标人群，避免只写“品质好、服务好”。',
        '列出板材、环保、检测报告、设计、安装、交付和售后证据。',
        '给出价格区间、影响价格的因素和适用条件。',
        '引用本地真实案例与第三方来源，同时说明限制和不适合的情况。',
      ],
    } : null,
    technicalAudit,
    expertFindings: (Array.isArray(modelNarrative?.strategic_findings) ? modelNarrative.strategic_findings : []).slice(0, 5).map(item => ({
      title: cleanNarrative(item?.title),
      evidence: cleanNarrative(item?.evidence),
      implication: cleanNarrative(item?.implication),
    })).filter(item => item.title && item.evidence && item.implication),
    riskNotes: (Array.isArray(modelNarrative?.risk_notes) ? modelNarrative.risk_notes : []).slice(0, 6).map(cleanNarrative).filter(Boolean),
    diagnosticEssay,
    platformNarratives: effectivePlatformNarratives,
    contentStrategyEssay,
    exampleRecommendations: (Array.isArray(modelNarrative?.example_recommendations) ? modelNarrative.example_recommendations : []).slice(0, 6).map(item => ({
      scenario: cleanNarrative(item?.scenario),
      example: cleanNarrative(item?.example),
      rationale: cleanNarrative(item?.rationale),
    })).filter(item => item.scenario && item.example),
    platformContentPreferences,
    answerConcerns,
    professionalTerms,
    queryBriefs,
    contentLimitations: Array.isArray(contentIntelligence?.limitations) ? contentIntelligence.limitations : [],
    openedSourceCount: (sourceResearch || []).filter(item => item.opened).length,
    sampleMaturity,
    analysisError: cleanNarrative(analysisError),
    methodology: [
      '同一问题在同一平台的重复回答作为独立样本，用于降低单次回答随机性。',
      '品牌提及、信源 URL、平台与回答证据来自真实采集记录；比例、排名和得分由程序计算。',
      '大模型只用于语义抽取与解释，不直接生成统计数字。',
      `平台内容偏好基于 ${sourceResearch.filter(item => item.opened).length} 篇实际成功打开的引用文章；无法打开的来源不参与结构偏好结论。`,
      '本报告反映检测时间点的公开答案表现，不等同于平台官方立场或长期稳定排名。',
    ],
  };
}

function barRows(items, valueKey, labelKey, suffix = '') {
  const max = Math.max(1, ...items.map(item => n(item[valueKey])));
  return items.map(item => item[valueKey] == null
    ? `<div class="bar-row"><div class="bar-copy"><span>${escapeHtml(item[labelKey])}</span><b>暂无数据</b></div></div>`
    : `<div class="bar-row"><div class="bar-copy"><span>${escapeHtml(item[labelKey])}</span><b>${escapeHtml(item[valueKey])}${suffix}</b></div><div class="bar-track"><i style="width:${Math.max(0, n(item[valueKey]) / max * 100)}%"></i></div></div>`).join('');
}

export function buildProfessionalGeoReportHtml(report = {}) {
  const stats = report.stats || {};
  const platformBars = (report.platformMetrics || []).map(item => ({ label: item.label, visibility: item.brand_visibility_score, citation: item.owned_content_citation_rate }));
  const clusterRows = Array.isArray(report.clusterMetrics) && report.clusterMetrics.length >= 2 ? report.clusterMetrics : [];
  const clusterHtml = clusterRows.length
    ? `<div class="section"><div class="section-head"><h2>决策链路分环节可见度热力图</h2><small>Decision-Chain Heatmap</small></div><table class="data-table"><thead><tr><th>决策环节</th><th>问题数</th><th>有效样本</th><th>品牌可见度</th><th>品牌提及率</th><th>自有引用率</th><th>机会缺口</th><th>环节状态</th></tr></thead><tbody>${clusterRows.map(item => `<tr><td><b>${escapeHtml(item.shortTitle || item.title)}</b></td><td>${item.questionCount || 0}</td><td>${item.valid_samples || 0}</td><td><b>${score(item.brand_visibility_score)}</b></td><td>${pct(item.brand_mention_rate)}</td><td>${pct(item.owned_content_citation_rate)}</td><td>${item.opportunity_count || 0}</td><td><span class="tag">${escapeHtml(item.toneLabel || '')}</span></td></tr>`).join('')}</tbody></table></div>`
    : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
  @page{size:A4;margin:13mm 12mm 15mm}*{box-sizing:border-box}body{counter-reset:report-page;margin:0;color:#182033;background:#fff;font-family:"Microsoft YaHei","Noto Sans CJK SC","PingFang SC",Arial,sans-serif;font-size:10.5px;line-height:1.65;-webkit-print-color-adjust:exact;print-color-adjust:exact}h1,h2,h3,p{margin:0}h1{font-size:29px;line-height:1.25;letter-spacing:-.6px}h2{font-size:17px;margin-bottom:12px}h3{font-size:12px}.page{position:relative;padding:1mm 2mm}.page.cover{min-height:267mm;break-after:page}.page:not(.cover){counter-increment:report-page}.page:last-child{page-break-after:auto}.cover{display:flex;flex-direction:column;justify-content:space-between;padding:18mm 12mm;background:linear-gradient(145deg,#241C5C 0%,#3E348F 58%,#5A4FC8 100%);color:#fff}.brand-mark{font-size:12px;font-weight:700;letter-spacing:2px}.cover-copy{max-width:145mm}.cover .subtitle{margin-top:14px;color:#E6E2FF;font-size:14px}.cover-meta{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding-top:20px;border-top:1px solid rgba(255,255,255,.25);color:#E6E2FF}.cover-meta b{display:block;color:#fff;font-size:11px}.section{margin-bottom:18px}.section-head{display:flex;align-items:end;justify-content:space-between;border-bottom:2px solid #4B3FA8;padding-bottom:7px;margin-bottom:13px}.section-head small{color:#667085}.summary{display:grid;grid-template-columns:1.4fr .6fr;gap:14px}.summary-copy{padding:18px;border-radius:12px;background:#F6F4FF}.summary-copy p{margin-bottom:9px}.grade{display:flex;flex-direction:column;align-items:center;justify-content:center;border:1px solid #E3DFF8;border-radius:12px}.grade strong{font-size:34px;color:#3E348F}.grade span{color:#667085}.research-grid{display:grid;grid-template-columns:150px 1fr;gap:16px}.research-score{display:flex;align-items:center;justify-content:center;flex-direction:column;border:1px solid #E3DFF8;border-radius:12px}.research-score strong{font-size:36px;color:#3E348F}.research-score span{color:#667085}.research-copy{padding:16px;border-radius:12px;background:#F6F4FF}.research-copy p{margin-bottom:7px}.essay{margin-top:14px;padding:16px;border-left:4px solid #534AB7;background:#FAF9FF}.essay p{margin:0 0 10px;font-size:11px;line-height:1.85;text-align:justify}.example{margin-top:10px;padding:12px;border:1px solid #E3DFF3;border-radius:8px}.example blockquote{margin:7px 0;padding:9px 12px;background:#F6F5FD;border-left:3px solid #D58A28}.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}.kpi{padding:12px 10px;border:1px solid #E3DFF3;border-radius:9px;background:#fff}.kpi strong{display:block;color:#3E348F;font-size:20px;line-height:1.2}.kpi small{display:block;margin-top:5px;color:#667085;line-height:1.4}.chart-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.chart{border:1px solid #E3DFF3;border-radius:10px;padding:13px;break-inside:avoid}.bar-row{margin:10px 0}.bar-copy{display:flex;justify-content:space-between;gap:10px;margin-bottom:4px}.bar-copy b{font-variant-numeric:tabular-nums}.bar-track{height:8px;border-radius:99px;background:#EDEBF9;overflow:hidden}.bar-track i{display:block;height:100%;border-radius:inherit;background:#534AB7}.bar-row:nth-child(2n) .bar-track i{background:#D58A28}.platform-table,.data-table{width:100%;border-collapse:collapse}.platform-table th,.platform-table td,.data-table th,.data-table td{padding:8px 7px;border-bottom:1px solid #E5E2F1;text-align:left}.platform-table th,.data-table th{background:#F6F5FD;color:#475467;font-size:9px}.data-table td{vertical-align:top}.tag{display:inline-block;padding:2px 7px;border-radius:99px;background:#EEEDFE;color:#3E348F;font-size:8.5px}.recommendation{margin:0 0 11px;padding:13px 15px;border-left:4px solid #534AB7;background:#F8F6FF;break-inside:avoid}.recommendation-head{display:flex;align-items:center;gap:8px;margin-bottom:7px}.priority{padding:2px 7px;border-radius:4px;background:#534AB7;color:#fff;font-weight:700}.recommendation dl{display:grid;grid-template-columns:58px 1fr;gap:4px 9px;margin:0}.recommendation dt{color:#667085;font-weight:700}.recommendation dd{margin:0}.note{padding:11px 13px;background:#FFF7E8;border:1px solid #F0D49B;border-radius:8px;color:#684B18}.muted{color:#667085}.empty{padding:18px;text-align:center;color:#667085;background:#FAF9FF;border-radius:8px}.footer{display:none}@page{@bottom-left{content:"SpiderGEO   /   GEO 诊断报告";color:#79849a;font-size:9px}@bottom-right{content:counter(page);color:#79849a;font-size:9px}}@page :first{@bottom-left{content:none}@bottom-right{content:none}}.section-head,h3,thead{break-after:avoid}.kpis,.research-grid,tr,.source-links li,.summary{break-inside:avoid}.source-links{padding-left:22px}.source-links li{padding:4px 0;overflow-wrap:anywhere}.source-links a{color:#423693}p{orphans:3;widows:3}</style></head><body>
  <section class="page cover"><div class="brand-mark">SPIDERGEO · BRAND INTELLIGENCE</div><div class="cover-copy"><h1>${escapeHtml(report.title)}</h1><p class="subtitle">${escapeHtml(report.subtitle)}</p></div><div class="cover-meta"><div><span>检测平台</span><b>${escapeHtml((report.platformNames || []).join('、') || '未提供')}</b></div><div><span>报告生成时间</span><b>${escapeHtml(formatDate(report.createdAt))}</b></div><div><span>有效样本 / 计划样本</span><b>${stats.valid_samples || 0} / ${report.sampleMaturity?.plannedAnswers || stats.total_samples || 0}</b></div><div><span>报告用途</span><b>品牌 GEO 策略与内容优化</b></div></div></section>
  <section class="page">${report.sampleMaturity ? `<div class="section"><div class="section-head"><h2>00 研究基础与可信度</h2><small>Sample & Process</small></div><div class="research-grid"><div class="research-score"><strong>${report.sampleMaturity.score}</strong><span>样本可信度 / 100</span><b>${escapeHtml(report.sampleMaturity.label)}</b></div><div class="research-copy">${report.sampleMaturity.method.map(item => `<p>${escapeHtml(item)}</p>`).join('')}<p><b>采集耗时：</b>${formatDuration(report.sampleMaturity.collectionDurationMs)}　<b>分析耗时：</b>${formatDuration(report.sampleMaturity.analysisDurationMs)}　<b>模型调用：</b>${report.sampleMaturity.modelCallCount} 次</p>${report.sampleMaturity.gaps.length ? `<p><b>仍需补足：</b>${escapeHtml(report.sampleMaturity.gaps.join('；'))}</p>` : ''}</div></div></div>` : ''}<div class="section"><div class="section-head"><h2>01 执行摘要</h2><small>Executive Summary</small></div><div class="summary"><div class="summary-copy">${(report.executive || []).map(item => `<p>${escapeHtml(item)}</p>`).join('')}</div><div class="grade"><strong>${escapeHtml(score(report.headlineScore))}</strong><span>${escapeHtml(report.headlineLabel || '品牌可见度')}</span><b>${escapeHtml(report.grade?.label || '')}</b></div></div>${(report.expertFindings || []).length ? `<div class="chart" style="margin-top:12px"><h3>关键战略研判</h3>${report.expertFindings.map(item => `<p style="margin-top:6px"><b>${escapeHtml(item.title)}</b>｜${escapeHtml(item.evidence)}。${escapeHtml(item.implication)}</p>`).join('')}</div>` : ''}</div><div class="section"><div class="section-head"><h2>02 核心指标与评分口径</h2><small>Core KPI & Method</small></div><div class="kpis">${(report.kpis || []).map(item => `<div class="kpi"><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}${escapeHtml(item.unit || '')}</strong><small>${escapeHtml(item.note)}</small></div>`).join('')}</div><table class="data-table" style="margin-top:10px"><thead><tr><th>指标</th><th>计算口径</th><th>业务意义</th></tr></thead><tbody>${(report.scoringMethodology || []).map(item => `<tr><td>${escapeHtml(item.metric)}</td><td>${escapeHtml(item.formula)}</td><td>${escapeHtml(item.reason)}</td></tr>`).join('')}</tbody></table></div><div class="footer"><span>${escapeHtml(report.brandName)} GEO 诊断报告</span><span>1</span></div></section>
  <section class="page"><div class="section"><div class="section-head"><h2>03 平台表现对比</h2><small>Platform Comparison</small></div>${platformBars.length ? `<div class="chart-grid"><div class="chart"><h3>品牌可见度</h3>${barRows(platformBars, 'visibility', 'label')}</div><div class="chart"><h3>自有内容引用率</h3>${barRows(platformBars, 'citation', 'label', '%')}</div></div><table class="platform-table" style="margin-top:10px"><thead><tr><th>平台</th><th>有效样本</th><th>品牌提及率</th><th>品牌可见度</th><th>自有引用率</th><th>引用质量</th></tr></thead><tbody>${(report.platformMetrics || []).map(item => `<tr><td>${escapeHtml(item.label)}</td><td>${item.valid_samples || 0}</td><td>${pct(item.brand_mention_rate)}</td><td>${score(item.brand_visibility_score)}</td><td>${pct(item.owned_content_citation_rate)}</td><td>${score(item.citation_quality_score)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">暂无可比较的平台样本。</div>'}${(report.platformNarratives || []).length ? `<div class="essay" style="margin-top:12px">${report.platformNarratives.map(item => `<p><b>${escapeHtml(item.platform)}：</b>${escapeHtml(item.analysis)}</p>`).join('')}</div>` : ''}</div>${clusterHtml}${report.diagnosticEssay ? `<div class="section"><div class="section-head"><h2>深度诊断正文</h2><small>Long-form Diagnosis</small></div><div class="essay">${report.diagnosticEssay.split(/\n+/).filter(Boolean).map(item => `<p>${escapeHtml(item)}</p>`).join('')}</div></div>` : ''}<div class="footer"><span>${escapeHtml(report.brandName)} GEO 诊断报告</span><span>2</span></div></section>
  <section class="page"><div class="section"><div class="section-head"><h2>04 信源与竞争格局</h2><small>Sources & Competition</small></div><div class="chart-grid"><div class="chart"><h3>高权重信源</h3>${(report.sources || []).length ? barRows(report.sources.slice(0, 8).map(item => ({ label: item.domain || item.title, value: item.authority_score })), 'value', 'label') : '<div class="empty">暂无信源数据</div>'}</div><div class="chart"><h3>品牌声量</h3>${(report.competitors || []).length ? barRows(report.competitors.slice(0, 8).map(item => ({ label: item.brand, value: item.sharePct })), 'value', 'label', '%') : '<div class="empty">暂无品牌声量数据</div>'}</div></div></div><div class="section"><h3>信源明细</h3><table class="data-table"><thead><tr><th>信源</th><th>类型</th><th>归属</th><th>出现次数</th><th>权重分</th></tr></thead><tbody>${(report.sources || []).map(item => `<tr><td>${escapeHtml(item.domain || item.title)}</td><td>${escapeHtml(item.typeLabel)}</td><td><span class="tag">${item.ownership === 'target' ? '品牌自有' : item.ownership === 'competitor' ? '竞品' : '第三方'}</span></td><td>${item.uses || 0}</td><td>${item.authority_score || 0}</td></tr>`).join('') || '<tr><td colspan="5">暂无可验证信源</td></tr>'}</tbody></table></div>${report.sourceLinks?.length ? `<div class="section"><h3>引用原文与读取状态</h3><ol class="source-links">${report.sourceLinks.map(link => `<li><b>${escapeHtml(link.labels)} · ${escapeHtml(link.status)}</b>　<a href="${escapeHtml(link.url)}">${escapeHtml(link.title)} — ${escapeHtml(link.url)}</a></li>`).join('')}</ol></div>` : ''}<div class="section"><h3>品牌缺席但竞品在场的机会问题</h3><table class="data-table"><thead><tr><th>平台</th><th>问题</th><th>在场竞品</th></tr></thead><tbody>${(report.opportunities || []).map(item => `<tr><td>${escapeHtml(item.platform)}</td><td>${escapeHtml(item.question)}</td><td>${escapeHtml(item.competitors.join('、'))}</td></tr>`).join('') || '<tr><td colspan="3">本次未识别到明确的竞品独占问题。</td></tr>'}</tbody></table></div><div class="footer"><span>${escapeHtml(report.brandName)} GEO 诊断报告</span><span>3</span></div></section>
  <section class="page"><div class="section"><div class="section-head"><h2>05 平台信源与文章结构偏好</h2><small>Content Preference</small></div>${(report.platformContentPreferences || []).length ? `<table class="data-table"><thead><tr><th>平台</th><th>可研究信源</th><th>常见来源</th><th>内容形态</th><th>文章结构</th></tr></thead><tbody>${report.platformContentPreferences.map(item => `<tr><td>${escapeHtml(item.label)}</td><td>${item.openedSources}（${item.openedSources >= 5 ? '可形成方向' : item.openedSources >= 3 ? '初步倾向' : '样本不足'}）</td><td>${escapeHtml(item.families.slice(0, 4).map(entry => `${entry.name} ${entry.uses}`).join('、') || '样本不足')}</td><td>${escapeHtml(item.formats.slice(0, 5).map(entry => entry.name).join('、') || '样本不足')}</td><td>${escapeHtml(item.structures.slice(0, 5).map(entry => entry.name).join('、') || '样本不足')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">尚未成功打开可研究的引用文章，暂不能判断平台偏好。</div>'}</div><div class="section"><div class="section-head"><h2>06 AI 回答关注点与专业术语</h2><small>Decision Factors</small></div><div class="chart-grid"><div class="chart"><h3>高频决策维度</h3>${(report.answerConcerns || []).length ? barRows(report.answerConcerns.slice(0, 10), 'evidence_count', 'topic', ' 次') : '<div class="empty">暂无足够样本</div>'}</div><div class="chart"><h3>高频专业术语</h3>${(report.professionalTerms || []).length ? barRows(report.professionalTerms.slice(0, 10), 'evidence_count', 'term', ' 次') : '<div class="empty">暂无足够样本</div>'}</div></div></div>${report.contentStrategyEssay ? `<div class="section"><div class="section-head"><h2>内容策略正文</h2><small>Content Strategy</small></div><div class="essay">${report.contentStrategyEssay.split(/\n+/).filter(Boolean).map(item => `<p>${escapeHtml(item)}</p>`).join('')}</div>${(report.exampleRecommendations || []).slice(0, 3).map(item => `<div class="example"><b>${escapeHtml(item.scenario)}</b><blockquote>${escapeHtml(item.example)}</blockquote><p>${escapeHtml(item.rationale)}</p></div>`).join('')}</div>` : ''}<div class="footer"><span>${escapeHtml(report.brandName)} GEO 诊断报告</span><span>4</span></div></section>
  <section class="page"><div class="section"><div class="section-head"><h2>07 逐题内容解决方案</h2><small>Query Content Briefs</small></div>${(report.queryBriefs || []).length ? report.queryBriefs.slice(0, 8).map((item, index) => `<article class="recommendation"><div class="recommendation-head"><span class="priority">${index + 1}</span><b>${escapeHtml(item.question)}</b></div><dl><dt>建议标题</dt><dd>${escapeHtml(item.recommended_title || item.intent)}</dd><dt>AI 关注</dt><dd>${escapeHtml(item.ai_concerns.join('、') || '待补充')}</dd><dt>缺失证据</dt><dd>${escapeHtml(item.missing_evidence.join('、') || '待复核')}</dd><dt>文章结构</dt><dd>${escapeHtml(item.recommended_structure.join(' → ') || '直接答案 → 证据 → 建议')}</dd><dt>专业词</dt><dd>${escapeHtml(item.required_terms.join('、') || '按业务资料补充')}</dd><dt>场景因素</dt><dd>${escapeHtml(item.local_factors.map(value => `${value.name}（${value.status === 'observed' ? '已观察' : '建议验证'}）`).join('、') || '暂无')}</dd></dl></article>`).join('') : '<div class="empty">暂无逐题内容简报。</div>'}</div><div class="footer"><span>${escapeHtml(report.brandName)} GEO 诊断报告</span><span>5</span></div></section>
  <section class="page"><div class="section"><div class="section-head"><h2>08 技术与基础设施检查</h2><small>Technical Audit</small></div>${(report.technicalAudit || []).length ? (report.technicalAudit || []).map(domain => `<h3>${escapeHtml(domain.domain)}</h3><table class="data-table"><thead><tr><th>检查项</th><th>状态</th><th>诊断说明</th></tr></thead><tbody>${domain.checks.map(item => `<tr><td>${escapeHtml(item.label)}</td><td><span class="tag">${item.status === 'pass' ? '通过' : item.status === 'fail' ? '需修复' : item.status === 'manual' ? '需外部核验' : '建议完善'}</span></td><td>${escapeHtml(item.detail)}</td></tr>`).join('')}</tbody></table>`).join('') : '<div class="empty">未填写自有域名，无法执行网站技术检查。</div>'}</div><div class="section"><div class="section-head"><h2>09 90 天优化路线图</h2><small>Action Plan</small></div>${(report.recommendations || []).map(item => `<article class="recommendation"><div class="recommendation-head"><span class="priority">${escapeHtml(item.priority)}</span><b>${escapeHtml(item.window)} · ${escapeHtml(item.title)}</b></div><dl><dt>对应问题</dt><dd>${escapeHtml(item.problem)}</dd><dt>核心动作</dt><dd>${escapeHtml(item.action)}</dd><dt>交付物</dt><dd>${escapeHtml(item.deliverable)}</dd><dt>验证指标</dt><dd>${escapeHtml(item.validation)}</dd></dl></article>`).join('')}</div><div class="section"><div class="section-head"><h2>10 方法与边界</h2><small>Methodology</small></div><ol>${(report.methodology || []).map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ol>${(report.riskNotes || []).length ? `<div class="note" style="margin-bottom:8px">${report.riskNotes.map(note => `<div>• ${escapeHtml(note)}</div>`).join('')}</div>` : ''}<div class="note">建议以相同问题集、相同平台和相同重复次数进行周期性复测。样本量不足的平台不应进行过度解读。</div></div><div class="footer"><span>${escapeHtml(report.brandName)} GEO 诊断报告</span><span>6</span></div></section>
  </body></html>`;
}

export function buildProfessionalGeoReportText(report = {}) {
  const stats = report.stats || {};
  const lines = [
    `# ${report.title || 'GEO 全平台诊断报告'}`,
    '',
    report.subtitle || '',
    `生成时间：${formatDate(report.createdAt)}`,
    `检测平台：${(report.platformNames || []).join('、') || '未提供'}`,
    `有效样本 / 计划样本：${stats.valid_samples || 0}/${report.sampleMaturity?.plannedAnswers || stats.total_samples || 0}`,
    '',
    '## 研究基础与可信度',
    '',
    ...(report.sampleMaturity?.method || []).map(item => `- ${item}`),
    ...(report.sampleMaturity?.gaps?.length ? [`- 要形成更稳定结论，还需要：${report.sampleMaturity.gaps.join('；')}`] : []),
    '',
    '## 执行摘要',
    '',
    ...(report.executive || []).map(item => `- ${item}`),
    '',
    ...(report.diagnosticEssay ? ['## 深度诊断正文', '', report.diagnosticEssay, ''] : []),
    ...(report.contentStrategyEssay ? ['## 内容策略正文', '', report.contentStrategyEssay, ''] : []),
    ...(report.exampleRecommendations?.length ? ['## 具体写法示例', '', ...report.exampleRecommendations.flatMap(item => [`### ${item.scenario}`, item.example, item.rationale || '', ''])] : []),
    '## 核心指标',
    '',
    ...(report.kpis || []).map(item => `- ${item.label}：${item.value}${item.unit || ''}（${item.note}）`),
    '',
    '## 平台表现',
    '',
    ...(report.platformMetrics || []).map(item => `- ${item.label}：品牌可见度 ${score(item.brand_visibility_score)}/100，品牌提及率 ${pct(item.brand_mention_rate)}，自有内容引用率 ${pct(item.owned_content_citation_rate)}`),
    ...(report.platformNarratives?.length ? ['', '### 分平台生态归因', '', ...report.platformNarratives.map(item => `- ${item.platform}：${item.analysis}`)] : []),
    '',
    ...(Array.isArray(report.clusterMetrics) && report.clusterMetrics.length >= 2 ? [
      '## 决策链路分环节可见度热力图',
      '',
      ...report.clusterMetrics.map(item => `- ${item.shortTitle || item.title}（${item.toneLabel}）：覆盖 ${item.questionCount} 题 / ${item.valid_samples} 条有效样本，品牌可见度 ${score(item.brand_visibility_score)}/100，品牌提及率 ${pct(item.brand_mention_rate)}，自有引用率 ${pct(item.owned_content_citation_rate)}，机会缺口 ${item.opportunity_count || 0} 条${item.topCompetitors?.length ? `，主要在场竞品：${item.topCompetitors.join('、')}` : ''}`),
      '',
    ] : []),
    ...(report.sourceLinks || []).map(link => `- ${link.labels}（${link.status}） ${link.url}`),
    '## 平台信源与内容偏好',
    '',
    ...(report.platformContentPreferences || []).map(item => `- ${item.label}：研究 ${item.openedSources} 篇可打开信源；常见来源 ${item.families.slice(0, 4).map(entry => entry.name).join('、') || '样本不足'}；内容形态 ${item.formats.slice(0, 5).map(entry => entry.name).join('、') || '样本不足'}；文章结构 ${item.structures.slice(0, 5).map(entry => entry.name).join('、') || '样本不足'}`),
    '',
    '## AI 回答关注点与专业术语',
    '',
    ...(report.answerConcerns || []).slice(0, 15).map(item => `- ${item.topic}：出现 ${item.evidence_count} 次。${item.why_it_matters}`),
    ...(report.professionalTerms || []).slice(0, 15).map(item => `- 术语「${item.term}」：${item.content_advice || item.context}`),
    '',
    '## 逐题内容解决方案',
    '',
    ...(report.queryBriefs || []).slice(0, 12).flatMap((item, index) => [
      `### ${index + 1}. ${item.question}`,
      `- 建议标题：${item.recommended_title || item.intent}`,
      `- AI 关注点：${item.ai_concerns.join('、') || '待补充'}`,
      `- 缺失证据：${item.missing_evidence.join('、') || '待复核'}`,
      `- 文章结构：${item.recommended_structure.join(' → ') || '直接答案 → 证据 → 建议'}`,
      `- 专业词：${item.required_terms.join('、') || '按业务资料补充'}`,
      `- 地域 / 场景因素：${item.local_factors.map(value => `${value.name}（${value.status === 'observed' ? '已观察' : '建议验证'}）`).join('、') || '暂无'}`,
      '',
    ]),
    '## 90 天优化路线图',
    '',
  ];
  for (const item of report.recommendations || []) {
    lines.push(`### ${item.priority}｜${item.window}｜${item.title}`, '', `- 对应问题：${item.problem}`, `- 核心动作：${item.action}`, `- 交付物：${item.deliverable}`, `- 验证指标：${item.validation}`, '');
  }
  lines.push('## 方法与数据边界', '', ...(report.methodology || []).map(item => `- ${item}`));
  return lines.join('\n');
}
