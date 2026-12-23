(() => {
  function videoId(href) {
    if (!href) return;
    try {
      const u = new URL(href, location.href);
      if (u.hostname === "youtu.be") {
        const id = u.pathname.slice(1).split("/")[0];
        if (/^[\w-]{11}$/.test(id)) return id;
      }
      if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(u.hostname)) return;
      const id = u.pathname === "/watch" ? u.searchParams.get("v") :
        u.pathname.match(/^\/shorts\/([\w-]{11})(?:\/|$)/)?.[1];
      if (/^[\w-]{11}$/.test(id)) return id;
    } catch {}
  }

  function idFromNode(node) {
    if (!node || !(node instanceof Element)) return;
    if (node.matches?.("a[href]")) {
      const id = videoId(node.getAttribute("href")) || videoId(node.href);
      if (id) return id;
    }
    const closestLink = node.closest?.("a[href]");
    if (closestLink) {
      const id = videoId(closestLink.getAttribute("href")) || videoId(closestLink.href);
      if (id) return id;
    }
    for (const link of node.querySelectorAll?.('a[href*="/watch"], a[href*="/shorts/"], a[href*="youtu.be/"]') || []) {
      const id = videoId(link.getAttribute("href")) || videoId(link.href);
      if (id) return id;
    }
    for (const img of node.querySelectorAll?.("img[src]") || []) {
      const m = img.src.match(/^https:\/\/i\d*\.ytimg\.com\/vi(?:_webp)?\/([\w-]{11})\//);
      if (m) return m[1];
    }
    if (node.matches?.("img[src]")) {
      const m = node.src.match(/^https:\/\/i\d*\.ytimg\.com\/vi(?:_webp)?\/([\w-]{11})\//);
      if (m) return m[1];
    }
  }

  const TILE_SELECTOR = [
    "ytd-rich-item-renderer",
    "ytd-rich-grid-media",
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-playlist-panel-video-renderer",
    "yt-lockup-view-model",
    "ytm-shorts-lockup-view-model",
    "ytm-shorts-lockup-view-model-v2",
    "ytd-reel-item-renderer",
    "ytd-thumbnail",
    "yt-thumbnail-view-model",
    "yt-thumbnail-view-model-v2",
    "#thumbnail",
    ".ytp-videowall-still",
    'a[href*="/shorts/"]',
    'a[href*="/watch?"]',
  ].join(", ");

  const PREVIEW_SELECTOR = "ytd-video-preview, #video-preview, #inline-preview-player";

  installMediaMenu(event => {
    const path = event.composedPath();
    const underCursor = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      ? document.elementsFromPoint(event.clientX, event.clientY)
      : [];
    const nodes = [...path, ...underCursor.filter(n => !path.includes(n))];
    const find = selector => nodes.find(node => node instanceof Element && node.matches?.(selector));

    // Always check hover previews and tiles under the cursor first so a preview
    // or a sidebar tile never falls back to the main watch page video.
    let id;
    for (const node of nodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches?.(PREVIEW_SELECTOR) || node.matches?.(TILE_SELECTOR)) {
        id = idFromNode(node);
        if (id) break;
      }
    }

    const isTileOrPreview = Boolean(id);
    const shorts = !isTileOrPreview && find("ytd-reel-video-renderer, yt-shorts-video-renderer");
    const player = !isTileOrPreview && find("#movie_player, #shorts-player, #player-container");

    if (!id && shorts) {
      id = videoId(shorts.querySelector('a[href^="/shorts/"]')?.href);
      if (!id && shorts.hasAttribute("is-active")) id = videoId(location.href);
    }
    if (!id && player) id = videoId(location.href);
    if (!id) return;

    const current = player && !isTileOrPreview && (find("video") || player.querySelector("video"));
    const timestamp = current && Number.isFinite(current.currentTime) ? Math.floor(current.currentTime) : undefined;
    return {
      timestamp,
      type: "video",
      site: "youtube",
      url: "https://www.youtube.com/watch?v=" + id,
      thumbnail: videoArtwork("youtube", ["https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg"]),
    };
  });
})();
