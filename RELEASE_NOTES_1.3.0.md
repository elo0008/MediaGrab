# MediaGrab v1.3.0

## What's new

### Instagram Stories
- Hold your hotkey and right-click on an Instagram Story (photo or video) to download **the story currently on screen**.
- Story details are locked at click time so auto-advance cannot swap the item.
- Stories are read passively, in memory, from what the open Instagram page already loads — **no extra requests, no cookies, and no login workaround**.
- Story videos use the best progressive file (never DASH) and are verified with FFprobe for an audio track before saving. Photos save at the largest available resolution.
- When a story URL does not include an item ID (`/stories/<user>/`), MediaGrab matches the active visible media element's React metadata and refuses to guess if ambiguous.

### Save a frame from the editor
- Added a **camera icon button** beside the play/pause and time controls (tooltip **"Save this frame"**, shortcut **F**, also listed in the **?** shortcuts tooltip).
- Pauses playback and extracts a **full-resolution PNG** from the **original source file** via FFmpeg (never the preview or scrub copy), including accurate first and last frames.
- Names the file after the video plus its timestamp, never overwrites existing files, saves to your download folder, and adds it to history.
- Hidden for audio-only files and disabled while saving.
- Uses the original **Saved** download card component with **Open file** and **Show in folder** (no scissors) without moving or blocking editor controls.

### Smooth card fade-out
- On-page Saved/error cards, the on-page queue card, queue rows, and the editor Saved confirmation card now fade out smoothly over **200 ms** before removal.
- Hovering pauses auto-hide and cancels an in-progress fade; receiving new content restores full visibility immediately.
- Faded cards do not block clicks (`pointer-events: none`) and respect reduced-motion preferences.

## Updating
1. Download and run the new **MediaGrabSetup.exe** (verify against **SHA256SUMS.txt**).
2. Click **Reload** on MediaGrab in `chrome://extensions`.
3. Refresh open browser tabs.

## Checksums
See `SHA256SUMS.txt` attached to this release.
