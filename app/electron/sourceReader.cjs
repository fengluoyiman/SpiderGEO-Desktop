'use strict';

const { lookup } = require('node:dns').promises;
const { isIP, BlockList } = require('node:net');
const { randomUUID } = require('node:crypto');
const { decodeFetchedHtml } = require('./urlFetcher.cjs');

const excluded = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) excluded.addSubnet(ip, bits);

async function publicUrl(raw, resolve = lookup) {
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) throw Error('仅支持公开网页');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = await resolve(host, { all: true });
  if (!ips.length || ips.some(({ address }) => isIP(address) === 4 ? excluded.check(address)
    : isIP(address) !== 6 || !/^[23][\da-f]{3}:/i.test(address) || /^2001:(?:0:|db8:|:)/i.test(address))) {
    throw Error('禁止访问非公开地址');
  }
  return url.href;
}

async function fetchSource(raw) {
  const { net } = require('electron');
  const signal = AbortSignal.timeout(12000);
  let url = raw;
  for (let i = 0; i < 6; i++) {
    url = await publicUrl(url);
    const init = { signal, credentials: 'omit', redirect: 'manual' };
    let res;
    try {
      res = await net.fetch(url, init);
    } catch (error) {
      if (!/ERR_HTTP2_PROTOCOL_ERROR/.test(error.message)) throw error;
      // Chromium 协议协商失败时，使用 Node 的 HTTP/1.1 客户端重试一次。
      res = await fetch(url, init);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || /^(image|audio|video)\/|application\/(pdf|octet-stream)/i.test(contentType)) {
      await res.body?.cancel();
      throw Error('无法读取网页 HTTP ' + res.status);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      if ((size += chunk.length) > 4 * 1024 * 1024) throw Error('响应过大');
      chunks.push(chunk);
    }
    return decodeFetchedHtml(Buffer.concat(chunks), { contentType, maxChars: 3 * 1024 * 1024 });
  }
  throw Error('重定向过多');
}

// 单次临时会话，无 preload、账号或平台 Cookie，只返回可见正文与结构标签。
async function renderSource(raw) {
  const { BrowserWindow, session } = require('electron');
  const url = await publicUrl(raw);
  const isolated = session.fromPartition('source-' + randomUUID(), { cache: false });
  isolated.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', event => event.preventDefault());
  isolated.webRequest.onBeforeRequest((details, cb) => {
    if (['image', 'media', 'font', 'object', 'webSocket', 'subFrame'].includes(details.resourceType)) return cb({ cancel: true });
    publicUrl(details.url).then(() => cb({}), () => cb({ cancel: true }));
  });
  const win = new BrowserWindow({ show: false, webPreferences: {
    session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true,
    backgroundThrottling: false, disableDialogs: true,
  } });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.on('will-prevent-unload', event => event.preventDefault());
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('网页渲染超时')), 18000); }),
      (async () => {
        await win.loadURL(url);
        let previous = '';
        for (let i = 0; i < 9; i++) {
          await new Promise(resolve => setTimeout(resolve, 700));
          if (win.isDestroyed()) throw Error('网页已关闭');
          const html = await wc.executeJavaScriptInIsolatedWorld(999, [{ code: '(' + snapshot.toString() + ')()' }]);
          if (html.length > 80 && html === previous) return html;
          previous = html;
        }
        return previous;
      })(),
    ]);
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
    isolated.webRequest.onBeforeRequest(null);
    await isolated.clearStorageData().catch(() => {});
    await isolated.closeAllConnections().catch(() => {});
  }
}

function snapshot() {
  const root = [...document.querySelectorAll('article,main,[role="main"],.article-content')]
    .find(el => el.innerText?.trim().length >= 80) || document.body;
  if (!root) return '';
  const copy = root.cloneNode(true);
  copy.querySelectorAll('script,style,template,svg,iframe,noscript,header nav,nav,footer,form,aside,[hidden],[aria-hidden="true"]').forEach(el => el.remove());
  for (const el of [...copy.querySelectorAll('*')].reverse()) {
    if (!/^(H[1-6]|P|BR|UL|OL|LI|TABLE|TD|TH|TR|IMG)$/.test(el.tagName)) el.replaceWith(...el.childNodes, ' ');
    else for (const name of el.getAttributeNames()) el.removeAttribute(name);
  }
  return copy.innerHTML.slice(0, 1024 * 1024);
}

module.exports = { publicUrl, fetchSource, renderSource };
