import React, { useEffect, useRef, useState } from 'react';
import { RATIOS } from './pagination.mjs';
import { SYSTEM_PRESETS, importPresets } from './presets.mjs';
import { buildMetaPrompt, kbText } from './prompts.mjs';
import { readUploadText } from './importText.mjs';
import { confirmKbRemoval } from './kb.mjs';
import { LLM_PROVIDERS, providerPreset, createLlmProfile, defaultLlmName, llmHasKey } from './llmProfiles.mjs';

/* ── 弹窗骨架 ── */
function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const h = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal">
        <div className="modal-head"><h2>{title}</h2><button type="button" className="close" aria-label="关闭弹窗" onClick={onClose}>✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ── 设置 ── */
export function SettingsModal({ store, brand, mutateStore, toast, onClose }) {
  const [llms, setLlms] = useState(() => (store.settings.llms || []).map(profile => ({ ...profile })));
  const [activeLlmId, setActiveLlmId] = useState(store.settings.activeLlmId || store.settings.llms?.[0]?.id || '');
  const [editingLlmId, setEditingLlmId] = useState('');
  const [image, setImage] = useState({ provider: 'ark', model: 'doubao-seedream-3-0-t2i', localUrl: 'http://127.0.0.1:7860', ...store.settings.image, apiKey: '', localApiKey: '' });
  const [sysPrompt, setSysPrompt] = useState(brand?.systemPrompt || '');
  const [genPromptBusy, setGenPromptBusy] = useState(false);
  const [comfyFileName, setComfyFileName] = useState('');
  const [comfyAnalysis, setComfyAnalysis] = useState(null);
  const comfyFileRef = useRef(null);

  const importComfyWorkflow = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('需要 ComfyUI API 格式的 JSON 对象');
      const formatted = JSON.stringify(parsed, null, 2);
      const analysis = await window.geoApi.analyzeComfyWorkflow(parsed);
      setImage(v => ({ ...v, comfyWorkflow: formatted, comfyPromptNodeId: String(analysis.selectedPrompt?.id || '') }));
      setComfyAnalysis(analysis);
      setComfyFileName(file.name);
      toast(`已载入 Workflow：${file.name}`);
    } catch (err) { toast('Workflow JSON 无效：' + String(err.message || err).slice(0, 120)); }
    event.target.value = '';
  };

  const updateLlm = (id, patch) => setLlms(list => list.map(profile => profile.id === id ? { ...profile, ...patch } : profile));
  const setLlmProvider = (id, name) => {
    const preset = LLM_PROVIDERS.find(item => item.name === name);
    if (preset) updateLlm(id, { baseUrl: preset.baseUrl, model: preset.model });
  };
  const addLlm = () => {
    const preset = LLM_PROVIDERS[0];
    const profile = createLlmProfile({ baseUrl: preset.baseUrl, model: preset.model });
    setLlms(list => [...list, profile]);
    setEditingLlmId(profile.id);
  };
  const removeLlm = id => {
    if (llms.length <= 1) return toast('至少保留一个模型');
    const remaining = llms.filter(profile => profile.id !== id);
    setLlms(remaining);
    if (activeLlmId === id) setActiveLlmId(remaining[0]?.id || '');
    if (editingLlmId === id) setEditingLlmId('');
  };

  const genSystemPrompt = async () => {
    if (!window.geoApi) return toast('浏览器预览模式不支持，请以 Electron 方式运行');
    setGenPromptBusy(true);
    try {
      const messages = [{ role: 'user', content: buildMetaPrompt(kbText(brand)) }];
      const text = await window.geoApi.llmChat(messages);
      setSysPrompt(text.trim());
      toast('已生成系统提示词初版');
    } catch (err) {
      toast('生成失败：' + String(err.message || err).slice(0, 160));
    } finally { setGenPromptBusy(false); }
  };

  const save = () => {
    const normalized = llms.map(profile => ({
      ...profile,
      name: String(profile.name || '').trim() || defaultLlmName(profile),
      baseUrl: String(profile.baseUrl || '').trim(),
      model: String(profile.model || '').trim(),
    }));
    mutateStore(s => {
      s.settings.llms = normalized;
      s.settings.activeLlmId = normalized.some(profile => profile.id === activeLlmId) ? activeLlmId : (normalized[0]?.id || '');
      s.settings.image = {
        ...image,
        apiKey: image.apiKey || '',
        localApiKey: image.localApiKey || '',
        apiKeyEnc: image.apiKeyEnc || '',
        localApiKeyEnc: image.localApiKeyEnc || '',
      };
      const b = s.brands.find(x => x.id === s.activeBrand);
      if (b) b.systemPrompt = sysPrompt.trim();
    });
    toast('设置已保存（Key 仅保存在本机）');
    onClose();
  };

  return (
    <Modal title="设置" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>取消</button>
        <button className="btn primary" onClick={save}>保存设置</button>
      </>
    }>
      <div className="card">
        <h4>文本模型 <span className="badge gray">可配置多个</span></h4>
        <div className="llm-profile-list">
          {llms.map(profile => {
            const editing = editingLlmId === profile.id;
            const isActive = profile.id === activeLlmId;
            const configured = llmHasKey(profile);
            const presetName = providerPreset(profile.baseUrl)?.name || LLM_PROVIDERS[LLM_PROVIDERS.length - 1].name;
            return <div className={`llm-profile ${isActive ? 'active' : ''}`} key={profile.id}>
              <div className="llm-profile-head">
                <b>{profile.name || defaultLlmName(profile)}</b>
                <span className="badge gray">{profile.model || '未填模型名'}</span>
                {isActive && <span className="badge">默认</span>}
                <span className={`badge ${configured ? 'ok' : 'gray'}`}>{configured ? 'Key 已配置' : '未配置 Key'}</span>
              </div>
              {!editing && <div className="llm-profile-meta">{profile.baseUrl || '未填 API 地址'}</div>}
              {editing && <div className="llm-profile-form">
                <div className="form-row">
                  <div className="field"><label>显示名称</label><input value={profile.name || ''} placeholder={defaultLlmName(profile)} onChange={e => updateLlm(profile.id, { name: e.target.value })} /></div>
                  <div className="field"><label>服务商</label><select value={presetName} onChange={e => setLlmProvider(profile.id, e.target.value)}>
                    {LLM_PROVIDERS.map(item => <option key={item.name}>{item.name}</option>)}
                  </select></div>
                </div>
                <div className="form-row">
                  <div className="field"><label>API 地址</label><input value={profile.baseUrl || ''} placeholder="https://…/v1" onChange={e => updateLlm(profile.id, { baseUrl: e.target.value })} /></div>
                  <div className="field"><label>模型名称</label><input value={profile.model || ''} placeholder="如 deepseek-chat" onChange={e => updateLlm(profile.id, { model: e.target.value })} /></div>
                </div>
                <div className="field"><label>API Key（加密存储于本机）</label><input type="password" value={profile.apiKey || ''} placeholder={profile.apiKeyEnc ? '已配置，留空保持原密钥' : 'sk-…'} onChange={e => updateLlm(profile.id, { apiKey: e.target.value })} /></div>
              </div>}
              <div className="llm-profile-actions">
                <button type="button" className="btn small" onClick={() => setEditingLlmId(editing ? '' : profile.id)}>{editing ? '完成' : '编辑'}</button>
                <button type="button" className="btn small" disabled={isActive} onClick={() => setActiveLlmId(profile.id)}>{isActive ? '默认模型' : '设为默认'}</button>
                <button type="button" className="btn small danger" disabled={llms.length <= 1} onClick={() => removeLlm(profile.id)}>删除</button>
              </div>
            </div>;
          })}
        </div>
        <button type="button" className="btn" onClick={addLlm}>+ 添加模型</button>
        <div className="hint-line">默认模型用于未单独指定模型的节点；生成、图片分析、结构分析和检测判读等节点可在各自设置中选择模型。所有 Key 仅加密保存在本机。</div>
      </div>

      <div className="card">
        <h4>品牌系统提示词 <span className="badge">可自动生成 · 可修改</span></h4>
        <textarea value={sysPrompt} rows={6} placeholder="留空则使用默认写手提示词"
          onChange={e => setSysPrompt(e.target.value)} />
        <div className="hint-line" style={{ marginBottom: 8 }}>
          自动生成会读取「{brand?.name}」知识库全量资料，提炼品牌专属写手提示词。
        </div>
        <button className="btn" disabled={genPromptBusy} onClick={genSystemPrompt}>
          {genPromptBusy ? '生成中…' : 'AI 生成初版'}
        </button>
      </div>

      <div className="card">
        <h4>界面与保存</h4>
        <div className="field">
          <label>当前品牌产物保存目录</label>
          <div className="path-picker-row"><input value={brand?.outputDir || ''} placeholder="首次保存时选择文件夹" readOnly /><button className="btn" type="button" onClick={async () => { const selected = await window.geoApi.chooseBrandOutputDir(brand?.outputDir || ''); if (selected) { mutateStore(s => { const b = s.brands.find(item => item.id === s.activeBrand); if (b) b.outputDir = selected; }); toast('当前品牌保存文件夹已更新'); } }}>选择文件夹</button></div>
        </div>
        <div className="hint-line">每个品牌独立保存到自己的文件夹。首次生成或导出时会要求选择；更换文件夹不会移动历史产物。</div>
      </div>

      <div className="card">
        <h4>图像生成</h4>
        <div className="field">
          <label>生成通道</label>
          <select value={image.provider} onChange={e => setImage(v => ({ ...v, provider: e.target.value }))}>
            <option value="ark">即梦 · 火山方舟 Ark</option>
            <option value="webui">本地 · AUTOMATIC1111 / Forge WebUI</option>
            <option value="comfy">本地 · ComfyUI</option>
          </select>
        </div>
        {image.provider === 'ark' ? <>
          <div className="field" style={{ marginTop: 8 }}><label>Ark 图片生成端点</label>
            <input value={image.arkUrl || ''} onChange={e => setImage(v => ({ ...v, arkUrl: e.target.value }))} /></div>
          <div className="form-row" style={{ marginTop: 8 }}>
            <div className="field"><label>模型/Endpoint ID</label>
              <input value={image.model || ''} onChange={e => setImage(v => ({ ...v, model: e.target.value }))} placeholder="填写方舟控制台对应 ID" /></div>
            <div className="field"><label>Ark API Key（加密存储）</label>
              <input type="password" value={image.apiKey || ''} placeholder={image.apiKeyEnc ? '已配置，留空保持原密钥' : '输入 Ark API Key'} onChange={e => setImage(v => ({ ...v, apiKey: e.target.value }))} /></div>
          </div>
          <div className="hint-line">Ark 图片按量计费；参考图会发送给火山方舟。</div>
        </> : image.provider === 'comfy' ? <>
          <div className="field" style={{ marginTop: 8 }}><label>ComfyUI 地址</label>
            <input value={image.comfyUrl || 'http://127.0.0.1:8188'} onChange={e => setImage(v => ({ ...v, comfyUrl: e.target.value }))} /></div>
          <div className="form-row" style={{ marginTop: 8 }}>
            <div className="field"><label>正向提示词节点 ID（必填更可靠）</label><input value={image.comfyPromptNodeId || ''} onChange={e => setImage(v => ({ ...v, comfyPromptNodeId: e.target.value }))} placeholder="如 76；填写后强制覆盖该节点文本" /></div>
            <div className="field"><label>参考图节点 ID（预留）</label><input value={image.comfyImageNodeId || ''} onChange={e => setImage(v => ({ ...v, comfyImageNodeId: e.target.value }))} placeholder="如 LoadImage 节点 ID" /></div>
          </div>
          <div className="field" style={{ marginTop: 8 }}><label>Workflow JSON</label>
            <textarea rows={4} value={image.comfyWorkflow || ''} onChange={async e => { const text = e.target.value; setImage(v => ({ ...v, comfyWorkflow: text })); setComfyFileName(''); try { const parsed = JSON.parse(text); const analysis = await window.geoApi.analyzeComfyWorkflow(parsed); setComfyAnalysis(analysis); setImage(v => ({ ...v, comfyPromptNodeId: String(analysis.selectedPrompt?.id || v.comfyPromptNodeId || '') })); } catch { setComfyAnalysis(null); } }} placeholder="粘贴 API 格式 workflow JSON，或上传文件" /></div>
          <div className="form-row comfy-file-row">
            <button className="btn" type="button" onClick={() => comfyFileRef.current?.click()}>上传 Workflow JSON</button>
            <input ref={comfyFileRef} type="file" accept=".json,application/json" hidden onChange={importComfyWorkflow} />
            {comfyFileName && <span className="file-name">{comfyFileName}</span>}
          </div>
          {comfyAnalysis?.selectedPrompt && <div className="comfy-analysis"><b>已识别正向提示词：</b>#{comfyAnalysis.selectedPrompt.id} {comfyAnalysis.selectedPrompt.label}<br /><span>候选提示词 {comfyAnalysis.promptNodes.length} 个 · 分辨率节点 {comfyAnalysis.resolutionNodes.length} 个 · 输出节点 {comfyAnalysis.outputNodes.length} 个</span></div>}
          <div className="hint-line">上传后会自动扫描提示词、分辨率、参考图和输出节点，并优先注入识别到的正向提示词节点。</div>
        </> : <>
          <div className="field" style={{ marginTop: 8 }}><label>本地 WebUI 地址</label>
            <input value={image.localUrl || ''} onChange={e => setImage(v => ({ ...v, localUrl: e.target.value }))} placeholder="http://127.0.0.1:7860" /></div>
          <div className="field" style={{ marginTop: 8 }}><label>可选 API Token</label>
            <input type="password" value={image.localApiKey || ''} placeholder={image.localApiKeyEnc ? '已配置，留空保持原 Token' : '可选'} onChange={e => setImage(v => ({ ...v, localApiKey: e.target.value }))} /></div>
          <div className="hint-line">需启动启用 API 的 AUTOMATIC1111 / Forge WebUI。参考图使用 img2img。</div>
        </>}
      </div>
    </Modal>
  );
}

/* ── 知识库管理 ── */
export function KbModal({ brand, mutateStore, toast, onClose }) {
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [viewing, setViewing] = useState(null);
  const fileRef = useRef(null);

  const addEntry = entry => {
    mutateStore(s => {
      const b = s.brands.find(x => x.id === s.activeBrand);
      b.kb.push({ id: 'k' + Date.now() + Math.random().toString(36).slice(2, 6), ...entry });
    });
  };

  const addText = () => {
    if (!content.trim()) return toast('内容不能为空');
    addEntry({ name: name.trim() || `文本片段 ${(brand?.kb?.length || 0) + 1}`, content: content.trim() });
    setName(''); setContent('');
    toast('已添加知识库条目');
  };

  const upload = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await readUploadText(file, window.geoApi?.parseDocx);
      if (!text.trim()) return toast('文件为空或不支持解析');
      addEntry({ name: file.name, content: text.trim() });
      toast('已导入：' + file.name);
    } catch (err) {
      toast('导入失败：' + String(err.message || err).slice(0, 200));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = entry => {
    if (!confirmKbRemoval(window.confirm, entry?.name)) return;
    mutateStore(s => {
      const b = s.brands.find(x => x.id === s.activeBrand);
      if (b) b.kb = b.kb.filter(k => k.id !== entry.id);
    });
    toast(`已删除知识库条目：${entry?.name || '未命名资料'}`);
  };

  return (
    <Modal title={`知识库 · ${brand?.name || ''}`} onClose={onClose}>
      {viewing ? (
        <div className="kb-detail">
          <div className="kb-detail-toolbar">
            <button className="btn" onClick={() => setViewing(null)}>← 返回知识库</button>
            <span className="kb-detail-meta">{viewing.content.length.toLocaleString()} 字</span>
          </div>
          <div className="kb-detail-heading">
            <div className="kb-detail-title">{viewing.name}</div>
            <div className="kb-detail-meta">已导入资料 · 只读查看</div>
          </div>
          <pre className="kb-detail-content">{viewing.content || '（该条目没有正文内容）'}</pre>
        </div>
      ) : (
        <>
          {(brand?.kb || []).length === 0 && <div className="hint-line" style={{ marginBottom: 10 }}>暂无资料。上传文本/文件后，该品牌所有生成节点将把知识库全量注入信源。</div>}
          {(brand?.kb || []).map(k => (
            <div
              className="kb-file"
              key={k.id}
              title="双击查看完整内容"
              onDoubleClick={() => setViewing(k)}
            >
              <div className="kf-ic kf-ic-txt">{(String(k.name || '').match(/\.(\w+)$/) || []).pop()?.toUpperCase() || 'TXT'}</div>
              <div className="kf-name">
                {k.name}
                <div className="kf-size">{k.content.length.toLocaleString()} 字 · 双击查看</div>
              </div>
              <button
                className="kf-del"
                title={`删除${k.name}`}
                onClick={e => { e.stopPropagation(); remove(k); }}
                onDoubleClick={e => e.stopPropagation()}
              >✕</button>
            </div>
          ))}
          <div className="card" style={{ marginTop: 12 }}>
            <h4>添加资料</h4>
            <div className="form-row">
              <div className="field"><label>名称</label>
                <input value={name} onChange={e => setName(e.target.value)} placeholder="如：品牌介绍" /></div>
              <div className="field" style={{ display: 'flex', alignItems: 'flex-end' }}>
                <button className="btn" onClick={() => fileRef.current?.click()}>上传 txt / md / docx 文件</button>
                <input ref={fileRef} type="file" accept=".txt,.md,.markdown,.docx" style={{ display: 'none' }} onChange={upload} />
              </div>
            </div>
            <div className="field" style={{ marginTop: 8 }}>
              <label>或直接粘贴文本</label>
              <textarea rows={4} value={content} onChange={e => setContent(e.target.value)} placeholder="粘贴品牌资料文本…" />
            </div>
            <button className="btn primary" style={{ marginTop: 8 }} onClick={addText}>添加条目</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ── 导出 ── */
export function ExportModal({ defaultName, onExport, onClose }) {
  const [format, setFormat] = useState('md');
  const [ratio, setRatio] = useState('1:1');
  const [name, setName] = useState(defaultName || '');
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    try { await onExport({ format, ratio, name }); }
    finally { setBusy(false); }
  };

  return (
    <Modal title="导出产物" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>取消</button>
        <button className="btn primary" disabled={busy} onClick={go}>{busy ? '导出中…' : '导出'}</button>
      </>
    }>
      <div className="field" style={{ marginBottom: 12 }}><label>产物名称</label>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="自动取自文章标题" /></div>
      <div className="fmt-grid">
        {[['md', '📝', 'Markdown', '投放用主格式'], ['img', '🖼️', '图片', '按比例自动分页'], ['pdf', '📄', 'PDF', '本地排版渲染']].map(([k, ic, label, sub]) => (
          <button type="button" key={k} className={`fmt ${format === k ? 'on' : ''}`} aria-pressed={format === k} onClick={() => setFormat(k)}>
            <span className="f-ic" aria-hidden="true">{ic}</span><span className="f-name">{label}</span><span className="f-sub">{sub}</span>
          </button>
        ))}
      </div>
      {format === 'img' && (
        <div className="ratio-grid" style={{ marginTop: 4 }}>
          {RATIOS.map((r, i) => {
            const dims = { '1:1': [30, 30], '16:9': [34, 20], '9:16': [19, 32], '3:4': [24, 31] }[r];
            return (
              <button type="button" key={r} className={`ratio ${ratio === r ? 'on' : ''}`} aria-pressed={ratio === r} onClick={() => setRatio(r)}>
                <span className="r-shape" style={{ width: dims[0], height: dims[1] }} aria-hidden="true" />
                <span className="r-name">{r}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="hint-line" style={{ marginTop: 10 }}>
        图片以 1080px 基准宽度导出；内容超出单页时按段落边界自动分页为多张卡片。产物保存在本地「artifacts/品牌名」目录。
      </div>
    </Modal>
  );
}

/* ── 新建品牌 ── */
export function NewBrandModal({ onCreate, onClose }) {
  const [name, setName] = useState('');
  return (
    <Modal title="新建品牌" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>取消</button>
        <button className="btn primary" onClick={() => { onCreate(name.trim() || '新品牌'); onClose(); }}>创建</button>
      </>
    }>
      <div className="field"><label>品牌名称</label>
        <input autoFocus value={name} onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { onCreate(name.trim() || '新品牌'); onClose(); } }}
          placeholder="如：某某科技" /></div>
      <div className="hint-line" style={{ marginTop: 8 }}>创建后会自动生成一个包含「知识库 / 文本 / 生成」的示例工作流，不同品牌的数据完全隔离。</div>
    </Modal>
  );
}
