#!/bin/zsh
set -euo pipefail

script_dir="${0:A:h}"
project_root="${script_dir:h}"
mode="${1:-dev}"
server_pid=""

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM HUP

  if [[ -n "$server_pid" ]] && kill -0 "$server_pid" 2>/dev/null; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi

  "$project_root/ios-driver/scripts/stop-wda.sh" >/dev/null 2>&1 || true
  echo "Web server stopped; WDA and iproxy stopped"
  exit "$exit_code"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

case "$mode" in
  dev)
    server_command=(npm --workspace server run dev)
    ;;
  start)
    server_command=(npm --workspace server run start)
    ;;
  *)
    echo "Usage: $0 [dev|start]" >&2
    exit 2
    ;;
esac

cd "$project_root"
echo "Starting WDA before the web server ..."
"$project_root/ios-driver/scripts/start-wda.sh"

echo "Starting web server ..."
"${server_command[@]}" &
server_pid=$!
wait "$server_pid"
