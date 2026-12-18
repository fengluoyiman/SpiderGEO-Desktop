const dayStart = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

export function formatWorkflowTime(value, { now = new Date(), fallbackIndex = 0 } = {}) {
  const created = dayStart(value);
  const today = dayStart(now);
  if (created == null || today == null) return ['今天', '昨天', '3 天前', '本周', '本月'][fallbackIndex % 5];
  const days = Math.max(0, Math.floor((today - created) / 86400000));
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days <= 3) return `${days} 天前`;
  if (days <= 7) return '本周';
  if (days <= 31) return '本月';
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}
