/** 检测证据基础校验：不依赖浏览器，供调度层和后续 Agent 前置校验复用。 */
const { validateDetectionResult } = require('./detectionSchema.cjs');

function validateEvidence(result, { minAnswerLength = 20, requireEvidence = false } = {}) {
  const base = validateDetectionResult(result);
  const issues = [...base.issues];
  const answer = String(result?.answer?.text || '').trim();
  if (answer && answer.length < minAnswerLength) issues.push(`回答过短（${answer.length} 字）`);
  if (requireEvidence && !result?.evidence?.answerScreenshotPath) issues.push('缺少回答截图');
  if (result?.status === 'complete' && !answer) issues.push('完成状态但回答文本为空');
  const unique = [...new Set(issues)];
  const valid = unique.length === 0 && result?.status === 'complete';
  return { valid, confidence: valid ? 1 : 0, issues: unique, retryRequired: !valid };
}

module.exports = { validateEvidence };
