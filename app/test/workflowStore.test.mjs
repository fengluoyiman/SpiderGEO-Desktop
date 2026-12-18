import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultStore, migrateWorkflow, newBrand, seedWorkflow } from '../src/seed.js';
import { initializeWorkflows, editWorkflow, appendResult } from '../src/workflowStore.mjs';
import { workflowSignature } from '../src/workflowSignature.mjs';

test('旧品牌补齐默认画布，并保留原来的节点', () => {
  const s = defaultStore();
  const b = newBrand('b');
  s.brands.push(b);
  s.workflows[b.id] = seedWorkflow();
  s.workflowLists[b.id] = [];
  const fixed = initializeWorkflows(s);
  assert.equal(fixed.workflowLists[b.id].length, 1);
  assert.equal(fixed.activeWorkflow[b.id], 'wf-default');
  assert.equal(fixed.workflowLists[b.id][0].nodes, s.workflows[b.id].nodes);
});

test('同名画布与不同品牌隔离，删除目标后丢弃迟到的结果', () => {
  const s = defaultStore();
  const a = s.activeBrand, b = newBrand('b');
  s.brands.push(b);
  const first = s.workflowLists[a][0];
  s.workflowLists[a].push({ ...seedWorkflow(), id: 'other' });
  s.activeWorkflow[a] = 'other';
  s.activeBrand = b.id;
  const store = initializeWorkflows(s);
  const add = graph => appendResult(graph, { id: 'result' }, { source: first.nodes[0].id, target: 'result' });
  const next = editWorkflow(store, a, first.id, add);
  assert.equal(next.workflowLists[a][0].nodes.at(-1).id, 'result');
  assert.equal(next.workflowLists[a][0].edges.at(-1).target, 'result');
  assert.deepEqual(next.workflows, store.workflows);
  assert.equal(editWorkflow(next, b.id, first.id, add), next);
  assert.equal(editWorkflow(next, a, 'deleted', add), next);
  assert.equal(editWorkflow(next, 'deleted', first.id, add), next);
});

test('画布变更同时同步旧版工作流并保留精写开关', () => {
  const s = defaultStore(), id = s.activeBrand;
  const original = s.workflows[id];
  const sig = data => workflowSignature([{ id: 'x', type: 'gen', data }], []);
  for (const data of [{ genMode: 'fast' }, { autoRefine: false }]) assert.notEqual(sig({}), sig(data));
  const next = editWorkflow(s, id, 'wf-default', w => ({ ...w, nodes: w.nodes.map(n => ({
    ...n, position: { x: 9, y: 8 }, data: { ...n.data, autoRefine: false },
  })) }));
  assert.equal(next.workflows[id].nodes, next.workflowLists[id][0].nodes);
  assert.equal(next.workflows[id].nodes[0].data.autoRefine, false);
  assert.notDeepEqual(next.workflows[id].nodes[0].position, original.nodes[0].position);
});

test('重启后可以重试中断的任务，保留已有内容', () => {
  const nodes = ['running', 'extracting'].map(state => ({ type: 'gen', data: { state, result: '草稿' } }));
  const result = migrateWorkflow({ nodes });
  for (const item of result.nodes) {
    assert.equal(item.data.state, 'error');
    assert.equal(item.data.result, '草稿');
  }
});
