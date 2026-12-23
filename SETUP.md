# MediaGrab for Chrome on Windows x64

## Install with MediaGrabSetup.exe

1. Verify the installer against SHA256SUMS.txt from a trusted release. Run
   MediaGrabSetup.exe as your Windows user. No administrator rights, Python
   installation or command line are needed.
2. Stay online. Setup downloads Gyan’s pinned FFmpeg 9.1 essentials ZIP
   (about 114 MiB) from GitHub, checks its SHA-256 and uses Windows tar.exe
   to extract FFmpeg, FFprobe and their notices. If setup fails, check
   your connection and free disk space, then click **Retry**.
3. On **One more step in Chrome**, click **Copy chrome://extensions**.
   Click Chrome’s address bar and press **Ctrl + V**, then **Enter**. Turn on
   **Developer mode** at the top right.
4. Return to the guide and click **Copy extension folder path**. In Chrome
   click **Load unpacked**, paste into the **Folder** box and click **Select Folder**.
5. Click **Done**. To reopen the instructions later, search for
   **MediaGrab setup guide** in the Windows Start menu.

Pin MediaGrab in Chrome, open it and click **Check companion**.
The extension ID is `fiobiginnlmmgbnijjdimhnocnhmehff`.

The unsigned installer may trigger Windows SmartScreen. Only continue if you
trust the source and have checked the file. If unsure, cancel. Do not disable
SmartScreen.

## Extension only

Extract MediaGrab-extension.zip to a permanent folder. Open `chrome://extensions`,
turn on **Developer mode**, click **Load unpacked** and select the extracted
**extension** folder. Choose **Skip for now** for browser-only images and
available thumbnails. The companion is needed for video, audio and pasted links.
It uses yt-dlp, Deno, FFmpeg and FFprobe. A companion check can start a background
check for a stable yt-dlp release at most once a week.

## Use, update and remove

Hold your configured hotkey (backquote by default) and right-click supported
media. Choose a download action. Download only what you have the right to save.

For upgrades, close active downloads and run setup again. It keeps the same
folder. Click **Reload** on MediaGrab at `chrome://extensions` and refresh tabs.
If you previously loaded a standalone ZIP, Chrome still uses that directory.
Update those files in place or load the installed folder instead.

To uninstall, remove **MediaGrab Companion** from Windows Settings → Apps →
Installed apps. At `chrome://extensions`, click **Remove** on MediaGrab.
Saved downloads stay in their original folder.
