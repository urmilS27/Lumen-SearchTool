#!/usr/bin/env bash
# Packs Lumen and installs it for the current user.
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p dist
gnome-extensions pack --force --extra-source=src --out-dir=dist .
gnome-extensions install --force dist/lumen@local.shell-extension.zip

echo "Installed. Restart GNOME Shell (X11: Alt+F2, then r; Wayland: log out and in), then run:"
echo "  gnome-extensions enable lumen@local"
