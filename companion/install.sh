#!/usr/bin/env bash
set -euo pipefail

# Per-user Linux installer for MediaGrab (no sudo required).
# Target: x86_64 Ubuntu 26.04 LTS (primary) and 24.04 LTS.
# Supported browsers: Chrome (.deb), Chromium (.deb), Firefox (.deb and Snap).
# Unsupported: Flatpak browsers and Snap Chromium.

HOST_NAME="com.media_grabber.host"
CHROME_ORIGIN="chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff/"
FIREFOX_ID="mediagrab@elo0008.github.io"

# Pinned to match packaging/tools.json on Windows
YTDLP_VERSION="2026.12.12"
YTDLP_URL="https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp"
YTDLP_SHA256="64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf"

DENO_VERSION="v2.9.10"
DENO_ZIP_URL="https://github.com/denoland/deno/releases/download/${DENO_VERSION}/deno-x86_64-unknown-linux-gnu.zip"
DENO_ZIP_SHA256="8ce63c0f2940d01c56d01c24669876398f2308ace98791f0648e882e09cb2b63"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/mediagrab"
COMPANION_DIR="$DATA_DIR/companion"
EXTENSION_DIR="$DATA_DIR/extension"
BIN_DIR="$DATA_DIR/bin"
LAUNCHER="$DATA_DIR/run-host.sh"

# Locate source companion/ and extension/ (works from tarball root or repo companion/)
if [[ -f "$SCRIPT_DIR/companion/host.py" ]]; then
  SRC_COMPANION="$SCRIPT_DIR/companion"
elif [[ -f "$SCRIPT_DIR/host.py" ]]; then
  SRC_COMPANION="$SCRIPT_DIR"
else
  echo "Error: Could not locate companion/host.py next to install.sh." >&2
  exit 1
fi

SRC_EXTENSION=""
if [[ -f "$SCRIPT_DIR/extension/manifest.json" ]]; then
  SRC_EXTENSION="$SCRIPT_DIR/extension"
elif [[ -f "$SCRIPT_DIR/../extension/manifest.json" ]]; then
  SRC_EXTENSION="$(cd "$SCRIPT_DIR/../extension" && pwd)"
fi

# 1. Pre-flight checks
ARCH="$(uname -m)"
if [[ "$ARCH" != "x86_64" ]]; then
  echo "Error: Unsupported architecture '$ARCH' (expected x86_64)." >&2
  exit 1
fi

MISSING_APT=()
if ! command -v python3 >/dev/null 2>&1; then
  MISSING_APT+=(python3)
else
  if ! python3 -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 12) else 1)'; then
    echo "Error: Python 3.12 or newer is required (found: $(python3 --version 2>&1))." >&2
    echo "  Ubuntu 24.04/26.04 ships Python 3.12+. Install/upgrade with: sudo apt install python3" >&2
    exit 1
  fi
fi

for cmd in curl unzip; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    MISSING_APT+=("$cmd")
  fi
done
if ! command -v sha256sum >/dev/null 2>&1; then
  MISSING_APT+=(coreutils)
fi

if [[ ${#MISSING_APT[@]} -gt 0 ]]; then
  echo "Error: Missing required tool(s): ${MISSING_APT[*]}" >&2
  echo "Install them with:" >&2
  echo "  sudo apt update && sudo apt install -y ${MISSING_APT[*]}" >&2
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "Warning: system ffmpeg/ffprobe not found. Install them with:" >&2
  echo "  sudo apt install -y ffmpeg" >&2
fi

if ! command -v zenity >/dev/null 2>&1 && ! command -v kdialog >/dev/null 2>&1; then
  echo "Note: optional folder picker not found. For Browse in Settings, install:" >&2
  echo "  sudo apt install -y zenity" >&2
fi

mkdir -p "$BIN_DIR" "$COMPANION_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

verify_sha256() {
  local file="$1"
  local expected="$2"
  local actual
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    echo "Error: SHA-256 mismatch for $(basename "$file")" >&2
    echo "  expected: $expected" >&2
    echo "  actual:   $actual" >&2
    exit 1
  fi
}

# 2. Fetch and verify pinned yt-dlp zipapp
YTDLP_BIN="$BIN_DIR/yt-dlp"
if [[ ! -f "$YTDLP_BIN" ]] || [[ "$(sha256sum "$YTDLP_BIN" | awk '{print $1}')" != "$YTDLP_SHA256" ]]; then
  echo "Downloading yt-dlp ${YTDLP_VERSION}..."
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 "$YTDLP_URL" -o "$TMP_DIR/yt-dlp"
  verify_sha256 "$TMP_DIR/yt-dlp" "$YTDLP_SHA256"
  install -m 0755 "$TMP_DIR/yt-dlp" "$YTDLP_BIN"
else
  echo "yt-dlp ${YTDLP_VERSION} already verified."
fi

# 3. Fetch and verify pinned Deno binary
DENO_BIN="$BIN_DIR/deno"
if [[ ! -x "$DENO_BIN" ]] || ! "$DENO_BIN" --version 2>/dev/null | head -n1 | grep -q "${DENO_VERSION#v}"; then
  echo "Downloading deno ${DENO_VERSION} (x86_64-unknown-linux-gnu)..."
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 "$DENO_ZIP_URL" -o "$TMP_DIR/deno.zip"
  verify_sha256 "$TMP_DIR/deno.zip" "$DENO_ZIP_SHA256"
  unzip -qo "$TMP_DIR/deno.zip" deno -d "$TMP_DIR"
  install -m 0755 "$TMP_DIR/deno" "$DENO_BIN"
else
  echo "deno ${DENO_VERSION} already installed."
fi

# 4. Install companion source into ~/.local/share/mediagrab/companion (self-contained; preserves host.log)
rm -f "$COMPANION_DIR"/*.py
for pyfile in host.py editor_session.py public_media.py release_update.py; do
  install -m 0644 "$SRC_COMPANION/$pyfile" "$COMPANION_DIR/$pyfile"
done

# 5. Install unpacked Chrome extension into ~/.local/share/mediagrab/extension (if present)
if [[ -n "$SRC_EXTENSION" ]]; then
  rm -rf "$EXTENSION_DIR"
  mkdir -p "$EXTENSION_DIR"
  cp -a "$SRC_EXTENSION/." "$EXTENSION_DIR/"
fi

# 6. Install uninstall.sh into ~/.local/share/mediagrab so extracted folder can be deleted
if [[ -f "$SCRIPT_DIR/uninstall.sh" ]]; then
  install -m 0755 "$SCRIPT_DIR/uninstall.sh" "$DATA_DIR/uninstall.sh"
fi

# 7. Write launcher script
PYTHON_BIN="$(command -v python3)"
cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="$BIN_DIR:\$PATH"
export PYTHONPATH="$YTDLP_BIN\${PYTHONPATH:+:\$PYTHONPATH}"
export PYTHONIOENCODING="utf-8"
exec "$PYTHON_BIN" "$COMPANION_DIR/host.py"
EOF
chmod 0755 "$LAUNCHER"

# 8. Write native messaging manifests (Chrome, Chromium .deb, Firefox .deb, Firefox Snap)
write_chrome_manifest() {
  local dir="$1"
  mkdir -p "$dir"
  cat > "$dir/${HOST_NAME}.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "MediaGrab companion",
  "path": "$LAUNCHER",
  "type": "stdio",
  "allowed_origins": [
    "$CHROME_ORIGIN"
  ]
}
EOF
  echo "Registered: $dir/${HOST_NAME}.json"
}

write_firefox_manifest() {
  local dir="$1"
  mkdir -p "$dir"
  cat > "$dir/${HOST_NAME}.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "MediaGrab companion",
  "path": "$LAUNCHER",
  "type": "stdio",
  "allowed_extensions": [
    "$FIREFOX_ID"
  ]
}
EOF
  echo "Registered: $dir/${HOST_NAME}.json"
}

write_chrome_manifest "${XDG_CONFIG_HOME:-$HOME/.config}/google-chrome/NativeMessagingHosts"
write_chrome_manifest "${XDG_CONFIG_HOME:-$HOME/.config}/chromium/NativeMessagingHosts"
write_firefox_manifest "$HOME/.mozilla/native-messaging-hosts"
write_firefox_manifest "$HOME/snap/firefox/common/.mozilla/native-messaging-hosts"

echo ""
echo "MediaGrab Linux companion installed (per-user, no sudo)."
echo "  Install dir: $DATA_DIR"
echo "  Launcher:    $LAUNCHER"
echo "  yt-dlp:      $YTDLP_BIN (${YTDLP_VERSION}, verified)"
echo "  deno:        $DENO_BIN (${DENO_VERSION}, verified)"
if [[ -d "$EXTENSION_DIR" ]]; then
  echo ""
  echo "Chrome / Chromium (.deb): open chrome://extensions, enable Developer mode,"
  echo "click 'Load unpacked', and select:"
  echo "  $EXTENSION_DIR"
fi
echo ""
echo "Firefox (.deb or Snap): install the signed .xpi from GitHub Releases."
echo "Note: Flatpak browsers and Snap Chromium are unsupported."
echo ""
echo "You can safely delete the extracted folder now."
echo "To uninstall later, run: $DATA_DIR/uninstall.sh"
