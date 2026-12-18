'use strict';

const assert = require('node:assert/strict');
const { capturePage } = require('./capture.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function checkRenderer() {
  const api = window.geoApi;
  if (!api?.storeGet) throw new Error('预加载接口不可用');
  const deadline = Date.now() + 12000;
  let store;
  do {
    store = await api.storeGet();
    if (store.brands?.length && document.querySelector('.react-flow__node')) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  const workflow = store.workflowLists?.[store.activeBrand]?.[0];
  if (!workflow?.nodes?.length || !document.querySelector('.react-flow__node')) throw new Error('画布未加载或示例工作流未保存');
  if (!store.settings.presets.some(preset => preset.id === 'system-image-douyin')) throw new Error('图片方案未初始化');
  const platforms = await api.detectPlatforms();
  if (!Array.isArray(platforms) || !platforms.length) throw new Error('监控平台列表不可用');

  const exportInput = { brandDir: '自检', html: '<!doctype html><meta charset="utf-8"><body style="background:#bce2ce"><h1>SpiderGEO 自检</h1></body>' };
  const [md, pdf, [png]] = await Promise.all([
    api.saveArtifact({ brandDir: exportInput.brandDir, name: '自检文档', text: 'SpiderGEO 自检' }),
    api.exportPdf({ ...exportInput, name: '自检报告' }),
    api.exportImage({ brandDir: exportInput.brandDir, pages: [exportInput.html], width: 400, height: 500, name: '自检配图' }),
  ]);
  return { md, pdf, png, nodes: workflow.nodes.length, platforms: platforms.length };
}

function startSelftest(app) {
  const profile = fs.mkdtempSync(path.join(process.env.SPIDER_GEO_SELFTEST_ROOT || os.tmpdir(), 'spidergeo-selftest-'));
  const resultFile = path.join(profile, 'selftest-result.json');
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  let finished = false;
  let stage = 'startup';
  const consoleErrors = [];
  const finish = result => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    try {
      fs.writeFileSync(resultFile, JSON.stringify({ ...result, consoleErrors }, null, 2), 'utf8');
      console.log(`SpiderGEO selftest: ${resultFile}`);
      app.exit(result.ok ? 0 : 1);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  };
  const fail = error => finish({ ok: false, stage, error: String(error?.stack || error).slice(0, 1500) });
  const timer = setTimeout(() => fail(new Error('启动自检超时')), 30000);
  process.once('uncaughtException', fail);
  process.once('unhandledRejection', fail);
  return {
    fail,
    async checkWindow(win, entry) {
      const contents = win.webContents;
      contents.on('console-message', (event, details, message) => {
        if (event?.level === 'error' || details?.level === 'error' || details === 3) {
          consoleErrors.push(String(event?.message || details?.message || message || '').slice(0, 500));
        }
      });
      contents.once('render-process-gone', (_event, details) => fail(new Error(`渲染进程退出：${details.reason}`)));
      win.once('closed', () => fail(new Error('自检窗口提前关闭')));
      try {
        stage = 'load';
        await win.loadFile(entry);
        stage = 'renderer and IPC';
        const result = await contents.executeJavaScript(`(${checkRenderer.toString()})()`);
        const artifacts = {};
        for (const name of ['md', 'pdf', 'png']) {
          const file = result[name];
          const relative = path.relative(profile, file);
          assert.ok(relative && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative), '自检产物必须在隔离目录中');
          artifacts[name] = fs.readFileSync(file);
        }
        assert.equal(artifacts.md.toString('utf8'), 'SpiderGEO 自检');
        assert.equal(artifacts.pdf.subarray(0, 5).toString('ascii'), '%PDF-');
        assert.ok(artifacts.png.length > 100 && artifacts.png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'PNG 导出无效');
        const screenshot = path.join(profile, 'electron-shot.png');
        const image = await capturePage(contents);
        assert.ok(!image.isEmpty(), '画布截图为空');
        fs.writeFileSync(screenshot, image.toPNG());
        stage = 'monitor and close';
        await contents.executeJavaScript(`(async () => {
          const button = [...document.querySelectorAll('button')].find(el => el.textContent.includes('打开监控'));
          button.click();
          const end = Date.now() + 5000;
          while (!document.querySelector('.monitor-overlay')) {
            if (Date.now() > end) throw new Error('监控页面加载超时');
            await new Promise(resolve => setTimeout(resolve, 50));
          }
        })()`);
        await new Promise((resolve, reject) => {
          contents.ipc.once('store:flushed', (_event, ok) => ok ? resolve() : reject(new Error('退出前保存失败')));
          contents.send('store:flush');
        });
        assert.ok(fs.existsSync(path.join(profile, 'data.json.bak')), '缺少本地数据备份');
        assert.deepEqual(consoleErrors, [], '界面出现控制台错误');
        finish({ ok: true, version: app.getVersion(), electron: process.versions.electron, sandbox: !app.commandLine.hasSwitch('no-sandbox'), ...result, screenshot });
      } catch (error) {
        fail(error);
      }
    },
  };
}

module.exports = { startSelftest };
