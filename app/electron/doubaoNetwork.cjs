/**
 * 豆包网络采集层：监听必须在发送问题前挂载。
 * 只做响应/流解析与引用字段归一化，不负责 DOM 选择器。
 */

const { sanitizeAnswerText, cleanSourceTitle, isNonContentSourceUrl } = require('./detectSelectors.cjs');

const URL_RE = /https?:\/\/[^\s"'<>，。；、）\]【】]+/gi;
const DOUBAO_HOST_RE = /(^|\.)doubao\.com$/i;
const ASSET_HOST_RE = /(?:flow-imagex-sign\.byteimg\.com|byteimg\.com|passport\.byteacctimg\.com|static\.bytednsdoc\.com|douyinvod\.com|douyinpic\.com|pstatp\.com|bytednsdoc\.com)$/i;
const ASSET_PATH_RE = /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp4)(?:$|[?#])/i;
const ANSWER_KEY_RE = /(?:answer|response|message[_-]?text|message[_-]?content|markdown|prose|content|text|result|reply)/i;
const EXCLUDE_KEY_RE = /(?:question|query|prompt|input|placeholder|suggest|recommend|title|url|href|name|label|icon|error|code|id)/i;
const CITATION_KEY_RE = /(?:citation|reference|referer|source|origin|link|url|href|来源|信源|引用|参考|资料)/i;
const STRUCTURED_CONTENT_RE = /(?:application\/json|application\/graphql|application\/ndjson|text\/event-stream|text\/plain)/i;
const DONE_RE = /(?:\[DONE\]|"(?:done|finished|completed|is_finished|isFinish|finish_reason)"\s*:\s*(?:true|"stop"|"done"|"completed")|(?:event|type|status)\s*[:=]\s*["'](?:done|completed|finish|success|stop)["'])/i;

function text(value) {
  return typeof value === 'string' ? value : String(value ?? '');
}

function isExternalUrl(value) {
  try {
    const url = new URL(text(value).trim());
    return /^https?:$/i.test(url.protocol) && !DOUBAO_HOST_RE.test(url.hostname) && !ASSET_HOST_RE.test(url.hostname) && !ASSET_PATH_RE.test(url.pathname) && !isNonContentSourceUrl(url.href);
  } catch {
    return false;
  }
}

function normalizeUrl(value) {
  /* 历史消息里的引用 URL 常被二次 JSON 编码，末尾会带反斜杠或引号。 */
  const raw = text(value).trim().replace(/[\s.,;:!?\]"'\\，。；：！？、）】]+$/g, '');
  return isExternalUrl(raw) ? raw : '';
}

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
  if (EXCLUDE_KEY_RE.test(field)) return -Infinity;
  if (/^https?:\/\/\S+$/i.test(candidate)) return -Infinity;
  let score = Math.min(candidate.length, 20000) / 100;
  if (ANSWER_KEY_RE.test(field)) score += 1000;
  if (/markdown|prose|message[_-]?text|message[_-]?content|answer/i.test(field)) score += 500;
  if (/^(?:data|payload|result|response|message|content)$/i.test(String(key || ''))) score += 80;
  if (/豆包|工作台|新对话|输入消息|推荐问题|下载电脑版/.test(candidate)) score -= 1000;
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

function extractNetworkResult(records = []) {
  const answerCandidates = [];
  const citations = [];
  const seenUrls = new Set();
  let explicitDone = false;
  const parsedPayloads = [];
  const embeddedSeen = new Set();

  for (const record of records) {
    const raw = text(record.raw);
    if (DONE_RE.test(raw) || record.done === true || /done|finish|complete|end/i.test(text(record.event || record.__sseEvent))) explicitDone = true;
    const payloads = parsePayload(raw);
    if (record.payload && typeof record.payload === 'object') payloads.push(record.payload);
    parsedPayloads.push(...payloads.map(payload => ({ payload, record: { ...record, raw: undefined } })));
    for (const match of raw.matchAll(URL_RE)) {
      const url = normalizeUrl(match[0]);
      if (!isExternalUrl(url)) continue;
      if (url && !seenUrls.has(url)) {
        seenUrls.add(url);
        citations.push({ url, title: '', visibleText: '', source: 'network-raw-url', sourceType: 'network-citation', confidence: 0.82, unverified: false, context: { responseUrl: record.url || '' } });
      }
    }
    for (const payload of payloads) {
      /* batch_get 会带回整个会话列表。只解析当前会话最后一条消息，
       * 避免把历史回答的引用混入本次结果。 */
      let roots = [payload];
      const conversations = payload?.downlink_body?.batch_get_conv_info_downlink_body?.conversation_info_list;
      if (Array.isArray(conversations)) {
        const withMessages = conversations.filter(item => Array.isArray(item?.messages) && item.messages.length);
        const current = withMessages.sort((a, b) => Number(b.update_time || 0) - Number(a.update_time || 0))[0];
        roots = current?.messages?.slice(-1).map(message => {
          const parsed = parsePayload(text(message.content));
          return parsed.length ? parsed[0] : message;
        }) || [];
      }
      for (const root of roots) {
        /* 结构化引用块优先：block_type 10025 的 search_query_result_block，
         * 每条 text_card/video_card 都带原始 URL，这是最可靠的引用来源。 */
        walk(root, item => {
          const block = item?.content?.search_query_result_block || item?.search_query_result_block;
          if (!block || !Array.isArray(block.results)) return;
          for (const result of block.results) {
            const card = result?.text_card || result?.video_card;
            const url = normalizeUrl(card?.url || card?.main_site_url);
            if (!url) continue;
            const existing = citations.find(citation => citation.url === url);
            if (existing) {
              existing.structured = true;
              existing.source = 'network-search-result';
              existing.sourceType = 'network-citation';
              existing.title ||= text(card?.title || card?.video_captions);
              existing.visibleText ||= text(card?.title || card?.video_captions);
              existing.confidence = Math.max(existing.confidence || 0, 0.995);
              existing.context = { ...(existing.context || {}), summary: text(block.summary), index: Number(card?.index || 0), searchId: text(card?.search_id), responseUrl: record.url || '' };
              continue;
            }
            seenUrls.add(url);
            citations.push({
              url,
              title: text(card?.title || card?.video_captions),
              visibleText: text(card?.title || card?.video_captions),
              source: 'network-search-result', sourceType: 'network-citation', confidence: 0.995, unverified: false, structured: true,
              context: { summary: text(block.summary), index: Number(card?.index || 0), searchId: text(card?.search_id), responseUrl: record.url || '' },
            });
          }
        });
        const visit = (item, key, path) => {
        const field = `${key || ''} ${path.join('.')}`;
        if (typeof item === 'string') {
          const value = item.trim();
          /* 豆包历史消息接口把 block/content 再编码成 JSON 字符串；
           * 先解析这一层，才能看到 search_query_result_block.results[].text_card.url。 */
          if ((value.startsWith('{') || value.startsWith('[')) && value.length < 8_000_000 && !embeddedSeen.has(value)) {
            embeddedSeen.add(value);
            for (const embedded of parsePayload(value)) walk(embedded, visit, path);
          }
          const url = normalizeUrl(value);
          if (url && (CITATION_KEY_RE.test(field) || isExternalUrl(value))) {
            if (!isExternalUrl(url)) return;
            if (!seenUrls.has(url)) {
              seenUrls.add(url);
              citations.push({ url, title: '', visibleText: '', source: 'network-field', sourceType: 'network-citation', confidence: CITATION_KEY_RE.test(field) ? 0.98 : 0.84, unverified: false, context: { field, responseUrl: record.url || '' } });
            }
          }
          const score = scoreAnswer(value, key, path);
          if (score > -Infinity) answerCandidates.push({ text: value, score, field });
        } else if (typeof item === 'object' && item) {
              const candidateUrl = normalizeUrl(item.url || item.href || item.link || item.source_url || item.sourceUrl);
          if (candidateUrl) {
            const existing = citations.find(citation => citation.url === candidateUrl);
            if (existing) {
              existing.title ||= text(item.title || item.name || item.label);
              existing.visibleText ||= text(item.text || item.snippet || item.description);
              existing.confidence = Math.max(existing.confidence || 0, 0.98);
            } else {
              seenUrls.add(candidateUrl);
              citations.push({ url: candidateUrl, title: text(item.title || item.name || item.label), visibleText: text(item.text || item.snippet || item.description), source: 'network-citation-object', sourceType: 'network-citation', confidence: 0.98, unverified: false, context: { field, responseUrl: record.url || '' } });
            }
          }
          if (item.done === true || item.finished === true || item.completed === true || item.is_finished === true || item.finish_reason === 'stop') explicitDone = true;
        }
      };
      walk(root, visit);
      }
    }
  }

  answerCandidates.sort((a, b) => b.score - a.score || b.text.length - a.text.length);
  const answer = sanitizeAnswerText(answerCandidates[0]?.text || '').trim();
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

function isCandidateResponse(response) {
  const url = text(response?.url?.()).toLowerCase();
  if (!url || !/https?:\/\//i.test(url)) return false;
  let hostname = '';
  try { hostname = new URL(url).hostname; } catch {}
  if (!DOUBAO_HOST_RE.test(hostname)) return false;
  const resourceType = text(response?.request?.()?.resourceType?.()).toLowerCase();
  const headers = response?.headers?.() || {};
  const contentType = text(headers['content-type'] || headers['Content-Type']).toLowerCase();
  return resourceType === 'xhr' || resourceType === 'fetch' || STRUCTURED_CONTENT_RE.test(contentType) || /api|conversation|message|stream|chat|search/i.test(url);
}

function createDoubaoNetworkCapture({ page, maxBodyBytes = 12 * 1024 * 1024 } = {}) {
  if (!page) throw new Error('网络采集需要 page');
  const records = [];
  const pending = new Set();
  let settled = false;
  let sawCandidate = false;
  let resolveCompletion;
  const completion = new Promise(resolve => { resolveCompletion = resolve; });

  const maybeComplete = reason => {
    if (settled) return;
    const parsed = extractNetworkResult(records);
    if (parsed.answer && (parsed.completed || reason === 'response-body-closed' || reason === 'websocket-done')) {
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
      maybeComplete('response-body-closed');
    }).finally(() => pending.delete(token));
  };

  const onWebSocket = websocket => {
    const url = text(websocket?.url?.());
    if (!url || !DOUBAO_HOST_RE.test(new URL(url).hostname)) return;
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

module.exports = {
  DOUBAO_HOST_RE,
  parseSseRecords,
  parsePayload,
  extractNetworkResult,
  createDoubaoNetworkCapture,
  resolveCitationUrls,
  normalizeUrl,
};
