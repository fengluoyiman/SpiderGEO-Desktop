'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolvePackagedExecutable } = require('../electron/platformPaths.cjs');
const packageExe = process.argv[2];
const executable = packageExe ? resolvePackagedExecutable(packageExe) : require('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spidergeo-qa-'));
const args = packageExe ? ['--selftest'] : [path.join(__dirname, '..'), '--selftest'];
const env = { ...process.env, SPIDER_GEO_SELFTEST_ROOT: root };
delete env.ELECTRON_RUN_AS_NODE;

console.log(`自检结果目录 ${root}`);
const child = spawn(executable, args, { env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
const timeout = setTimeout(() => {
  console.error('Electron 未在规定时间内退出');
  child.kill();
  process.exitCode = 1;
}, 40000);
child.once('error', error => {
  clearTimeout(timeout);
  console.error(error.message);
  process.exitCode = 1;
});
child.once('close', (code, signal) => {
  clearTimeout(timeout);
  try {
    const dirs = fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory());
    if (dirs.length !== 1) throw new Error('缺少隔离自检目录');
    const file = path.join(root, dirs[0].name, 'selftest-result.json');
    const contents = fs.readFileSync(file, 'utf8');
    console.log(contents);
    if (!JSON.parse(contents).ok) process.exitCode = 1;
  } catch (error) {
    console.error(`读取自检结果失败（${code ?? signal}）：${error.message}`);
    process.exitCode = 1;
  }
  if (code !== 0) process.exitCode = 1;
});
