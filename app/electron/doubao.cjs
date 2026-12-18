/**
 * 豆包驱动 CLI——薄外壳，复用 detectDriver.cjs 共享逻辑
 *
 * 用法（app/ 目录下）：
 *   node electron/doubao.cjs --ask "问题"    # 跑一次提问全流程（验收驱动）
 *   node electron/doubao.cjs --login         # 打开浏览器等用户手动登录，登完自动退
 *   node electron/doubao.cjs --logout        # 清空会话（换账号）
 *   node electron/doubao.cjs --status        # 检测登录态（打开浏览器判断后退出）
 *   node electron/doubao.cjs --probe         # 诊断：打开页面转储顶栏按钮/登录态
 *
 * 参数：--profile <dir>  --headless
 */
const fs = require('fs');
const path = require('path');
const { openBrowser, detectLoginState, askQuestion, DEFAULT_PROFILE } = require('./detectDriver.cjs');

const args = process.argv.slice(2);
const getArg = (name, def) => { const i = args.indexOf(name); return i > -1 && args[i + 1] ? args[i + 1] : def; };
const profileDir = getArg('--profile', DEFAULT_PROFILE);
const headless = args.includes('--headless');
const log = (...m) => console.log(`[doubao] ${new Date().toISOString().slice(11, 19)} ${m.join(' ')}`);

async function main() {
  const mode = args.includes('--login') ? 'login'
    : args.includes('--logout') ? 'logout'
    : args.includes('--status') ? 'status'
    : args.includes('--probe') ? 'probe'
    : args.includes('--ask') ? 'ask'
    : 'help';

  if (mode === 'help') { console.log('用法见文件头注释。'); return; }

  if (mode === 'logout') {
    fs.rmSync(profileDir, { recursive: true, force: true });
    log('会话已清除：' + profileDir);
    return;
  }

  if (mode === 'status') {
    const { ctx } = await openBrowser({ headless, profileDir });
    try {
      const s = await detectLoginState({ page: ctx.pages()[0] || (await ctx.newPage()) });
      log(s.loggedIn ? '已登录' : '未登录（或无输入框）');
    } finally { await ctx.close().catch(() => {}); }
    return;
  }

  if (mode === 'probe') {
    const { ctx } = await openBrowser({ headless, profileDir });
    try {
      const page = ctx.pages()[0] || (await ctx.newPage());
      const s = await detectLoginState({ page });
      log(s.loggedIn ? '已登录' : '未登录');
      const btns = await page.evaluate(() =>
        [...document.querySelectorAll('button')]
          .filter(b => b.getBoundingClientRect().width > 20 && b.innerText.trim())
          .slice(0, 15)
          .map(b => `${b.innerText.trim().slice(0, 20)} [${b.getAttribute('data-testid') || ''}]`));
      log('顶栏按钮：', JSON.stringify(btns));
    } finally { await ctx.close().catch(() => {}); }
    return;
  }

  if (mode === 'login') {
    const { ctx } = await openBrowser({ headless, profileDir });
    try {
      const page = ctx.pages()[0] || (await ctx.newPage());
      log('浏览器已打开，请手动登录豆包（滑块验证请手动完成），检测到登录后自动退出…');
      const t0 = Date.now(), TIMEOUT = 10 * 60 * 1000;
      for (;;) {
        const s = await detectLoginState({ page, waitMs: 3000 });
        if (s.loggedIn) { log('登录成功，会话已保存'); break; }
        if (Date.now() - t0 > TIMEOUT) { log('等待登录超时（10 分钟）'); break; }
        await new Promise(r => setTimeout(r, 1000));
      }
    } finally { await ctx.close().catch(() => {}); }
    return;
  }

  if (mode === 'ask') {
    const question = getArg('--ask', '');
    if (!question) throw new Error('--ask 需要问题文本');
    const { ctx } = await openBrowser({ headless, profileDir });
    try {
      const page = ctx.pages()[0] || (await ctx.newPage());
      const s = await detectLoginState({ page });
      log(s.loggedIn ? '已登录' : '未登录（单问仍可尝试）');
      const shot = path.join(__dirname, '..', '..', '.tmp-shot', 'doubao-ask.png');
      const r = await askQuestion({ page, question, screenshotFile: shot });
      const out = path.join(__dirname, '..', '..', '.tmp-shot', 'doubao-ask.json');
      const answerText = String(r.answer?.text || '');
      fs.writeFileSync(out, JSON.stringify({ question, answer: answerText, citations: r.citations?.items || [], shot, ts: r.timing?.answerCompletedAt || new Date().toISOString() }, null, 2));
      log(`回答 ${answerText.length} 字｜信源 ${r.citations?.items?.length || 0} 条｜截图 ${shot}｜结果 ${out}`);
    } finally { await ctx.close().catch(() => {}); }
    return;
  }
}

if (require.main === module) {
  main().catch(err => { console.error('[doubao] 失败：', String(err && err.message || err).slice(0, 400)); process.exit(1); });
}

module.exports = { main };