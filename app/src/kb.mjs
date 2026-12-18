export function kbRemoveConfirmMessage(name) {
  const label = String(name || '这条资料').trim() || '这条资料';
  return `确定删除知识库条目“${label}”吗？删除后该资料将不再注入内容生成，且无法撤销。`;
}

export function confirmKbRemoval(confirmFn, name) {
  if (typeof confirmFn !== 'function') return false;
  return Boolean(confirmFn(kbRemoveConfirmMessage(name)));
}
