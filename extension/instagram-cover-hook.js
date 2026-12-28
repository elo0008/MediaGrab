(() => {
  const endpointRe = /^\/(?:graphql\/query\/?|api\/graphql\/?|api\/v1\/)/i;
  const codeRe = /^[\w-]{4,64}$/;
  const pkRe = /^\d{6,30}$/;
  const cdnRe = /^(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)$/;
  const buffer = new Map();
  const storyBuffer = new Map();
  const videoBuffer = new Map();

  function recordEntries(entries) {
    for (const { code, url } of entries) {
      if (buffer.size >= 500 && !buffer.has(code)) {
        buffer.delete(buffer.keys().next().value);
      }
      buffer.set(code, url);
    }
    try {
      window.postMessage({ source: "mediagrab-ig-covers", entries }, location.origin);
    } catch {}
  }

  function recordVideos(entries) {
    for (const entry of entries) {
      if (videoBuffer.size >= 500 && !videoBuffer.has(entry.code)) {
        videoBuffer.delete(videoBuffer.keys().next().value);
      }
      videoBuffer.set(entry.code, entry);
    }
    try {
      window.postMessage({ source: "mediagrab-ig-videos", entries }, location.origin);
    } catch {}
  }

  function recordStories(entries) {
    for (const entry of entries) {
      if (storyBuffer.size >= 500 && !storyBuffer.has(entry.pk)) {
        storyBuffer.delete(storyBuffer.keys().next().value);
      }
      storyBuffer.set(entry.pk, entry);
    }
    try {
      window.postMessage({ source: "mediagrab-ig-stories", entries }, location.origin);
    } catch {}
  }

  const STORY_PK_ATTR = "data-mg-ig-story-pk";

  function findActiveStoryMedia() {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const isMainRect = el => {
      const r = el.getBoundingClientRect();
      return r.width >= 200 && r.height >= 200 &&
        r.left <= cx && cx < r.right && r.top <= cy && cy < r.bottom;
    };
    const vids = [...document.querySelectorAll("video")].filter(isMainRect);
    if (vids.length === 1) return vids[0];
    if (vids.length > 1) return vids.find(v => !v.paused) || null;
    const imgs = [...document.querySelectorAll("img")].filter(el => {
      if (!isMainRect(el)) return false;
      const src = el.currentSrc || el.src || "";
      return !src.includes("profile_pic");
    });
    return imgs.length === 1 ? imgs[0] : null;
  }

  function readStoryPkFromFiber(el) {
    if (!el) return null;
    const found = new Set();
    let cur = el;
    for (let depth = 0; cur && depth < 22; cur = cur.parentElement, depth++) {
      const fKey = Object.keys(cur).find(k => k.startsWith("__reactFiber$") || k.startsWith("__reactProps$"));
      let node = fKey ? cur[fKey] : null;
      for (let step = 0; node && step < 16; step++) {
        const p = node.memoizedProps || node;
        if (p && typeof p === "object") {
          const mid = p.mediaId;
          if ((typeof mid === "string" || typeof mid === "number") && pkRe.test(String(mid))) {
            found.add(String(mid));
          }
          const mpk = p.media?.pk;
          if ((typeof mpk === "string" || typeof mpk === "number") && pkRe.test(String(mpk))) {
            found.add(String(mpk));
          }
        }
        node = node.return;
      }
      if (found.size) break;
    }
    // Only accept a single unambiguous pk (never guess if two disagree).
    return found.size === 1 ? [...found][0] : null;
  }

  window.addEventListener("mediagrab-ig-story-pk", () => {
    try {
      document.documentElement.removeAttribute(STORY_PK_ATTR);
      if (!/^\/stories\//.test(location.pathname)) return;
      const pk = readStoryPkFromFiber(findActiveStoryMedia());
      if (pk && pkRe.test(pk)) {
        document.documentElement.setAttribute(STORY_PK_ATTR, pk);
      }
    } catch {
      try { document.documentElement.removeAttribute(STORY_PK_ATTR); } catch {}
    }
  });

  // Replay buffered covers and stories once the isolated content script attaches its listener.
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (!event.data || typeof event.data !== "object" || event.data.source !== "mediagrab-ig-ready") return;
    if (buffer.size) {
      try {
        const entries = [...buffer.entries()].map(([code, url]) => ({ code, url }));
        window.postMessage({ source: "mediagrab-ig-covers", entries }, location.origin);
      } catch {}
    }
    if (storyBuffer.size) {
      try {
        window.postMessage({ source: "mediagrab-ig-stories", entries: [...storyBuffer.values()] }, location.origin);
      } catch {}
    }
    if (videoBuffer.size) {
      try {
        window.postMessage({ source: "mediagrab-ig-videos", entries: [...videoBuffer.values()] }, location.origin);
      } catch {}
    }
  });

  function validCdnUrl(raw, { rejectProfilePic = false, rejectManifest = false } = {}) {
    if (typeof raw !== "string" || !raw) return null;
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
      if (!cdnRe.test(u.hostname)) return null;
      if (rejectProfilePic && u.pathname.includes("profile_pic")) return null;
      if (rejectManifest && /\.mpd(?:$|\?)/i.test(u.pathname + u.search)) return null;
      return u.href;
    } catch {
      return null;
    }
  }

  function validCover(raw) {
    return validCdnUrl(raw, { rejectProfilePic: true });
  }

  function pickLargestImage(candidates) {
    if (!Array.isArray(candidates) || !candidates.length) return null;
    let bestUrl = null;
    let bestArea = -1;
    for (const c of candidates) {
      const url = validCover(c?.url);
      if (!url) continue;
      const area = (Number(c.width) || 0) * (Number(c.height) || 0);
      if (area >= bestArea) {
        bestArea = area;
        bestUrl = url;
      }
    }
    return bestUrl;
  }

  function pickProgressiveVideo(versions) {
    if (!Array.isArray(versions) || !versions.length) return null;
    let bestUrl = null;
    let bestArea = -1;
    for (const v of versions) {
      const url = validCdnUrl(v?.url, { rejectProfilePic: true, rejectManifest: true });
      if (!url) continue;
      const area = (Number(v.width) || 0) * (Number(v.height) || 0);
      if (area >= bestArea) {
        bestArea = area;
        bestUrl = url;
      }
    }
    return bestUrl;
  }

  function pickCover(node) {
    return pickLargestImage(node.image_versions2?.candidates) || validCover(node.display_uri);
  }

  function scanText(urlRaw, text) {
    if (typeof text !== "string" || text.length < 50) return;
    if (!text.includes("image_versions2") && !text.includes("display_uri") && !text.includes("video_versions")) return;
    let pathname = "";
    try { pathname = new URL(urlRaw, location.href).pathname; } catch { return; }
    if (!endpointRe.test(pathname)) return;

    const cleaned = text.startsWith("for (;;);") ? text.slice(9) : text;
    let data;
    try { data = JSON.parse(cleaned); } catch { return; }

    const entries = [];
    const seen = new Set();
    const storyEntries = [];
    const seenStories = new Set();
    const videoEntries = [];
    const seenVideos = new Set();

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 18) return;
      if (entries.length >= 120 && storyEntries.length >= 120 && videoEntries.length >= 120) return;

      // Reels / post covers & direct progressive video_versions
      if (typeof node.code === "string" && codeRe.test(node.code) &&
          (node.media_type === 2 || Array.isArray(node.video_versions))) {
        if (entries.length < 120 && !seen.has(node.code)) {
          const url = pickCover(node);
          if (url) {
            seen.add(node.code);
            entries.push({ code: node.code, url });
          }
        }
        if (videoEntries.length < 120 && !seenVideos.has(node.code) &&
            node.product_type !== "story" && !Array.isArray(node.carousel_media)) {
          const videoUrl = pickProgressiveVideo(node.video_versions);
          if (videoUrl) {
            seenVideos.add(node.code);
            videoEntries.push({
              code: node.code,
              videoUrl,
              hasAudio: node.has_audio === true,
            });
          }
        }
      }

      // Story items: product_type === "story" with numeric pk
      if (storyEntries.length < 120 && node.product_type === "story") {
        const pk = (typeof node.pk === "string" || typeof node.pk === "number") ? String(node.pk) : "";
        if (pkRe.test(pk) && !seenStories.has(pk)) {
          const videoUrl = pickProgressiveVideo(node.video_versions);
          const imageUrl = pickLargestImage(node.image_versions2?.candidates);
          if (videoUrl || imageUrl) {
            seenStories.add(pk);
            storyEntries.push({
              pk,
              kind: videoUrl ? "video" : "image",
              videoUrl: videoUrl || null,
              imageUrl: imageUrl || null,
              hasAudio: node.has_audio === true,
            });
          }
        }
      }

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i], depth + 1);
      } else {
        for (const k of Object.keys(node)) {
          walk(node[k], depth + 1);
        }
      }
    }

    try { walk(data, 0); } catch { return; }
    if (entries.length) recordEntries(entries);
    if (storyEntries.length) recordStories(storyEntries);
    if (videoEntries.length) recordVideos(videoEntries);
  }

  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function(...args) {
        const promise = origFetch.apply(this, args);
        try {
          const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
          const pathname = new URL(reqUrl, location.href).pathname;
          if (endpointRe.test(pathname)) {
            promise.then(res => {
              if (!res || !res.ok) return;
              res.clone().text().then(t => scanText(reqUrl, t)).catch(() => {});
            }).catch(() => {});
          }
        } catch {}
        return promise;
      };
    }

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      try { this.__mgUrl = typeof url === "string" ? url : String(url || ""); } catch {}
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function(...args) {
      try {
        const reqUrl = this.__mgUrl || "";
        const pathname = reqUrl ? new URL(reqUrl, location.href).pathname : "";
        if (endpointRe.test(pathname)) {
          this.addEventListener("load", () => {
            try {
              if (this.status >= 200 && this.status < 300 &&
                  (this.responseType === "" || this.responseType === "text")) {
                scanText(reqUrl, this.responseText);
              }
            } catch {}
          }, { once: true });
        }
      } catch {}
      return origSend.apply(this, args);
    };
  } catch {}
})();
