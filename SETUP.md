# MediaGrab for Chrome on Windows x64

## Load the extension

1. Extract the MediaGrab extension ZIP to a permanent folder. Keep the files there.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the **extension** directory containing
   manifest.json. Its ID should be `fiobiginnlmmgbnijjdimhnocnhmehff`.
4. Pin MediaGrab from Chrome's Extensions menu and open it. If replacing
   files in an existing unpacked folder, click **Reload** and refresh open tabs.

## Optional companion

Choose **Skip for now** to save images and thumbnails with Chrome alone.
For video, audio and pasted media links, run **MediaGrabSetup.exe** once as
your Windows user. It installs into `%LOCALAPPDATA%\MediaGrab\Companion`
and registers the native host for this extension. You do not need administrator
rights, Python or any command-line setup.

Windows SmartScreen may show “Windows protected your PC” because this build
is unsigned and has no established reputation. Check the source and compare
the file's SHA-256 with a trusted copy of the release hash. If unsure, cancel.
Only if verified and permitted by your device policy, choose **More info**
and **Run anyway**. Do not disable SmartScreen.

Open MediaGrab and click **Check companion**. The companion uses yt-dlp to
retrieve media, Deno for JavaScript, FFprobe to inspect streams and FFmpeg
to merge or convert them. Companion checks can start a background check for
a stable yt-dlp release at most once per week. No account is needed for setup.

On supported media, hold your configured hotkey (backquote by default) and
right-click. Choose a download action. To remove the companion, close active
downloads and uninstall **MediaGrab Companion** in Windows Settings → Apps
→ Installed apps. Your downloaded media stays in its save folder. Remove
the Chrome extension separately at `chrome://extensions`.
