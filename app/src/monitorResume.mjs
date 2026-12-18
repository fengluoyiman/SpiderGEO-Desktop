/**
 * 大问题群断点续跑与增量结果归并器：
 * - 计算各平台已完成 / 失败 / 未采集的槽位；
 * - 生成「继续补采全部未完成项」与「仅重试失败项」的 platformQuestionsMap；
 * - 归并续跑结果时无损保留历史成功回答与已缓存的 L1 抽取，并用新结果替换旧失败记录。
 */

function normalizeQuestion(value) {
  return String(value || '').trim();
}

export function isSuccessfulMonitorResult(item) {
  if (!item || typeof item !== 'object' || item.error) return false;
  const answerText = String(item.answer?.text ?? item.answer ?? '').trim();
  return answerText.length > 0;
}

/**
 * 统计当前采集进度并生成续跑计划。
 */
export function buildResumeState({
  platforms = [],
  questions = [],
  rounds = 1,
  existingResults = [],
} = {}) {
  const cleanPlatforms = [...new Set((platforms || []).map(p => String(p || '').trim()).filter(Boolean))];
  const cleanQuestions = (questions || []).map(normalizeQuestion).filter(Boolean);
  const safeRounds = Math.max(1, Math.min(20, Math.floor(Number(rounds)) || 1));

  /* 计算每个问题在单平台应采集的总槽位数，同时保留出现顺序 */
  const orderedUniqueQuestions = [];
  const questionQuota = new Map();
  for (const q of cleanQuestions) {
    if (!questionQuota.has(q)) {
      orderedUniqueQuestions.push(q);
      questionQuota.set(q, 0);
    }
    questionQuota.set(q, questionQuota.get(q) + safeRounds);
  }

  /* 统计已有结果中每个 (platform, question) 的成功数与失败数 */
  const statusMap = new Map();
  for (const item of existingResults || []) {
    if (!item || typeof item !== 'object') continue;
    const platform = String(item.platform || '').trim();
    const question = normalizeQuestion(item.question);
    if (!platform || !question) continue;
    const key = `${platform}::${question}`;
    const rec = statusMap.get(key) || { ok: 0, failed: 0 };
    if (isSuccessfulMonitorResult(item)) rec.ok += 1;
    else rec.failed += 1;
    statusMap.set(key, rec);
  }

  const platformQuestionsMap = {};
  const failedPlatformQuestionsMap = {};
  const perPlatform = [];
  let totalPlanned = 0;
  let completedCount = 0;
  let failedCount = 0;
  let unattemptedCount = 0;

  for (const platform of cleanPlatforms) {
    const pendingQuestions = [];
    const failedQuestions = [];
    let pPlanned = 0;
    let pCompleted = 0;
    let pFailed = 0;
    let pUnattempted = 0;

    for (const q of orderedUniqueQuestions) {
      const expected = questionQuota.get(q) || 0;
      const rec = statusMap.get(`${platform}::${q}`) || { ok: 0, failed: 0 };
      const done = Math.min(expected, rec.ok);
      const remaining = Math.max(0, expected - done);
      const failed = Math.min(remaining, rec.failed);
      const unattempted = remaining - failed;

      pPlanned += expected;
      pCompleted += done;
      pFailed += failed;
      pUnattempted += unattempted;

      for (let i = 0; i < remaining; i += 1) pendingQuestions.push(q);
      for (let i = 0; i < failed; i += 1) failedQuestions.push(q);
    }

    totalPlanned += pPlanned;
    completedCount += pCompleted;
    failedCount += pFailed;
    unattemptedCount += pUnattempted;

    if (pendingQuestions.length > 0) platformQuestionsMap[platform] = pendingQuestions;
    if (failedQuestions.length > 0) failedPlatformQuestionsMap[platform] = failedQuestions;
    perPlatform.push({
      platform,
      planned: pPlanned,
      completed: pCompleted,
      failed: pFailed,
      unattempted: pUnattempted,
      pending: pFailed + pUnattempted,
    });
  }

  const pendingCount = failedCount + unattemptedCount;
  return {
    totalPlanned,
    completedCount,
    failedCount,
    unattemptedCount,
    pendingCount,
    completionRate: totalPlanned > 0 ? Math.round((completedCount / totalPlanned) * 1000) / 10 : 0,
    platformQuestionsMap,
    failedPlatformQuestionsMap,
    perPlatform,
  };
}

/**
 * 将新采集到的结果无损合入历史结果列表：
 * - 所有已有成功记录（及其 L1 缓存）原样保留；
 * - 若同一 (platform, question) 存在旧失败记录，则优先原地替换该失败记录；
 * - 否则追加到结果末尾。
 */
export function createMonitorMerger(existingResults = []) {
  const items = existingResults.filter(Boolean).map(item => ({ ...item }));
  // 只有开始续跑之前的失败项可以替换，每个槽位最多使用一次。
  const failures = new Map();
  const key = item => JSON.stringify([String(item.platform || '').trim(), normalizeQuestion(item.question)]);
  items.forEach((item, i) => {
    if (isSuccessfulMonitorResult(item)) return;
    const id = key(item);
    if (!failures.has(id)) failures.set(id, []);
    failures.get(id).push(i);
  });
  const append = incoming => {
    if (!incoming || typeof incoming !== 'object') return;
    const index = failures.get(key(incoming))?.shift();
    if (index === undefined) items.push({ ...incoming });
    else items[index] = { ...incoming };
  };
  return { items, append };
}

export function mergeMonitorResults(existingResults = [], incomingResults = []) {
  const merger = createMonitorMerger(existingResults);
  for (const item of incomingResults) merger.append(item);
  return merger.items;
}
