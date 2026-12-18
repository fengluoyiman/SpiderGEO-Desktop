/**
 * 处理受控 textarea 在符号输入时偶发的重复回写。
 * 只折叠同一次 input 事件产生的“符号 + 符号”，
 * 用户连续输入两个相同符号仍会保留。
 */
export function singleSymbolInputValue(nextValue, previousValue = '', inputData = '') {
  const next = String(nextValue ?? '');
  const previous = String(previousValue ?? '');
  const data = String(inputData || '');
  if (
    data.length === 1
    && /[^\p{L}\p{N}\s]/u.test(data)
    && next.endsWith(data + data)
    && !previous.endsWith(data)
  ) {
    return next.slice(0, -data.length);
  }
  return next;
}

export function isSingleSymbolBeforeInput(event) {
  const native = event?.nativeEvent || event || {};
  const data = String(native.data ?? event?.data ?? '');
  const inputType = String(native.inputType || event?.inputType || '');
  return inputType === 'insertText' && data.length === 1 && /[^\p{L}\p{N}\s]/u.test(data);
}

export function insertBeforeInputSymbol(target, currentValue = '', symbol = '') {
  const value = String(currentValue ?? '');
  const text = String(symbol || '');
  const start = Number.isInteger(target?.selectionStart) ? target.selectionStart : value.length;
  const end = Number.isInteger(target?.selectionEnd) ? target.selectionEnd : start;
  return {
    value: value.slice(0, start) + text + value.slice(end),
    selection: start + text.length,
  };
}
