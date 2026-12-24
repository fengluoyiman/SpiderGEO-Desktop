/** GEO 监控指标：模型只抽取语义，所有 KPI、排名和趋势均由程序计算。 */

export const INTENTS = ['category_awareness', 'scenario_recommendation', 'brand_reputation', 'brand_direct', 'comparison'];
export const ADOPTION_FORMS = ['core_claim', 'supporting_data', 'link_mention', 'none'];

const text = value => String(value?.text ?? value ?? '');
const round = (value, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
};
const pct = (part, total) => total ? round(part / total * 100, 2) : null;

export function normalizeDomain(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.hostname.replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return raw.replace(/^https?:\/\//i, '').split('/')[0].replace(/^www\./, '').replace(/\.$/, '');
  }
}

export function domainMatches(domain, candidates = []) {
  const current = normalizeDomain(domain);
  return Boolean(current && candidates.some(item => {
    const expected = normalizeDomain(item);
    return expected && (current === expected || current.endsWith(`.${expected}`));
  }));
}

function targetNames(targetBrands = []) {
  return [...new Set(targetBrands.flatMap(item => {
    if (typeof item === 'string') return [item];
    return [item?.name, ...(item?.aliases || [])];
  }).map(item => String(item || '').trim()).filter(Boolean))];
}

function literalTargetBrand(answer, targetBrands) {
  const names = targetNames(targetBrands);
  const answerText = text(answer);
  const mentions = names.filter(name => answerText.toLowerCase().includes(name.toLowerCase()));
  return {
    canonical_name: typeof targetBrands[0] === 'string' ? targetBrands[0] : (targetBrands[0]?.name || names[0] || ''),
    is_target: true,
    mention_texts: mentions,
    mention_count: mentions.reduce((sum, name) => sum + answerText.toLowerCase().split(name.toLowerCase()).length - 1, 0),
    is_recommended: false,
    rank: null,
    sentiment: 'unknown',
  };
}

function normalizeAdoptionForm(value) {
  return ADOPTION_FORMS.includes(value) ? value : 'none';
}

function normalizeOwnership(value) {
  return ['target', 'competitor', 'third_party'].includes(value) ? value : 'third_party';
}

function normalizeSourceType(value) {
  const allowed = new Set(['official', 'government', 'academic', 'media', 'industry_media', 'encyclopedia', 'community', 'commerce', 'social', 'other']);
  const normalized = String(value || '').toLowerCase();
  return allowed.has(normalized) ? normalized : 'other';
}

export function inferSourceType(domain = '') {
  const d = normalizeDomain(domain);
  if (/\.gov\.cn$|\.gov$|\.edu\.cn$/.test(d)) return 'government';
  if (/arxiv\.org$|doi\.org$|semanticscholar\.org$|cnki\.net$|wanfangdata\.com\.cn$/.test(d)) return 'academic';
  if (/wikipedia\.org$|baike\.baidu\.com$|baike\.so\.com$|baike\.sogou\.com$/.test(d)) return 'encyclopedia';
  if (/xiaohongshu\.com$|weixin\.qq\.com$|mp\.weixin\.qq\.com$|weibo\.com$|douyin\.com$|iesdouyin\.com$|kuaishou\.com$|bilibili\.com$|toutiao\.com$|tieba\.baidu\.com$/.test(d)) return 'social';
  if (/people\.com\.cn$|xinhuanet\.com$|news\.cn$|cctv\.com$|thepaper\.cn$|jiemian\.com$|caixin\.com$|yicai\.com$|bjnews\.com\.cn$|jfdaily\.com$|xinmin\.cn$|xinminweekly\.com\.cn$|chinanews\.com\.cn$|gmw\.cn$|youth\.cn$|sina\.com\.cn$|sohu\.com$|163\.com$|(?:^|\.)news\.qq\.com$|^qq\.com$|ifeng\.com$|baijiahao\.baidu\.com$|reuters\.com$|bbc\./.test(d)) return 'media';
  if (/36kr\.com$|huxiu\.com$|iyiou\.com$|leiphone\.com$|infoq\.cn$|woshipm\.com$|pchouse\.com\.cn$|pconline\.com\.cn$|pcauto\.com\.cn$|jia360\.com$|to8to\.com$|jia\.com$|shzh\.net$|100ec\.cn$|shangyexinzhi\.com$|ebrun\.com$|zol\.com\.cn$|autohome\.com\.cn$/.test(d)) return 'industry_media';
  if (/zhihu\.com$|csdn\.net$|juejin\.cn$|cnblogs\.com$|oschina\.net$|segmentfault\.com$|v2ex\.com$|douban\.com$|smzdm\.com$|stackoverflow\.com$|github\.com$/.test(d)) return 'community';
  if (/jd\.com$|tmall\.com$|taobao\.com$|pinduoduo\.com$|1688\.com$|suning\.com$|dianping\.com$|meituan\.com$|ke\.com$|lianjia\.com$|anjuke\.com$/.test(d)) return 'commerce';
  return 'other';
}

export function sourceAuthorityScore(source = {}) {
  const reported = Number(source.authority_score);
  if (Number.isFinite(reported) && reported >= 0) return Math.max(0, Math.min(100, round(reported, 0)));
  const type = normalizeSourceType(source.source_type || source.sourceType || inferSourceType(source.domain || source.url));
  const base = {
    government: 96,
    academic: 94,
    official: 88,
    media: 84,
    encyclopedia: 78,
    industry_media: 76,
    community: 62,
    commerce: 58,
    social: 52,
    other: 48,
  }[type] || 48;
  const verifiedBonus = source.unverified === true ? -12 : 0;
  const supportBonus = source.supports_answer === true || source.supportsAnswer === true ? 4 : 0;
  return Math.max(0, Math.min(100, base + verifiedBonus + supportBonus));
}

function normalizeCitation(source = {}, ownedDomains = []) {
  const domain = normalizeDomain(source.domain || source.url);
  const ownership = domainMatches(domain, ownedDomains) ? 'target' : normalizeOwnership(source.ownership);
  const sourceType = normalizeSourceType(source.source_type || source.sourceType || (ownership === 'target' ? 'official' : inferSourceType(domain)));
  const normalized = {
    url: String(source.url || ''),
    domain,
    title: String(source.title || source.publisher || source.visibleText || domain || '未命名来源'),
    publisher: String(source.publisher || ''),
    ownership,
    source_type: sourceType,
    cited_brand: String(source.cited_brand || ''),
    supports_answer: source.supports_answer === true || source.supportsAnswer === true,
    unverified: source.unverified === true,
  };
  normalized.authority_score = sourceAuthorityScore({ ...normalized, authority_score: source.authority_score });
  return normalized;
}

function mergeCitations(raw, extraction, ownedDomains) {
  const all = [
    ...(Array.isArray(raw?.citations?.items) ? raw.citations.items : []),
    ...(Array.isArray(extraction?.sources) ? extraction.sources : []),
  ].map(item => normalizeCitation(item, ownedDomains)).filter(item => item.domain || item.url);
  const merged = new Map();
  for (const item of all) {
    const key = item.url || item.domain;
    const previous = merged.get(key);
    if (!previous) merged.set(key, item);
    else merged.set(key, {
      ...previous,
      ...item,
      ownership: previous.ownership === 'target' || item.ownership === 'target'
        ? 'target'
        : (previous.ownership === 'competitor' || item.ownership === 'competitor' ? 'competitor' : 'third_party'),
      supports_answer: previous.supports_answer || item.supports_answer,
      authority_score: Math.max(previous.authority_score, item.authority_score),
    });
  }
  return [...merged.values()];
}

export function validateExtraction(extraction, answer = '', question = '', targetBrands = []) {
  const input = extraction && typeof extraction === 'object' ? extraction : {};
  const answerText = text(answer);
  const issues = [];
  const validMentions = [];
  const allBrands = Array.isArray(input.brands) ? input.brands : [];
  for (const brand of allBrands) {
    const mentions = Array.isArray(brand.mention_texts) ? brand.mention_texts.map(String) : [];
    const actual = mentions.filter(mention => mention && answerText.includes(mention));
    if (mentions.length !== actual.length) issues.push(`品牌提及不在原文：${brand.canonical_name || ''}`);
    const count = Math.max(0, Number(brand.mention_count) || 0);
    if (count !== actual.length) issues.push(`品牌提及次数不一致：${brand.canonical_name || ''}`);
    validMentions.push({
      ...brand,
      canonical_name: String(brand.canonical_name || ''),
      is_target: brand.is_target === true,
      is_recommended: brand.is_recommended === true,
      mention_texts: actual,
      mention_count: actual.length,
      rank: Number(brand.rank) > 0 ? Number(brand.rank) : null,
      mention_position: ['opening', 'middle', 'ending', 'unknown'].includes(brand.mention_position) ? brand.mention_position : 'unknown',
    });
  }
  const total = validMentions.reduce((sum, item) => sum + item.mention_count, 0);
  const canonicalTargets = new Set((targetBrands || []).map(item => typeof item === 'string' ? item : item.name).filter(Boolean));
  const target = validMentions.filter(item => item.is_target || canonicalTargets.has(item.canonical_name));
  const targetCount = target.reduce((sum, item) => sum + item.mention_count, 0);
  const expectedShare = total ? round(targetCount / total, 2) : 0;
  const reportedShare = input.target_metrics?.target_share_of_voice;
  if (reportedShare != null && Math.abs(Number(reportedShare) - expectedShare) > 0.01) issues.push('target_share_of_voice 与计数不一致');
  const questionText = String(question || '').toLowerCase();
  const brandInQuestion = targetNames(targetBrands).some(name => questionText.includes(name.toLowerCase()));
  const adoption = input.target_content_adoption && typeof input.target_content_adoption === 'object'
    ? input.target_content_adoption
    : {};
  const evidence = String(adoption.evidence || '');
  if (evidence && !answerText.includes(evidence)) issues.push('内容采纳证据不在回答原文');
  return {
    ...input,
    brands: validMentions,
    brand_in_question: brandInQuestion,
    content_traits: Array.isArray(input.content_traits) ? input.content_traits.map(String).filter(Boolean).slice(0, 12) : [],
    target_content_adoption: {
      adopted: adoption.adopted === true,
      form: normalizeAdoptionForm(adoption.form),
      evidence,
      reason: String(adoption.reason || '').slice(0, 500),
    },
    target_metrics: {
      ...(input.target_metrics || {}),
      any_target_mentioned: targetCount > 0,
      target_mention_count: targetCount,
      all_brand_mention_count: total,
      target_share_of_voice: expectedShare,
      mentioned_targets: target.map(item => item.canonical_name),
      missed_targets: (targetBrands || []).map(item => typeof item === 'string' ? item : item.name).filter(name => !target.some(item => item.canonical_name === name)),
    },
    validation: { valid: issues.length === 0, issues },
  };
}

function normalizeResult(raw, targetBrands, ownedDomains) {
  const answer = text(raw?.answer);
  const extraction = raw?.l1 && typeof raw.l1 === 'object' ? raw.l1 : (raw && typeof raw === 'object' ? raw : {});
  const literalTarget = literalTargetBrand(answer, targetBrands);
  const extractedBrands = Array.isArray(extraction.brands) ? extraction.brands : [];
  const brands = extractedBrands.length ? extractedBrands : (literalTarget.mention_count ? [literalTarget] : []);
  const names = targetNames(targetBrands);
  const question = String(raw?.question || '');
  const brandInQuestion = typeof extraction.brand_in_question === 'boolean'
    ? extraction.brand_in_question
    : names.some(name => question.toLowerCase().includes(name.toLowerCase()));
  const targetMentioned = extraction.target_metrics?.any_target_mentioned === true
    || brands.some(item => item.is_target === true && Number(item.mention_count) > 0)
    || literalTarget.mention_count > 0;
  const citations = mergeCitations(raw, extraction, ownedDomains);
  const targetCitations = citations.filter(item => item.ownership === 'target');
  const competitorCitations = citations.filter(item => item.ownership === 'competitor');
  const adoption = extraction.target_content_adoption || {};
  return {
    raw,
    brands,
    citations,
    targetCitations,
    competitorCitations,
    contentTraits: Array.isArray(extraction.content_traits) ? extraction.content_traits : [],
    adoptionForm: normalizeAdoptionForm(adoption.form || (targetCitations.length ? 'link_mention' : 'none')),
    targetMentioned,
    brandInQuestion,
    targetRecommended: brands.some(item => item.is_target === true && item.is_recommended === true)
      || extraction.top_recommended_target != null,
    targetTopRanked: brands.some(item => item.is_target === true && Number(item.rank) === 1),
    targetMentionCount: Number(extraction.target_metrics?.target_mention_count)
      || brands.filter(item => item.is_target === true).reduce((sum, item) => sum + (Number(item.mention_count) || 0), 0)
      || literalTarget.mention_count,
    totalBrandMentions: Number(extraction.target_metrics?.all_brand_mention_count)
      || brands.reduce((sum, item) => sum + (Number(item.mention_count) || 0), 0),
  };
}

const GENERIC_BRAND_SUFFIX_RE = /(?:全屋定制|整家定制|全案定制|定制家居|整体家居|整木定制|全屋|家居|家具|木作|橱柜|厨柜|衣柜|装饰|装潢|家装|集团|股份|有限公司|官方|品牌)+$/i;

function stripGenericBrandSuffix(name = '') {
  const trimmed = String(name || '').trim();
  const stripped = trimmed.replace(GENERIC_BRAND_SUFFIX_RE, '').trim();
  return stripped.length >= 2 ? stripped : trimmed;
}

function buildBrandCanonicalizer(validResults = [], targetBrands = [], knownCompetitors = []) {
  const primaryTarget = typeof targetBrands[0] === 'string'
    ? String(targetBrands[0]).trim()
    : String(targetBrands[0]?.name || '').trim();
  const allTargetAliases = targetNames(targetBrands);
  const targetLowerSet = new Set(allTargetAliases.map(n => n.toLowerCase()));
  const targetRoots = new Set(allTargetAliases.map(n => stripGenericBrandSuffix(n).toLowerCase()).filter(Boolean));

  const observedCounts = new Map();
  for (const k of knownCompetitors || []) {
    const clean = String(k || '').trim();
    if (clean) observedCounts.set(clean, (observedCounts.get(clean) || 0) + 2);
  }
  for (const result of validResults) {
    for (const brand of result.brands || []) {
      const clean = String(brand?.canonical_name || '').trim();
      if (!clean || brand?.is_target === true) continue;
      observedCounts.set(clean, (observedCounts.get(clean) || 0) + (Number(brand.mention_count) || 1));
    }
  }

  /* 按词根聚合同一竞品的不同后缀写法（如“示例”/“示例家居”/“示例集团” -> “示例”） */
  const rootMap = new Map();
  for (const [name] of observedCounts.entries()) {
    const root = stripGenericBrandSuffix(name).toLowerCase();
    if (!root) continue;
    if (!rootMap.has(root)) rootMap.set(root, []);
    rootMap.get(root).push(name);
  }
  const competitorAliasToCanonical = new Map();
  for (const variants of rootMap.values()) {
    if (variants.length <= 1) {
      competitorAliasToCanonical.set(variants[0].toLowerCase(), variants[0]);
      continue;
    }
    /* 若词根短名本身已出现（如“示例”），优先采用短名；否则采用频次最高的写法 */
    const sorted = [...variants].sort((a, b) => a.length - b.length || (observedCounts.get(b) || 0) - (observedCounts.get(a) || 0));
    const canonical = sorted[0];
    for (const variant of variants) competitorAliasToCanonical.set(variant.toLowerCase(), canonical);
  }

  return (rawName = '', isTargetFlag = false) => {
    const clean = String(rawName || '').trim();
    if (!clean) return { name: '', isTarget: Boolean(isTargetFlag) };
    const lower = clean.toLowerCase();
    const root = stripGenericBrandSuffix(clean).toLowerCase();
    if (isTargetFlag === true || targetLowerSet.has(lower) || (root.length >= 2 && targetRoots.has(root))) {
      return { name: primaryTarget || clean, isTarget: true };
    }
    return { name: competitorAliasToCanonical.get(lower) || clean, isTarget: false };
  };
}

export function isValidAnswer(item) {
  if (!item || item.error || item.status === 'failed' || item.has_valid_content === false || item.l1?.has_valid_content === false) return false;
  const answer = typeof item.answer === 'string' ? item.answer : item.answer?.text;
  return Boolean(answer?.trim() || item.l1?.has_valid_content === true || item.has_valid_content === true);
}

export function aggregateMonitorMetrics(results = [], targetBrands = [], options = {}) {
  const ownedDomains = (options.ownedDomains || []).map(normalizeDomain).filter(Boolean);
  const validRaw = results.filter(isValidAnswer);
  const valid = validRaw.map(item => normalizeResult(item, targetBrands, ownedDomains));
  const canonicalizeBrand = buildBrandCanonicalizer(valid, targetBrands, options.competitors);
  const natural = valid.filter(item => item.brandInQuestion === false);
  const direct = valid.filter(item => item.brandInQuestion === true);
  const rate = (items, predicate) => items.length ? pct(items.filter(predicate).length, items.length) : null;
  const canonicalTargetNames = new Set((targetBrands || []).map(item => typeof item === 'string' ? item : item.name).filter(Boolean));
  const sourceMap = new Map();
  const sourceTypeMap = new Map();
  const brandVoice = new Map();
  const adoptionMap = new Map(ADOPTION_FORMS.map(form => [form, 0]));
  const traitMap = new Map();
  const sentimentMap = new Map([['positive', 0], ['neutral', 0], ['negative', 0], ['mixed', 0], ['unknown', 0]]);
  const positionMap = new Map([['opening', 0], ['middle', 0], ['ending', 0], ['unknown', 0]]);
  const targetRanks = [];
  let allTargetMentions = 0;
  let allBrandMentions = 0;

  for (const result of valid) {
    adoptionMap.set(result.adoptionForm, (adoptionMap.get(result.adoptionForm) || 0) + 1);
    for (const trait of result.contentTraits) {
      const label = String(trait || '').trim();
      if (label) traitMap.set(label, (traitMap.get(label) || 0) + 1);
    }
    for (const brand of result.brands) {
      const resolved = canonicalizeBrand(brand.canonical_name, brand.is_target);
      const name = resolved.name;
      if (name) {
        brandVoice.set(name, (brandVoice.get(name) || 0) + (Number(brand.mention_count) || 0));
        if (resolved.isTarget) canonicalTargetNames.add(name);
      }
      if (resolved.isTarget && Number(brand.mention_count) > 0) {
        const sentiment = sentimentMap.has(brand.sentiment) ? brand.sentiment : 'unknown';
        const position = positionMap.has(brand.mention_position) ? brand.mention_position : 'unknown';
        sentimentMap.set(sentiment, sentimentMap.get(sentiment) + 1);
        positionMap.set(position, positionMap.get(position) + 1);
        if (Number(brand.rank) > 0) targetRanks.push(Number(brand.rank));
      }
    }
    allTargetMentions += result.targetMentionCount;
    allBrandMentions += result.totalBrandMentions;
    for (const source of result.citations) {
      const key = source.domain || source.url;
      if (!key) continue;
      const current = sourceMap.get(key) || {
        domain: source.domain,
        title: source.title,
        uses: 0,
        total_score: 0,
        source_type: source.source_type,
        ownership: source.ownership,
        cited_brand: source.cited_brand,
      };
      current.uses += 1;
      current.total_score += source.authority_score;
      if (source.ownership === 'target') current.ownership = 'target';
      else if (source.ownership === 'competitor' && current.ownership !== 'target') current.ownership = 'competitor';
      if (!current.cited_brand && source.cited_brand) current.cited_brand = source.cited_brand;
      sourceMap.set(key, current);
      sourceTypeMap.set(source.source_type, (sourceTypeMap.get(source.source_type) || 0) + 1);
    }
  }

  const sourceAuthorityRanking = [...sourceMap.values()].map(item => ({
    domain: item.domain,
    title: item.title,
    uses: item.uses,
    authority_score: round(item.total_score / item.uses, 0),
    source_type: item.source_type,
    ownership: item.ownership,
    cited_brand: item.cited_brand,
  })).sort((a, b) => b.authority_score - a.authority_score || b.uses - a.uses || a.domain.localeCompare(b.domain));
  const allCitations = valid.flatMap(item => item.citations);
  const totalVoice = [...brandVoice.values()].reduce((sum, count) => sum + count, 0);
  const targetVoice = [...brandVoice.entries()].filter(([name]) => canonicalTargetNames.has(name)).reduce((sum, [, count]) => sum + count, 0)
    || allTargetMentions;
  const voiceDenominator = totalVoice || allBrandMentions;
  const targetShareOfVoice = !valid.length ? null : voiceDenominator ? round(targetVoice / voiceDenominator * 100, 2) : 0;
  const brandMentionRate = rate(valid, item => item.targetMentioned);
  const topRecommendedRate = rate(valid, item => item.targetRecommended || item.targetTopRanked);
  const visibilityInputs = [
    { value: brandMentionRate, weight: 0.45 },
    { value: topRecommendedRate, weight: 0.25 },
    { value: targetShareOfVoice, weight: 0.30 },
  ].filter(item => item.value != null);
  const visibilityWeight = visibilityInputs.reduce((sum, item) => sum + item.weight, 0);
  const brandVisibilityScore = visibilityWeight
    ? round(visibilityInputs.reduce((sum, item) => sum + item.value * item.weight, 0) / visibilityWeight, 1)
    : null;

  return {
    total_samples: results.length,
    valid_samples: valid.length,
    failed_samples: results.length - valid.length,
    natural_mention_rate: rate(natural, item => item.targetMentioned),
    brand_direct_mention_rate: rate(direct, item => item.targetMentioned),
    brand_mention_rate: brandMentionRate,
    natural_sample_count: natural.length,
    brand_direct_sample_count: direct.length,
    top_recommended_rate: topRecommendedRate,
    citation_rate: rate(valid, item => item.citations.length > 0),
    owned_content_citation_rate: rate(valid, item => item.targetCitations.length > 0),
    competitor_citation_rate: rate(valid, item => item.competitorCitations.length > 0),
    citation_quality_score: allCitations.length ? round(allCitations.reduce((sum, item) => sum + item.authority_score, 0) / allCitations.length, 1) : null,
    brand_visibility_score: brandVisibilityScore,
    target_share_of_voice: targetShareOfVoice,
    source_count: allCitations.length,
    competitor_count: [...brandVoice.keys()].filter(name => !canonicalTargetNames.has(name)).length,
    opportunity_count: valid.filter(item => !item.targetMentioned && (item.competitorCitations.length > 0 || item.brands.some(brand => !brand.is_target && brand.mention_count > 0))).length,
    target_average_rank: targetRanks.length ? round(targetRanks.reduce((sum, value) => sum + value, 0) / targetRanks.length, 2) : null,
    target_first_rank_rate: targetRanks.length ? pct(targetRanks.filter(value => value === 1).length, targetRanks.length) : null,
    positive_sentiment_rate: [...sentimentMap.values()].some(Boolean) ? pct(sentimentMap.get('positive'), [...sentimentMap.values()].reduce((sum, value) => sum + value, 0)) : null,
    opening_mention_rate: [...positionMap.values()].some(Boolean) ? pct(positionMap.get('opening'), [...positionMap.values()].reduce((sum, value) => sum + value, 0)) : null,
    sentiment_distribution: [...sentimentMap.entries()].map(([sentiment, count]) => ({ sentiment, count })),
    mention_position_distribution: [...positionMap.entries()].map(([position, count]) => ({ position, count })),
    brand_voice_ranking: [...brandVoice.entries()].map(([brand, mentions]) => ({
      brand,
      mentions,
      share_of_voice: totalVoice ? round(mentions / totalVoice, 4) : 0,
      is_target: canonicalTargetNames.has(brand),
    })).sort((a, b) => b.mentions - a.mentions),
    source_authority_ranking: sourceAuthorityRanking,
    source_type_distribution: [...sourceTypeMap.entries()].map(([type, uses]) => ({ type, uses })).sort((a, b) => b.uses - a.uses),
    content_adoption: [...adoptionMap.entries()].map(([form, count]) => ({ form, count, rate: valid.length ? round(count / valid.length * 100, 2) : 0 })),
    content_traits: [...traitMap.entries()].map(([trait, count]) => ({ trait, count })).sort((a, b) => b.count - a.count || a.trait.localeCompare(b.trait)),
  };
}

export function aggregatePlatformMetrics(results = [], targetBrands = [], options = {}) {
  const labels = options.platformLabels || {};
  const groups = new Map();
  for (const result of results || []) {
    const platform = String(result?.platform || 'unknown');
    if (!groups.has(platform)) groups.set(platform, []);
    groups.get(platform).push(result);
  }
  return [...groups.entries()].map(([platform, items]) => ({
    platform,
    label: labels[platform] || platform,
    ...aggregateMonitorMetrics(items, targetBrands, options),
  })).sort((a, b) => b.valid_samples - a.valid_samples || a.label.localeCompare(b.label, 'zh-CN'));
}

export function buildMonitorTrend(archives = [], targetBrands = [], options = {}) {
  return [...archives].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map(archive => {
    const aliases = String(archive.config?.aliasesText || '').split(/\r?\n|[，,、;]/).map(item => item.trim()).filter(Boolean);
    const canonical = typeof targetBrands[0] === 'string' ? targetBrands[0] : targetBrands[0]?.name;
    const archiveTargets = aliases.length ? [{ name: canonical || aliases[0], aliases }] : targetBrands;
    const ownedDomains = String(archive.config?.ownedDomainsText || '').split(/\r?\n|[，,、;]/).map(item => item.trim()).filter(Boolean);
    const stats = aggregateMonitorMetrics(archive.results || [], archiveTargets, {
      ...options,
      ownedDomains: ownedDomains.length ? ownedDomains : options.ownedDomains,
    });
    return {
      id: archive.id,
      createdAt: archive.createdAt,
      valid_samples: stats.valid_samples,
      citation_rate: stats.citation_rate,
      owned_content_citation_rate: stats.owned_content_citation_rate,
      citation_quality_score: stats.citation_quality_score,
      brand_visibility_score: stats.brand_visibility_score,
      brand_mention_rate: stats.brand_mention_rate,
    };
  });
}
