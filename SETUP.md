# MediaGrab for Chrome and Firefox on Windows x64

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
The Chrome extension ID is `fiobiginnlmmgbnijjdimhnocnhmehff`.

## Load in Firefox

1. After running **MediaGrabSetup.exe**, switch the setup guide to **Firefox**.
2. Click **Copy about:debugging**, paste `about:debugging#/runtime/this-firefox`
   into Firefox’s address bar and press **Enter**.
3. Click **Load Temporary Add-on…** and choose
   `%LOCALAPPDATA%\MediaGrab\Companion\extension-firefox\manifest.json`
   (or `MediaGrab-firefox.xpi`).
4. Pin MediaGrab in Firefox’s Extensions menu, open it and click **Check companion**.
   The Firefox add-on ID is `mediagrab@elo0008.github.io` (requires Firefox 140+).

Release builds of Firefox unload temporary add-ons when the browser restarts.
Permanent installation in standard release Firefox requires signing the `.xpi`
through Mozilla Add-ons (AMO).

The unsigned installer may trigger Windows SmartScreen. Only continue if you
trust the source and have checked the file. If unsure, cancel. Do not disable
SmartScreen.

## Optional browser-only setup

The Windows installer includes both Chrome and Firefox extensions. To use just
the browser features without running setup, extract MediaGrab-source.zip to a
permanent folder:

- **Chrome:** Open `chrome://extensions`, turn on **Developer mode**, click
  **Load unpacked** and select `media-grabber/extension`.
- **Firefox:** Run `python packaging/build_firefox.py`, open
  `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and
  select `packaging/output/firefox/manifest.json` (or the generated `.xpi`).

Choose **Skip for now**. Video, audio and pasted links require the local tools
installed by MediaGrabSetup.exe.

## Use, update and remove

Hold your configured hotkey (backquote by default) and right-click supported
media. Choose a download action. Download only what you have the right to save.

For upgrades, close active downloads and run setup again. It keeps the same
folder. Click **Reload** on MediaGrab at `chrome://extensions` or
`about:debugging#/runtime/this-firefox` and refresh tabs.
If you previously loaded a folder manually, your browser still uses that directory.
Update those files in place or load the installed folder instead.

To uninstall, remove **MediaGrab Companion** from Windows Settings → Apps →
Installed apps. Remove MediaGrab from `chrome://extensions` (Chrome) or
`about:addons` (Firefox).
Saved downloads stay in their original folder.
