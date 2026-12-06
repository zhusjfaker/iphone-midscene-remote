---
name: iphone-remote-full-workflow
description: Coordinate the complete setup and use of this repository by applying the iPhone WDA driver skill first and the Midscene Mac control-terminal skill second. Use for a new Mac, a new iPhone, a full reinstall, or an end-to-end readiness check.
---

# iPhone Remote Full Workflow

Use the two specialized skills in this order:

1. Read and apply `$iphone-wda-setup` to detect the intended device or devices, prepare Appium XCUITest/WebDriverAgent, establish signing and trust, start WDA, and verify each device's own status endpoint.
2. Read and apply `$iphone-midscene-control` to configure the private server and model, start the Electron/web controller, verify the per-device tabs and states, and run a safe test task on the intended device.

## Completion sequence

1. Confirm the repository root and preserve existing `.env` secrets.
2. Confirm the iPhone is unlocked and paired. Use USB auto-fill or a manually entered UDID on the device registration page; do not require a fixed IP or a permanent UDID in `.env`.
3. Complete WDA setup and verification. Do not proceed to automation while WDA is offline.
4. Start the controller and confirm it is reachable only through the intended LAN/WireGuard address.
5. Confirm the iPhone UI app can reach `IOS_REMOTE_CONTROL_SERVER_URL` when that companion app is part of the requested setup.
6. For wireless fallback, require the registration response to validate both the Xcode-paired UDID and the iPhone's `192.168.50.0/24` source address.
7. Maintain no more than three registrations. Do not set a global active device; select a device-ID tab only to choose what the UI displays, and keep all API actions explicitly scoped by UDID.
8. Use the USB-only web installer when a device needs driver installation or renewal. Installation is serialized, but already prepared devices may run WDA and Midscene tasks concurrently.
9. Run a read-only task on each device being validated and confirm that its Midscene events remain attached to the matching device tab.
10. Only after development verification, build or install the Electron app if the user requested it.

## Stop conditions

- Ask the user to perform device unlock, Developer App trust, Apple ID sign-in, or a required Xcode Team selection; do not guess or bypass them.
- Do not rotate Bundle IDs, tokens, or model keys merely to retry a failure.
- Do not expose WDA ports or the control server to the public internet.
- Do not claim success from a build alone: verify device detection, each device's WDA status, controller status, and at least one safe task independently.

Report completion per UDID, followed by the shared control-terminal and packaging state. Include the exact blocker for any incomplete device; one locked or offline device must not be reported as failure of another device.
