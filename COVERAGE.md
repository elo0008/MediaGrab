# MediaGrab 1.0.0 coverage

| Surface | Still image | Video with audio | Thumbnail |
| --- | --- | --- | --- |
| YouTube watch | N/A | Passed live | Passed live |
| YouTube home tiles | N/A | Tested with mocks only | Tested with mocks only |
| YouTube search tiles | N/A | Passed live | Passed live |
| YouTube Shorts player | N/A | Passed live | Passed live |
| Instagram Reel | N/A | Tested with mocks only | Passed live |
| Instagram post | Tested with mocks only | Tested with mocks only | Tested with mocks only |
| Instagram popup | Tested with mocks only | Tested with mocks only | Tested with mocks only |
| Instagram carousel | Tested with mocks only | Tested with mocks only | Tested with mocks only |
| Reddit | Tested with mocks only | Tested with mocks only | Tested with mocks only |
| X | Tested with mocks only | Tested with mocks only | Tested with mocks only |
| General mode | Passed live* | Passed live* | Passed live* |

These results cover the gesture in unpacked Chromium. Live video checks used
FFprobe to confirm video and audio streams. They do not rate audio quality.
Live thumbnail checks verified browser saves, not exhaustive quality across all
CDN variants. N/A means that this video surface has no separate still-image
action. Its artwork is tested in the thumbnail column.

A playing public Instagram Reel with no poster saved a 720×1280 cover.
Navigation between Reels, a reused popup, the second video slide and
the separate Save current frame action were tested on synthetic pages.
The frame test used a real decoded video and saved a PNG.

The signed-out YouTube home page had no tiles. Instagram required signup for the profile popup,
Reddit presented a human verification challenge and X failed to load.
Local fixtures tested the actual menu actions with synthetic artwork and a
mock native port, including the second Instagram slide. They cannot verify
live media availability, extraction or audio. Direct native downloads are
a separate check and do not qualify a site gesture as passed live.

*General mode used live W3C and W3Schools pages with access granted in the
test manifest. The regular optional-permission prompt was not verified.
