'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..');

function plan(args, platform = process.platform, env = process.env) {
  const [mode, requested, requestedArch] = args;
  const target = platform === 'win32' ? 'win' : platform === 'darwin' ? 'mac' : '';
  if (!target || (requested && requested !== target && requested !== '--' + target)) {
    throw Error('请在目标系统上打包，Windows 使用 Windows 主机，macOS 使用 Mac 主机');
  }
  if (!['signed', 'unsigned', 'dir'].includes(mode)) throw Error('未知打包类型');
  const arch = requestedArch?.replace(/^--/, '') || (target === 'win' ? 'x64' : mode === 'dir' ? process.arch : 'universal');
  if (!(target === 'win' ? ['x64'] : ['arm64', 'x64', 'universal']).includes(arch)) throw Error('不支持此架构');
  const signed = mode === 'signed';
  const config = {
    forceCodeSigning: signed,
    directories: { output: signed ? 'release' : 'release-test' },
  };
  if (target === 'win') {
    if (signed && !env.WIN_CSC_LINK && !env.WIN_CERT_SHA1) throw Error('缺少 Windows 代码签名身份，请设置 WIN_CERT_SHA1 或 WIN_CSC_LINK');
    if (signed && env.WIN_CERT_SHA1 && !/^[0-9a-f]{40}$/i.test(env.WIN_CERT_SHA1)) throw Error('WIN_CERT_SHA1 指纹格式错误');
    if (signed && env.WIN_CSC_LINK && !env.WIN_CSC_KEY_PASSWORD) throw Error('缺少 WIN_CSC_KEY_PASSWORD');
    config.win = { signAndEditExecutable: signed };
    if (signed && env.WIN_CERT_SHA1) config.win.signtoolOptions = { certificateSha1: env.WIN_CERT_SHA1 };
  } else {
    if (signed && !env.CSC_LINK && !env.CSC_NAME) throw Error('缺少 Mac Developer ID Application 签名身份，请设置 CSC_LINK 或 CSC_NAME');
    if (signed && env.CSC_LINK && !env.CSC_KEY_PASSWORD) throw Error('缺少 CSC_KEY_PASSWORD');
    if (signed && !env.APPLE_KEYCHAIN_PROFILE && !(env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER)) {
      throw Error('缺少 Apple 公证凭据，请指定 APPLE_KEYCHAIN_PROFILE 或完整的 App Store Connect API 配置');
    }
    config.mac = signed ? { notarize: true } : { identity: null, notarize: false };
    config.dmg = { sign: signed };
  }
  return { mode, target, arch, config };
}

function verifyWindows(app, installer) {
  // 仅传文件路径。除安装程序外也检查安装后的主程序、签发者一致性和可信时间戳。
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$cert = $null',
    'foreach ($file in @($env:SPIDER_APP, $env:SPIDER_INSTALLER)) {',
    '  $sig = Get-AuthenticodeSignature -LiteralPath $file',
    '  if ($sig.Status -ne "Valid" -or !$sig.TimeStamperCertificate) { throw "Invalid or untimestamped signature on $file" }',
    '  if ($cert -and $cert -ne $sig.SignerCertificate.Thumbprint) { throw "Signer mismatch" }',
    '  $cert = $sig.SignerCertificate.Thumbprint',
    '  if ($env:WIN_CERT_SHA1 -and $cert -ne $env:WIN_CERT_SHA1) { throw "Unexpected signer" }',
    '}',
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, stdio: 'inherit', env: { ...process.env, SPIDER_APP: app, SPIDER_INSTALLER: installer } });
}

function verifyMac(app, dmg, env = process.env, exec = execFileSync) {
  const run = (cmd, ...args) => exec(cmd, args, { stdio: 'inherit' });
  run('codesign', '--verify', '--deep', '--strict', app);
  run('xcrun', 'stapler', 'validate', app);
  run('spctl', '--assess', '--type', 'execute', app);
  run('codesign', '--verify', '--strict', dmg);
  const auth = env.APPLE_KEYCHAIN_PROFILE
    ? ['--keychain-profile', env.APPLE_KEYCHAIN_PROFILE, ...(env.APPLE_KEYCHAIN ? ['--keychain', env.APPLE_KEYCHAIN] : [])]
    : ['--key', env.APPLE_API_KEY, '--key-id', env.APPLE_API_KEY_ID, '--issuer', env.APPLE_API_ISSUER];
  const response = exec('xcrun', ['notarytool', 'submit', dmg, ...auth, '--wait', '--output-format', 'json'], { encoding: 'utf8' });
  if (JSON.parse(response).status !== 'Accepted') throw Error('Apple 未通过 DMG 公证');
  run('xcrun', 'stapler', 'staple', dmg);
  run('xcrun', 'stapler', 'validate', dmg);
  run('spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', dmg);
}

async function run(args) {
  const { mode, target, arch, config } = plan(args);
  process.chdir(root);
  if (mode !== 'signed') {
    for (const key of Object.keys(process.env)) {
      if (/^(?:WIN_CSC_|CSC_|APPLE_)/.test(key)) delete process.env[key];
    }
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  } else if (target === 'mac') {
    if (process.env.APPLE_API_KEY && !fs.statSync(process.env.APPLE_API_KEY, { throwIfNoEntry: false })?.isFile()) {
      throw Error('APPLE_API_KEY 必须指向仓库外的 .p8 文件');
    }
  }
  const { build: viteBuild } = await import('vite');
  await viteBuild({ mode: 'distribution', publicDir: false, envFile: false,
    build: { outDir: '../dist-package', emptyOutDir: true } });
  const { build, Platform, Arch } = require('electron-builder');
  const win = target === 'win';
  const platform = win ? Platform.WINDOWS : Platform.MAC;
  const type = mode === 'dir' ? 'dir' : win ? 'nsis' : 'dmg';
  if (!win && mode === 'unsigned') {
    // Apple Silicon 需要有效的本地代码封印。合并架构后、制作磁盘映像前处理，不使用证书。
    config.afterPack = async context => {
      if (context.arch !== Arch[arch]) return;
      const bundle = path.join(context.appOutDir, 'SpiderGEO.app');
      execFileSync('codesign', ['--force', '--deep', '--timestamp=none', '--sign', '-', bundle], { stdio: 'inherit' });
    };
  }
  const files = await build({ targets: platform.createTarget(type, Arch[arch]), config, publish: 'never' });
  if (mode === 'dir') return;
  const installer = files.find(file => file.endsWith(win ? '.exe' : '.dmg'));
  if (!installer || !fs.statSync(installer).size) throw Error('未生成预期安装包');
  const dir = path.join(root, config.directories.output);
  if (mode === 'signed') {
    if (win) verifyWindows(path.join(dir, 'win-unpacked', 'SpiderGEO.exe'), installer);
    else verifyMac(path.join(dir, arch === 'x64' ? 'mac' : 'mac-' + arch, 'SpiderGEO.app'), installer);
  }
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(installer)) hash.update(chunk);
  fs.writeFileSync(installer + '.sha256', hash.digest('hex') + '  ' + path.basename(installer) + '\n');
  console.log(mode === 'signed' ? '已通过签名验证' : '未使用开发者证书', installer);
}

module.exports = { plan, verifyMac };
if (require.main === module) run(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
