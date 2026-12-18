/**
 * 纯 Node 的 .docx 文本提取（最小可靠方案，零第三方依赖）
 *
 * .docx 是 ZIP 容器，正文在 word/document.xml（OOXML）。本模块只做三件事：
 *   1. 扫描 ZIP 末端目录区（EOCD）+ 中央目录，定位 word/document.xml
 *   2. 用 node:zlib 解压（method 0=store / 8=deflate；不支持 Zip64，docx 场景用不到）
 *   3. 轻量扫描 XML，抽取段落 w:p、文本 w:t、换行 w:br / w:cr、制表 w:tab，
 *      以及表格 w:tbl 的行/列分隔；跳过修订删除(w:del)内容与域代码(w:instrText)
 *
 * 纯函数、无副作用，测试在纯 Node 中直接运行；渲染进程经 preload/IPC 调用。
 */
'use strict';

const zlib = require('zlib');

const EOCD_SIG = 0x06054b50;
const CDH_SIG  = 0x02014b50;
const LFH_SIG  = 0x04034b50;
const MAX_ENTRY = 64 * 1024 * 1024; // 单条目解压后上限，防压缩炸弹

class DocxParseError extends Error {}

/** 归一化 IPC 传入的文件字节：Buffer / ArrayBuffer / TypedArray 均可 */
function toBuffer(x) {
  if (Buffer.isBuffer(x)) return x;
  if (x instanceof ArrayBuffer) return Buffer.from(new Uint8Array(x));
  if (ArrayBuffer.isView(x)) return Buffer.from(new Uint8Array(x.buffer, x.byteOffset, x.byteLength));
  return null;
}

/** 从末尾向前找 End of Central Directory（兼容最长 64KB 注释） */
function findEocd(buf) {
  if (buf.length < 22) throw new DocxParseError('不是有效的 docx 文件：内容过短');
  const start = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= start; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new DocxParseError('不是有效的 docx 文件：缺少 ZIP 目录尾');
}

/** 解析中央目录，返回条目信息（以中央目录为准：method/大小/local 偏移） */
function readCentralDirectory(buf, eocd) {
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new DocxParseError('该文件使用 Zip64，暂不支持');
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length) throw new DocxParseError('不是有效的 docx 文件：目录损坏');
    if (buf.readUInt32LE(p) !== CDH_SIG) throw new DocxParseError('不是有效的 docx 文件：目录项损坏');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff) throw new DocxParseError('该文件使用 Zip64，暂不支持');
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({ name, method, compSize, uncompSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 按本地文件头偏移读取并解压单个条目 */
function readEntry(buf, entry) {
  if (entry.localOffset + 30 > buf.length || buf.readUInt32LE(entry.localOffset) !== LFH_SIG) {
    throw new DocxParseError('不是有效的 docx 文件：文件头损坏');
  }
  if (entry.uncompSize > MAX_ENTRY) throw new DocxParseError('文档内容过大（超过 64MB），已拒绝解析');
  const nameLen = buf.readUInt16LE(entry.localOffset + 26);
  const extraLen = buf.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  if (start + entry.compSize > buf.length) throw new DocxParseError('不是有效的 docx 文件：条目长度越界');
  const data = buf.subarray(start, start + entry.compSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    try { return zlib.inflateRawSync(data); }
    catch { throw new DocxParseError('不是有效的 docx 文件：解压失败（压缩流损坏）'); }
  }
  throw new DocxParseError('不支持的压缩方式（method=' + entry.method + '），仅支持 deflate');
}

/* ── XML 文本抽取 ── */

const ENTITY_MAP = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code < 0x110000) {
        try { return String.fromCodePoint(code); } catch { return m; }
      }
      return m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITY_MAP, body) ? ENTITY_MAP[body] : m;
  });
}

/**
 * 轻量 OOXML 正文扫描：不引入完整 XML 解析器。
 * 规则：
 *   - 只采集「w:t 内且其祖辈含 w:r 与 w:p」的文本（天然排除 m:t 数学文本 / instrText 域代码）
 *   - w:br / w:cr → 换行；w:tab → 制表符
 *   - 段落结束(w:p)、表格行结束(w:tr) → 换行；表格单元格结束(w:tc) → 制表符
 *   - w:del 修订删除内容不采集
 */
function documentXmlToText(xml) {
  const len = xml.length;
  const stack = [];   // 未闭合标签的 local-name 栈
  let out = '';
  let inDel = 0;      // 处于 w:del 内的深度
  const rtrim = s => s.replace(/[ \t]+$/, '');
  const newline = () => { out += '\n'; };
  /* 单元格结束：去掉尾部空白与换行，用制表符衔接下一格（同一行排列） */
  const cellEnd = () => { out = out.replace(/[ \t\n]+$/, ''); out += '\t'; };
  const atText = () => !inDel && stack[stack.length - 1] === 't'
    && stack.includes('r') && stack.includes('p'); // w:t 直属文本，且在 w:r / w:p 内

  let i = 0;
  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      if (atText()) out += decodeEntities(xml.slice(i));
      break;
    }
    if (lt > i) {
      if (atText()) out += decodeEntities(xml.slice(i, lt));
      i = lt;
      continue;
    }
    /* lt === i：标签 */
    if (xml.startsWith('<!--', i)) { const e = xml.indexOf('-->', i + 4); i = e === -1 ? len : e + 3; continue; }
    if (xml.startsWith('<![CDATA[', i)) {
      const e = xml.indexOf(']]>', i + 9);
      const body = xml.slice(i + 9, e === -1 ? len : e);
      if (atText()) out += body;
      i = e === -1 ? len : e + 3;
      continue;
    }
    if (xml.startsWith('<?', i)) { const e = xml.indexOf('?>', i + 2); i = e === -1 ? len : e + 2; continue; }
    const gt = xml.indexOf('>', i);
    if (gt === -1) break; // 畸形结尾：停止
    const raw = xml.slice(i + 1, gt);
    i = gt + 1;

    let t = raw;
    let self = false;
    let closing = false;
    if (t.endsWith('/')) { self = true; t = t.slice(0, -1); }
    if (t[0] === '/') { closing = true; t = t.slice(1); }
    const ws = t.search(/\s/);
    const name = ws === -1 ? t : t.slice(0, ws);
    if (!name) continue;
    const local = name.slice(name.indexOf(':') + 1).toLowerCase(); // 去命名空间前缀，前缀可任意

    if (closing) {
      const idx = stack.lastIndexOf(local);
      if (idx === -1) continue;
      for (let k = stack.length - 1; k >= idx; k--) {
        const popped = stack[k];
        if (popped === 'p' || popped === 'tr' || popped === 'br' || popped === 'cr') newline();
        else if (popped === 'tab') out += '\t';
        else if (popped === 'tc') cellEnd();
        else if (popped === 'del') inDel = Math.max(0, inDel - 1);
      }
      stack.length = idx;
      continue;
    }

    if (local === 'del') {
      if (!self) { stack.push('del'); inDel++; }
      continue;
    }
    if (self) {
      if (local === 'p' || local === 'tr' || local === 'br' || local === 'cr') newline();
      else if (local === 'tab') out += '\t';
      else if (local === 'tc') cellEnd();
      continue;
    }
    stack.push(local);
  }

  return out
    .replace(/[ \t]+\n/g, '\n')   // 行尾空白收敛
    .replace(/\n{3,}/g, '\n\n')   // 连续空行收敛为一行
    .trim();
}

/** 主入口：接收 docx 字节，返回纯文本 */
function parseDocx(buf) {
  const eocd = findEocd(buf);
  let target = null;
  for (const e of readCentralDirectory(buf, eocd)) {
    const norm = e.name.replace(/\\/g, '/').toLowerCase();
    if (norm === 'word/document.xml') { target = e; break; }
  }
  if (!target) throw new DocxParseError('不是有效的 docx 文件：缺少 word/document.xml');
  const xml = readEntry(buf, target).toString('utf8');
  return documentXmlToText(xml);
}

module.exports = { parseDocx, toBuffer, documentXmlToText, decodeEntities, DocxParseError };