# 桌面端开发

在本目录运行命令。首次安装用 `npm ci`，启动用 `npm run app`。如果用 `npm start`，Electron 会直接打开上次构建的页面。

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
npm run pack -- --win --x64
npm run selftest -- release/win-unpacked/SpiderGEO.exe
```

运行 `release/win-unpacked/SpiderGEO.exe` 即可打开应用。拷贝到另一台电脑时，带上整个 `win-unpacked` 文件夹。
