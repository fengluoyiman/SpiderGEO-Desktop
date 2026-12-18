import test from 'node:test';
import assert from 'node:assert/strict';
import { capturePage } from '../electron/capture.cjs';

test('PNG 导出遇到未就绪的合成帧会重绘，直到取得图像', async () => {
  let attempts = 0, redraws = 0;
  const waits = [];
  const result = await capturePage({
    async capturePage(_, options) {
      assert.equal(options.stayHidden, true);
      if (++attempts === 1) throw new Error('UnknownVizError');
      return { isEmpty: () => attempts === 2 };
    },
    isDestroyed: () => false,
    invalidate: () => redraws++,
  }, ms => waits.push(ms));
  assert.equal(result.isEmpty(), false);
  assert.equal(redraws, 2);
  assert.deepEqual(waits, [150, 300]);
});

test('截图失败时限制重试次数，不掩盖其他错误', async () => {
  for (const [reason, expected] of [['UnknownVizError', 4], ['denied', 1]]) {
    let attempts = 0;
    await assert.rejects(capturePage({
      capturePage: async () => { attempts++; throw new Error(reason); },
      isDestroyed: () => false,
      invalidate() {},
    }, () => {}), { message: reason });
    assert.equal(attempts, expected);
  }
});
