import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatWorkflowTime } from './sidebarModel.mjs';

function Icon({ name, size = 16 }) {
  const paths = {
    brand: <><circle cx="12" cy="8" r="3" /><path d="M5.5 19c.8-3.2 3-5 6.5-5s5.7 1.8 6.5 5" /></>,
    file: <><path d="M3.5 6.5h6l2 2h9v10.5a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 19z" /><path d="M3.5 8.5v-3A1.5 1.5 0 0 1 5 4h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v1" /></>,
    prompt: <><path d="M5 4.5h14v11H9l-4 4z" /><path d="M8 8h8M8 11.5h5" /></>,
    text: <><path d="M5 5h14M8 9h8M8 13h8M8 17h5" /></>,
    image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="9" r="1.5" /><path d="m5.5 17 4.5-4 3 2.5 2.5-2 3 3.5" /></>,
    canvas: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M8 4v16M8 10h12" /></>,
    monitor: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 4v2M20 12h-2M12 20v-2M4 12h2" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 13.5v-3l-2-.7-.7-1.7.9-1.9-2.1-2.1-1.9.9-1.7-.7-.7-2h-3l-.7 2-1.7.7-1.9-.9-2.1 2.1.9 1.9-.7 1.7-2 .7v3l2 .7.7 1.7-.9 1.9 2.1 2.1 1.9-.9 1.7.7.7 2h3l.7-2 1.7-.7 1.9.9 2.1-2.1-.9-1.9.7-1.7z" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" /></>,
    chevron: <path d="m8 10 4 4 4-4" />,
    panel: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M9 4v16" /></>,
  };
  return <svg className="side-nav-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function NavSection({ id, icon, label, open, onToggle, action, children }) {
  return <section className={`nav-tree-section ${open ? 'is-open' : ''}`}>
    <div className="nav-tree-heading">
      <button type="button" className="nav-tree-toggle" aria-expanded={open} aria-controls={`${id}-content`} onClick={onToggle}>
        <Icon name={icon} />
        <span>{label}</span>
        <Icon name="chevron" size={14} />
      </button>
      {action}
    </div>
    {open && <div id={`${id}-content`} className="nav-tree-content">{children}</div>}
  </section>;
}

export default function Sidebar({
  store,
  theme = 'light',
  collapsed = false,
  onThemeChange,
  onSwitch,
  onRenameBrand,
  onDeleteBrand,
  onNew,
  onSettings,
  onMonitor,
  onKb,
  onAssets,
  workflowItems,
  activeWorkflowId,
  onSwitchWorkflow,
  onCreateWorkflow,
  onRenameWorkflow,
  onDeleteWorkflow,
  onPreset,
  onCollapse,
}) {
  const [openSections, setOpenSections] = useState({ brand: true, file: true, prompt: true, canvas: true, monitor: true });
  const [canvasMenu, setCanvasMenu] = useState('');
  const [brandMenu, setBrandMenu] = useState('');
  const menuRef = useRef(null);
  const brand = store.brands.find(item => item.id === store.activeBrand);
  const files = brand?.kb || [];
  const canvasItems = useMemo(() => workflowItems.map((item, index) => ({
    ...item,
    displayTime: formatWorkflowTime(item.createdAt, { fallbackIndex: index }),
  })), [workflowItems]);
  const toggle = id => setOpenSections(value => ({ ...value, [id]: !value[id] }));

  useEffect(() => {
    if (!canvasMenu && !brandMenu) return undefined;
    const close = event => {
      if (!menuRef.current?.contains(event.target)) {
        setCanvasMenu('');
        setBrandMenu('');
      }
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [canvasMenu, brandMenu]);

  return <aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <header className="side-brand-head">
      <div className="side-brand-identity">
        <span className="side-app-mark" aria-hidden="true">S</span>
        <span className="side-brand-copy"><strong translate="no">SpiderGEO</strong><small>品牌内容工作台</small></span>
      </div>
      <button className="side-collapse" type="button" aria-label={collapsed ? '展开侧栏' : '收起侧栏'} title={collapsed ? '展开侧栏' : '收起侧栏'} onClick={() => onCollapse?.(!collapsed)}><Icon name="panel" /></button>
    </header>

    <div className="sidebar-scroll">
      <NavSection id="brand-section" icon="brand" label="品牌" open={openSections.brand} onToggle={() => toggle('brand')}
        action={<button type="button" className="nav-heading-action" aria-label="新建品牌" title="新建品牌" onClick={onNew}><Icon name="plus" size={15} /></button>}>
        {store.brands.map((item, index) => {
          const displayTime = formatWorkflowTime(item.createdAt, { fallbackIndex: index });
          return <div className={`brand-nav-row ${item.id === store.activeBrand ? 'active' : ''}`} key={item.id}>
            <button type="button" className="nav-tree-item brand-nav-main" aria-current={item.id === store.activeBrand ? 'page' : undefined} onClick={() => onSwitch(item.id)}>
              <span className="brand-avatar" style={{ background: item.color }}>{item.name.slice(0, 1)}</span>
              <span className="nav-item-label">{item.name}</span>
              <time>{displayTime}</time>
            </button>
            <button type="button" className="canvas-nav-more" aria-label={`管理品牌 ${item.name}`} aria-expanded={brandMenu === item.id} onClick={event => { event.stopPropagation(); setCanvasMenu(''); setBrandMenu(value => value === item.id ? '' : item.id); }}><Icon name="more" /></button>
            {brandMenu === item.id && <div className="canvas-nav-menu" ref={menuRef}>
              <button type="button" onClick={() => { onRenameBrand?.(item.id); setBrandMenu(''); }}>重命名</button>
              <button type="button" className="danger" onClick={() => { onDeleteBrand?.(item.id); setBrandMenu(''); }}>删除</button>
            </div>}
          </div>;
        })}
      </NavSection>

      <NavSection id="file-section" icon="file" label="文件" open={openSections.file} onToggle={() => toggle('file')}>
        <button type="button" className="nav-tree-item" onClick={() => onAssets?.('image')}><Icon name="image" /><span className="nav-item-label">图片素材库</span><small>{(brand?.assets || []).filter(asset => asset.kind === 'image').length}</small></button>
        <button type="button" className="nav-tree-item" onClick={() => onAssets?.('text')}><Icon name="text" /><span className="nav-item-label">文本素材库</span><small>{(brand?.assets || []).filter(asset => asset.kind === 'text').length}</small></button>
        {files.length ? files.map(file => <button type="button" className="nav-tree-item" key={file.id} onClick={onKb} title={file.name}>
          <Icon name="file" /><span className="nav-item-label">{file.name}</span>
        </button>) : <button type="button" className="nav-tree-item nav-empty-item" onClick={onKb}><Icon name="file" /><span className="nav-item-label">暂无文件</span></button>}
      </NavSection>

      <NavSection id="prompt-section" icon="prompt" label="提示词" open={openSections.prompt} onToggle={() => toggle('prompt')}>
        <button type="button" className="nav-tree-item" onClick={onPreset}><Icon name="text" /><span className="nav-item-label">文本提示词</span></button>
        <button type="button" className="nav-tree-item" onClick={onPreset}><Icon name="image" /><span className="nav-item-label">图片提示词</span></button>
      </NavSection>

      <NavSection id="canvas-section" icon="canvas" label="画布" open={openSections.canvas} onToggle={() => toggle('canvas')}
        action={<button type="button" className="nav-heading-action" aria-label="新建画布" title="新建画布" onClick={onCreateWorkflow}><Icon name="plus" size={15} /></button>}>
        {canvasItems.map(item => <div className={`canvas-nav-row ${item.id === activeWorkflowId ? 'active' : ''}`} key={item.id}>
          <button type="button" className="nav-tree-item canvas-nav-main" onClick={() => onSwitchWorkflow(item.id)} aria-current={item.id === activeWorkflowId ? 'page' : undefined}>
            <Icon name="canvas" />
            <span className="nav-item-label">{item.name}</span>
            <time>{item.displayTime}</time>
          </button>
          <button type="button" className="canvas-nav-more" aria-label={`管理画布 ${item.name}`} aria-expanded={canvasMenu === item.id} onClick={event => { event.stopPropagation(); setCanvasMenu(value => value === item.id ? '' : item.id); }}><Icon name="more" /></button>
          {canvasMenu === item.id && <div className="canvas-nav-menu" ref={menuRef}>
            <button type="button" onClick={() => { onRenameWorkflow?.(item.id); setCanvasMenu(''); }}>重命名</button>
            <button type="button" className="danger" onClick={() => { onDeleteWorkflow?.(item.id); setCanvasMenu(''); }}>删除</button>
          </div>}
        </div>)}
      </NavSection>

      <NavSection id="monitor-section" icon="monitor" label="GEO 监控" open={openSections.monitor} onToggle={() => toggle('monitor')}>
        <button type="button" className="nav-tree-item" onClick={onMonitor}><Icon name="monitor" /><span className="nav-item-label">打开监控</span></button>
      </NavSection>
    </div>

    <footer className="side-foot">
      <div className="theme-switcher" role="group" aria-label="主题模式">
        <button type="button" className={`theme-option ${theme === 'light' ? 'active' : ''}`} aria-pressed={theme === 'light'} onClick={() => onThemeChange?.('light')}><span aria-hidden="true">☼</span><b>浅色</b></button>
        <button type="button" className={`theme-option ${theme === 'dark' ? 'active' : ''}`} aria-pressed={theme === 'dark'} onClick={() => onThemeChange?.('dark')}><span aria-hidden="true">◐</span><b>深色</b></button>
      </div>
      <button type="button" className="nav-settings" onClick={onSettings}><Icon name="settings" /><span>设置</span></button>
    </footer>
  </aside>;
}
