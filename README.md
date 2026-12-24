# MediaGrab

MediaGrab is a Chrome extension for saving images, video and audio on Windows x64.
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

## Save media

- Hold the hotkey and right-click the image or video. Select a download
  action or **More formats**. **Download thumbnail** looks for available cover artwork.
  The separate Instagram **Save current frame** option was tested with a
  sample video on a simulated page. Chrome can block frame capture.
- For a link, paste a public URL in the popup and click **Download**.
  Availability depends on the site and the media. The companion is required
  for pasted links, video, audio and video conversion.
- Use Settings to change the shortcut or download defaults. Images use
  Chrome downloads. If the companion saves outside Downloads, Chrome still
  saves images to its Downloads location.
- **Enable on all websites** is optional and off by default. Enabling it
  requests broad website access. Refresh existing tabs after changing it.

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
Links and errors can appear in the local companion log. Review logs for
private information before attaching them to an issue.

## What has been tested

- **YouTube** — live watch pages, search tiles and the Shorts player saved
  videos with audio and thumbnails. Home tiles were tested with mocks.
- **Reddit and X** — direct public video links were tested through the
  companion with audio. On-page gesture coverage used mocks.
- **Instagram** — a playing public Reel saved its cover. Post, carousel,
  popup and navigation checks used synthetic pages.
- **General mode** — sample W3C and W3Schools pages were tested with website
  permission pre-granted. The ordinary permission prompt remains unverified.

See the [coverage table](COVERAGE.md) for details. These checks do not
guarantee that a particular URL will work. Login prompts, site blocks,
DRM, missing audio or artwork, and browser restrictions can prevent saving.
Pinterest and Facebook are unsupported.

## Update or uninstall

Run setup again to update the installed folder. At `chrome://extensions`
click **Reload** on MediaGrab and refresh open tabs. If you loaded a folder manually,
update that folder separately.

To uninstall, close active downloads and remove **MediaGrab Companion**
under Windows **Settings → Apps → Installed apps**. Then open
`chrome://extensions` and click **Remove** on MediaGrab. Your downloaded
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
