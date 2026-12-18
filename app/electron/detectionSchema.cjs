/**
 * 检测结果统一协议（平台驱动、证据校验、Agent 审查共用）
 *
 * 这里不负责抓取或分析，只负责：
 * - 创建标准结果对象；
 * - 把旧版结果标准化为新协议；
 * - 判断结果是否具备最基本的有效证据。
 */

const SCHEMA_VERSION = 1;
const RESULT_STATUSES = new Set(['pending', 'running', 'complete', 'failed', 'cancelled']);

function nowIso() { return new Date().toISOString(); }

function text(value) { return typeof value === 'string' ? value : String(value || ''); }

function emptyResult({ id, platform = '', question = '', index = 0 } = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: text(id) || `detect-${Date.now().toString(36)}-${index}`,
    platform: text(platform),
    question: text(question).trim(),
    index: Number.isInteger(index) ? index : 0,
    status: 'pending',
    error: '',
    answer: { text: '', html: '', length: 0 },
    citations: { visibleCount: 0, announcedCount: 0, keywordCount: 0, extractedCount: 0, expanded: false, acquisition: '', items: [], rawText: '' },
    timing: { submittedAt: '', answerStartedAt: '', answerCompletedAt: '', durationMs: 0 },
    evidence: { answerScreenshotPath: '', fullPageScreenshotPath: '', domSnapshotPath: '', timelinePath: '' },
    validation: { valid: false, confidence: 0, issues: [], retryRequired: false },
    judge: null,
    meta: {},
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

function normalizeCitation(item, index = 0) {
  const domainFromUrl = value => {
    try { return new URL(text(value)).hostname.replace(/^www\./i, ''); } catch { return ''; }
  };
  if (typeof item === 'string') return { index: index + 1, title: '', url: item, domain: domainFromUrl(item), visibleText: '', sourceType: 'unknown', confidence: 0, unverified: false, context: {} };
  const value = item || {};
  return {
    index: Number(value.index) || index + 1,
    title: text(value.title),
    url: text(value.url),
    domain: text(value.domain) || domainFromUrl(value.url),
    visibleText: text(value.visibleText || value.text),
    sourceType: text(value.sourceType || value.source) || 'unknown',
    confidence: Number.isFinite(Number(value.confidence)) ? Number(value.confidence) : 0,
    unverified: value.unverified === true,
    context: value.context && typeof value.context === 'object' ? value.context : {},
  };
}

/** 将旧版 ask 返回值或任意部分结果转换为统一协议。 */
function normalizeDetectionResult(raw = {}, context = {}) {
  const source = raw || {};
  const result = emptyResult({
    id: source.id || context.id,
    platform: source.platform || context.platform,
    question: source.question || context.question,
    index: source.index ?? context.index ?? 0,
  });
  const answerText = text(source.answer?.text ?? source.answer ?? source.content);
  const status = text(source.status) || (source.error ? 'failed' : answerText.trim() ? 'complete' : 'pending');
  result.status = RESULT_STATUSES.has(status) ? status : 'pending';
  result.error = text(source.error);
  result.answer = {
    text: answerText,
    html: text(source.answer?.html ?? source.answerHtml),
    length: answerText.length,
  };
  const citationSource = source.citations || {};
  const citationItems = Array.isArray(citationSource) ? citationSource : citationSource.items;
  const normalizedItems = (Array.isArray(citationItems) ? citationItems : []).map(normalizeCitation);
  result.citations = {
    ...result.citations,
    visibleCount: Number(citationSource.visibleCount ?? citationSource.announcedCount ?? source.referenceCount) || 0,
    announcedCount: Number(citationSource.announcedCount ?? citationSource.visibleCount ?? source.referenceCount) || 0,
    keywordCount: Number(citationSource.keywordCount ?? source.keywordCount) || 0,
    extractedCount: Number(citationSource.extractedCount ?? normalizedItems.length) || 0,
    expanded: citationSource.expanded === true || citationSource.acquisition === 'expanded-source-panel',
    acquisition: text(citationSource.acquisition),
    items: normalizedItems,
    rawText: text(citationSource.rawText),
  };
  result.timing = { ...result.timing, ...(source.timing || {}) };
  result.evidence = {
    ...result.evidence,
    ...(source.evidence || {}),
    answerScreenshotPath: text(source.evidence?.answerScreenshotPath || source.screenshotPath),
  };
  result.validation = {
    ...result.validation,
    ...(source.validation || {}),
    issues: Array.isArray(source.validation?.issues) ? source.validation.issues.map(text) : [],
  };
  result.judge = source.judge || null;
  result.meta = source.meta && typeof source.meta === 'object' ? source.meta : {};
  result.createdAt = source.createdAt || result.createdAt;
  result.updatedAt = nowIso();
  return result;
}

/** 最基本的证据校验；更严格的页面校验在 Evidence Validator 阶段实现。 */
function validateDetectionResult(result) {
  const issues = [];
  const answerText = text(result?.answer?.text ?? result?.answer);
  if (!result || !text(result.question).trim()) issues.push('问题为空');
  if (!answerText.trim()) issues.push('回答为空');
  if (result?.status === 'failed' || result?.error) issues.push(text(result.error) || '采集失败');
  const valid = issues.length === 0 && ['complete', 'running'].includes(result.status);
  return {
    valid,
    confidence: valid ? 1 : 0,
    issues: [...new Set(issues)],
    retryRequired: !valid,
  };
}

module.exports = {
  SCHEMA_VERSION,
  RESULT_STATUSES,
  emptyResult,
  normalizeCitation,
  normalizeDetectionResult,
  validateDetectionResult,
};
