import React, { useContext, memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import { buildMetaPrompt, kbText } from './prompts.mjs';
import { profilesForScope } from './contentProfiles.mjs';
import { buildImagePresets, findImagePreset } from './presets.mjs';
import { friendlyError } from './errors.mjs';
import { buildNodeMention } from './workflowInputs.mjs';
import { MAX_IMAGE_COUNT } from './imageTasks.mjs';

export const NodeCtx = React.createContext(null);

const TYPE_META = {
  kb: { label: '知识库', color: '#0F6E56' },
  text: { label: '文本节点', color: '#185FA5' },
  gen: { label: '生成节点', color: '#534AB7' },
  link: { label: '链接提取', color: '#0C447C' },
  structure: { label: '内容结构分析', color: '#7A4FA3' },
  'image-structure': { label: '图片结构分析', color: '#B04A2F' },
  img: { label: '图片节点', color: '#993C1D' },
  detect: { label: '检测节点', color: '#8A5A00' },
  'text-result': { label: '文本结果', color: '#185FA5' },
  'image-result': { label: '图片结果', color: '#993C1D' },
  'detect-result': { label: '检测结果', color: '#8A5A00' },
};

function UiIcon({ name, size = 16 }) {
  const paths = {
    plus: <path d="M12 5v14M5 12h14" />,
    sliders: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
    more: <><circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none" /></>,
    unlink: <><path d="m9.5 14.5 5-5M7.2 17.8l-1 1a3 3 0 0 1-4.2-4.2l3.2-3.2a3 3 0 0 1 4.2 0M16.8 6.2l1-1A3 3 0 0 1 22 9.4l-3.2 3.2a3 3 0 0 1-4.2 0" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    upload: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M5 14v5h14v-5" /></>,
    copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    save: <><path d="M5 3h12l2 2v16H5z" /><path d="M8 3v6h8V3M8 21v-7h8v7" /></>,
    export: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v7H4V6h7" /></>,
    expand: <><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></>,
    login: <><path d="M10 5H5v14h5M14 8l4 4-4 4M8 12h10" /></>,
    stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  };
  return <svg className="node-ui-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

/**
 * 节点内文本输入组件：本地同步草稿态 + IME 组合输入保护。
 * 避免 ReactFlow 跨层受控回写导致中间插入时光标跳到末尾，并消除 onBeforeInput 拦截引发的双符号。
 */
const NodeTextField = React.forwardRef(function NodeTextField(
  { as = 'textarea', value = '', onCommit, onAfterChange, onKeyDown, ...rest },
  forwardedRef,
) {
  const propValue = String(value ?? '');
  const [draft, setDraft] = React.useState(propValue);
  const composingRef = React.useRef(false);
  const lastCommittedRef = React.useRef(propValue);
  const innerRef = React.useRef(null);

  const setRef = el => {
    innerRef.current = el;
    if (typeof forwardedRef === 'function') forwardedRef(el);
    else if (forwardedRef) forwardedRef.current = el;
  };

  React.useLayoutEffect(() => {
    if (composingRef.current) return;
    if (propValue !== lastCommittedRef.current) {
      lastCommittedRef.current = propValue;
      setDraft(propValue);
    }
  }, [propValue]);

  const commit = (nextValue, event) => {
    lastCommittedRef.current = nextValue;
    onCommit?.(nextValue, event);
    onAfterChange?.(nextValue, event);
  };

  const handleChange = event => {
    const nextValue = event.target.value;
    setDraft(nextValue);
    if (!composingRef.current) {
      commit(nextValue, event);
    }
  };

  const handleCompositionStart = () => {
    composingRef.current = true;
  };

  const handleCompositionEnd = event => {
    composingRef.current = false;
    const nextValue = event.target.value;
    setDraft(nextValue);
    commit(nextValue, event);
  };

  const Tag = as === 'input' ? 'input' : 'textarea';
  return (
    <Tag
      ref={setRef}
      value={draft}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onKeyDown={onKeyDown}
      {...rest}
    />
  );
});

/** 模型选择：空值表示跟随「设置」中的默认模型；选项来自设置里的多模型配置 */
function LlmSelect({ id, value = '', label = '生成模型', disabled = false }) {
  const ctx = useContext(NodeCtx);
  const profiles = ctx.llmProfiles || [];
  const active = profiles.find(profile => profile.id === ctx.activeLlmId) || profiles[0];
  const current = profiles.find(profile => profile.id === value);
  const missing = Boolean(value && !current);
  return <label>{label}<select className="n-input nodrag" value={value} disabled={disabled} onChange={e => ctx.updateNodeData(id, { llmId: e.target.value })}>
    <option value="">默认模型{active ? ` · ${active.name || active.model}${active.model ? `（${active.model}）` : ''}` : ''}</option>
    {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name || profile.model || profile.id}（{profile.model || '未填模型名'}）</option>)}
    {missing && <option value={value}>已失效模型（{value}）</option>}
  </select></label>;
}

function ActionDock({ actions = [] }) {
  const [open, setOpen] = React.useState(null);
  const [placement, setPlacement] = React.useState('above');
  const dockRef = React.useRef(null);
  const primary = actions.find(action => action.primary);
  const secondary = actions.filter(action => action !== primary);
  const runPrimary = action => {
    const run = action?.onClick || action?.items?.[0]?.onClick;
    if (!run || action.disabled) return;
    run();
    setOpen(null);
  };
  React.useEffect(() => {
    if (!open) return undefined;
    const close = event => {
      if (event.key === 'Escape' || (event.type === 'pointerdown' && !dockRef.current?.contains(event.target))) setOpen(null);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  React.useLayoutEffect(() => {
    if (!open) return;
    const dock = dockRef.current;
    const sheet = dock?.querySelector('.action-sheet');
    if (!dock || !sheet) return;
    const dockRect = dock.getBoundingClientRect();
    const sheetHeight = sheet.getBoundingClientRect().height;
    const above = dockRect.top;
    const below = window.innerHeight - dockRect.bottom;
    setPlacement(above >= sheetHeight + 16 || above >= below ? 'above' : 'below');
  }, [open]);
  const active = actions.find(action => action.id === open);
  return <div className="action-dock nodrag" ref={dockRef}>
    <div className="action-tools">{secondary.map(action => <button
      type="button"
      key={action.id}
      className={`action-tool ${open === action.id ? 'active' : ''}`}
      title={action.label}
      aria-label={action.label}
      onClick={() => setOpen(open === action.id ? null : action.id)}
      aria-expanded={open === action.id}
      aria-haspopup={action.panel ? 'dialog' : 'menu'}
    ><UiIcon name={action.icon || 'more'} /></button>)}</div>
    {primary && <button type="button" className="action-primary" disabled={primary.disabled} onClick={() => runPrimary(primary)} aria-label={primary.ariaLabel || primary.label}>{primary.label}</button>}
    {active && <div className={`action-sheet ${active.panel ? 'settings-sheet' : ''} open-${placement}`} role={active.panel ? 'dialog' : 'menu'} aria-label={active.label}>
      {active.panel || active.items?.map(item => <button type="button" role="menuitem" key={item.id} className="sheet-item" onClick={() => { item.onClick(); setOpen(null); }}>
        {item.icon && <UiIcon name={item.icon} />}<span>{item.label}</span>
      </button>)}
    </div>}
  </div>;
}

function Shell({ type, id, selected, children, extraClass = '' }) {
  const ctx = useContext(NodeCtx);
  const meta = TYPE_META[type];
  return (
    <div className={`node ${extraClass} ${selected ? 'selected' : ''}`} style={{ '--node-accent': meta.color }} onContextMenu={e => {
      if (e.target.closest('textarea, input, select, button, [contenteditable="true"]')) return;
      e.stopPropagation();
      ctx.openNodeMenu?.(e, id);
    }}>
      <div className="node-head">
        <span className="n-dot" />
        <span className="n-type">{meta.label}</span>
        <span className="n-title" />
        <button type="button" className="n-cut" title="断开连线" aria-label="断开连线" onClick={() => ctx.disconnectNode(id)}><UiIcon name="unlink" size={14} /></button>
        <button type="button" className="n-del" title="删除节点" aria-label="删除节点" onClick={() => ctx.deleteNode(id)}><UiIcon name="close" size={14} /></button>
      </div>
      <div className="node-body">{children}</div>
    </div>
  );
}

/* ── 知识库节点 ── */
function KbNodeInner({ id, selected }) {
  const ctx = useContext(NodeCtx);
  const kb = ctx.brand?.kb || [];
  return (
    <Shell type="kb" id={id} selected={selected}>
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <span className="n-chip n-chip-kb">引用品牌知识库 · {kb.length} 条</span>
      <div className="kb-content">
        {kb.length ? kb.map(k => k.name).join('、') : '知识库为空，点击下方按钮添加资料'}
      </div>
      <ActionDock actions={[{ id: 'manage', label: '管理知识库', primary: true, onClick: ctx.openKb }]} />
    </Shell>
  );
}

/* ── 文本节点 ── */
function TextNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const textAssets = (ctx.assets || []).filter(asset => asset.kind === 'text');
  const assetItems = textAssets.map(asset => ({
    id: `asset-${asset.id}`,
    label: `插入：${asset.name || '文本素材'}`,
    icon: 'copy',
    onClick: () => ctx.updateNodeData(id, { content: asset.content || '', sourceAssetId: asset.id }),
  }));
  return (
    <Shell type="text" id={id} selected={selected}>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <NodeTextField
        className="nodrag nowheel"
        placeholder="输入文本，或作为上游素材传给生成节点"
        value={data.content || ''}
        onCommit={value => ctx.updateNodeData(id, { content: value })}
      />
      <ActionDock actions={[{ id: 'add', label: '添加或复制', icon: 'plus', items: [
        { id: 'upload', label: '从电脑上传', icon: 'upload', onClick: () => document.getElementById(`text-upload-${id}`)?.click() },
        { id: 'copy', label: '复制文本内容', icon: 'copy', onClick: () => ctx.copyContent(data.content || '') },
        ...(assetItems.length ? [{ id: 'assets', label: '从文本素材库插入', icon: 'copy', items: assetItems }] : []),
      ] }]} />
      <input id={`text-upload-${id}`} className="hidden-file" type="file" accept=".txt,.md,.markdown,.docx" onChange={e => ctx.importTextFile(id, e)} />
    </Shell>
  );
}

/* ── 生成节点 ── */
function GenNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const running = data.state === 'running';
  const [showRefs, setShowRefs] = React.useState(false);
  const reqRef = React.useRef(null);
  const insertRef = node => {
    const el = reqRef.current; const value = el?.value ?? (data.requirement || '');
    const start = el?.selectionStart ?? value.length;
    const at = value.lastIndexOf('@', start - 1);
    const token = buildNodeMention(node);
    const next = at >= 0 ? value.slice(0, at) + token + ' ' + value.slice(start) : value + token + ' ';
    ctx.updateNodeData(id, { requirement: next }); setShowRefs(false);
    requestAnimationFrame(() => { if (el) { el.focus(); const pos = (at >= 0 ? at : value.length) + token.length + 1; el.setSelectionRange(pos, pos); } });
  };
  return (
    <Shell type="gen" id={id} selected={selected} extraClass={`wide ${running ? 'node-generating' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <NodeTextField
        ref={reqRef}
        className="node-requirement nodrag nowheel"
        placeholder="输入生成要求，按 @ 引用节点内容，例如：@知识库 @行业文章，模仿 @文本节点 的格式生成宣传文稿"
        value={data.requirement || ''}
        onCommit={value => ctx.updateNodeData(id, { requirement: value })}
        onAfterChange={(value, e) => setShowRefs(value.slice(0, e?.target?.selectionStart ?? value.length).endsWith('@'))}
        onKeyDown={e => { if (e.key === '@' || (e.shiftKey && e.key === '2')) { setShowRefs(true); ctx.setMentionQuery?.(''); } }}
      />
      {showRefs && <div className="mention-menu nodrag nopan" onMouseDown={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}><input autoFocus className="mention-search nodrag nopan" placeholder="搜索节点或内容" aria-label="搜索引用节点" onChange={e => ctx.setMentionQuery?.(e.target.value)} />{(ctx.referenceNodes || []).filter(n => n.id !== id && (!ctx.mentionQuery || `${n.label} ${n.preview}`.includes(ctx.mentionQuery))).map(n => <button type="button" className="mention-option nodrag nopan" key={n.id} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }} onClick={e => { e.stopPropagation(); insertRef(n); }}><b>{n.label || n.type}</b><small>{n.preview || '暂无内容'}</small></button>)}</div>}
      <ActionDock actions={[
        { id: 'view', label: running ? '生成完成后可编辑' : data.result ? '查看并编辑文章' : '查看文章（暂无内容）', icon: 'expand', items: [
          { id: 'open', label: running ? '正在生成，完成后即可编辑' : data.result ? '查看并编辑文章' : '暂无生成内容，请先运行生成', icon: 'expand', onClick: () => running ? ctx.toast('文章正在生成，完成后即可编辑') : data.result ? ctx.openArticleEditor(id) : ctx.toast('暂无生成内容，请先运行生成') },
        ] },
        { id: 'settings', label: '生成设置', icon: 'sliders', panel: <div className="node-settings-panel">
          <LlmSelect id={id} value={data.llmId || ''} />
          <label>主题<NodeTextField as="input" className="n-input nodrag" placeholder="留空则由模型自选角度" value={data.topic || ''} onCommit={value => ctx.updateNodeData(id, { topic: value })} /></label>
          <label>内容方案<select className="n-input nodrag" value={data.profileId || ''} onChange={e => ctx.updateNodeData(id, { profileId: e.target.value })}>
            <option value="">按任务自由创作</option>
            {profilesForScope(ctx.contentProfiles, 'text').map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select></label>
          <div className="node-settings-grid">
            <label>字数<input type="number" min="100" step="100" value={data.words ?? 800} onChange={e => ctx.updateNodeData(id, { words: +e.target.value })} /></label>
            <label>篇数<input type="number" min="1" max="5" value={data.count ?? 1} onChange={e => ctx.updateNodeData(id, { count: +e.target.value })} /></label>
          </div>
          <label>格式<select value={data.format || 'Markdown'} onChange={e => ctx.updateNodeData(id, { format: e.target.value })}><option>Markdown</option><option>纯文本</option><option>带 FAQ 小节</option></select></label>
          <label>生成模式<select className="n-input nodrag" value={data.genMode || 'refined'} onChange={e => ctx.updateNodeData(id, { genMode: e.target.value })}>
            <option value="refined">GEO 精写（大纲 → 正文 → 质检）</option>
            <option value="fast">快速直出（单轮流式）</option>
          </select></label>
          {(data.genMode || 'refined') === 'refined' && <label className="node-check-row"><input type="checkbox" checked={data.autoRefine !== false} onChange={e => ctx.updateNodeData(id, { autoRefine: e.target.checked })} /><span>低分稿自动二轮去 AI 味精修</span></label>}
          {data.profileId && <button className="node-settings-link" onClick={() => ctx.openProfile?.(data.profileId)}>查看当前内容方案</button>}
        </div> },
        { id: 'more', label: '更多操作', icon: 'more', items: [
          { id: 'refine', label: '一键 GEO 精修', icon: 'spark', onClick: () => !running && ctx.refineNode?.(id) },
          { id: 'copy', label: '复制内容', icon: 'copy', onClick: () => { navigator.clipboard?.writeText(data.result || ''); ctx.toast('已复制内容'); } },
          { id: 'save', label: '保存 Markdown', icon: 'save', onClick: () => ctx.saveArtifact(id) },
          { id: 'export', label: '打开导出面板', icon: 'export', onClick: () => ctx.openExport(id) },
        ] },
        { id: 'run', label: running ? '生成中…' : '生成', primary: true, disabled: running, onClick: () => !running && ctx.runNode(id) },
      ]} />
      {running && <div className="progress"><i className="indeterminate" /></div>}
      {running && data.stageText && <div className="gen-stage-hint">{data.stageText}</div>}
      {data.state === 'error' && <div className="n-error">{data.error || '上次生成失败，请检查设置后重试'}</div>}
      {!running && data.geoAudit && <div className={`geo-audit-bar ${data.geoAudit.score >= 85 ? 'good' : data.geoAudit.score >= 68 ? 'warn' : 'bad'}`}>
        <span className="geo-audit-score" title={(data.geoAudit.issues || []).map(i => i.message).join('\n') || '各项 GEO 指标表现良好'}>
          GEO {data.geoAudit.score}分 · {data.geoAudit.grade}{data.geoAudit.issues?.length ? `（${data.geoAudit.issues.length} 项待优化）` : ''}
        </span>
        <button type="button" className="geo-audit-refine nodrag" onClick={() => ctx.refineNode?.(id)}>一键精修</button>
      </div>}
      {data.result && <button type="button" className="gen-result article-preview nodrag" disabled={running} onClick={() => !running && ctx.openArticleEditor(id)} aria-label={running ? '文章正在生成，完成后即可编辑' : '查看并编辑生成结果'}>
        <span className="article-preview-text">{data.result}</span>
        <span className="article-preview-open"><UiIcon name="expand" size={14} />查看并编辑全文</span>
      </button>}
    </Shell>
  );
}

/* ── 图片结构分析节点 ── */
function ImageStructureNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const running = data.state === 'running';
  return (
    <Shell type="image-structure" id={id} selected={selected} extraClass="wide">
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <div className="structure-description">连接图片节点或图片结果后，分析构图、主体、风格、色彩、文字区域和可生成提示词。</div>
      <ActionDock actions={[
        { id: 'settings', label: '分析设置', icon: 'sliders', panel: <div className="node-settings-panel">
          <LlmSelect id={id} value={data.llmId || ''} label="视觉模型" disabled={running} />
        </div> },
        { id: 'run', label: running ? '分析中…' : '分析图片结构', primary: true, disabled: running, onClick: () => !running && ctx.runImageStructure(id) },
      ]} />
      {running && <div className="progress"><i className="indeterminate" /></div>}
      {data.state === 'error' && <div className="n-error">{data.error || '图片结构分析失败，请检查上游图片和视觉模型配置'}</div>}
      {data.result && <div className="gen-result structure-result nowheel">{data.result}</div>}
      {data.prompt && <textarea className="nodrag nowheel structure-prompt" value={data.prompt} onChange={event => ctx.updateNodeData(id, { prompt: event.target.value })} aria-label="可编辑图片生成提示词" />}
    </Shell>
  );
}

/* ── 内容结构分析节点 ── */
function StructureNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const running = data.state === 'running';
  return (
    <Shell type="structure" id={id} selected={selected} extraClass="wide">
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <div className="structure-description">连接文章、链接或生成结果节点后，分析标题层级、段落功能、证据和可优化点。</div>
      <ActionDock actions={[
        { id: 'settings', label: '分析设置', icon: 'sliders', panel: <div className="node-settings-panel">
          <LlmSelect id={id} value={data.llmId || ''} label="分析模型" disabled={running} />
        </div> },
        { id: 'run', label: running ? '分析中…' : '分析结构', primary: true, disabled: running, onClick: () => !running && ctx.runStructure(id) },
      ]} />
      {running && <div className="progress"><i className="indeterminate" /></div>}
      {data.state === 'error' && <div className="n-error">{data.error || '结构分析失败，请检查模型配置和上游内容'}</div>}
      {data.result && <div className="gen-result structure-result nowheel">{data.result}</div>}
    </Shell>
  );
}

/* ── 链接提取节点 ── */
function LinkNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const busy = data.state === 'extracting';
  const fullContent = data.content || '';
  return (
    <Shell type="link" id={id} selected={selected} extraClass="wide">
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <NodeTextField
        as="input"
        className="n-input nodrag"
        placeholder="https:// 粘贴文章链接"
        value={data.url || ''}
        onCommit={value => ctx.updateNodeData(id, { url: value })}
      />
      <ActionDock actions={[
        { id: 'more', label: '更多操作', icon: 'more', items: [{ id: 'copy', label: '复制正文', icon: 'copy', onClick: () => ctx.copyContent(data.content || '') }] },
        { id: 'extract', label: busy ? '抓取中…' : '提取', primary: true, disabled: busy, onClick: () => !busy && ctx.runExtract(id, data.url) },
      ]} />
      {busy && <div className="progress"><i className="indeterminate" /></div>}
      {data.state === 'error' && <div className="n-error">提取失败，请检查链接是否可访问</div>}
      {fullContent && <div className="link-full-content nowheel">{fullContent}</div>}
      {fullContent && <div className="link-content-meta">已提取 {fullContent.length.toLocaleString()} 字 · 下游节点使用完整正文</div>}
    </Shell>
  );
}

/* ── 图片节点（二期占位） ── */
function TextResultNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const content = data.content || '';
  return <Shell type="text-result" id={id} selected={selected} extraClass="wide result-node">
    <Handle type="target" position={Position.Left} /><Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
    <button type="button" className="gen-result article-preview nodrag" onClick={() => ctx.openArticleEditor(id)} aria-label="查看并编辑文章">
      <span className="article-preview-text">{content || '暂无文章内容'}</span>
      <span className="article-preview-open"><UiIcon name="expand" size={14} />查看并编辑全文</span>
    </button>
    <ActionDock actions={[
      { id: 'expand', label: '查看并编辑文章', icon: 'expand', items: [{ id: 'open', label: '查看并编辑文章', icon: 'expand', onClick: () => ctx.openArticleEditor(id) }] },
      { id: 'more', label: '更多操作', icon: 'more', items: [
        { id: 'save', label: '保存', icon: 'save', onClick: () => ctx.saveArtifact(id) },
        { id: 'export', label: '导出', icon: 'export', onClick: () => ctx.openExport(id) },
        { id: 'copy', label: '复制', icon: 'copy', onClick: () => navigator.clipboard?.writeText(content) },
      ] },
    ]} />
  </Shell>;
}

function ImageResultNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const [expanded, setExpanded] = React.useState(false);
  const images = data.images || [];
  return <Shell type="image-result" id={id} selected={selected} extraClass="wide result-node">
    <Handle type="target" position={Position.Left} /><Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
    {expanded && <div className="image-grid expanded">{images.map((image, index) => <a key={image.path || index} href={image.url} target="_blank" rel="noreferrer" title={image.path} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); ctx.openImageMenu?.(e, image.path); }}><img src={image.url} alt={`生成图片 ${index + 1}`} /></a>)}</div>}
    <ActionDock actions={[
      { id: 'expand', label: expanded ? '收起图片' : `打开图片（${images.length} 张）`, icon: 'expand', items: [{ id: 'toggle', label: expanded ? '收起图片' : `打开图片（${images.length} 张）`, icon: 'expand', onClick: () => setExpanded(v => !v) }] },
      { id: 'more', label: '图片操作', icon: 'more', items: [
        { id: 'save', label: '打开图片目录', icon: 'save', onClick: () => images[0] && ctx.openFolder?.(images[0].path) },
        { id: 'add-assets', label: '加入图片素材库', icon: 'plus', onClick: () => {
          const added = images.filter(image => image?.path).reduce((count, image, index) => count + (ctx.addAsset?.({ kind: 'image', name: image.name || `生成图片 ${index + 1}`, path: image.path, source: '图片节点生成' }) ? 1 : 0), 0);
          ctx.toast(added ? `已加入 ${added} 张图片素材` : '图片素材添加失败');
        } },
        { id: 'copy', label: '复制第一张图片', icon: 'copy', onClick: () => images[0] && ctx.copyImage?.(images[0].path) },
        { id: 'open', label: '打开第一张图片', icon: 'export', onClick: () => images[0] && window.open(images[0].url, '_blank') },
      ] },
    ]} />
  </Shell>;
}

function ImageNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const busy = data.state === 'running';
  const [referencePreviews, setReferencePreviews] = React.useState([]);
  const imageAssets = (ctx.assets || []).filter(asset => asset.kind === 'image');
  const selectedImageAsset = imageAssets.find(asset => asset.id === data.assetId);
  const imageSources = Array.isArray(data.imageSources) && data.imageSources.length
    ? data.imageSources.filter(source => source?.path)
    : (data.assetPath || data.referencePath || selectedImageAsset?.path
      ? [{ path: data.assetPath || data.referencePath || selectedImageAsset?.path, assetId: data.assetId || '', name: selectedImageAsset?.name || '图片素材', role: data.assetRole || 'material' }]
      : []);
  const imagePaths = imageSources.map(source => source.path).filter(Boolean);
  const imagePath = imagePaths[0] || '';
  const selectedAssetValue = selectedImageAsset ? data.assetId : imagePath ? '__existing-image__' : '';
  const assetRole = data.assetRole || (data.assetId ? 'material' : 'reference');
  const update = patch => ctx.updateNodeData(id, patch);
  React.useEffect(() => {
    let alive = true;
    if (!imagePaths.length) { setReferencePreviews([]); return () => { alive = false; }; }
    Promise.all(imagePaths.map(path => window.geoApi.readImageDataUrl(path).catch(() => '')))
      .then(urls => { if (alive) setReferencePreviews(urls.filter(Boolean)); });
    return () => { alive = false; };
  }, [JSON.stringify(imagePaths)]);
  const uploadReference = async event => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    const valid = files.filter(file => ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) && file.size <= 10 * 1024 * 1024);
    if (!valid.length) return ctx.toast('请选择 10MB 以内的 PNG、JPEG 或 WebP 图片');
    try {
      const uploaded = [];
      for (const file of valid) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('图片读取失败'));
          reader.readAsDataURL(file);
        });
        const assetPath = await window.geoApi.saveReferenceImage({ brandDir: ctx.brand?.name || '默认', name: file.name, dataUrl });
        const asset = ctx.addAsset?.({ kind: 'image', name: file.name || '图片素材', path: assetPath, source: '图片节点上传' });
        uploaded.push({ assetId: asset?.id || '', path: assetPath, name: file.name || '图片素材', role: 'material' });
      }
      const nextSources = [...imageSources, ...uploaded];
      update({
        imageSources: nextSources,
        assetId: nextSources[0]?.assetId || '',
        assetPath: nextSources[0]?.path || '',
        referencePath: nextSources[0]?.path || '',
        assetRole: 'material',
        referenceAnalysis: null,
        referencePrompt: '',
        referenceAnalysisState: '',
        referenceAnalysisError: '',
      });
      ctx.toast(`已添加 ${uploaded.length} 张图片素材${valid.length < files.length ? `，跳过 ${files.length - valid.length} 张` : ''}`);
    } catch (err) {
      ctx.toast('图片素材保存失败：' + String(err.message || err).slice(0, 120));
    }
  };
  const imagePresets = buildImagePresets({
    presets: ctx.presets || [], rules: ctx.rules || [], legacyPairs: [data],
  }).filter(preset => preset.kind === 'image');
  const currentPreset = findImagePreset(imagePresets, data.presetId, data.ruleId);
  const storePreset = preset => {
    if (!(ctx.presets || []).some(item => item.id === preset.id)) {
      ctx.mutateStore(s => { s.settings.presets = [...(s.settings.presets || []), preset]; });
    }
  };
  const presetRole = preset => preset?.role === 'reference'
    || preset?.id === 'system-image-reference'
    || preset?.legacyRuleId === 'rule-image-reference'
    ? 'reference'
    : (preset?.role || assetRole || 'material');
  const selectedImageScheme = currentPreset?.id || '';
  const updateImageScheme = event => {
    const preset = imagePresets.find(item => item.id === event.target.value);
    if (!preset) return;
    storePreset(preset);
    update({ assetRole: presetRole(preset), presetId: preset.id, ruleId: '' });
  };
  return (
    <Shell type="img" id={id} selected={selected} extraClass={`wide ${busy ? 'node-generating' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <NodeTextField
        className="nodrag nowheel image-prompt"
        placeholder="描述想生成的图片；可选择图片素材或连接文章/图片节点"
        value={data.prompt || ''}
        onCommit={value => update({ prompt: value })}
      />
      <input id={`image-upload-${id}`} className="hidden-file" type="file" accept="image/*" multiple onChange={uploadReference} />
      <div className="image-node-actions nodrag nopan">
        <button type="button" className="node-inline-action" disabled={!imagePath || data.referenceAnalysisState === 'running'} onClick={() => imagePath && data.referenceAnalysisState !== 'running' && ctx.analyzeReferenceImage?.(id)}>
          {data.referenceAnalysisState === 'running' ? '分析中…' : '分析图片结构'}
        </button>
        <button type="button" className="node-inline-action primary" disabled={busy} onClick={() => !busy && ctx.runImage(id)}>
          {busy ? '生成中…' : '生成图片'}
        </button>
      </div>
      <ActionDock actions={[
        { id: 'reference', label: imagePath ? '图片素材' : '添加图片素材', icon: 'plus', items: [
          { id: 'upload', label: imagePath ? '继续添加图片' : '上传图片素材', icon: 'upload', onClick: () => document.getElementById(`image-upload-${id}`)?.click() },
          { id: 'analyze', label: data.referenceAnalysisState === 'running' ? '分析中…' : '分析图片结构', icon: 'sliders', onClick: () => data.referenceAnalysisState !== 'running' && imagePath && ctx.analyzeReferenceImage?.(id) },
        ] },
        { id: 'settings', label: '图片设置', icon: 'sliders', panel: <div className="node-settings-panel">
          <LlmSelect id={id} value={data.llmId || ''} label="图片分析模型" disabled={busy || data.referenceAnalysisState === 'running'} />
          <label>图片素材<select className="nodrag" value={selectedAssetValue} onChange={event => {
            const asset = imageAssets.find(item => item.id === event.target.value);
            if (event.target.value === '__existing-image__') return;
            update(asset ? { imageSources: [{ assetId: asset.id, path: asset.path, name: asset.name || '图片素材', role: 'material' }], assetId: asset.id, assetPath: asset.path, referencePath: asset.path, assetRole: 'material', referenceAnalysis: null, referencePrompt: '', referenceAnalysisState: '', referenceAnalysisError: '' } : { imageSources: [], assetId: '', assetPath: '', referencePath: '', assetRole: 'material', referenceAnalysis: null, referencePrompt: '', referenceAnalysisState: '', referenceAnalysisError: '' });
          }}>
            <option value="">未选择素材（可直接上传）</option>
            {imagePath && !selectedImageAsset && <option value="__existing-image__">当前图片（未加入素材库）</option>}
            {imageAssets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
          </select></label>
          <label>图片方案<select className="nodrag" value={selectedImageScheme} onChange={updateImageScheme} aria-label="图片生成方案">
            {imagePresets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}（{presetRole(preset) === 'reference' ? '视觉参考' : '生成素材'}）</option>)}
          </select></label>
          {currentPreset && <button className="node-settings-link" onClick={() => { storePreset(currentPreset); ctx.openImagePreset?.(currentPreset.id); }}>查看当前图片方案</button>}
          <fieldset><legend>宽高比</legend><div className="node-segments ratio-segments">{['1:1', '9:16', '16:9', '3:4'].map(ratio => <button type="button" key={ratio} className={(data.ratio || '1:1') === ratio ? 'active' : ''} onClick={() => update({ ratio })}>{ratio}</button>)}</div></fieldset>
          <fieldset><legend>生成数量（1–{MAX_IMAGE_COUNT}，按场景逐张生成）</legend><div className="node-segments">{[1, 2, 4, 8].map(count => <button type="button" key={count} className={(data.count ?? 1) === count ? 'active' : ''} onClick={() => update({ count })}>{count}</button>)}</div><label className="image-count-custom"><span>自定义</span><input type="number" min="1" max={MAX_IMAGE_COUNT} step="1" value={data.count ?? 1} onChange={event => update({ count: Math.max(1, Math.min(MAX_IMAGE_COUNT, Math.floor(Number(event.target.value)) || 1)) })} aria-label={`自定义生成数量，1 到 ${MAX_IMAGE_COUNT} 张`} /></label></fieldset>
        </div> },
      ]} />
      {!!referencePreviews.length && <div className="image-reference-frame"><div className="image-reference-grid">{referencePreviews.map((preview, index) => <img key={`${preview.slice(0, 24)}-${index}`} className="image-reference" src={preview} alt={`图片素材预览 ${index + 1}`} />)}</div><small className="image-reference-count">{imageSources.length} 张图片素材</small></div>}
      {data.referenceAnalysisState === 'error' && <div className="n-error">{data.referenceAnalysisError || '图片结构分析失败'}</div>}
      {data.referenceAnalysis && <div className="reference-analysis-summary"><b>图片结构分析</b><span>构图：{data.referenceAnalysis.composition}</span><span>风格：{data.referenceAnalysis.style}</span><span>配色：{data.referenceAnalysis.palette}</span><span>字体排版：{data.referenceAnalysis.typography}</span><span>比例：{data.referenceAnalysis.aspectRatio || '未识别'}</span><textarea className="nodrag nowheel" value={data.referencePrompt || ''} onChange={e => update({ referencePrompt: e.target.value })} placeholder="可编辑的图片结构提示词" /></div>}
      {busy && <div className="progress"><i className="indeterminate" /></div>}
      {busy && data.imageProgress && <div className="detect-progress">正在生成图片 {data.imageProgress.done}/{data.imageProgress.total}，按上游内容顺序衔接场景</div>}
      {data.state === 'error' && <div className="n-error" title={data.error || ''}>{data.error ? friendlyError(data.error).text : '生成失败，请检查图片服务设置'}</div>}
      {!!data.images?.length && <div className="image-grid">{data.images.map((image, index) =>
        <a key={image.path || index} href={image.url} target="_blank" rel="noreferrer" title={image.path || '生成图片'} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); ctx.openImageMenu?.(e, image.path); }}>
          <img src={image.url} alt={`生成图片 ${index + 1}`} />
        </a>
      )}</div>}
    </Shell>
  );
}

/* ── 检测节点（多平台巡检） ── */
const DETECT_PLATFORMS = [
  { name: 'doubao', displayName: '豆包' },
  { name: 'yuanbao', displayName: '腾讯元宝' },
  { name: 'deepseek', displayName: 'DeepSeek' },
  { name: 'qwen', displayName: '通义千问' },
  { name: 'ernie', displayName: '文心一言' },
];

function DetectNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const running = data.state === 'running';
  const p = data.progress || {};
  const doneCount = (data.results || []).filter(r => !r.error).length;
  const errCount = (data.results || []).filter(r => r.error).length;
  const current = DETECT_PLATFORMS.find(item => item.name === (data.platforms?.[0] || 'doubao')) || DETECT_PLATFORMS[0];
  const selectPlatform = name => ctx.updateNodeData(id, { platforms: [name] });
  return (
    <Shell type="detect" id={id} selected={selected} extraClass="wide">
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
      <NodeTextField
        className="nodrag nowheel image-prompt"
        placeholder="问题清单（一行一个问题）；也可连接上游文本节点自动取行"
        value={data.questions || ''}
        onCommit={value => ctx.updateNodeData(id, { questions: value })}
      />
      <ActionDock actions={[
        { id: 'settings', label: '巡检设置', icon: 'sliders', panel: <div className="node-settings-panel">
          <label>品牌词<NodeTextField as="input" placeholder="默认取当前品牌名" value={data.brandKeywords || ''} onCommit={value => ctx.updateNodeData(id, { brandKeywords: value })} /></label>
          <label>竞品词<NodeTextField as="input" placeholder="逗号分隔" value={data.competitors || ''} onCommit={value => ctx.updateNodeData(id, { competitors: value })} /></label>
          <label>检测平台<select className="nodrag" value={current.name} onChange={e => selectPlatform(e.target.value)} disabled={running}>
            {DETECT_PLATFORMS.map(item => <option key={item.name} value={item.name}>{item.displayName}</option>)}
          </select></label>
          <LlmSelect id={id} value={data.llmId || ''} label="报告判读模型" disabled={running} />
        </div> },
        ...(running ? [{ id: 'cancel', label: '取消巡检', icon: 'stop', items: [{ id: 'cancel-now', label: '取消巡检', icon: 'stop', onClick: () => ctx.cancelDetect() }] }] : []),
        { id: 'more', label: '报告操作', icon: 'more', items: [
          { id: 'copy', label: '复制报告', icon: 'copy', onClick: () => { navigator.clipboard?.writeText(data.report || ''); ctx.toast('已复制报告'); } },
          { id: 'save', label: '保存报告', icon: 'save', onClick: () => ctx.saveArtifact(id) },
          { id: 'export', label: '打开导出面板', icon: 'export', onClick: () => ctx.openExport(id) },
        ] },
        { id: 'run', label: running ? `巡检中 ${p.index + 1}/${p.total || '?'}` : '开始巡检', primary: true, disabled: running, onClick: () => !running && ctx.runDetect(id) },
      ]} />
      {running && <div className="progress"><i className="indeterminate" /></div>}
      {running && p.question && <div className="detect-progress nowheel">第 {p.index + 1}/{p.total} 问：{String(p.question).slice(0, 30)}</div>}
      {data.state === 'error' && <div className="n-error" title={data.error || ''}>{data.error ? friendlyError(data.error).text : '巡检失败，请检查网络或登录状态'}</div>}
      {data.state === 'done' && data.report && <div className="gen-result nowheel">{data.report.slice(0, 240)}{data.report.length > 240 ? '…' : ''}</div>}
      {data.state === 'done' && <div className="detect-summary">成功 {doneCount} 问，失败 {errCount} 问｜截图 {data.screenshots?.length || 0} 张</div>}
    </Shell>
  );
}

/* ── 检测结果节点（报告 + 巡检截图） ── */
function DetectResultNodeInner({ id, data, selected }) {
  const ctx = useContext(NodeCtx);
  const [expanded, setExpanded] = React.useState(false);
  const shots = data.screenshots || [];
  return <Shell type="detect-result" id={id} selected={selected} extraClass="wide result-node">
    <Handle type="target" position={Position.Left} /><Handle type="source" position={Position.Right} /><span className="connect-hint" aria-hidden="true">拖拽连接</span>
    <div className={`gen-result ${expanded ? 'expanded' : ''} nowheel`}>{data.content || ''}</div>
    {expanded && !!shots.length && <div className="image-grid expanded">{shots.map((s, i) => <a key={s.path || i} href={s.url} target="_blank" rel="noreferrer" title={s.path}><img src={s.url} alt={`巡检截图 ${i + 1}`} /></a>)}</div>}
    <ActionDock actions={[
      ...(((data.content || '').length > 240 || shots.length) ? [{ id: 'expand', label: expanded ? '收起详情' : '展开报告与截图', icon: 'expand', items: [{ id: 'toggle', label: expanded ? '收起详情' : `展开报告与截图（${shots.length} 张）`, icon: 'expand', onClick: () => setExpanded(v => !v) }] }] : []),
      { id: 'more', label: '更多操作', icon: 'more', items: [
        { id: 'save', label: '保存', icon: 'save', onClick: () => ctx.saveArtifact(id) },
        { id: 'export', label: '导出', icon: 'export', onClick: () => ctx.openExport(id) },
        { id: 'copy', label: '复制', icon: 'copy', onClick: () => navigator.clipboard?.writeText(data.content || '') },
      ] },
    ]} />
  </Shell>;
}

/* memo 化：拖动/流式更新只重渲染目标节点，画布其余节点跳过（React Flow 官方性能实践） */
export const KbNode = memo(KbNodeInner);
export const TextNode = memo(TextNodeInner);
export const GenNode = memo(GenNodeInner);
export const LinkNode = memo(LinkNodeInner);
export const StructureNode = memo(StructureNodeInner);
export const ImageStructureNode = memo(ImageStructureNodeInner);
export const ImageNode = memo(ImageNodeInner);
export const TextResultNode = memo(TextResultNodeInner);
export const ImageResultNode = memo(ImageResultNodeInner);
export const DetectNode = memo(DetectNodeInner);
export const DetectResultNode = memo(DetectResultNodeInner);

export const nodeTypes = {
  kb: KbNode,
  text: TextNode,
  gen: GenNode,
  link: LinkNode,
  structure: StructureNode,
  'image-structure': ImageStructureNode,
  img: ImageNode,
  detect: DetectNode,
  'text-result': TextResultNode,
  'image-result': ImageResultNode,
  'detect-result': DetectResultNode,
};
