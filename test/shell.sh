#!/usr/bin/env bash
# Runs Lumen in a separate GNOME Shell with its own D-Bus, settings and display.
#
#   test/shell.sh [--x11] [folder]
#
# The suites run at the same time. Results, screenshots and shell logs go to the folder
# (default: a new one in /tmp). --x11 uses an X11 session on a virtual display (needs Xvfb).
# When memory is short, LUMEN_SUITES="search moves" runs only those suites.
set -euo pipefail
cd "$(dirname "$0")/.."

backend=wayland
if [[ "${1:-}" == --x11 ]]; then
  backend=x11
  shift
fi
out=$(realpath -m "${1:-$(mktemp -d)}")

start_shell='
  gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
  gsettings set org.gnome.desktop.interface color-scheme prefer-dark
  gsettings set org.gnome.shell.keybindings toggle-message-tray "[\"<Super>m\"]"
  gsettings set org.gnome.shell enabled-extensions "[\"lumen@local\", \"lumen-driver@local\"]"
  if [[ $LUMEN_TEST_BACKEND == x11 ]]; then
    exec gnome-shell --x11
  fi
  exec gnome-shell --headless --wayland --no-x11 --virtual-monitor 1600x900
'

run_suite() (
  suite=$1
  out="$out/$suite"
  home=$(mktemp -d)
  # Services started by the shell can still be writing for a moment after it exits.
  cleanup() {
    for _ in 1 2 3 4 5; do
      rm -rf "$home" 2>/dev/null && return
      sleep 1
    done
    echo "Could not remove $home" >&2
  }
  trap cleanup EXIT
  mkdir -p "$out" "$home"/{config,cache,state,run} "$home/data/gnome-shell/extensions"
  chmod 700 "$home/run"
  rm -f "$out"/{results,entry,image}.txt "$out/terminal-paste"

  extensions="$home/data/gnome-shell/extensions"
  mkdir "$extensions/lumen@local"
  cp -r metadata.json extension.js prefs.js stylesheet.css src schemas "$extensions/lumen@local/"
  glib-compile-schemas --strict "$extensions/lumen@local/schemas"
  cp -r test/driver "$extensions/lumen-driver@local"

  display=()
  [[ $backend == x11 ]] && display=(xvfb-run -a -s '-screen 0 1600x900x24 +extension GLX')

  env -u DISPLAY -u WAYLAND_DISPLAY -u XAUTHORITY -u GNOME_SETUP_DISPLAY \
    HOME="$home" XDG_CONFIG_HOME="$home/config" XDG_CACHE_HOME="$home/cache" \
    XDG_DATA_HOME="$home/data" XDG_STATE_HOME="$home/state" XDG_RUNTIME_DIR="$home/run" \
    XDG_SESSION_TYPE="$backend" LUMEN_TEST_BACKEND="$backend" \
    LUMEN_TEST_OUT="$out" LUMEN_TEST_SUITE="$suite" \
    timeout 90 "${display[@]}" dbus-run-session -- bash -c "$start_shell" \
    > "$out/shell.log" 2>&1 || true

  echo "== $suite on $backend"
  if [[ ! -f "$out/results.txt" ]]; then
    echo "The shell stopped before the driver finished. Last log lines:"
    tail -30 "$out/shell.log"
    exit 1
  fi
  cat "$out/results.txt"
  if grep -E 'lumen@local|Lumen:' "$out/shell.log"; then
    echo "Lumen logged errors (above)."
    exit 1
  fi
  ! grep -q '^not ok' "$out/results.txt"
)

mkdir -p "$out"
echo "Output: $out"
read -ra suites <<< "${LUMEN_SUITES:-search clipboard gestures moves windows}"
pids=()
for suite in "${suites[@]}"; do
  run_suite "$suite" > "$out/$suite.txt" 2>&1 &
  pids+=($!)
done
failed=0
for pid in "${pids[@]}"; do
  wait "$pid" || failed=1
done
for suite in "${suites[@]}"; do
  cat "$out/$suite.txt"
done
exit "$failed"
