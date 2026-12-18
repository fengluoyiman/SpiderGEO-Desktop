import { kbText } from './prompts.mjs';

const NODE_LABELS = {
  kb: '知识库', text: '文本', link: '链接', gen: '生成结果',
  'text-result': '文本结果', img: '图片节点', structure: '结构分析', detect: '巡检结果',
  'detect-result': '巡检报告', 'image-structure': '图片结构分析',
};

export function collectConnectedNodes(nodes, edges, targetId) {
  const byId = new Map((Array.isArray(nodes) ? nodes : []).filter(Boolean).map(node => [node.id, node]));
  const seen = new Set();
  const connected = [];
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (edge?.target !== targetId || seen.has(edge.source)) continue;
    const source = byId.get(edge.source);
    if (!source) continue;
    seen.add(source.id);
    connected.push(source);
  }
  return connected;
}

export function buildNodeInput(node, brand) {
  if (!node?.id || !node.type) return null;
  let content = '';
  let role = '参考素材';
  if (node.type === 'kb') {
    content = kbText(brand);
    role = '品牌事实信源';
  } else if (node.type === 'text') {
    content = node.data?.content || '';
    role = '用户提供的文本原稿或参考素材';
  } else if (node.type === 'link') {
    content = node.data?.content || '';
    role = '链接正文与行业资料';
  } else if (node.type === 'text-result' || node.type === 'detect-result') {
    content = node.data?.content || '';
    role = node.type === 'text-result' ? '上游生成文本' : '巡检报告';
  } else if (node.type === 'gen') {
    content = node.data?.result || '';
    role = '上游生成文本';
  } else if (node.type === 'structure' || node.type === 'image-structure') {
    content = node.data?.result || '';
    role = node.type === 'structure' ? '内容结构分析' : '图片结构分析';
  } else if (node.type === 'detect') {
    content = node.data?.report || '';
    role = '巡检报告';
  } else if (node.type === 'img') {
    content = node.data?.prompt || ((node.data?.imageSources?.length || node.data?.assetPath || node.data?.referencePath) ? '已连接图片文件作为视觉输入。' : '');
    role = node.data?.assetRole === 'material' ? '图片生成素材' : '视觉参考图片';
  }
  const value = String(content || '').trim();
  if (!value) return null;
  const label = node.data?.label || NODE_LABELS[node.type] || node.type;
  return { id: node.id, source: `${label}（${node.id}）`, role, content: value };
}

export function summarizeNodeInputs(inputs) {
  const list = (Array.isArray(inputs) ? inputs : []).filter(item => item?.content?.trim());
  if (!list.length) return '未连接可用的上游文本内容';
  return `本次将使用 ${list.length} 个上游输入：${list.map(item => `${item.source} ${item.content.length.toLocaleString()} 字`).join('、')}`;
}

export function uniqueInputs(inputs) {
  const seen = new Set();
  return (Array.isArray(inputs) ? inputs : []).filter(item => {
    const content = String(item?.content || '').trim();
    if (!content) return false;
    const key = `${item.id || ''}\u0000${content}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildNodeMention(node) {
  const label = String(node.label || node.type || node.id).replace(/[\[\]\r\n]/g, ' ');
  const encodedId = encodeURIComponent(node.id).replaceAll('(', '%28').replaceAll(')', '%29');
  return `@[${label}](${encodedId})`;
}

/** 新引用保存节点 ID。旧版 @名称继续解析，重名时明确要求重新选择。 */
export function resolveNodeReferences({ requirement = '', references = [], nodes = [], brand, targetId } = {}) {
  const ids = [];
  const remaining = String(requirement).replace(/@\[[^\]\r\n]*\]\(([^)\r\n]*)\)/g, (_match, encodedId) => {
    try {
      ids.push(decodeURIComponent(encodedId));
    } catch {
      throw new Error('节点引用格式无效，请重新选择 @ 引用');
    }
    return ' ';
  });
  for (const match of remaining.matchAll(/(?:^|[\s，。；;、（(])@([^@\s，。；;、（）()[\]]+)/g)) {
    const name = match[1];
    const matches = references.filter(item => item.id === name || item.label === name);
    const matchesById = [...new Set(matches.map(item => item.id))];
    if (matchesById.length > 1) throw new Error(`引用“${name}”对应多个节点，请重新选择 @ 引用`);
    if (matchesById.length === 1) ids.push(matchesById[0]);
  }
  const byId = new Map(nodes.filter(Boolean).map(node => [node.id, node]));
  return uniqueInputs([...new Set(ids)].map(id => {
    if (id === targetId) throw new Error('当前生成节点无法引用自身，请选择上游素材');
    const node = byId.get(id);
    if (!node) throw new Error(`引用的节点 ${id} 已不存在，请重新选择 @ 引用`);
    const input = buildNodeInput(node, brand);
    if (!input) throw new Error(`引用的节点“${node.data?.label || id}”暂无可用内容，请先填写或运行该节点`);
    return input;
  }));
}
