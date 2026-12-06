# iPhone Midscene Remote

通过家中 Mac 上的 Midscene + WebDriverAgent 控制自己的 iPhone，并通过 WireGuard 私网访问网页控制台。

[English documentation](README.en.md)

## 使用内置 Skills 让 AI 协助部署

项目在 `.agents/skills/` 内置了 3 个 Codex Skills。把仓库交给支持项目 Skills 的 AI 编程助手后，可以直接使用下面的提示词，不需要手工记住全部命令：

```text
Use $iphone-remote-full-workflow to deploy and verify this project on my Mac and iOS devices.
```

也可以按需要只调用其中一部分：

- `$iphone-wda-setup`：安装、签名、启动和排查 iOS WebDriverAgent 驱动。
- `$iphone-midscene-control`：配置模型与控制服务器、运行任务、打包和安装 Mac Electron 程序。
- `$iphone-remote-full-workflow`：依次使用前两个 Skills，完成新 Mac、新设备或完整重装部署。

AI 会保留现有 `.env`、密钥、Team ID 和 Bundle ID，并在需要解锁设备、信任开发者证书、Apple ID 登录或 Xcode Team 选择时让用户亲自完成。它不会绕过 Apple 的签名与信任流程，也不会把控制端口暴露到公网。

## 结构

- `server/`：Midscene 任务服务器和网页控制台。
- `ios-driver/`：WDA 签名、安装、启动和端口转发说明。
- `electron/`：Mac 桌面控制终端，包含 `.env 配置` 和 `网站控制` 页面。
- `.agents/skills/`：驱动安装、电脑控制终端和完整流程三个 Codex 技能。

## 项目技能

### `$iphone-wda-setup`

安装、签名、启动和诊断 iPhone WDA 驱动，适用于新 Mac、新手机、证书到期或 WDA 启动失败。

```text
Use $iphone-wda-setup to install and verify the iPhone WDA driver for this project.
```

### `$iphone-midscene-control`

配置、启动、打包和诊断 Mac Electron/网页控制终端，包括 `.env`、模型、任务执行和回调状态。

```text
Use $iphone-midscene-control to configure and run the Mac iPhone control terminal.
```

### `$iphone-remote-full-workflow`

完整流程技能：先使用 `$iphone-wda-setup` 准备 WDA，再使用 `$iphone-midscene-control` 启动控制终端，最后执行只读任务验证全链路。

```text
Use $iphone-remote-full-workflow to complete the full iPhone remote-control setup and verification.
```

## 快速开始

```bash
cp .env.example .env
npm install
npm run check
npm run dev
```

首次配置 `.env` 时至少检查：

- `HOST`、`PORT` 和 `IOS_REMOTE_CONTROL_SERVER_URL` 使用局域网或 WireGuard 私网地址。
- `IOS_DEVICE_UDID` 可以留空；设备注册页支持手动输入，也可在插线时自动填充。
- `IOS_DEVELOPMENT_TEAM` 和 `IOS_WDA_BUNDLE_ID` 对应自己的 Xcode Team。
- `CONTROL_TOKEN` 和 `MIDSCENE_MODEL_API_KEY` 不要提交到 Git 或显示在日志中。
- 模型必须支持图像输入和工具调用。

`npm run dev` 只启动网页服务器，因此即使 iPhone 离线也能打开控制页。网页优先检测 USB iPhone，没有有线设备时使用已注册的无线设备，再提供“启动 WDA”和“关闭 WDA”按钮。

编译运行使用 `npm start`；`prestart` 会先自动构建服务器。WDA 与 `iproxy` 由网页控制，不随网页服务器自动启动。

以下底层命令仍可用于排错：

```bash
npm run server:dev
npm run wda:start
npm run wda:stop
npm run dev:stack
```

`npm run dev:stack` 保留原来的联动模式，主要用于排错：它会先启动 WDA，再启动网页，并在网页退出时关闭 WDA。

Electron 桌面控制终端：

```bash
npm run electron:dev
```

进入“网站控制”页面后，选择目标设备 ID 标签，确认该设备在线，点击“启动 WDA”并等待 `WDA: ready`，再执行任务。第一次建议使用“打开设置并报告当前页面”等只读任务。Midscene 的规划、操作和完成回调只显示在对应设备标签中；切换标签不会停止其他设备。

## 注册无线设备

无线模式不需要在 `.env` 配置固定 IP。设备列表最多维护 3 台注册设备。先在 Xcode 中完成一次无线设备配对，然后让 iPhone 使用家庭局域网打开 `iOS Remote Control`：

1. 在 Mac 的“设备注册”页面手动输入真实 UDID；如果手机正通过 USB 连接，点击“从 USB 自动填充”。
2. 点击“第一步：验证设备”。服务器验证 UDID、USB 与 Xcode 配对状态，并为该 UDID 生成一个 10 分钟有效的 6 位一次性配对码。
3. 在对应 iPhone 的 `iOS Remote Control` 中打开“设备注册”页面。页面会显示服务器从本次请求检测到的 `192.168.50.0/24` Wi-Fi 地址。
4. 输入 Mac 上该 UDID 对应的配对码，点击“确认此 IP 并完成注册”。配对码确保多台 USB iPhone 的 UDID 与各自 Wi-Fi IP 不会串绑。
5. 在设备列表中查看 USB/Wi-Fi、在线、配对和注册状态。网站控制页会根据已注册设备数量自动生成最多 3 个设备 ID 标签。

同一 UDID 再次注册只更新 IP；第 4 台设备会被拒绝，需要先移除旧注册。无线注册有效期为 24 小时，手机地址变化后重新注册。控制终端始终优先使用 USB + `iproxy`；只有没有有线连接时才使用该设备已注册的 Wi-Fi 地址。注册接口要求控制令牌，不接受手工提交任意 IP，也拒绝从 Mac 自己或非家庭子网完成第二阶段确认。

## 多设备并发控制

“网站控制”不再设置全局当前设备。每个设备 ID 标签都有独立的 WDA 状态、启动/关闭操作、任务状态、消息回调和运行目录：

- 页面每 10 秒并行检查全部已注册设备的 WDA `/status`，切换标签只改变当前显示内容，不会停止其他设备的 WDA 或任务。
- Wi-Fi 设备分别检查各自注册的 IPv4 地址和 `8100` 端口；USB 设备分别使用独立的本地 `iproxy` 端口。
- 启动 WDA、执行任务和立即停止都会携带明确的 UDID，不依赖全局选择。
- 最多 3 台设备可以同时启动 WDA、分别执行任务；同一台设备仍然只运行一个任务。

## 网页一键安装 iOS 驱动

插入并解锁 iPhone 后，“设备注册”列表会显示 USB 设备。点击“安装/更新驱动”会：

1. 验证目标 UDID 确实通过 USB 连接。
2. 重新应用 `iOS Remote Control` 和 WDA 品牌资源。
3. 使用当前 Team ID 与 Bundle ID 构建并安装 `iOS Remote Control`。
4. 构建、安装并启动 WDA Runner。
5. 等待 WDA `/status` 就绪，并在网页状态区显示结果。

安装期间一次只允许一个驱动安装任务；Wi-Fi 设备不能触发驱动安装。安装只针对所选 USB UDID，不应停止其他设备已经运行的任务或 WDA。共享安装日志保存在 Application Support 的 `runtime/driver-install-app.log`，各设备 WDA 日志位于 `runtime/devices/<UDID>/wda.log`。

打开 `.env` 中 `HOST` 和 `PORT` 对应的地址（当前为 `http://192.168.50.185:8787`），填写 `CONTROL_TOKEN`。

使用旧的单设备终端流程时，可单独检查本机转发的 WDA：

```bash
curl http://127.0.0.1:8100/status
```

如果 iOS 提示开发者证书不受信任，请在“设置 → 通用 → VPN 与设备管理”中信任 Developer App 证书。WDA 的详细首次签名步骤见 `ios-driver/README.md` 或使用 `$iphone-wda-setup`。

## 构建 Mac 程序

本机快速生成 `.app`，跳过开发者证书自动查找：

```bash
npm run electron:pack:fast
```

生成签名 `.app`：

```bash
npm run electron:pack
```

生成签名 `.dmg` 和 `.zip`：

```bash
npm run electron:dist
```

输出位于 `dist/`。安装时将 `iPhone Midscene Manager.app` 放入 `/Applications`；默认不在桌面保留副本。打包版配置和运行目录分别是：

```text
~/Library/Application Support/iPhone Midscene Manager/.env
~/Library/Application Support/iPhone Midscene Manager/runtime
```

不要写入 `/midscene_run`，也不要把运行文件写进已签名的 `/Applications/*.app` 包内部。

## iPhone 客户端和图标

- `iOS Remote Control` 是带地址栏和 WebView 的 iPhone 客户端。
- Mac Electron 程序、WDA Runner、`iOS Remote Control` 使用可区分的图标。
- iOS App 图标使用完整的 1024×1024 不透明资源，不内置黑色边框或圆角，由 iOS 系统负责裁切。
- `npm run wda:brand` 会重新应用名称、WebView 和两个独立的 iOS 图标，不修改 IntegrationApp Bundle ID。

## WireGuard

推荐保持服务器监听 `127.0.0.1`，通过反向代理只绑定 WireGuard 接口；或者将 `HOST` 设置为 Mac 的 WireGuard IP。不要使用 `0.0.0.0` 暴露到家庭网络或公网。

## 安全限制

- API 必须携带控制令牌。
- 每台设备同时只允许一个任务；最多 3 台已注册设备可以并发运行各自的任务。
- 网页提供立即停止按钮。
- Midscene 上下文默认禁止未明确授权的发送、删除、购买、支付和发布操作。
- 自动化会执行真实操作；先用“打开设置并报告当前页面”等只读任务测试。

## 当前 MVP 限制

- WDA 必须先完成签名；网页会检查手机在线状态并负责启动或关闭它。
- “停止”通过销毁当前 Agent 中断，底层模型请求可能需要短暂时间才会返回。
- 网页显示 Midscene 进度回调；截图接口只用于故障排查。
- 免费 Personal Team 的签名会到期，需要重新签名并在手机上信任证书。
- 最多维护 3 台注册设备；每台设备独立维护 WDA、Midscene Agent、任务状态、回调和运行目录。
- 驱动安装仍是共享的串行操作，不能同时为多台 USB 设备执行安装/更新。

## 常见故障

### iPhone 离线

有线模式运行 `idevice_id -l`，确认设备已解锁并信任电脑。无线模式确认已经在 Xcode 配对，然后从对应设备的“设备注册”页面重新提交 UDID。某一台设备离线不会改变其他设备标签的状态。

### WDA 无法启动

先确认故障设备的 UDID，再查看 `runtime/devices/<UDID>/wda.log`、DerivedData 和 `.xcresult`。不要使用另一台设备的日志判断当前故障。优先提取真实测试失败：

```bash
xcrun xcresulttool get test-results summary --path /path/to/result.xcresult
```

最后出现的“收集设备诊断失败”可能只是附带错误；签名、证书信任或 Runner 启动失败通常会出现在测试摘要中。

### `mkdir '/midscene_run'` 错误

这是旧版 Electron 程序将工作目录解析为根目录造成的。当前版本使用 Application Support 下的 `runtime` 目录；重新构建并安装最新版。

### HTTP 401

确认 iPhone 客户端、网页和服务器使用相同 `CONTROL_TOKEN`，不要在截图或提交中公开令牌。
