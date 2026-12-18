/**
 * 上传文件 → 纯文本（画布文本节点 / 知识库共用）
 * - .docx 走主进程解析（window.geoApi.parseDocx，经 IPC 用 node:zlib 解压 OOXML）
 * - 其余扩展按 UTF-8 文本读取
 * 参数 parseDocx 由调用方注入（无 Electron 时可为 undefined，函数会给出明确报错）。
 */

export const DOCX_RE = /\.docx$/i;

export async function readUploadText(file, parseDocx) {
  if (DOCX_RE.test(file.name)) {
    if (typeof parseDocx !== 'function') {
      throw new Error('当前环境不支持解析 Word 文档（.docx），请以 Electron 方式运行');
    }
    const buf = await file.arrayBuffer();
    const text = await parseDocx(buf);
    if (typeof text !== 'string') throw new Error('Word 解析返回格式异常');
    return text;
  }
  return file.text();
}