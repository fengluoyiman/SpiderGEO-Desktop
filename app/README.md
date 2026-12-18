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

## Windows 打包

```sh
npm run build
npm run dist
npm run selftest -- release/win-unpacked/SpiderGEO.exe
```

`npm run dist` 会在 `release/` 目录生成 64 位 NSIS 安装包，不会自动上传。只需要解压目录时，改用 `npm run pack -- --win --x64`。发布请使用干净的公开版源码，避免带入本地题库、旧构建文件和个人资料。
