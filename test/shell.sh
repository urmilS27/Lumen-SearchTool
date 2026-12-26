#!/usr/bin/env bash
# Runs Lumen in a headless GNOME Shell with its own D-Bus, settings and display.
# Results, screenshots and the shell log go to the folder given as $1 (default: a new one in /tmp).
set -euo pipefail
cd "$(dirname "$0")/.."

out=$(realpath -m "${1:-$(mktemp -d)}")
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
rm -f "$out/results.txt"

extensions="$home/data/gnome-shell/extensions"
mkdir "$extensions/lumen@local"
cp -r metadata.json extension.js prefs.js stylesheet.css src schemas "$extensions/lumen@local/"
glib-compile-schemas --strict "$extensions/lumen@local/schemas"
cp -r test/driver "$extensions/lumen-driver@local"

env -u DISPLAY -u WAYLAND_DISPLAY -u GNOME_SETUP_DISPLAY \
  HOME="$home" XDG_CONFIG_HOME="$home/config" XDG_CACHE_HOME="$home/cache" \
  XDG_DATA_HOME="$home/data" XDG_STATE_HOME="$home/state" XDG_RUNTIME_DIR="$home/run" \
  LUMEN_TEST_OUT="$out" \
  timeout 90 dbus-run-session -- bash -c '
    gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
    gsettings set org.gnome.desktop.interface color-scheme prefer-dark
    gsettings set org.gnome.shell enabled-extensions "[\"lumen@local\", \"lumen-driver@local\"]"
    exec gnome-shell --headless --wayland --no-x11 --virtual-monitor 1600x900
  ' > "$out/shell.log" 2>&1 || true

echo "Output: $out"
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
