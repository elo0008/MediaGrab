# MediaGrab v1.6.0

Adds **Linux (`x86_64`) support (Beta)** with a `.deb` installer and standalone Setup Guide alongside Windows x64. Covers all changes since `v1.4.0`.

## What's new since v1.4.0
- **Linux `.deb` installer (`mediagrab_1.6.0_amd64.deb`, Beta):**
  - Installs the local companion, pinned SHA-256-verified `yt-dlp` (`2026.12.12`) and `Deno` (`v2.9.10`), unpacked Chrome/Chromium extension (`/usr/share/mediagrab/extension`), app icons, licenses, and system-wide native messaging manifests for **Chrome (`.deb`)**, **Chromium (`.deb`)**, and **Firefox (`.deb` and Snap)**.
  - Declares system dependencies (`python3 >= 3.12`, `ffmpeg`, `zenity`, `xdg-utils`, `python3-gi`, `gir1.2-gtk-4.0`, `gir1.2-webkit-6.0`).
  - Opens a standalone offline **MediaGrab Setup Guide** window (GTK4 + WebKitGTK 6) automatically on first install (not on upgrades, never as root) and adds a **MediaGrab Setup Guide** app-menu entry.
  - Detects legacy per-user `tar.gz` files in `~/.local/share/mediagrab` (which override system `.deb` manifests) and prints a warning pointing to `uninstall.sh`.
- **Linux `tar.gz` fallback (`MediaGrab-linux-x86_64-1.6.0.tar.gz`, Beta):**
  - Kept as a per-user no-`sudo` alternative installing into `~/.local/share/mediagrab`.
- **Linux companion feature parity:**
  - Downloads folder (`xdg-user-dir DOWNLOAD`), **Open file** (`xdg-open`), **Show in folder** (`org.freedesktop.FileManager1.ShowItems` with `xdg-open` fallback), **Browse** folder picker (`zenity` / `kdialog`), full `ffmpeg` process-group **Cancel**, zombie PID cleanup, Linux `yt-dlp` update probe, and safe filename checks (`_is_reserved_name`).
- **Extension improvements:**
  - OS-correct wording via `runtime.getPlatformInfo` (no Windows/`.exe` wording on Linux; Windows wording and behaviour are unchanged).
  - Fixed semi-opaque white corner pixels on the 16×16 toolbar icon (`mediagrab-16.png`), visible on Linux/100%-scaling displays.
- **Windows x64:** Updated to `1.6.0` with the fixed 16×16 toolbar icon.

## Linux Beta notice & limitations
- **Testing scope:** `x86_64` only. Tested only in an **Ubuntu 26.04 LTS VirtualBox VM**. **Ubuntu 24.04 LTS** and **real hardware** are **untested**.
- **Unsupported:** **Flatpak browsers** and **Snap Chromium** are unsupported due to sandbox restrictions around native messaging hosts.
- **Feedback:** Please report any Linux problems on [GitHub Issues](https://github.com/elo0008/MediaGrab/issues).

## Install on Linux (Beta)

### Option 1: `.deb` package (recommended)
1. Verify `mediagrab_1.6.0_amd64.deb` against `SHA256SUMS.txt`, then double-click it or run:
   ```bash
   sudo apt install ./mediagrab_1.6.0_amd64.deb
   ```
2. Follow the **MediaGrab Setup Guide** window that opens automatically (or open **MediaGrab Setup Guide** from your app menu):
   - **Chrome / Chromium (`.deb`):** load unpacked from `/usr/share/mediagrab/extension` at `chrome://extensions`.
   - **Firefox (`.deb` or Snap):** download and install `MediaGrab-firefox-1.6.0-signed.xpi` via `about:addons` → gear icon → **Install Add-on From File**.
3. Click **Check companion** in MediaGrab.

### Option 2: Per-user `tar.gz` (no `sudo`)
1. Install prerequisites:
   ```bash
   sudo apt update && sudo apt install -y python3 curl unzip ffmpeg xdg-utils zenity
   ```
2. Verify `MediaGrab-linux-x86_64-1.6.0.tar.gz` against `SHA256SUMS.txt`, extract, and run:
   ```bash
   tar -xzf MediaGrab-linux-x86_64-1.6.0.tar.gz
   cd MediaGrab-linux-x86_64-1.6.0
   ./install.sh
   ```
3. Load `~/.local/share/mediagrab/extension` in Chrome/Chromium (`.deb`) or install `MediaGrab-firefox-1.6.0-signed.xpi` in Firefox (`.deb` or Snap), then click **Check companion**.

*(To switch from `tar.gz` to `.deb`, run `~/.local/share/mediagrab/uninstall.sh` first so per-user manifests do not override the system ones.)*

## Updating on Windows
Verify and run **MediaGrabSetup.exe**. In Chrome, click **Reload** at `chrome://extensions`; in Firefox, install `MediaGrab-firefox-1.6.0-signed.xpi`. Refresh open tabs.
