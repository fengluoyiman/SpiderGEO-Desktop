'use strict';

const fs = require('node:fs');
const path = require('node:path');

function parseStore(raw) {
  const value = JSON.parse(raw);
  const hasBrands = Array.isArray(value?.brands) && value.brands.length > 0;
  const hasModel = value?.settings?.llm || value?.settings?.llms?.length;
  if ((!hasBrands && !hasModel) || (value.brands !== undefined && !hasBrands)) {
    throw new SyntaxError('本地数据格式无效');
  }
  return value;
}

function containsPlainKey(data) {
  const settings = data.settings || {};
  return Boolean(settings.llm?.apiKey || settings.llms?.some(model => model.apiKey)
    || settings.image?.apiKey || settings.image?.localApiKey);
}

function createStore(file) {
  const backup = file + '.bak';
  let queue = Promise.resolve();

  function loadStore() {
    try {
      return parseStore(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      let recovered;
      try {
        recovered = parseStore(fs.readFileSync(backup, 'utf8'));
      } catch (backupError) {
        if (error.code === 'ENOENT' && backupError.code === 'ENOENT') return null;
        throw new Error('无法读取 data.json 或其备份，原文件已保留。');
      }
      return recovered;
    }
  }

  async function atomicWrite(target, text) {
    const temp = target + '.' + process.pid + '.tmp';
    await fs.promises.writeFile(temp, text, { encoding: 'utf8', mode: 0o600 });
    await fs.promises.rename(temp, target);
  }

  async function persistStore(data) {
    const snapshot = JSON.stringify(data);
    if (containsPlainKey(parseStore(snapshot))) throw new Error('拒绝写入未加密的密钥');
    queue = queue.catch(() => {}).then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const previous = loadStore();
      if (previous && !containsPlainKey(previous)) {
        await atomicWrite(backup, JSON.stringify(previous));
      } else {
        await atomicWrite(backup, snapshot);
      }
      // 仅在能读到有效备份时才会走到这里。保留损坏的原件供人工恢复。
      try {
        parseStore(await fs.promises.readFile(file, 'utf8'));
      } catch (error) {
        if (error instanceof SyntaxError) await fs.promises.rename(file, file + '.corrupt-' + Date.now());
        else if (error.code !== 'ENOENT') throw error;
      }
      await atomicWrite(file, snapshot);
    });
    return queue;
  }
  return { loadStore, persistStore };
}

module.exports = { createStore };
