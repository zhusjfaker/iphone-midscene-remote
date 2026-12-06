#!/bin/zsh
set -euo pipefail

script_dir="${0:A:h}"
project_root="${script_dir:h:h}"
runtime_dir="${IPHONE_REMOTE_RUNTIME_DIR:-$project_root/.runtime}"

stop_matching_processes() {
  local name="$1"
  shift
  local pid command_line fragment matches
  local -a pids

  while IFS= read -r line; do
    pid="${line%% *}"
    command_line="${line#* }"
    [[ "$pid" == <-> ]] || continue
    matches=true
    for fragment in "$@"; do
      if [[ "$command_line" != *"$fragment"* ]]; then
        matches=false
        break
      fi
    done
    [[ "$matches" == true ]] && pids+=("$pid")
  done < <(/bin/ps -axo pid=,command= | /usr/bin/sed 's/^ *//')

  (( ${#pids[@]} == 0 )) && return 0
  echo "Stopping $name: ${pids[*]}"
  kill "${pids[@]}" 2>/dev/null || true
  for attempt in {1..30}; do
    local any_running=false
    for pid in "${pids[@]}"; do
      kill -0 "$pid" 2>/dev/null && any_running=true
    done
    [[ "$any_running" == false ]] && break
    sleep 0.1
  done
  for pid in "${pids[@]}"; do
    if kill -0 "$pid" 2>/dev/null; then
      echo "Force stopping $name (PID $pid)"
      kill -KILL "$pid" 2>/dev/null || true
    fi
  done
}

stop_matching_processes wda "xcodebuild" "WebDriverAgent.xcodeproj" "-derivedDataPath $runtime_dir/DerivedData"
stop_matching_processes iproxy "iproxy" "-u ${IOS_DEVICE_UDID:-}"

# Remove legacy PID files left by older releases. They are no longer used.
rm -f "$runtime_dir/wda.pid" "$runtime_dir/iproxy.pid"
rm -f "$runtime_dir/wda-url"

echo "Managed WDA and iproxy processes stopped"
