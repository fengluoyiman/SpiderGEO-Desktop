/**
 * 鲁棒的大模型 JSON 解析与自动修复器
 *
 * 解决大模型输出长结构化诊断 JSON 时的四类高频故障：
 * 1. Markdown 代码块包裹与前后说明文字；
 * 2. 中文语境在 JSON 字符串值内直接夹带未转义英文双引号（如 "example": "开头写"产品说明"定位"）；
 * 3. 字符串内裸换行/制表符，或对象/数组尾随逗号；
 * 4. 输出触达 max_tokens 导致的尾部半截截断（自动回退至最后一个完整节点并闭合括号）。
 */

function stripFencesAndExtractJsonSlice(raw = '') {
  const source = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const objStart = source.indexOf('{');
  const arrStart = source.indexOf('[');
  let start = -1;
  if (objStart >= 0 && arrStart >= 0) start = Math.min(objStart, arrStart);
  else start = Math.max(objStart, arrStart);
  if (start < 0) return '';
  const openChar = source[start];
  const closeChar = openChar === '[' ? ']' : '}';
  const lastClose = source.lastIndexOf(closeChar);
  /* 若存在匹配的末尾闭合符则截取到末尾闭合符，否则保留到文本结尾交给截断恢复器处理 */
  return lastClose > start ? source.slice(start, lastClose + 1) : source.slice(start);
}

function nextNonSpaceIndex(text, from) {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/**
 * 判断在字符串内部遇到的 `"` 是否是真正的 JSON 字符串闭合引号。
 * 在合法 JSON 中，字符串结束引号后面（跳过空白后）只能是：
 * - `:`（当前字符串是对象 key）
 * - `,`（下一个元素或属性）
 * - `}` 或 `]`（当前对象或数组结束）
 * - 文本结尾
 *
 * 特别注意：若内部引用形如 `"标题": "回答"靠谱吗"时的写法"`，引号后紧跟汉字/字母，必然是未转义内部引号；
 * 若内部引用恰好跟中文标点或逗号如 `"回答"A", "B"两点"`，还要看后续结构。
 */
function isLikelyClosingQuote(text, quoteIdx, expectingKey) {
  const nextIdx = nextNonSpaceIndex(text, quoteIdx + 1);
  if (nextIdx >= text.length) return true;
  const ch = text[nextIdx];
  if (expectingKey) return ch === ':';
  if (ch === '}' || ch === ']') return true;
  if (ch === ',') {
    /* 检查逗号后面是否像下一个 JSON 值或对象属性名，避免字符串内出现 `"A", 后面却是普通中文句子` */
    const afterComma = nextNonSpaceIndex(text, nextIdx + 1);
    if (afterComma >= text.length) return true;
    const c2 = text[afterComma];
    if ('"{[-0123456789tfn]}'.includes(c2)) return true;
    return false;
  }
  return false;
}

/**
 * 状态机扫描修复：转义字符串内部裸双引号与裸换行、清理尾逗号。
 */
export function repairJsonString(input = '') {
  const src = String(input || '');
  if (!src) return '';
  const out = [];
  const stack = []; // '{' | '['
  let inString = false;
  let expectingKey = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];

    if (inString) {
      if (ch === '\\') {
        const next = src[i + 1];
        if (next != null) {
          if ('"\\/bfnrtu'.includes(next)) {
            out.push('\\', next);
          } else {
            /* 非法转义序列（如 \d 或 \s）：双写反斜杠保留原意 */
            out.push('\\\\', next);
          }
          i++;
          continue;
        }
        out.push('\\\\');
        continue;
      }
      if (ch === '"') {
        if (isLikelyClosingQuote(src, i, expectingKey)) {
          inString = false;
          out.push('"');
          if (expectingKey) expectingKey = false;
        } else {
          out.push('\\"');
        }
        continue;
      }
      if (ch === '\n') { out.push('\\n'); continue; }
      if (ch === '\r') { continue; }
      if (ch === '\t') { out.push('\\t'); continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) continue;
      out.push(ch);
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push('"');
      continue;
    }
    if (ch === '{') {
      stack.push('{');
      expectingKey = true;
      out.push('{');
      continue;
    }
    if (ch === '[') {
      stack.push('[');
      expectingKey = false;
      out.push('[');
      continue;
    }
    if (ch === ':') {
      expectingKey = false;
      out.push(':');
      continue;
    }
    if (ch === ',') {
      const nextIdx = nextNonSpaceIndex(src, i + 1);
      const nextCh = src[nextIdx];
      /* 忽略紧邻 } 或 ] 前的尾随逗号 */
      if (nextCh === '}' || nextCh === ']') continue;
      expectingKey = stack.at(-1) === '{';
      out.push(',');
      continue;
    }
    if (ch === '}' || ch === ']') {
      if (stack.length) stack.pop();
      expectingKey = false;
      out.push(ch);
      continue;
    }
    out.push(ch);
  }

  return out.join('');
}

/**
 * 针对被 max_tokens 截断的半截 JSON：从尾部逐段回退到最后一个可闭合边界并补全括号。
 */
function closeTruncatedJson(candidate = '') {
  let trimmed = String(candidate || '').trim();
  if (!trimmed) return '';

  const buildClosure = prefix => {
    const stack = [];
    let inStr = false;
    let esc = false;
    for (let i = 0; i < prefix.length; i++) {
      const ch = prefix[i];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') stack.push('}');
      else if (ch === '[') stack.push(']');
      else if ((ch === '}' || ch === ']') && stack.length) stack.pop();
    }
    if (inStr) return null;
    return prefix.replace(/,\s*$/, '') + stack.reverse().join('');
  };

  /* 收集安全切点：优先在完整闭合的 } 或 ] 边界截断（丢弃末尾残缺半截对象），其次才按普通属性逗号回退 */
  const structCutPoints = [trimmed.length];
  const commaCutPoints = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '}' || ch === ']') structCutPoints.push(i + 1);
    else if (ch === ',') commaCutPoints.push(i);
  }

  const orderedCuts = [
    ...[...new Set(structCutPoints)].sort((a, b) => b - a).slice(0, 60),
    ...[...new Set(commaCutPoints)].sort((a, b) => b - a).slice(0, 40),
  ];
  for (const cut of orderedCuts) {
    const prefix = trimmed.slice(0, cut).trim().replace(/,\s*$/, '');
    if (!prefix) continue;
    const closed = buildClosure(prefix);
    if (!closed) continue;
    try {
      return JSON.parse(closed);
    } catch {}
  }
  return null;
}

export function parseLooseJson(raw) {
  const fullSource = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const slice = stripFencesAndExtractJsonSlice(fullSource);
  if (!slice) throw new Error('模型返回不是有效 JSON');

  /* 1. 标准快速路径 */
  try { return JSON.parse(slice); } catch {}

  /* 2. 语法修复路径（未转义内部双引号、裸换行、尾随逗号） */
  const repaired = repairJsonString(slice);
  try { return JSON.parse(repaired); } catch {}

  /* 3. 截断闭合路径（应对长数组在末尾被 max_tokens 截断，必须对未经 lastIndexOf 误裁的全文起点做回退闭合） */
  const objStart = fullSource.indexOf('{');
  const arrStart = fullSource.indexOf('[');
  const rawStart = objStart >= 0 && arrStart >= 0 ? Math.min(objStart, arrStart) : Math.max(objStart, arrStart);
  const unclipped = rawStart >= 0 ? repairJsonString(fullSource.slice(rawStart)) : repaired;
  const recovered = closeTruncatedJson(unclipped) ?? closeTruncatedJson(repaired);
  if (recovered !== null) return recovered;

  throw new Error('模型返回不是有效 JSON');
}
