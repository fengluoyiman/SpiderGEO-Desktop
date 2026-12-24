'use strict';

const path = require('node:path');

function checkArchive(entries, read) {
  const files = entries.map(file => file.replaceAll('\\', '/').replace(/^\/+/, ''));
  if (!files.includes('electron/main.js') || !files.includes('dist/index.html')) throw Error('应用文件不完整');
  for (const file of files) {
    if (/^(?:node_modules|dist|electron)$/.test(file) || file.startsWith('node_modules/')) continue;
    if (!/^(?:package\.json|dist\/.+|electron\/.+)$/.test(file) ||
        /(?:^|\/)(?:\.env(?:\..*)?|knowledge-base|profiles|userData|archives|data\.json|cookies|secrets?\.json)(?:\/|$)|CustomQuestions\.mjs$|\.(?:sqlite3?|db|pfx|p12|pem|p8|key|har|md|docx?|pdf)$/i.test(file))
      throw Error('检测到非发布文件');
    if (/\.(?:[cm]?js|json|html|css)$/.test(file) &&
        /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-|gh[pors]_|github_pat_)[A-Za-z0-9_-]{24,}/.test(read(path.normalize(file))))
      throw Error('检测到疑似密钥');
  }
}

module.exports = { checkArchive };
if (require.main === module) {
  const asar = require('@electron/asar');
  const archive = process.argv[2];
  checkArchive(asar.listPackage(archive), file => asar.extractFile(archive, file).toString());
  console.log('应用归档检查通过');
}
