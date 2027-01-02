# MediaGrab v1.5.0

Adds **Linux (`x86_64`) support (Beta)** alongside Windows x64.

## What's new
- **Linux (`x86_64`, Beta) — `MediaGrab-linux-x86_64-1.5.0.tar.gz`:**
  - Per-user installer (`./install.sh`, no `sudo`) that installs into `~/.local/share/mediagrab` so the extracted folder can be deleted afterwards, verifies pinned `yt-dlp` (`2026.12.12`) and `Deno` (`v2.9.10`) by SHA-256, checks `python3` (`3.12+`) and system `ffmpeg`/`ffprobe`, and registers native messaging for **Chrome (`.deb`)**, **Chromium (`.deb`)**, **Firefox (`.deb`)**, and **Firefox Snap**.
  - Re-running `./install.sh` upgrades cleanly while preserving your Downloads and `host.log`.
  - `./uninstall.sh` (`~/.local/share/mediagrab/uninstall.sh`) removes only MediaGrab's manifests and install directory without touching Downloads.
  - Companion feature parity on Linux: **Downloads** (`xdg-user-dir DOWNLOAD`), **Open file** (`xdg-open`), **Show in folder** (`org.freedesktop.FileManager1.ShowItems` with `xdg-open` fallback), **Browse** folder picker (`zenity` / `kdialog`), export **Cancel** (kills full `ffmpeg` process group), zombie PID cleanup, Linux `yt-dlp` update probe, and safe filename checks (`_is_reserved_name`).
  - OS-correct extension text via `runtime.getPlatformInfo` (no Windows / `.exe` wording on Linux; Windows wording and behaviour are unchanged).
- **Windows x64:** Updated to `1.5.0` with no functional changes from `1.4.0`.

## Linux Beta notice & limitations
- **Testing scope:** Tested only in an **Ubuntu 26.04 LTS VirtualBox VM** (`x86_64`). **Ubuntu 24.04 LTS** and **real hardware** are **untested**.
- **Unsupported:** **Flatpak browsers** and **Snap Chromium** are unsupported due to sandbox restrictions around native messaging hosts.
- **Feedback:** If you hit any issue on Linux, please report it on [GitHub Issues](https://github.com/elo0008/MediaGrab/issues).

## Linux install steps
1. Install prerequisites:
   ```bash
   sudo apt update && sudo apt install -y python3 curl unzip ffmpeg xdg-utils zenity
   ```
   *(Python 3.12 or newer is required.)*
2. Verify `MediaGrab-linux-x86_64-1.5.0.tar.gz` against `SHA256SUMS.txt`, extract it, and run `./install.sh` (no `sudo`):
   ```bash
   tar -xzf MediaGrab-linux-x86_64-1.5.0.tar.gz
   cd MediaGrab-linux-x86_64-1.5.0
   ./install.sh
   ```
3. **Chrome / Chromium (`.deb`):** open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `~/.local/share/mediagrab/extension`.
4. **Firefox (`.deb` or Snap):** install `MediaGrab-firefox-1.5.0-signed.xpi` from this release.
5. Open MediaGrab and click **Check companion**.

## Updating on Windows
Verify and run **MediaGrabSetup.exe**. In Chrome, click **Reload** at `chrome://extensions`; in Firefox, install `MediaGrab-firefox-1.5.0-signed.xpi`. Refresh open tabs.
