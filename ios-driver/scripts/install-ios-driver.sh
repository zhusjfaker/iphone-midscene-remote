#!/bin/zsh
set -euo pipefail

script_dir="${0:A:h}"
project_root="${script_dir:h:h}"
runtime_dir="${IPHONE_REMOTE_RUNTIME_DIR:-$project_root/.runtime}"
env_file="${IPHONE_REMOTE_ENV_PATH:-$project_root/.env}"
device_udid="${IOS_DEVICE_UDID:-}"
wda_root="$HOME/.appium/iphone-midscene-remote/node_modules/appium-xcuitest-driver/node_modules/appium-webdriveragent"
derived_data="$runtime_dir/DriverInstall-$device_udid"

if [[ -z "$device_udid" ]]; then
  echo "IOS_DEVICE_UDID is required" >&2
  exit 2
fi
if ! command -v idevice_id >/dev/null 2>&1 || ! idevice_id -l | grep -Fxq "$device_udid"; then
  echo "The selected iPhone is not connected over USB: $device_udid" >&2
  exit 1
fi

mkdir -p "$runtime_dir"
IPHONE_REMOTE_ENV_PATH="$env_file" "$script_dir/apply-branding.sh"

xcodebuild \
  -project "$wda_root/WebDriverAgent.xcodeproj" \
  -scheme IntegrationApp \
  -configuration Debug \
  -destination "id=$device_udid" \
  -derivedDataPath "$derived_data" \
  -allowProvisioningUpdates \
  build >"$runtime_dir/driver-install-app.log" 2>&1

app_path="$derived_data/Build/Products/Debug-iphoneos/IntegrationApp.app"
if [[ ! -d "$app_path" ]]; then
  echo "Built iOS Remote Control app was not found: $app_path" >&2
  exit 1
fi
xcrun devicectl device install app --device "$device_udid" "$app_path" >>"$runtime_dir/driver-install-app.log" 2>&1

IOS_DEVICE_UDID="$device_udid" \
IOS_DEVICE_CONNECTION=usb \
IPHONE_REMOTE_RUNTIME_DIR="$runtime_dir" \
IPHONE_REMOTE_ENV_PATH="$env_file" \
  "$script_dir/start-wda.sh"

# Starting the XCTest runner may refresh the development apps on the device.
# Install the user-facing app once more at the end so the latest branded app is
# the final persistent Home Screen installation.
xcrun devicectl device install app --device "$device_udid" "$app_path" >>"$runtime_dir/driver-install-app.log" 2>&1

echo "iOS Remote Control and WDA Runner installed; WDA is ready"
