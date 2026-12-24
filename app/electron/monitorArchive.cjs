const MAX_ARCHIVES_PER_BRAND = 12;

const text = (value, max = 0) => {
  const output = typeof value === 'string' ? value : String(value || '');
  return max > 0 ? output.slice(0, max) : output;
};

function compactCitation(item = {}, index = 0) {
  return {
    index: Number(item.index) || index + 1,
    title: text(item.title, 300),
    url: text(item.url, 2000),
    domain: text(item.domain, 240),
    visibleText: text(item.visibleText, 500),
    sourceType: text(item.sourceType || item.source, 120),
    confidence: Number(item.confidence) || 0,
    unverified: item.unverified === true,
  };
}

function compactDetectionResult(result = {}) {
  const answer = result.answer && typeof result.answer === 'object' ? result.answer : { text: result.answer };
  const citations = result.citations || {};
  const diagnostic = result.meta?.diagnostic || null;
  return {
    schemaVersion: Number(result.schemaVersion) || 1,
    id: text(result.id, 160),
    platform: text(result.platform, 80),
    question: text(result.question, 2000),
    index: Number.isInteger(result.index) ? result.index : 0,
    status: text(result.status, 40),
    error: text(result.error, 600),
    answer: { text: text(answer?.text), length: text(answer?.text).length },
    citations: {
      visibleCount: Number(citations.visibleCount) || 0,
      announcedCount: Number(citations.announcedCount) || 0,
      keywordCount: Number(citations.keywordCount) || 0,
      extractedCount: Number(citations.extractedCount) || 0,
      expanded: citations.expanded === true,
      acquisition: text(citations.acquisition, 120),
      rawText: text(citations.rawText, 500),
      items: (Array.isArray(citations.items) ? citations.items : []).map(compactCitation),
    },
    timing: { ...(result.timing || {}) },
    evidence: { ...(result.evidence || {}) },
    validation: { ...(result.validation || {}) },
    judge: result.judge || null,
    l1: result.l1 || null,
    l1Meta: result.l1Meta && typeof result.l1Meta === 'object' ? {
      targetKey: text(result.l1Meta.targetKey, 500),
      version: text(result.l1Meta.version, 40),
    } : null,
    l1Error: text(result.l1Error, 600),
    question_intent: text(result.question_intent, 80),
    meta: {
      code: text(result.meta?.code, 80),
      requiresHuman: result.meta?.requiresHuman === true,
      stable: result.meta?.stable !== false,
      recovered: result.meta?.recovered === true,
      warning: text(result.meta?.warning, 600),
      diagnostic: diagnostic ? {
        length: Number(diagnostic.length || diagnostic.text?.length) || 0,
        selectorMatched: text(diagnostic.selectorMatched, 300),
      } : null,
    },
    createdAt: result.createdAt || '',
    updatedAt: result.updatedAt || '',
  };
}

function compactAnalysis(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    promptVersion: text(source.promptVersion, 40),
    generatedAt: text(source.generatedAt, 80),
    insights: text(source.insights, 60000),
    report: text(source.report, 120000),
    modelError: text(source.modelError, 1000),
    extractedCount: Number(source.extractedCount) || 0,
    modelNarrative: source.modelNarrative && typeof source.modelNarrative === 'object' ? {
      executive_judgement: text(source.modelNarrative.executive_judgement, 2000),
      diagnostic_essay: text(source.modelNarrative.diagnostic_essay, 12000),
      content_strategy_essay: text(source.modelNarrative.content_strategy_essay, 12000),
      platform_narratives: (Array.isArray(source.modelNarrative.platform_narratives) ? source.modelNarrative.platform_narratives : []).slice(0, 10).map(item => ({
        platform: text(item?.platform, 160),
        analysis: text(item?.analysis, 4000),
      })),
      example_recommendations: (Array.isArray(source.modelNarrative.example_recommendations) ? source.modelNarrative.example_recommendations : []).slice(0, 8).map(item => ({
        scenario: text(item?.scenario, 300),
        example: text(item?.example, 4000),
        rationale: text(item?.rationale, 2000),
      })),
      strategic_findings: (Array.isArray(source.modelNarrative.strategic_findings) ? source.modelNarrative.strategic_findings : []).slice(0, 8).map(item => ({
        title: text(item?.title, 300),
        evidence: text(item?.evidence, 1000),
        implication: text(item?.implication, 1000),
      })),
      risk_notes: (Array.isArray(source.modelNarrative.risk_notes) ? source.modelNarrative.risk_notes : []).slice(0, 10).map(item => text(item, 500)),
    } : null,
    technicalAudit: Array.isArray(source.technicalAudit) ? source.technicalAudit.slice(0, 20).map(domain => ({
      domain: text(domain?.domain, 300),
      llmsExists: domain?.llmsExists === true,
      checks: (Array.isArray(domain?.checks) ? domain.checks : []).slice(0, 20).map(item => ({
        label: text(item?.label, 160),
        status: text(item?.status, 40),
        detail: text(item?.detail, 1000),
      })),
      errors: (Array.isArray(domain?.errors) ? domain.errors : []).slice(0, 10).map(item => text(item, 500)),
    })) : [],
    sourceResearch: (Array.isArray(source.sourceResearch) ? source.sourceResearch : []).slice(0, 30).map(item => ({
      url: text(item?.url, 2000),
      domain: text(item?.domain, 300),
      family: text(item?.family, 160),
      platform: text(item?.platform, 80),
      title: text(item?.title, 500),
      sourceType: text(item?.sourceType, 80),
      ownership: text(item?.ownership, 80),
      opened: item?.opened === true,
      method: text(item?.method, 20),
      visibleLength: Number(item?.visibleLength) || 0,
      headings: (Array.isArray(item?.headings) ? item.headings : []).slice(0, 20).map(heading => ({ level: text(heading?.level, 20), text: text(heading?.text, 300) })),
      formats: (Array.isArray(item?.formats) ? item.formats : []).slice(0, 20).map(value => text(value, 160)),
      structures: (Array.isArray(item?.structures) ? item.structures : []).slice(0, 20).map(value => text(value, 160)),
      excerpt: text(item?.excerpt, 1600),
      error: text(item?.error, 500),
    })),
    contentPreferences: (Array.isArray(source.contentPreferences) ? source.contentPreferences : []).slice(0, 10).map(item => ({
      platform: text(item?.platform, 80),
      label: text(item?.label, 120),
      openedSources: Number(item?.openedSources) || 0,
      families: (Array.isArray(item?.families) ? item.families : []).slice(0, 15),
      domains: (Array.isArray(item?.domains) ? item.domains : []).slice(0, 15),
      formats: (Array.isArray(item?.formats) ? item.formats : []).slice(0, 15),
      structures: (Array.isArray(item?.structures) ? item.structures : []).slice(0, 15),
    })),
    contentIntelligence: source.contentIntelligence && typeof source.contentIntelligence === 'object' ? source.contentIntelligence : null,
    analysisMeta: source.analysisMeta && typeof source.analysisMeta === 'object' ? {
      analysisDurationMs: Number(source.analysisMeta.analysisDurationMs) || 0,
      collectionDurationMs: Number(source.analysisMeta.collectionDurationMs) || 0,
      totalDurationMs: Number(source.analysisMeta.totalDurationMs) || 0,
      modelCallCount: Number(source.analysisMeta.modelCallCount) || 0,
    } : null,
  };
}

function createMonitorArchive(raw = {}, now = () => new Date()) {
  const createdAt = raw.createdAt || now().toISOString();
  const config = raw.config && typeof raw.config === 'object' ? raw.config : {};
  const results = (Array.isArray(raw.results) ? raw.results : []).map(compactDetectionResult);
  const questions = Array.isArray(config.questions)
    ? config.questions.map(question => text(question, 2000)).filter(Boolean)
    : [];
  return {
    id: text(raw.id, 160) || `monitor-${Date.parse(createdAt) || Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt,
    questionCount: Number(raw.questionCount) || questions.length || new Set(results.map(item => item.question).filter(Boolean)).size,
    answerCount: results.length,
    config: {
      questions,
      questionsText: text(config.questionsText),
      platform: text(config.platform, 80) || 'all',
      intentText: text(config.intentText, 80) || 'category_awareness',
      rounds: Math.max(1, Math.min(20, Number(config.rounds) || 1)),
      aliasesText: text(config.aliasesText),
      ownedDomainsText: text(config.ownedDomainsText),
      competitorsText: text(config.competitorsText),
      industryContextText: text(config.industryContextText),
      minimizeBrowser: config.minimizeBrowser !== false,
      platformConcurrency: Math.max(1, Math.min(5, Number(config.platformConcurrency) || 3)),
      evidenceMode: ['full', 'viewport', 'none'].includes(config.evidenceMode) ? config.evidenceMode : 'viewport',
    },
    results,
    analysis: compactAnalysis(raw.analysis),
  };
}

function normalizeArchiveStore(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const brands = {};
  for (const [key, value] of Object.entries(source.brands || {})) {
    brands[key] = (Array.isArray(value) ? value : []).map(item => createMonitorArchive(item));
  }
  return { version: 1, brands };
}

function listMonitorArchives(store, brandKey) {
  const normalized = normalizeArchiveStore(store);
  return [...(normalized.brands[text(brandKey) || 'default'] || [])]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

function addMonitorArchive(store, brandKey, raw, { limit = MAX_ARCHIVES_PER_BRAND } = {}) {
  const normalized = normalizeArchiveStore(store);
  const key = text(brandKey) || 'default';
  const archive = createMonitorArchive(raw);
  const existing = normalized.brands[key] || [];
  const archives = [archive, ...existing.filter(item => item.id !== archive.id)]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, Math.max(1, Number(limit) || MAX_ARCHIVES_PER_BRAND));
  normalized.brands[key] = archives;
  return { store: normalized, archive, archives };
}

function deleteMonitorArchive(store, brandKey, archiveId) {
  const normalized = normalizeArchiveStore(store);
  const key = text(brandKey) || 'default';
  normalized.brands[key] = (normalized.brands[key] || []).filter(item => item.id !== archiveId);
  return { store: normalized, archives: listMonitorArchives(normalized, key) };
}

module.exports = {
  MAX_ARCHIVES_PER_BRAND,
  compactDetectionResult,
  compactAnalysis,
  createMonitorArchive,
  normalizeArchiveStore,
  listMonitorArchives,
  addMonitorArchive,
  deleteMonitorArchive,
};
