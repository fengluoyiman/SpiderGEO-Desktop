/**
 * 外部网页安全抓取与智能字符集解码工具
 * - 拦截 PDF / 压缩包 / 音视频图片等非网页二进制内容，防止把 %PDF 二进制流当 HTML 喂给诊断模型
 * - 自动识别 HTTP Content-Type 与 HTML <meta charset> 中的 UTF-8 / GBK / GB2312 / GB18030 / Big5 编码
 * - 当未声明编码但 UTF-8 解码出现替换乱码（\uFFFD）时，自动对比 GB18030 解码择优恢复中文
 */

const BINARY_CONTENT_TYPE_RE = /^(?:application\/(?:pdf|zip|x-rar|x-7z|gzip|x-tar|octet-stream|msword|vnd\.|wasm)|image\/|video\/|audio\/|font\/)/i;
const CJK_CHAR_RE = /[\u4e00-\u9fff]/g;
const REPLACEMENT_CHAR_RE = /\uFFFD/g;

function countMatches(str, re) {
  return (String(str || '').match(re) || []).length;
}

function normalizeCharsetName(raw = '') {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  if (/^(?:gbk|gb2312|gb_2312(?:-80)?|gb-2312|x-gbk|csgb2312|cp936|ms936|windows-936|gb18030)$/i.test(cleaned)) {
    return 'gb18030';
  }
  if (/^(?:utf-?8|unicode-1-1-utf-8)$/i.test(cleaned)) return 'utf-8';
  if (/^(?:big5|big5-hkscs|cn-big5|csbig5|x-x-big5)$/i.test(cleaned)) return 'big5';
  if (/^(?:utf-16le|utf-16)$/i.test(cleaned)) return 'utf-16le';
  return cleaned;
}

function detectBinarySignature(buf) {
  if (!buf || buf.length < 4) return '';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'PDF 文档';
  if (buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) return 'ZIP/Office 压缩包';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'PNG 图片';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'JPEG 图片';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'GIF 图片';
  /* 检查前 512 字节是否包含大量 NUL 字节（非 UTF-16 文本二进制流） */
  const headLen = Math.min(buf.length, 512);
  if (!(buf[0] === 0xFF && buf[1] === 0xFE) && !(buf[0] === 0xFE && buf[1] === 0xFF)) {
    let nulCount = 0;
    for (let i = 0; i < headLen; i++) if (buf[i] === 0x00) nulCount++;
    if (nulCount > 8) return '二进制数据流';
  }
  return '';
}

function sniffDeclaredCharset(buf, contentType = '') {
  const headerMatch = String(contentType || '').match(/charset\s*=\s*([^\s;,"']+)/i);
  if (headerMatch?.[1]) {
    const normalized = normalizeCharsetName(headerMatch[1]);
    if (normalized) return normalized;
  }
  const headAscii = Buffer.from(buf.subarray(0, Math.min(buf.length, 4096))).toString('latin1');
  const metaCharset = headAscii.match(/<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i);
  if (metaCharset?.[1]) {
    const normalized = normalizeCharsetName(metaCharset[1]);
    if (normalized) return normalized;
  }
  const xmlEncoding = headAscii.match(/<\?xml\b[^>]*?\bencoding\s*=\s*["']([a-zA-Z0-9._-]+)["']/i);
  if (xmlEncoding?.[1]) {
    const normalized = normalizeCharsetName(xmlEncoding[1]);
    if (normalized) return normalized;
  }
  return '';
}

function tryDecode(buf, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: false }).decode(buf);
  } catch {
    return null;
  }
}

/**
 * 将抓取到的原始字节按正确字符集解码为干净的 HTML 文本，并拒绝 PDF 等二进制响应。
 * @param {ArrayBuffer|Uint8Array|Buffer} rawBytes
 * @param {object} [options]
 * @param {string} [options.contentType]
 * @param {number} [options.maxBytes]
 * @param {number} [options.maxChars]
 */
function decodeFetchedHtml(rawBytes, { contentType = '', maxBytes = 4 * 1024 * 1024, maxChars = 3 * 1024 * 1024 } = {}) {
  const cleanType = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (cleanType && BINARY_CONTENT_TYPE_RE.test(cleanType)) {
    throw new Error(`非网页文本响应（${cleanType}），跳过解析`);
  }
  const fullBuf = Buffer.isBuffer(rawBytes)
    ? rawBytes
    : Buffer.from(rawBytes instanceof ArrayBuffer ? rawBytes : (rawBytes?.buffer ? new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength) : []));
  const buf = fullBuf.length > maxBytes ? fullBuf.subarray(0, maxBytes) : fullBuf;
  const binaryKind = detectBinarySignature(buf);
  if (binaryKind) {
    throw new Error(`目标地址返回${binaryKind}而非网页 HTML，跳过解析`);
  }

  const declared = sniffDeclaredCharset(buf, contentType);
  let text = '';
  if (declared && declared !== 'utf-8') {
    text = tryDecode(buf, declared) ?? '';
  }
  if (!text) {
    const utf8Text = tryDecode(buf, 'utf-8') ?? buf.toString('utf8');
    const utf8Bad = countMatches(utf8Text, REPLACEMENT_CHAR_RE);
    if (utf8Bad > 2) {
      const gbText = tryDecode(buf, 'gb18030');
      if (gbText != null) {
        const gbBad = countMatches(gbText, REPLACEMENT_CHAR_RE);
        const utf8Cjk = countMatches(utf8Text, CJK_CHAR_RE);
        const gbCjk = countMatches(gbText, CJK_CHAR_RE);
        if (gbBad < utf8Bad && gbCjk >= utf8Cjk) {
          text = gbText;
        }
      }
    }
    if (!text) text = utf8Text;
  }

  /* 若因 maxBytes 截断刚好切断末尾多字节字符，移除尾部孤立替换符 */
  text = text.replace(/\uFFFD+$/g, '');
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

module.exports = {
  decodeFetchedHtml,
  normalizeCharsetName,
  sniffDeclaredCharset,
  detectBinarySignature,
};
