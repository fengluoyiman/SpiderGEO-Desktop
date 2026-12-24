'use strict';

// 仅在按钮点击后输入框持续保留原问题、没有生成迹象、也未出现提示墙时补交一次。
// 如果最初已经通过 Enter 提交，则不再按第二次。
async function finishSubmission({ page, adapter, sent, pending, delay = ms => new Promise(r => setTimeout(r, ms)) }) {
  if (!sent) return page.keyboard.press('Enter');
  await delay(250);
  if (!await pending()) return;
  await delay(1250);
  if (!await pending()) return;
  const [verification, generating, login] = await Promise.all([
    adapter.verificationState(), adapter.generationState(), adapter.loginWall?.(),
  ]).catch(() => [null, null, true]);
  if (!verification || verification.required || !generating || generating.generating || generating.answerStillStreaming || login) return;
  if (await pending()) await page.keyboard.press('Enter').catch(() => {});
}

module.exports = { finishSubmission };
