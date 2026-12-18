/** OpenAI 兼容 SSE 流式响应解析（纯函数，可测试） */
function createSSEParser(onDelta) {
  let buf = '';
  let ended = false;
  let finishReason = '';
  let streamError = '';
  const processLine = rawLine => {
    const line = String(rawLine || '').trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') { ended = true; return; }
    try {
      const j = JSON.parse(payload);
      if (j.error) streamError = '模型服务返回错误，生成中断';
      const c = j.choices && j.choices[0];
      if (c?.finish_reason) finishReason = c.finish_reason;
      const delta = (c && c.delta && c.delta.content) || (c && c.message && c.message.content) || '';
      if (delta) onDelta(String(delta));
    } catch { streamError = '模型返回的流式内容不完整'; }
  };
  return {
    feed(chunk) {
      if (ended || !chunk) return;
      buf += chunk;
      let idx;
      while (!ended && (idx = buf.indexOf('\n')) > -1) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        processLine(line);
      }
    },
    assertComplete() {
      if (streamError) throw new Error(streamError);
      if (finishReason === 'length') throw new Error('已达到模型输出长度上限，正文不完整');
      if (finishReason && finishReason !== 'stop') throw new Error('模型提前停止，正文可能不完整');
      if (!ended && !finishReason) throw new Error('未收到模型结束标记，生成中断');
    },
    flush() {
      if (ended || !buf.trim()) return;
      const tail = buf;
      buf = '';
      processLine(tail);
    },
  };
}

module.exports = { createSSEParser };
