---
name: iphone-wda-setup
description: Install, sign, start, and diagnose the WebDriverAgent iPhone driver used by this repository. Use for first-time Mac setup, a new iPhone, expired Personal Team signing, WDA startup failures, or reinstalling the iOS Remote Control companion app.
---

# iPhone WDA Setup

Work from the repository root. Preserve the user's `.env`, Bundle IDs, Team ID, and device UDID unless the user explicitly asks to change them.

## Prepare

1. Confirm Xcode and Node.js are installed. Confirm `iproxy` and `idevice_id` are available; if missing, install Homebrew `libimobiledevice` only with the user's approval.
2. Connect and unlock the iPhone, trust the Mac, enable Developer Mode, and enable **Settings → Developer → Enable UI Automation**.
3. Run `idevice_id -l` to inspect wired devices. `IOS_DEVICE_UDID` may remain empty: the registration page accepts a manual UDID and can auto-fill it when exactly one USB iPhone is connected.
4. If `.env` is absent, copy `.env.example` to `.env`. Set `IOS_DEVELOPMENT_TEAM` and unique `IOS_WDA_BUNDLE_ID` values. Never print secret values from `.env`.

## Install and sign

1. Run `npm install` when dependencies are absent.
2. Run `npm run wda:setup`. The driver must live under `~/.appium/iphone-midscene-remote`; do not hard-code a Node binary or project location.
3. Run `npm run wda:open` when Xcode signing needs attention. Select the `WebDriverAgentRunner` target, the user's Personal Team, the configured Bundle ID, and the physical iPhone.
4. Run Product → Test once when provisioning or trust has changed. If iOS refuses to launch the runner, instruct the user to trust the Developer App certificate under **Settings → General → VPN & Device Management**.
5. `npm run wda:brand` reapplies the repository's distinct WDA and iOS Remote Control icons and WebView branding without changing the IntegrationApp Bundle ID.

## Start and verify

- Prefer the Electron/web control page's **启动 WDA** button for normal use.
- USB is preferred. For Wi-Fi fallback, first pair the device in Xcode, open the registration page from the iPhone on `192.168.50.0/24`, provide its UDID, and require both paired-device validation and source-IP validation to succeed.
- Wi-Fi registration is temporary and never persists a fixed IP in `.env`.
- The registry supports at most three devices and has no global active device. Each WDA start, stop, readiness check, task, and log lookup must be scoped by UDID.
- For a connected USB iPhone, the web device list can run **安装/更新驱动**. It must verify the USB UDID, build and install IntegrationApp, then install/start WDA and wait for `/status`.
- For terminal diagnosis of the legacy single-device path, run `npm run wda:start`, then verify `curl http://127.0.0.1:8100/status` returns JSON. For normal multi-device operation, prefer the authenticated website/API because USB devices receive distinct local `iproxy` ports and Wi-Fi devices use their registered IPv4 address on port `8100`.
- USB forwarding must bind locally and use a distinct port per device. A Wi-Fi WDA endpoint is reachable on that device's LAN IPv4 address; do not publish or route it to the public internet.
- Stop managed processes with `npm run wda:stop`.

## Diagnose failures

- First separate device detection, signing, runner launch, `iproxy`, and WDA readiness.
- Check `idevice_id -l`, then inspect the matching `runtime/devices/<UDID>/wda.log`, status files, and forwarding process. Packaged app logs are under `~/Library/Application Support/iPhone Midscene Manager/runtime/devices/<UDID>`; legacy terminal commands may still use top-level runtime logs.
- For an `.xcresult`, prefer `xcrun xcresulttool get test-results summary --path PATH` to identify the real failure. The final diagnostic-collection error is often secondary.
- Do not repeatedly reinstall or regenerate Bundle IDs. Stop after a user-only trust, unlock, Apple ID, or signing action is required and state the exact action.

Finish only when every intended device has its own accurately reported state and each requested WDA `/status` is reachable, or report the precise blocker per UDID. A locked second device must not overwrite or stop a ready first device.
