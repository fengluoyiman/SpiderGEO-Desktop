/**
 * 图片导出分页（纯函数，可测试）
 * 按比例把 Markdown 内容切成多张卡片页，每页不超过安全字符容量。
 */

export const RATIOS = ['1:1', '16:9', '9:16', '3:4'];

export const BASE_WIDTH = 1080;

export function ratioSize(key) {
  const spec = {
    '1:1': [1, 1],
    '16:9': [16, 9],
    '9:16': [9, 16],
    '3:4': [3, 4],
  }[key] || [1, 1];
  return { width: BASE_WIDTH, height: Math.round(BASE_WIDTH * spec[1] / spec[0]) };
}

/** 每页安全字符容量（中文字符，按版面利用率估算） */
export function charsPerPage(key) {
  const { width, height } = ratioSize(key);
  return Math.max(200, Math.floor((width * height) / 1450));
}

/**
 * 把 Markdown 内容按段落块贪心分页：
 * - 段落以空行分块；整块超过单页容量时按容量硬切
 * - 不跨页拆段落；标题行优先跟随下一块（简单实现：标题视为普通块）
 */
export function splitPages({ contentMd, ratio }) {
  const limit = charsPerPage(ratio);
  const blocks = String(contentMd || '')
    .split(/\n{2,}/)
    .map(s => s.trim())
    .filter(Boolean);

  const pages = [];
  let cur = [];
  let len = 0;
  const flush = () => { if (cur.length) { pages.push(cur.join('\n\n')); cur = []; len = 0; } };

  for (const b of blocks) {
    if (b.length > limit) {
      flush();
      for (let i = 0; i < b.length; i += limit) pages.push(b.slice(i, i + limit));
      continue;
    }
    if (len + b.length > limit) flush();
    cur.push(b);
    len += b.length;
  }
  flush();

  return pages.length ? pages : [''];
}
