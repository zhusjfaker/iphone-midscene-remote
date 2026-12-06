---
name: iphone-midscene-control
description: Configure, run, package, and diagnose the Mac Electron and web control terminal for this iPhone Midscene repository. Use when starting the controller, editing its settings, running tasks, checking callbacks, or building and installing the desktop app.
---

# iPhone Midscene Control

Work from the repository root. Treat the controller as a real-device automation tool: inspection and status checks are safe defaults, while sending, deleting, purchasing, paying, or publishing requires an explicit user request.

## Configure

1. Create `.env` from `.env.example` only when it is missing. Never overwrite a working `.env` or display `CONTROL_TOKEN` or `MIDSCENE_MODEL_API_KEY`.
2. Set `HOST` to the intended private `192.168.50.x` or WireGuard address, not `0.0.0.0`. Set `IOS_REMOTE_CONTROL_SERVER_URL` to the same host and port.
3. Verify the model Base URL ends in the provider's OpenAI-compatible `/v1` path and that the model supports image input and tool calls.
4. The packaged Electron app stores mutable settings at `~/Library/Application Support/iPhone Midscene Manager/.env` and runtime output below its `runtime` directory.
5. Do not request a fixed iPhone IP. Use the **设备注册** page: the user enters the UDID or fills it from a connected USB device, while the server derives and validates the Wi-Fi source address.
6. Show at most three registered devices. Do not create or depend on a global current device: the website control page renders one tab per registered UDID, and every control request must carry that UDID.
7. Expose install/update only for a currently connected USB device. Driver installation remains a single global operation even though normal WDA and Midscene operation is per device.

## Run

- Development Electron app: `npm run electron:dev`.
- Web server only: `npm run dev`.
- Linked diagnostic stack: `npm run dev:stack`; this starts WDA before the web server and stops WDA when the server exits.
- Normal operation: open the Electron **网站控制** tab, choose the intended device-ID tab, confirm that device is online, start its WDA, wait for `WDA: ready`, enter a task, then execute it.
- Prefer USB automatically; use a validated temporary wireless registration only when no matching wired iPhone is present.
- Treat every registered device as an independent runtime: WDA control, readiness checks, Midscene Agent, task events, logs, and stop actions must be scoped by UDID. Switching the visible tab must not stop background work on another device.
- Use the callback event panel as the primary progress display. The page normally checks all registered devices every 10 seconds; refresh manually when a state appears stale.

Start with a read-only task such as “打开设置并报告当前页面”. Do not repeat a failed action loop; stop and inspect the event messages and runtime logs.

## Build and install the Mac app

- `npm run electron:pack:fast`: fast local `.app` build without automatic developer-certificate discovery.
- `npm run electron:pack`: signed `.app` directory build.
- `npm run electron:dist`: signed `.dmg` and `.zip` distribution build.
- Build output is under `dist/`. Install the `.app` into `/Applications`; do not create a Desktop copy unless the user asks.
- Keep the Mac Electron icon separate from the iPhone IntegrationApp icon.

## Verify and diagnose

- Run `npm run check` after source changes.
- Verify all device states through authenticated `/api/status/all`, or one device through `/api/status?udid=...`, without printing the token.
- A packaged app must use `~/Library/Application Support/iPhone Midscene Manager/runtime` as its working directory. Never write `/midscene_run` or modify files inside the signed `/Applications/*.app` bundle.
- Per-device WDA and task artifacts belong under `runtime/devices/<UDID>/`. Do not reuse a global PID, status file, DerivedData directory, or Agent across devices.
- If WDA is not ready, use `$iphone-wda-setup` rather than changing Midscene settings.

Finish with the controller reachable on the configured private address, the expected device/WDA status visible, and a clear note if packaging or installation was intentionally skipped.
