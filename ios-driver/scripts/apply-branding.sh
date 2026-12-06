#!/bin/zsh
set -euo pipefail

script_dir="${0:A:h}"
project_root="${script_dir:h:h}"
env_file="${IPHONE_REMOTE_ENV_PATH:-$project_root/.env}"
export APPIUM_HOME="${APPIUM_HOME:-$HOME/.appium/iphone-midscene-remote}"

wda_root="$APPIUM_HOME/node_modules/appium-xcuitest-driver/node_modules/appium-webdriveragent"
info_plist="$wda_root/WebDriverAgentTests/IntegrationApp/Info.plist"
project_file="$wda_root/WebDriverAgent.xcodeproj/project.pbxproj"
wda_icon_source="$project_root/ios-driver/branding/wda-driver-icon-1024.png"
wda_icon_destination="$wda_root/WebDriverAgentRunner/Assets.xcassets/AppIcon.appiconset/icon-1024.png"
remote_icon_source="$project_root/ios-driver/branding/ios-remote-control-icon-1024.png"
remote_icon_contents_source="$project_root/ios-driver/branding/RemoteControlIcon-Contents.json"
remote_icon_set="$wda_root/WebDriverAgentRunner/Assets.xcassets/RemoteControlIcon.appiconset"
view_controller_source="$project_root/ios-driver/branding/ViewController.m"
view_controller_destination="$wda_root/WebDriverAgentTests/IntegrationApp/Classes/ViewController.m"
server_url_file="$project_root/ios-driver/branding/default-server-url.txt"

for required in "$info_plist" "$project_file" "$wda_icon_source" "$remote_icon_source" "$remote_icon_contents_source" "$view_controller_source" "$server_url_file"; do
  if [[ ! -e "$required" ]]; then
    echo "Branding input is missing: $required" >&2
    exit 1
  fi
done

cp "$wda_icon_source" "$wda_icon_destination"
mkdir -p "$remote_icon_set"
cp "$remote_icon_source" "$remote_icon_set/icon-1024.png"
cp "$remote_icon_contents_source" "$remote_icon_set/Contents.json"
cp "$view_controller_source" "$view_controller_destination"
server_url="$(tr -d '\r\n' < "$server_url_file")"

env_value() {
  local key="$1"
  [[ -f "$env_file" ]] || return 0
  sed -n "s/^${key}=//p" "$env_file" | tail -1
}

development_team="${IOS_DEVELOPMENT_TEAM:-$(env_value IOS_DEVELOPMENT_TEAM)}"
development_team="${development_team:-6PBHU7AH66}"
wda_bundle_id="${IOS_WDA_BUNDLE_ID:-$(env_value IOS_WDA_BUNDLE_ID)}"
wda_bundle_id="${wda_bundle_id:-com.jaysonzsj.WebDriverAgentRunner}"

/usr/libexec/PlistBuddy -c 'Delete :CFBundleDisplayName' "$info_plist" >/dev/null 2>&1 || true
/usr/libexec/PlistBuddy -c 'Add :CFBundleDisplayName string iOS Remote Control' "$info_plist"
/usr/libexec/PlistBuddy -c 'Delete :RemoteControlServerURL' "$info_plist" >/dev/null 2>&1 || true
/usr/libexec/PlistBuddy -c "Add :RemoteControlServerURL string $server_url" "$info_plist"
/usr/libexec/PlistBuddy -c 'Delete :NSLocalNetworkUsageDescription' "$info_plist" >/dev/null 2>&1 || true
/usr/libexec/PlistBuddy -c 'Add :NSLocalNetworkUsageDescription string Connect to your private Mac remote-control server.' "$info_plist"
/usr/libexec/PlistBuddy -c 'Delete :NSAppTransportSecurity' "$info_plist" >/dev/null 2>&1 || true
/usr/libexec/PlistBuddy -c 'Add :NSAppTransportSecurity dict' "$info_plist"
/usr/libexec/PlistBuddy -c 'Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true' "$info_plist"

# IntegrationApp already points at the WDA AppIcon catalog, but upstream WDA
# does not include that catalog in IntegrationApp's Resources build phase.
# Add the existing catalog reference without touching any Bundle Identifier.
PROJECT_FILE="$project_file" ruby <<'RUBY'
path = ENV.fetch('PROJECT_FILE')
text = File.read(path)
phase_id = 'EE9B75D21CF7956C00275851'
asset_line = "\t\t\t\tA1B2C3D4E5F600000000001B /* Assets.xcassets in Resources */,\n"
pattern = /(\t\t#{phase_id} \/\* Resources \*\/ = \{.*?\n\t\t\tfiles = \(\n)(.*?)(\t\t\t\);)/m
match = text.match(pattern)
abort('Could not find the IntegrationApp Resources phase in project.pbxproj') unless match
unless match[2].include?('Assets.xcassets in Resources')
  text.sub!(pattern) { "#{match[1]}#{match[2]}#{asset_line}#{match[3]}" }
  File.write(path, text)
end

# IntegrationApp and the XCTest Runner use separate opaque icon sets so they
# are easy to distinguish and iOS cannot turn transparent pixels into black corners.
%w[EE9B75F31CF7956C00275851 EE9B75F41CF7956C00275851].each do |config_id|
  pattern = /(\t\t#{config_id} \/\* (?:Debug|Release) \*\/ = \{.*?\n\t\t\tbuildSettings = \{\n)(.*?)(\t\t\t\};)/m
  config_match = text.match(pattern)
  abort("Could not find IntegrationApp config #{config_id}") unless config_match
  settings = config_match[2]
  settings.gsub!(/ASSETCATALOG_COMPILER_APPICON_NAME = .*?;/, 'ASSETCATALOG_COMPILER_APPICON_NAME = RemoteControlIcon;')
  text.sub!(pattern) { "#{config_match[1]}#{settings}#{config_match[3]}" }
end

File.write(path, text)
RUBY

# Apply automatic signing only to the iOS WebDriverAgentRunner build
# configurations. IntegrationApp keeps its existing signed Bundle Identifier.
PROJECT_FILE="$project_file" DEVELOPMENT_TEAM="$development_team" WDA_BUNDLE_ID="$wda_bundle_id" ruby <<'RUBY'
path = ENV.fetch('PROJECT_FILE')
team = ENV.fetch('DEVELOPMENT_TEAM')
bundle_id = ENV.fetch('WDA_BUNDLE_ID')
text = File.read(path)

%w[EEF988321C486604005CA669 EEF988331C486604005CA669].each do |config_id|
  pattern = /(\t\t#{config_id} \/\* (?:Debug|Release) \*\/ = \{.*?\n\t\t\tbuildSettings = \{\n)(.*?)(\t\t\t\};)/m
  match = text.match(pattern)
  abort("Could not find WebDriverAgentRunner config #{config_id}") unless match
  settings = match[2]
  settings.gsub!(/^\s*DEVELOPMENT_TEAM = .*?;\n/, '')
  settings.gsub!(/^\s*CODE_SIGN_STYLE = .*?;\n/, '')
  settings.gsub!(/PRODUCT_BUNDLE_IDENTIFIER = .*?;/, "PRODUCT_BUNDLE_IDENTIFIER = #{bundle_id};")
  signing = "\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t\tDEVELOPMENT_TEAM = #{team};\n"
  text.sub!(pattern) { "#{match[1]}#{signing}#{settings}#{match[3]}" }
end

File.write(path, text)
RUBY

echo "Applied separate WDA and iOS Remote Control icons, name, and WebView"
echo "Default server URL: $server_url"
echo "WDA signing: team $development_team, bundle $wda_bundle_id"
echo "Bundle Identifier was not changed"
