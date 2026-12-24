import { classifyQuestionCluster, stratifiedSampleResults } from './questionClusters.mjs';

const text = value => String(value || '').replace(/\s+/g, ' ').trim();
const unique = items => [...new Set(items.map(item => text(item)).filter(Boolean))];
const count = (value, pattern) => (String(value || '').match(pattern) || []).length;

function domainOf(rawUrl = '') {
  try { return new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

export function sourceFamilyForDomain(domain = '') {
  const value = String(domain || '').toLowerCase();
  if (/douyin\.com$/.test(value)) return '抖音';
  if (/toutiao\.com$/.test(value)) return '今日头条';
  if (/baijiahao\.baidu\.com$/.test(value)) return '百家号';
  if (/mp\.weixin\.qq\.com$/.test(value)) return '微信公众号';
  if (/zhihu\.com$/.test(value)) return '知乎';
  if (/xiaohongshu\.com$/.test(value)) return '小红书';
  if (/bilibili\.com$/.test(value)) return '哔哩哔哩';
  if (/weibo\.com$/.test(value)) return '微博';
  if (/sohu\.com$/.test(value)) return '搜狐号';
  if (/163\.com$/.test(value)) return '网易号';
  if (/qq\.com$/.test(value)) return '腾讯内容';
  if (/people\.com\.cn$|xinhuanet\.com$|cctv\.com$|thepaper\.cn$|jiemian\.com$/.test(value)) return '权威媒体';
  if (/\.gov\.cn$|\.gov$/.test(value)) return '政府机构';
  return value || '未知来源';
}

function stripHtml(html = '') {
  return String(html)
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h[1-6]>|<\/tr>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]{1,6});?/gi, (full, code) => {
      const cp = parseInt(code, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&#(\d{1,7});?/g, (full, code) => {
      const cp = Number(code);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&quot;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&#39;|&apos;|&lsquo;|&rsquo;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&middot;/gi, '·')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const INTERSTITIAL_PAGE_RE = /(?:^验证码中间页$|^Hello\s*Quark$|验证码中间页|请完成安全验证|请完成人机验证|滑动验证|链接已过期|链接超时，请关闭页面|该内容已被发布者删除|404\s*Not\s*Found|403\s*Forbidden|Access\s*Denied)/i;

function evaluateSourceUsability(rawHtml = '', visible = '') {
  const raw = String(rawHtml || '').trim();
  if (!raw) return { usable: false, reason: '响应为空' };
  if (/^%PDF-\d/i.test(raw)) return { usable: false, reason: '目标为 PDF 二进制文件' };
  const replacementCount = count(raw, /\uFFFD/g);
  if (/百度百科错误页|(?:您所?访问的|您浏览的|所请求的)页面不存在|页面已被删除|请完成安全验证|请完成人机验证|验证码中间页|百度安全验证/.test(visible.slice(0, 350))) return { usable: false, reason: '命中平台验证或失效中间页' };
  if (/^此功能需要访问.{0,20}APP/i.test(visible) && !/加入购物车|立即购买|产品参数|商品详情/.test(visible)) return { usable: false, reason: '只显示应用下载提示' };
  if (visible.length < 40) return { usable: false, reason: '页面可见正文不足（可能为动态空壳或拦截页）' };
  if (/(?:^|\s)(?:页面不存在|找不到该页面|您访问的页面不存在|百度安全验证|页面已删除|404 Not Found|Access Denied)(?:\s|$)/i.test(visible.slice(0, 200))
    || (visible.length < 600 && INTERSTITIAL_PAGE_RE.test(visible))) return { usable: false, reason: '命中平台验证或失效中间页' };
  if (replacementCount > 10 && replacementCount / Math.max(1, visible.length) > 0.04) {
    return { usable: false, reason: '响应存在编码损坏，已排除结构统计' };
  }
  return { usable: true, reason: '' };
}

function headingTexts(html = '') {
  const output = [];
  const regex = /<(h[1-4])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = regex.exec(String(html)))) {
    const label = stripHtml(match[2]).slice(0, 160);
    if (label) output.push({ level: match[1].toUpperCase(), text: label });
    if (output.length >= 20) break;
  }
  return output;
}

export function analyzeSourceDocument({ url = '', platform = '', title = '', sourceType = '', ownership = '', html = '' } = {}) {
  const usability = evaluateSourceUsability(html, stripHtml(html));
  const visible = usability.usable ? stripHtml(html).replace(/\uFFFD+/g, '') : '';
  const headings = usability.usable ? headingTexts(html) : [];
  const formats = [];
  const structures = [];
  const faqCount = count(visible, /(?:常见问题|FAQ|问[:：]|答[:：]|Q[:：]|A[:：])/gi);
  const dataCount = count(visible, /\d+(?:\.\d+)?\s*(?:%|元|万元|年|月|天|小时|mm|cm|㎡|平方米|级|项|个|次|倍)/gi);
  const listCount = count(html, /<(?:ul|ol)\b/gi);
  const tableCount = count(html, /<table\b/gi);
  const imageCount = count(html, /<img\b/gi);
  const comparisonCount = count(visible, /(?:对比|区别|优缺点|相比|vs\.?|VS|选择哪|哪家|排名)/gi);
  const stepCount = count(visible, /(?:第[一二三四五六七八九十]+步|步骤|流程|先.+再.+最后|如何|方法)/gi);
  const caseCount = count(visible, /(?:案例|客户|项目|实测|测评|体验|改造前|改造后)/gi);
  if (faqCount) formats.push('问答 / FAQ');
  if (comparisonCount) formats.push('对比 / 评测');
  if (stepCount) formats.push('步骤 / 指南');
  if (caseCount) formats.push('案例 / 实测');
  if (dataCount >= 3) formats.push('数据 / 参数');
  if (listCount) formats.push('列表');
  if (tableCount) formats.push('表格');
  if (!formats.length) formats.push('叙述型文章');
  if (headings.length >= 4) structures.push('多级标题');
  if (headings.some(item => /结论|答案|总结/.test(item.text))) structures.push('结论先行');
  if (faqCount) structures.push('问题—回答');
  if (comparisonCount) structures.push('横向对比');
  if (stepCount) structures.push('步骤拆解');
  if (caseCount) structures.push('案例证明');
  if (dataCount >= 3) structures.push('量化证据');
  return {
    url,
    domain: domainOf(url),
    family: sourceFamilyForDomain(domainOf(url)),
    platform,
    title: text(title) || headings[0]?.text || domainOf(url),
    sourceType,
    ownership,
    opened: usability.usable,
    ...(usability.reason && String(html || '').trim() ? { error: usability.reason } : {}),
    visibleLength: visible.length,
    headings,
    paragraphCount: count(html, /<p\b/gi),
    listCount,
    tableCount,
    imageCount,
    faqCount,
    dataCount,
    comparisonCount,
    stepCount,
    caseCount,
    formats: unique(formats),
    structures: unique(structures),
    excerpt: visible.slice(0, 1200),
  };
}

const SKIP_RESEARCH_URL_RE = /\.(?:pdf|doc|docx|xls|xlsx|ppt|pptx)(?:$|[?#])/i;
const SKIP_RESEARCH_HOST_RE = /^(?:account\.tencent\.com|passport\.[a-z0-9.-]+|login\.[a-z0-9.-]+)$/i;
const LOW_PRIORITY_VIDEO_URL_RE = /(?:iesdouyin\.com\/share\/video\/|douyin\.com\/video\/|page\.sm\.cn\/blm\/video-page)/i;

export function collectOpenableSourceCandidates(results = [], { maxTotal = 20, maxPerPlatform = 5 } = {}) {
  const seen = new Set();
  const perPlatform = new Map();
  const buckets = new Map();
  for (const result of results || []) {
    const platform = String(result?.platform || 'unknown');
    if (!buckets.has(platform)) buckets.set(platform, []);
    for (const source of result?.citations?.items || []) {
      const url = String(source?.url || '');
      const key = `${platform}|${url}`;
      if (!/^https?:\/\//i.test(url) || seen.has(key)) continue;
      try {
        const parsed = new URL(url);
        if (SKIP_RESEARCH_URL_RE.test(parsed.pathname) || SKIP_RESEARCH_HOST_RE.test(parsed.hostname)) continue;
      } catch { continue; }
      seen.add(key);
      buckets.get(platform).push({
        url,
        platform,
        title: source.title || source.visibleText || source.domain || url,
        sourceType: source.source_type || source.sourceType || '',
        ownership: source.ownership || 'third_party',
        lowPriority: LOW_PRIORITY_VIDEO_URL_RE.test(url),
      });
    }
  }
  const output = [];
  for (const [platform, list] of buckets.entries()) {
    /* 同一平台优先挑选可读取正文的图文网页，再回退短视频分享页，保持同类原有顺序 */
    const ordered = [
      ...list.filter(item => !item.lowPriority),
      ...list.filter(item => item.lowPriority),
    ];
    for (const item of ordered) {
      const used = perPlatform.get(platform) || 0;
      if (used >= maxPerPlatform || output.length >= maxTotal) break;
      perPlatform.set(platform, used + 1);
      const { lowPriority: _ignored, ...cleanItem } = item;
      output.push(cleanItem);
    }
  }
  return output;
}

// 每次监控独立缓存进行中的请求。空闲槽位立即领取下一篇，不等整批最慢的网页。
export function createResearchQueue(limit = 4) {
  const cache = new Map();
  const pending = [];
  let active = 0;
  const schedule = () => {
    if (!pending.length || active >= limit) return;
    active++;
    const { read, resolve, reject } = pending.shift();
    Promise.resolve().then(read).then(resolve, reject).finally(() => { active--; schedule(); });
  };
  return (url, read) => {
    if (!cache.has(url)) cache.set(url, new Promise((resolve, reject) => {
      pending.push({ read, resolve, reject });
      schedule();
    }));
    return cache.get(url);
  };
}

export async function researchOpenSources(fetchUrl, results = [], options = {}) {
  const candidates = collectOpenableSourceCandidates(results, options);
  const queue = options.queue || createResearchQueue();
  const read = async candidate => {
    let failure = '';
    try {
      const html = await fetchUrl(candidate.url);
      const parsed = analyzeSourceDocument({ ...candidate, html });
      if (parsed.opened || !options.renderSource || /验证|失效|PDF/.test(parsed.error || '')) return { ...parsed, method: 'http' };
      failure = parsed.error;
    } catch (error) {
      failure = String(error?.message || error).slice(0, 160);
      if (!options.renderSource || /HTTP (401|403|404|410|429)|非公开地址/.test(failure)) throw error;
    }
    try {
      const html = await options.renderSource(candidate.url);
      return { ...analyzeSourceDocument({ ...candidate, html }), method: 'browser' };
    } catch (error) {
      throw Error(failure + '；渲染重试失败 ' + String(error?.message || error).slice(0, 100));
    }
  };
  return Promise.all(candidates.map(async candidate => {
    try {
      const parsed = await queue(candidate.url, () => read(candidate));
      return { ...parsed, ...candidate };
    } catch (error) {
      return { ...analyzeSourceDocument(candidate), error: String(error?.message || error).slice(0, 200) };
    }
  }));
}

export function aggregatePlatformContentPreferences(sourceResearch = [], platformLabels = {}) {
  const groups = new Map();
  for (const source of sourceResearch || []) {
    const platform = String(source.platform || 'unknown');
    if (!groups.has(platform)) groups.set(platform, { platform, label: platformLabels[platform] || platform, openedSources: 0, families: new Map(), domains: new Map(), formats: new Map(), structures: new Map() });
    const group = groups.get(platform);
    if (!source.opened) continue;
    group.openedSources += 1;
    for (const [map, key] of [[group.families, source.family], [group.domains, source.domain]]) if (key) map.set(key, (map.get(key) || 0) + 1);
    for (const format of source.formats || []) group.formats.set(format, (group.formats.get(format) || 0) + 1);
    for (const structure of source.structures || []) group.structures.set(structure, (group.structures.get(structure) || 0) + 1);
  }
  const rank = map => [...map.entries()].map(([name, uses]) => ({ name, uses })).sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'zh-CN'));
  return [...groups.values()].map(group => ({
    platform: group.platform,
    label: group.label,
    openedSources: group.openedSources,
    families: rank(group.families),
    domains: rank(group.domains),
    formats: rank(group.formats),
    structures: rank(group.structures),
  }));
}

export function buildContentIntelligencePrompt({ brandName = '', industryContext = '', platformLabels = {}, results = [], sourceResearch = [], clusterMetrics = [] } = {}) {
  const validResults = (results || []).filter(item => !item?.error && text(item?.answer?.text || item?.answer));
  const sampledResults = stratifiedSampleResults(validResults, { maxTotal: 32 });
  const answers = sampledResults.map(item => ({
    platform: platformLabels[item.platform] || item.platform,
    cluster: classifyQuestionCluster(item.question).shortTitle,
    question: item.question,
    answer: text(item.answer?.text || item.answer).slice(0, 750),
  }));
  const sources = (sourceResearch || []).filter(item => item.opened).slice(0, 20).map(item => ({
    platform: platformLabels[item.platform] || item.platform,
    domain: item.domain,
    family: item.family,
    title: item.title,
    formats: item.formats,
    structures: item.structures,
    headings: item.headings,
    dataCount: item.dataCount,
    excerpt: item.excerpt.slice(0, 700),
  }));
  const clusterSummary = Array.isArray(clusterMetrics) && clusterMetrics.length >= 2
    ? `\n决策链路分环节覆盖摘要（共 ${validResults.length} 条有效回答，以下样本已按环节×平台分层均匀抽样 ${answers.length} 条）：${JSON.stringify(clusterMetrics.map(c => ({ stage: c.shortTitle, questions: c.questionCount, valid: c.valid_samples, visibility: c.brand_visibility_score, mentionRate: c.brand_mention_rate, opportunities: c.opportunity_count })))}`
    : '';
  return `你是资深 GEO 内容情报研究员。只输出严格合法的紧凑 JSON（单行或最小缩进），禁止 Markdown 代码块和任何额外说明。
品牌：${brandName || '未提供'}
行业与地域场景：${industryContext || '请从问题中谨慎推断'}${clusterSummary}
AI 回答样本：${JSON.stringify(answers)}
实际打开的引用文章：${JSON.stringify(sources)}

任务：研究不同 AI 平台实际引用了什么来源、偏好什么文章结构；总结回答反复关注的决策维度与专业术语；为每个问题生成点对点可执行内容简报。

输出结构：
{
  "platform_preferences":[{
    "platform":"",
    "source_families":[{"name":"","evidence_count":0,"interpretation":""}],
    "preferred_structures":[{"name":"","evidence_count":0,"interpretation":""}],
    "summary":""
  }],
  "answer_concerns":[{"topic":"","evidence_count":0,"platforms":[],"why_it_matters":"","example_evidence":""}],
  "professional_terms":[{"term":"","evidence_count":0,"context":"","content_advice":""}],
  "query_briefs":[{
    "question":"",
    "intent":"",
    "ai_concerns":[],
    "missing_evidence":[],
    "local_factors":[{"name":"","status":"observed|recommended","reason":""}],
    "recommended_title":"",
    "recommended_structure":[],
    "required_terms":[],
    "source_targets":[]
  }],
  "limitations":[]
}

约束：
1. 平台信源与文章结构偏好只能依据“实际打开的引用文章”，没有样本就写样本不足，禁止凭经验断言；
2. answer_concerns 输出最重要的 6–10 项，professional_terms 输出最重要的 8–12 项，且必须能在回答样本中找到依据；
3. 地域或季节因素若没有出现在样本中但对行业可能重要，可以作为 recommended，并在报告中标记“建议验证”；不得写成已观察事实；
4. query_briefs 最多 8 条（按去重后的核心问题逐题覆盖），逐题给出针对「${brandName || '目标品牌'}」的可执行文章标题、4–6 节章节结构、必备术语和优先投放的目标信源；
5. JSON 字符串内部如需引用词语，一律使用中文引号「」或“”，严禁在 JSON 字符串值内部出现未转义的英文双引号 "；
6. 严禁输出内部变量名、反引号、null 或无法解释的英文代码。`;
}

const list = (value, limit = 20) => (Array.isArray(value) ? value : []).slice(0, limit);
const clean = (value, max = 1000) => text(value).slice(0, max);

export function normalizeContentIntelligence(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    platform_preferences: list(source.platform_preferences, 10).map(item => ({
      platform: clean(item?.platform, 120),
      source_families: list(item?.source_families, 10).map(entry => ({ name: clean(entry?.name, 160), evidence_count: Math.max(0, Number(entry?.evidence_count) || 0), interpretation: clean(entry?.interpretation, 600) })).filter(entry => entry.name),
      preferred_structures: list(item?.preferred_structures, 10).map(entry => ({ name: clean(entry?.name, 160), evidence_count: Math.max(0, Number(entry?.evidence_count) || 0), interpretation: clean(entry?.interpretation, 600) })).filter(entry => entry.name),
      summary: clean(item?.summary, 1000),
    })).filter(item => item.platform),
    answer_concerns: list(source.answer_concerns, 30).map(item => ({ topic: clean(item?.topic, 160), evidence_count: Math.max(0, Number(item?.evidence_count) || 0), platforms: unique(list(item?.platforms, 10)), why_it_matters: clean(item?.why_it_matters, 800), example_evidence: clean(item?.example_evidence, 800) })).filter(item => item.topic),
    professional_terms: list(source.professional_terms, 40).map(item => ({ term: clean(item?.term, 120), evidence_count: Math.max(0, Number(item?.evidence_count) || 0), context: clean(item?.context, 800), content_advice: clean(item?.content_advice, 800) })).filter(item => item.term),
    query_briefs: list(source.query_briefs, 12).map(item => ({
      question: clean(item?.question, 1000),
      intent: clean(item?.intent, 300),
      ai_concerns: unique(list(item?.ai_concerns, 12)),
      missing_evidence: unique(list(item?.missing_evidence, 12)),
      local_factors: list(item?.local_factors, 10).map(entry => ({ name: clean(entry?.name, 200), status: entry?.status === 'observed' ? 'observed' : 'recommended', reason: clean(entry?.reason, 600) })).filter(entry => entry.name),
      recommended_title: clean(item?.recommended_title, 300),
      recommended_structure: unique(list(item?.recommended_structure, 15)),
      required_terms: unique(list(item?.required_terms, 20)),
      source_targets: unique(list(item?.source_targets, 15)),
    })).filter(item => item.question),
    limitations: unique(list(source.limitations, 20)),
  };
}
