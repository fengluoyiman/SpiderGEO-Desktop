import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { openBrowser, resolveExecutable, startNewConversation, detectLoginState } from '../electron/detectDriver.cjs';
import { buildYuanbaoAdapter } from '../electron/platforms/yuanbaoAdapter.cjs';
import { buildDeepseekAdapter } from '../electron/platforms/deepseekAdapter.cjs';

test('正式采集窗口沿用浏览器默认自动化标识，在隔离目录中可重开', async () => {
  const profileDir = await mkdtemp(join(tmpdir(), 'geo-capture-'));
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { ctx, page } = await openBrowser({
        platform: 'yuanbao', headless: true, home: 'about:blank', profileDir,
        browser: resolveExecutable() ? 'edge' : 'chrome',
      });
      try {
        assert.equal(await page.evaluate(() => navigator.webdriver), true);
        assert.equal(page.url(), 'about:blank');
      } finally { await ctx.close(); }
    }
  } finally { await rm(profileDir, { recursive: true, force: true, maxRetries: 3 }); }
});

test('元宝根节点遗留加载样式时提取正文，仍排除局部加载区和用户提问', async t => {
  const browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: process.env.SPIDER_TEST_BROWSER || resolveExecutable() || resolveExecutable({ browser: 'chrome' }),
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const answer = '本次实际回复的内容，应该被正确读取，并且不包含加载提示或者历史消息。';
  await page.setContent(`<html class="yb-layout__content-skeleton--sayhi-empty"><body>
    <style>.hyc-content-md { width: 600px; min-height: 60px }</style>
    <div class="agent-chat__bubble agent-chat__bubble--ai">
      <div class="hyc-content-md hyc-content-md-done"><div class="hyc-common-markdown">${answer}</div></div>
    </div>
    <div class="skeleton"><div class="hyc-content-md">加载中${answer}</div></div>
    <div data-role="user"><div class="hyc-content-md">用户输入${answer}</div></div>
    <div class="hyc-content-text">这是用户发出的长问题，不应该覆盖同一页面已经完成的回答正文。</div>
  </body></html>`);
  const adapter = buildYuanbaoAdapter({ page });
  assert.equal((await adapter.answerSnapshot()).text, answer);
  assert.equal((await adapter.generationState()).generating, true);
  await page.locator('.agent-chat__bubble').evaluate(el => el.insertAdjacentHTML('beforeend',
    '<div class="agent-chat__conv--ai__toolbar"><div class="agent-chat__question-toolbar__copy-wrapper"></div></div>'));
  assert.equal((await adapter.generationState()).generating, false);
  await page.locator('.agent-chat__bubble').evaluate(el => el.insertAdjacentHTML('beforeend',
    '<button class="ToolbarSearchGuid_searchGuidTool__abc" onclick="document.querySelector(\'.agent-dialogue-references\').hidden=false">源</button>' +
    '<a href="https://unrelated.test">无关链接</a><div hidden class="agent-dialogue-references">引用来源（2）<br>' +
    '<a href="https://example.org/story">原文</a><a href="https://example.org/story">同一原文</a></div>'));
  const panel = await adapter.citationSnapshot();
  assert.equal(panel.announcedCount, 2);
  assert.deepEqual(panel.items.map(item => item.url), ['https://example.org/story']);
  await page.locator('.agent-chat__bubble').evaluate(el => el.remove());
  assert.equal((await adapter.answerSnapshot()).text, '');
  const deepseek = buildDeepseekAdapter({ page });
  assert.equal(await deepseek.loginWall(), false);
  await page.setContent('<div class="login-form" style="height:120px">注册登录即代表已阅读并同意我们的用户协议</div>');
  assert.equal(await deepseek.loginWall(), true);
  let loads = 0;
  await page.route('https://yuanbao.tencent.com/**', route => route.fulfill({ contentType: 'text/html',
    body: '<textarea></textarea>' + (loads++ ? '' :
      '<button>新对话</button><div class="agent-chat__bubble--ai"><div class="hyc-content-md">' + answer + '</div></div>') }));
  await page.goto('https://yuanbao.tencent.com/chat/');
  const state = await startNewConversation({ page, platform: 'yuanbao' });
  assert.equal(state.loggedIn, true);
  assert.equal(await page.locator('.hyc-content-md').count(), 0);
  assert.equal(loads, 2);
  await page.unrouteAll();
  let attempts = 0;
  await page.route('https://yuanbao.tencent.com/**', route => {
    attempts++;
    return route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<textarea></textarea><p>未登录</p><p>获取登录态超时，请刷新后重试</p><button>刷新</button>' });
  });
  await page.reload();
  for (let i=0; i<2; i++) {
    assert.equal((await detectLoginState({page,platform:'yuanbao'})).loggedIn,false);
  }
  assert.equal(attempts,2);
  const timeoutBody = '<textarea></textarea><p>未登录</p><p>获取登录态超时，请刷新后重试</p><button>刷新</button>';
  await page.setContent('<textarea></textarea>');
  assert.equal((await detectLoginState({page,platform:'yuanbao'})).loggedIn,true);
  await page.setContent(timeoutBody + '<div role="dialog">请完成人机验证</div>');
  assert.equal((await detectLoginState({page,platform:'yuanbao'})).loggedIn,false);
  assert.equal(attempts,2);
  await page.setContent(timeoutBody);
  assert.equal((await detectLoginState({page,platform:'yuanbao'})).loggedIn,false);
  assert.equal(attempts,3);
  assert.equal((await detectLoginState({page,platform:'yuanbao'})).loggedIn,false);
  assert.equal(attempts,3);
  await page.setContent('<textarea></textarea><div class="agent-chat__bubble--ai">未登录</div>');
  assert.equal(await adapter.loginWall(), false);
});
