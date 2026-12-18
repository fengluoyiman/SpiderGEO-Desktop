const text = value => String(value || '').replace(/\s+/g, ' ').trim();
const CJK_RE = /[㐀-鿿]/g;
const NOISY_FILE_RE = /\.(?:dmg|exe|msi|pkg|apk|ipa|zip|rar|7z|tar|gz|bz2|xz|iso|deb|rpm|crx|png|jpe?g|gif|webp|svg|ico|bmp|avif|css|js|mjs|map|woff2?|ttf|otf|eot)(?:$|[?#])/i;
const DOWNLOAD_ENDPOINT_RE = /\/(?:api\/(?:[^/?#]+\/)*)?(?:download|resource\/download)(?:\/|$)/i;
const DOWNLOAD_QUERY_RE = /[?&](?:resourceid|resource_id|fileid|file_id|attachmentid|attachment_id|download)=/i;
const DOWNLOAD_HOST_RE = /^(?:cdn(?:[-.]|$)|static[-.]|assets?[-.]|downloads?[-.]|dl[-.]|res[-.]|package[-.]|pkg[-.])/i;
const DOWNLOAD_PATH_RE = /(?:^|\/)(?:desktop|download|downloads|installer|installers|install|update|updates|package|packages|release|releases|channels?)\//i;
const MOJIBAKE_HINT_RE = /[ÃÂÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿƒ˜]/;
const PURE_BADGE_TITLE_RE = /^[-–—\[\]【】()\s]*\d{1,3}(?:[\].、)）\s]*)$/;
const CP1252_BYTES = new Map([
  [0x20AC, 0x80], [0x201A, 0x82], [0x0192, 0x83], [0x201E, 0x84], [0x2026, 0x85],
  [0x2020, 0x86], [0x2021, 0x87], [0x02C6, 0x88], [0x2030, 0x89], [0x0160, 0x8A],
  [0x2039, 0x8B], [0x0152, 0x8C], [0x017D, 0x8E], [0x2018, 0x91], [0x2019, 0x92],
  [0x201C, 0x93], [0x201D, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02DC, 0x98], [0x2122, 0x99], [0x0161, 0x9A], [0x203A, 0x9B], [0x0153, 0x9C],
  [0x017E, 0x9E], [0x0178, 0x9F],
]);

const cjkCount = value => (String(value || '').match(CJK_RE) || []).length;

function decodeEntitiesAndStripNoise(raw = '') {
  return String(raw || '')
    .replace(/&#x([0-9a-f]{1,6});?/gi, (full, code) => {
      const cp = parseInt(code, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : full;
    })
    .replace(/&#(\d{1,7});?/g, (full, code) => {
      const cp = Number(code);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : full;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&#39;|&apos;|&lsquo;|&rsquo;/gi, "'")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\uE000-\uF8FF]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\uFFFD+/g, '');
}

export function isNoisyMonitorSourceUrl(rawUrl = '') {
  try {
    const url = new URL(String(rawUrl || ''));
    const path = decodeURIComponent(url.pathname);
    return NOISY_FILE_RE.test(path)
      || DOWNLOAD_ENDPOINT_RE.test(path)
      || DOWNLOAD_QUERY_RE.test(url.search)
      || (DOWNLOAD_HOST_RE.test(url.hostname) && DOWNLOAD_PATH_RE.test(path));
  } catch {
    return false;
  }
}

export function repairMonitorMojibake(value = '') {
  const source = decodeEntitiesAndStripNoise(value);
  if (!MOJIBAKE_HINT_RE.test(source)) return source;
  try {
    const bytes = [...source].map(char => {
      const code = char.codePointAt(0);
      if (CP1252_BYTES.has(code)) return CP1252_BYTES.get(code);
      return code <= 255 ? code : -1;
    });
    if (bytes.some(code => code < 0)) return source;
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    return cjkCount(decoded) > cjkCount(source) ? decodeEntitiesAndStripNoise(decoded) : source;
  } catch {
    return source;
  }
}

export function cleanMonitorSourceTitle(value, rawUrl = '') {
  let title = repairMonitorMojibake(text(value)).trim();
  if (/^https?:\/\//i.test(title) || !title || PURE_BADGE_TITLE_RE.test(title)) {
    try { return new URL(rawUrl).hostname.replace(/^www\./, ''); } catch { return title; }
  }
  if (MOJIBAKE_HINT_RE.test(title) && cjkCount(title) === 0) {
    try { return new URL(rawUrl).hostname.replace(/^www\./, ''); } catch { return title; }
  }
  return title.slice(0, 240);
}

export function sanitizeMonitorAnswerText(value = '') {
  return repairMonitorMojibake(String(value || ''))
    .replace(/(?:[ \t]*-[ \t]*\r?\n[ \t]*\d{1,3}[ \t]*(?:\r?\n(?=[ \t]*-[ \t]*\r?\n[ \t]*\d{1,3}))*)+/g, '')
    .trim();
}

export function sanitizeMonitorSources(items = []) {
  return (Array.isArray(items) ? items : []).filter(item => item && !isNoisyMonitorSourceUrl(item.url)).map(item => ({
    ...item,
    title: cleanMonitorSourceTitle(item.title || item.visibleText || item.domain || item.url || '未命名来源', item.url),
    visibleText: repairMonitorMojibake(item.visibleText || ''),
  }));
}

export function sanitizeMonitorResults(results = []) {
  return (Array.isArray(results) ? results : []).map(result => {
    if (!result || typeof result !== 'object') return result;
    const next = { ...result };
    if (next.answer && typeof next.answer === 'object' && typeof next.answer.text === 'string') {
      const cleaned = sanitizeMonitorAnswerText(next.answer.text);
      next.answer = { ...next.answer, text: cleaned, length: cleaned.length };
    } else if (typeof next.answer === 'string') {
      next.answer = sanitizeMonitorAnswerText(next.answer);
    }
    if (next.citations) {
      next.citations = { ...next.citations, items: sanitizeMonitorSources(next.citations.items) };
    }
    return next;
  });
}

export function cleanSourceLabel(value) {
  return text(repairMonitorMojibake(value)).replace(/^\d+\s*[.、]\s*/, '').trim();
}

export function describeMonitorSource(source = {}) {
  const title = cleanSourceLabel(source.title || source.visibleText || source.domain || source.url || '未命名来源');
  const visibleText = cleanSourceLabel(source.visibleText);
  const detail = visibleText && visibleText !== title && !title.includes(visibleText) ? visibleText : '';
  return { title, detail };
}
