# MediaGrab

MediaGrab is a Chrome and Firefox extension for saving images, video and audio on Windows x64 and Linux x86_64 (Beta).
Use the popup for a public link, or hold the backquote key (<kbd>&#96;</kbd>) and
right-click the media to see the available actions.

**Download only what you have the right to save.**

## Screenshots

| Popup | Settings |
| --- | --- |
| ![MediaGrab popup with an empty link box and a connected companion](docs/popup.png) | ![Dark settings with the default hotkey and general mode off](docs/settings.png) |

## Set up Chrome

**MediaGrabSetup.exe includes the extension.** It is the only file you need to install.

1. Get **MediaGrabSetup.exe** and **SHA256SUMS.txt** from the same trusted
   [release](https://github.com/elo0008/MediaGrab/releases). Check the
   installer's SHA-256 before running it. The installer is unsigned. Windows
   SmartScreen may warn that it is unrecognized. If unsure, cancel. Do not
   turn off SmartScreen.
2. Run setup as your Windows user with internet access. No administrator
   rights or separate Python installation are needed. Setup installs the
   extension and companion under `%LOCALAPPDATA%\MediaGrab\Companion`.
3. On **One more step in Chrome**, click **Copy chrome://extensions**.
   Click Chrome’s address bar and press **Ctrl + V**, then **Enter**. Turn on
   **Developer mode** at the top right.
4. Return to the guide and click **Copy extension folder path**. In Chrome
   click **Load unpacked**, paste into the **Folder** box and click **Select Folder**.
5. Click **Done**. To reopen the instructions later, search for
   **MediaGrab setup guide** in the Windows Start menu.

Pin MediaGrab in Chrome, open it and click **Check companion**.

**MediaGrab-source.zip** is for inspecting or building the project. If you
only want browser-based image and thumbnail downloads, you can extract it
to a permanent location and load its `media-grabber/extension` folder
through Chrome’s **Load unpacked** button. Choose **Skip for now** when asked
about setup.

## Set up Firefox (Windows x64)

MediaGrab supports **Firefox 140+ on Windows x64** (Manifest V3, add-on ID
`mediagrab@elo0008.github.io`) using the same local companion installed by
**MediaGrabSetup.exe**.

1. Install **MediaGrabSetup.exe** (verified against `SHA256SUMS.txt`). Setup
   registers the Firefox native messaging host at
   `HKCU\Software\Mozilla\NativeMessagingHosts\com.media_grabber.host`.
2. Install the **signed MediaGrab `.xpi`** from the same
   [release](https://github.com/elo0008/MediaGrab/releases) in Firefox and
   approve the install prompt.
3. Pin MediaGrab from Firefox’s Extensions toolbar button, open it and click
   **Check companion**.

**About Firefox’s data prompt:** Firefox shows **Browsing activity** and
**Website content** as required data permissions. This is because MediaGrab
sends the page/media URL and requested media details (such as format, quality,
trim range, and item number) to the local companion running on **this PC** over
native messaging, and the companion contacts the media site to download the
file. MediaGrab does not send your URLs or media to any MediaGrab server.

**Updates:** Self-hosted signed Firefox add-ons are not auto-updated by AMO.
When the popup shows **Update available**, download and install the newer
signed `.xpi` from GitHub Releases (and run the new setup if the companion
updated), then refresh open tabs.

## Set up Linux (x86_64, Beta)

> **Beta status:** Linux support (`x86_64`) has been tested only in an **Ubuntu 26.04 LTS VirtualBox VM**. **Ubuntu 24.04 LTS** and **real hardware** are currently untested. **Flatpak browsers** and **Snap Chromium** are unsupported. Please report any issues on [GitHub Issues](https://github.com/elo0008/MediaGrab/issues).

Supported browsers: **Chrome** (`.deb`), **Chromium** (`.deb`), and **Firefox** (`.deb` and Snap).

### Option 1: `.deb` package (recommended)
1. Download **mediagrab_1.6.0_amd64.deb** and **SHA256SUMS.txt** from the same [release](https://github.com/elo0008/MediaGrab/releases), verify the SHA-256, then double-click the `.deb` or run:
   ```bash
   sudo apt install ./mediagrab_1.6.0_amd64.deb
   ```
2. Follow the **MediaGrab Setup Guide** window (opens automatically on first install, or launch **MediaGrab Setup Guide** from your app menu):
   - **Chrome / Chromium (`.deb`):** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select `/usr/share/mediagrab/extension`.
   - **Firefox (`.deb` or Snap):** download the signed `MediaGrab-firefox-1.6.0-signed.xpi` from the same release and install it via `about:addons` → gear icon → **Install Add-on From File**.
3. Open MediaGrab and click **Check companion**. To uninstall later, run `sudo apt remove mediagrab` (your Downloads folder is unchanged).

### Option 2: Per-user `tar.gz` (no `sudo`)
1. Install prerequisites (`python3` 3.12+ required):
   ```bash
   sudo apt update && sudo apt install -y python3 curl unzip ffmpeg xdg-utils zenity
   ```
2. Download **MediaGrab-linux-x86_64-1.6.0.tar.gz** and **SHA256SUMS.txt**, verify the SHA-256, extract, and run `./install.sh`:
   ```bash
   tar -xzf MediaGrab-linux-x86_64-1.6.0.tar.gz
   cd MediaGrab-linux-x86_64-1.6.0
   ./install.sh
   ```
   `install.sh` installs into `~/.local/share/mediagrab` (downloading pinned `yt-dlp` and `Deno` with SHA-256 checks). You can delete the extracted folder afterwards.
3. Load `~/.local/share/mediagrab/extension` in Chrome/Chromium (`.deb`) or install the signed `.xpi` in Firefox (`.deb` or Snap), then click **Check companion**. To uninstall later, run `~/.local/share/mediagrab/uninstall.sh`.

*(If you switch from `tar.gz` to `.deb`, run `~/.local/share/mediagrab/uninstall.sh` so per-user manifests do not override the system ones.)*

## Save media

- Hold the hotkey and right-click the image or video. Select a download
  action or **More formats**. **Download thumbnail** looks for available cover artwork.
  On Instagram, the extension reads the page’s own responses, in memory, to find
  reel covers and **Instagram Stories** (photo and video, for the story currently
  on screen only, locked at click time so auto-advance cannot swap it); it makes
  no extra requests and does not read or store cookies, tokens, headers or messages,
  with no login workaround. Story videos use the best progressive file and are
  checked with FFprobe for an audio track. The separate Instagram **Save current
  frame** option was tested with a sample video on a simulated page. Chrome can
  block frame capture.
- For a link, paste a public URL in the popup and click **Download**.
  With the companion connected, MediaGrab probes the link's metadata (no
  download) to show the real available video qualities and audio options.
  If your default is video but the link is audio-only, it selects MP3
  automatically and notes the fallback. On `music.youtube.com`, both pasted
  links and the hotkey gesture on song rows, song cards, top-result cards, the
  bottom playback bar and the now-playing artwork/video default to MP3
  (downloading only the single track, never the playlist; albums, artists,
  playlists, mixes and ads are ignored). On older companions without probing, it shows
  **Update MediaGrab to use this** and falls back to the standard controls.
  Availability depends on the site and the media. The companion is required
  for pasted links, video, audio and video conversion.
- Use Settings to change the shortcut or download defaults. Images use
  Chrome downloads. If the companion saves outside Downloads, Chrome still
  saves images to its Downloads location.
- **Enable on all websites** is optional and off by default. Enabling it
  requests broad website access. Refresh existing tabs after changing it.
- **Trim editor** — choose **Trim & download** from the on-page menu or popup
  (video and audio only), or click the scissors icon on a companion-saved
  video or audio download card to edit a copy without changing the original
  (images, thumbnails, saved frames and ZIPs do not show the scissors icon). The editor opens
  in a new tab with real video/audio preview, timeline splitting, multi-range
  removal, a smooth background scrubbing preview, accurate FFmpeg export, and
  **Save this frame** (camera button beside play/pause or press **F**), which
  pauses playback and extracts a full-resolution PNG from the original source file
  (never overwriting existing files) with a Saved card offering **Open file** and
  **Show in folder**. The preview file is served strictly on this PC over `127.0.0.1`
  using a random port and token, and the temporary session folder is deleted when
  the editor tab closes (or on the next start).
- Use **Open in new tab** to view supported media or **Open thumbnail in new tab**
  to inspect a cover. Instagram Reels and some streams do not offer a playable
  viewer link. Signed media links can expire.
- The menu also offers **Copy image**, **Copy URL** and, where available,
  **Copy timestamped URL**. MediaGrab supports **multiple downloads** at once
  (up to 3 active simultaneously, with additional items queued in order).
  A summary row in the popup opens the **Downloads** queue view with per-item
  progress, **Cancel**, **Cancel all** (two-click confirm), **Retry**, **Clear
  finished**, and remove. Tabs that start a download show a compact bottom-right
  card that expands upward into the full queue list, shows whole-batch progress
  (`X of Y done`), auto-fades after 6 s when all items save (paused while
  hovered or expanded), and stays open with a close button when failures remain.
  Download cards and the editor Saved card fade out smoothly over 200 ms on
  dismissal or auto-hide (pausing while hovered and respecting reduced motion).
  Active and queued downloads survive popup closes; closing Chrome itself clears
  in-flight session state (completed files stay in history and on disk).
  Removing a history or queue entry leaves the saved file on disk.

## Save a gallery or carousel

1. Hold your hotkey and right-click an item in a Reddit gallery, Instagram
   carousel or multi-item X post. Choose **Download all** when the menu
   shows the expected count. If Instagram offers **Open post to download all**
   on a grid tile or popup, open the post and repeat the gesture there.
2. Leave the post open while MediaGrab collects the slides. Instagram may
   move through them to load items that are off screen. MediaGrab tries to
   return to the starting slide.
3. The ZIP contains numbered files in post order. If some items fail,
   check the missing numbers and choose **Retry** or **Save incomplete ZIP**.
   A partial ZIP keeps the original numbering. If nothing was saved, try
   the individual items instead.

Chrome can create an image-only ZIP without the companion. Install the
companion to include videos. It checks for both video and audio tracks, so
even intentionally silent clips can be listed as missing. The available
quality depends on the files the site exposes. The menu count can be
incomplete when the page has loaded only part of a post.

## What connects to the internet

Setup downloads the [Gyan FFmpeg 9.1 essentials ZIP](https://github.com/GyanD/codexffmpeg/releases/tag/9.1)
from GitHub (about 114 MiB). It verifies the [pinned SHA-256](packaging/tools.json)
before using Windows tar.exe to extract FFmpeg, FFprobe and their notices.
If the download or verification fails, check the connection and click
**Retry**. Setup needs internet access again on upgrade.

The local companion receives requests from Chrome via native messaging.
It includes a Python runtime, yt-dlp and Deno. It retrieves public media,
uses Deno for JavaScript when required, inspects tracks with FFprobe and
merges or converts them with FFmpeg. The extension also fetches images and
covers directly from media hosts. At most once a week, checking the
companion can also trigger a background check for a stable yt-dlp update
on GitHub. The updater checks the release hash before installing it.
At most once a day when the popup opens, the extension also checks
`https://api.github.com/repos/elo0008/MediaGrab/releases/latest` (with no
user data or new permissions) to show a dismissible **Update available**
link pointing to this repository’s releases page. It does not auto-download
or install updates.
Links and errors can appear in the local companion log. Review logs for
private information before attaching them to an issue.

## What has been tested

- **YouTube** — live watch pages, search tiles and the Shorts player saved
  videos with audio and thumbnails. Home tiles were tested with mocks.
- **YouTube Music** — verified live in Chrome across song rows, song cards,
  top-result cards, the bottom playback bar (maximized and minimized) and the
  now-playing artwork/video, defaulting to MP3 for single tracks only. Run the
  automated regression tests with `node tests/youtube-music.cjs`.
- **Reddit** — image and video gestures were tested live. Two saved gallery
  views each produced six ordered JPEGs using the original image links.
- **X** — image gestures worked on the timeline and multi-image posts, and
  video downloads worked live. GIFs and the full-screen photo viewer still
  need verification.
- **Instagram** — a live Reel supplied its cover. Live feed testing passed
  after the carousel fix. Replaying three captured feed positions confirmed
  that the collector selected slides 1, 2 and 3 in order. Mixed ZIP tests
  used simulated site responses and real video files with and without audio.
  Those tests do not verify every slide in a live mixed carousel.
- **General mode** — sample W3C and W3Schools pages were tested with website
  permission pre-granted. The ordinary permission prompt remains unverified.

See the [original 1.0.0 coverage table](COVERAGE.md) for earlier tests. These checks do not
guarantee that a particular URL will work. Login prompts, site blocks,
DRM, missing audio or artwork, and browser restrictions can prevent saving.
Pinterest and Facebook are unsupported.

## Update or uninstall

Run setup again to update the installed folder. In Chrome, go to
`chrome://extensions`, click **Reload** on MediaGrab and refresh open tabs.
In Firefox, install the new signed `.xpi` from GitHub Releases and refresh
open tabs. If you loaded a folder manually, update that folder separately.

To uninstall, close active downloads and remove **MediaGrab Companion**
under Windows **Settings → Apps → Installed apps**. Then remove MediaGrab at
`chrome://extensions` (Chrome) or `about:addons` (Firefox). Your downloaded
media stays in its save folder.

## Help and licensing

Use the flag button in the popup header or [Report a problem or request a site](https://github.com/elo0008/MediaGrab/issues)
· [Buy me a coffee](https://elo0008.github.io/MediaGrab/support/)
· [Build instructions](packaging/BUILD.md)

MediaGrab's own code uses the [MIT license](LICENSE). Inter uses its
[separate font license](extension/Inter-LICENSE.txt). See
[third-party notices](packaging/SOURCES.md) for the companion and
[FFmpeg download details](packaging/FFMPEG-STATUS.md) for the separately
downloaded tools.
