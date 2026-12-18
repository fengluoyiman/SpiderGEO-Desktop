import React, { useEffect, useRef, useState } from 'react';
import { extractReadable } from './extract.mjs';
import { readUploadText } from './importText.mjs';
import { uid } from './seed.js';

function AssetImage({ asset, api }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true;
    if (!asset?.path) { setUrl(''); return () => { alive = false; }; }
    api.readImageDataUrl(asset.path)
      .then(dataUrl => { if (alive) setUrl(dataUrl); })
      .catch(() => { if (alive) setUrl(''); });
    return () => { alive = false; };
  }, [asset?.path, api]);
  return url ? <img className="asset-thumb" src={url} alt={asset.name || '图片素材'} /> : <div className="asset-thumb asset-thumb-empty">图片不可用</div>;
}

function formatDate(value) {
  if (!value) return '';
  try { return new Date(value).toLocaleDateString('zh-CN'); } catch { return ''; }
}

export default function AssetLibraryModal({ brand, initialTab = 'image', mutateStore, api, toast, onClose, onUse }) {
  const [tab, setTab] = useState(initialTab === 'text' ? 'text' : 'image');
  const [viewingId, setViewingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [textName, setTextName] = useState('');
  const [textContent, setTextContent] = useState('');
  const [articleUrl, setArticleUrl] = useState('');
  const imageInputRef = useRef(null);
  const textInputRef = useRef(null);
  const assets = Array.isArray(brand?.assets) ? brand.assets : [];
  const imageAssets = assets.filter(asset => asset.kind === 'image');
  const textAssets = assets.filter(asset => asset.kind === 'text');
  const visibleAssets = tab === 'image' ? imageAssets : textAssets;
  const viewing = assets.find(asset => asset.id === viewingId) || null;

  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const updateAssets = updater => mutateStore(store => {
    const target = store.brands.find(item => item.id === store.activeBrand);
    if (!target) return;
    target.assets = updater(Array.isArray(target.assets) ? target.assets : []);
  });

  const addAsset = asset => {
    const next = { id: uid('asset'), createdAt: new Date().toISOString(), ...asset };
    updateAssets(list => [next, ...list]);
    return next;
  };

  const updateAsset = (id, patch) => updateAssets(list => list.map(asset => asset.id === id ? { ...asset, ...patch } : asset));

  const removeAsset = asset => {
    if (!window.confirm(`确定删除素材“${asset.name || '未命名素材'}”吗？`)) return;
    updateAssets(list => list.filter(item => item.id !== asset.id));
    if (viewingId === asset.id) setViewingId('');
    toast('素材已删除');
  };

  const uploadImages = async event => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    setBusy(true);
    let count = 0;
    try {
      for (const file of files) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast(`跳过不支持的图片格式：${file.name}`); continue; }
        if (file.size > 10 * 1024 * 1024) { toast(`跳过超过 10MB 的图片：${file.name}`); continue; }
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('图片读取失败'));
          reader.readAsDataURL(file);
        });
        const path = await api.saveReferenceImage({ brandDir: brand?.name || '默认', name: file.name, dataUrl });
        addAsset({ kind: 'image', name: file.name || '未命名图片', path, size: file.size });
        count += 1;
      }
      toast(count ? `已加入 ${count} 张图片素材` : '没有可加入的图片');
    } catch (err) {
      toast('图片素材上传失败：' + String(err.message || err).slice(0, 160));
    } finally {
      setBusy(false);
    }
  };

  const uploadTextFile = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const content = await readUploadText(file, api.parseDocx);
      if (!content.trim()) throw new Error('文件没有可用的文本内容');
      addAsset({ kind: 'text', name: file.name || '导入文本', content: content.trim().slice(0, 2 * 1024 * 1024), source: '文件导入' });
      toast('文本素材已加入素材库');
    } catch (err) {
      toast('文本素材导入失败：' + String(err.message || err).slice(0, 160));
    } finally {
      setBusy(false);
    }
  };

  const addPastedText = () => {
    if (!textContent.trim()) return toast('请输入或粘贴文本内容');
    addAsset({ kind: 'text', name: textName.trim() || `文本素材 ${textAssets.length + 1}`, content: textContent.trim().slice(0, 2 * 1024 * 1024), source: '手工录入' });
    setTextName('');
    setTextContent('');
    toast('文本素材已加入素材库');
  };

  const importArticle = async () => {
    const url = articleUrl.trim();
    if (!/^https?:\/\//i.test(url)) return toast('请输入以 http(s):// 开头的文章链接');
    setBusy(true);
    try {
      const html = await api.fetchUrl(url);
      const content = extractReadable(html);
      if (!content || content.length < 30) throw new Error('未提取到有效正文');
      const htmlTitle = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
      let fallbackName = '';
      try { fallbackName = new URL(url).hostname; } catch { fallbackName = '第三方文章'; }
      const name = textName.trim() || htmlTitle.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() || fallbackName;
      addAsset({ kind: 'text', name, content: content.slice(0, 2 * 1024 * 1024), sourceUrl: url, source: '第三方文章' });
      setArticleUrl('');
      setTextName('');
      toast(`已导入第三方文章，共 ${content.length.toLocaleString()} 字`);
    } catch (err) {
      toast('文章导入失败：' + String(err.message || err).slice(0, 160));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mask asset-library-mask" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="asset-library-modal" role="dialog" aria-modal="true" aria-labelledby="asset-library-title">
        <header className="asset-library-head">
          <div>
            <h2 id="asset-library-title">素材库 · {brand?.name || ''}</h2>
            <p>图片素材用于图片生成；文本素材可收藏第三方文章、链接正文和文件资料。</p>
          </div>
          <button type="button" className="article-editor-close" aria-label="关闭素材库" onClick={onClose}>✕</button>
        </header>
        <div className="asset-library-tabs" role="tablist" aria-label="素材类型">
          <button type="button" role="tab" aria-selected={tab === 'image'} className={tab === 'image' ? 'active' : ''} onClick={() => { setTab('image'); setViewingId(''); }}>图片素材 <span>{imageAssets.length}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'text'} className={tab === 'text' ? 'active' : ''} onClick={() => { setTab('text'); setViewingId(''); }}>文本素材 <span>{textAssets.length}</span></button>
        </div>

        {viewing ? (
          <div className="asset-detail">
            <div className="asset-detail-bar">
              <button type="button" className="btn" onClick={() => setViewingId('')}>← 返回素材库</button>
              <div className="asset-detail-actions">
                {onUse && <button type="button" className="btn primary" onClick={() => onUse(viewing)}>加入画布</button>}
                <button type="button" className="btn" onClick={() => removeAsset(viewing)}>删除</button>
              </div>
            </div>
            <div className="asset-detail-title">{viewing.name}</div>
            <div className="asset-detail-meta">
              {viewing.kind === 'text' ? `${String(viewing.content || '').length.toLocaleString()} 字` : '图片素材'}
              {viewing.source ? ` · ${viewing.source}` : ''}{viewing.createdAt ? ` · ${formatDate(viewing.createdAt)}` : ''}
            </div>
            {viewing.kind === 'image' ? (
              <div className="asset-detail-image"><AssetImage asset={viewing} api={api} /></div>
            ) : (
              <>
                <textarea
                  className="asset-text-editor"
                  aria-label="文本素材内容"
                  value={viewing.content || ''}
                  onChange={event => updateAsset(viewing.id, { content: event.target.value })}
                />
                <div className="asset-detail-foot">
                  <span>修改会自动保存到素材库。</span>
                  <button type="button" className="btn" onClick={async () => { await navigator.clipboard?.writeText(viewing.content || ''); toast('已复制文本素材'); }}>复制全文</button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {tab === 'image' ? (
              <div className="asset-toolbar">
                <button type="button" className="btn primary" disabled={busy} onClick={() => imageInputRef.current?.click()}>{busy ? '处理中…' : '上传图片素材'}</button>
                <input ref={imageInputRef} type="file" accept="image/*" multiple hidden onChange={uploadImages} />
                <span className="asset-toolbar-hint">支持多选 PNG / JPEG / WebP，单张不超过 10MB。</span>
              </div>
            ) : (
              <div className="asset-text-tools">
                <div className="asset-article-row">
                  <input value={articleUrl} onChange={event => setArticleUrl(event.target.value)} placeholder="粘贴第三方文章链接，自动提取正文" aria-label="第三方文章链接" />
                  <button type="button" className="btn primary" disabled={busy} onClick={importArticle}>{busy ? '提取中…' : '导入文章'}</button>
                </div>
                <div className="asset-form-row">
                  <input value={textName} onChange={event => setTextName(event.target.value)} placeholder="素材名称（可选）" aria-label="文本素材名称" />
                  <button type="button" className="btn" onClick={() => textInputRef.current?.click()}>导入 txt / md / docx</button>
                  <input ref={textInputRef} type="file" accept=".txt,.md,.markdown,.docx" hidden onChange={uploadTextFile} />
                </div>
                <textarea value={textContent} onChange={event => setTextContent(event.target.value)} placeholder="粘贴或输入第三方文章、参考资料、行业内容…" aria-label="文本素材内容" />
                <div className="asset-form-actions">
                  <span className="asset-toolbar-hint">文本素材不会自动写入品牌知识库，可在文本节点中按需插入。</span>
                  <button type="button" className="btn primary" onClick={addPastedText}>保存为文本素材</button>
                </div>
              </div>
            )}

            <div className="asset-grid">
              {!visibleAssets.length && <div className="asset-empty">{tab === 'image' ? '还没有图片素材，先上传一张图片。' : '还没有文本素材，可导入第三方文章或粘贴文本。'}</div>}
              {visibleAssets.map(asset => (
                <article className="asset-card" key={asset.id}>
                  <button type="button" className="asset-card-main" onClick={() => setViewingId(asset.id)} aria-label={`查看素材 ${asset.name}`}>
                    {asset.kind === 'image'
                      ? <AssetImage asset={asset} api={api} />
                      : <span className="asset-text-preview">{String(asset.content || '').slice(0, 180)}</span>}
                    <span className="asset-card-name">{asset.name || '未命名素材'}</span>
                    <span className="asset-card-meta">{asset.kind === 'text' ? `${String(asset.content || '').length.toLocaleString()} 字` : '图片'} · {formatDate(asset.createdAt)}</span>
                  </button>
                  <div className="asset-card-actions">
                    {onUse && <button type="button" onClick={() => onUse(asset)}>加入画布</button>}
                    <button type="button" className="danger" onClick={() => removeAsset(asset)}>删除</button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
