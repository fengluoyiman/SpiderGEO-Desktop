import React, { useEffect, useRef, useState } from 'react';
import { buildImagePresets, copyPreset, importPresets } from './presets.mjs';
import { readWritingSkill } from './writingSkill.mjs';
import { SYSTEM_CONTENT_PROFILES, copyContentProfile, importContentProfiles } from './contentProfiles.mjs';

export default function PresetLibraryModal({ store, initialPresetId = '', mutateStore, toast, onClose }) {
  const presets = buildImagePresets({
    presets: store.settings.presets || [], rules: store.settings.rules || [],
  }).filter(item => item.kind !== 'text');
  const imagePresets = presets.filter(item => item.kind === 'image');
  const exportPresets = presets.filter(item => item.kind === 'export');
  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');
  const [profileInstruction, setProfileInstruction] = useState('');
  const [profileRule, setProfileRule] = useState('');
  const [profileStructure, setProfileStructure] = useState('');
  const [kind, setKind] = useState('image');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [viewingProfile, setViewingProfile] = useState(null);
  const [viewingPreset, setViewingPreset] = useState(() => presets.find(item => item.id === initialPresetId) || null);
  const presetDetailRef = useRef(null);
  const profileFileRef = useRef(null);
  const presetFileRef = useRef(null);

  const profiles = [...SYSTEM_CONTENT_PROFILES, ...(store.settings.contentProfiles || []).filter(item => !item.system)];
  useEffect(() => {
    if (viewingPreset) presetDetailRef.current?.scrollIntoView({ block: 'nearest' });
  }, [viewingPreset?.id]);

  const addProfile = () => {
    if (!profileName.trim()) return toast('请输入方案名称');
    if (!profileInstruction.trim() && !profileRule.trim()) return toast('请至少填写任务指令或内容准则');
    const item = {
      id: `profile-${Date.now()}`, scope: 'text', name: profileName.trim(), description: profileDescription.trim(),
      instruction: profileInstruction.trim(), contentRule: profileRule.trim(), outputStructure: profileStructure.trim(), system: false,
    };
    mutateStore(s => { s.settings.contentProfiles = [...(s.settings.contentProfiles || []).filter(profile => !profile.system), item]; });
    setProfileName(''); setProfileDescription(''); setProfileInstruction(''); setProfileRule(''); setProfileStructure('');
    toast('内容生成方案已创建');
  };
  const addPreset = () => {
    if (!name.trim()) return toast('请输入预设名称');
    const item = { id: `preset-${Date.now()}`, kind, name: name.trim(), prompt };
    mutateStore(s => { s.settings.presets = [...buildImagePresets({ presets: s.settings.presets, rules: s.settings.rules }), item]; });
    setName(''); setPrompt(''); toast('方案已创建');
  };
  const removeProfile = id => mutateStore(s => { s.settings.contentProfiles = (s.settings.contentProfiles || []).filter(profile => profile.id !== id); });
  const removePreset = id => {
    const preset = presets.find(item => item.id === id);
    mutateStore(s => {
      s.settings.presets = (s.settings.presets || []).filter(item => item.id !== id);
      if (preset?.legacyRuleId && !preset.legacyPresetId) {
        s.settings.rules = (s.settings.rules || []).flatMap(rule => {
          if (rule.id !== preset.legacyRuleId || rule.scope === 'text') return [rule];
          return rule.scope === 'all' ? [{ ...rule, scope: 'text' }] : [];
        });
      }
    });
    if (viewingPreset?.id === id) setViewingPreset(null);
  };
  const duplicateProfile = profile => {
    const copy = copyContentProfile(profile);
    mutateStore(s => { s.settings.contentProfiles = [...(s.settings.contentProfiles || []), copy]; });
    setViewingProfile(copy);
    toast('已创建可编辑的方案副本');
  };
  const duplicatePreset = preset => {
    const copy = copyPreset(preset);
    mutateStore(s => { s.settings.presets = [...(s.settings.presets || []), copy]; });
    setViewingPreset(copy);
    toast('已创建可编辑的预设副本');
  };
  const updateProfile = patch => {
    if (!viewingProfile || viewingProfile.system) return;
    const next = { ...viewingProfile, ...patch };
    setViewingProfile(next);
    if (!next.name.trim()) return;
    mutateStore(s => { s.settings.contentProfiles = (s.settings.contentProfiles || []).map(profile => profile.id === next.id ? next : profile); });
  };
  const updatePreset = patch => {
    if (!viewingPreset || viewingPreset.system) return;
    const next = { ...viewingPreset, ...patch };
    setViewingPreset(next);
    if (!next.name.trim()) return;
    mutateStore(s => { s.settings.presets = (s.settings.presets || []).map(item => item.id === next.id ? next : item); });
  };
  const exportJson = async (nameToExport, json) => {
    const path = await window.geoApi.exportPreset({ name: nameToExport, json: JSON.stringify(json, null, 2) });
    toast(`已导出：${path}`);
  };
  const importProfiles = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const isSkill = /\.(md|markdown)$/i.test(file.name);
      if (isSkill && file.size > 1024 * 1024) throw new Error('Skill 文件过大，请仅上传写作指令');
      const raw = await file.text();
      const imported = importContentProfiles(isSkill ? readWritingSkill(raw, file.name) : JSON.parse(raw), profiles);
      if (!imported.length) throw new Error('没有有效的内容生成方案');
      mutateStore(s => { s.settings.contentProfiles = [...(s.settings.contentProfiles || []), ...imported.map(profile => ({ ...profile, system: false }))]; });
      toast(`已导入 ${imported.length} 个内容生成方案`);
    } catch (error) { toast('方案导入失败：' + String(error.message || error)); }
    event.target.value = '';
  };
  const importPresetFile = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const value = /\.json$/i.test(file.name) ? JSON.parse(raw)
        : { kind: 'image', name: file.name.replace(/\.(txt|md|markdown)$/i, ''), prompt: raw };
      const imported = importPresets(value, presets).filter(item => item.kind !== 'text');
      if (!imported.length) throw new Error('没有有效的图片或导出方案');
      mutateStore(s => {
        s.settings.presets = [
          ...buildImagePresets({ presets: s.settings.presets, rules: s.settings.rules }),
          ...imported.map(item => ({ ...item, system: false })),
        ];
      });
      toast(`已导入 ${imported.length} 个方案`);
    } catch (error) { toast('方案导入失败：' + String(error.message || error)); }
    event.target.value = '';
  };

  return <div className="mask" onMouseDown={event => event.target === event.currentTarget && onClose()}><div className="modal preset-modal">
    <div className="modal-head"><h2>内容生成方案库</h2><button type="button" className="close" aria-label="关闭弹窗" onClick={onClose}>✕</button></div>
    <div className="modal-body">
      <div className="card">
        <h4>创建内容生成方案</h4>
        <div className="hint-line" style={{ marginBottom: 10 }}>在提示词中配置平台、文体、语气和输出结构，生成节点选择方案后即可切换风格。</div>
        <div className="form-row">
          <div className="field"><label htmlFor="profile-name">方案名称</label><input id="profile-name" value={profileName} onChange={event => setProfileName(event.target.value)} placeholder="抖音避坑图文、品牌故事、专业问答" /></div>
          <div className="field"><label htmlFor="profile-description">适用场景说明</label><input id="profile-description" value={profileDescription} onChange={event => setProfileDescription(event.target.value)} placeholder="说明平台、读者或使用场景" /></div>
        </div>
        <div className="field"><label htmlFor="profile-instruction">任务指令</label><textarea id="profile-instruction" rows={3} value={profileInstruction} onChange={event => setProfileInstruction(event.target.value)} placeholder="写明平台、目标读者、内容形态与表达风格，也可加入成品示例" /></div>
        <div className="field"><label htmlFor="profile-rule">内容准则</label><textarea id="profile-rule" rows={6} value={profileRule} onChange={event => setProfileRule(event.target.value)} placeholder="写明素材使用、事实依据、语言和篇幅要求" /></div>
        <div className="field"><label htmlFor="profile-structure">输出结构</label><textarea id="profile-structure" rows={3} value={profileStructure} onChange={event => setProfileStructure(event.target.value)} placeholder="写明需要输出哪些部分。图文可按“第 1 页、 第 2 页”组织" /></div>
        <button className="btn primary" style={{ marginTop: 8 }} onClick={addProfile}>保存内容生成方案</button>
        <button className="btn" style={{ marginTop: 8, marginLeft: 8 }} onClick={() => profileFileRef.current?.click()}>导入 Skill / JSON</button>
        <div className="hint-line">选择 SKILL.md 导入写作指令，再到生成节点选择内容方案。只读取 Markdown 文本，不运行脚本。</div>
        <input ref={profileFileRef} type="file" aria-label="上传写作 Skill 或方案 JSON" accept=".md,.markdown,.json,text/markdown,application/json" hidden onChange={importProfiles} />
      </div>
      <h4 className="library-section-title">文本内容生成方案（{profiles.length}）</h4>
      <div className="preset-list">{profiles.map(profile => <div className="preset-row" key={profile.id}><div><b>{profile.name}</b><span className="badge gray">{profile.system ? '系统' : '自建'}</span><div className="hint-line">{profile.description || '包含任务指令、内容准则和输出结构'}</div></div><div className="preset-actions"><button className="btn" onClick={() => setViewingProfile(profile)}>查看方案</button><button className="btn" onClick={() => duplicateProfile(profile)}>复制并编辑</button><button className="btn" onClick={() => exportJson(profile.name, { profiles: [profile] })}>导出</button>{!profile.system && <button className="btn" onClick={() => removeProfile(profile.id)}>删除</button>}</div></div>)}</div>
      {viewingProfile && <div className="preset-detail">
        <div className="preset-detail-head"><b>{viewingProfile.name}</b><button type="button" className="close" aria-label="关闭方案详情" onClick={() => setViewingProfile(null)}>✕</button></div>
        <div className="hint-line">{viewingProfile.system ? '系统方案，可复制后编辑' : '自定义方案，修改自动保存'}</div>
        <div className="field"><label htmlFor="edit-profile-name">方案名称</label><input id="edit-profile-name" className="rule-edit-input" readOnly={viewingProfile.system} value={viewingProfile.name} aria-invalid={!viewingProfile.name.trim()} onChange={event => updateProfile({ name: event.target.value })} />{!viewingProfile.name.trim() && <small role="alert">请输入方案名称后保存修改</small>}</div>
        <div className="field"><label htmlFor="edit-profile-description">适用场景说明</label><input id="edit-profile-description" className="rule-edit-input" readOnly={viewingProfile.system} value={viewingProfile.description || ''} onChange={event => updateProfile({ description: event.target.value })} /></div>
        <div className="profile-section"><label htmlFor="edit-profile-instruction">任务指令</label><textarea id="edit-profile-instruction" className="preset-detail-prompt" readOnly={viewingProfile.system} value={viewingProfile.instruction || ''} onChange={event => updateProfile({ instruction: event.target.value })} /></div>
        <div className="profile-section"><label htmlFor="edit-profile-rule">内容准则</label><textarea id="edit-profile-rule" className="preset-detail-prompt" readOnly={viewingProfile.system} value={viewingProfile.contentRule || ''} onChange={event => updateProfile({ contentRule: event.target.value })} /></div>
        <div className="profile-section"><label htmlFor="edit-profile-structure">输出结构</label><textarea id="edit-profile-structure" className="preset-detail-prompt" readOnly={viewingProfile.system} value={viewingProfile.outputStructure || ''} onChange={event => updateProfile({ outputStructure: event.target.value })} /></div>
      </div>}
      <div className="card">
        <h4>{kind === 'image' ? '创建图片生成方案' : '创建导出预设'}</h4>
        <div className="form-row">
          <div className="field"><label htmlFor="preset-kind">类型</label><select id="preset-kind" value={kind} onChange={event => setKind(event.target.value)}><option value="image">图片生成</option><option value="export">导出</option></select></div>
          <div className="field"><label htmlFor="preset-name">方案名称</label><input id="preset-name" value={name} onChange={event => setName(event.target.value)} placeholder="品牌配图、抖音图文卡片、参考图风格" /></div>
        </div>
        <div className="field"><label htmlFor="preset-prompt">提示词</label><textarea id="preset-prompt" rows={5} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="统一填写画面内容、风格、排版和生成要求" /></div>
        <button className="btn primary" style={{ marginTop: 8 }} onClick={addPreset}>保存方案</button>
        <button className="btn" style={{ marginTop: 8, marginLeft: 8 }} onClick={() => presetFileRef.current?.click()}>导入图片 / 导出方案</button>
        <input ref={presetFileRef} type="file" accept=".json,.txt,.md,.markdown,application/json,text/plain,text/markdown" hidden onChange={importPresetFile} />
      </div>
      <section aria-labelledby="image-presets-title">
        <h4 id="image-presets-title" className="library-section-title">图片生成方案（{imagePresets.length}）</h4>
        <PresetList items={imagePresets} onView={setViewingPreset} onCopy={duplicatePreset} onExport={item => exportJson(item.name, item)} onDelete={removePreset} />
      </section>
      {viewingPreset && <div className="preset-detail" ref={presetDetailRef}>
        <div className="preset-detail-head"><b>{viewingPreset.name}</b><button type="button" className="close" aria-label="关闭预设详情" onClick={() => setViewingPreset(null)}>✕</button></div>
        <div className="hint-line">{viewingPreset.system ? '系统方案，可复制后编辑' : '自定义方案，修改自动保存'}</div>
        <div className="field"><label htmlFor="edit-preset-name">方案名称</label><input id="edit-preset-name" className="rule-edit-input" readOnly={viewingPreset.system} value={viewingPreset.name} aria-invalid={!viewingPreset.name.trim()} onChange={event => updatePreset({ name: event.target.value })} />{!viewingPreset.name.trim() && <small role="alert">请输入方案名称后保存修改</small>}</div>
        <div className="field"><label htmlFor="edit-preset-description">适用场景说明</label><input id="edit-preset-description" className="rule-edit-input" readOnly={viewingPreset.system} value={viewingPreset.description || ''} onChange={event => updatePreset({ description: event.target.value })} /></div>
        <label htmlFor="edit-preset-prompt">提示词</label><textarea id="edit-preset-prompt" className="preset-detail-prompt" readOnly={viewingPreset.system} value={viewingPreset.prompt || ''} onChange={event => updatePreset({ prompt: event.target.value })} />
      </div>}
      <section aria-labelledby="export-presets-title">
        <h4 id="export-presets-title" className="library-section-title">导出预设（{exportPresets.length}）</h4>
        <PresetList items={exportPresets} onView={setViewingPreset} onCopy={duplicatePreset} onExport={item => exportJson(item.name, item)} onDelete={removePreset} />
      </section>
    </div>
    <div className="modal-foot"><button className="btn primary" onClick={onClose}>完成</button></div>
  </div></div>;
}

function PresetList({ items, onView, onCopy, onExport, onDelete }) {
  return <div className="preset-list">{items.map(item => <div className="preset-row" key={item.id}>
    <div><b>{item.name}</b><span className="badge gray">{item.system ? '系统' : '自建'}</span><div className="hint-line">{item.description || item.prompt || '暂无说明'}</div></div>
    <div className="preset-actions">
      <button className="btn" onClick={() => onView(item)}>查看</button>
      <button className="btn" onClick={() => onCopy(item)}>复制并编辑</button>
      <button className="btn" onClick={() => onExport(item)}>导出</button>
      {!item.system && <button className="btn" onClick={() => onDelete(item.id)}>删除</button>}
    </div>
  </div>)}</div>;
}
