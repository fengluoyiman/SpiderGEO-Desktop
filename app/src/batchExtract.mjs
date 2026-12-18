/**
 * 批量 L1 结构化抽取引擎（4–5 回答/次 + 高并发 + 缓存复用 + 单条降级兜底）。
 * 大问题群（如 100 题 × 多平台）下可将 LLM 请求次数减少约 75%，并支持复跑分析零重复抽取消耗。
 */
import { mapWithConcurrency } from './asyncPool.mjs';
import { parseLooseJson } from './jsonRepair.mjs';
import { validateExtraction } from './monitorMetrics.mjs';
import { buildL1Prompt, MONITOR_PROMPT_VERSION } from './monitorPrompts.mjs';

const FATAL_CONFIG_RE = /未配置 API Key|模型接口 401|模型接口 402|API 地址/i;
const TRANSIENT_ERROR_RE = /429|502|503|504|timeout|timed out|ECONNRESET|ETIMEDOUT|network|rate limit|频率|繁忙|socket/i;

function answerTextOf(item) {
  return String(item?.answer?.text ?? item?.answer ?? '').trim();
}

export function buildL1TargetKey(targetBrands = [], competitors = []) {
  const targets = (targetBrands || []).map(item => (
    typeof item === 'string'
      ? item.trim()
      : `${String(item?.name || '').trim()}:${(item?.aliases || []).map(a => String(a || '').trim()).filter(Boolean).join(',')}`
  )).filter(Boolean);
  const comps = (competitors || []).map(item => String(item || '').trim()).filter(Boolean);
  return `${targets.join('|')}#${comps.join(',')}`;
}

export function hasReusableL1(item, targetKey = '') {
  if (!item || typeof item !== 'object' || item.l1Error) return false;
  const l1 = item.l1;
  if (!l1 || typeof l1 !== 'object') return false;
  const hasStructure = Array.isArray(l1.brands) || Array.isArray(l1.sources) || Boolean(l1.target_metrics);
  if (!hasStructure) return false;
  if (targetKey && item.l1Meta?.targetKey && item.l1Meta.targetKey !== targetKey) return false;
  return true;
}

export function compactCitationsForPrompt(citations = [], maxItems = 10) {
  return (Array.isArray(citations) ? citations : []).slice(0, maxItems).map((item, index) => ({
    index: Number(item?.index) || index + 1,
    url: String(item?.url || '').slice(0, 220),
    domain: String(item?.domain || '').slice(0, 100),
    title: String(item?.title || item?.visibleText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
  }));
}

/**
 * 按条数与总字符预算将待抽取回答打包为批次，避免单次请求上下文过长导致 JSON 截断。
 */
export function chunkForBatchL1(entries = [], { maxBatchSize = 4, maxBatchChars = 6800 } = {}) {
  const safeSize = Math.max(1, Math.min(8, Number(maxBatchSize) || 4));
  const safeChars = Math.max(1500, Number(maxBatchChars) || 6800);
  const batches = [];
  let current = [];
  let currentChars = 0;

  for (const entry of entries) {
    const len = String(entry?.answerText || '').length + String(entry?.item?.question || '').length + 260;
    if (current.length > 0 && (current.length >= safeSize || currentChars + len > safeChars)) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(entry);
    currentChars += len;
    if (current.length >= safeSize || currentChars >= safeChars) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function buildBatchL1Prompt({ items = [], targetBrands = [], competitors = [] } = {}) {
  const payload = items.map(entry => ({
    answer_id: entry.answerId,
    platform: entry.item?.platform || '',
    question: entry.item?.question || '',
    question_intent: entry.questionIntent || 'category_awareness',
    citations: compactCitationsForPrompt(entry.item?.citations?.items, 10),
    answer: String(entry.answerText || '').slice(0, 3200),
  }));

  return `你是 GEO 检测系统的批量内容抽取引擎。请逐条处理 <batch_answers> 中的全部 ${payload.length} 条回答，只输出单行紧凑的严格 JSON 对象，不要缩进换行，不要 Markdown 代码块。
只能从各自对应的回答原文抽取事实，严禁跨回答串扰、补全、猜测或使用常识。来源中的品牌名不算品牌提及，除非该条正文单独讨论。
<target_brands>${JSON.stringify(targetBrands)}</target_brands>
<known_competitors>${JSON.stringify(competitors)}</known_competitors>
<batch_answers>${JSON.stringify(payload)}</batch_answers>
输出结构必须严格符合：
{"items":[{"answer_id":"必须与输入一致","platform":"","question":"","question_intent":"","brand_in_question":false,"has_valid_content":true,"empty_reason":"","sources":[{"url":"","domain":"","publisher":"","source_type":"official|government|academic|media|industry_media|encyclopedia|community|commerce|social|other","ownership":"target|competitor|third_party","cited_brand":"","supports_answer":true,"authority_score":0}],"brands":[{"canonical_name":"","is_target":false,"mention_texts":[],"mention_count":0,"is_recommended":false,"rank":null,"mention_position":"opening|middle|ending|unknown","sentiment":"positive|neutral|negative|mixed|unknown"}],"target_content_adoption":{"adopted":false,"form":"core_claim|supporting_data|link_mention|none","evidence":"","reason":""},"content_traits":[],"target_metrics":{"any_target_mentioned":false,"target_mention_count":0,"all_brand_mention_count":0,"target_share_of_voice":0},"confidence":0}]}
规则：
1. items 数组必须严格包含所有输入的 answer_id，不得遗漏或合并；
2. 同一处中英文别名只计一次；mention_texts 必须逐字来自该条回答原文；若命中目标品牌或其别名，canonical_name 统一写目标品牌主名称且 is_target=true；
3. citations 中没有 URL 时不得编造 URL；每条回答 sources 最多保留最关键的 8 条；
4. ownership 仅根据目标品牌域名、已知竞品及回答证据判断，不能确认则 third_party；authority_score 为 0-100；
5. target_content_adoption.evidence 必须是该条回答原文中的短句；未采纳目标内容时 form=none；
6. content_traits 只写该条回答实际被使用的内容形态（明确结论、量化数据、步骤清单、对比表述、专家观点、案例证据、FAQ）；
7. mention_position 按品牌首次出现在该条正文的位置判断：前 25%=opening，中间=middle，后 25%=ending；
8. target_share_of_voice 等于目标品牌提及处数/全部品牌提及处数；拒答或空回答 has_valid_content=false；
9. JSON 字符串值内部如需加引号，一律使用中文引号「」，严禁出现未转义英文双引号 "。`;
}

export function parseBatchL1Response(raw, batchEntries = [], targetBrands = []) {
  const parsed = parseLooseJson(raw);
  const rawList = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed?.results) ? parsed.results : []));
  const matched = new Map();
  const byId = new Map();

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.answer_id || '').trim();
    if (id && !byId.has(id)) byId.set(id, item);
  }

  const missing = [];
  for (let i = 0; i < batchEntries.length; i += 1) {
    const entry = batchEntries[i];
    let candidate = byId.get(entry.answerId);
    if (!candidate && rawList.length === batchEntries.length && rawList[i] && typeof rawList[i] === 'object') {
      candidate = rawList[i];
    }
    if (!candidate) {
      missing.push(entry);
      continue;
    }
    const validated = validateExtraction(
      {
        ...candidate,
        answer_id: entry.answerId,
        platform: candidate.platform || entry.item?.platform || '',
        question: candidate.question || entry.item?.question || '',
        question_intent: candidate.question_intent || entry.questionIntent || 'category_awareness',
      },
      entry.answerText,
      entry.item?.question || '',
      targetBrands,
    );
    matched.set(entry.answerId, validated);
  }

  return { matched, missing };
}

async function callLlmWithRetry(llmChat, payload, { maxRetries = 1, retryDelayMs = 450 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await llmChat(payload);
      if (response?.ok) return response;
      const errMsg = String(response?.error || '模型调用失败');
      lastError = new Error(errMsg);
      if (FATAL_CONFIG_RE.test(errMsg) || attempt >= maxRetries || !TRANSIENT_ERROR_RE.test(errMsg)) {
        return { ok: false, error: errMsg, fatal: FATAL_CONFIG_RE.test(errMsg) };
      }
    } catch (error) {
      const errMsg = String(error?.message || error || '模型调用异常');
      lastError = new Error(errMsg);
      if (FATAL_CONFIG_RE.test(errMsg) || attempt >= maxRetries || !TRANSIENT_ERROR_RE.test(errMsg)) {
        return { ok: false, error: errMsg, fatal: FATAL_CONFIG_RE.test(errMsg) };
      }
    }
    if (retryDelayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, retryDelayMs * (attempt + 1)));
    }
  }
  return { ok: false, error: lastError?.message || '模型调用失败', fatal: false };
}

/**
 * 执行批量 L1 抽取：
 * - 自动跳过已有有效 L1 缓存的样本（reuseExisting=true）；
 * - 按 4 条/批打包并高并发（默认 6）调用；
 * - 批内若出现漏条或 JSON 损坏，自动对该批缺失条目做单条降级兜底；
 * - 遇到 401/402/未配置 Key 等致命配置错误时立即熔断剩余请求。
 */
export async function runBatchL1Extraction({
  items = [],
  targetBrands = [],
  competitors = [],
  classifyIntent = () => 'category_awareness',
  llmChat,
  concurrency = 6,
  batchSize = 4,
  maxBatchChars = 6800,
  reuseExisting = true,
  retryDelayMs = 450,
  onProgress,
} = {}) {
  const out = items.map(item => (item && typeof item === 'object' ? { ...item } : item));
  const targetKey = buildL1TargetKey(targetBrands, competitors);
  const pending = [];
  let reusedCount = 0;
  let extractedCount = 0;
  let failedCount = 0;
  let fallbackCount = 0;
  let fatalError = '';

  for (let index = 0; index < out.length; index += 1) {
    const item = out[index];
    const answerText = answerTextOf(item);
    if (!item || item.error || !answerText) continue;
    if (reuseExisting && hasReusableL1(item, targetKey)) {
      reusedCount += 1;
      extractedCount += 1;
      continue;
    }
    pending.push({
      index,
      item,
      answerText,
      answerId: item.answer_id || `A${index + 1}`,
      questionIntent: item.questionIntent || classifyIntent(item.question, targetBrands),
    });
  }

  const totalAnalyzable = reusedCount + pending.length;
  let completed = reusedCount;
  const emitProgress = () => {
    if (typeof onProgress === 'function') {
      onProgress({
        completed,
        total: totalAnalyzable,
        reusedCount,
        extractedCount,
        failedCount,
        fallbackCount,
      });
    }
  };

  if (pending.length === 0) {
    emitProgress();
    return {
      items: out,
      reusedCount,
      extractedCount,
      failedCount,
      batchCount: 0,
      fallbackCount,
      fatalError,
    };
  }

  const batches = chunkForBatchL1(pending, { maxBatchSize: batchSize, maxBatchChars });

  const extractSingle = async entry => {
    if (fatalError) {
      out[entry.index] = { ...entry.item, l1Error: fatalError };
      failedCount += 1;
      completed += 1;
      emitProgress();
      return;
    }
    const prompt = buildL1Prompt({
      meta: {
        answer_id: entry.answerId,
        platform: entry.item?.platform,
        question: entry.item?.question,
        question_intent: entry.questionIntent,
      },
      targetBrands,
      competitors,
      citations: entry.item?.citations?.items || [],
      answer: entry.answerText,
    });
    const res = await callLlmWithRetry(
      llmChat,
      { messages: [{ role: 'user', content: prompt }], temperature: 0.1, maxTokens: 2000 },
      { maxRetries: 1, retryDelayMs },
    );
    if (!res.ok) {
      if (res.fatal) fatalError = res.error;
      out[entry.index] = { ...entry.item, l1Error: res.error };
      failedCount += 1;
      completed += 1;
      emitProgress();
      return;
    }
    const parsed = parseLooseJson(res.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      out[entry.index] = { ...entry.item, l1Error: 'L1 返回不是有效 JSON' };
      failedCount += 1;
      completed += 1;
      emitProgress();
      return;
    }
    const validated = validateExtraction(parsed, entry.answerText, entry.item?.question || '', targetBrands);
    out[entry.index] = {
      ...entry.item,
      question_intent: entry.questionIntent,
      l1: validated,
      l1Meta: { targetKey, version: MONITOR_PROMPT_VERSION },
      l1Error: undefined,
    };
    extractedCount += 1;
    completed += 1;
    emitProgress();
  };

  await mapWithConcurrency(batches, Math.max(1, Math.min(8, Number(concurrency) || 6)), async batch => {
    if (fatalError) {
      for (const entry of batch) {
        out[entry.index] = { ...entry.item, l1Error: fatalError };
        failedCount += 1;
        completed += 1;
      }
      emitProgress();
      return;
    }

    if (batch.length === 1) {
      await extractSingle(batch[0]);
      return;
    }

    const prompt = buildBatchL1Prompt({ items: batch, targetBrands, competitors });
    const res = await callLlmWithRetry(
      llmChat,
      {
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
        maxTokens: Math.min(4800, Math.max(2400, batch.length * 950)),
      },
      { maxRetries: 1, retryDelayMs },
    );

    if (!res.ok) {
      if (res.fatal) {
        fatalError = res.error;
        for (const entry of batch) {
          out[entry.index] = { ...entry.item, l1Error: fatalError };
          failedCount += 1;
          completed += 1;
        }
        emitProgress();
        return;
      }
      for (const entry of batch) {
        fallbackCount += 1;
        await extractSingle(entry);
      }
      return;
    }

    const { matched, missing } = parseBatchL1Response(res.text, batch, targetBrands);
    for (const entry of batch) {
      const validated = matched.get(entry.answerId);
      if (!validated) continue;
      out[entry.index] = {
        ...entry.item,
        question_intent: entry.questionIntent,
        l1: validated,
        l1Meta: { targetKey, version: MONITOR_PROMPT_VERSION },
        l1Error: undefined,
      };
      extractedCount += 1;
      completed += 1;
    }
    emitProgress();

    for (const entry of missing) {
      fallbackCount += 1;
      await extractSingle(entry);
    }
  });

  return {
    items: out,
    reusedCount,
    extractedCount,
    failedCount,
    batchCount: batches.length,
    fallbackCount,
    fatalError,
  };
}
