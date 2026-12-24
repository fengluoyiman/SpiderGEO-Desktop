'use strict';

// node scripts/batchReport.cjs <run directory> [--watch]
const fs = require('node:fs');
const path = require('node:path');
const { loadRun } = require('./monitorBatch.cjs');
const { replaceFile } = require('../electron/monitorWrite.cjs');
const { isNonContentSourceUrl } = require('../electron/detectSelectors.cjs');
const { getPlatform } = require('../electron/platformRegistry.cjs');
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const percent = (n, total) => total ? (100 * n / total).toFixed(1) + '%' : '—';
const count = (list, key) => list.filter(x => x[key]).length;
const name = p => getPlatform(p)?.displayName || p;
const clock = ts => new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const table = (heads, rows) => '<div class="scroll"><table><thead><tr>' +
  heads.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
  rows.map(row => '<tr>' + row.map(v => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';

function sources(result) {
  const links = new Map();
  for (const item of result.citations?.items || []) {
    try {
      const u = new URL(item.url);
      if (!['http:', 'https:'].includes(u.protocol) || isNonContentSourceUrl(u.href)) continue;
      u.hash = '';
      links.set(u.href, { url: u.href, host: u.hostname.replace(/^www\./, ''), title: item.title || u.hostname,
        candidate: !!item.unverified || result.citations.acquisition === 'network-response-fallback' });
    } catch { /* No usable URL */ }
  }
  return [...links.values()];
}

function summarize({ plan, jobs, done }) {
  const rows = [];
  const groups = new Map();
  const sites = new Map();
  const seen = new Map();
  const repeats = [];
  for (const job of jobs) {
    const record = done.get(job.key);
    if (!record) continue;
    const raw = record.result.answer.text;
    const text = job.platform === 'yuanbao' ? raw.split(/\n相关视频\s*\n\d{1,2}:\d{2}/)[0] : raw;
    const fingerprint = job.platform + ':' + text.replace(/\s/g, '');
    const prior = seen.get(fingerprint);
    if (prior && prior.number !== job.number) {
      repeats.push([job.key, prior.key]);
      continue;
    }
    seen.set(fingerprint, job);
    const links = sources(record.panel ? { citations: record.panel } : record.result);
    const hosts = new Set(links.filter(s => !s.candidate).map(s => s.host));
    const own = [...hosts].some(h => h === plan.domain || h.endsWith('.' + plan.domain));
    const hit = text.includes(plan.brand);
    const row = { ...job, text, links, hit, own, hasLinks: hosts.size > 0, record };
    for (const host of hosts) sites.set(host, (sites.get(host) || 0) + 1);
    rows.push(row);
    const key = job.platform + '-' + job.number;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const full = [...groups.values()].filter(g => g.length === plan.rounds);
  return { rows, repeats, full, sites: [...sites].sort((a,b) => b[1] - a[1]) };
}

function render(run, states, notes = {}) {
  const { plan, jobs, records } = run;
  const { rows, repeats, full, sites } = summarize(run);
  const { platforms, rounds, brand, categories } = plan;
  const questions = categories.flatMap(c => c.questions);
  const mentions = count(rows, 'hit'), owned = count(rows, 'own');
  const complete = rows.length === jobs.length;
  const totalByQ = platforms.length * rounds;
  const status = { opening: '启动', preparing: '准备新对话', asking: '采集中', saved: '已保存', failed: '采集异常',
    paused: '已暂停', finished: '队列结束', blocked: '中断', checking: '检查中', waiting: '等待人工操作', backoff: '故障后等待重开' };
  const stateLabel = p => {
    const s = states[p] || {};
    if (s.stage === 'waiting') return s.message === 'LOGIN_REQUIRED' ? '待登录' : '待人工验证';
    if (s.stage === 'blocked' && /LOGIN_REQUIRED|VERIFICATION_REQUIRED/.test(s.message)) return '登录或验证超时';
    return status[s.stage] || '未开始';
  };
  function metrics(label, subset, expected) {
    const n = subset.length, hits = count(subset, 'hit');
    return [label, n + ' / ' + expected, hits, percent(hits,n), count(subset, 'hasLinks'), count(subset,'own')];
  }
  const heads = ['范围','有效 / 计划','提及','提及率','含可识别来源','含官网'];
  const byQuestion = questions.map((q,i) => rows.filter(r => r.number === i+1));
  const stable = full.filter(g => g.every(x => x.hit)).length;
  const mixed = full.filter(g => g.some(x => x.hit) && !g.every(x => x.hit)).length;
  const cards = [
    ['有效回答',rows.length + ' / ' + jobs.length],
    ['已覆盖问题',byQuestion.filter(a=>a.length).length + ' / ' + questions.length],
    ['正文提及率',percent(mentions,rows.length)],
    ['官网引用率',percent(owned,rows.length)],
  ];
  const candidates = (notes.peers || []).map(peer => {
    const eligible = rows.filter(r => !r.question.includes(peer));
    const hits = eligible.filter(r => r.text.includes(peer));
    return [peer, hits.length, eligible.length, percent(hits.length, eligible.length), new Set(hits.map(r=>r.number)).size];
  }).sort((a,b)=>b[1]-a[1]);
  const label = complete ? '完整测量' : '阶段报告';
  const body = [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + esc(brand) + ' · GEO 诊断报告</title><style>',
    'body{margin:auto;background:#f1f4f5;color:#182f40;font:16px/1.75 "Microsoft YaHei",sans-serif;max-width:1100px;padding:3vw}header,section{padding:24px 3vw;border-radius:16px;background:white;margin:16px 0}header{background:#103744;color:white}header small{color:#97e5d3}h1,h2,h3,p{margin:.4em 0}h2{font-size:21px}h3{font-size:17px}small{color:#526978}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:14px;margin-top:25px}b{display:block;font-size:26px}a{color:#126e69}summary{cursor:pointer}details{border-top:1px solid #e3eaed;padding:10px 0}details details{padding-left:15px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;background:#f0f6f6;padding:18px}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;margin:14px 0}td,th{text-align:right;border-bottom:1px solid #dae6e9;padding:8px;white-space:nowrap}th{background:#eaf3f2}td:first-child,th:first-child{text-align:left}mark{background:#ffebb7}li{overflow-wrap:anywhere}li+li{margin-top:8px}@media print{body{padding:0;background:white;font-size:12px}header{background:white;color:black}section,header{padding:0}tr,h2{break-inside:avoid}.scroll{overflow:visible}details:not([open]){display:none}}',
    '</style><header><small>蜘蛛 GEO　/　' + label + '　/　' + clock(Date.now()) + ' 北京时间</small>',
    '<h1>' + esc(brand) + ' · ' + esc(notes.title || '品牌可见度诊断') + '</h1>',
    '<p>' + questions.length + ' 题，每批 ' + plan.batchSize + ' 题，' + platforms.length + ' 个平台各测 ' + rounds + ' 轮。' +
      (complete ? '全部样本已收齐。' : '仍缺 ' + (jobs.length-rows.length) + ' 份。不同平台进度不同，暂不做总体排名。') + '</p>',
    '<main>' + cards.map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('') + '</main></header>',
    '<section><h2>目前能确认什么</h2><p>共 ' + mentions + ' 份回答提到' + esc(brand) + '，其中 ' + rows.filter(r=>r.hit&&r.own).length +
    ' 份同时列出官网。另有 ' + rows.filter(r=>r.own&&!r.hit).length + ' 份列出了官网，但正文未写品牌名。</p>',
    '<p>已完成全部轮次的「平台 × 问题」共 ' + full.length + ' 组。其中 ' + stable + ' 组每轮都提及，' + mixed + ' 组只在部分轮次提及，' + (full.length-stable-mixed) + ' 组未提及。未满轮次的组不参与稳定性判断。</p>',
    '<ol>' + (notes.insights || []).map(note=>'<li>'+esc(note)+'</li>').join('') + '</ol></section>',
    '<section><h2>各轮提及对照</h2><p>每列按轮次排列。● 表示提及，○ 表示未提及，— 表示尚无有效回答。点击下方逐题记录可核对原文。</p>',
    table(['题号', ...platforms.map(name), '已满轮次的平台数'], byQuestion.flatMap((list,i) => {
      if (!list.length) return [];
      const matrix = platforms.map(platform => Array.from({ length: rounds }, (_, j) => {
        const row = list.find(x => x.platform === platform && x.round === j+1);
        return row ? row.hit ? '●' : '○' : '—';
      }));
      return [['Q' + (i+1), ...matrix.map(r => r.join(' ')), matrix.filter(r => !r.includes('—')).length]];
    })), '</section>',
    '<section><h2>平台进展与样本口径</h2>',
    table([...heads,'最近状态'], platforms.map(p=>[...metrics(name(p),rows.filter(r=>r.platform===p),questions.length*rounds),stateLabel(p)])),
    '<small>每份完整正文按品牌全名“' + esc(brand) + '”计一次提及，不判断推荐、好评或事实真伪。官网按 ' + esc(plan.domain) + ' 及子域匹配，每份回答最多计一次。网页面板以外的网络候选、未确认链接、图标均不计入官网与信源统计。未采到链接不代表没有引用。提及率和官网引用率均以有效回答为分母。</small></section>',
    '<section><h2>问题类型</h2>', table(heads,categories.map(c=>metrics(c.name,rows.filter(r=>c.questions.includes(r.question)),c.questions.length*totalByQ))),
    '<h2>批次进度</h2>', table(heads,Array.from({length:Math.ceil(questions.length/plan.batchSize)},(_,i)=>{
      const end=Math.min(questions.length,(i+1)*plan.batchSize);
      return metrics('第 '+(i*plan.batchSize+1)+'–'+end+' 题',rows.filter(r=>r.batch===i+1),(end-i*plan.batchSize)*totalByQ);
    })), '</section>',
    '<section><h2>品牌对照</h2><p>按指定品牌词查找，逐个排除题干已点名该品牌的回答。各品牌分母可能不同。</p>',
    table(['品牌词','自然提及','可比较回答','自然提及率','涉及题数'],candidates),
    '<h2>出现频次最高的来源域名</h2>',sites.length ? table(['域名','涉及回答数'],sites.slice(0,10)) : '<p>暂未取得可确认的面板来源。</p>','</section>',
    '<section><h2>采集异常与处理</h2><p>共有 ' + (records.length - rows.length) + ' 条尝试未计入，含后续已补齐的失败记录。同平台跨题正文完全重复的可疑记录有 ' + repeats.length + ' 条。</p>',
    '<ul>'+(notes.quality || []).map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>',
    '<details><summary>核对未计入的尝试</summary>',table(['编号','原因','同轮已有有效回答'],records.filter(x=>!rows.some(r=>r.record===x)).map(x=>[x.job.key,(x.result.error || x.result.meta?.warning || '过渡内容或重复回答').slice(0,90),rows.some(r=>r.key===x.job.key)?'是':'否'])),'</details></section>',
    '<section><h2>逐题复核</h2><p>展开问题查看各轮正文、来源与原始记录。外部链接未逐篇核实。</p>',
  ];
  byQuestion.forEach((list,i) => {
    body.push('<details><summary>Q' + (i+1) + '　' + esc(questions[i]) + '　<small>' + list.length + '/' + totalByQ + ' 份，提及 ' + count(list,'hit') + '</small></summary>');
    for (const row of list) {
      body.push('<details><summary>' + esc(name(row.platform)) + ' · 第 ' + row.round + ' 轮 · ' +
        (row.hit ? '已提及' : '未提及') + (row.own?' · 含官网':'') + ' · ' + clock(row.record.result.updatedAt) + '</summary>',
      '<pre>' + esc(row.text).replaceAll(esc(brand), '<mark>'+esc(brand)+'</mark>') + '</pre>',
      '<a href="./' + encodeURIComponent(row.record.file) + '">本地原始记录</a>',
      row.record.sourceFile ? ' · <a href="./' + encodeURIComponent(row.record.sourceFile) + '">原对话回读信源</a>' : '', '<ul>',
      ...row.links.map(l=>'<li>'+(l.candidate?'候选 · ':'')+'<a target="_blank" rel="noreferrer" href="'+esc(l.url)+'">'+esc(l.title.slice(0,105))+'</a> · '+esc(l.host)+'</li>'),
      '</ul></details>');
    }
    body.push('</details>');
  });
  return body.join('\n') + '</section></html>';
}

function publish(dir) {
  const read = file => fs.existsSync(path.join(dir,file)) ? JSON.parse(fs.readFileSync(path.join(dir,file),'utf8')) : {};
  const run = loadRun(dir);
  const states = Object.fromEntries(run.plan.platforms.map(p=>[p, read(p + '.state.json')]));
  const file = path.join(dir, 'GEO诊断报告.html');
  fs.writeFileSync(file+'.tmp', render(run, states, read('notes.json')));
  replaceFile(file+'.tmp',file);
  return Object.values(states).some(s => s.pid && !['finished','paused','blocked'].includes(s.stage));
}

if (require.main === module) {
  const dir = process.argv[2];
  let previous = '';
  function update() {
    const signature = fs.readdirSync(dir).filter(f=>f.endsWith('.sample.json') || f.endsWith('.sources.json') || f.endsWith('.state.json') || f==='notes.json')
      .map(f=>f.endsWith('.sample.json')? f : f+fs.statSync(path.join(dir,f)).mtimeMs).join(',');
    if (signature !== previous) {
      const active = publish(dir);
      if (!active) return;
      previous = signature;
    }
    if (process.argv.includes('--watch')) setTimeout(update, 15000);
  }
  update();
}
module.exports = { sources, summarize, render, publish };
