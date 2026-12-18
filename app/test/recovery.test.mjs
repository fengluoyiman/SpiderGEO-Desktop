import test from 'node:test';
import assert from 'node:assert/strict';
import { createSSEParser } from '../electron/sse.js';
import { buildResumeState, createMonitorMerger, mergeMonitorResults } from '../src/monitorResume.mjs';
import { selectRelevantKb } from '../src/prompts.mjs';
import { articleTargetWords } from '../src/articlePipeline.mjs';

const ok = { question: '问题', platform: 'doubao', answer: { text: '完成' } };
const fail = { ...ok, error: 'timeout' };
const state = (items, rounds) => buildResumeState({
  platforms: ['doubao'], questions: ['问题'], rounds, existingResults: items,
});

test('20 轮任务完成 10 轮后仍需补采 10 轮', () => {
  const resume = state(Array(10).fill(ok), 20);
  assert.equal(resume.pendingCount, 10);
  assert.equal(resume.completionRate, 50);
  assert.equal(resume.platformQuestionsMap.doubao.length, 10);
});

test('同次采集逐轮保留，续跑仅替换开始时已存在的失败项', () => {
  for (const batch of [[fail, ok], [ok, fail], [fail, fail]]) {
    const items = mergeMonitorResults([], batch);
    assert.deepEqual(items, batch);
    assert.equal(state(items, 2).unattemptedCount, 0);
    const live = createMonitorMerger([fail, ok]);
    batch.forEach(live.append);
    assert.deepEqual(live.items, [batch[0], ok, batch[1]]);
    assert.deepEqual(live.items, mergeMonitorResults([fail, ok], batch));
  }
});

test('超长单段也按预算筛选，优先提取尾部的相关事实', () => {
  const brand = { kb: [{ name: '说明书', content: '甲'.repeat(20000) + ' RO600G 净水 4000L' }] };
  const selection = selectRelevantKb(brand, 'RO600G 净水');
  assert.ok(selection.text.length <= 4800);
  assert.equal(selection.truncated, true);
  assert.match(selection.text, /4000L/);
  assert.ok(selectRelevantKb(brand, '', { maxChars: 30 }).text.length <= 30);
});

test('多篇正文编辑后仍按实际篇数核算目标字数', () => {
  assert.equal(articleTargetWords('=== 第 1 篇 ===\n正文\n=== 第 2 篇 ===\n正文', 800), 1600);
  assert.equal(articleTargetWords('普通正文', 800), 800);
});

test('SSE 接受正常停止和无尾换行的 DONE，拒绝限长、错误及意外断流', () => {
  const run = tail => {
    const parser = createSSEParser(() => {});
    parser.feed('data: {"choices":[{"delta":{"content":"内容"}}]}\n' + tail);
    parser.flush();
    parser.assertComplete();
  };
  run('data: [DONE]');
  run('data: {"choices":[{"finish_reason":"stop"}]}');
  assert.throws(() => run('data: {"choices":[{"finish_reason":"length"}]}\ndata: [DONE]'), /长度/);
  assert.throws(() => run('data: {"error":{"message":"failed"}}\ndata: [DONE]'), /中断/);
  assert.throws(() => run(''), /结束标记/);
  assert.throws(() => run('data: {"choices":\ndata: [DONE]'), /不完整/);
});
