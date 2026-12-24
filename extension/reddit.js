(() => {
  const players = "video, shreddit-player, shreddit-player-2";
  function parent(node) {
    return node.assignedSlot || node.parentElement || node.getRootNode().host;
  }

  function imageInfo(img) {
    if (!(img instanceof HTMLImageElement)) return;
    const src = img.currentSrc || img.src;
    if (!/^https:\/\/(?:i|preview|cf\.preview)\.redd\.it\//i.test(src)) return;
    if (img.matches('.post-background-image-filter, [role="presentation"]') ||
        !img.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    let title;
    for (let node = img; node; node = parent(node)) {
      if (node.matches(players)) return;
      if (node.matches("shreddit-avatar, faceplate-avatar, shreddit-emoji, [aria-hidden=true]") ||
          /avatar|emoji|(?:^|[\s_-])icon(?:$|[\s_-])/i.test(
            [node.className, node.slot, node.getAttribute("alt")].join(" "))) return;
      if (node.matches("shreddit-post, article, .thing")) {
        title = node.getAttribute("post-title") ||
          node.querySelector('[slot="title"], h1, h2, a.title')?.textContent;
        break;
      }
    }
    const rect = img.getBoundingClientRect();
    if (Math.max(rect.width, rect.height) < 72) return;
    return { type: "image", url: src, title: title?.trim() || img.alt || "Reddit image" };
  }

  function mediaAt(event) {
    const path = event.composedPath();
    const direct = path.find(node => node.matches?.(players));
    if (direct) return direct;
    const image = path.find(node => node instanceof HTMLImageElement);
    if (image && imageInfo(image)) return image;
    if (image && !image.matches('.post-background-image-filter, [role="presentation"]')) return;

    // A sibling overlay can intercept the click. Walk the hit stack in paint order.
    const post = path.find(node => node.matches?.("shreddit-post"));
    const seen = new Set();
    function hit(root) {
      if (seen.has(root)) return;
      seen.add(root);
      for (const node of root.elementsFromPoint(event.clientX, event.clientY)) {
        if (node.shadowRoot) {
          const child = hit(node.shadowRoot);
          if (child) return child;
        }
        if (node.matches(players) || imageInfo(node)) return node;
      }
    }
    const player = hit(document);
    if (!post) return player;
    for (let node = player; node; node = parent(node)) {
      if (node === post) return player;
    }
    // Pointer-events:none can hide the media from elementsFromPoint.
    return [...post.querySelectorAll(players + ", img")].find(node => {
      const box = node.getBoundingClientRect();
      return node.closest("shreddit-post") === post && node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        (node.matches(players) || imageInfo(node)) &&
        box.left <= event.clientX && event.clientX < box.right &&
        box.top <= event.clientY && event.clientY < box.bottom;
    });
  }

  function mediaLink(value) {
    if (!value) return;
    try {
      const url = new URL(value, location.href);
      const id = url.pathname.split("/")[1];
      if (["v.redd.it", "packaged-media.redd.it"].includes(url.hostname) &&
          ["https:", "http:"].includes(url.protocol) && id && /^[a-z0-9]+$/i.test(id)) {
        return "https://v.redd.it/" + id;
      }
    } catch {
      // A player attribute may contain serialized metadata instead of a URL.
    }
  }

  function videoLink(player, boundary) {
    for (let node = player; node && node !== boundary; node = parent(node)) {
      if (!node.matches(players + ", shreddit-post, [data-url]")) continue;
      // In the live player, the controls and video are shadow-root siblings.
      const controls = node.shadowRoot?.querySelector("shreddit-media-ui");
      if (controls) {
        const link = mediaLink(controls.getAttribute("preview")) ||
          mediaLink(controls.getAttribute("caption-url"));
        if (link) return link;
      }
      const src = mediaLink(node.currentSrc) || mediaLink(node.src);
      if (src) return src;
      for (const attr of ["src", "content-href", "data-url", "permalink", "preview", "poster"]) {
        const link = mediaLink(node.getAttribute(attr));
        if (link) return link;
      }
      const metadata = node.getAttribute("packaged-media-json");
      if (metadata) {
        const urls = metadata.replaceAll("\\/", "/").match(/https?:\/\/v\.redd\.it\/[a-z0-9]+/gi);
        const ids = new Set(urls?.map(mediaLink));
        if (ids.size === 1) return [...ids][0];
      }
      if (node.matches("shreddit-post")) break;
      for (const root of [node, node.shadowRoot]) {
        if (!root) continue;
        for (const child of root.querySelectorAll("source, video")) {
          const link = mediaLink(child.src);
          if (link) return link;
        }
      }
    }
  }

  // The download host needs the base ID. Chrome needs the entire signed file URL.
  function playbackLink(player, base) {
    const candidates = new Set();
    function add(value) {
      if (!value || !base || mediaLink(value) !== base) return;
      const url = new URL(value, location.href);
      if (url.protocol === "https:" && /\.mp4$/i.test(url.pathname)) candidates.add(url.href);
    }
    for (let node = player; node; node = parent(node)) {
      if (node.matches("shreddit-post")) break;
      if (!node.matches(players)) continue;
      add(node.currentSrc);
      add(node.src);
      for (const root of [node.shadowRoot, node]) {
        for (const source of root?.querySelectorAll("video, source") || []) {
          add(source.currentSrc);
          add(source.src);
        }
      }
      const data = node.getAttribute("packaged-media-json");
      if (data) {
        try {
          JSON.parse(data, (_, value) => {
            if (typeof value === "string") add(value);
            return value;
          });
        } catch {
          // Keep any usable source already found in the player.
        }
      }
    }
    const files = [...candidates];
    return files.find(url => url.startsWith("https://packaged-media.redd.it/")) ||
      files.find(url => !/\/(?:DASH|CMAF)_/i.test(url)) ||
      files.find(url => /\/(?:DASH|CMAF)_\d+\.mp4/i.test(url));
  }

  function galleryInfo(target) {
    let gallery, post;
    for (let node = target; node; node = parent(node)) {
      if (node.matches("gallery-carousel")) gallery = node;
      if (node.matches("shreddit-post")) { post = node; break; }
    }
    gallery ||= post?.querySelector("gallery-carousel");
    if (!gallery) return {};
    const postID = (gallery.getAttribute("post-id") || post?.id || "").match(/^t3_([a-z0-9]+)$/i)?.[1] ||
      (gallery.getAttribute("permalink") || post?.getAttribute("permalink") || location.pathname)
        .match(/\/comments\/([a-z0-9]+)(?:\/|$)/i)?.[1];
    const slides = [...gallery.querySelectorAll("li")];
    const pages = new Map(slides.map((li,i) => [Number(li.slot.match(/^page-(\d+)$/)?.[1]) || i+1, li]));
    const count = Math.max(slides.length, ...pages.keys(),
      Number(gallery.textContent.match(/\b\d+\s*(?:\/|of)\s*(\d+)\b/i)?.[1]) || 0);
    if (!postID || count < 2 || count > 50) return {};
    const image = url => ({type:"image", site:"reddit", url});
    const video = url => ({type:"video", site:"reddit", url});
    return {postID:"reddit_" + postID, allCount:count, async collectAll() {
      const dom = Array.from({length:count}, (_, i) => {
        const li = pages.get(i+1);
        const player = li?.querySelector(players);
        if (player) return video(videoLink(player, li));
        // Loaded previews can reject requests even though the original is present.
        const original = li?.querySelector('img[src^="https://i.redd.it/"]')?.src;
        if (original) return image(original);
        const img = li?.querySelector('img:not([role="presentation"])');
        const src = img?.currentSrc || img?.src || img?.getAttribute("data-lazy-src");
        return image(/^https:\/\/(?:cf\.)?preview\.redd\.it\//i.test(src) ? src : undefined);
      });
      try {
        const res = await fetch(location.origin + "/comments/" + postID + "/.json?raw_json=1",
          {credentials:"omit"});
        if (res.ok) {
          const data = (await res.json())?.[0]?.data?.children?.[0]?.data;
          const entries = data?.gallery_data?.items;
          if (Array.isArray(entries) && entries.length >= count && entries.length <= 50) {
            return entries.map(({media_id:id}, i) => {
              const m = data.media_metadata?.[id];
              const url = mediaLink(m?.dashUrl || m?.dash_url || m?.s?.mp4 || m?.s?.u);
              if (url || m?.e === "RedditVideo" || m?.m?.startsWith("video/") || dom[i]?.type === "video") {
                return video(url || (m?.e === "RedditVideo" && /^[a-z0-9]+$/i.test(id)
                  ? "https://v.redd.it/" + id : dom[i]?.type === "video" ? dom[i].url : undefined));
              }
              if (dom[i]?.url?.startsWith("https://i.redd.it/")) return dom[i];
              const src = m?.s?.u || m?.s?.gif || m?.p?.at(-1)?.u;
              return /^https:\/\/(?:i|preview|cf\.preview)\.redd\.it\//i.test(src) ? image(src) : dom[i] || image();
            });
          }
        }
      } catch { /* Keep missing positions in the ZIP report. */ }
      return dom;
    }};
  }

  installMediaMenu(event => {
    const target = mediaAt(event);
    if (!target) return;
    const gallery = galleryInfo(target);
    const image = imageInfo(target);
    if (image) return {...image, ...gallery};
    const url = videoLink(target);
    const covers = [];
    let title;
    let postUrl;
    for (let node = target; node; node = parent(node)) {
      if (node.matches("shreddit-post")) {
        title = node.getAttribute("post-title");
        const permalink = node.getAttribute("permalink");
        if (permalink) {
          try { postUrl = new URL(permalink, location.href).href; } catch {}
        }
        if (node.querySelectorAll("shreddit-player, shreddit-player-2").length <= 1)
          covers.push(node.getAttribute("thumbnail"));
        break;
      }
      if (!node.matches(players)) continue;
      covers.push(node.poster, node.getAttribute("poster"), node.getAttribute("preview"));
      for (const root of [node.shadowRoot, node]) {
        for (const child of root?.querySelectorAll("video, shreddit-media-ui, img[slot=poster]") || []) {
          covers.push(child.poster, child.getAttribute("poster"), child.getAttribute("preview"));
          if (child.matches("img")) covers.push(...posterSources(child));
        }
      }
    }
    return {
      ...gallery, type: "video", site: "reddit", url, post: postUrl || location.href,
      thumbnail:videoArtwork("reddit", covers, title || "Reddit video"),
      missing: "Could not find a Reddit video link in this player.",
      forViewer(show) {
        const file = playbackLink(target, url);
        if (!file) return show("Reddit did not provide a direct MP4. Use Download video for combined audio and video.");
        if (/\/(?:DASH|CMAF)_\d+\.mp4/i.test(file)) {
          show("This direct stream may be silent. Use Download video for sound.");
        }
        return { type: "video", site: "reddit", url: file, post: postUrl || location.href };
      }
    };
  });
})();
