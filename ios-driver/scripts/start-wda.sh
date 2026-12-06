#!/bin/zsh
set -euo pipefail

script_dir="${0:A:h}"
project_root="${script_dir:h:h}"
runtime_dir="${IPHONE_REMOTE_RUNTIME_DIR:-$project_root/.runtime}"
env_file="${IPHONE_REMOTE_ENV_PATH:-$project_root/.env}"
mkdir -p "$runtime_dir"

env_value() {
  local key="$1"
  [[ -f "$env_file" ]] || return 0
  sed -n "s/^${key}=//p" "$env_file" | tail -1
}

device_udid="${IOS_DEVICE_UDID:-$(env_value IOS_DEVICE_UDID)}"
device_udid="${device_udid:-00008160-000A0D5C26A0000A}"
connection_mode="${IOS_DEVICE_CONNECTION:-$(env_value IOS_DEVICE_CONNECTION)}"
connection_mode="${connection_mode:-usb}"
wifi_ip="${IOS_DEVICE_WIFI_IP:-}"
local_wda_port="${IOS_WDA_LOCAL_PORT:-8100}"
wda_root="$HOME/.appium/iphone-midscene-remote/node_modules/appium-xcuitest-driver/node_modules/appium-webdriveragent"

if [[ "$connection_mode" != "usb" && "$connection_mode" != "wifi" ]]; then
  echo "IOS_DEVICE_CONNECTION must be usb or wifi" >&2
  exit 2
fi
if [[ "$connection_mode" == "wifi" ]]; then
  if [[ ! "$wifi_ip" =~ '^([0-9]{1,3}\.){3}[0-9]{1,3}$' ]]; then
    echo "Register the iPhone from the control page before starting WDA in Wi-Fi mode" >&2
    exit 2
  fi
  wda_url="http://$wifi_ip:8100"
else
  if ! command -v iproxy >/dev/null 2>&1; then
    echo "iproxy is missing. Install it with: brew install libimobiledevice" >&2
    exit 1
  fi
  wda_url="http://127.0.0.1:$local_wda_port"
fi

# Wi-Fi retries attach to a running WDA instead of replacing it after a failed probe.
# USB retains its explicit fresh-tunnel behavior.
if [[ "$connection_mode" == "wifi" ]]; then
  if /usr/bin/curl -q --noproxy '*' -fsS --connect-timeout 1 --max-time 3 "$wda_url/status" >/dev/null 2>&1; then
    echo "WDA already responding over IPv4"
    exit 0
  fi
  if /bin/ps -axo command= | /usr/bin/awk -v udid="$device_udid" '
    /xcodebuild/ && /WebDriverAgent[.]xcodeproj/ && index($0, "-destination id=" udid) && !/awk -v/ { found = 1 }
    END { exit !found }
  '; then
    echo "A WDA XCTest process already exists for this iPhone; leaving it running."
    exit 0
  fi
else
  "$script_dir/stop-wda.sh" >/dev/null 2>&1 || true
fi
"$script_dir/apply-branding.sh"

if [[ "$connection_mode" == "usb" ]]; then
  nohup iproxy -u "$device_udid" "$local_wda_port:8100" >"$runtime_dir/iproxy.log" 2>&1 &
else
  echo "Wi-Fi mode: connecting directly to $wifi_ip"
fi
echo "$wda_url" > "$runtime_dir/wda-url"

nohup xcodebuild \
  -project "$wda_root/WebDriverAgent.xcodeproj" \
  -scheme WebDriverAgentRunner \
  -configuration Debug \
  -destination "id=$device_udid" \
  -derivedDataPath "$runtime_dir/DerivedData" \
  -allowProvisioningUpdates \
  test >"$runtime_dir/wda.log" 2>&1 &
wda_pid=$!

echo "Starting WDA for $device_udid over $connection_mode ..."
rm -f "$runtime_dir/wda-health.log"
deadline=$((SECONDS + 180))
while (( SECONDS < deadline )); do
  if /usr/bin/curl -q --noproxy '*' --connect-timeout 1 --max-time 5 -fsS "$wda_url/status" > "$runtime_dir/status.json" 2>>"$runtime_dir/wda-health.log"; then
    echo "WDA is ready: $wda_url"
    exit 0
  fi
  if ! kill -0 "$wda_pid" 2>/dev/null; then
    echo "WDA exited before becoming ready. Last log lines:" >&2
    tail -40 "$runtime_dir/wda.log" >&2
    exit 1
  fi
  sleep 10
done

echo "Timed out waiting for WDA. See $runtime_dir/wda.log" >&2
exit 1
