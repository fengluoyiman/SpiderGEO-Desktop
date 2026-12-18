/**
 * 导出排版模板（纯函数，可测试）
 * HTML 中间层：同一份 Markdown 内容 → PDF 版式 / 图片卡片版式
 */

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inline(s) {
  return s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** 极简 Markdown → HTML（标题/列表/段落/粗体/代码/分隔线），其余标签原样转义 */
export function mdToHtml(md) {
  const lines = String(md || '').split('\n');
  let html = '';
  let listType = null;
  let para = [];

  const closePara = () => { if (para.length) { html += `<p>${inline(para.join('<br>'))}</p>`; para = []; } };
  const closeList = () => { if (listType) { html += `</${listType}>`; listType = null; } };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { closePara(); closeList(); continue; }
    let m;
    if ((m = line.match(/^#{1,3}\s+(.*)$/))) {
      closePara(); closeList();
      const lv = m[0].match(/^#+/)[0].length + 1; // # → h2, ## → h3, ### → h4
      html += `<h${lv}>${inline(escapeHtml(m[1]))}</h${lv}>`;
      continue;
    }
    if (/^={3,}/.test(line)) { closePara(); closeList(); html += '<hr>'; continue; }
    if ((m = line.match(/^[-*]\s+(.*)$/))) {
      closePara();
      if (listType !== 'ul') { closeList(); html += '<ul>'; listType = 'ul'; }
      html += `<li>${inline(escapeHtml(m[1]))}</li>`;
      continue;
    }
    if ((m = line.match(/^\d+\.\s+(.*)$/))) {
      closePara();
      if (listType !== 'ol') { closeList(); html += '<ol>'; listType = 'ol'; }
      html += `<li>${inline(escapeHtml(m[1]))}</li>`;
      continue;
    }
    closeList();
    para.push(escapeHtml(line));
  }
  closePara(); closeList();
  return html;
}

/** PDF 版式（A4 单栏） */
export function renderArticleHtml({ title, brandName, accent = '#534AB7', contentMd }) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
  body{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#1F2329;margin:0;padding:48px 56px;line-height:1.8;background:#fff}
  .brand{color:${accent};font-size:13px;letter-spacing:2px;margin-bottom:10px}
  h1{font-size:25px;margin:0 0 22px}
  h2{font-size:19px;margin:26px 0 10px;padding-left:10px;border-left:4px solid ${accent}}
  h3{font-size:16px;margin:20px 0 8px}
  h4{font-size:15px;margin:16px 0 6px}
  p{margin:10px 0;font-size:14.5px}
  ul,ol{padding-left:22px;font-size:14.5px}
  li{margin:6px 0}
  hr{border:none;border-top:1px solid #E4E5EA;margin:26px 0}
  code{background:#F2F3F5;padding:1px 5px;border-radius:4px;font-size:13px}
  strong{font-weight:700}
  </style></head><body>
  <div class="brand">${escapeHtml(brandName || '')}</div>
  <h1>${escapeHtml(title || '')}</h1>
  ${mdToHtml(contentMd)}
  </body></html>`;
}

/** 图片卡片版式（固定宽高，与所选比例严格一致） */
export function renderImagePageHtml({ width, height, brandName, title, segment, accent = '#534AB7', pageNo, totalPages }) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:${width}px;height:${height}px;overflow:hidden}
  body{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#1F2329;
    padding:60px 68px;display:flex;flex-direction:column;background:#fff}
  .head{border-bottom:4px solid ${accent};padding-bottom:24px;margin-bottom:30px}
  .brand{color:${accent};font-size:24px;letter-spacing:4px;margin-bottom:12px}
  .title{font-size:38px;font-weight:700;line-height:1.3}
  .content{flex:1;font-size:27px;line-height:1.75;overflow:hidden}
  .content p{margin:0 0 20px}
  .content h2{font-size:32px;margin:28px 0 14px;padding-left:12px;border-left:6px solid ${accent}}
  .content h3{font-size:29px;margin:22px 0 10px}
  .content h4{font-size:27px;margin:18px 0 8px}
  .content ul,.content ol{padding-left:34px}
  .content li{margin:8px 0}
  .content hr{border:none;border-top:2px solid #E4E5EA;margin:26px 0}
  .foot{margin-top:22px;padding-top:14px;border-top:1px solid #E9EAEE;color:#9A9DA4;font-size:20px;display:flex;justify-content:space-between}
  </style></head><body>
  <div class="head">
    <div class="brand">${escapeHtml(brandName || '')}</div>
    <div class="title">${escapeHtml(title || '')}</div>
  </div>
  <div class="content">${mdToHtml(segment)}</div>
  <div class="foot"><span>${escapeHtml(brandName || '')}</span><span>${pageNo} / ${totalPages}</span></div>
  </body></html>`;
}

/** 从 Markdown 内容推断标题（首个标题行或截断的首行） */
export function deriveTitle(contentMd, max = 30) {
  const s = String(contentMd || '');
  const h = s.match(/^#{1,6}\s+(.+)$/m);
  const t = (h ? h[1] : s.split('\n').find(l => l.trim()) || '未命名文章').trim();
  return t.slice(0, max);
}
