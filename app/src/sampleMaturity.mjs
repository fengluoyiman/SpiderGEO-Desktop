import { isValidAnswer } from './monitorMetrics.mjs';

const n = value => Math.max(0, Number(value) || 0);

export function buildSampleMaturity({
  results = [],
  platformCount = 0,
  questionCount = 0,
  rounds = 1,
  openedSourceCount = 0,
  extractedCount = 0,
  analysisMeta = {},
} = {}) {
  const valid = results.filter(isValidAnswer);
  const validAnswers = valid.length;
  const recovered = valid.filter(item => item.meta?.recovered).length;
  const failedAnswers = results.length - validAnswers;
  const plannedAnswers = n(platformCount) * n(questionCount) * Math.max(1, n(rounds));
  const pendingAnswers = Math.max(0, plannedAnswers - results.length);
  const effectivePlatforms = new Set(valid.map(item => item.platform).filter(Boolean)).size;
  const dimensions = {
    validAnswers,
    plannedAnswers,
    failedAnswers,
    pendingAnswers,
    platformCount: n(platformCount),
    effectivePlatforms,
    questionCount: n(questionCount),
    rounds: Math.max(1, n(rounds)),
    openedSourceCount: n(openedSourceCount),
    extractedCount: n(extractedCount),
  };
  const stable = validAnswers >= 100 && effectivePlatforms >= 4 && questionCount >= 8 && rounds >= 5 && openedSourceCount >= 15;
  const directional = validAnswers >= 30 && effectivePlatforms >= 3 && questionCount >= 5 && rounds >= 3 && openedSourceCount >= 8;
  const level = stable ? 'stable' : directional ? 'directional' : 'insufficient';
  const label = stable ? '较稳定结论' : directional ? '初步方向结论' : '样本仍不足';
  const score = Math.round(Math.min(100,
    Math.min(1, validAnswers / 100) * 35
    + Math.min(1, effectivePlatforms / 4) * 20
    + Math.min(1, questionCount / 8) * 15
    + Math.min(1, rounds / 5) * 15
    + Math.min(1, openedSourceCount / 15) * 15
  ));
  const gaps = [];
  if (validAnswers < 30) gaps.push(`有效回答至少达到 30 条，当前 ${validAnswers} 条`);
  if (effectivePlatforms < 3) gaps.push(`至少覆盖 3 个有有效样本的平台，当前 ${effectivePlatforms} 个`);
  if (questionCount < 5) gaps.push(`问题数至少达到 5 个，当前 ${questionCount} 个`);
  if (rounds < 3) gaps.push(`每个问题至少重复 3 轮，当前 ${rounds} 轮`);
  if (openedSourceCount < 8) gaps.push(`至少成功打开 8 篇引用文章，当前 ${openedSourceCount} 篇`);
  return {
    ...dimensions,
    level,
    label,
    score,
    gaps,
    method: [
      `本次计划样本：${platformCount} 个平台 × ${questionCount} 个问题 × ${rounds} 轮 = ${plannedAnswers} 条回答。`,
      `有效 ${validAnswers} 条，失败 ${failedAnswers} 条，未执行 ${pendingAnswers} 条。大模型完成 ${extractedCount} 条语义抽取。`,
      ...(recovered ? [`其中 ${recovered} 条通过回读原对话恢复，未重复提问。`] : []),
      `内容结构偏好基于 ${openedSourceCount} 篇实际成功打开的引用文章。`,
      `分析采用逐条语义抽取、跨样本统计、专家研判、引用文章研究四个阶段。`,
    ],
    analysisDurationMs: n(analysisMeta.analysisDurationMs),
    collectionDurationMs: n(analysisMeta.collectionDurationMs),
    totalDurationMs: n(analysisMeta.totalDurationMs),
    modelCallCount: n(analysisMeta.modelCallCount),
  };
}
