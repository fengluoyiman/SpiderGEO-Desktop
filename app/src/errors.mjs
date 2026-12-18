/**
 * 错误信息友好化：把 IPC/网络/模型的原始报错翻译成用户能看懂、知道怎么办的话。
 * 原始技术信息保留在返回值的 detail 里，供"详情"折叠区展示。
 */
export function friendlyError(err) {
  const raw = String((err && err.message) || err || '');
  const msg = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim();
  const m = msg.toLowerCase();

  let text;
  if (/401|authentication|invalid.*key|unauthorized/.test(m)) text = 'API 密钥无效或未配置，请到「设置」里检查';
  else if (/404|notfound|does not exist|not exist/.test(m)) text = '模型未开通或 ID 不对，请到「设置」里核对模型 ID（火山需在控制台开通模型）';
  else if (/400|parameter|not valid|not supported/.test(m)) text = '请求参数与模型不匹配，请更换模型或联系我们更新适配';
  else if (/timeout|aborted|timed out/.test(m)) text = '生成超时了，点「重试」再来一次';
  else if (/fetch|network|econn|socket|连接/.test(m)) text = '网络连接失败，请检查网络后重试';
  else if (/未配置|未找到/.test(msg)) text = msg;
  else text = msg.slice(0, 60) || '操作失败，请重试';

  return { text, detail: msg };
}
