'use strict';

async function requestJson(baseUrl, pathname, options = {}) {
  const url = new URL(pathname, baseUrl).toString();
  const res = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(30000), headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = {}; }
  if (!res.ok) throw new Error(`ComfyUI ${res.status}: ${String(body.error || body.message || text).slice(0, 240)}`);
  return body;
}

function normalizeOutputs(history) {
  const outputs = [];
  for (const node of Object.values(history?.outputs || {})) {
    for (const image of node.images || []) outputs.push({ type: 'image', ...image });
    for (const video of node.gifs || []) outputs.push({ type: 'video', ...video });
  }
  return outputs;
}

async function attachComfyReference({ baseUrl, prompt, referenceImage, referenceImages = [], fetchImpl = fetch }) {
  const references = Array.isArray(referenceImages) && referenceImages.length ? referenceImages.filter(Boolean) : (referenceImage ? [referenceImage] : []);
  if (!references.length) return prompt;
  const root = new URL(baseUrl || 'http://127.0.0.1:8188');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname)) throw new Error('ComfyUI 只允许连接本机地址');
  const graph = structuredClone(prompt);
  const imageNodes = Object.values(graph).filter(node => node?.class_type === 'LoadImage' && typeof node.inputs?.image === 'string');
  const markedNodes = imageNodes.filter(node => /\{\{?reference_image\}?\}/.test(node.inputs.image));
  const targets = markedNodes.length ? markedNodes : imageNodes;
  if (!targets.length) throw new Error('参考图需要 ComfyUI 工作流包含 LoadImage 图片输入节点');
  if (!markedNodes.length && targets.length > 1 && references.length === 1) throw new Error('工作流包含多个图片输入，请将目标 LoadImage 的 image 设置为 {reference_image}');
  if (references.length > targets.length) throw new Error(`工作流只有 ${targets.length} 个图片输入，无法接收 ${references.length} 张参考图`);
  for (let index = 0; index < references.length; index++) {
    const match = String(references[index]).match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/);
    if (!match) throw new Error('参考图数据无效，需要 PNG、JPEG 或 WebP 图片');
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('参考图为空或超过 20MB');
    const extension = match[1] === 'image/jpeg' ? 'jpg' : match[1].slice(6);
    const form = new FormData();
    form.append('image', new Blob([bytes], { type: match[1] }), `spider-reference-${index + 1}.${extension}`);
    form.append('type', 'input');
    form.append('overwrite', 'false');
    const response = await fetchImpl(new URL('/upload/image', root), {
      method: 'POST', body: form, signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`ComfyUI 参考图上传失败 ${response.status}`);
    const uploaded = await response.json();
    if (!uploaded?.name || typeof uploaded.name !== 'string') throw new Error('ComfyUI 上传响应缺少图片名称');
    const imagePath = [uploaded.subfolder, uploaded.name].filter(Boolean).join('/');
    const assignedTargets = references.length === 1 ? targets : [targets[index]];
    for (const target of assignedTargets) target.inputs.image = imagePath;
  }
  return graph;
}

async function runComfyWorkflow({ baseUrl = 'http://127.0.0.1:8188', prompt, clientId = `spider-${Date.now()}`, timeoutMs = 300000 }) {
  const root = new URL(baseUrl); if (!['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname)) throw new Error('ComfyUI 只允许连接本机地址');
  const queued = await requestJson(root, '/prompt', { method: 'POST', body: JSON.stringify({ prompt, client_id: clientId }) });
  if (!queued.prompt_id) throw new Error('ComfyUI 未返回 prompt_id');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const history = await requestJson(root, `/history/${encodeURIComponent(queued.prompt_id)}`);
    const item = history[queued.prompt_id];
    if (item) return { promptId: queued.prompt_id, outputs: normalizeOutputs(item) };
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('ComfyUI 任务超时');
}

module.exports = { requestJson, normalizeOutputs, runComfyWorkflow, attachComfyReference };
