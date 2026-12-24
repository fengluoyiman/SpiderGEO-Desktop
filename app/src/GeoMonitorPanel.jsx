import { localFileUrl } from './localFileUrl.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateMonitorMetrics, aggregatePlatformMetrics, buildMonitorTrend } from './monitorMetrics.mjs';
import { buildL2Prompt, buildL3Prompt, MONITOR_PROMPT_VERSION } from './monitorPrompts.mjs';
import { buildLocalGeoReport } from './monitorReport.mjs';
import { buildProfessionalGeoReportData, buildProfessionalGeoReportHtml, buildProfessionalGeoReportText } from './geoReportDocument.mjs';
import { auditOwnedDomains } from './geoTechnicalAudit.mjs';
import { describeMonitorSource, sanitizeMonitorResults, sanitizeMonitorSources } from './monitorSources.mjs';
import ProfessionalGeoReport from './ProfessionalGeoReport.jsx';
import { aggregatePlatformContentPreferences, buildContentIntelligencePrompt, normalizeContentIntelligence, createResearchQueue, researchOpenSources } from './contentIntelligence.mjs';
import { buildSampleMaturity } from './sampleMaturity.mjs';
import { classifyQuestionIntent } from './reportIntent.mjs';
import { readUploadText } from './importText.mjs';
import { buildQuestionExtractionPrompt, fallbackQuestionList, parseQuestionLines, parseQuestionList } from './questionImport.mjs';
import { questionPresets, resolveQuestionPreset } from './questionPresets.mjs';
import { parseLooseJson } from './jsonRepair.mjs';
import { runBatchL1Extraction } from './batchExtract.mjs';
import { buildResumeState, createMonitorMerger, mergeMonitorResults } from './monitorResume.mjs';
import { aggregateClusterMetrics, stratifiedSampleResults } from './questionClusters.mjs';
import './monitor-report.css';

const parseLines = value => [...new Set(String(value || '').split(/\r?\n|[，,、;]/).map(item => item.trim()).filter(Boolean))];
const answerText = item => String(item?.answer?.text ?? item?.answer ?? '');
const safeRate = value => value == null ? '—' : `${value}%`;
const safeScore = value => value == null ? '—' : String(value);
const clamp = value => Math.max(0, Math.min(100, Number(value) || 0));
const SOURCE_LABELS = {
  official: '品牌官方', government: '政府机构', academic: '学术研究', media: '权威媒体',
  industry_media: '行业媒体', encyclopedia: '百科知识', community: '专业社区',
  commerce: '电商平台', social: '社交内容', other: '其他来源',
};
const ADOPTION_LABELS = { core_claim: '核心观点', supporting_data: '补充数据', link_mention: '链接提及', none: '未采纳' };
const TABS = [['overview', '诊断概览'], ['sources', '高权重信源'], ['competitors', '竞品格局'], ['report', '专业报告'], ['answers', '回答记录']];
const LOGIN_STATE_LABELS = {
  idle: '待确认', opening: '正在打开登录页', waiting: '请在浏览器完成登录',
  connected: '已登录', required: '需要登录', closed: '登录窗口已关闭', error: '登录检查异常',
};
const LOGIN_BUTTON_LABELS = {
  idle: '登录 / 检查', opening: '正在打开…', waiting: '等待完成登录…',
  connected: '已登录', required: '登录', closed: '重试登录', error: '重试登录',
};
const PROGRESS_LABELS = {
  batch: '准备下一批',
  recovery: '重开网页，补测本批失败项',
  login: '检查登录状态',
  'browser-window': '准备后台浏览器',
  'conversation-ready': '输入框已就绪',
  preparing: '创建独立新对话',
  cooldown: '平台安全间隔',
  asking: '正在输入并发送问题',
  answered: '回答采集完成',
  result: '保存回答与信源',
  'platform-error': '平台需要处理',
};
/* 平台兜底表：IPC 未就绪（浏览器预览/旧版本）时仍可选到全部已支持平台。 */
const DEFAULT_PLATFORMS = [
  { name: 'doubao', displayName: '豆包' },
  { name: 'yuanbao', displayName: '腾讯元宝' },
  { name: 'deepseek', displayName: 'DeepSeek' },
  { name: 'qwen', displayName: '通义千问' },
  { name: 'ernie', displayName: '文心一言' },
];

function parseJsonResponse(raw) {
  return parseLooseJson(raw);
}

function Metric({ value, label, note, tone = '' }) {
  return <div className={`monitor-metric geo-metric ${tone}`}><strong>{value}</strong><span>{label}</span>{note && <small>{note}</small>}</div>;
}

function PlatformLoginControl({ platform, status, disabled, onLogin }) {
  return <div className="geo-login-platform">
    <div className="geo-login-platform-name"><b>{platform.displayName}</b><span className={`geo-login-status ${status.state}`} title={status.detail || undefined} role={status.state === 'error' ? 'alert' : 'status'} aria-live="polite">{LOGIN_STATE_LABELS[status.state] || LOGIN_STATE_LABELS.idle}</span></div>
    {status.detail && <small className="geo-login-detail">{status.detail}</small>}
    <button type="button" className="monitor-button secondary geo-login-button" onClick={onLogin} disabled={disabled}>{LOGIN_BUTTON_LABELS[status.state] || LOGIN_BUTTON_LABELS.idle}</button>
  </div>;
}

function BarList({ items = [], valueOf, labelOf, detailOf, empty = '暂无数据' }) {
  const ceiling = Math.max(1, ...items.map(valueOf));
  if (!items.length) return <p className="muted">{empty}</p>;
  return <div className="geo-bars">{items.map((item, index) => {
    const value = Number(valueOf(item)) || 0;
    return <div className="geo-bar-row" key={`${labelOf(item)}-${index}`}>
      <div className="geo-bar-label"><span>{labelOf(item)}</span><b>{detailOf(item)}</b></div>
      <div className="geo-bar-track" aria-hidden="true"><i style={{ width: `${Math.max(value > 0 ? 3 : 0, Math.min(100, value / ceiling * 100))}%` }} /></div>
    </div>;
  })}</div>;
}

function TrendChart({ data = [] }) {
  const width = 760;
  const height = 220;
  const pad = { left: 36, right: 24, top: 20, bottom: 34 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const x = index => pad.left + (data.length <= 1 ? plotWidth / 2 : index / (data.length - 1) * plotWidth);
  const y = value => pad.top + plotHeight - clamp(value) / 100 * plotHeight;
  const series = [
    { key: 'brand_visibility_score', label: '品牌可见度', color: '#534AB7' },
    { key: 'owned_content_citation_rate', label: '自有内容引用率', color: '#D97706' },
  ];
  if (!data.length) return <div className="geo-chart-empty">保存至少一次监控后开始形成趋势。</div>;
  return <div className="geo-trend">
    <div className="geo-chart-legend">{series.map(item => <span key={item.key}><i style={{ background: item.color }} />{item.label}</span>)}</div>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="品牌可见度与自有内容引用率历史趋势">
      {[0, 25, 50, 75, 100].map(value => <g key={value}><line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="geo-grid-line" /><text x={pad.left - 8} y={y(value) + 4} textAnchor="end" className="geo-axis-label">{value}</text></g>)}
      {series.map(item => {
        const points = data.map((row, index) => ({ x: x(index), y: y(row[item.key]), value: row[item.key], row })).filter(point => point.value != null);
        return <g key={item.key}>
          {points.length > 1 && <polyline fill="none" stroke={item.color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={points.map(point => `${point.x},${point.y}`).join(' ')} />}
          {points.map((point, index) => <g key={`${item.key}-${point.row.id || index}`} tabIndex="0" aria-label={`${item.label} ${point.value}`}><circle cx={point.x} cy={point.y} r="5" fill="#fff" stroke={item.color} strokeWidth="3" /><title>{`${new Date(point.row.createdAt).toLocaleDateString('zh-CN')} ${item.label} ${point.value}`}</title></g>)}
        </g>;
      })}
      {data.map((row, index) => <text key={row.id || index} x={x(index)} y={height - 10} textAnchor="middle" className="geo-axis-label">{new Date(row.createdAt).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}</text>)}
    </svg>
    <details className="geo-data-table"><summary>查看趋势数据表</summary><div className="geo-table-wrap"><table><thead><tr><th>日期</th><th>有效样本</th><th>品牌可见度</th><th>自有内容引用率</th><th>引用质量分</th></tr></thead><tbody>
      {data.map((row, index) => <tr key={row.id || index}><td>{new Date(row.createdAt).toLocaleString('zh-CN')}</td><td>{row.valid_samples}</td><td>{safeScore(row.brand_visibility_score)}</td><td>{safeRate(row.owned_content_citation_rate)}</td><td>{safeScore(row.citation_quality_score)}</td></tr>)}
    </tbody></table></div></details>
  </div>;
}

export default function GeoMonitorPanel({ brand, api, onLogin, toast, onClose, open = true }) {
  const brandKey = String(brand?.id || brand?.name || 'default');
  const [questionsText, setQuestionsText] = useState('');
  const [intentText, setIntentText] = useState('category_awareness');
  const [platforms, setPlatforms] = useState(DEFAULT_PLATFORMS);
  const [platformLoginStates, setPlatformLoginStates] = useState({});
  const [platform, setPlatform] = useState('all');
  const [rounds, setRounds] = useState(3);
  const [runIssues, setRunIssues] = useState([]);
  const [platformConcurrency, setPlatformConcurrency] = useState(3);
  const [evidenceMode, setEvidenceMode] = useState('viewport');
  const [minimizeBrowser, setMinimizeBrowser] = useState(true);
  const [aliasesText, setAliasesText] = useState(brand?.name || '');
  const [ownedDomainsText, setOwnedDomainsText] = useState('');
  const [competitorsText, setCompetitorsText] = useState('');
  const [industryContextText, setIndustryContextText] = useState('');
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStage, setAnalysisStage] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [waiting, setWaiting] = useState({});
  const [progress, setProgress] = useState(null);
  const [results, setResults] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [imageData, setImageData] = useState({});
  const [archives, setArchives] = useState([]);
  const [activeArchiveId, setActiveArchiveId] = useState('');
  const [archiveLoading, setArchiveLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [configExpanded, setConfigExpanded] = useState(true);
  const [questionImporting, setQuestionImporting] = useState(false);
  const configDirtyRef = useRef(false);
  const loginPollTimersRef = useRef(new Map());
  const loginChecksRef = useRef(new Set());
  const liveRunRef = useRef({ active: false, archiveId: '', createdAt: '', items: [], savedCount: 0, questions: [], runRounds: 1, saving: false });
  const questions = useMemo(() => parseQuestionLines(questionsText), [questionsText]);
  const platformLabel = useMemo(() => platform === 'all' ? '全平台综合诊断' : ((platforms.find(item => item.name === platform)?.displayName) || '豆包'), [platforms, platform]);
  const platformLabels = useMemo(() => Object.fromEntries(platforms.map(item => [item.name, item.displayName])), [platforms]);
  const selectedPlatformItems = useMemo(() => platform === 'all' ? platforms : platforms.filter(item => item.name === platform), [platforms, platform]);
  const aliases = useMemo(() => parseLines(aliasesText), [aliasesText]);
  const ownedDomains = useMemo(() => parseLines(ownedDomainsText), [ownedDomainsText]);
  const knownCompetitors = useMemo(() => parseLines(competitorsText), [competitorsText]);
  const targetBrands = useMemo(() => [{ name: brand?.name || aliases[0] || '目标品牌', aliases: aliases.length ? aliases : [brand?.name].filter(Boolean), domains: ownedDomains }], [aliases, brand?.name, ownedDomains]);
  const stats = useMemo(() => aggregateMonitorMetrics(results, targetBrands, { ownedDomains, competitors: knownCompetitors }), [results, targetBrands, ownedDomains, knownCompetitors]);
  const platformMetrics = useMemo(() => {
    const calculated = aggregatePlatformMetrics(results, targetBrands, { ownedDomains, competitors: knownCompetitors, platformLabels });
    return selectedPlatformItems.map(item => calculated.find(row => row.platform === item.name) || {
      platform: item.name,
      label: item.displayName,
      total_samples: 0,
      valid_samples: 0,
      brand_mention_rate: null,
      brand_visibility_score: null,
      owned_content_citation_rate: null,
      citation_quality_score: null,
    });
  }, [results, targetBrands, ownedDomains, knownCompetitors, platformLabels, selectedPlatformItems]);
  const trend = useMemo(() => buildMonitorTrend(archives, targetBrands, { ownedDomains }), [archives, targetBrands, ownedDomains]);
  const clusterMetrics = useMemo(() => aggregateClusterMetrics(results, targetBrands, { ownedDomains, competitors: knownCompetitors }), [results, targetBrands, ownedDomains, knownCompetitors]);
  const resumeState = useMemo(() => buildResumeState({
    platforms: selectedPlatformItems.map(item => item.name),
    questions,
    rounds,
    existingResults: results,
  }), [selectedPlatformItems, questions, rounds, results]);
  const plannedTotal = selectedPlatformItems.length * questions.length * rounds;
  const competitors = (stats.brand_voice_ranking || []).filter(item => !item.is_target).slice(0, 12);
  const sampleMaturity = useMemo(() => buildSampleMaturity({
    results,
    platformCount: selectedPlatformItems.length,
    questionCount: questions.length,
    rounds,
    openedSourceCount: (analysis?.sourceResearch || []).filter(item => item.opened).length,
    extractedCount: analysis?.extractedCount || 0,
    analysisMeta: analysis?.analysisMeta || {},
  }), [analysis?.analysisMeta, analysis?.extractedCount, analysis?.sourceResearch, questions.length, results, rounds, selectedPlatformItems.length]);
  const professionalReport = useMemo(() => buildProfessionalGeoReportData({
    brandName: brand?.name || aliases[0] || '目标品牌',
    platforms: selectedPlatformItems.map(item => item.displayName),
    createdAt: analysis?.generatedAt || new Date().toISOString(),
    stats,
    platformMetrics,
    clusterMetrics,
    results,
    technicalAudit: analysis?.technicalAudit || [],
    modelNarrative: analysis?.modelNarrative || null,
    contentPreferences: analysis?.contentPreferences || [],
    contentIntelligence: analysis?.contentIntelligence || null,
    sourceResearch: analysis?.sourceResearch || [],
    sampleMaturity,
    analysisError: analysis?.modelError || '',
  }), [aliases, analysis?.contentIntelligence, analysis?.contentPreferences, analysis?.generatedAt, analysis?.modelError, analysis?.modelNarrative, analysis?.sourceResearch, analysis?.technicalAudit, brand?.name, clusterMetrics, platformMetrics, results, sampleMaturity, selectedPlatformItems, stats]);

  const applyArchive = archive => {
    if (!archive) return;
    setRunIssues([]);
    configDirtyRef.current = false;
    const config = archive.config || {};
    setQuestionsText(config.questionsText || (config.questions || []).join('\n'));
    setIntentText(config.intentText || 'category_awareness');
    setRounds(Math.max(1, Math.min(20, Number(config.rounds) || 1)));
    setPlatformConcurrency(Math.max(1, Math.min(5, Number(config.platformConcurrency) || 3)));
    setEvidenceMode(['full', 'viewport', 'none'].includes(config.evidenceMode) ? config.evidenceMode : 'viewport');
    setMinimizeBrowser(config.minimizeBrowser !== false);
    setAliasesText(config.aliasesText || brand?.name || '');
    setOwnedDomainsText(config.ownedDomainsText || '');
    setCompetitorsText(config.competitorsText || '');
    setIndustryContextText(config.industryContextText || '');
    if (config.platform) setPlatform(config.platform);
    setResults(sanitizeMonitorResults(archive.results));
    setAnalysis(archive.analysis || null);
    setActiveArchiveId(archive.id || '');
  };

  useEffect(() => {
    let active = true;
    setArchiveLoading(true);
    if (!api.detectArchiveList) { setArchiveLoading(false); return () => { active = false; }; }
    api.detectArchiveList({ brandKey }).then(output => {
      if (!active) return;
      const next = output?.archives || [];
      setArchives(next);
      /* 已输入或已启动任务时，只更新存档列表，不覆盖当前工作。 */
      if (next[0] && !configDirtyRef.current) applyArchive(next[0]);
    }).catch(() => {}).finally(() => { if (active) setArchiveLoading(false); });
    return () => { active = false; };
  }, [api, brandKey]);

  /* 平台列表来自主进程注册表；IPC 不可用时保留内置兜底表。 */
  useEffect(() => {
    let active = true;
    if (!api.detectPlatforms) return () => { active = false; };
    api.detectPlatforms().then(output => {
      if (!active) return;
      const list = Array.isArray(output) ? output : output?.platforms;
      if (Array.isArray(list) && list.length) setPlatforms(list);
    }).catch(() => {});
    return () => { active = false; };
  }, [api]);

  useEffect(() => () => {
    for (const timer of loginPollTimersRef.current.values()) clearInterval(timer);
    loginPollTimersRef.current.clear();
  }, []);

  const setPlatformLoginState = (platformName, state, detail = '') => {
    setPlatformLoginStates(current => ({ ...current, [platformName]: { state, detail } }));
  };

  const clearLoginPoll = platformName => {
    const timer = loginPollTimersRef.current.get(platformName);
    if (timer) clearInterval(timer);
    loginPollTimersRef.current.delete(platformName);
  };

  const checkPlatformLogin = async platformItem => {
    if (!api.detectStatus || loginChecksRef.current.has(platformItem.name)) return 'checking';
    loginChecksRef.current.add(platformItem.name);
    try {
      const status = await api.detectStatus({ platform: platformItem.name });
      if (status.loggedIn) {
        clearLoginPoll(platformItem.name);
        setPlatformLoginState(platformItem.name, 'connected');
        toast(`${platformItem.displayName}已登录，可以开始监控`);
        return 'connected';
      }
      if (!status.opened) {
        clearLoginPoll(platformItem.name);
        setPlatformLoginState(platformItem.name, 'closed', '登录窗口已关闭，请重试');
        return 'closed';
      }
      setPlatformLoginState(platformItem.name, 'waiting');
      return 'waiting';
    } catch (error) {
      clearLoginPoll(platformItem.name);
      setPlatformLoginState(platformItem.name, 'error', String(error?.message || error).slice(0, 180));
      return 'error';
    } finally {
      loginChecksRef.current.delete(platformItem.name);
    }
  };

  const startPlatformLogin = async platformItem => {
    if (running || analyzing || !onLogin) return;
    clearLoginPoll(platformItem.name);
    setPlatformLoginState(platformItem.name, 'opening');
    try {
      const result = await onLogin(platformItem.name);
      if (result.loggedIn) {
        setPlatformLoginState(platformItem.name, 'connected');
        toast(`${platformItem.displayName}已登录，可以开始监控`);
        return;
      }
      if (!result.opened) {
        setPlatformLoginState(platformItem.name, 'closed', '未能打开登录窗口，请重试');
        return;
      }
      setPlatformLoginState(platformItem.name, 'waiting');
      const firstCheck = await checkPlatformLogin(platformItem);
      if (firstCheck !== 'waiting') return;
      const timer = setInterval(() => { void checkPlatformLogin(platformItem); }, 1500);
      loginPollTimersRef.current.set(platformItem.name, timer);
    } catch (error) {
      setPlatformLoginState(platformItem.name, 'error', String(error?.message || error).slice(0, 180));
    }
  };

  const flushIncrementalArchive = async () => {
    const live = liveRunRef.current;
    if (!live.active || live.saving || !live.items.length || !api.detectArchiveSave) return;
    live.saving = true;
    const snapshot = [...live.items];
    const savedCount = live.received;
    try {
      const saved = await archiveCurrent(snapshot, null, live.archiveId, live.createdAt, live.questions, live.runRounds);
      if (saved?.archive?.id) {
        live.archiveId = saved.archive.id;
        live.createdAt = saved.archive.createdAt || live.createdAt;
        live.savedCount = savedCount;
        setActiveArchiveId(saved.archive.id);
        setArchives(saved.archives || []);
      }
    } catch {
      /* 增量落盘失败不阻断主采集流程，结束时会再次完整存档 */
    } finally {
      live.saving = false;
    }
  };

  const handleDetectProgress = value => {
    if (value.stage === 'human-wait' || value.stage === 'human-done') {
      setWaiting(current => {
        const next = { ...current };
        if (value.message) next[value.platform] = value;
        else delete next[value.platform];
        return next;
      });
      return;
    }
    setProgress(value.batch ? { ...value, platformLabel: `${value.platformLabel} · 第 ${value.batch}/${value.batches} 批` } : value);
    if (value.stage === 'login' && value.platform) {
      setPlatformLoginState(value.platform, value.loggedIn ? 'connected' : 'required');
    }
    if (value.stage === 'platform-error' && value.platform && /登录|验证/.test(value.error || '')) {
      setPlatformLoginState(value.platform, 'required', value.error);
    }
    if (value.stage === 'result' && value.result && liveRunRef.current.active) {
      const incoming = sanitizeMonitorResults([{ ...value.result, platform: value.result.platform || value.platform }]);
      incoming.forEach(liveRunRef.current.merger.append);
      const live = liveRunRef.current;
      if (api.fetchUrl && incoming.some(item => item.citations?.items?.length) && live.prefetched < 20) {
        const count = live.perPlatform.get(value.platform) || 0;
        if (count < 5) {
          const remaining = Math.min(5 - count, 20 - live.prefetched);
          const added = Math.min(remaining, incoming[0]?.citations?.items?.length || 0);
          live.prefetched += added;
          live.perPlatform.set(value.platform, count + added);
          void researchOpenSources(api.fetchSource || api.fetchUrl, incoming, {
            maxTotal: remaining, renderSource: api.renderSource, queue: live.queue,
          }).catch(() => {});
        }
      }
      liveRunRef.current.received += incoming.length;
      setResults([...liveRunRef.current.items]);
      if (liveRunRef.current.received > liveRunRef.current.savedCount) {
        if (!liveRunRef.current.saving) liveRunRef.current.pendingSave = flushIncrementalArchive();
      }
    }
  };

  useEffect(() => {
    let active = true;
    const paths = results.map(item => item.evidence?.answerScreenshotPath).filter(Boolean);
    Promise.all(paths.map(async filePath => {
      if (!api.readImageDataUrl) return [filePath, localFileUrl(filePath)];
      try { return [filePath, await api.readImageDataUrl(filePath)]; } catch { return [filePath, '']; }
    })).then(entries => { if (active) setImageData(Object.fromEntries(entries)); });
    return () => { active = false; };
  }, [api, results]);

  const editConfig = (setter, value) => {
    configDirtyRef.current = true;
    setter(value);
  };

  const applyQuestionPreset = event => {
    const presetId = event.target.value;
    event.target.value = '';
    const preset = resolveQuestionPreset(presetId);
    if (!preset) return;
    editConfig(setQuestionsText, preset.questions.join('\n'));
    if (!industryContextText.trim() && preset.industryContext) {
      editConfig(setIndustryContextText, preset.industryContext);
    }
    if (preset.questions.length >= 20) {
      if (evidenceMode === 'full') editConfig(setEvidenceMode, 'viewport');
      toast(`已载入测试题库「${preset.label}」，每批 10 题，每题 ${rounds} 轮`);
    } else {
      toast(`已载入测试题库「${preset.label}」（共 ${preset.questions.length} 题）`);
    }
  };

  const importQuestions = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setQuestionImporting(true);
    try {
      const raw = await readUploadText(file, api.parseDocx);
      if (!raw.trim()) throw new Error('文件为空或未识别到文本');
      let imported = [];
      let organizedByAi = false;
      if (api.llmChat) {
        try {
          const response = await api.llmChat([{ role: 'user', content: buildQuestionExtractionPrompt(raw) }], { temperature: 0, maxTokens: 3200 });
          imported = parseQuestionList(response, raw);
          organizedByAi = imported.length > 0;
        } catch {
          imported = fallbackQuestionList(raw);
        }
      } else {
        imported = fallbackQuestionList(raw);
      }
      if (!imported.length) throw new Error('文件中没有识别到可发送的问题');
      editConfig(setQuestionsText, imported.join('\n'));
      toast(`已${organizedByAi ? '由 AI 整理' : '整理'} ${imported.length} 个问题，每题 ${rounds} 轮，开始发送…`);
      await run(imported);
    } catch (error) {
      toast('问题文件处理失败：' + String(error?.message || error).slice(0, 180));
    } finally {
      setQuestionImporting(false);
    }
  };

  const analyzeResults = async (items, { reuseExisting = true, queue, audit } = {}) => {
    if (!items.length) return null;
    const analysisStartedAt = Date.now();
    setAnalyzing(true);
    setAnalysisStage('批量抽取品牌、竞品与引用语义');
    let modelError = '';
    let extractedCount = 0;
    let modelCallCount = 0;
    try {
      /* 网络抓取（官网技术检查 + 引用网页正文结构采集）与批量 L1 语义抽取同步并行启动 */
      const prefetchResearchPromise = Promise.all([
        audit || (api.fetchUrl && ownedDomains.length ? auditOwnedDomains(api.fetchUrl, ownedDomains) : []),
        api.fetchUrl ? researchOpenSources(api.fetchSource || api.fetchUrl, items, { maxTotal: 20, maxPerPlatform: 5, renderSource: api.renderSource, queue }) : [],
      ]);
      const batchResult = await runBatchL1Extraction({
        items,
        targetBrands,
        competitors: knownCompetitors,
        classifyIntent: (question, targets) => classifyQuestionIntent(question, targets.flatMap(item => [item.name, ...(item.aliases || [])])),
        llmChat: async ({ messages, temperature, maxTokens }) => {
          modelCallCount += 1;
          try {
            const text = await api.llmChat(messages, { temperature, maxTokens });
            return { ok: true, text };
          } catch (error) {
            return { ok: false, error: String(error?.message || error).slice(0, 240) };
          }
        },
        concurrency: 6,
        batchSize: 4,
        reuseExisting,
        onProgress: ({ completed, total, reusedCount }) => {
          setAnalysisStage(`批量抽取语义 ${completed}/${total}${reusedCount ? `（复用缓存 ${reusedCount} 条）` : ''}`);
        },
      });
      /* 将抽取结果同步回原数组，保证调用方与状态引用一致 */
      batchResult.items.forEach((enriched, idx) => { items[idx] = enriched; });
      extractedCount = batchResult.extractedCount;
      if (batchResult.fatalError) modelError = batchResult.fatalError;
      const nextStats = {
        ...aggregateMonitorMetrics(items, targetBrands, { ownedDomains, competitors: knownCompetitors }),
        planned_samples: plannedTotal,
        pending_samples: Math.max(0, plannedTotal - items.length),
      };
      const nextPlatformMetrics = aggregatePlatformMetrics(items, targetBrands, { ownedDomains, competitors: knownCompetitors, platformLabels });
      const nextClusterMetrics = aggregateClusterMetrics(items, targetBrands, { ownedDomains, competitors: knownCompetitors });
      const opportunities = items.filter(item => {
        const extraction = item?.l1 || {};
        const targetMentioned = extraction.target_metrics?.any_target_mentioned === true;
        const hasCompetitor = (extraction.brands || []).some(b => b.is_target !== true && Number(b.mention_count) > 0);
        return !item?.error && !targetMentioned && hasCompetitor;
      }).slice(0, 10).map(item => ({
        platform: platformLabels[item.platform] || item.platform || '',
        question: item.question || '',
        competitors: (item.l1?.brands || []).filter(b => b.is_target !== true && Number(b.mention_count) > 0).map(b => b.canonical_name).filter(Boolean),
      }));
      const trendPreview = buildMonitorTrend([...archives, { id: 'current-preview', createdAt: new Date().toISOString(), config: { aliasesText, ownedDomainsText }, results: items }], targetBrands, { ownedDomains });
      const narrativeBranch = async () => {
        let insights = '';
        let modelNarrative = null;
        if (extractedCount > 0 && !modelError) {
          const [prefetchedAudit, prefetchedSources] = await prefetchResearchPromise;
          const prefetchedPreferences = aggregatePlatformContentPreferences(prefetchedSources, platformLabels);
          const samples = stratifiedSampleResults(items.filter(item => item.l1), { maxTotal: 14 }).map(item => ({
            platform: platformLabels[item.platform] || item.platform || '',
            question: item.question,
            answer_excerpt: answerText(item).replace(/\s+/g, ' ').slice(0, 420),
            extraction: item.l1,
          }));
          try {
            setAnalysisStage('生成跨平台归因诊断与连续策略正文');
            modelCallCount += 1;
            insights = await api.llmChat([{ role: 'user', content: buildL2Prompt({
              brand: brand?.name || aliases[0] || '',
              stats: nextStats,
              platformMetrics: nextPlatformMetrics,
              contentPreferences: prefetchedPreferences,
              samples,
              trend: trendPreview,
            }) }], { temperature: 0.15, maxTokens: 3200 });
            modelCallCount += 1;
            const narrativeRaw = await api.llmChat([{ role: 'user', content: buildL3Prompt({
              brandProfile: { name: brand?.name || '', aliases, ownedDomains, knownCompetitors, industryContext: industryContextText },
              stats: nextStats,
              platformMetrics: nextPlatformMetrics,
              clusterMetrics: nextClusterMetrics,
              contentPreferences: prefetchedPreferences,
              technicalAudit: prefetchedAudit,
              opportunities,
              insights,
              meta: { platform: platformLabel, generatedAt: new Date().toISOString(), promptVersion: MONITOR_PROMPT_VERSION },
            }) }], { temperature: 0.15, maxTokens: 5200 });
            modelNarrative = parseJsonResponse(narrativeRaw);
          } catch (error) { modelError = modelError || String(error?.message || error).slice(0, 240); }
        }
        return { insights, modelNarrative };
      };
      const researchBranch = async () => {
        setAnalysisStage('并行检查官网并研究引用文章结构');
        const [technicalAudit, sourceResearch] = await prefetchResearchPromise;
        const contentPreferences = aggregatePlatformContentPreferences(sourceResearch, platformLabels);
        let contentIntelligence = normalizeContentIntelligence({});
        if (!modelError && api.llmChat && (items.length || sourceResearch.length)) {
          try {
            setAnalysisStage('按决策环节分层抽样，总结平台偏好与逐题内容方案');
            modelCallCount += 1;
            const contentRaw = await api.llmChat([{ role: 'user', content: buildContentIntelligencePrompt({
              brandName: brand?.name || aliases[0] || '',
              industryContext: industryContextText,
              platformLabels,
              results: items,
              sourceResearch,
              clusterMetrics: nextClusterMetrics,
            }) }], { temperature: 0.1, maxTokens: 5600 });
            contentIntelligence = normalizeContentIntelligence(parseJsonResponse(contentRaw));
          } catch (error) {
            modelError = modelError || `内容情报分析失败：${String(error?.message || error).slice(0, 180)}`;
          }
        }
        return { technicalAudit, sourceResearch, contentPreferences, contentIntelligence };
      };
      const [{ insights, modelNarrative }, { technicalAudit, sourceResearch, contentPreferences, contentIntelligence }] = await Promise.all([narrativeBranch(), researchBranch()]);
      const generatedAt = new Date().toISOString();
      return {
        promptVersion: MONITOR_PROMPT_VERSION, generatedAt, insights, modelNarrative, modelError, extractedCount, technicalAudit, sourceResearch, contentPreferences, contentIntelligence,
        analysisMeta: { analysisDurationMs: Date.now() - analysisStartedAt, modelCallCount, l1ReusedCount: batchResult.reusedCount, l1BatchCount: batchResult.batchCount },
        report: buildLocalGeoReport({
          brandName: brand?.name || aliases[0] || '目标品牌',
          platform: platformLabel,
          createdAt: generatedAt,
          stats: nextStats,
          modelInsights: modelNarrative?.executive_judgement || '',
        }),
      };
    } finally { setAnalyzing(false); setAnalysisStage(''); }
  };

  const archiveCurrent = async (items, nextAnalysis, id = '', createdAt = '', questionList = questions, runRounds = rounds) => {
    if (!items.length || !api.detectArchiveSave) return null;
    return api.detectArchiveSave({
      brandKey,
      archive: {
        id, createdAt,
        config: {
          questions: questionList,
          questionsText: questionList.join('\n'),
          intentText,
          rounds: runRounds,
          aliasesText,
          ownedDomainsText,
          competitorsText,
          industryContextText,
          minimizeBrowser,
          platform,
          platformConcurrency,
          evidenceMode,
        },
        results: sanitizeMonitorResults(items), analysis: nextAnalysis,
      },
    });
  };

  const run = async (questionOverride = null, options = {}) => {
    const isResume = options.mode === 'resume' || options.mode === 'retry-failed';
    const runQuestions = Array.isArray(questionOverride) && questionOverride.length ? questionOverride : questions;
    const runRounds = Math.max(1, Math.min(20, Number(options.roundsOverride) || rounds));
    if (!runQuestions.length) return toast('请先输入专业问题，每行一个');
    const platformQuestionsMap = isResume ? (options.platformQuestionsMap || {}) : null;
    const targetPlatformNames = isResume
      ? Object.keys(platformQuestionsMap).filter(name => (platformQuestionsMap[name] || []).length > 0)
      : selectedPlatformItems.map(item => item.name);
    if (isResume && !targetPlatformNames.length) return toast('当前没有需要补采或重试的问题');

    setWaiting({});
    setRunIssues([]);
    const runStartedAt = Date.now();
    configDirtyRef.current = true;
    const baseResults = isResume ? [...results] : [];
    const existingArchive = isResume && activeArchiveId ? archives.find(item => item.id === activeArchiveId) : null;
    const merger = createMonitorMerger(baseResults);
    liveRunRef.current = {
      active: true,
      queue: createResearchQueue(), perPlatform: new Map(), prefetched: 0,
      audit: api.fetchUrl && ownedDomains.length ? auditOwnedDomains(api.fetchUrl, ownedDomains).catch(() => []) : null,
      archiveId: existingArchive?.id || '',
      createdAt: existingArchive?.createdAt || '',
      merger, items: merger.items, received: 0, savedCount: 0,
      questions: runQuestions,
      runRounds,
      saving: false,
    };
    setRunning(true);
    if (!isResume) {
      setResults([]);
      setAnalysis(null);
      setActiveArchiveId('');
    }
    try {
      const collected = [];
      const platformIssues = [];
      let cancelled = false;
      if (targetPlatformNames.length > 1 || isResume) {
        const output = await api.detectRun({
          questions: runQuestions,
          rounds: isResume ? 1 : runRounds,
          brandDir: brand?.name || '默认',
          platforms: targetPlatformNames,
          ...(isResume ? { platformQuestionsMap } : {}),
          browser: 'edge',
          headless: false,
          minimizeBrowser,
          concurrency: platformConcurrency,
          evidenceMode,
        }, { onProgress: handleDetectProgress });
        collected.push(...sanitizeMonitorResults(output.results || []));
        if (output.error) platformIssues.push(output.error);
        for (const item of output.platforms || []) {
          if (item.requiresHuman && !item.error) platformIssues.push((item.displayName || item.platform) + ' 需要人工处理');
          if (item.error) platformIssues.push(`${item.displayName || platformLabels[item.platform] || item.platform}：${item.error}`);
        }
        cancelled = output.cancelled === true;
      } else {
        const platformItem = selectedPlatformItems[0];
        try {
          const output = await api.detectRun({
            questions: runQuestions,
            rounds: runRounds,
            brandDir: brand?.name || '默认',
            platform: platformItem.name,
            browser: 'edge',
            headless: false,
            minimizeBrowser,
            evidenceMode,
          }, {
            onProgress: value => handleDetectProgress({ ...value, platform: platformItem.name, platformLabel: platformItem.displayName }),
          });
          collected.push(...sanitizeMonitorResults(output.results || []).map(item => ({ ...item, platform: item.platform || platformItem.name })));
          if (output.error) platformIssues.push(`${platformItem.displayName} · ${output.error}`);
          else if (output.requiresHuman || output.blocked) platformIssues.push(`${platformItem.displayName}需要登录或安全验证`);
          if (output.cancelled) cancelled = true;
        } catch (error) {
          platformIssues.push(`${platformItem.displayName}：${String(error?.message || error).slice(0, 80)}`);
        }
      }
      await liveRunRef.current.pendingSave;
      if (liveRunRef.current.savedCount < liveRunRef.current.received) await flushIncrementalArchive();
      liveRunRef.current.active = false;
      setRunIssues(platformIssues);
      const mergedFromLive = mergeMonitorResults(baseResults, collected);
      const next = sanitizeMonitorResults(mergedFromLive.length >= liveRunRef.current.items.length ? mergedFromLive : liveRunRef.current.items);
      const collectionDurationMs = Date.now() - runStartedAt;
      setResults(next);
      const analysisResult = await analyzeResults(next, { reuseExisting: true, queue: liveRunRef.current.queue, audit: liveRunRef.current.audit });
      const nextAnalysis = analysisResult ? {
        ...analysisResult,
        analysisMeta: {
          ...(analysisResult.analysisMeta || {}),
          collectionDurationMs: (isResume ? (analysis?.analysisMeta?.collectionDurationMs || 0) : 0) + collectionDurationMs,
          totalDurationMs: Date.now() - runStartedAt,
        },
      } : null;
      setResults([...next]);
      setAnalysis(nextAnalysis);
      let saved = null;
      try {
        saved = await archiveCurrent(next, nextAnalysis, liveRunRef.current.archiveId, liveRunRef.current.createdAt, runQuestions, runRounds);
      } catch (error) {
        toast('监控采集完成，但存档保存失败：' + String(error?.message || error).slice(0, 120));
      }
      if (saved) { setArchives(saved.archives || []); setActiveArchiveId(saved.archive?.id || ''); }
      if (cancelled) toast('监控已停止，已保留并存档全部已完成样本，可随时点击「断点续跑」补采剩余问题');
      else if (platformIssues.length) toast(`部分平台暂停，已保留采集记录。${platformIssues.join('；')}`);
      else if (next.some(item => item.error)) toast('仍有未取得有效回答的样本，已按实际结果生成阶段报告');
      else if (nextAnalysis?.modelError) toast(`采集已完成；大模型分析未完成：${nextAnalysis.modelError}`);
      else toast(`${platformLabel}${isResume ? '断点续跑' : '采集'}、GEO 分析与专业报告已完成`);
    } catch (error) { toast('监控失败：' + String(error?.message || error).slice(0, 160)); }
    finally { liveRunRef.current.active = false; liveRunRef.current.queue = null; liveRunRef.current.audit = null; setRunning(false); setCancelling(false); setProgress(null); }
  };

  const resumeRun = async mode => {
    const map = mode === 'retry-failed' ? resumeState.failedPlatformQuestionsMap : resumeState.platformQuestionsMap;
    await run(questions, { mode, platformQuestionsMap: map });
  };

  const cancelRun = async () => {
    if (!running || cancelling || !api.detectCancel) return;
    setCancelling(true);
    try {
      await api.detectCancel();
      toast('正在停止监控，已完成样本将被保留…');
    } catch (error) {
      setCancelling(false);
      toast('取消监控失败：' + String(error?.message || error).slice(0, 120));
    }
  };

  const rerunAnalysis = async ({ forceReextract = false } = {}) => {
    if (!results.length) return;
    try {
      const working = results.map(item => ({ ...item }));
      const analysisResult = await analyzeResults(working, { reuseExisting: !forceReextract });
      const nextAnalysis = analysisResult ? {
        ...analysisResult,
        analysisMeta: {
          ...(analysisResult.analysisMeta || {}),
          collectionDurationMs: analysis?.analysisMeta?.collectionDurationMs || 0,
          totalDurationMs: (analysis?.analysisMeta?.collectionDurationMs || 0) + (analysisResult.analysisMeta?.analysisDurationMs || 0),
        },
      } : null;
      setResults([...working]);
      setAnalysis(nextAnalysis);
      if (activeArchiveId) {
        const current = archives.find(item => item.id === activeArchiveId);
        const saved = await archiveCurrent(working, nextAnalysis, activeArchiveId, current?.createdAt);
        if (saved) setArchives(saved.archives || []);
      }
      toast(nextAnalysis?.modelError ? `本地报告已更新；模型分析失败：${nextAnalysis.modelError}` : 'GEO 分析与专业报告已更新');
    } catch (error) { toast('重新分析失败：' + String(error?.message || error).slice(0, 160)); }
  };

  const selectArchive = event => {
    const id = event.target.value;
    if (!id) { setActiveArchiveId(''); setResults([]); setAnalysis(null); return; }
    const archive = archives.find(item => item.id === id);
    if (archive) applyArchive(archive);
  };
  const newDetection = () => { configDirtyRef.current = true; setRunIssues([]); setActiveArchiveId(''); setResults([]); setAnalysis(null); setProgress(null); setActiveTab('overview'); setConfigExpanded(true); toast('已切换到新检测，历史存档仍保留'); };
  const changeTab = id => {
    setActiveTab(id);
    if (id === 'report') setConfigExpanded(false);
  };
  const deleteArchive = async () => {
    if (!activeArchiveId || !api.detectArchiveDelete) return;
    const current = archives.find(item => item.id === activeArchiveId);
    if (!window.confirm(`确定删除这条 GEO 监控存档吗？\n${current ? new Date(current.createdAt).toLocaleString('zh-CN') : ''}`)) return;
    try {
      const output = await api.detectArchiveDelete({ brandKey, archiveId: activeArchiveId });
      const next = output?.archives || [];
      setArchives(next);
      if (next[0]) applyArchive(next[0]); else { setActiveArchiveId(''); setResults([]); setAnalysis(null); }
      toast('监控存档已删除');
    } catch (error) { toast('删除存档失败：' + String(error?.message || error).slice(0, 120)); }
  };
  const copyReport = async () => {
    try { await navigator.clipboard.writeText(buildProfessionalGeoReportText(professionalReport)); toast('专业 GEO 报告文字版已复制'); }
    catch { toast('复制失败，请在报告中手动选择文本'); }
  };
  const exportProfessionalPdf = async () => {
    if (!api.exportPdf || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filePath = await api.exportPdf({
        html: buildProfessionalGeoReportHtml(professionalReport),
        brandDir: brand?.outputDir || brand?.name || '默认',
        name: `${brand?.name || aliases[0] || '品牌'}-GEO全平台诊断报告`,
      });
      toast(`专业 PDF 已生成：${filePath}`);
    } catch (error) {
      toast('PDF 导出失败：' + String(error?.message || error).slice(0, 160));
    } finally {
      setExportingPdf(false);
    }
  };

  return <div className="monitor-overlay" hidden={!open} onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
    <section className="monitor-shell" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
      <header className="monitor-header"><div className="monitor-window-dots" aria-hidden="true"><i /><i /><i /></div><h1>{brand?.name || '品牌'} · GEO 诊断中心</h1><button type="button" className="monitor-close" onClick={onClose} title="关闭窗口并保留当前配置，运行中的任务会继续" aria-label="关闭 GEO 诊断中心，保留任务和配置">关闭</button></header>
      <div className="monitor-body">
        <section className={`monitor-config ${configExpanded ? 'is-expanded' : 'is-collapsed'}`} aria-label="监控配置">
          <div className="geo-config-toolbar">
            <div><strong>监控配置</strong><span>{configExpanded ? '每批 10 题，自动保存并补测一次。登录或验证超时只暂停对应平台。' : `${platformLabel} · ${questions.length} 个问题 · ${rounds} 次重复`}</span></div>
            <button type="button" className="monitor-button secondary geo-config-toggle" onClick={() => setConfigExpanded(value => !value)} aria-expanded={configExpanded} aria-controls="geo-monitor-config-fields">{configExpanded ? '收起配置' : '展开配置'}</button>
          </div>
          <section className="geo-login-strip" aria-labelledby="geo-login-title">
            <div className="geo-login-strip-head"><strong id="geo-login-title">平台登录</strong><span>从这里登录；完成后自动确认，不用离开监控区。</span></div>
            <div className="geo-login-platforms">{platforms.map(item => {
              const status = platformLoginStates[item.name] || { state: 'idle', detail: '' };
              return <PlatformLoginControl
                key={item.name}
                platform={item}
                status={status}
                disabled={running || analyzing || status.state === 'opening' || status.state === 'waiting' || status.state === 'connected'}
                onLogin={() => startPlatformLogin(item)}
              />;
            })}</div>
          </section>
          {configExpanded && <div className="monitor-config-inner" id="geo-monitor-config-fields">
          <div className="monitor-config-top">
            <div className="monitor-field monitor-archive-field"><label htmlFor="monitor-archive-select">监控存档</label><div className="monitor-select"><select id="monitor-archive-select" value={activeArchiveId} onChange={selectArchive} disabled={archiveLoading || running}><option value="">{archiveLoading ? '正在读取存档…' : '新检测（未存档）'}</option>{archives.map(item => <option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString('zh-CN')} · {item.questionCount} 题 / {item.answerCount} 答</option>)}</select></div></div>
            <div className="monitor-archive-actions"><button type="button" className="monitor-button secondary" onClick={newDetection} disabled={running}>新建检测</button><button type="button" className="monitor-button quiet" onClick={deleteArchive} disabled={!activeArchiveId || running}>删除</button></div>
          </div>
          <div className="monitor-config-grid geo-config-grid">
            <div className="monitor-field"><label htmlFor="monitor-platform">检测平台</label><div className="monitor-select"><select id="monitor-platform" value={platform} onChange={event => editConfig(setPlatform, event.target.value)} disabled={running}><option value="all">全平台综合诊断（{platforms.length} 个平台）</option>{platforms.map(item => <option key={item.name} value={item.name}>{item.displayName}</option>)}</select></div></div>
            <div className="monitor-field"><label htmlFor="monitor-aliases">品牌别名 / 产品名</label><input id="monitor-aliases" value={aliasesText} onChange={event => editConfig(setAliasesText, event.target.value)} placeholder="逗号或换行分隔" /></div>
            <div className="monitor-field"><label htmlFor="monitor-domains">品牌官网 / 自有内容域名</label><input id="monitor-domains" value={ownedDomainsText} onChange={event => editConfig(setOwnedDomainsText, event.target.value)} placeholder="例如 example.com" /></div>
            <div className="monitor-field"><label htmlFor="monitor-competitors">已知竞品（可选）</label><input id="monitor-competitors" value={competitorsText} onChange={event => editConfig(setCompetitorsText, event.target.value)} placeholder="模型也会自动识别" /></div>
            <div className="monitor-field"><label htmlFor="monitor-industry-context">行业 / 地域场景</label><input id="monitor-industry-context" value={industryContextText} onChange={event => editConfig(setIndustryContextText, event.target.value)} placeholder="如：户外装备、雨天徒步" /></div>
            <div className="monitor-field"><label htmlFor="monitor-intent">默认问题意图（自动识别优先）</label><div className="monitor-select"><select id="monitor-intent" value={intentText} onChange={event => editConfig(setIntentText, event.target.value)}><option value="category_awareness">品类认知</option><option value="scenario_recommendation">场景推荐</option><option value="brand_reputation">品牌口碑 / 靠谱度</option><option value="brand_direct">品牌直达</option><option value="comparison">对比决策</option></select></div></div>
            <div className="monitor-field compact"><label htmlFor="monitor-rounds">重复次数</label><input id="monitor-rounds" type="number" min="1" max="20" disabled={running || questionImporting} value={rounds} onChange={event => editConfig(setRounds, Math.max(1, Math.min(20, Math.floor(Number(event.target.value)) || 1)))} /></div>
            <div className="monitor-field compact"><label htmlFor="monitor-concurrency">并发平台数</label><div className="monitor-select"><select id="monitor-concurrency" value={platformConcurrency} onChange={event => editConfig(setPlatformConcurrency, Math.max(1, Math.min(5, Number(event.target.value) || 3)))} disabled={running}><option value={1}>1 路（低占用）</option><option value={2}>2 路（稳健）</option><option value={3}>3 路（推荐）</option><option value={4}>4 路（高速）</option><option value={5}>5 路（全平台并发）</option></select></div></div>
            <div className="monitor-field"><label htmlFor="monitor-evidence-mode">证据留存模式</label><div className="monitor-select"><select id="monitor-evidence-mode" value={evidenceMode} onChange={event => editConfig(setEvidenceMode, event.target.value)} disabled={running}><option value="viewport">轻量视口截图（推荐·速度快）</option><option value="none">极速纯文本（大题库推荐）</option><option value="full">完整长图与源码（审计留证）</option></select></div></div>
            <label className="monitor-toggle"><input type="checkbox" checked={minimizeBrowser} onChange={event => editConfig(setMinimizeBrowser, event.target.checked)} disabled={running} /><span>最小化浏览器</span></label>
          </div>
          <div className="monitor-question-layout"><div className="monitor-field monitor-question-field"><div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><label htmlFor="monitor-questions">专业问题清单{questions.length > 0 ? `（已识别 ${questions.length} 题 · 预计 ${plannedTotal} 次提问）` : ''}</label>{questionPresets.length > 0 && <div className="monitor-select" style={{ minWidth: 220, maxWidth: 300 }}><select aria-label="载入测试题库" defaultValue="" disabled={running || analyzing || questionImporting} onChange={applyQuestionPreset}><option value="">载入测试题库…</option>{questionPresets.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div>}</div><textarea id="monitor-questions" rows={4} value={questionsText} onChange={event => editConfig(setQuestionsText, event.target.value)} placeholder="每行输入一个问题，也可以从文件导入" /></div><div className="monitor-run-actions"><label className="monitor-button secondary monitor-file">{questionImporting ? 'AI 整理中…' : '上传并自动诊断'}<input type="file" accept=".csv,.txt,.tsv,.md,.markdown,.docx" disabled={running || analyzing || questionImporting} onChange={importQuestions} /></label>{!running && !analyzing && results.length > 0 && resumeState.pendingCount > 0 && <button type="button" className="monitor-button secondary" onClick={() => resumeRun('resume')}>断点续跑（剩 {resumeState.pendingCount} 项）</button>}{!running && !analyzing && results.length > 0 && resumeState.failedCount > 0 && <button type="button" className="monitor-button secondary" onClick={() => resumeRun('retry-failed')}>仅重试失败（{resumeState.failedCount} 项）</button>}{running && api.detectCancel && <button type="button" className="monitor-button secondary" disabled={cancelling} onClick={cancelRun}>{cancelling ? '正在停止…' : '停止监控'}</button>}<button className="monitor-button primary monitor-run" disabled={running || analyzing || questionImporting} onClick={() => run()}>{running ? '采集中…' : analyzing ? 'AI 分析中…' : '开始诊断'}</button></div></div>
          {(running || results.length > 0 || runIssues.length > 0) && <div className="monitor-progress" role="status">
            有效 {resumeState.completedCount} / {plannedTotal}　·　待补 {resumeState.pendingCount}　
            {resumeState.perPlatform.filter(p => p.pending).map(p => `${platformLabels[p.platform] || p.platform} 缺 ${p.pending}`).join(' · ')}
          </div>}
          {!running && runIssues.length > 0 && <div className="monitor-progress" role="alert">{runIssues.join(' · ')}</div>}
          {running && Object.values(waiting).map(item => <div key={item.platform} className="monitor-progress" role="alert">
            {item.platformLabel} · {item.message}（最多等待 3 分钟）
            {item.message.includes('会话') && <button type="button" className="monitor-button secondary" onClick={() => api.retryProfile(item.platform)}>已关闭，重试</button>}
          </div>)}
          {(running || analyzing) && <div className="monitor-progress" role="status" aria-live="polite">{running && progress ? `${progress.platformLabel ? `${progress.platformLabel} · ` : ''}${PROGRESS_LABELS[progress.stage] || progress.stage || '准备中'}${Number.isFinite(progress.total) ? ` · 第 ${(progress.index || 0) + 1}/${progress.total}` : ''}${progress.question ? ` · ${progress.question}` : ''}` : analysisStage || '正在生成专业 GEO 报告…'}</div>}
        </div>}</section>
        <main className="monitor-results">
          {!!results.length && <div className="monitor-metrics geo-kpi-grid"><Metric value={safeRate(stats.owned_content_citation_rate)} label="自有内容引用率" note="品牌域名被引用" tone="amber" /><Metric value={safeScore(stats.citation_quality_score)} label="引用质量分" note="满分 100" tone="violet" /><Metric value={safeScore(stats.brand_visibility_score)} label="品牌可见度" note="提及 + 推荐 + 声量" tone="blue" /><Metric value={safeRate(stats.brand_mention_rate)} label="品牌提及率" note={`${stats.valid_samples} 条有效样本`} /><Metric value={safeRate(stats.competitor_citation_rate)} label="竞品引用率" note={`${stats.opportunity_count || 0} 个机会缺口`} tone="rose" /></div>}
          {!results.length && <div className="monitor-empty geo-empty"><span className="geo-empty-mark">GEO</span><h2>从 AI 回答与信源生成专业诊断</h2><p>配置平台、品牌别名、自有域名和问题集后，系统会采集 {platformLabel} 回答，再由大模型抽取品牌、竞品、引用形式和内容特征；所有 KPI 由程序复核计算。</p></div>}
          {!!results.length && <>
            <nav className="geo-tabs" role="tablist" aria-label="GEO 诊断结果">{TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={activeTab === id} className={activeTab === id ? 'active' : ''} onClick={() => changeTab(id)}>{label}</button>)}</nav>
            {activeTab === 'overview' && <div className="geo-dashboard">
              <section className="monitor-card geo-span-2 geo-overview-conclusion">
                <div className="monitor-card-head">
                  <div><h2>核心诊断结论</h2><p>{professionalReport.subtitle}</p></div>
                  <button type="button" className="monitor-button secondary" onClick={() => changeTab('report')}>查看完整专业报告</button>
                </div>
                <div className="geo-overview-executive">
                  {(professionalReport.executive || []).map((line, idx) => <p key={idx} style={{ margin: '0 0 8px', lineHeight: 1.7 }}>{line}</p>)}
                </div>
                {professionalReport.recommendations?.[0] && <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(120,120,150,0.16)', fontSize: 13 }}>
                  <b>首要优先行动（{professionalReport.recommendations[0].priority} · {professionalReport.recommendations[0].window}）：</b>
                  <span>{professionalReport.recommendations[0].title} —— {professionalReport.recommendations[0].action}</span>
                </div>}
              </section>
              <section className="monitor-card geo-span-2"><div className="monitor-card-head"><div><h2>KPI 历史趋势</h2><p>同一品牌的可见度与自有内容引用率变化</p></div><span className="geo-status">{trend.length} 期记录</span></div><TrendChart data={trend} /></section>
              <section className="monitor-card"><div className="monitor-card-head"><div><h2>内容采纳形式</h2><p>AI 如何使用品牌内容</p></div></div><BarList items={stats.content_adoption || []} valueOf={item => item.count} labelOf={item => ADOPTION_LABELS[item.form] || item.form} detailOf={item => `${item.count} 条 · ${item.rate}%`} /></section>
              <section className="monitor-card"><div className="monitor-card-head"><div><h2>易采纳内容特征</h2><p>模型从回答中识别的高频结构</p></div></div>{stats.content_traits?.length ? <div className="geo-chip-list">{stats.content_traits.slice(0, 12).map(item => <span key={item.trait}>{item.trait}<b>{item.count}</b></span>)}</div> : <p className="muted">完成大模型抽取后显示内容规律。</p>}</section>
              <section className="monitor-card geo-span-2 geo-opportunity-card"><div><span>机会缺口</span><strong>{stats.opportunity_count || 0}</strong></div><p>目标品牌未出现、但竞品出现或竞品内容被引用的回答。优先针对这些问题补充可验证、可独立引用的事实页。</p>{analysis?.modelError && <p className="monitor-error">大模型分析提示：{analysis.modelError}</p>}</section>
            </div>}
            {activeTab === 'sources' && <section className="monitor-card"><div className="monitor-card-head"><div><h2>高权重信源分析</h2><p>按来源权威分与出现次数排序；归属由域名和模型语义共同识别</p></div><span className="geo-status">{stats.source_count || 0} 次引用</span></div>{stats.source_authority_ranking?.length ? <div className="geo-table-wrap"><table className="geo-source-table"><thead><tr><th>排名</th><th>信源</th><th>类型</th><th>归属</th><th>出现次数</th><th>权重分</th></tr></thead><tbody>{stats.source_authority_ranking.map((item, index) => <tr key={item.domain || `${item.title}-${index}`}><td>{index + 1}</td><td><b>{item.domain || item.title}</b><small>{item.title !== item.domain ? item.title : ''}</small></td><td>{SOURCE_LABELS[item.source_type] || item.source_type}</td><td><span className={`geo-pill ${item.ownership}`}>{item.ownership === 'target' ? '品牌自有' : item.ownership === 'competitor' ? `竞品${item.cited_brand ? ` · ${item.cited_brand}` : ''}` : '第三方'}</span></td><td>{item.uses}</td><td><div className="geo-score"><span>{item.authority_score}</span><i><b style={{ width: `${clamp(item.authority_score)}%` }} /></i></div></td></tr>)}</tbody></table></div> : <p className="muted">本次回答未解析到可验证的外部信源。</p>}</section>}
            {activeTab === 'competitors' && <div className="geo-dashboard"><section className="monitor-card geo-span-2"><div className="monitor-card-head"><div><h2>品牌声量与主要竞品</h2><p>按回答正文中的品牌提及次数计算</p></div><span className="geo-status">目标声量 {safeRate(stats.target_share_of_voice)}</span></div><BarList items={stats.brand_voice_ranking || []} valueOf={item => item.mentions} labelOf={item => `${item.brand}${item.is_target ? '（目标）' : ''}`} detailOf={item => `${item.mentions} 次 · ${Math.round(item.share_of_voice * 10000) / 100}%`} /></section><section className="monitor-card"><div className="monitor-card-head"><div><h2>竞品榜单</h2><p>进入回答的主要竞争品牌</p></div></div>{competitors.length ? <ol className="geo-rank-list">{competitors.map(item => <li key={item.brand}><span>{item.brand}</span><b>{item.mentions} 次</b></li>)}</ol> : <p className="muted">暂未识别到稳定竞品。</p>}</section><section className="monitor-card"><div className="monitor-card-head"><div><h2>竞争压力</h2><p>竞品来源与品牌缺席信号</p></div></div><div className="geo-mini-metrics"><div><strong>{safeRate(stats.competitor_citation_rate)}</strong><span>竞品引用率</span></div><div><strong>{stats.opportunity_count || 0}</strong><span>机会缺口</span></div><div><strong>{stats.competitor_count || 0}</strong><span>识别竞品</span></div></div></section></div>}
            {activeTab === 'report' && <section className="geo-professional-report-wrap"><div className="geo-report-reanalyze" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="monitor-button secondary" onClick={() => rerunAnalysis({ forceReextract: false })} disabled={analyzing || running}>{analyzing ? '分析中…' : '重新进行大模型分析（复用已抽 L1）'}</button><button type="button" className="monitor-button quiet" onClick={() => rerunAnalysis({ forceReextract: true })} disabled={analyzing || running}>强制全量重抽</button></div><ProfessionalGeoReport report={professionalReport} onExportPdf={exportProfessionalPdf} onCopy={copyReport} exporting={exportingPdf} /></section>}
            {activeTab === 'answers' && <section className="monitor-card"><div className="monitor-card-head"><div><h2>回答与信源记录</h2><p>逐条核对回答、品牌提及、引用形式与证据截图</p></div><span className="geo-status">有效 {stats.valid_samples}/{plannedTotal} · 失败 {sampleMaturity.failedAnswers} · 未执行 {sampleMaturity.pendingAnswers}</span></div>{results.map((item, index) => {
              const content = answerText(item).trim();
              const sources = sanitizeMonitorSources(item.citations?.items || []);
              const screenshotPath = item.evidence?.answerScreenshotPath;
              const adoption = item.l1?.target_content_adoption;
              const targetMentioned = item.l1?.target_metrics?.any_target_mentioned === true;
              return <details className="monitor-answer" key={`${item.question}-${index}`}><summary><span>{index + 1}. {item.question}</span><div className="geo-answer-signals"><em className={content ? 'good' : 'bad'}>{content ? `${content.length} 字` : '失败'}</em>{item.l1 && <b className={targetMentioned ? 'hit' : 'miss'}>{targetMentioned ? '品牌出现' : '品牌未出现'}</b>}{adoption?.form && adoption.form !== 'none' && <b>{ADOPTION_LABELS[adoption.form]}</b>}</div></summary><div className="monitor-full-answer">{content || '未获取到 AI 回答'}</div>{adoption?.evidence && <blockquote className="geo-evidence-quote"><b>内容采纳证据</b>{adoption.evidence}<small>{adoption.reason}</small></blockquote>}{item.meta?.warning && <p className="monitor-error">采集提示：{item.meta.warning}</p>}{item.error && <p className="monitor-error">采集失败：{item.error}</p>}{item.l1Error && <p className="monitor-error">AI 抽取失败：{item.l1Error}</p>}{item.l1?.validation?.issues?.length > 0 && <p className="monitor-error">程序复核：{item.l1.validation.issues.join('；')}</p>}<div className="monitor-source-title">网页信源（当前回答 {sources.length} 条）</div>{sources.length ? sources.map((source, sourceIndex) => {
                const display = describeMonitorSource(source);
                return <a className="monitor-source" key={source.url || sourceIndex} href={source.url || '#'} target="_blank" rel="noreferrer">{sourceIndex + 1}. {display.title} <small>{source.domain || ''}</small>{display.detail && <span>{display.detail}</span>}{source.url && <span>{source.url}</span>}</a>;
              }) : <p className="muted">本次回答未解析到可验证的外部信源。</p>}{screenshotPath && imageData[screenshotPath] && <img className="monitor-evidence" src={imageData[screenshotPath]} alt={`第 ${index + 1} 条回答的证据截图`} loading="lazy" decoding="async" />}</details>;
            })}</section>}
          </>}
        </main>
      </div>
    </section>
  </div>;
}
