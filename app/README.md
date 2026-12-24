# 桌面端开发

需要 Node.js 22.12 或更高版本。在仓库根目录运行以下命令。

```sh
cd app
npm ci
npm run app
```

下面的命令都在 `app` 目录运行。如果用 `npm start`，Electron 会直接打开上次构建的页面。

## 测试

```sh
npm test
npm run test:browser
npm run build
npm run selftest
```

浏览器测试会启动本机的 Chrome 或 Edge，模型请求使用模拟数据。浏览器装在其他位置时，可以设置环境变量 `SPIDER_TEST_BROWSER` 指向可执行文件。

桌面自检使用临时数据目录，检查画布、监控入口、退出前保存、备份，以及 Markdown、PDF 和 PNG 导出。修改前端后记得先重新构建。

## 批量监控

监控页默认每题 3 轮，导入长题单保留当前的重复次数。每个平台按 10 个不同的问题分批，按轮提问。成功后增量保存，普通采集失败会在本批结束后重新打开浏览器，补测一次。再次连续失败时保留断点。暂停平台不会占用其他平台的采集名额。登录和验证需要本人操作，超时后可从存档续跑。电脑休眠、退出应用或断网都会影响任务。

开发时也可使用项目的独立批测脚本，在 `output/<任务名>/plan.json` 中填写 `brand`、`domain`、`platforms`（平台名称数组）、`rounds`、`batchSize` 和 `categories`（由 `name` 和 `questions` 组成的对象数组）。每次新测使用独立目录。脚本会对指定平台真实提问，请勿与使用相同平台的桌面监控同时运行。

```sh
node scripts/monitorBatch.cjs output/<任务名> doubao yuanbao
node scripts/batchReport.cjs output/<任务名>
```

在任务目录创建空文件 `STOP` 可停止全部采集，`STOP-平台名` 只停一个平台。进程退出后移走对应停止文件，使用相同目录和命令可补测尚未成功的样本。报告命令增加 `--watch` 会在采集期间持续更新本地 HTML，重新打开文件或刷新页面查看最新进度。原回答与引用包含个人数据，请仅在本机保存。

## Windows 与 macOS

Mac 版使用系统的应用菜单，支持 ⌘S 保存。网站监控先找 Edge，再找 Chrome，也会检查用户目录下的 Applications。浏览器安装在其他位置时，可将 `SPIDER_BROWSER_PATH` 设为浏览器的完整可执行文件路径，例如 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`。

Windows 保留原来的 `%USERPROFILE%\AppData\Local\spider-geo` 数据目录。macOS 使用 `~/Library/Application Support/spider-geo`。两台电脑的登录状态和加密密钥相互独立。第一次在 Mac 上使用时，需要重新配置模型并登录监控平台。

### 在本机打包

先运行 `npm ci`，然后在对应系统执行下表中的命令。Windows 生成 x64 NSIS，Mac 默认生成同时支持 Apple 芯片和 Intel 的通用 DMG。打包时会重新构建页面，跳过本地的 `*CustomQuestions.mjs`，不读取已有的 `dist` 目录。

| 用途 | Windows | macOS |
| --- | --- | --- |
| 本机测试，无正式签名 | `npm run dist:win:unsigned` | `npm run dist:mac:unsigned` |
| 正式签名 | `npm run dist:win` | `npm run dist:mac` |
| 正式应用自检 | `npm run selftest -- release/win-unpacked/SpiderGEO.exe` | `npm run selftest -- release/mac-universal/SpiderGEO.app` |

测试包保存在 `release-test/`。Mac 日常调试推荐 `npm run app`。未签名的测试包可能无法在其他电脑启动。正式打包也可以直接运行 `npm run dist`。成功产物和 SHA-256 校验文件保存在 `release/`。如果命令失败，请勿分发残留文件。

### 正式签名

证书和凭据放在仓库之外，使用环境变量或受保护的 CI 密钥注入。请勿把私钥放进源码、前端环境变量或命令行参数。

- Windows 可以用 `WIN_CERT_SHA1` 选择系统证书库中带私钥的代码签名证书。若持有可导出的 PFX，可改用 `WIN_CSC_LINK` 和 `WIN_CSC_KEY_PASSWORD`。签名摘要使用 SHA-256。安装包和主程序均需通过 Authenticode 验证，时间戳必须存在，签名证书必须一致。
- Mac 需要 Xcode 命令行工具和 Developer ID Application 证书。在钥匙串中安装证书和对应私钥后，用 `CSC_NAME` 指定开发者名称，省略证书类型前缀。也可以设置 `CSC_LINK` 和 `CSC_KEY_PASSWORD` 载入 P12。
- Apple 公证使用已配置的 `APPLE_KEYCHAIN_PROFILE`，或提供 `APPLE_API_KEY`（本地 .p8 文件绝对路径）、`APPLE_API_KEY_ID` 和 `APPLE_API_ISSUER`。只配置其中一种。应用和 DMG 会分别签名、公证并验证票据。

### GitHub Actions

在 Actions 里手动运行 Desktop packages，或推送到 `codex/macos-release-*` 分支。两台构建机分别执行单元测试、浏览器测试和桌面自检。Windows 在临时目录安装 EXE。macOS 只读挂载 DMG，检查两个架构，并直接从映像运行应用。Mac 应用在制作 DMG 前使用本地 ad hoc 签名，不需要证书，也不代表开发者身份。

工作流没有发布权限。通过归档检查和成品自检后，分别保存安装包和 SHA-256 校验文件。发布前复核两个任务的结果及校验值。
