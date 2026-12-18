/**
 * 通用聊天平台网络采集层（豆包之外：元宝 / DeepSeek / 通义千问 / 文心一言）
 *
 * 与 doubaoNetwork.cjs 同一套解析语义，但平台域名、资源域名、页面杂质
 * 词表由配置注入，避免为每个平台复制一份 SSE/JSON 解析。
 * 监听必须在发送问题前挂载，否则会漏掉首帧。
 */

const { isNonContentSourceUrl, sanitizeAnswerText, cleanSourceTitle } = require('./detectSelectors.cjs');

const URL_RE = /https?:\/\/[^\s"'<>，。；、）\]【】]+/gi;
const ASSET_PATH_RE = /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp4|mp3|m4a|webm)(?:$|[?#])/i;
const ANSWER_KEY_RE = /(?:answer|response|message[_-]?text|message[_-]?content|markdown|prose|content|text|result|reply|delta)/i;
const EXCLUDE_KEY_RE = /(?:question|query|prompt|input|placeholder|suggest|recommend|title|url|href|name|label|icon|error|id)$/i;
const CITATION_KEY_RE = /(?:citation|reference|referer|source|origin|link|url|href|来源|信源|引用|参考|资料|sources)/i;
const STRUCTURED_CONTENT_RE = /(?:application\/json|application\/graphql|application\/ndjson|text\/event-stream|text\/plain)/i;
const DONE_RE = /(?:\[DONE\]|"(?:done|finished|completed|is_finished|isFinish|finish_reason)"\s*:\s*(?:true|"stop"|"done"|"completed")|(?:event|type|status)\s*[:=]\s*["'](?:done|completed|finish|success|stop|message_end)["'])/i;

function text(value) {
  return typeof value === 'string' ? value : String(value ?? '');
}

function buildNetworkLayer({
  platform = 'chat',
  platformHostRe = /(?!)/,
  assetHostRe = /(?!)/,
  pageChromeRe = /(?!)/,
  maxBodyBytes = 12 * 1024 * 1024,
} = {}) {
  const isExternalUrl = value => {
    try {
      const url = new URL(text(value).trim());
      return /^https?:$/i.test(url.protocol)
        && !platformHostRe.test(url.hostname)
        && !assetHostRe.test(url.hostname)
        && !ASSET_PATH_RE.test(url.pathname)
        && !isNonContentSourceUrl(url.href);
    } catch {
      return false;
    }
  };

  const normalizeUrl = value => {
    /* 历史消息里的引用 URL 常被二次 JSON 编码，末尾会带反斜杠或引号。 */
    const raw = text(value).trim().replace(/[\s.,;:!?\]"'\\，。；：！？、）】]+$/g, '');
    return isExternalUrl(raw) ? raw : '';
  };

  const isCandidateResponse = response => {
    const url = text(response?.url?.()).toLowerCase();
    if (!url || !/https?:\/\//i.test(url)) return false;
    let hostname = '';
    try { hostname = new URL(url).hostname; } catch {}
    if (!platformHostRe.test(hostname)) return false;
    const resourceType = text(response?.request?.()?.resourceType?.()).toLowerCase();
    const headers = response?.headers?.() || {};
    const contentType = text(headers['content-type'] || headers['Content-Type']).toLowerCase();
    return resourceType === 'xhr' || resourceType === 'fetch' || STRUCTURED_CONTENT_RE.test(contentType) || /api|conversation|message|stream|chat|search|completion/i.test(url);
  };

  function parseJsonLine(value) {
    const raw = text(value).trim();
    if (!raw || raw === '[DONE]') return null;
    const withoutPrefix = raw.replace(/^data:\s*/i, '').trim();
    if (!withoutPrefix || withoutPrefix === '[DONE]') return null;
    try { return JSON.parse(withoutPrefix); } catch { return null; }
  }

  function parseSseRecords(raw) {
    const value = text(raw);
    const records = [];
    const blocks = value.split(/(?=^event:)/im);
    for (const block of blocks) {
      const fields = { event: '', data: [] };
      for (const line of block.split(/\r?\n/)) {
        if (/^event:/i.test(line)) fields.event = line.slice(line.indexOf(':') + 1).trim();
        else if (/^data:/i.test(line)) fields.data.push(line.slice(line.indexOf(':') + 1).trim());
      }
      if (fields.event || fields.data.length) {
        const dataValues = fields.data.length > 1 ? fields.data : [fields.data.join('\n')];
        let parsedAny = false;
        for (const data of dataValues) {
          const parsed = parseJsonLine(data);
          if (parsed !== null) {
            parsedAny = true;
            records.push({ __sseEvent: fields.event, ...((parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : { data: parsed }) });
          } else if (/done|finish|complete|end/i.test(fields.event) || data === '[DONE]') {
            parsedAny = true;
            records.push({ event: fields.event || 'done', done: true });
          }
        }
        if (!parsedAny && fields.event && /done|finish|complete|end/i.test(fields.event)) records.push({ event: fields.event, done: true });
        continue;
      }
      const parsed = parseJsonLine(block);
      if (parsed !== null) records.push(parsed);
    }
    return records;
  }

  function parsePayload(raw) {
    const value = text(raw);
    const parsed = [];
    try { parsed.push(JSON.parse(value)); } catch {}
    parsed.push(...parseSseRecords(value));
    if (!parsed.length) {
      for (const line of value.split(/\r?\n/)) {
        try { parsed.push(JSON.parse(line)); } catch {}
      }
    }
    return parsed;
  }

  function scoreAnswer(value, key, path) {
    const candidate = text(value).trim();
    if (candidate.length < 20 || candidate.length > 2_000_000) return -Infinity;
    const field = `${key || ''} ${path.join('.')}`;
    if (EXCLUDE_KEY_RE.test(String(key || ''))) return -Infinity;
    if (/^https?:\/\/\S+$/i.test(candidate)) return -Infinity;
    let score = Math.min(candidate.length, 20000) / 100;
    if (ANSWER_KEY_RE.test(field)) score += 1000;
    if (/markdown|prose|message[_-]?text|message[_-]?content|answer/i.test(field)) score += 500;
    if (/^(?:data|payload|result|response|message|content)$/i.test(String(key || ''))) score += 80;
    if (pageChromeRe.test(candidate)) score -= 1000;
    return score;
  }

  function walk(value, visitor, path = [], seen = new Set()) {
    if (value == null) return;
    if (typeof value === 'object') {
      if (seen.has(value)) return;
      seen.add(value);
      if (Array.isArray(value)) value.forEach((item, index) => {
        visitor(item, String(index), path);
        walk(item, visitor, [...path, String(index)], seen);
      });
      else Object.entries(value).forEach(([key, item]) => {
        visitor(item, key, path);
        walk(item, visitor, [...path, key], seen);
      });
    }
  }

  /**
   * 流式增量拼接（OpenAI / SSE 风格）。
   * 逐片追加，同时兼容两种服务端策略：
   * - 增量分片：每片只带新增文本，直接追加；
   * - 全量重发：某片以已累积文本开头，视为覆盖。
   * 若某片已经包含在累积尾部（重复帧），跳过，避免回答被复制两遍。
   */
  function createStreamAccumulator() {
    let value = '';
    const push = fragment => {
      const piece = text(fragment);
      if (!piece) return;
      if (value.endsWith(piece)) return;
      if (piece.startsWith(value)) { value = piece; return; }
      value += piece;
    };
    return { push, get value() { return value; } };
  }

  function isCitationResponse(record = {}) {
    try {
      const parsed = new URL(text(record.url));
      /* 只看路径和查询参数，避免平台 hostname 中的“chat”误命中。 */
      const endpoint = `${parsed.pathname}${parsed.search}`.toLowerCase();
      return /(?:\/api(?:\/|$)|\/eb(?:\/|$)|\/chat(?:\/|$)|\/conversation(?:\/|$)|\/conv(?:\/|$)|\/dialogue(?:\/|$)|\/message(?:\/|$)|\/stream(?:\/|$)|\/search(?:\/|$)|\/answer(?:\/|$)|\/ask(?:\/|$)|\/query(?:\/|$)|\/completion(?:\/|$)|citation|reference)/i.test(endpoint);
    } catch {
      return false;
    }
  }

  function extractNetworkResult(records = []) {
    const answerCandidates = [];
    const citations = [];
    const seenUrls = new Set();
    let explicitDone = false;
    const parsedPayloads = [];
    const embeddedSeen = new Set();
    const stream = createStreamAccumulator();

    /** 收集流式增量：delta/content、choices[].delta.content、text 等常见字段。 */
    const collectStreamDeltas = (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const DELTA_KEY_RE = /^(?:content|text|delta_content|deltaContent|output_text)$/i;
      const visit = (node, inDelta = false, depth = 0) => {
        if (!node || typeof node !== 'object' || depth > 8) return;
        if (Array.isArray(node)) { node.forEach(item => visit(item, inDelta, depth + 1)); return; }
        for (const [key, item] of Object.entries(node)) {
          if (typeof item === 'string') {
            /* 只在 delta 语境中采摘，避免把整段正文按分片重复累计。 */
            if (inDelta && DELTA_KEY_RE.test(key)) stream.push(item);
            continue;
          }
          if (!item || typeof item !== 'object') continue;
          visit(item, inDelta || /^(?:delta|incremental|chunk|message)$/i.test(key), depth + 1);
        }
      };
      visit(payload);
    };

    for (const record of records) {
      const raw = text(record.raw);
      if (DONE_RE.test(raw) || record.done === true || /done|finish|complete|end/i.test(text(record.event || record.__sseEvent))) explicitDone = true;
      const payloads = parsePayload(raw);
      if (record.payload && typeof record.payload === 'object') payloads.push(record.payload);
      parsedPayloads.push(...payloads.map(payload => ({ payload, record: { ...record, raw: undefined } })));
      /* 页面初始化接口经常携带 CDN/下载包 URL（例如千问 CMS 返回的 .zip），
       * 不是当前回答信源。只有候选聊天/搜索响应中的裸 URL 才进入引用降级。 */
      if (isCitationResponse(record)) for (const match of raw.matchAll(URL_RE)) {
        const url = normalizeUrl(match[0]);
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);
        citations.push({ url, title: '', visibleText: '', source: 'network-raw-url', sourceType: 'network-citation', confidence: 0.82, unverified: false, context: { responseUrl: record.url || '' } });
      }
      for (const payload of payloads) {
        collectStreamDeltas(payload);
        const visit = (item, key, path) => {
          const field = `${key || ''} ${path.join('.')}`;
          if (typeof item === 'string') {
            const value = item.trim();
            /* 部分平台把 block/content 再编码成 JSON 字符串；先解析这一层，
             * 才能看到内部的引用对象。 */
            if ((value.startsWith('{') || value.startsWith('[')) && value.length < 8_000_000 && !embeddedSeen.has(value)) {
              embeddedSeen.add(value);
              for (const embedded of parsePayload(value)) walk(embedded, visit, path);
            }
            const url = normalizeUrl(value);
            if (url && isCitationResponse(record) && (CITATION_KEY_RE.test(field) || isExternalUrl(value))) {
              if (!seenUrls.has(url)) {
                seenUrls.add(url);
                citations.push({ url, title: '', visibleText: '', source: 'network-field', sourceType: 'network-citation', confidence: CITATION_KEY_RE.test(field) ? 0.98 : 0.84, unverified: false, context: { field, responseUrl: record.url || '' } });
              }
            }
            const score = scoreAnswer(value, key, path);
            if (score > -Infinity) answerCandidates.push({ text: value, score, field });
          } else if (typeof item === 'object' && item) {
            const candidateUrl = normalizeUrl(
              item.url || item.href || item.link || item.source_url || item.sourceUrl
              || item.origin_url || item.originUrl || item.target_url || item.targetUrl
              || item.doc_url || item.web_url || item.page_url || item.site_url
            );
            if (candidateUrl && (isCitationResponse(record) || CITATION_KEY_RE.test(field))) {
              const rawTitle = text(item.title || item.doc_title || item.name || item.label || item.site_name || item.source_name);
              const cleanedTitle = rawTitle ? cleanSourceTitle(rawTitle, candidateUrl) : '';
              const rawSnippet = sanitizeAnswerText(text(item.text || item.snippet || item.description || item.summary || item.abstract)).trim();
              const existing = citations.find(citation => citation.url === candidateUrl);
              if (existing) {
                if (!existing.title || existing.title === existing.domain) existing.title = cleanedTitle || existing.title;
                existing.visibleText ||= rawSnippet;
                existing.confidence = Math.max(existing.confidence || 0, 0.98);
              } else {
                seenUrls.add(candidateUrl);
                citations.push({ url: candidateUrl, title: cleanedTitle, visibleText: rawSnippet, source: 'network-citation-object', sourceType: 'network-citation', confidence: 0.98, unverified: false, context: { field, responseUrl: record.url || '' } });
              }
            }
            if (item.done === true || item.finished === true || item.completed === true || item.is_finished === true || item.finish_reason === 'stop') explicitDone = true;
          }
        };
        walk(payload, visit);
      }
    }

    answerCandidates.sort((a, b) => b.score - a.score || b.text.length - a.text.length);
    const streamed = sanitizeAnswerText(stream.value).trim();
    const bestCandidate = sanitizeAnswerText(answerCandidates[0]?.text || '').trim();
    const answer = streamed.length >= 20 && streamed.length >= bestCandidate.length
      ? streamed
      : bestCandidate;
    const structuredCandidates = records.filter(record => STRUCTURED_CONTENT_RE.test(text(record.contentType)));
    const citationCandidates = citations.filter(item => (item.structured === true || /^network-citation-object$|^network-field$/i.test(item.sourceType)) && isExternalUrl(item.url));
    const authoritativeCitations = citationCandidates.length ? citationCandidates : citations;
    return {
      answer,
      citations: authoritativeCitations,
      structuredRecords: structuredCandidates.length,
      completed: Boolean(explicitDone || (answer && records.some(record => record.closed === true))),
      completionReason: explicitDone ? 'network-explicit-done' : (answer ? 'network-response-closed' : ''),
      payloads: parsedPayloads,
      records: records.map(record => ({ ...record })),
    };
  }

  function createCapture({ page } = {}) {
    if (!page) throw new Error('网络采集需要 page');
    const records = [];
    const pending = new Set();
    let settled = false;
    let sawCandidate = false;
    let resolveCompletion;
    const completion = new Promise(resolve => { resolveCompletion = resolve; });

    const maybeComplete = (reason, record = null) => {
      if (settled) return;
      const parsed = extractNetworkResult(records);
      const fromChatEndpoint = !record || isCitationResponse(record);
      if (parsed.answer && (parsed.completed || (fromChatEndpoint && (reason === 'response-body-closed' || reason === 'websocket-done')))) {
        settled = true;
        resolveCompletion({ ...parsed, completionReason: parsed.completionReason || reason });
      }
    };

    const onResponse = response => {
      if (!isCandidateResponse(response)) return;
      sawCandidate = true;
      const token = {};
      pending.add(token);
      Promise.resolve().then(async () => {
        let raw = '';
        try {
          const body = await response.body();
          const slice = body.length > maxBodyBytes ? body.subarray(0, maxBodyBytes) : body;
          raw = new TextDecoder('utf-8', { fatal: false }).decode(slice).replace(/\uFFFD+$/g, '');
        } catch {}
        const record = { url: text(response.url?.()), status: Number(response.status?.() || 0), contentType: text(response.headers?.()?.['content-type'] || ''), raw, source: 'response', closed: true };
        records.push(record);
        maybeComplete('response-body-closed', record);
      }).finally(() => pending.delete(token));
    };

    const onWebSocket = websocket => {
      const url = text(websocket?.url?.());
      if (!url) return;
      try { if (!platformHostRe.test(new URL(url).hostname)) return; } catch { return; }
      const onFrame = data => {
        const raw = Buffer.isBuffer(data) ? data.toString('utf8') : text(data);
        records.push({ url, status: 101, contentType: 'websocket', raw, source: 'websocket', closed: false });
        maybeComplete('websocket-done');
      };
      websocket.on('framereceived', onFrame);
      websocket.on('close', () => { for (const record of records) if (record.url === url) record.closed = true; maybeComplete('websocket-closed'); });
    };

    page.on('response', onResponse);
    page.on('websocket', onWebSocket);

    return {
      async waitForCompletion({ timeoutMs = 150000 } = {}) {
        const timeout = new Promise(resolve => setTimeout(() => resolve({ ...extractNetworkResult(records), timedOut: true, pending: pending.size, sawCandidate }), timeoutMs));
        return Promise.race([completion, timeout]);
      },
      snapshot() { return extractNetworkResult(records); },
      records() { return records.map(record => ({ ...record })); },
      resolveCitationUrls: items => resolveCitationUrls(page, items),
      dispose() {
        page.off('response', onResponse);
        page.off('websocket', onWebSocket);
      },
    };
  }

  async function resolveCitationUrls(page, items = [], { max = 50 } = {}) {
    if (!page?.request?.get) return items;
    const output = [];
    for (const item of items.slice(0, max)) {
      const originalUrl = normalizeUrl(item.url);
      if (!originalUrl) continue;
      try {
        const response = await page.request.get(originalUrl, { maxRedirects: 5, timeout: 10000, failOnStatusCode: false });
        const finalUrl = normalizeUrl(response.url()) || originalUrl;
        output.push({ ...item, url: finalUrl, originalUrl, redirectResolved: finalUrl !== originalUrl, context: { ...(item.context || {}), status: response.status() } });
      } catch {
        output.push({ ...item, url: originalUrl, originalUrl, redirectResolved: false, unverified: true });
      }
    }
    return output;
  }

  return { extractNetworkResult, parseSseRecords, parsePayload, normalizeUrl, isExternalUrl, createCapture, resolveCitationUrls };
}

/**
 * 创建平台网络采集层。
 * @returns {{ createCapture: ({page}) => capture, extractNetworkResult, parseSseRecords, parsePayload, normalizeUrl, isExternalUrl, resolveCitationUrls }}
 */
function createNetworkCapture(options = {}) {
  return buildNetworkLayer(options);
}

module.exports = { createNetworkCapture, ASSET_PATH_RE };
