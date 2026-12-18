import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createSSEParser } = require('../electron/sse.js');

test('SSE 解析：单 chunk 单行', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  p.feed('data: {"choices":[{"delta":{"content":"你"}}]}\n\n');
  assert.deepEqual(out, ['你']);
});

test('SSE 解析：一行跨 chunk 断开仍能拼回', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  const line = 'data: {"choices":[{"delta":{"content":"AB"}}]}\n';
  p.feed(line.slice(0, 10));   // 断在中间
  p.feed(line.slice(10));      // 后半段
  p.feed('data: [DONE]\n');
  assert.deepEqual(out, ['AB']);
});

test('SSE 解析：多行合并 chunk', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  p.feed('data: {"choices":[{"delta":{"content":"A"}}]}\ndata: {"choices":[{"delta":{"content":"B"}}]}\n');
  assert.deepEqual(out, ['A', 'B']);
});

test('SSE 解析：忽略非 data 行与坏 JSON', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  p.feed(': keep-alive\n');
  p.feed('event: message\n');
  p.feed('data: not-json\n');
  p.feed('data: {"choices":[{"delta":{"content":"ok"}}]}\n');
  assert.deepEqual(out, ['ok']);
});

test('SSE 解析：message.content 兜底（部分网关首帧）', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  p.feed('data: {"choices":[{"message":{"content":"hello"}}]}\n');
  assert.deepEqual(out, ['hello']);
});

test('SSE 解析：DONE 后停止', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  p.feed('data: [DONE]\n');
  p.feed('data: {"choices":[{"delta":{"content":"X"}}]}\n');
  assert.deepEqual(out, []);
});

test('SSE 解析：末尾无换行符的最后一帧经 flush 可完整吐出', () => {
  const out = [];
  const p = createSSEParser(d => out.push(d));
  p.feed('data: {"choices":[{"delta":{"content":"前半句"}}]}\ndata: {"choices":[{"delta":{"content":"尾句"}}]}');
  assert.deepEqual(out, ['前半句']);
  p.flush();
  assert.deepEqual(out, ['前半句', '尾句']);
});
