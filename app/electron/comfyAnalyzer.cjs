'use strict';

const NEGATIVE_RE = /negative|反向|负面|否定/i;
const RESOLUTION_RE = /resolution|分辨率|width|height/i;
const PROMPT_RE = /string|multiline|prompt|text|文本|字符串/i;
const PROMPT_FIELD_RE = /^(?:text|prompt|value|string)(?:_[\w]+)?$|^positive(?:_prompt)?$|^t5xxl$|^clip_[lg]$/i;
const PROMPT_PLACEHOLDER_RE = /\{\{prompt\}\}|\{prompt\}/g;
const IMAGE_RE = /loadimage|加载图|imageinput|图片输入/i;
const OUTPUT_RE = /saveimage|保存图|videocombine|video|输出/i;

function labelOf(node) {
  return String(node?.class_type || node?.type || node?.title || '').trim();
}

function promptField(inputs) {
  const strings = Object.keys(inputs).filter(key => typeof inputs[key] === 'string' && !NEGATIVE_RE.test(key));
  return strings.find(key => /\{\{prompt\}\}|\{prompt\}/.test(inputs[key]))
    || strings.find(key => /^(?:text|prompt|positive|positive_prompt)$/i.test(key))
    || strings.find(key => PROMPT_FIELD_RE.test(key));
}

function analyzeWorkflow(workflow) {
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) throw new Error('Workflow 必须是 API Format JSON 对象');
  const entries = Object.entries(workflow);
  const positive = new Set();
  const negative = new Set();
  for (const [, node] of entries) {
    for (const [key, ids] of [['positive', positive], ['negative', negative]]) {
      const link = node?.inputs?.[key];
      if (Array.isArray(link) && link.length === 2 && Object.hasOwn(workflow, link[0])) ids.add(String(link[0]));
    }
  }
  const prompts = [], resolutions = [], images = [], outputs = [];
  for (const [id, node] of entries) {
    const label = labelOf(node);
    const inputs = node?.inputs && typeof node.inputs === 'object' ? node.inputs : {};
    const keys = Object.keys(inputs);
    const key = promptField(inputs);
    if (key && !negative.has(id) && !NEGATIVE_RE.test(`${label} ${node?._meta?.title || node?.title || ''}`)) {
      const score = positive.has(id) ? 150 : /cliptextencode/i.test(label) ? 100 : PROMPT_RE.test(label) ? 80 : 0;
      if (score) prompts.push({ id, label, field: key, preview: inputs[key].slice(0, 120), score });
    }
    if (RESOLUTION_RE.test(label) || (keys.includes('width') && keys.includes('height'))) resolutions.push({ id, label, fields: keys.filter(k => /width|height|ratio|megapixel/i.test(k)) });
    if (IMAGE_RE.test(label)) images.push({ id, label, field: keys.find(k => /image|filename/i.test(k)) || 'image' });
    if (OUTPUT_RE.test(label) || keys.some(k => /filename_prefix/i.test(k))) outputs.push({ id, label });
  }
  prompts.sort((a, b) => b.score - a.score);
  return { promptNodes: prompts, selectedPrompt: prompts[0] || null, resolutionNodes: resolutions, imageNodes: images, outputNodes: outputs };
}

function injectPrompt(workflow, analysis, prompt, selectedId) {
  const graph = structuredClone(workflow);
  const selected = selectedId ? analysis.promptNodes.find(node => node.id === String(selectedId)) : analysis.selectedPrompt;
  if (!selected || typeof graph[selected.id]?.inputs?.[selected.field] !== 'string') {
    throw new Error(selectedId ? `节点 #${selectedId} 不是可写入的正向提示词节点，请检查 ComfyUI 设置` : '未找到可写入的正向提示词节点');
  }
  const { id, field } = selected;
  const value = graph[id].inputs[field];
  const instruction = String(prompt || '').trim();
  graph[id].inputs[field] = /\{\{prompt\}\}|\{prompt\}/.test(value) ? value.replace(PROMPT_PLACEHOLDER_RE, () => instruction) : instruction;
  return { workflow: graph, nodeId: id, field };
}

module.exports = { analyzeWorkflow, injectPrompt };
