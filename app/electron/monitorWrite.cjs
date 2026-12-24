'use strict';

const fs = require('node:fs');
const wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Windows 上读取报告、杀毒扫描等可能短暂阻止替换。旧文件在成功换名之前保持可用。
function replaceFile(temp, target, rename = fs.renameSync, sleep = wait) {
  for (let i = 0; ; i++) {
    try { return rename(temp, target); }
    catch (error) {
      if (i >= 6 || !['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      sleep(Math.min(200, 20 * 2 ** i));
    }
  }
}

module.exports = { replaceFile };
