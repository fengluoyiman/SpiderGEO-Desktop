import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultStore } from '../src/seed.js';
import { questionPresets, registerQuestionPresets, resolveQuestionPreset } from '../src/questionPresets.mjs';
import { classifyQuestionCluster } from '../src/questionClusters.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');

test('包信息、打包配置和仓库许可证一致', () => {
  const app = JSON.parse(read('../package.json'));
  const lock = JSON.parse(read('../package-lock.json'));
  assert.equal(app.license, 'GPL-3.0-only');
  assert.equal(lock.packages[''].license, app.license);
  const license = read('../../LICENSE');
  assert.match(license, /GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
  assert.match(license, /END OF TERMS AND CONDITIONS/);
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(app.build.extraResources.some(r => r.from === '../' + name));
  }
  const notices = read('../../THIRD_PARTY_NOTICES.md');
  for (const name of Object.keys(app.dependencies)) assert.ok(notices.includes(name + ' '));
});

test('首次启动不带知识库、品牌素材、个人目录和模型密钥', () => {
  const store = defaultStore();
  assert.equal(store.brands.length, 1);
  const brand = store.brands[0];
  assert.deepEqual(brand.kb, []);
  assert.deepEqual(brand.assets, []);
  assert.equal(brand.systemPrompt, '');
  assert.equal(brand.outputDir, '');
  for (const config of [store.settings.llm, ...store.settings.llms, store.settings.image]) {
    for (const [key, value] of Object.entries(config)) {
      if (/apiKey|token|secret|password/i.test(key)) assert.equal(value, '');
    }
  }
});

test('默认没有预置问题，注册本地题集后可选用并按类别归组', () => {
  assert.deepEqual(questionPresets, []);
  assert.equal(resolveQuestionPreset('absent'), undefined);
  const item = { id: 'sample', label: '示例', title: '示例', questions: ['样例测试问题？'] };
  registerQuestionPresets([item], [item]);
  assert.equal(resolveQuestionPreset('sample'), item);
  assert.equal(classifyQuestionCluster('样例测试问题').id, 'sample');
});
