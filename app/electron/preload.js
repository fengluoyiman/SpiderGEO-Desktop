const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('geoApi', {
  onBeforeClose: flush => {
    const handle = async () => {
      try { await flush(); ipcRenderer.send('store:flushed', true); }
      catch { ipcRenderer.send('store:flushed', false); }
    };
    ipcRenderer.on('store:flush', handle);
    ipcRenderer.send('store:ready');
    return () => ipcRenderer.removeListener('store:flush', handle);
  },
  storeGet: () => ipcRenderer.invoke('store:get'),
  storeSave: (data) => ipcRenderer.invoke('store:save', data),
  llmChat: (messages, options = {}) => ipcRenderer.invoke('llm:chat', { messages, ...options }),
  llmChatStream: (messages, handlers) => {
    const reqId = 'r' + Date.now() + Math.random().toString(36).slice(2, 6);
    const llmId = handlers?.llmId || '';
    const temperature = typeof handlers?.temperature === 'number' ? handlers.temperature : undefined;
    const maxTokens = Number(handlers?.maxTokens) > 0 ? Math.floor(Number(handlers.maxTokens)) : undefined;
    const onChunk = (_e, p) => { if (p.reqId === reqId && handlers.onChunk) handlers.onChunk(p.delta); };
    const onDone = (_e, p) => {
      if (p.reqId !== reqId) return;
      ipcRenderer.removeListener('llm:chunk', onChunk);
      ipcRenderer.removeListener('llm:done', onDone);
      ipcRenderer.removeListener('llm:error', onErr);
      if (handlers.onDone) handlers.onDone();
    };
    const onErr = (_e, p) => {
      if (p.reqId !== reqId) return;
      ipcRenderer.removeListener('llm:chunk', onChunk);
      ipcRenderer.removeListener('llm:done', onDone);
      ipcRenderer.removeListener('llm:error', onErr);
      if (handlers.onError) handlers.onError(p.message);
    };
    ipcRenderer.on('llm:chunk', onChunk);
    ipcRenderer.on('llm:done', onDone);
    ipcRenderer.on('llm:error', onErr);
    const cleanup = () => {
      ipcRenderer.removeListener('llm:chunk', onChunk);
      ipcRenderer.removeListener('llm:done', onDone);
      ipcRenderer.removeListener('llm:error', onErr);
    };
    return ipcRenderer.invoke('llm:chat-stream', { messages, llmId, reqId, temperature, maxTokens }).catch(err => { cleanup(); throw err; });
  },
  fetchSource: url => ipcRenderer.invoke('source:fetch', url),
  renderSource: url => ipcRenderer.invoke('source:render', url),
  fetchUrl: (url) => ipcRenderer.invoke('fetch:url', url),
  parseDocx: (buffer) => ipcRenderer.invoke('docx:parse', buffer),
  analyzeComfyWorkflow: (workflow) => ipcRenderer.invoke('comfy:analyze', workflow),
  injectComfyPrompt: (options) => ipcRenderer.invoke('comfy:inject-prompt', options),
  runComfyWorkflow: (options) => ipcRenderer.invoke('comfy:run', options),
  /* ── 检测系统 ── */
  detectPlatforms: () => ipcRenderer.invoke('detect:platforms'),
  detectStatus: (opts) => ipcRenderer.invoke('detect:status', opts),
  detectLogin: (opts) => ipcRenderer.invoke('detect:login', opts),
  detectLogout: (opts) => ipcRenderer.invoke('detect:logout', opts),
  detectRun: (options, handlers) => {
    const reqId = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const onEvt = (_e, p) => { if (p.reqId === reqId && handlers.onProgress) handlers.onProgress(p); };
    ipcRenderer.on('detect:progress', onEvt);
    const cleanup = () => ipcRenderer.removeListener('detect:progress', onEvt);
    return ipcRenderer.invoke('detect:run', { ...options, reqId }).then(r => { cleanup(); return r; }).catch(err => { cleanup(); throw err; });
  },
  retryProfile: platform => ipcRenderer.invoke('detect:retry-profile', platform),
  detectCancel: () => ipcRenderer.invoke('detect:cancel'),
  detectArchiveList: (options) => ipcRenderer.invoke('detect:archive-list', options),
  detectArchiveSave: (options) => ipcRenderer.invoke('detect:archive-save', options),
  detectArchiveDelete: (options) => ipcRenderer.invoke('detect:archive-delete', options),
  saveArtifact: (opts) => ipcRenderer.invoke('save-artifact', opts),
  exportPdf: (opts) => ipcRenderer.invoke('export-pdf', opts),
  exportImage: (opts) => ipcRenderer.invoke('export-image', opts),
  openFolder: (p) => ipcRenderer.invoke('open-folder', p),
  chooseBrandOutputDir: (currentDir) => ipcRenderer.invoke('choose-brand-output-dir', currentDir),
  generateImage: (options) => ipcRenderer.invoke('image:generate', options),
  readImageDataUrl: (filePath) => ipcRenderer.invoke('image:read-data-url', filePath),
  copyImageToClipboard: (filePath) => ipcRenderer.invoke('image:copy-to-clipboard', filePath),
  saveImageAs: (filePath) => ipcRenderer.invoke('image:save-as', filePath),
  saveReferenceImage: (options) => ipcRenderer.invoke('image:save-reference', options),
  analyzeReferenceImage: (filePath, options = {}) => ipcRenderer.invoke('image:analyze-reference', { filePath, llmId: options.llmId || '' }),
  exportPreset: (options) => ipcRenderer.invoke('preset:export', options),
});
