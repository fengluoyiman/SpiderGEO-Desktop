import React, { useEffect, useRef, useState } from 'react';
import { describeAgentAction } from './agentPlanner.mjs';

function ActionIcon({ children }) {
  return <span className="agent-action-icon" aria-hidden="true">{children}</span>;
}

export default function AgentPanel({ open, onClose, onSubmit, busy, messages = [], plan, onApprove, onReject }) {
  const [value, setValue] = useState('');
  const inputRef = useRef(null);
  const logRef = useRef(null);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, plan]);

  if (!open) return null;

  const submit = event => {
    event.preventDefault();
    const text = value.trim();
    if (!text || busy) return;
    setValue('');
    onSubmit(text);
  };

  return <div className="agent-overlay" role="dialog" aria-modal="true" aria-labelledby="agent-title">
    <section className="agent-panel">
      <header className="agent-head">
        <div className="agent-title-wrap">
          <div className="agent-orbit" aria-hidden="true"><i /><i /><i /></div>
          <div><h2 id="agent-title">工作流 Agent</h2><p>说出目标，它会帮你规划并执行</p></div>
        </div>
        <button type="button" className="agent-close" aria-label="关闭 Agent" onClick={onClose}>×</button>
      </header>

      <div className="agent-log" ref={logRef} aria-live="polite">
        {!messages.length && !plan && <div className="agent-empty">
          <div className="agent-empty-mark">✦</div>
          <h3>从一个目标开始</h3>
          <p>例如：生成 5 篇新能源汽车电池安全文章，每篇配一张 16:9 配图，并保存到本地。</p>
          <div className="agent-suggestions">
            {['生成一篇 GEO 品牌介绍文章', '根据当前素材生成文章并配图', '批量生成 3 篇问答文章'].map(item => <button key={item} type="button" onClick={() => { setValue(item); inputRef.current?.focus(); }}>{item}</button>)}
          </div>
        </div>}
        {messages.map((message, index) => <div className={`agent-message ${message.role}`} key={`${message.role}-${index}`}>
          <span className="agent-message-role">{message.role === 'user' ? '你' : 'Agent'}</span>
          <div className="agent-message-content">{message.content}</div>
        </div>)}
        {plan && <div className="agent-plan">
          <div className="agent-plan-head"><span>执行计划</span><small>{plan.actions.length} 个动作</small></div>
          <p className="agent-plan-summary">{plan.summary}</p>
          <ol>{plan.actions.map((action, index) => <li key={`${action.type}-${index}`}><span>{index + 1}</span>{describeAgentAction(action)}</li>)}</ol>
          <div className="agent-plan-actions">
            <button type="button" className="btn" onClick={onReject} disabled={busy}>重新描述</button>
            <button type="button" className="btn primary" onClick={onApprove} disabled={busy}>{busy ? '执行中…' : '批准并执行'}</button>
          </div>
        </div>}
      </div>

      <form className="agent-composer" onSubmit={submit}>
        <div className="agent-composer-main">
          <ActionIcon>⌕</ActionIcon>
          <textarea ref={inputRef} value={value} disabled={busy} rows={1} placeholder="描述你想完成的工作…" aria-label="Agent 任务描述" onChange={event => setValue(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(event); } }} />
          <span className="agent-shortcut">Enter 发送 · Shift+Enter 换行</span>
          <button type="submit" className="agent-send" aria-label="发送任务" disabled={busy || !value.trim()}>{busy ? '…' : '↑'}</button>
        </div>
        <div className="agent-composer-foot"><span>Agent 只会使用当前工作台中的节点、方案和素材</span><button type="button" onClick={onClose}>回到画布</button></div>
      </form>
    </section>
  </div>;
}
