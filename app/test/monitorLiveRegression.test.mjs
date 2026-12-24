import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewChatPage, matchesAnswer, chooseAnswerSnapshot } from '../electron/detectDriver.cjs';
import { finishSubmission } from '../electron/platforms/submitGuard.cjs';
import { runDetection } from '../electron/detectRun.cjs';
import { resolveLinks } from '../electron/citationResolver.cjs';
import { runWithConcurrency } from '../electron/detectMulti.cjs';
import { waitForHuman, profileError } from '../electron/monitorWait.cjs';
import { publicUrl } from '../electron/sourceReader.cjs';
import { createResearchQueue, researchOpenSources, analyzeSourceDocument } from '../src/contentIntelligence.mjs';
import { aggregateMonitorMetrics } from '../src/monitorMetrics.mjs';
import { buildSampleMaturity } from '../src/sampleMaturity.mjs';
import { buildProfessionalGeoReportData, buildProfessionalGeoReportHtml, buildProfessionalGeoReportText } from '../src/geoReportDocument.mjs';

const source = url => ({ url, title: '原文 <标题>' });
const result = (platform, ...urls) => ({
  platform, question: '参数是什么？', answer: { text: '实际回答' },
  citations: { items: urls.map(source) },
});
const body = '<article><h1>产品说明</h1><p>' + '可公开核对的屏幕尺寸、电池和充电功率。'.repeat(8) + '</p></article>';

test('仅允许回读已创建的新对话地址，拒绝首页、旧对话和跨站地址', () => {
  const u = 'https://www.doubao.com/chat/12345';
  assert.ok(isNewChatPage('doubao', 'https://www.doubao.com/chat/', u));
  assert.ok(isNewChatPage('qwen', '', 'https://www.qianwen.com/chat/123-ab'));
  assert.ok(isNewChatPage('deepseek', '', 'https://chat.deepseek.com/a/chat/s/a13-b'));
  for (const url of [u, 'https://www.doubao.com/chat/', 'https://notdoubao.com/chat/123']) assert.equal(isNewChatPage('doubao', u, url), false);
});

test('无关响应和页面脚本不能覆盖当前回答，空白页面不能单凭网络内容认定为回答', () => {
  const current = '这是本次问题对应的手机产品的屏幕尺寸与电池容量。';
  const stray = '这篇文章介绍机器学习从业者的职业规划和工作经验。'.repeat(10);
  const script = '<script type="text/javascript">window.data="' + current.repeat(10) + '"</script>';
  assert.equal(matchesAnswer(stray,current),false);
  assert.equal(matchesAnswer(script,current),false);
  assert.equal(matchesAnswer(current + '实际回答',current),true);
  assert.equal(chooseAnswerSnapshot({}, {}, stray).text, '');
  assert.equal(chooseAnswerSnapshot({text:current}, {}, script).text, current);
});

test('平台验证、生成中、输入框清空均不补发。确认未发送时才补一次', async () => {
  for (const mode of ['verification','generating','pending','empty','login','keyboard']) {
    const keys = [];
    await finishSubmission({ sent:mode !== 'keyboard', page:{ keyboard:{press:async key=>keys.push(key)} },
      pending:async()=>mode !== 'empty', delay:async()=>{}, adapter:{
        verificationState:async()=>({required:mode==='verification'}),
        generationState:async()=>({generating:mode==='generating'}),
        loginWall:async()=>mode==='login',
      } });
    assert.deepEqual(keys,['pending','keyboard'].includes(mode)?['Enter']:[]);
  }
});
test('长回答结束后仍保留冷却期，短回答遵守发问间隔', async () => {
  const pauses = [];
  let t = 0;
  await runDetection({ questions:['a','b','c'], minIntervalMs:20000, cooldownMs:5000, now:()=>t,
    sleep:async ms=>{ t+=ms; pauses.push(ms); },
    ask:async q=>{t+=q==='a'?30000:2000;return {answer:'已获得一条足够长度的回答用于监控检测和证据验证。'};} });
  assert.deepEqual(pauses,[5000,18000]);
});
test('链接解析限流和去重，慢链接、重定向和请求失败不改变引用顺序', async () => {
  const items = Array.from({ length: 12 }, (_, id) => ({ url: 'https://example.com/' + id % 10, context: { id } }));
  let calls = 0, active = 0, peak = 0, disposed = 0;
  const page = { request: { get: async url => {
    calls++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, url.endsWith('0') ? 12 : 1));
    active--;
    if (url.endsWith('2')) throw Error('timeout');
    return { url: () => url + '/final', status: () => 200, dispose: async () => { disposed++; } };
  } } };
  const rows = await resolveLinks(page, items, x => x, 50);
  assert.deepEqual([peak, calls, disposed], [6,10,9]);
  assert.deepEqual(rows.map(row => row.context.id), items.map(item => item.context.id));
  assert.equal(rows[2].unverified,true);
  assert.equal(rows[2].url,items[2].url);
  assert.equal(rows[10].url,items[0].url + '/final');
  assert.equal(rows[0].context.status,200);
});

test('等候被占用的会话时释放名额，重试仍须遵守并发限制', async () => {
  const events = [];
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  const output = await runWithConcurrency(['a', 'b'], async (name, index, yieldSlot) => {
    events.push(name);
    if (!index) await yieldSlot(() => gate);
    else { resume(); await new Promise(resolve => setImmediate(resolve)); }
    events.push(name + '-done');
    return name;
  }, { concurrency: 1 });
  assert.deepEqual(events, ['a','b','b-done','a-done']);
  assert.deepEqual(output, ['a','b']);
});

test('人工操作保留当前会话，瞬时消失不视为已完成，连续确认后恢复', async () => {
  const events = [];
  const states = [true, false, true, true];
  await waitForHuman({ check: async () => states.shift(), message: '登录', notify: m => events.push(m), delay: async () => {} });
  assert.deepEqual(events, ['登录', '']);
  assert.equal(states.length, 0);
});
test('人工等待支持取消、超时和关闭窗口，不泄露浏览器启动参数', async () => {
  for (const opts of [{ signal: { cancelled: true } }, { timeoutMs: 0 }, { closed: () => true }]) {
    await assert.rejects(waitForHuman({ ...opts, code: 'LOGIN_REQUIRED', notify: () => {} }), { code: 'LOGIN_REQUIRED', requiresHuman: true });
  }
  const err = profileError(Error('launchPersistentContext: Target page, context or browser has been closed private-dir'), '元宝');
  assert.equal(err.code, 'PROFILE_BUSY');
  assert.doesNotMatch(err.message, /private-dir/);
  const other = Error('缺少浏览器');
  assert.equal(profileError(other, '元宝'), other);
});
test('外部引用仅允许公开网页，阻止本机、内网、混合地址和携带账号的 URL', async () => {
  const resolve = async () => [{ address: '1.1.1.1' }];
  for (const url of ['file:///a','http://user:pass@example.com','http://example.com:8200']) await assert.rejects(publicUrl(url, resolve));
  for (const address of ['::1','127.0.0.1','169.254.169.254','10.0.0.2','::ffff:127.0.0.1','192.168.1.1']) {
    await assert.rejects(publicUrl('https://example.com', async () => [...await resolve(), { address }]));
  }
  assert.equal(await publicUrl('https://example.com', resolve), 'https://example.com/');
});
test('动态页只渲染一次，复用同一 URL 并保留各平台标题与顺序', async () => {
  const queue = createResearchQueue();
  let reads = 0, renders = 0;
  const fetch = async () => { reads++; return '<div></div>'; };
  const options = { queue, renderSource: async () => { renders++; return body; } };
  const a = result('qwen','https://example.com/a');
  const b = result('doubao','https://example.com/a');
  b.citations.items[0].title = '另一标题';
  const early = researchOpenSources(fetch, [a], options);
  const rows = await researchOpenSources(fetch, [b,a], options);
  await early;
  assert.deepEqual([reads,renders], [1,1]);
  assert.deepEqual(rows.map(r => [r.platform,r.opened,r.title]), [['doubao',true,'另一标题'],['qwen',true,'原文 <标题>']]);
});
test('滚动并发会补位，慢网页不会堵住后续信源，输出仍按输入排列', async () => {
  let release, active = 0, peak = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const urls = ['a','b','c','d','e'].map(id => 'https://example.com/' + id);
  const started = [];
  const task = researchOpenSources(async url => {
    peak = Math.max(++active, peak);
    started.push(url);
    if (url === urls[0]) await gate;
    active--;
    return body;
  }, [result('qwen', ...urls)], { queue: createResearchQueue(2) });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, urls);
  release();
  assert.deepEqual((await task).map(x => x.url), urls);
  assert.equal(peak, 2);
});
test('协议错误触发渲染，验证、错误页、404 不作为文章', async () => {
  let calls = 0;
  const rows = await researchOpenSources(async url => { throw Error(url.endsWith('/a') ? 'HTTP 404' : '协议错误'); },
    [result('qwen','https://example.com/a','https://example.com/b')], { renderSource: async () => { calls++; return body; } });
  assert.equal(calls, 1);
  assert.deepEqual(rows.map(x => x.opened), [false, true]);
  for (const msg of ['百度百科错误页 抱歉，您所访问的页面不存在', '请完成安全验证']) {
    assert.equal(analyzeSourceDocument({ html: msg + body.repeat(5) }).opened, false);
  }
});
test('五平台部分失败的统计、缺失值、PDF 链接与排版保持一致', () => {
  const results = [result('qwen','https://example.com/a?x=1&b=2','javascript:alert(1)'), { platform:'deepseek', error:'验证' }, { platform:'doubao', answer: {text:''} }];
  const sampleMaturity = buildSampleMaturity({ results, platformCount: 5, questionCount: 1 });
  assert.deepEqual([sampleMaturity.validAnswers,sampleMaturity.failedAnswers,sampleMaturity.pendingAnswers,sampleMaturity.effectivePlatforms],[1,2,2,1]);
  assert.equal(aggregateMonitorMetrics(results.slice(1)).brand_visibility_score,null);
  const data = buildProfessionalGeoReportData({ results, sampleMaturity, stats:aggregateMonitorMetrics(results),
    platformMetrics:[{ label:'豆包', valid_samples:0, brand_visibility_score:0 },{ label:'千问', valid_samples:1, brand_visibility_score:0 }] });
  const html = buildProfessionalGeoReportHtml(data);
  assert.match(html,/1 \/ 5/);
  assert.match(html,/豆包<\/span><b>暂无数据/);
  assert.match(html,/千问<\/span><b>0</);
  assert.ok(html.includes('href="https://example.com/a?x=1&amp;b=2"'));
  assert.doesNotMatch(html,/href="javascript:|page-break-after:always/);
  assert.match(buildProfessionalGeoReportText(data),/1\/5/);
});
