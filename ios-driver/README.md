# iPhone 驱动端（WDA Runner）

这里不重复开发普通 iOS App。驱动端使用 Appium 官方维护的 WebDriverAgent Runner；它由 Mac 构建、签名、安装并启动。

## 首次准备

1. iPhone 通过 USB 连接 Mac，并信任电脑。
2. 打开“设置 → 隐私与安全性 → 开发者模式”。
3. 打开“设置 → 开发者 → Enable UI Automation”。
4. 在项目根目录运行 `npm install`。
5. 初始化 XCUITest Driver：`npm run wda:setup`。
6. 打开 WDA 工程：`npm run wda:open`。
7. 在 Xcode 中为 `WebDriverAgentRunner` 选择自己的 Personal Team，并设置唯一 Bundle ID。
8. 选中真机后执行 Product → Test。

WDA 启动后，执行：

```bash
ios-driver/scripts/start-forwarding.sh YOUR_DEVICE_UDID
curl http://127.0.0.1:8100/status
```

返回 JSON 且包含 `ready: true` 才能启动服务器。

## 一键运行

手机保持解锁并通过 USB连接，然后运行：

```bash
npm run wda:start
```

该命令会自动应用签名配置、启动 WebDriverAgentRunner、启动 `iproxy`，并等待 `8100/status` 就绪。停止使用：

```bash
npm run wda:stop
```

Normally, use `npm run dev` from the project root and manage WDA from the web
page. `npm run dev:stack` keeps the older linked lifecycle for troubleshooting.

## Wi-Fi 回退

网页控制端优先使用 USB + `iproxy`。没有有线设备时，可以在 Xcode 完成无线配对后，从 iPhone 的“设备注册”页面提交 UDID；插线时可自动填充。服务器从请求来源读取并校验 `192.168.50.0/24` 地址，不在 `.env` 保存固定 IP。UDID、配对状态和 Wi-Fi 来源地址都通过后，才允许无线启动和连接 WDA。

设备列表最多维护 3 台注册设备，一次选择一台控制。USB 设备旁的“安装/更新驱动”会构建并安装 `iOS Remote Control`，随后安装并启动 WDA Runner；安装前必须停止当前任务和 WDA。

## 说明

- `8100` 是 WDA API。
- `9100` 是 WDA MJPEG 画面流。
- 驱动保存在动态用户目录 `~/.appium/iphone-midscene-remote`，移动或重命名项目不会破坏驱动路径。
- 换电脑后运行 `npm install && npm run wda:setup` 即可自动准备驱动。
- `wda:setup` 和 `wda:open` 会自动把 IntegrationApp 的桌面名称与图标改为 `iOS Remote Control`。
- App首页内置 WebView和可编辑地址栏，默认地址来自 `ios-driver/branding/default-server-url.txt`。
- 品牌补丁不会修改 Bundle Identifier；服务器通过 `.env` 中的 `IOS_REMOTE_CONTROL_BUNDLE_ID` 定位应用。
- 不要把这两个端口直接映射到公网。
- 免费 Personal Team 到期后，需要重新签名和启动 WDA。
