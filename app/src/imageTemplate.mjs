import { escapeHtml, mdToHtml } from './exportTemplate.mjs';

export function renderArticleHtmlWithImages({ title, brandName, accent, contentMd, images = [] }) {
  const safeAccent = /^#[\da-f]{3,8}$/i.test(accent || '') ? accent : '#534AB7';
  const imageMarkup = images.map((src, index) => {
    const safeSrc = String(src || '');
    if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(safeSrc)) return '';
    return `<figure class="article-image"><img src="${safeSrc}" alt="${escapeHtml(`${title || '文章'} 配图 ${index + 1}`)}"></figure>`;
  }).join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title || '')}</title><style>
  body{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#1F2329;margin:0;padding:48px 56px;line-height:1.8;background:#fff}
  .brand{color:${safeAccent};font-size:13px;margin-bottom:10px}h1{font-size:25px;margin:0 0 22px}
  h2{font-size:19px;margin:26px 0 10px;padding-left:10px;border-left:4px solid ${safeAccent}}
  h3{font-size:16px;margin:20px 0 8px}h4{font-size:15px;margin:16px 0 6px}p{margin:10px 0;font-size:14.5px}
  ul,ol{padding-left:22px;font-size:14.5px}li{margin:6px 0}.article-image{margin:24px 0;text-align:center;break-inside:avoid}
  .article-image img{max-width:100%;max-height:680px;object-fit:contain;border-radius:8px}code{background:#F2F3F5;padding:1px 5px;border-radius:4px}
  </style></head><body><div class="brand">${escapeHtml(brandName || '')}</div><h1>${escapeHtml(title || '')}</h1>
  ${mdToHtml(contentMd)}${imageMarkup}</body></html>`;
}
