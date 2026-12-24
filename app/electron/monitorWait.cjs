'use strict';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function humanError(code, message) {
  return Object.assign(new Error(message), { code, requiresHuman: true });
}

// 保持原标签页与网络监听，等待用户本人处理。连续两次确认，避免页面刷新时误判。
async function waitForHuman({ check, closed = () => false, signal, code, message,
  notify, timeoutMs = 180000, delay = sleep, now = Date.now }) {
  const start = now();
  notify(message);
  let ready = 0;
  try {
    while (now() - start < timeoutMs && !signal?.cancelled && !closed()) {
      await delay(1000);
      if (signal?.cancelled || closed()) break;
      const state = await check().catch(() => null);
      ready = state ? ready + 1 : 0;
      if (ready >= 2) return state;
    }
    throw humanError(code, signal?.cancelled ? '已停止监控' : closed() ? '用户已关闭窗口' : message + '（等待超时）');
  } finally { notify(''); }
}

function profileError(error, name) {
  if (!/ProcessSingleton|SingletonLock|profile.*in use|user data directory is already in use|launchPersistentContext: Target page, context or browser has been closed/i.test(error.message)) return error;
  return humanError('PROFILE_BUSY', name + ' 浏览器启动失败，专用会话可能已被占用。请关闭该平台原有的蜘蛛 GEO 窗口后重试。');
}

module.exports = { waitForHuman, profileError };
