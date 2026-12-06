#!/bin/zsh
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 YOUR_DEVICE_UDID" >&2
  exit 2
fi

if ! command -v iproxy >/dev/null 2>&1; then
  echo "iproxy is missing. Install it with: brew install libimobiledevice" >&2
  exit 1
fi

device_udid="$1"
echo "Forwarding WDA 8100 and MJPEG 9100 for $device_udid"
exec iproxy 8100:8100 9100:9100 -u "$device_udid"
