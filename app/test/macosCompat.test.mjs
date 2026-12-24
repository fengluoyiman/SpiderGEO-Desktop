import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  getAppDataDir,
  getBrowserCandidates,
  resolveBrowserExecutable,
  toFileUrl,
  resolvePackagedExecutable,
} = require('../electron/platformPaths.cjs');

test('应用数据目录在 Windows、macOS 和 Linux 下分别使用平台标准路径', () => {
  assert.match(
    getAppDataDir({ platform: 'win32', homeDir: '/Users/alice' }),
    /AppData[\\/]Local[\\/]spider-geo$/,
  );
  assert.equal(
    getAppDataDir({ platform: 'darwin', homeDir: '/Users/alice' }),
    '/Users/alice/Library/Application Support/spider-geo',
  );
  assert.equal(
    getAppDataDir({ platform: 'linux', homeDir: '/home/alice', env: {} }),
    '/home/alice/.config/spider-geo',
  );
  assert.equal(
    getAppDataDir({ platform: 'linux', homeDir: '/home/alice', env: { XDG_CONFIG_HOME: '/custom/cfg' } }),
    '/custom/cfg/spider-geo',
  );
});

test('macOS 浏览器探测支持 Edge 与 Chrome，未装 Edge 时自动回退到 Chrome', () => {
  const macEdge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert.ok(getBrowserCandidates({ browser: 'edge', platform: 'darwin', homeDir: '/Users/alice' }).includes(macEdge));
  assert.ok(getBrowserCandidates({ browser: 'chrome', platform: 'darwin', homeDir: '/Users/alice' }).includes(macChrome));

  const fallbackResult = resolveBrowserExecutable({
    browser: 'edge',
    platform: 'darwin',
    homeDir: '/Users/alice',
    env: {},
    exists: p => p === macChrome,
  });
  assert.deepEqual(fallbackResult, { browser: 'chrome', executablePath: macChrome });

  const strictMiss = resolveBrowserExecutable({
    browser: 'edge',
    fallback: false,
    platform: 'darwin',
    homeDir: '/Users/alice',
    env: {},
    exists: p => p === macChrome,
  });
  assert.equal(strictMiss, null);

  const customResult = resolveBrowserExecutable({
    browser: 'edge',
    platform: 'darwin',
    env: { SPIDER_BROWSER_PATH: '/opt/custom/Google Chrome' },
    exists: p => p === '/opt/custom/Google Chrome',
  });
  assert.deepEqual(customResult, { browser: 'chrome', executablePath: '/opt/custom/Google Chrome' });
});

test('toFileUrl 正确编码 macOS 路径（无多余斜杠且编码空格/中文）与 Windows 路径', () => {
  assert.equal(
    toFileUrl('/Users/alice/Library/Application Support/spider-geo/默认/img 1.png'),
    'file:///Users/alice/Library/Application%20Support/spider-geo/%E9%BB%98%E8%AE%A4/img%201.png',
  );
  assert.equal(
    toFileUrl('C:\\Users\\alice\\AppData\\Local\\spider-geo\\img 1.png'),
    'file:///C:/Users/alice/AppData/Local/spider-geo/img%201.png',
  );
});

test('macOS 应用包和 Windows 可执行文件的自检入口', () => {
  assert.match(resolvePackagedExecutable('SpiderGEO.app').replaceAll('\\', '/'), /SpiderGEO\.app\/Contents\/MacOS\/SpiderGEO$/);
  assert.ok(resolvePackagedExecutable('SpiderGEO.exe').endsWith('SpiderGEO.exe'));
});

import { localFileUrl } from '../src/localFileUrl.mjs';
const { plan, verifyMac } = require('../scripts/packageDesktop.cjs');

test('本地素材和截图 URL 在渲染端、主进程一致', () => {
  for (const raw of ['C:\\资料\\第一张 #1%.png','/Users/alice/Library/Application Support/项目 #2%.jpg']) {
    assert.equal(localFileUrl(raw), toFileUrl(raw));
  }
});

test('正式包缺少证书或公证配置必须失败，测试包单独输出', () => {
  assert.throws(() => plan(['signed'], 'win32', {}), /签名身份/);
  assert.throws(() => plan(['signed'], 'win32', { WIN_CSC_LINK:'example' }), /PASSWORD/);
  assert.throws(() => plan(['signed'], 'win32', { WIN_CERT_SHA1:'bad' }), /指纹/);
  assert.throws(() => plan(['signed'], 'darwin', {}), /Developer ID/);
  assert.throws(() => plan(['signed'], 'darwin', { CSC_NAME:'Example' }), /公证/);
  assert.throws(() => plan(['signed','mac'], 'win32', {}), /目标系统/);
  for (const os of ['win32','darwin']) {
    const {config} = plan(['unsigned'], os, {});
    assert.equal(config.directories.output, 'release-test');
    assert.equal(config.forceCodeSigning, false);
    if (os === 'darwin') assert.equal(config.mac.identity,null);
    else assert.equal(config.win.signAndEditExecutable,false);
  }
});

test('双架构 Mac 和 Windows 正式配置启用强制签名，不在构建配置里存放密码', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  assert.equal(pkg.build.mac.hardenedRuntime, true);
  assert.equal(pkg.build.mac.type, 'distribution');
  assert.equal(pkg.build.dmg.sign, true);
  assert.equal(pkg.build.win.signAndEditExecutable, true);
  assert.deepEqual(pkg.build.win.signtoolOptions.signingHashAlgorithms, ['sha256']);
  const mac = plan(['signed'], 'darwin', { CSC_NAME:'Example', APPLE_KEYCHAIN_PROFILE:'Spider' });
  assert.equal(mac.arch,'universal');
  assert.equal(mac.config.forceCodeSigning,true);
  assert.equal(mac.config.mac.notarize,true);
  const win = plan(['signed'], 'win32', { WIN_CSC_LINK:'cert.pfx', WIN_CSC_KEY_PASSWORD:'example-secret' });
  assert.equal(win.config.forceCodeSigning,true);
  assert.equal(win.arch,'x64');
  assert.doesNotMatch(JSON.stringify(win), /example-secret/);
});

test('公证拒绝和 Gatekeeper 拒绝均阻止交付，只有通过后才装订 DMG', () => {
  const calls = [];
  const run = status => verifyMac('test.app','test.dmg',{ APPLE_KEYCHAIN_PROFILE:'test' },(cmd,args) => {
    calls.push([cmd,...args].join(' '));
    return JSON.stringify({status});
  });
  assert.throws(()=>run('Invalid'), /未通过/);
  assert.ok(!calls.includes('xcrun stapler staple test.dmg'));
  run('Accepted');
  assert.ok(calls.includes('xcrun stapler validate test.app'));
  assert.ok(calls.includes('xcrun stapler staple test.dmg'));
  assert.ok(calls.includes('xcrun stapler validate test.dmg'));
  assert.match(calls.at(-1),/spctl --assess --type open/);
  assert.throws(()=>verifyMac('test.app','test.dmg',{},cmd=>{ if (cmd==='spctl') throw Error('denied'); }), /denied/);
});

test('Mac 安装包链接和通用包的版本一致，云端在只读映像上验证成品', () => {
  const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
  const {version} = JSON.parse(read('../package.json'));
  assert.ok(read('../../README.md').includes('/releases/download/v' + version + '/SpiderGEO-' + version + '-universal.dmg'));
  const workflow = read('../../.github/workflows/desktop.yml');
  assert.match(workflow, /hdiutil attach -readonly/);
  assert.ok(workflow.includes('lipo "$bundle/Contents/MacOS/SpiderGEO" -verify_arch x86_64 arm64'));
  assert.doesNotMatch(workflow, /secrets[.]|contents: write|codesign --force/);
});

test('发布检查拒绝附带的资料、私钥、预置题库和嵌入式令牌', () => {
  const { checkArchive } = require('../scripts/checkArchive.cjs');
  const files = ['electron/main.js', 'dist/index.html', 'dist/assets/app.js', 'package.json'];
  const seen = [];
  checkArchive(files.map(f => '/' + f), file => { seen.push(file); return '--xy-minimap-mask-background-color-default'; });
  assert.deepEqual(seen, files.map(f => require('node:path').normalize(f)));
  for (const bad of ['dist/knowledge-base/a.txt', 'dist/a.pfx', 'dist/aCustomQuestions.mjs', 'data.json', 'electron/.env']) {
    assert.throws(() => checkArchive([...files,bad], () => ''), /非发布文件/);
  }
  assert.throws(() => checkArchive(files, () => 'sk-' + 'a'.repeat(32)), /疑似密钥/);
});
