# iPhone Midscene Remote

Control your own iPhone or iPad through Midscene and WebDriverAgent on a home Mac, with private access to the web console over a LAN or WireGuard connection.

[中文文档](README.md)

## AI-assisted deployment with the built-in Skills

This repository includes three Codex Skills under `.agents/skills/`. When the repository is opened by an AI coding assistant that supports project Skills, use the following prompt for an end-to-end deployment:

```text
Use $iphone-remote-full-workflow to deploy and verify this project on my Mac and iOS devices.
```

You can also invoke one part of the workflow:

- `$iphone-wda-setup`: install, sign, start, and diagnose the iOS WebDriverAgent driver.
- `$iphone-midscene-control`: configure the model and control server, run tasks, and package or install the Mac Electron app.
- `$iphone-remote-full-workflow`: apply the two Skills in sequence for a new Mac, a new device, or a complete reinstall.

The AI is instructed to preserve the existing `.env`, secrets, Team ID, and Bundle IDs. It will stop for user-only actions such as unlocking a device, trusting a developer certificate, signing in with an Apple ID, or choosing an Xcode Team. It will not bypass Apple's signing and trust requirements or expose control ports to the public internet.

## Repository layout

- `server/`: Midscene task server and web control console.
- `ios-driver/`: WDA signing, installation, startup, and forwarding scripts.
- `electron/`: Mac desktop controller with `.env Settings`, `Device Registration`, and `Website Control` pages.
- `.agents/skills/`: the three project Skills described above.

## Quick start

```bash
cp .env.example .env
npm install
npm run check
npm run dev
```

Review at least these settings when creating `.env`:

- Use a private LAN or WireGuard address for `HOST`, `PORT`, and `IOS_REMOTE_CONTROL_SERVER_URL`.
- `IOS_DEVICE_UDID` may remain empty. The registration page accepts manual entry and USB auto-fill.
- Set `IOS_DEVELOPMENT_TEAM` and `IOS_WDA_BUNDLE_ID` for your Xcode Team.
- Never commit or print `CONTROL_TOKEN` or `MIDSCENE_MODEL_API_KEY`.
- The configured model must support image input and tool calls.

`npm run dev` starts only the web server, so the control page remains available while devices are offline. WDA and `iproxy` are controlled from the website and do not start automatically with the web server.

Diagnostic commands:

```bash
npm run server:dev
npm run wda:start
npm run wda:stop
npm run dev:stack
```

`npm run dev:stack` is the legacy linked diagnostic mode. It starts WDA before the server and stops WDA when the server exits.

Start the Electron development app with:

```bash
npm run electron:dev
```

Open **Website Control**, choose a device-ID tab, verify that device is online, start its WDA, wait for `WDA: ready`, and then run a task. Begin with a read-only task such as “Open Settings and report the current page.” Midscene planning, action, and completion events remain attached to the matching device tab.

## Register wireless devices

Wireless mode does not require a fixed device IP in `.env`. The registry supports up to three devices. Pair each device with Xcode first, then open `iOS Remote Control` on that device while it is connected to the home LAN:

1. Enter the real UDID on the Mac **Device Registration** page, or use USB auto-fill.
2. Select **Step 1: Verify Device**. The server verifies the UDID and pairing information, then creates a six-digit code valid for ten minutes.
3. Open **Device Registration** in `iOS Remote Control`. The server derives the device's `192.168.50.0/24` source address from this request.
4. Enter the code assigned to that UDID and confirm the detected IP.
5. Review USB/Wi-Fi, online, paired, and registration states in the device list. The control page automatically creates one device-ID tab per registration.

Registering the same UDID again updates its IP. A fourth registration is rejected until an old device is removed. Wireless registration is valid for 24 hours; register again after an address change. USB with `iproxy` is preferred, with the validated Wi-Fi address used only when that device is not wired.

## Concurrent multi-device control

There is no global current device. Every registered device has independent WDA control, readiness checks, Midscene Agent, task state, callback events, logs, and runtime directory:

- The page checks all registered WDA `/status` endpoints every ten seconds.
- Switching tabs changes only the visible device and does not stop another device's WDA or task.
- Wi-Fi devices are checked at their own IPv4 address on port `8100`.
- USB devices use separate local `iproxy` ports.
- WDA start/stop and task run/stop requests always include an explicit UDID.
- Up to three devices can run their own tasks concurrently; each individual device runs at most one task.

## Install or update the iOS driver from the web page

Connect and unlock the target device over USB. Select **Install/Update Driver** in the device list to:

1. Verify that the requested UDID is currently connected over USB.
2. Reapply the separate `iOS Remote Control` and WDA branding resources.
3. Build and install `iOS Remote Control` with the configured Team ID and Bundle ID.
4. Build, install, and launch WDA Runner.
5. Wait for that device's WDA `/status` endpoint.

Only one driver installation can run at a time. Normal WDA and Midscene work on already prepared devices remains independent. The shared installation log is stored at `runtime/driver-install-app.log`; device WDA logs are stored at `runtime/devices/<UDID>/wda.log` under Application Support.

For the legacy single-device terminal path, check the local forwarding endpoint with:

```bash
curl http://127.0.0.1:8100/status
```

If iOS does not trust the developer certificate, open **Settings → General → VPN & Device Management** and trust the Developer App certificate. See `ios-driver/README.md` or use `$iphone-wda-setup` for the first signing workflow.

## Build the Mac application

Fast local `.app` build with ad-hoc signing and no developer-certificate discovery:

```bash
npm run electron:pack:fast
```

Signed `.app` directory build:

```bash
npm run electron:pack
```

Signed `.dmg` and `.zip` distribution build:

```bash
npm run electron:dist
```

Build output is written to `dist/`. Install `iPhone Midscene Manager.app` in `/Applications`; do not create a Desktop copy unless requested. Packaged configuration and runtime data are stored at:

```text
~/Library/Application Support/iPhone Midscene Manager/.env
~/Library/Application Support/iPhone Midscene Manager/runtime
```

Never write to `/midscene_run` or place mutable runtime files inside a signed `/Applications/*.app` bundle.

## iOS apps and icons

- `iOS Remote Control` is the address-bar and WebView companion app.
- The Mac Electron app, WDA Runner, and `iOS Remote Control` use distinguishable icons.
- iOS icons use opaque 1024×1024 artwork without embedded black borders or rounded corners; iOS applies the mask.
- `npm run wda:brand` reapplies names, WebView content, and the two separate iOS icons without changing the IntegrationApp Bundle ID.

## Network and security

- Every API request requires the control token.
- Keep the control server on the intended private LAN or WireGuard interface; never expose it to the public internet.
- Each device runs at most one task, while up to three registered devices can run concurrently.
- The page provides an immediate stop action for each device.
- Midscene context blocks sending, deletion, purchases, payments, and publishing unless the user explicitly requests them.
- Automation performs real actions. Verify the setup with a read-only task first.

## Current limitations

- WDA must be signed before use. The website checks each device and controls its WDA lifecycle.
- Stopping a task destroys that device's active Agent, but an in-flight model request may take a short time to return.
- The web page displays Midscene progress callbacks; screenshots are intended only for diagnostics.
- Free Personal Team signing expires and requires renewal and device trust.
- Driver installation is a shared serialized operation and cannot install to multiple USB devices concurrently.

## Troubleshooting

### Device offline

For USB, run `idevice_id -l`, unlock the device, and verify that it trusts the Mac. For Wi-Fi, confirm Xcode pairing and repeat registration from the matching device. One offline device must not change another device tab's state.

### WDA does not start

Identify the failing UDID and inspect `runtime/devices/<UDID>/wda.log`, its DerivedData, and its `.xcresult`. Do not diagnose one device using another device's files. Extract the real test failure with:

```bash
xcrun xcresulttool get test-results summary --path /path/to/result.xcresult
```

A final diagnostic-collection error is often secondary; the useful signing, trust, lock-state, or launch failure usually appears earlier in the test summary.

### `mkdir '/midscene_run'`

This error comes from an old Electron build that resolved the runtime directory at the filesystem root. Rebuild and install the current version, which uses the Application Support runtime directory.

### HTTP 401

Ensure that the iOS client, web page, and server use the same `CONTROL_TOKEN`. Never expose the token in screenshots or commits.
