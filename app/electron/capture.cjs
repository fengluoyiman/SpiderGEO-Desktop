'use strict';

const { setTimeout: delay } = require('node:timers/promises');

// 隐藏窗口加载完毕时，Chromium 可能还没有可截图的合成帧。
async function capturePage(contents, wait = delay) {
  for (let attempt = 0; ; attempt++) {
    try {
      const image = await contents.capturePage(undefined, { stayHidden: true });
      if (!image.isEmpty() || attempt === 3) return image;
    } catch (error) {
      if (attempt === 3 || !/UnknownVizError/.test(error.message)) throw error;
    }
    if (contents.isDestroyed()) throw new Error('截图窗口已关闭');
    contents.invalidate();
    await wait(150 * (attempt + 1));
  }
}

module.exports = { capturePage };
