// 渲染进程没有 Node 的 pathToFileURL，需要按路径段转义。
export function localFileUrl(raw) {
  const value = String(raw || '');
  if (!value) return '';
  const windows = /^[a-z]:[\\/]/i.test(value) || value.startsWith('\\\\');
  const file = windows ? value.replaceAll('\\', '/') : value;
  const encoded = file.split('/').map((part, index) =>
    !index && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/');
  return (file.startsWith('//') ? 'file:' : file.startsWith('/') ? 'file://' : 'file:///') + encoded;
}
