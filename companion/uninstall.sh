#!/usr/bin/env bash
set -euo pipefail

# Per-user Linux uninstaller for MediaGrab companion (no sudo required).
# Removes only MediaGrab's native messaging manifests and ~/.local/share/mediagrab.
# Never touches Downloads or browser extension data.

HOST_NAME="com.media_grabber.host"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/mediagrab"

MANIFESTS=(
  "${XDG_CONFIG_HOME:-$HOME/.config}/google-chrome/NativeMessagingHosts/${HOST_NAME}.json"
  "${XDG_CONFIG_HOME:-$HOME/.config}/chromium/NativeMessagingHosts/${HOST_NAME}.json"
  "$HOME/.mozilla/native-messaging-hosts/${HOST_NAME}.json"
  "$HOME/snap/firefox/common/.mozilla/native-messaging-hosts/${HOST_NAME}.json"
)

for file in "${MANIFESTS[@]}"; do
  if [[ -f "$file" ]]; then
    rm -f "$file"
    echo "Removed: $file"
  fi
done

if [[ -d "$DATA_DIR" ]]; then
  rm -rf "$DATA_DIR"
  echo "Removed: $DATA_DIR"
fi

echo "MediaGrab Linux companion removed. Your Downloads folder is unchanged."
echo "Remove MediaGrab from chrome://extensions (Chrome/Chromium) or about:addons (Firefox) to finish."
