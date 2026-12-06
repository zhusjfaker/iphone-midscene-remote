#!/bin/zsh
set -euo pipefail

script_dir="${0:A:h}"
project_root="${script_dir:h:h}"
appium_bin="$project_root/node_modules/.bin/appium"
branding_script="$project_root/ios-driver/scripts/apply-branding.sh"

# Keep Appium extensions outside the project so moving or renaming the project
# never leaves absolute paths pointing at its former location.
export APPIUM_HOME="${APPIUM_HOME:-$HOME/.appium/iphone-midscene-remote}"

if [[ ! -x "$appium_bin" ]]; then
  echo "Appium is not installed. Run 'npm install' in: $project_root" >&2
  exit 1
fi

ensure_driver() {
  mkdir -p "$APPIUM_HOME"
  local extensions_file="$APPIUM_HOME/node_modules/.cache/appium/extensions.yaml"
  if [[ -f "$extensions_file" ]] && grep -q '^  xcuitest:' "$extensions_file"; then
    echo "XCUITest driver is already installed in $APPIUM_HOME"
  else
    "$appium_bin" driver install xcuitest
  fi
  "$branding_script"
}

case "${1:-}" in
  setup)
    ensure_driver
    "$appium_bin" driver list --installed
    ;;
  open)
    ensure_driver
    "$appium_bin" driver run xcuitest open-wda
    ;;
  *)
    echo "Usage: $0 {setup|open}" >&2
    exit 2
    ;;
esac
