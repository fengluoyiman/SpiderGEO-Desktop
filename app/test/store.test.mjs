import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../electron/store.cjs';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'spider-store-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'data.json');
  return { dir, file, ...createStore(file) };
}

test('并发保存按顺序执行，主文件损坏时读取上一版并留存原件', async t => {
  const { dir, file, loadStore, persistStore } = setup(t);
  assert.equal(loadStore(), null);
  const old = { brands: [{ id: 'a' }] }, latest = { brands: [{ id: 'b' }] };
  await Promise.all([persistStore(old), persistStore(latest)]);
  assert.deepEqual(loadStore(), latest);
  writeFileSync(file, '{');
  assert.deepEqual(loadStore(), old);
  await persistStore(latest);
  assert.deepEqual(loadStore(), latest);
  assert.ok(readdirSync(dir).some(name => name.startsWith('data.json.corrupt-')));
  assert.deepEqual(JSON.parse(readFileSync(file + '.bak', 'utf8')), old);
});

test('主文件和备份都损坏时阻止自动覆盖', async t => {
  const { file, loadStore, persistStore } = setup(t);
  writeFileSync(file, '{}');
  writeFileSync(file + '.bak', '{');
  assert.throws(loadStore, /备份/);
  await assert.rejects(persistStore({ brands: [{ id: 'new' }] }), /备份/);
  assert.equal(readFileSync(file, 'utf8'), '{}');
});

test('明文密钥不能写入主文件或备份', async t => {
  const { dir, persistStore } = setup(t);
  const sample = 'dummy';
  for (const settings of [{ llm: { apiKey: sample } }, { llms: [{ apiKey: sample }] },
    { image: { apiKey: sample } }, { image: { localApiKey: sample } }]) {
    await assert.rejects(persistStore({ brands: [{ id: 'a' }], settings }), /未加密/);
  }
  assert.deepEqual(readdirSync(dir), []);
});
