'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function normalizeBrowser(browser = 'edge') {
  return String(browser || 'edge').toLowerCase() === 'chrome' ? 'chrome' : 'edge';
}

/**
 * 跨平台应用数据目录：
 * - Windows：沿用 %LOCALAPPDATA%\spider-geo（避免 Roaming 目录被安全组件加锁，保持既有用户数据兼容）
 * - macOS：~/Library/Application Support/spider-geo
 * - Linux：$XDG_CONFIG_HOME/spider-geo 或 ~/.config/spider-geo
 */
function getAppDataDir({ platform = process.platform, homeDir = os.homedir(), env = process.env } = {}) {
  const home = String(homeDir || os.homedir());
  if (platform === 'win32') return path.win32.join(home, 'AppData', 'Local', 'spider-geo');
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', 'spider-geo');
  const configHome = env?.XDG_CONFIG_HOME && path.posix.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.posix.join(home, '.config');
  return path.posix.join(configHome, 'spider-geo');
}

function getBrowserCandidates({ browser = 'edge', platform = process.platform, homeDir = os.homedir() } = {}) {
  const mode = normalizeBrowser(browser);
  const home = String(homeDir || os.homedir());
  if (platform === 'win32') {
    return mode === 'edge'
      ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
      : [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ];
  }
  if (platform === 'darwin') {
    return mode === 'edge'
      ? [
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        path.posix.join(home, 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'),
      ]
      : [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        path.posix.join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      ];
  }
  return mode === 'edge'
    ? ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable']
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
}

/**
 * 按平台定位可用浏览器：
 * 1. 优先读取环境变量 SPIDER_BROWSER_PATH
 * 2. 查找首选浏览器（Edge 或 Chrome）
 * 3. fallback=true 时自动回退到另一种已安装的 Chromium 浏览器（macOS 默认常安装 Chrome 而非 Edge）
 */
function resolveBrowserExecutable({
  browser = 'edge',
  fallback = true,
  platform = process.platform,
  homeDir = os.homedir(),
  env = process.env,
  exists = fs.existsSync,
} = {}) {
  const custom = String(env?.SPIDER_BROWSER_PATH || '').trim();
  if (custom && (platform === 'win32' ? path.win32 : path.posix).isAbsolute(custom) && exists(custom)) {
    const inferred = /chrome|chromium/i.test(custom) ? 'chrome' : normalizeBrowser(browser);
    return { browser: inferred, executablePath: custom };
  }
  const primary = normalizeBrowser(browser);
  const order = fallback ? [primary, primary === 'edge' ? 'chrome' : 'edge'] : [primary];
  for (const mode of order) {
    const found = getBrowserCandidates({ browser: mode, platform, homeDir }).find(p => p && exists(p));
    if (found) return { browser: mode, executablePath: found };
  }
  return null;
}

function toFileUrl(filePath) {
  if (!filePath) return '';
  return pathToFileURL(filePath, { windows: /^[a-zA-Z]:[\\/]|^\\\\/.test(filePath) }).href;
}

function resolvePackagedExecutable(targetPath) {
  const file = path.resolve(targetPath);
  return file.endsWith('.app') ? path.join(file, 'Contents', 'MacOS', 'SpiderGEO') : file;
}

module.exports = {
  normalizeBrowser, getAppDataDir, getBrowserCandidates, resolveBrowserExecutable,
  toFileUrl, resolvePackagedExecutable,
};
