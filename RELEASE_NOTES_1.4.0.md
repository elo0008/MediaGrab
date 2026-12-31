# MediaGrab v1.4.0

Firefox support on **Windows x64** (Firefox 140+). Chrome behaviour and visuals are unchanged.

## What's new
- **Firefox support (Windows x64, Firefox 140+):**
  - Signed self-distributed `.xpi` add-on (`mediagrab@elo0008.github.io`) sharing the same local companion as Chrome.
  - Works with YouTube, YouTube Music (song rows, tiles, and bottom player bar), Instagram (images, Reels, Stories, carousel ZIPs), Reddit (images and galleries), X, the trim editor, Save frame, and Copy image.
  - Uses `blob:` URLs for Firefox downloads (so images and browser-side ZIPs save cleanly), `browser.clipboard.setImageData` for image copying, Xray-safe messaging on YouTube Music, and `moz-extension://` CORS on the local trim editor server.
  - Clear Firefox-specific labels, setup instructions, and real error messages.
  - Redesigned **Setup Guide** window with dark and light themes (saved preference), a **Chrome / Firefox** switcher, clickable step completion badges, copy buttons with feedback, and a direct button to open the Firefox releases page. `MediaGrabSetup.exe` registers the Firefox native messaging host alongside Chrome's and cleans up the saved theme preference on uninstall.
- **Data permission disclosure (Firefox):**
  - Declares **Browsing activity** and **Website content** because MediaGrab sends the page/media URL and download options to the companion on this PC, which contacts the media site to download. Nothing is sent to a MediaGrab server.

## Updating
1. Verify and run the new **MediaGrabSetup.exe**.
2. **Chrome:** click **Reload** on MediaGrab at `chrome://extensions` and refresh open tabs.
3. **Firefox:** install the new signed `.xpi` from GitHub Releases and refresh open tabs.
   *(Self-hosted signed add-ons are updated manually unless an `update_url` is configured.)*
