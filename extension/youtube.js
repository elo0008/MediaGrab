(() => {
  const isMusic = location.hostname === "music.youtube.com";

  function videoId(href) {
    if (!href) return;
    try {
      const u = new URL(href, location.href);
      if (u.hostname === "youtu.be") {
        const id = u.pathname.slice(1).split("/")[0];
        if (/^[\w-]{11}$/.test(id)) return id;
      }
      if (!["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"].includes(u.hostname)) return;
      const id = u.pathname === "/watch" ? u.searchParams.get("v") :
        u.pathname.match(/^\/shorts\/([\w-]{11})(?:\/|$)/)?.[1];
      if (/^[\w-]{11}$/.test(id)) return id;
    } catch {}
  }

  function queryDeep(root, selector) {
    const out = [];
    if (!root) return out;
    if (root.querySelectorAll) out.push(...root.querySelectorAll(selector));
    if (root.shadowRoot?.querySelectorAll) out.push(...root.shadowRoot.querySelectorAll(selector));
    return out;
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
    for (const link of queryDeep(node, 'a[href*="/watch"], a[href*="/shorts/"], a[href*="youtu.be/"]')) {
      const id = videoId(link.getAttribute("href")) || videoId(link.href);
      if (id) return id;
    }
    for (const img of queryDeep(node, "img[src]")) {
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
    "ytmusic-responsive-list-item-renderer",
    "ytmusic-two-row-item-renderer",
    "ytmusic-card-shelf-renderer",
    "ytmusic-playlist-panel-video-renderer",
    "ytmusic-player-queue-item",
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
  const PLAYER_BAR_SELECTOR = "ytmusic-player-bar";
  const MUSIC_PLAYER_SELECTOR = "ytmusic-player, #movie_player, #player-container";

  function currentMusicTrackId() {
    const moviePlayer = document.querySelector("#movie_player");
    if (moviePlayer) {
      // Never offer a download during an active ad ("ad-created" remains on normal tracks).
      if (moviePlayer.classList?.contains("ad-showing") || moviePlayer.classList?.contains("ad-interrupting")) {
        return null;
      }
      const titleLink = moviePlayer.querySelector('a.ytp-title-link[href*="/watch"], a[href*="/watch"]');
      const liveId = videoId(titleLink?.getAttribute?.("href")) || videoId(titleLink?.href);
      if (liveId) return liveId;
    }
    const ytmPlayer = document.querySelector("ytmusic-player");
    if (ytmPlayer) {
      const ytmLink = ytmPlayer.querySelector('a[href*="/watch"]');
      const ytmId = videoId(ytmLink?.getAttribute?.("href")) || videoId(ytmLink?.href);
      if (ytmId) return ytmId;
    }
    return videoId(location.href) || null;
  }

  function musicTrackResult(id) {
    return {
      type: "video",
      site: "youtube",
      url: "https://www.youtube.com/watch?v=" + id,
      format: "mp3",
      height: 0,
      defaultFormat: "mp3",
      downloadLabel: "Download MP3",
      thumbnail: videoArtwork("youtube", ["https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg"]),
    };
  }

  const YTM_ITEM_SELECTOR = [
    "ytmusic-responsive-list-item-renderer",
    "ytmusic-two-row-item-renderer",
    "yt-lockup-view-model",
    "ytmusic-card-shelf-renderer",
  ].join(", ");
  const YTM_ID_ATTR = "data-mg-ytm-id";

  function resolveYtmItemDataId(event) {
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return { handled: false, id: null };
    try {
      document.documentElement.removeAttribute(YTM_ID_ATTR);
      const isFf = globalThis.chrome?.runtime?.getURL?.("").startsWith("moz-extension:");
      window.dispatchEvent(new CustomEvent("mediagrab-ytm-resolve", {
        detail: isFf
          ? JSON.stringify({ x: event.clientX, y: event.clientY })
          : { x: event.clientX, y: event.clientY },
      }));
      const raw = document.documentElement.getAttribute(YTM_ID_ATTR);
      document.documentElement.removeAttribute(YTM_ID_ATTR);
      if (raw === "NONE") return { handled: true, id: null };
      if (typeof raw === "string" && /^[\w-]{11}$/.test(raw)) return { handled: true, id: raw };
      return { handled: false, id: null };
    } catch {
      try { document.documentElement.removeAttribute(YTM_ID_ATTR); } catch {}
      return { handled: false, id: null };
    }
  }

  function cardShelfOwnId(card) {
    if (!card || !card.querySelectorAll) return null;
    for (const link of card.querySelectorAll('a[href*="/watch"], a[href*="youtu.be/"]')) {
      // Never borrow a nested row/item link inside the card shelf.
      const nested = link.closest?.("ytmusic-responsive-list-item-renderer, ytmusic-two-row-item-renderer");
      if (nested && nested !== card) continue;
      const id = videoId(link.getAttribute?.("href")) || videoId(link.href);
      if (id) return id;
    }
    return null;
  }

  installMediaMenu(event => {
    const path = event.composedPath();
    const underCursor = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      ? document.elementsFromPoint(event.clientX, event.clientY)
      : [];
    const nodes = [...path, ...underCursor.filter(n => !path.includes(n))];
    const find = selector => nodes.find(node => node instanceof Element && node.matches?.(selector));

    // On YouTube Music, read the live current track from #movie_player / ytmusic-player
    // (never stale location.href or shelf links) for both the bottom bar and now-playing view.
    if (isMusic && (find(PLAYER_BAR_SELECTOR) || find(MUSIC_PLAYER_SELECTOR))) {
      const currentId = currentMusicTrackId();
      if (!currentId) return;
      return musicTrackResult(currentId);
    }

    // On YouTube Music song rows, cards and top-result card shelf, ask the MAIN-world
    // helper synchronously for the current live element's track ID (never cached).
    if (isMusic) {
      const ytmItem = find(YTM_ITEM_SELECTOR);
      if (ytmItem) {
        const resolved = resolveYtmItemDataId(event);
        if (resolved.id) return musicTrackResult(resolved.id);
        if (resolved.handled) return;
        const tag = ytmItem.tagName?.toLowerCase?.();
        const fallbackId = tag === "ytmusic-card-shelf-renderer" ? cardShelfOwnId(ytmItem) : idFromNode(ytmItem);
        if (fallbackId) return musicTrackResult(fallbackId);
        return;
      }
    }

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
    const item = {
      timestamp,
      type: "video",
      site: "youtube",
      url: "https://www.youtube.com/watch?v=" + id,
      thumbnail: videoArtwork("youtube", ["https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg"]),
    };
    if (isMusic) {
      item.format = "mp3";
      item.height = 0;
      item.defaultFormat = "mp3";
      item.downloadLabel = "Download MP3";
    }
    return item;
  });
})();
