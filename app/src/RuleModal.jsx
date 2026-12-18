import React, { useMemo, useState } from 'react';
import { rulesForScope } from './rules.mjs';

const SCOPE_LABEL = { text: '文本生成', image: '图片生成', all: '通用' };

export default function RuleModal({ rules, ruleId, scope, onClose }) {
  const scopedRules = rulesForScope(rules, scope);
  const initial = useMemo(() => scopedRules.find(item => item.id === ruleId) || scopedRules[0], [scopedRules, ruleId]);
  const [selectedId, setSelectedId] = useState(initial?.id || '');
  const current = scopedRules.find(item => item.id === selectedId) || initial;
  const download = () => {
    if (!current) return;
    const blob = new Blob([JSON.stringify({ rules: [current] }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = `${current.name}.json`; link.click();
    URL.revokeObjectURL(url);
  };
  return <div className="mask" onMouseDown={event => event.target === event.currentTarget && onClose()}><div className="modal rule-modal">
    <div className="modal-head"><h2>内容生成准则 · {SCOPE_LABEL[scope] || '生成'}</h2><button type="button" className="close" aria-label="关闭弹窗" onClick={onClose}>✕</button></div>
    <div className="modal-body">
      <div className="rule-layout">
        <div className="rule-list">{scopedRules.map(item => <button key={item.id} className={`rule-list-item ${item.id === current?.id ? 'active' : ''}`} onClick={() => setSelectedId(item.id)}><b>{item.name}</b><small>{item.description || '暂无说明'}</small></button>)}</div>
        <div className="rule-content">{current ? <><h3>{current.name}</h3><div className="hint-line">{current.description || '当前节点运行时会把这套准则发送给模型。'}</div><pre>{current.content}</pre><button className="btn" onClick={download}>导出当前准则</button></> : <div className="hint-line">当前范围暂无内容准则。</div>}</div>
      </div>
      <div className="hint-line" style={{ marginTop: 12 }}>需要新建或导入准则？打开侧栏「预设 / 内容准则库」。</div>
    </div>
    <div className="modal-foot"><button className="btn primary" onClick={onClose}>完成</button></div>
  </div></div>;
}
