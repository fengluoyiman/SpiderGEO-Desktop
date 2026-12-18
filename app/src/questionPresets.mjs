// 本地问题集可在启动时注册。没有预设时仍可手动输入或导入问题。
export const questionPresets = [];
const categories = new Map();

const NORMALIZE_Q_RE = /[\s？?！!。，,、；;：“”"'‘’（）()【】\[\]—\-–·]+/g;

function normalizeKey(value = '') {
  return String(value || '').trim().toLowerCase().replace(NORMALIZE_Q_RE, '');
}

export function registerQuestionPresets(presets, groups = []) {
  questionPresets.push(...presets);
  groups.forEach((group, index) => {
    const meta = {
      id: group.id,
      title: group.title.replace(/（\d+[–\-]\d+）$/, ''),
      shortTitle: group.shortTitle || group.title,
      order: index + 1,
    };
    for (const question of group.questions) categories.set(normalizeKey(question), meta);
  });
}

export function findQuestionCategory(question) {
  return categories.get(normalizeKey(question));
}

export function resolveQuestionPreset(id) {
  return questionPresets.find(item => item.id === id);
}
