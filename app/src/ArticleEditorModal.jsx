import React, { useEffect, useRef } from 'react';

/* 全文编辑使用接近全屏的固定编辑区；每次修改立即同步到当前节点，
   关闭窗口无需额外点击保存，后续保存、导出和下游节点也会读取修改后的正文。 */
export default function ArticleEditorModal({ node, onChange, onClose, onSave, onExport }) {
  const editorRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const isResult = node.type === 'text-result';
  const content = isResult ? node.data.content || '' : node.data.result || '';
  const contentKey = isResult ? 'content' : 'result';
  const title = isResult ? '查看并编辑文章' : '查看并编辑生成结果';

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    editorRef.current?.focus();
    const modal = editorRef.current?.closest('.article-editor-modal');
    const onKeyDown = event => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key === 'Tab' && modal) {
        const controls = [...modal.querySelectorAll('button, textarea')];
        const first = controls[0]; const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  const update = event => onChange(node.id, { [contentKey]: event.target.value });

  return (
    <div className="mask article-editor-mask" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="article-editor-modal" role="dialog" aria-modal="true" aria-labelledby="article-editor-title">
        <header className="article-editor-head">
          <div className="article-editor-heading">
            <h2 id="article-editor-title">{title}</h2>
            <span className="article-edit-state">可直接编辑 · 自动保存到节点</span>
          </div>
          <div className="article-editor-actions">
            <span className="article-editor-count">{content.length.toLocaleString()} 字</span>
            {onSave && <button type="button" className="btn" onClick={() => onSave(node.id)}>保存 Markdown</button>}
            {onExport && <button type="button" className="btn" onClick={() => onExport(node.id)}>导出</button>}
            <button type="button" className="btn primary" onClick={onClose}>完成编辑</button>
            <button type="button" className="article-editor-close" aria-label="关闭文章编辑" title="关闭（Esc）" onClick={onClose}>✕</button>
          </div>
        </header>
        <label className="sr-only" htmlFor={`article-editor-${node.id}`}>文章正文，可直接修改</label>
        <textarea
          id={`article-editor-${node.id}`}
          ref={editorRef}
          className="article-editor-textarea"
          value={content}
          onChange={update}
          placeholder="在此输入或修改文章正文…"
          spellCheck="false"
          aria-label="文章正文，可直接修改"
        />
        <footer className="article-editor-foot">
          <span>修改实时同步到节点，并随工作流自动保存。关闭窗口不会丢失内容。</span>
          <span>Ctrl / ⌘ + S 完成 · Esc 关闭</span>
        </footer>
      </section>
    </div>
  );
}
