/**
 * 检测系统·批量巡检编排（纯逻辑，ask 可注入，node --test 可测）
 *
 * runDetection 负责"一次巡检"的调度语义：
 * - 按问题顺序执行（同一平台，避免并发触发风控）
 * - 单个问题失败不中断整批（记入 error，巡检继续）
 * - 支持取消（signal.cancelled 为 true 时在问题间安全停）
 * - 进度与结果通过 onProgress/onResult 回调逐条上抛（供 IPC 事件推送与内存累积）
 *
 * 不依赖 playwright：ask 由调用方注入（detectBiz 传真实驱动，测试传 fake）。
 */

/**
 * @param {object} opts
 * @param {string[]} opts.questions          问题清单（空/空白项会被忽略）
 * @param {function} opts.ask                async (question) => ({ answer, ts, screenshotPath, meta }) 或 throw
 * @param {function} [opts.beforeAsk]        每次 ask 前执行；用于为每个样本创建独立新对话
 * @param {object} [opts.signal]             { cancelled: boolean } 可变引用，cancel 时置 true
 * @param {function} [opts.onProgress]       (index, total, question, stage) stage: 'asking'|'answered'|'error'|'cancelled'
 * @param {function} [opts.onResult]         (result) 每问一答即回调（完整结果对象）
 * @returns {Promise<{ results: object[], cancelled: boolean }>}
 */
const { normalizeDetectionResult } = require('./detectionSchema.cjs');
const { validateEvidence } = require('./evidenceValidator.cjs');

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runDetection({
  questions = [], ask, signal = { cancelled: false }, onProgress = () => {}, onResult = () => {},
  beforeAsk = null, minIntervalMs = 0, cooldownMs = 0, sleep = defaultSleep, now = () => Date.now(),
}) {
  if (typeof ask !== 'function') throw new Error('runDetection 需要注入 ask 函数');
  const list = (questions || []).map(q => String(q || '').trim()).filter(Boolean);
  const results = [];
  let cancelled = false;
  let blocked = false;
  let requiresHuman = false;
  let lastStartedAt = null;
  for (let i = 0; i < list.length; i++) {
    if (signal && signal.cancelled) { cancelled = true; onProgress(i, list.length, list[i], 'cancelled'); break; }
    const question = list[i];
    if (lastStartedAt != null && (minIntervalMs > 0 || cooldownMs > 0)) {
      const waitMs = Math.max(0, cooldownMs, Number(minIntervalMs) - (now() - lastStartedAt));
      if (waitMs > 0) {
        onProgress(i, list.length, question, 'cooldown');
        // 长冷却期间仍能及时停止。
        for (let left = waitMs; left > 0 && !signal?.cancelled;) {
          const ms = sleep === defaultSleep ? Math.min(left, 500) : left;
          await sleep(ms);
          left -= ms;
        }
        if (signal && signal.cancelled) { cancelled = true; onProgress(i, list.length, question, 'cancelled'); break; }
      }
    }
    lastStartedAt = now();
    try {
      if (typeof beforeAsk === 'function') {
        onProgress(i, list.length, question, 'preparing');
        await beforeAsk(question, i, list.length);
      }
      onProgress(i, list.length, question, 'asking');
      const r = await ask(question);
      const result = normalizeDetectionResult(r, { platform: r?.platform || '', question, index: i });
      result.index = i;
      result.question = question;
      result.updatedAt = new Date().toISOString();
      const validation = validateEvidence(result, { minAnswerLength: 20, requireEvidence: false });
      result.validation = validation;
      if (!validation.valid) {
        result.status = 'failed';
        result.error = validation.issues.join('；');
      }
      results.push(result);
      onResult(result);
      onProgress(i, list.length, question, 'answered');
    } catch (err) {
      const errorMessage = String(err && err.message || err).slice(0, 300);
      const requiresHumanError = err?.code === 'VERIFICATION_REQUIRED' || err?.code === 'LOGIN_REQUIRED' || err?.requiresHuman === true;
      const result = normalizeDetectionResult({ index: i, question, status: 'failed', error: errorMessage, meta: { code: err?.code || '', requiresHuman: requiresHumanError, diagnostic: err?.diagnostic || null } }, { question, index: i });
      results.push(result);
      onResult(result);
      if (requiresHumanError) {
        blocked = true;
        requiresHuman = true;
        onProgress(i, list.length, question, 'blocked');
        break;
      }
      onProgress(i, list.length, question, 'error');
    }
  }
  return { results, cancelled, blocked, requiresHuman };
}

module.exports = { runDetection };
