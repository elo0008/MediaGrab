(() => {
  const VIDEO_ID_RE = /^[\w-]{11}$/;
  const ATTR = "data-mg-ytm-id";
  const NON_TRACK_PAGE_RE = /ALBUM|ARTIST|PLAYLIST|AUDIOBOOK|PODCAST_SHOW|PROFILE|USER_CHANNEL/i;
  const COLLECTION_PREFIX_RE = /^(?:MPRE|OLAK|VL|PL|RD|UC|FE|SP|FEmusic)/;
  const ITEM_SELECTOR = [
    "ytmusic-responsive-list-item-renderer",
    "ytmusic-two-row-item-renderer",
    "yt-lockup-view-model",
    "ytmusic-card-shelf-renderer",
  ].join(", ");

  function validId(value) {
    return typeof value === "string" && VIDEO_ID_RE.test(value) ? value : null;
  }

  function isBlockedBrowse(browse) {
    if (!browse || typeof browse !== "object") return false;
    const id = browse.browseId;
    if (typeof id === "string" && COLLECTION_PREFIX_RE.test(id)) return true;
    const pageType = browse.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
    if (typeof pageType === "string" && NON_TRACK_PAGE_RE.test(pageType)) return true;
    return false;
  }

  function isBlockedEndpoint(ep) {
    if (!ep || typeof ep !== "object") return false;
    if (ep.watchPlaylistEndpoint) return true;
    if (isBlockedBrowse(ep.browseEndpoint)) return true;
    const pid = ep.watchEndpoint?.playlistId;
    if (typeof pid === "string" && /^RD/.test(pid) && !ep.watchEndpoint?.videoId) return true;
    return false;
  }

  function watchIdFromEndpoint(ep) {
    if (!ep || typeof ep !== "object") return null;
    if (isBlockedEndpoint(ep)) return null;
    const id = validId(ep.watchEndpoint?.videoId);
    if (!id) return null;
    const musicType = ep.watchEndpoint?.watchEndpointSupportedMusicVideoConfig?.musicVideoType;
    if (typeof musicType === "string" && /PLAYLIST|ALBUM|ARTIST/i.test(musicType)) return null;
    return id;
  }

  // Extract a single track ID from a card/row data object without ever reading "menu" or nested "contents".
  function extractFromItemData(data, tag) {
    if (!data || typeof data !== "object") return null;

    if (tag === "ytmusic-card-shelf-renderer") {
      // Top result card: inspect only the card's own title, onTap, overlay play button and own buttons.
      const titleEp = data.title?.runs?.[0]?.navigationEndpoint;
      if (isBlockedEndpoint(data.onTap) || isBlockedEndpoint(titleEp)) return null;
      const onTapId = watchIdFromEndpoint(data.onTap);
      if (onTapId) return onTapId;
      const titleId = watchIdFromEndpoint(titleEp);
      if (titleId) return titleId;
      const playEp = data.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint;
      if (isBlockedEndpoint(playEp)) return null;
      const playId = watchIdFromEndpoint(playEp);
      if (playId) return playId;
      if (Array.isArray(data.buttons)) {
        for (const btn of data.buttons) {
          const ep = btn?.buttonRenderer?.navigationEndpoint;
          const btnId = watchIdFromEndpoint(ep);
          if (btnId) return btnId;
        }
      }
      return null;
    }

    if (tag === "yt-lockup-view-model") {
      const contentType = String(data.contentType || "");
      if (/ALBUM|ARTIST|PLAYLIST|MIX|COLLECTION|SHOW|CHANNEL/i.test(contentType)) return null;
      const contentId = data.contentId;
      if (typeof contentId === "string" && COLLECTION_PREFIX_RE.test(contentId)) return null;
      const onTapCmd = data.rendererContext?.commandContext?.onTap?.innertubeCommand;
      if (isBlockedEndpoint(onTapCmd)) return null;
      const onTapId = watchIdFromEndpoint(onTapCmd);
      if (onTapId) return onTapId;
      // Fallback: walk object skipping "menu" and "contents" for a safe watchEndpoint.
      return safeWalkWatchId(data, 0);
    }

    // ytmusic-responsive-list-item-renderer / ytmusic-two-row-item-renderer
    if (isBlockedEndpoint(data.navigationEndpoint)) return null;
    const overlayPlayEp = data.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint ||
      data.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint;
    if (isBlockedEndpoint(overlayPlayEp)) return null;

    // Check explicit browse/playlist titles or subtitles that mark a collection.
    const titleNav = data.title?.runs?.[0]?.navigationEndpoint ||
      data.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint;
    if (isBlockedEndpoint(titleNav)) return null;

    // Explicit playlistItemData.videoId is authoritative for song rows inside playlists/albums.
    const playlistItemId = validId(data.playlistItemData?.videoId);
    if (playlistItemId) return playlistItemId;

    const navId = watchIdFromEndpoint(data.navigationEndpoint);
    if (navId) return navId;

    const titleId = watchIdFromEndpoint(titleNav);
    if (titleId) return titleId;

    const overlayId = watchIdFromEndpoint(overlayPlayEp);
    if (overlayId) return overlayId;

    // Only allow generic data walk if we haven't already seen a collection marker.
    return safeWalkWatchId(data, 0);
  }

  function safeWalkWatchId(node, depth) {
    if (!node || typeof node !== "object" || depth > 8) return null;
    if (isBlockedEndpoint(node)) return null;
    const direct = watchIdFromEndpoint(node);
    if (direct) return direct;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const found = safeWalkWatchId(node[i], depth + 1);
        if (found) return found;
      }
      return null;
    }
    for (const key of Object.keys(node)) {
      // Never inspect menu data (can contain radio/mix tracks) or nested shelf contents.
      if (key === "menu" || key === "contents") continue;
      if (key === "browseEndpoint" && isBlockedBrowse(node[key])) continue;
      const found = safeWalkWatchId(node[key], depth + 1);
      if (found) return found;
    }
    return null;
  }

  function readItemId(el) {
    if (!el || !el.tagName) return null;
    const tag = el.tagName.toLowerCase();
    // Always read fresh from live element properties (components are recycled).
    const data = el.data || (tag === "yt-lockup-view-model" ? el.rawProps?.data : null);
    return extractFromItemData(data, tag);
  }

  function resolveAtPoint(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const stack = document.elementsFromPoint(x, y);
    for (const node of stack) {
      if (!node || !node.matches) continue;
      if (node.matches(ITEM_SELECTOR)) {
        const tag = node.tagName.toLowerCase();
        // If inside a card shelf, read its own ID only when not nested inside a child row/item.
        const id = readItemId(node);
        return { tag, id: validId(id) };
      }
    }
    return null;
  }

  window.addEventListener("mediagrab-ytm-resolve", event => {
    try {
      document.documentElement.removeAttribute(ATTR);
      const rawDetail = event?.detail;
      const coords = typeof rawDetail === "string" ? JSON.parse(rawDetail) : rawDetail;
      const x = coords?.x;
      const y = coords?.y;
      const result = resolveAtPoint(x, y);
      if (result?.id) {
        document.documentElement.setAttribute(ATTR, result.id);
      } else if (result?.tag) {
        // Explicit marker that a YTM item was matched with no valid single track ID (e.g. album/artist/playlist/mix).
        document.documentElement.setAttribute(ATTR, "NONE");
      }
    } catch {
      try { document.documentElement.removeAttribute(ATTR); } catch {}
    }
  });
})();
