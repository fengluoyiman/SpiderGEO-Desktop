import React, { useMemo, useState } from 'react';
import { profilesForScope } from './contentProfiles.mjs';

export default function ContentProfileModal({ profiles, profileId, onClose }) {
  const available = profilesForScope(profiles, 'text');
  const initial = useMemo(() => available.find(profile => profile.id === profileId) || available[0], [available, profileId]);
  const [selectedId, setSelectedId] = useState(initial?.id || '');
  const current = available.find(profile => profile.id === selectedId) || initial;
  const download = () => {
    if (!current) return;
    const blob = new Blob([JSON.stringify({ profiles: [current] }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = `${current.name}.json`; link.click();
    URL.revokeObjectURL(url);
  };
  return <div className="mask" onMouseDown={event => event.target === event.currentTarget && onClose()}><div className="modal rule-modal">
    <div className="modal-head"><h2>内容生成方案</h2><button type="button" className="close" aria-label="关闭弹窗" onClick={onClose}>✕</button></div>
    <div className="modal-body">
      <div className="rule-layout">
        <div className="rule-list">{available.map(profile => <button key={profile.id} className={`rule-list-item ${profile.id === current?.id ? 'active' : ''}`} onClick={() => setSelectedId(profile.id)}><b>{profile.name}</b><small>{profile.description || '暂无说明'}</small></button>)}</div>
        <div className="rule-content">{current ? <><h3>{current.name}</h3><div className="hint-line">{current.description || '文本生成节点会按这套方案执行。'}</div><section className="profile-section"><b>任务指令</b><pre>{current.instruction || '根据用户要求完成内容生成。'}</pre></section><section className="profile-section"><b>内容准则</b><pre>{current.contentRule || '根据相关资料创作，保持事实准确。'}</pre></section><section className="profile-section"><b>输出结构</b><pre>{current.outputStructure || '采用用户要求的结构与表达方式。'}</pre></section><button className="btn" onClick={download}>导出当前方案</button></> : <div className="hint-line">当前暂无文本内容生成方案。</div>}</div>
      </div>
      <div className="hint-line" style={{ marginTop: 12 }}>在侧栏「文本提示词」中复制、编辑或导入方案。</div>
    </div>
    <div className="modal-foot"><button className="btn primary" onClick={onClose}>完成</button></div>
  </div></div>;
}
