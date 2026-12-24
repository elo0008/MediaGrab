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

  function videoLink(player) {
    for (let node = player; node; node = parent(node)) {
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

  installMediaMenu(event => {
    const target = mediaAt(event);
    if (!target) return;
    const image = imageInfo(target);
    if (image) {
      let postNode;
      for (let node = target; node; node = parent(node)) {
        if (node.matches("shreddit-post")) { postNode = node; break; }
      }
      const gallery = postNode?.querySelector("gallery-carousel");
      if (gallery) {
        const slides = [...gallery.querySelectorAll("li")];
        const items = [];
        const seen = new Set();
        const baseTitle = postNode.getAttribute("post-title")?.trim() || image.title || "Reddit gallery";
        for (let i = 0; i < slides.length; i++) {
          const img = [...slides[i].querySelectorAll("img")].find(el => {
            const src = el.currentSrc || el.src;
            return /^https:\/\/(?:i|preview|cf\.preview)\.redd\.it\//i.test(src) && !el.matches('[role="presentation"]');
          });
          if (!img) continue;
          const src = img.currentSrc || img.src;
          const id = decodeURIComponent(new URL(src).pathname.split("/").pop()).match(/(?:^|-v\d+-)([a-z0-9]+)\.(?:jpe?g|png|gif|webp|avif)$/i)?.[1] || src;
          if (seen.has(id)) continue;
          seen.add(id);
          items.push({ type: "image", site: "reddit", url: src, title: `${baseTitle} (${i + 1})` });
        }
        if (slides.length >= 2 && items.length === slides.length) image.allItems = items;
      }
      return image;
    }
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
      type: "video", site: "reddit", url, post: postUrl || location.href,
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
