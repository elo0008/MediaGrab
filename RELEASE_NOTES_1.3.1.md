# MediaGrab v1.3.1

## Fixes and improvements

### Instagram reels download and trim
- Reels opened from the home feed, Reels tab, profile, post popups, and search/explore now download and open in the trim editor directly from the video data the open page already loads, with audio checked automatically.
- Improved reel detection so equal-size paused videos on the same page no longer prevent the active playing reel from being recognized.

### Reddit gallery progress card
- Clicking **Download all** on a Reddit gallery (or any stepped carousel) now shows slide collection directly inside the download queue card instead of the old separate toast, with a working **Cancel** button and **Retry** on failure.

### Expanded queue panel
- Removed the extra outer background panel that appeared behind the expanded download queue list and compact card. Only the inner list panel and the separate compact card below it are shown.

### Long carousel collection
- The 25-second collection limit now resets each time a slide is collected, so longer carousels are no longer cut off while still making progress.

## Updating
1. Download and run the new **MediaGrabSetup.exe** (verify against **SHA256SUMS.txt**).
2. Click **Reload** on MediaGrab in `chrome://extensions`.
3. Refresh open browser tabs.

## Checksums
See `SHA256SUMS.txt` attached to this release.
