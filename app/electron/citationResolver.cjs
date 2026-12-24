'use strict';

const { runWithConcurrency } = require('./detectMulti.cjs');

// 单次回答内按 URL 合并请求，保留每一处引用的原始上下文及次序。
async function resolveLinks(page, items, normalizeUrl, max) {
  if (!page?.request?.get) return items;
  const entries = items.slice(0, max).map(item => ({ item, url: normalizeUrl(item.url) })).filter(row => row.url);
  const urls = [...new Set(entries.map(row => row.url))];
  const resolved = new Map();
  await runWithConcurrency(urls, async originalUrl => {
    let response;
    try {
      response = await page.request.get(originalUrl, { maxRedirects: 5, timeout: 10000, failOnStatusCode: false });
      const url = normalizeUrl(response.url()) || originalUrl;
      resolved.set(originalUrl, { url, status: response.status() });
    } catch {
      // 保留原始链接，供信源正文读取和人工核对。
    } finally {
      await response?.dispose?.().catch(() => {});
    }
  }, { concurrency: 6 });
  return entries.map(({ item, url: originalUrl }) => {
    const target = resolved.get(originalUrl);
    if (!target) return { ...item, url: originalUrl, originalUrl, redirectResolved: false, unverified: true };
    return { ...item, url: target.url, originalUrl, redirectResolved: target.url !== originalUrl,
      context: { ...(item.context || {}), status: target.status } };
  });
}

module.exports = { resolveLinks };
