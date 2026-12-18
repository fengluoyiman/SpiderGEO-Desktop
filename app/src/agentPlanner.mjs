import { MAX_IMAGE_COUNT } from './imageTasks.mjs';

const MAX_ACTIONS = 24;
const MAX_TEXT = 6000;

export const AGENT_NODE_TYPES = new Set(['gen', 'img', 'text', 'link']);
export const AGENT_ACTION_TYPES = new Set(['create_node', 'connect', 'run', 'save']);

function clip(value, max = MAX_TEXT) {
  return String(value || '').trim().slice(0, max);
}

function stripCodeFence(value) {
  const text = String(value || '').trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : text).trim();
}

function safeId(value, fallback) {
  const id = clip(value, 80).replace(/[^\w\-:.]/g, '-');
  return id || fallback;
}

export function buildAgentPlannerPrompt({ goal, brand, references = [], profiles = [] } = {}) {
  const referenceText = (Array.isArray(references) ? references : [])
    .slice(0, 30)
    .map(item => `${item.id} | ${item.type} | ${item.label} | ${item.preview || '暂无内容'}`)
    .join('\n') || '（当前工作流没有可复用的节点）';
  const profileText = (Array.isArray(profiles) ? profiles : [])
    .filter(item => item?.scope === 'text' || !item?.scope)
    .slice(0, 20)
    .map(item => `${item.id} | ${item.name} | ${item.description || ''}`)
    .join('\n') || '（按用户任务自由创作）';
  const kbNames = (brand?.kb || []).map(item => item?.name).filter(Boolean).slice(0, 30).join('、') || '（品牌知识库为空）';
  return `你是“蜘蛛GEO”的工作流 Agent。你要把用户的一句话转换成可执行的工作流计划，然后由桌面应用自动创建节点、连接节点、运行生成任务并保存文章。你不能输出代码，不能删除节点，不能执行任意命令。

只输出一个合法 JSON 对象，不要 Markdown 代码围栏，不要解释文字。JSON 格式必须是：
{
  "summary": "用一句中文说明准备做什么",
  "actions": [
    {"type":"create_node","key":"article","nodeType":"gen","data":{"topic":"","requirement":"","words":800,"count":1,"format":"Markdown","profileId":""}},
    {"type":"create_node","key":"image","nodeType":"img","data":{"prompt":"","ratio":"1:1","count":1}},
    {"type":"connect","from":"article","to":"image"},
    {"type":"run","target":"article"},
    {"type":"run","target":"image"},
    {"type":"save","target":"article"}
  ]
}

规则：
1. 只允许动作类型 create_node、connect、run、save；最多 ${MAX_ACTIONS} 个动作。
2. create_node 的 nodeType 只能是 gen、img、text、link。key 必须是简短英文标识。
3. gen 用于文本内容创作，必须包含 topic、requirement、words、count、format。根据用户平台、文体和风格选择可用的 profileId。
4. img 用于配图，必须包含 prompt、ratio、count；ratio 只能是 1:1、16:9、9:16、3:4。
5. 如果用户要求“文章+配图”，创建 article 和 image，连接 article 到 image；先运行 article，再运行 image。
6. 如果用户要求批量生成，使用 count 表示数量；文章 count 最大 5，图片 count 最大 4。
7. 如果用户要求引用品牌资料，不要把品牌事实写进 node data；生成节点会自动使用当前品牌知识库。可以创建一个 kb 连接吗？不需要，应用会自动使用品牌知识库。
8. 只有用户明确要求链接资料时才创建 link 节点；link 的 data.url 必须是用户提供的 http(s) URL，并在连接到 gen 后运行 link。
9. 只有用户明确提供了原稿或素材时才创建 text 节点，并把原文放入 data.content。
10. 不要创建 kb 节点，不要使用不存在的节点 ID；connect 的 from/to 可以是本计划中的 key，也可以是下面“现有节点”列表中的真实 ID。
11. run 必须放在相关 create_node/connect 之后；image 的 run 必须放在 article 的 run 之后。
12. 没有明确要求时，创建 1 组内容，800 字和 Markdown 作为备用参数，使用 profile-text-flexible。用户指定的平台、文体、篇幅和风格优先。抖音图文可选择 profile-text-douyin。
13. 用户目标中的具体要求放进 requirement，不能丢失。summary 要简短，不要声称已经完成。

当前品牌：${clip(brand?.name, 120) || '未命名品牌'}
当前品牌知识库条目：${kbNames}
可用内容生成方案：
${profileText}
现有工作流节点（只能引用这里出现的 ID）：
${referenceText}

用户目标：
${clip(goal, MAX_TEXT)}`;
}

function normalizeData(nodeType, data) {
  const input = data && typeof data === 'object' ? data : {};
  if (nodeType === 'gen') return {
    topic: clip(input.topic, 300),
    requirement: clip(input.requirement, 4000),
    words: Math.max(100, Math.min(5000, Number(input.words) || 800)),
    count: Math.max(1, Math.min(5, Number(input.count) || 1)),
    format: ['Markdown', '纯文本', '带 FAQ 小节'].includes(input.format) ? input.format : 'Markdown',
    profileId: clip(input.profileId, 120),
  };
  if (nodeType === 'img') return {
    prompt: clip(input.prompt, 2000),
    ratio: ['1:1', '16:9', '9:16', '3:4'].includes(input.ratio) ? input.ratio : '1:1',
    count: Math.max(1, Math.min(MAX_IMAGE_COUNT, Number(input.count) || 1)),
    presetId: clip(input.presetId, 120),
  };
  if (nodeType === 'text') return { content: clip(input.content, MAX_TEXT) };
  return { url: clip(input.url, 2000) };
}

export function normalizeAgentPlan(value) {
  if (!value || typeof value !== 'object') throw new Error('Agent 返回的计划不是对象');
  const rawActions = Array.isArray(value.actions) ? value.actions : [];
  if (!rawActions.length) throw new Error('Agent 没有生成可执行动作');
  if (rawActions.length > MAX_ACTIONS) throw new Error(`Agent 计划动作过多（最多 ${MAX_ACTIONS} 个）`);
  const keys = new Set();
  const actions = rawActions.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || !AGENT_ACTION_TYPES.has(raw.type)) throw new Error(`第 ${index + 1} 个动作类型不受支持`);
    const action = { type: raw.type };
    if (raw.type === 'create_node') {
      if (!AGENT_NODE_TYPES.has(raw.nodeType)) throw new Error(`第 ${index + 1} 个节点类型不受支持`);
      const key = safeId(raw.key, `node-${index + 1}`);
      if (keys.has(key)) throw new Error(`Agent 计划包含重复节点标识：${key}`);
      keys.add(key);
      action.key = key;
      action.nodeType = raw.nodeType;
      action.data = normalizeData(raw.nodeType, raw.data);
    } else if (raw.type === 'connect') {
      action.from = safeId(raw.from, '');
      action.to = safeId(raw.to, '');
      if (!action.from || !action.to) throw new Error(`第 ${index + 1} 个连接动作缺少端点`);
    } else if (raw.type === 'run' || raw.type === 'save') {
      action.target = safeId(raw.target, '');
      if (!action.target) throw new Error(`第 ${index + 1} 个动作缺少目标`);
    }
    return action;
  });
  return { summary: clip(value.summary, 500) || '已生成工作流执行计划', actions };
}

export function parseAgentPlan(raw) {
  let parsed;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch {
    throw new Error('Agent 返回的计划不是有效 JSON');
  }
  return normalizeAgentPlan(parsed);
}

export function validateAgentPlan(plan, { existingNodes = [] } = {}) {
  const known = new Map((Array.isArray(existingNodes) ? existingNodes : [])
    .filter(node => node?.id)
    .map(node => [node.id, { type: node.type, data: node.data || {} }]));
  const seenEdges = new Set();
  for (const action of plan?.actions || []) {
    if (action.type === 'create_node') {
      if (known.has(action.key)) throw new Error(`计划节点标识与现有节点冲突：${action.key}`);
      if (action.nodeType === 'link' && action.data.url && !/^https?:\/\//i.test(action.data.url)) {
        throw new Error('链接节点只允许使用 http(s) 地址');
      }
      known.set(action.key, { type: action.nodeType, data: action.data });
      continue;
    }
    if (action.type === 'connect') {
      if (!known.has(action.from) || !known.has(action.to)) throw new Error(`连接引用了不存在的节点：${action.from} → ${action.to}`);
      if (action.from === action.to) throw new Error('节点不能连接自身');
      const edgeKey = `${action.from}\u0000${action.to}`;
      if (seenEdges.has(edgeKey)) throw new Error(`计划包含重复连线：${action.from} → ${action.to}`);
      seenEdges.add(edgeKey);
      continue;
    }
    const target = known.get(action.target);
    if (!target) throw new Error(`动作引用了不存在的节点：${action.target}`);
    if (action.type === 'run') {
      if (target.type === 'text') throw new Error('文本素材节点不能直接执行');
      if (target.type === 'link' && !/^https?:\/\//i.test(String(target.data?.url || ''))) {
        throw new Error('链接节点缺少有效的 http(s) 地址');
      }
    }
  }
  return plan;
}

export function describeAgentAction(action) {
  if (!action) return '未知动作';
  if (action.type === 'create_node') return `创建${({ gen: '文章生成', img: '图片生成', text: '文本素材', link: '链接提取' })[action.nodeType] || '节点'}节点`;
  if (action.type === 'connect') return `连接 ${action.from} → ${action.to}`;
  if (action.type === 'run') return `执行 ${action.target}`;
  if (action.type === 'save') return `保存 ${action.target}`;
  return action.type;
}

export function summarizeAgentPlan(plan) {
  return (plan?.actions || []).map(describeAgentAction).join('、');
}
