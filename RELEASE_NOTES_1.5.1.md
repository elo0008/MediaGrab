# MediaGrab v1.5.1

Small fix release following `v1.5.0` (Windows x64 and Linux `x86_64` Beta).

## What's fixed
- Fixed semi-opaque white corner pixels on the 16×16 toolbar icon (`mediagrab-16.png`), visible on Linux/100%-scaling displays such as Firefox on Ubuntu 26.04. The icon is now regenerated from `mediagrab-128.png` with clean transparent rounded corners.

## Linux Beta notice & limitations
- **Testing scope:** Tested only in an **Ubuntu 26.04 LTS VirtualBox VM** (`x86_64`). **Ubuntu 24.04 LTS** and **real hardware** are **untested**.
- **Unsupported:** **Flatpak browsers** and **Snap Chromium** are unsupported due to sandbox restrictions around native messaging hosts.
- **Feedback:** Please report any Linux issues on [GitHub Issues](https://github.com/elo0008/MediaGrab/issues).

## Linux install / upgrade
1. Ensure prerequisites are installed:
   ```bash
   sudo apt update && sudo apt install -y python3 curl unzip ffmpeg xdg-utils zenity
   ```
   *(Python 3.12 or newer is required.)*
2. Verify `MediaGrab-linux-x86_64-1.5.1.tar.gz` against `SHA256SUMS.txt`, extract, and run `./install.sh` (no `sudo`):
   ```bash
   tar -xzf MediaGrab-linux-x86_64-1.5.1.tar.gz
   cd MediaGrab-linux-x86_64-1.5.1
   ./install.sh
   ```
3. **Chrome / Chromium (`.deb`):** reload `~/.local/share/mediagrab/extension` at `chrome://extensions`.
4. **Firefox (`.deb` or Snap):** install `MediaGrab-firefox-1.5.1-signed.xpi` from this release.
5. Refresh open tabs.

## Updating on Windows
Verify and run **MediaGrabSetup.exe**. In Chrome, click **Reload** at `chrome://extensions`; in Firefox, install `MediaGrab-firefox-1.5.1-signed.xpi`. Refresh open tabs.
