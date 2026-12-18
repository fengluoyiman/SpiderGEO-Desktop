import { parseLooseJson } from './jsonRepair.mjs';

const BULLET_RE = /^\s*(?:[-*•▪·]\s+|\d+\s*[.)、:：-]\s*)/;
const NUMBERED_LINE_RE = /^\s*\d+\s*[.)、]/;
const MARKDOWN_HEADING_RE = /^\s*#{1,6}\s+/;
const APPENDIX_HEADING_RE = /^\s*#{1,6}\s*(?:附|附录|总结|核心规律|结语|说明|备注)(?:[:：、\s]|$)/i;
const HORIZONTAL_RULE_RE = /^\s*(?:[-*_]\s*){3,}$/;
const HEADER_RE = /^(?:问题清单|问题列表|目录|说明|备注|questions?|query(?: list)?|内容如下)\s*[:：]?$/i;
const METADATA_RE = /^(?:作者|来源|时间|日期|备注|说明)\s*[:：]/i;
const EDITORIAL_NOTE_RE = /\s*[（(][^（）()]{0,30}(?:用户常直接|贴图|贴表|提问习惯|编者注|备注)[^（）()]*[）)]\s*$/g;

function stripCodeFence(value) {
  return String(value || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function cleanQuestion(value) {
  let cleaned = String(value || '')
    .replace(/^\s*["'“”‘’]+|["'“”‘’]+\s*$/g, '')
    .replace(BULLET_RE, '')
    .replace(EDITORIAL_NOTE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  /* 仅当引号成对包裹整句时才去除首尾引号，保留句首如 “柜体用国产…” 的局部引号 */
  return cleaned;
}

function cleanRawQuestionLine(value) {
  const trimmed = String(value || '').trim()
    .replace(BULLET_RE, '')
    .replace(EDITORIAL_NOTE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.slice(1, -1).indexOf('"') < 0)
    || (trimmed.startsWith('“') && trimmed.endsWith('”') && !trimmed.slice(1, -1).includes('”'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function uniqueQuestions(values = [], cleaner = cleanQuestion) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const question = cleaner(value);
    if (!question || HEADER_RE.test(question) || HORIZONTAL_RULE_RE.test(question) || MARKDOWN_HEADING_RE.test(question)) continue;
    if (question.length < 2 || question.length > 500) continue;
    const key = question.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(question);
  }
  return result;
}

/**
 * 拆分单行内的多个独立问句，但将紧跟问号后的括号补充说明（如 `？（如见光板、拉直器）`）保留在原问句上。
 */
function splitLineQuestionsPreservingNotes(line = '') {
  const parts = String(line || '').split(/(?<=[？?])/).map(item => item.trim()).filter(Boolean);
  if (parts.length <= 1) return [line];
  const merged = [];
  for (const part of parts) {
    if (merged.length > 0 && /^[（(][^（）()]+[）)]$/.test(part)) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

/**
 * 监控面板「专业问题清单」逐行解析器：
 * 只按换行切分（绝不按逗号、顿号、分号切碎长尾问题），并自动剔除序号、Markdown 分节标题、分隔线和附录总结。
 */
export function parseQuestionLines(text = '') {
  const source = String(text || '').replace(/\u0000/g, '');
  const lines = source.split(/\r?\n/);
  const candidates = [];
  let inAppendix = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed)) continue;
    if (MARKDOWN_HEADING_RE.test(trimmed)) {
      inAppendix = APPENDIX_HEADING_RE.test(trimmed);
      continue;
    }
    if (inAppendix) continue;
    const cleaned = cleanRawQuestionLine(trimmed);
    if (!cleaned || HEADER_RE.test(cleaned) || METADATA_RE.test(cleaned)) continue;
    if (cleaned.length > 500 || /^(?:https?:\/\/|[\[{]|data:)/i.test(cleaned)) continue;
    candidates.push(cleaned);
  }
  return uniqueQuestions(candidates, cleanRawQuestionLine);
}

export function fallbackQuestionList(text = '') {
  const source = String(text || '').replace(/\u0000/g, '');
  const rawLines = source.split(/\r?\n/);
  const structuredNumberedCount = rawLines.filter(line => NUMBERED_LINE_RE.test(line) && /[？?]/.test(line)).length;
  const isStructuredQuestionBank = structuredNumberedCount >= 5;

  const candidates = [];
  let inAppendix = false;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed)) continue;
    if (MARKDOWN_HEADING_RE.test(trimmed)) {
      inAppendix = APPENDIX_HEADING_RE.test(trimmed);
      continue;
    }
    if (inAppendix) continue;

    const isNumbered = NUMBERED_LINE_RE.test(trimmed);
    const line = cleanRawQuestionLine(trimmed);
    if (!line || HEADER_RE.test(line) || METADATA_RE.test(line)) continue;
    if (line.length > 500 || /^(?:https?:\/\/|[\[{]|data:)/i.test(line)) continue;

    if (isStructuredQuestionBank) {
      /* 结构化编号题库（如 100 题 Markdown）：过滤导语/说明性陈述句，且每条编号问题保持完整不拆碎 */
      if (!/[？?]/.test(line)) continue;
      if (!isNumbered && /[:：]$/.test(line)) continue;
      candidates.push(line);
      continue;
    }

    const parts = splitLineQuestionsPreservingNotes(line);
    candidates.push(...parts);
  }
  return uniqueQuestions(candidates, isStructuredQuestionBank ? cleanRawQuestionLine : cleanQuestion);
}

export function parseQuestionList(raw, fallbackText = '') {
  const source = stripCodeFence(raw);
  let parsed = null;
  try { parsed = JSON.parse(source); } catch {
    try { parsed = parseLooseJson(source); } catch {}
  }
  const values = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object'
      ? (parsed.questions || parsed.queries || parsed.items || parsed.list || [])
      : []);
  const result = uniqueQuestions(Array.isArray(values) ? values : [values], cleanRawQuestionLine);
  return result.length ? result : fallbackQuestionList(fallbackText || source);
}

export function buildQuestionExtractionPrompt(text = '') {
  return `你是问题清单整理助手。请从用户上传的文件内容中提取“需要发送给 AI 平台提问”的问题，去掉标题、说明、答案、网址、作者和重复项；不要自行补造问题。保留原意，必要时只做轻微语序整理。严格只返回 JSON，不要 Markdown，不要解释，格式为 {"questions":["问题1","问题2"]}。每个问题一条，最多 100 条。

文件内容：
${String(text || '').slice(0, 120000)}`;
}

export function normalizeImportedQuestions(values = []) {
  return uniqueQuestions(values);
}
