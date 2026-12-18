import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = [
  fs.readFileSync(new URL('../src/MonitorPanel.jsx', import.meta.url), 'utf8'),
  fs.readFileSync(new URL('../src/GeoMonitorPanel.jsx', import.meta.url), 'utf8'),
  fs.readFileSync(new URL('../src/ProfessionalGeoReport.jsx', import.meta.url), 'utf8'),
  fs.readFileSync(new URL('../src/geoReportDocument.mjs', import.meta.url), 'utf8'),
].join('\n');

const appSource = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const monitorCss = fs.readFileSync(new URL('../src/monitor-report.css', import.meta.url), 'utf8');

test('关闭监控仅隐藏品牌会话，不卸载组件或丢失当前工作', () => {
  assert.ok(appSource.includes('const [monitorSessions, setMonitorSessions] = useState([])'));
  assert.ok(appSource.includes('current.some(item => item.id === brand.id)'), '重复打开同一品牌必须复用原会话');
  assert.ok(appSource.includes('{monitorSessions.map(sessionBrand => <MonitorPanel'));
  assert.ok(!appSource.includes('{monitorOpen && <MonitorPanel'), '关闭状态不能卸载监控组件');
  assert.ok(appSource.includes('open={monitorOpen && brand?.id === sessionBrand.id}'));
  assert.ok(source.includes('open = true'));
  assert.ok(source.includes('hidden={!open}'));
  assert.ok(monitorCss.includes('.monitor-overlay[hidden]{display:none!important}'));
});

test('历史存档异步读取不会覆盖已输入的问题和运行配置', () => {
  assert.ok(source.includes('const configDirtyRef = useRef(false)'));
  assert.ok(source.includes('if (next[0] && !configDirtyRef.current) applyArchive(next[0])'));
  assert.ok(source.includes('onChange={event => editConfig(setQuestionsText, event.target.value)}'));
  assert.ok(source.includes('onChange={event => editConfig(setAliasesText, event.target.value)}'));
  assert.ok(source.includes('onChange={event => editConfig(setOwnedDomainsText, event.target.value)}'));
  assert.ok(source.includes('editConfig(setQuestionsText, imported.join'));
});

test('监控结果始终展示已抓取正文，不因错误字段丢弃内容', () => {
  assert.ok(source.includes("const content = answerText(item).trim()"));
  assert.ok(source.includes("{content || '未获取到 AI 回答'}"));
  assert.ok(!source.includes("item.error ? '未获取到 AI 回答' : answerText(item)"));
});

test('监控结果完整展开正文和信源详情', () => {
  assert.ok(source.includes('describeMonitorSource'));
  assert.ok(source.includes('source.url'));
  assert.ok(source.includes('monitor-evidence'));
  assert.ok(source.includes('loading="lazy"'));
  assert.ok(source.includes('aria-live="polite"'));
  assert.ok(source.includes('网页信源（当前回答'));
  assert.ok(!source.includes('网络候选仅在网页信源缺失时兜底'));
});

test('监控页支持自动恢复、切换和删除品牌存档', () => {
  for (const token of ['detectArchiveList', 'detectArchiveSave', 'detectArchiveDelete', '监控存档', '新建检测', '删除存档']) {
    assert.ok(source.includes(token), `MonitorPanel missing ${token}`);
  }
  assert.ok(!source.includes('每次重复回答和每个新问题都会开启独立新对话'));
  assert.ok(!source.includes('竞品不需要填写'));
  assert.ok(source.includes('最小化浏览器'));
  assert.ok(source.includes('minimizeBrowser'));
});

test('监控页使用 macOS 浅色工具栏和自定义下拉控件', () => {
  for (const token of ['monitor-window-dots', 'monitor-select', 'monitor-config-grid', 'monitor-question-layout', 'monitor-button primary']) {
    assert.ok(source.includes(token), `MonitorPanel missing ${token}`);
  }
  assert.ok(!source.includes('完整回答 / 真实来源 / 证据截图'));
  assert.ok(source.includes('configExpanded'));
});

test('监控区提供各平台便捷登录，并在登录后轮询确认状态', () => {
  for (const token of ['平台登录', 'detectStatus', 'startPlatformLogin', 'geo-login-strip', 'geo-login-status']) {
    assert.ok(source.includes(token), `monitor login missing ${token}`);
  }
  assert.ok(appSource.includes('detectLogin'));
  assert.ok(monitorCss.includes('.geo-login-platforms'));
  assert.ok(monitorCss.includes(':root[data-theme="dark"] body .geo-login-strip'));
});

test('登录入口缺少平台名时不再静默打开豆包', () => {
  assert.ok(appSource.includes("if (!name) throw new Error('未指定登录平台，请从对应平台入口发起登录')"));
  assert.ok(!appSource.includes("const detectLogin = useCallback(async (platformName = 'doubao')"));
});

test('监控文件上传会调用 AI 整理问题并自动开始诊断', () => {
  for (const token of ['buildQuestionExtractionPrompt', 'parseQuestionList', 'readUploadText', 'await run(imported', '上传并自动诊断', '.docx']) {
    assert.ok(source.includes(token), `question import missing ${token}`);
  }
});

test('监控页提供 GEO KPI、趋势、信源、竞品和专业报告', () => {
  for (const token of [
    'owned_content_citation_rate',
    'citation_quality_score',
    'brand_visibility_score',
    'competitor_citation_rate',
    'buildMonitorTrend',
    '高权重信源',
    '竞品格局',
    'GEO 全平台诊断报告',
    '重新分析',
    '复制文字版',
  ]) {
    assert.ok(source.includes(token), `MonitorPanel missing ${token}`);
  }
  assert.ok(source.includes('role="tab"'));
  assert.ok(source.includes('查看趋势数据表'));
  assert.ok(source.includes('prefers-reduced-motion') === false, 'reduced motion should live in CSS');
});

test('诊断中心配置区可折叠且报告标签会自动释放空间', () => {
  for (const token of ['收起配置', '展开配置', 'aria-expanded={configExpanded}', "if (id === 'report') setConfigExpanded(false)"]) {
    assert.ok(source.includes(token), `MonitorPanel missing ${token}`);
  }
});

test('诊断中心采用单一主滚动区并完整适配暗色主题', () => {
  const css = fs.readFileSync(new URL('../src/monitor-report.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.monitor-shell .monitor-body{display:block'));
  assert.ok(css.includes('overflow-y:auto'));
  assert.ok(css.includes('.monitor-shell .monitor-results{flex:none'));
  assert.ok(css.includes('overflow:visible'));
  assert.ok(css.includes(':root[data-theme="dark"] body .monitor-overlay'));
  assert.ok(css.includes('--geo-bg:#111318'));
  assert.ok(css.includes(':root[data-theme="dark"] body .geo-report'));
  assert.ok(css.includes(':root[data-theme="dark"] body .geo-table-wrap td'));
});

test('监控支持全平台综合诊断与专业 PDF 导出', () => {
  for (const token of ['全平台综合诊断', "platform === 'all'", 'selectedPlatformItems', 'buildProfessionalGeoReportHtml', '导出专业 PDF', 'exportPdf']) {
    assert.ok(source.includes(token), `all-platform report missing ${token}`);
  }
});

test('监控会研究可打开信源并生成逐题内容情报', () => {
  for (const token of ['researchOpenSources', 'buildContentIntelligencePrompt', 'industryContextText', '行业 / 地域场景', 'contentPreferences', 'contentIntelligence']) {
    assert.ok(source.includes(token), `content intelligence missing ${token}`);
  }
});

test('监控采用多平台可配置并发、批量 L1 抽取、断点续跑与决策链路热力图', () => {
  for (const token of [
    'selectedPlatformItems.map',
    'concurrency: platformConcurrency',
    'runBatchL1Extraction',
    'Promise.all([narrativeBranch(), researchBranch()])',
    'analysisMeta',
    'platformQuestionsMap',
    'evidenceMode',
    '断点续跑',
    '决策链路分环节可见度热力图',
  ]) {
    assert.ok(source.includes(token), `performance optimization missing ${token}`);
  }
});

test('报告显示样本成熟度、分析耗时和连续诊断正文', () => {
  for (const token of ['buildSampleMaturity', '样本可信度', '本次结论基于多少样本', '连续诊断与内容策略', '具体写法示例', 'modelCallCount']) {
    assert.ok(source.includes(token), `deep diagnosis missing ${token}`);
  }
});

test('问题意图自动识别并支持品牌口碑模板', () => {
  for (const token of ['classifyQuestionIntent', '品牌口碑 / 靠谱度', '自动识别优先', 'classifyIntent']) {
    assert.ok(source.includes(token), `intent-adaptive report missing ${token}`);
  }
});
