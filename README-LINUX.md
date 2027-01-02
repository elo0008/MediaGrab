# MediaGrab for Linux (`x86_64`)

Supported targets: **Ubuntu 26.04 LTS** (primary) and **Ubuntu 24.04 LTS** (`x86_64`).

## Supported browsers
- **Google Chrome** (`.deb`)
- **Chromium** (`.deb`)
- **Firefox** (`.deb` and **Snap**)

> **Unsupported:** **Flatpak browsers** and **Snap Chromium** are unsupported because their sandboxes block standard per-user native messaging host execution.

## Prerequisites
```bash
sudo apt update && sudo apt install -y python3 curl unzip ffmpeg xdg-utils zenity
```
- **Python 3.12+** is required.
- `ffmpeg` / `ffprobe` are required for merging, converting, trimming, and saving frames.
- `xdg-utils` enables **Open file** and folder fallback.
- `zenity` (or `kdialog`) enables **Browse** in Settings.

## Install (no `sudo`)
```bash
tar -xzf MediaGrab-linux-x86_64-1.5.0.tar.gz
cd MediaGrab-linux-x86_64-1.5.0
./install.sh
```

`install.sh` installs everything into `~/.local/share/mediagrab` (including pinned `yt-dlp` and `Deno` verified by SHA-256), registers Chrome, Chromium, Firefox, and Firefox Snap native messaging manifests, and prints the extension folder path. **You can delete the extracted folder afterwards.**

- **Chrome / Chromium (`.deb`):** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select:
  ```text
  ~/.local/share/mediagrab/extension
  ```
- **Firefox (`.deb` or Snap):** install the signed MediaGrab `.xpi` from GitHub Releases and approve the install prompt.
- Click the MediaGrab icon and choose **Check companion**.

## Upgrade
Extract the newer tarball and run `./install.sh` again. It replaces the companion files and unpacked extension cleanly while keeping your Downloads and `host.log` intact. Then click **Reload** in `chrome://extensions` (or install the newer signed `.xpi` in Firefox) and refresh open tabs.

## Uninstall
```bash
~/.local/share/mediagrab/uninstall.sh
```
This removes only MediaGrab's native messaging manifests and `~/.local/share/mediagrab`. Your Downloads folder is never touched. Remove MediaGrab from `chrome://extensions` or `about:addons` to finish.
