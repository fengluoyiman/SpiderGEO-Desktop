import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { defaultStore } from '../src/seed.js';

test('切换品牌和画布时保存编辑、撤销与异步结果，知识库只传一次', { timeout: 60000 }, async () => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    await server.listen();
    const executablePath = [
      process.env.SPIDER_TEST_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ].find(p => p && existsSync(p));
    browser = await chromium.launch({ headless: true, executablePath });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const initial = defaultStore(), brand = initial.activeBrand;
    initial.settings.llms[0].apiKey = initial.settings.llm.apiKey = 'mock';
    initial.brands[0].kb = Array.from({ length: 20 }, (_, i) => ({ name: 'doc' + i, content: 'a'.repeat(500) + 'tail-' + i }));
    await page.addInitScript(data => {
      window.geoApi = {
        storeGet: async () => data,
        storeSave: async snapshot => { window.saved = structuredClone(snapshot); },
        onBeforeClose: flush => { window.flush = flush; },
        llmChatStream: async (messages, handlers) => {
          window.promptText = messages[1].content;
          window.complete = () => { handlers.onChunk('原品牌文章'); handlers.onDone(); };
        },
      };
    }, initial);
    await page.goto('http://127.0.0.1:' + server.httpServer.address().port, { waitUntil: 'networkidle' });
    const gen = page.locator('.react-flow__node-gen').first();
    const button = (name, base = page) => base.getByRole('button', { name, exact: true });
    const field = gen.locator('.node-requirement');
    const waitSaved = async ([key, value]) => page.waitForFunction(([id, k, v]) => {
      const data = window.saved?.workflowLists[id][0].nodes.find(n => n.type === 'gen').data;
      return data && (data[k] ?? '') === v;
    }, [brand, key, value]);
    await field.fill('先保存');
    await field.blur();
    await waitSaved(['requirement', '先保存']);
    await page.waitForTimeout(350); // 文本历史比落盘多 200ms 的合并时间
    await page.keyboard.press('Control+z');
    await waitSaved(['requirement', '']);
    await field.fill('立即切换');
    await button('新建画布').click();
    await waitSaved(['requirement', '立即切换']);
    await page.locator('.canvas-nav-main').first().click();
    assert.equal(await field.inputValue(), '立即切换');
    await button('文本提示词').click();
    const picker = page.waitForEvent('filechooser');
    await button('导入 Skill / JSON').click();
    await (await picker).setFiles({
      name: 'SKILL.md', mimeType: 'text/markdown',
      buffer: Buffer.from('---\nname: 对照表写作\ndescription: 对比两款产品\n---\n逐行核对参数和出处。'),
    });
    await page.locator('.preset-row').getByText('对照表写作', { exact: true }).waitFor();
    await page.locator('.preset-modal .modal-head .close').click();
    await button('生成设置', gen).click();
    await gen.getByLabel('内容方案').selectOption({ label: '对照表写作' });
    await gen.locator('.node-check-row input').uncheck();
    await waitSaved(['autoRefine', false]);
    await gen.getByLabel('生成模式').selectOption('fast');
    await page.keyboard.press('Escape');
    await waitSaved(['genMode', 'fast']);
    await button('生成', gen).click();
    await page.waitForFunction(() => !!window.complete);
    const prompt = await page.evaluate(() => window.promptText);
    assert.ok(prompt.includes('逐行核对参数和出处。'));
    assert.equal(prompt.match(/tail-0/g)?.length, 1);
    assert.ok(!prompt.includes('tail-19'));
    await button('新建品牌').click();
    await button('创建').click();
    await page.evaluate(() => window.complete());
    await waitSaved(['state', 'done']);
    const result = await page.evaluate(() => window.saved);
    assert.equal(result.workflowLists[brand][0].nodes.at(-1).data.content, '原品牌文章');
    assert.equal(result.workflowLists[brand][1].nodes.length, 3);
    assert.equal(result.workflows[result.activeBrand].nodes.length, 3);
    const first = result.workflowLists[result.activeBrand][0];
    await button('新建画布').click();
    await page.evaluate(() => window.flush());
    const list = await page.evaluate(() => window.saved.workflowLists[window.saved.activeBrand]);
    assert.equal(list.length, 2);
    assert.equal(list[0].nodes[0].id, first.nodes[0].id);
    await page.locator('.brand-nav-main').first().click();
    await gen.locator('.article-preview').click();
    const score = await gen.locator('.geo-audit-score').innerText();
    await page.locator('.article-editor-textarea').fill('详细内容'.repeat(80));
    await button('完成编辑').click();
    assert.notEqual(await gen.locator('.geo-audit-score').innerText(), score);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});
