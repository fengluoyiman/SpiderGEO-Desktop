import { seedWorkflow } from './seed.js';

// 旧版可能只有 workflows，或者新品牌没有任何列表项。
export function initializeWorkflows(store) {
  const workflowLists = {}, activeWorkflow = {}, workflows = {};
  for (const { id } of store.brands) {
    const saved = store.workflowLists?.[id];
    const list = saved?.length ? saved : [{
      ...(store.workflows?.[id] || seedWorkflow()), id: 'wf-default', name: '默认工作流',
    }];
    const current = list.find(w => w.id === store.activeWorkflow?.[id]) || list[0];
    workflowLists[id] = list;
    activeWorkflow[id] = current.id;
    workflows[id] = { nodes: current.nodes, edges: current.edges };
  }
  const activeBrand = store.brands.some(b => b.id === store.activeBrand) ? store.activeBrand : store.brands[0].id;
  return { ...store, activeBrand, workflowLists, activeWorkflow, workflows };
}

// 回调绑定启动时的品牌和画布。任务完成时，目标可能已被删除或切到后台。
export function editWorkflow(store, brandId, workflowId, edit) {
  const list = store?.workflowLists?.[brandId];
  const current = list?.find(w => w.id === workflowId);
  if (!current) return store;
  const next = edit(current);
  if (next === current) return store;
  const active = store.activeWorkflow[brandId] === workflowId;
  return {
    ...store,
    workflowLists: { ...store.workflowLists, [brandId]: list.map(w => w === current ? next : w) },
    workflows: active
      ? { ...store.workflows, [brandId]: { nodes: next.nodes, edges: next.edges } }
      : store.workflows,
  };
}

export function appendResult(workflow, node, edge) {
  if (!workflow.nodes.some(n => n.id === edge.source)) return workflow;
  return { ...workflow, nodes: [...workflow.nodes, node], edges: [...workflow.edges, edge] };
}
