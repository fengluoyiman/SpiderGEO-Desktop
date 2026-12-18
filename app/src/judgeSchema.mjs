/**
 * GEO Agent Judge 协议与提示词（纯函数）
 * Agent 只负责语义审查；频次、覆盖率等确定性指标仍由规则系统计算。
 */

export const JUDGE_VERSION = 1;

export function buildJudgeInput({ brandName = '', brandKeywords = [], competitors = [], question = '', answer = '', citations = [], platform = '' } = {}) {
  return {
    version: JUDGE_VERSION,
    platform: String(platform || ''),
    brand: { name: String(brandName || ''), keywords: (brandKeywords || []).map(String).filter(Boolean) },
    competitors: (competitors || []).map(String).filter(Boolean),
    question: String(question || ''),
    answer: String(answer || ''),
    citations: Array.isArray(citations) ? citations : [],
  };
}

export function buildJudgePrompt(input) {
  const data = buildJudgeInput(input);
  return `你是 GEO 检测审查员。请只输出 JSON，不要 Markdown，不要解释。

任务：审查 AI 平台回答中品牌、竞品和引用的语义表现。不要根据常识补充回答中没有的事实。

输出结构必须严格符合：
{
  "answerValid": true,
  "summary": "不超过100字",
  "brand": {"mentioned": false, "recommended": false, "sentiment": "positive|neutral|negative|mixed|unknown", "context": ""},
  "competitors": [{"name":"", "mentioned":true, "recommended":false, "relativePosition":"preferred|alternative|mentioned|unknown", "context":""}],
  "citations": [{"url":"", "supportsAnswer":false, "sourceType":"official|media|encyclopedia|community|commerce|academic|other|unknown", "reason":""}],
  "quality": {"completeness": 0, "factuality": 0, "citationQuality": 0},
  "issues": []
}

约束：
1. mentioned/recommended/supportsAnswer 只能是布尔值；质量分数为 0 到 1；
2. 没有证据时使用 false、unknown 或空数组，不要猜测；
3. 品牌提及率和竞品频次由程序计算，不要在 JSON 中虚构统计数字；
4. 只审查以下证据：
${JSON.stringify(data, null, 2)}`;
}

function bool(value, fallback = false) { return typeof value === 'boolean' ? value : fallback; }
function score(value) { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0; }

export function normalizeJudgeResult(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const allowedSentiments = new Set(['positive', 'neutral', 'negative', 'mixed', 'unknown']);
  const sentiment = allowedSentiments.has(source.brand?.sentiment) ? source.brand.sentiment : 'unknown';
  return {
    version: JUDGE_VERSION,
    answerValid: bool(source.answerValid),
    summary: String(source.summary || '').slice(0, 500),
    brand: {
      mentioned: bool(source.brand?.mentioned),
      recommended: bool(source.brand?.recommended),
      sentiment,
      context: String(source.brand?.context || '').slice(0, 1000),
    },
    competitors: Array.isArray(source.competitors) ? source.competitors.map(item => ({
      name: String(item?.name || '').slice(0, 120),
      mentioned: bool(item?.mentioned),
      recommended: bool(item?.recommended),
      relativePosition: String(item?.relativePosition || 'unknown'),
      context: String(item?.context || '').slice(0, 500),
    })).filter(item => item.name) : [],
    citations: Array.isArray(source.citations) ? source.citations.map(item => ({
      url: String(item?.url || '').slice(0, 1000),
      supportsAnswer: bool(item?.supportsAnswer),
      sourceType: String(item?.sourceType || 'unknown'),
      reason: String(item?.reason || '').slice(0, 500),
    })).filter(item => item.url) : [],
    quality: {
      completeness: score(source.quality?.completeness),
      factuality: score(source.quality?.factuality),
      citationQuality: score(source.quality?.citationQuality),
    },
    issues: Array.isArray(source.issues) ? source.issues.map(x => String(x).slice(0, 300)).filter(Boolean).slice(0, 20) : [],
  };
}
