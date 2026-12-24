const { app, BrowserWindow, Menu, ipcMain, net, shell, safeStorage, clipboard, nativeImage, dialog } = require('electron');
const { capturePage } = require('./capture.cjs');
const fs = require('fs');
const path = require('path');
const { createSSEParser } = require('./sse.js');
const { buildArkPayload, buildWebUiPayload, normalizeArkImages } = require('./imageProviders.cjs');
const { runComfyWorkflow, attachComfyReference } = require('./comfy.cjs');
const { analyzeWorkflow, injectPrompt } = require('./comfyAnalyzer.cjs');
const { applyImageOptions } = require('./comfyLatent.cjs');
const { releaseLocalLlmVram } = require('./gpuShare.cjs');
const { parseDocx, toBuffer, DocxParseError } = require('./docx.cjs');
const { pickLlmProfile, encryptLlmSettings } = require('./llmProfiles.cjs');
const { startSelftest } = require('./selftest.cjs');
const detectBiz = require('./detectBiz.cjs');
const { decodeFetchedHtml } = require('./urlFetcher.cjs');

const REFERENCE_IMAGE_ANALYSIS_PROMPT = `请分析这张参考图片，并严格只返回 JSON，不要 Markdown 代码块，不要解释。字段：composition（版式与构图）、style（视觉风格）、palette（配色）、typography（字体及文字排版；无文字写图片未包含可识别文字）、aspectRatio（比例 W:H）、prompt（可直接用于图片生成的中文提示词）。所有字段必须是字符串，只能依据图片本身，不得虚构品牌、文字或事实。`;
function parseReferenceAnalysis(raw) {
  const value = String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed; try { parsed = JSON.parse(value); } catch { throw new Error('视觉模型返回不是有效 JSON'); }
  const clean = key => String(parsed?.[key] ?? '').trim();
  const ratioMatch = clean('aspectRatio').match(/(\d{1,3})\s*[:：/]\s*(\d{1,3})/);
  const result = { composition: clean('composition'), style: clean('style'), palette: clean('palette'), typography: clean('typography') || '图片未包含可识别文字', aspectRatio: ratioMatch ? `${Number(ratioMatch[1])}:${Number(ratioMatch[2])}` : '', prompt: clean('prompt') };
  if (!result.composition || !result.style || !result.palette || !result.prompt) throw new Error('视觉分析结果缺少构图、风格、配色或可用提示词');
  return result;
}

const IS_SELFTEST = process.argv.includes('--selftest');
const selftest = IS_SELFTEST ? startSelftest(app) : null;

const { getAppDataDir, toFileUrl } = require('./platformPaths.cjs');
if (!IS_SELFTEST) {
  const dir = getAppDataDir({ homeDir: app.getPath('home') });
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

// safeStorage 使用系统密钥存储。不同系统的密文不能直接互换。
function encKey(plain) {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(plain).toString('base64');
  } catch {}
  return '';
}
function decKey(enc) {
  if (!enc) return '';
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return ''; }
}

/* ── 存储层（JSON 文件，MVP 不引入原生数据库依赖） ── */
const storePath = () => path.join(app.getPath('userData'), 'data.json');
const artifactsDir = () => {
  const configured = loadStore()?.settings?.ui?.outputDir;
  return configured && path.isAbsolute(configured) ? configured : path.join(app.getPath('userData'), 'artifacts');
};
function ensureOutputDir(dir) {
  const resolved = path.resolve(String(dir || ''));
  if (!path.isAbsolute(resolved)) throw new Error('保存目录必须是绝对路径');
  fs.mkdirSync(resolved, { recursive: true });
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) throw new Error('保存路径不是文件夹');
  fs.accessSync(resolved, fs.constants.W_OK);
  return resolved;
}

const { loadStore, persistStore } = require('./store.cjs').createStore(storePath());

/* ── GPU/子进程诊断：崩溃与异常写入日志（排查"使用中变卡"问题） ── */
const diagPath = () => path.join(app.getPath('userData'), 'diag.log');
function diag(msg) {
  try {
    fs.appendFileSync(diagPath(), `[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
}
app.on('child-process-gone', (_e, details) => {
  diag(`CHILD_GONE type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`);
});
app.on('render-process-gone', (_e, wc, details) => {
  diag(`RENDERER_GONE reason=${details.reason} exitCode=${details.exitCode}`);
});

/* ── 产物输出 ── */
function safeName(s) {
  return String(s || '未命名').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
}
function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function brandOutputRoot(brandDir) {
  const raw = String(brandDir || '').trim();
  if (raw && path.isAbsolute(raw)) return ensureOutputDir(raw);
  const dir = path.join(artifactsDir(), safeName(raw || '默认'));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function imageDir(brandDir) {
  const dir = path.join(brandOutputRoot(brandDir), 'images');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function allowedOutputRoots() {
  const store = loadStore() || {};
  return [artifactsDir(), ...(store.brands || []).map(brand => brand.outputDir).filter(dir => dir && path.isAbsolute(dir))];
}
function isInsideOutputRoot(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  return allowedOutputRoots().some(root => {
    const base = path.resolve(root);
    return resolved === base || resolved.startsWith(base + path.sep);
  });
}
function imageExt(contentType = '') {
  return ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm' })[contentType.split(';')[0].toLowerCase()] || 'png';
}
async function saveImageBytes(brandDir, name, bytes, contentType) {
  const file = path.join(imageDir(brandDir), `${stamp()}-${safeName(name)}-${Math.random().toString(36).slice(2, 7)}.${imageExt(contentType)}`);
  await fs.promises.writeFile(file, bytes);
  return file;
}
function writeOut(brandDir, name, ext, data) {
  const dir = brandOutputRoot(brandDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stamp()}-${safeName(name)}.${ext}`);
  fs.writeFileSync(file, data);
  return file;
}

/* ── 离屏渲染（导出用） ── */
async function renderOffscreen(html, width, height, render) {
  const directory = await fs.promises.mkdtemp(path.join(app.getPath('userData'), 'export-'));
  const file = path.join(directory, 'document.html');
  let win;
  try {
    await fs.promises.writeFile(file, html, 'utf8');
    win = new BrowserWindow({
      show: false,
      width: Math.max(300, Math.min(width, 2400)),
      height: Math.max(300, Math.min(height, 3400)),
      useContentSize: true,
      webPreferences: { sandbox: true, javascript: false, backgroundThrottling: false },
    });
    await win.loadFile(file);
    await new Promise(resolve => setTimeout(resolve, 350));
    return await render(win.webContents);
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    await fs.promises.unlink(file).catch(() => {});
    await fs.promises.rmdir(directory).catch(() => {});
  }
}

/* ── IPC ── */
ipcMain.handle('store:get', () => loadStore() || {});
ipcMain.handle('store:save', async (_e, data) => {
  const previous = loadStore() || {};
  if (data && data.settings) encryptLlmSettings(data.settings, previous.settings, encKey);
  const image = data && data.settings && data.settings.image;
  if (image) {
    if (image.apiKey) {
      const encrypted = encKey(image.apiKey);
      if (!encrypted) throw new Error('系统密钥加密不可用，未保存 Ark API Key');
      image.apiKeyEnc = encrypted;
    } else if (!image.apiKeyEnc) {
      image.apiKeyEnc = previous.settings?.image?.apiKeyEnc || '';
    }
    if (image.localApiKey) {
      const encrypted = encKey(image.localApiKey);
      if (!encrypted) throw new Error('系统密钥加密不可用，未保存本地 API Token');
      image.localApiKeyEnc = encrypted;
    } else if (!image.localApiKeyEnc) {
      image.localApiKeyEnc = previous.settings?.image?.localApiKeyEnc || '';
    }
    image.apiKey = '';
    image.localApiKey = '';
  }
  await persistStore(data);
  return true;
});

ipcMain.handle('llm:chat', async (_e, { messages, temperature, maxTokens, llmId }) => {
  const store = loadStore() || {};
  const { baseUrl = '', apiKeyEnc = '', model = '' } = pickLlmProfile(store.settings, llmId);
  const apiKey = decKey(apiKeyEnc);
  if (!apiKey) throw new Error('未配置 API Key：请先在「设置」中配置文本模型');
  if (!baseUrl) throw new Error('未配置模型 API 地址：请先在「设置」中完善所选模型');
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const body = { model: model || 'deepseek-chat', messages, temperature: typeof temperature === 'number' ? temperature : 0.7 };
  if (Number(maxTokens) > 0) body.max_tokens = Math.floor(Number(maxTokens));
  const res = await net.fetch(url, {
    signal: AbortSignal.timeout(180000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`模型接口 ${res.status}：${t.slice(0, 200)}`);
  }
  const json = await res.json();
  const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
  if (!content) throw new Error('模型返回内容为空');
  return content;
});

ipcMain.handle('llm:chat-stream', async (e, { messages, temperature, maxTokens, reqId, llmId }) => {
  const store = loadStore() || {};
  const { baseUrl = '', apiKeyEnc = '', model = '' } = pickLlmProfile(store.settings, llmId);
  const apiKey = decKey(apiKeyEnc);
  if (!apiKey) throw new Error('未配置 API Key：请先在「设置」中配置文本模型');
  if (!baseUrl) throw new Error('未配置模型 API 地址：请先在「设置」中完善所选模型');
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const body = {
    model: model || 'deepseek-chat', messages, stream: true,
    temperature: typeof temperature === 'number' ? temperature : 0.7,
  };
  if (Number(maxTokens) > 0) body.max_tokens = Math.floor(Number(maxTokens));
  const res = await net.fetch(url, {
    signal: AbortSignal.timeout(180000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`模型接口 ${res.status}：${t.slice(0, 200)}`);
  }
  const sender = e.sender;
  const parser = createSSEParser(delta => sender.send('llm:chunk', { reqId, delta }));
  try {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) parser.feed(tail);
    parser.flush?.();
    parser.assertComplete();
    sender.send('llm:done', { reqId });
  } catch (err) {
    sender.send('llm:error', { reqId, message: String(err && err.message || err).slice(0, 200) });
  }
  return true;
});

const { fetchSource, renderSource } = require('./sourceReader.cjs');
ipcMain.handle('source:fetch', (_e, url) => fetchSource(url));
ipcMain.handle('source:render', (_e, url) => renderSource(url));

ipcMain.handle('fetch:url', async (_e, url) => {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) throw new Error('无效链接，需以 http(s):// 开头');
  const res = await net.fetch(u, {
    signal: AbortSignal.timeout(30000),
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`请求失败 ${res.status}`);
  const contentType = res.headers.get('content-type') || '';
  const bytes = await res.arrayBuffer();
  return decodeFetchedHtml(bytes, { contentType, maxBytes: 4 * 1024 * 1024, maxChars: 3 * 1024 * 1024 });
});

ipcMain.handle('save-artifact', (_e, { brandDir, name, text }) =>
  writeOut(brandDir, name, 'md', String(text || '')));

ipcMain.handle('export-pdf', async (_e, { html, brandDir, name }) => {
  const buf = await renderOffscreen(html, 900, 1200, contents =>
    contents.printToPDF({ printBackground: true, pageSize: 'A4' }));
  return writeOut(brandDir, name, 'pdf', buf);
});

ipcMain.handle('export-image', async (_e, { pages, width, height, brandDir, name }) => {
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    const img = await renderOffscreen(pages[i], width, height, capturePage);
    if (img.isEmpty()) throw new Error(`第 ${i + 1} 页未能生成图片`);
    out.push(writeOut(brandDir, `${name}-第${i + 1}页`, 'png', img.toPNG()));
  }
  return out;
});

ipcMain.handle('open-folder', (_e, p) => { if (typeof p === 'string' && p) shell.showItemInFolder(p); });
ipcMain.handle('choose-brand-output-dir', async (_e, currentDir) => {
  const win = BrowserWindow.getFocusedWindow();
  const result = await dialog.showOpenDialog(win, { title: '选择品牌产物保存文件夹', defaultPath: typeof currentDir === 'string' && path.isAbsolute(currentDir) ? currentDir : undefined, properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths?.[0]) return null;
  return ensureOutputDir(result.filePaths[0]);
});
ipcMain.handle('docx:parse', async (_e, raw) => {
  const buf = toBuffer(raw);
  if (!buf || !buf.byteLength) throw new Error('文件内容为空');
  if (buf.byteLength > 20 * 1024 * 1024) throw new Error('docx 文件超过 20MB 限制');
  let text;
  try {
    text = parseDocx(buf);
  } catch (err) {
    throw new Error(err instanceof DocxParseError ? err.message : String(err && err.message || err).slice(0, 200));
  }
  if (!text.trim()) throw new Error('文档中未提取到文本');
  return text.slice(0, 2 * 1024 * 1024); // 输出上限 2MB，防超大文档拖累画布
});
ipcMain.handle('comfy:analyze', (_e, workflow) => analyzeWorkflow(workflow));
ipcMain.handle('comfy:inject-prompt', (_e, { workflow, prompt, nodeId }) => injectPrompt(workflow, analyzeWorkflow(workflow), prompt, nodeId));
ipcMain.handle('comfy:run', async (_e, options) => runComfyWorkflow(options || {}));
ipcMain.handle('preset:export', async (_e, { name, json }) => {
  const dir = path.join(artifactsDir(), 'presets');
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${safeName(name || 'preset')}.json`);
  await fs.promises.writeFile(file, String(json || '{}'), 'utf8');
  return file;
});
ipcMain.handle('image:save-reference', async (_e, { brandDir, name, dataUrl }) => {
  const match = String(dataUrl || '').match(/^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/s);
  if (!match) throw new Error('参考图格式无效，仅支持 PNG/JPEG/WebP');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('参考图为空或超过 10MB');
  return saveImageBytes(brandDir, name || '参考图', bytes, match[1]);
});
ipcMain.handle('image:copy-to-clipboard', async (_e, filePath) => {
  const resolved = path.resolve(String(filePath || ''));
  if (!isInsideOutputRoot(resolved)) throw new Error('无权读取此图片路径');
  const image = nativeImage.createFromPath(resolved);
  if (image.isEmpty()) throw new Error('图片读取失败');
  clipboard.writeImage(image);
  return true;
});
ipcMain.handle('image:save-as', async (_e, filePath) => {
  const resolved = path.resolve(String(filePath || ''));
  if (!isInsideOutputRoot(resolved)) throw new Error('无权读取此图片路径');
  const win = BrowserWindow.getFocusedWindow();
  const result = await dialog.showSaveDialog(win, { title: '保存图片', defaultPath: path.basename(resolved), filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
  if (result.canceled || !result.filePath) return null;
  await fs.promises.copyFile(resolved, result.filePath);
  return result.filePath;
});
ipcMain.handle('image:read-data-url', async (_e, filePath) => {
  const resolved = path.resolve(String(filePath || ''));
  if (!isInsideOutputRoot(resolved)) throw new Error('无权读取此图片路径');
  const bytes = await fs.promises.readFile(resolved);
  if (bytes.length > 20 * 1024 * 1024) throw new Error('图片超过 20MB 限制');
  const ext = path.extname(resolved).toLowerCase();
  const type = ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' })[ext] || 'image/png';
  return `data:${type};base64,${bytes.toString('base64')}`;
});
ipcMain.handle('image:analyze-reference', async (_e, { filePath, llmId }) => {
  const resolved = path.resolve(String(filePath || ''));
  if (!isInsideOutputRoot(resolved)) throw new Error('无权读取此参考图路径');
  const bytes = await fs.promises.readFile(resolved);
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('参考图为空或超过 10MB');
  const ext = path.extname(resolved).toLowerCase();
  const mime = ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png' })[ext];
  if (!mime) throw new Error('参考图格式不支持，仅支持 PNG/JPEG/WebP');
  const store = loadStore() || {};
  const llm = pickLlmProfile(store.settings, llmId);
  const apiKey = decKey(llm.apiKeyEnc || '');
  if (!apiKey) throw new Error('未配置文本模型 API Key，无法分析参考图');
  const baseUrl = String(llm.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('未配置文本模型 API 地址');
  const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
  const response = await net.fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(180000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: llm.model || 'deepseek-chat',
      temperature: 0.2,
      max_tokens: 1600,
      messages: [
        { role: 'system', content: REFERENCE_IMAGE_ANALYSIS_PROMPT },
        { role: 'user', content: [{ type: 'text', text: '请分析这张参考图，并返回要求的 JSON。' }, { type: 'image_url', image_url: { url: dataUrl } }] },
      ],
    }),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`视觉模型接口 ${response.status}：${raw.slice(0, 240)}`);
  let body; try { body = JSON.parse(raw); } catch { throw new Error('视觉模型返回不是有效 JSON'); }
  const content = body?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map(item => item?.text || '').join('') : String(content || '');
  return parseReferenceAnalysis(text);
});
ipcMain.handle('image:generate', async (_e, options) => {
  const store = loadStore() || {};
  const settings = store.settings?.image || {};
  const provider = settings.provider || 'ark';
  const count = Math.max(1, Math.min(4, Number(options?.count) || 1));
  const prompt = String(options?.prompt || '').trim();
  if (!prompt) throw new Error('请输入图片提示词');
  const headers = { 'Content-Type': 'application/json' };
  let endpoint;
  let payload;
  if (provider === 'comfy') {
    let workflow;
    try { workflow = JSON.parse(settings.comfyWorkflow || '{}'); } catch { throw new Error('ComfyUI Workflow JSON 无效'); }
    const configuredPromptNodeId = String(settings.comfyPromptNodeId || '').trim();
    const analysis = analyzeWorkflow(workflow);
    const injected = injectPrompt(workflow, analysis, prompt, configuredPromptNodeId);
    const withOptions = applyImageOptions(injected.workflow, { ratio: options?.ratio, count });
    const imageWorkflow = await attachComfyReference({
      baseUrl: settings.comfyUrl || 'http://127.0.0.1:8188',
      prompt: withOptions.workflow,
      referenceImage: options.referenceImage,
      referenceImages: options.referenceImages,
      fetchImpl: net.fetch,
    });
    if (settings.freeLlmVram !== false) await releaseLocalLlmVram({ fetchImpl: net.fetch, baseUrl: store.settings?.llm?.baseUrl });
    const run = await runComfyWorkflow({ baseUrl: settings.comfyUrl || 'http://127.0.0.1:8188', prompt: imageWorkflow });
    const results = [];
    for (const output of run.outputs || []) {
      const query = new URLSearchParams({ filename: output.filename || '', subfolder: output.subfolder || '', type: output.type || 'output' });
      const response = await net.fetch(`${new URL(settings.comfyUrl || 'http://127.0.0.1:8188').origin}/view?${query}`, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      const type = output.type === 'video' ? 'video/mp4' : (response.headers.get('content-type') || 'image/png');
      const filePath = await saveImageBytes(options.brandDir, `${options.name || 'ComfyUI输出'}-${results.length + 1}`, bytes, type);
      results.push({ path: filePath, url: toFileUrl(filePath), type: output.type });
    }
    if (!results.length) throw new Error('ComfyUI 未返回可下载输出');
    return results;
  } else if (provider === 'webui') {
    let base;
    try { base = new URL(settings.localUrl || 'http://127.0.0.1:7860'); } catch { throw new Error('本地 WebUI 地址无效'); }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('本地模型仅允许访问本机地址');
    endpoint = `${base.origin}/sdapi/v1/txt2img`;
    payload = buildWebUiPayload({ ...options, prompt });
    if (options.referenceImage || options.referenceImages?.length) {
      endpoint = `${base.origin}/sdapi/v1/img2img`;
      payload = buildWebUiPayload({ ...options, prompt, referenceImage: options.referenceImage, referenceImages: options.referenceImages });
    }
    const localApiKey = decKey(settings.localApiKeyEnc || '');
    if (localApiKey) headers.Authorization = `Bearer ${localApiKey}`;
  } else {
    const apiKey = decKey(settings.apiKeyEnc || '');
    if (!apiKey) throw new Error('未配置火山方舟 API Key，请先在设置中配置');
    endpoint = settings.arkUrl || 'https://ark.cn-beijing.volces.com/api/v3/images/generations';
    let arkEndpoint;
    try { arkEndpoint = new URL(endpoint); } catch { throw new Error('Ark API 地址无效'); }
    if (arkEndpoint.protocol !== 'https:' || !/\.volces\.com$/i.test(arkEndpoint.hostname)) throw new Error('Ark 图片接口必须使用火山方舟 HTTPS 域名');
    headers.Authorization = `Bearer ${apiKey}`;
    payload = buildArkPayload({ ...options, prompt, count, model: settings.model });
  }
  const response = await net.fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(120000) });
  const raw = await response.text();
  let body;
  try { body = JSON.parse(raw); } catch { body = {}; }
  if (!response.ok) throw new Error(`图片服务 ${response.status}：${String(body?.error?.message || body?.message || raw).slice(0, 240)}`);
  const imageItems = provider === 'webui'
    ? (body.images || []).map(data => ({ dataUrl: `data:image/png;base64,${data}` }))
    : normalizeArkImages(body);
  if (provider === 'ark' && !imageItems.length && body.task_id) throw new Error('该 Ark 端点返回异步任务；当前配置需选择支持同步 images/generations 的图像模型端点');
  if (!imageItems.length) throw new Error('图片服务未返回图片');
  const results = [];
  for (let i = 0; i < imageItems.length; i++) {
    const item = imageItems[i];
    let bytes;
    let type = 'image/png';
    if (item.dataUrl) {
      const match = item.dataUrl.match(/^data:(image\/[\w.+-]+);base64,(.+)$/s);
      if (!match) continue;
      type = match[1];
      bytes = Buffer.from(match[2], 'base64');
    } else {
      const imageResponse = await net.fetch(item.url);
      if (!imageResponse.ok) throw new Error(`下载生成图片失败：${imageResponse.status}`);
      type = imageResponse.headers.get('content-type') || type;
      bytes = Buffer.from(await imageResponse.arrayBuffer());
    }
    if (!bytes?.length || bytes.length > 20 * 1024 * 1024) throw new Error('图片为空或超过 20MB 限制');
    const filePath = await saveImageBytes(options.brandDir, `${options.name || '生成图片'}-${i + 1}`, bytes, type);
    results.push({ path: filePath, url: toFileUrl(filePath) });
  }
  return results;
});

function installMacAppMenu() {
  if (process.platform !== 'darwin' || IS_SELFTEST) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name || '蜘蛛GEO',
      submenu: [
        { role: 'about', label: '关于蜘蛛GEO' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏蜘蛛GEO' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出蜘蛛GEO' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
  ]));
}

let isQuitting = false;
app.on('before-quit', () => { isQuitting = true; });

let mainWindow;
/* ── 窗口 ── */
function createWindow() {
  const win = new BrowserWindow({
    show: !IS_SELFTEST,
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    title: '蜘蛛GEO',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.once('closed', () => { mainWindow = null; });
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false);
  if (!IS_SELFTEST) {
    let ready = false, saving = false, closed = false;
    const contents = win.webContents;
    contents.ipc.on('store:ready', () => { ready = true; });
    contents.ipc.on('store:flushed', (_event, ok) => {
      if (!saving) return;
      saving = false;
      if (!ok && dialog.showMessageBoxSync(win, {
        type: 'warning', message: '保存失败，退出会丢失尚未保存的修改。',
        buttons: ['返回应用', '仍然退出'], defaultId: 0, cancelId: 0,
      }) !== 1) { isQuitting = false; return; }
      closed = true;
      if (isQuitting && process.platform === 'darwin') app.quit();
      else win.close();
    });
    contents.on('did-start-loading', () => { ready = false; });
    win.on('close', event => {
      if (closed || !ready || contents.isCrashed()) return;
      event.preventDefault();
      if (saving) return;
      saving = true;
      contents.send('store:flush');
    });
  }
  const entry = path.join(__dirname, '..', 'dist', 'index.html');
  if (selftest) void selftest.checkWindow(win, entry);
  else void win.loadFile(entry).catch(err => diag(`LOAD_FAILED ${err.message}`));
  return win;
}

const CLI_SET_KEY = (() => {
  const i = process.argv.indexOf('--set-llm-key');
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

/* ── 检测系统（detectBiz）IPC 注册：不需要等待 ready（只用 app.getPath） ── */
detectBiz.register({ appUserDataPath: () => app.getPath('userData') });

/* CLI 配置模式：electron . --set-llm-key sk-xxx（顶层同步执行，写完即退，不开窗口） */
/* 诊断模式：electron . --diag-image（应用内解密 key 直调火山，返回响应状态，用于排查 40x） */
const CLI_DIAG_IMAGE = process.argv.includes('--diag-image');

if (IS_SELFTEST) {
  app.whenReady().then(createWindow).catch(selftest.fail);
} else if (CLI_SET_KEY) {
  /* safeStorage 需 app ready 后可用 */
  app.whenReady().then(async () => {
    try {
      const store = loadStore() || {};
      store.settings = store.settings || {};
      const llm = store.settings.llm || {};
      const baseUrl = llm.baseUrl || 'https://api.deepseek.com/v1';
      const model = llm.model || 'deepseek-chat';
      const apiKeyEnc = encKey(CLI_SET_KEY);
      store.settings.llm = { baseUrl, model, apiKeyEnc, apiKey: '' };
      /* 同步写入多模型列表的默认模型，保证设置界面可见 */
      const profiles = Array.isArray(store.settings.llms) ? store.settings.llms : [];
      const activeId = store.settings.activeLlmId || profiles[0]?.id || 'llm-default';
      const index = profiles.findIndex(profile => profile && profile.id === activeId);
      const next = { id: activeId, name: profiles[index]?.name || model, baseUrl, model, apiKey: '', apiKeyEnc };
      if (index >= 0) profiles[index] = { ...profiles[index], ...next };
      else profiles.push(next);
      store.settings.llms = profiles;
      store.settings.activeLlmId = activeId;
      await persistStore(store);
    } catch {}
    app.quit();
  });
} else if (CLI_DIAG_IMAGE) {
  /* 仅记录诊断状态，避免保存响应中的临时访问链接。 */
  app.whenReady().then(async () => {
    const out = path.join(app.getPath('userData'), 'diag-result.json');
    try {
      const store = loadStore() || {};
      const img = (store.settings && store.settings.image) || {};
      const apiKey = decKey(img.apiKeyEnc || '');
      const endpoint = img.arkUrl || 'https://ark.cn-beijing.volces.com/api/v3/images/generations';
      const model = img.model || 'doubao-seedream-3-0-t2i';
      const payload = { model, prompt: '一只橘猫，卡通风格', size: '1024x1024', response_format: 'url', watermark: false, n: 1 };
      const res = await net.fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000),
      });
      const text = await res.text();
      fs.writeFileSync(out, JSON.stringify({ status: res.status, hasKey: !!apiKey, modelUsed: model, responseLength: text.length }, null, 2));
    } catch (err) {
      fs.writeFileSync(out, JSON.stringify({ error: String(err && err.message || err) }, null, 2));
    }
    app.quit();
  });
} else {
  app.whenReady().then(() => {
    installMacAppMenu();
    createWindow();
    app.on('activate', () => { if (!mainWindow) createWindow(); });
  });
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin' || IS_SELFTEST) app.quit(); });
