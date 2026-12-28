(() => {
  const post = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)\/?$/;
  const cdn = /^(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)$/;
  const codePattern = /^[\w-]{4,64}$/;
  const storyPkPattern = /^\d{6,30}$/;
  const storyUrlPattern = /^\/stories\/(?!highlights\/)([^/]+)\/(\d{6,30})\/?$/;
  const capturedCovers = new Map();
  const capturedStories = new Map();
  const capturedVideos = new Map();

  function validCdnUrl(value, rejectPathname) {
    if (typeof value !== "string" || !URL.canParse(value)) return null;
    let parsed;
    try { parsed = new URL(value); } catch { return null; }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    if (!cdn.test(parsed.hostname)) return null;
    if (rejectPathname && rejectPathname(parsed.pathname)) return null;
    return parsed.href;
  }

  function storeLru(map, key, value) {
    if (map.has(key)) map.delete(key);
    else if (map.size >= 500) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
    map.set(key, value);
  }

  // Receive shortcode -> cover URL and story pk -> media URLs from the
  // MAIN-world passive observer. Treat all messages from the page as untrusted.
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || typeof data !== "object" || !Array.isArray(data.entries)) return;
    if (data.source === "mediagrab-ig-covers") {
      for (const entry of data.entries) {
        if (!entry || typeof entry !== "object") continue;
        const { code, url } = entry;
        if (typeof code !== "string" || !codePattern.test(code)) continue;
        const valid = validCdnUrl(url, p => p.includes("profile_pic"));
        if (!valid) continue;
        storeLru(capturedCovers, code, valid);
      }
      return;
    }
    if (data.source === "mediagrab-ig-videos") {
      for (const entry of data.entries) {
        if (!entry || typeof entry !== "object") continue;
        const { code, hasAudio } = entry;
        if (typeof code !== "string" || !codePattern.test(code)) continue;
        const videoUrl = validCdnUrl(entry.videoUrl, p => /\.mpd$/i.test(p));
        if (!videoUrl) continue;
        storeLru(capturedVideos, code, { code, videoUrl, hasAudio: hasAudio === true });
      }
      return;
    }
    if (data.source === "mediagrab-ig-stories") {
      for (const entry of data.entries) {
        if (!entry || typeof entry !== "object") continue;
        const { pk, kind, hasAudio } = entry;
        if (typeof pk !== "string" || !storyPkPattern.test(pk)) continue;
        if (kind !== "video" && kind !== "image") continue;
        const videoUrl = entry.videoUrl ? validCdnUrl(entry.videoUrl, p => /\.mpd$/i.test(p)) : null;
        const imageUrl = entry.imageUrl ? validCdnUrl(entry.imageUrl, p => p.includes("profile_pic")) : null;
        if (kind === "video" && !videoUrl) continue;
        if (kind === "image" && !imageUrl) continue;
        storeLru(capturedStories, pk, {
          pk,
          kind,
          videoUrl,
          imageUrl,
          hasAudio: hasAudio === true,
        });
      }
    }
  });
  // Signal MAIN-world hook to replay any covers/stories captured before this listener mounted.
  try { window.postMessage({ source: "mediagrab-ig-ready" }, location.origin); } catch {}

  function atPointer(node, event) {
    const rect = node.getBoundingClientRect();
    return rect.width >= 100 && rect.height >= 100 && node.checkVisibility({ visibilityProperty: true }) &&
      rect.left <= event.clientX && event.clientX < rect.right &&
      rect.top <= event.clientY && event.clientY < rect.bottom;
  }

  // Instagram removes the poster from playing blob videos. Read the public
  // page payload again on every gesture, never a previous Reel's cached cover.
  function pageCovers(code, index, carousel) {
    const candidates = [];
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      const text = script.textContent;
      if (!text.includes(code) || !text.includes("image_versions2")) continue;
      try {
        JSON.parse(text, (_, item) => {
          if (item?.code !== code) return item;
          const slides = item.carousel_media;
          const video = Array.isArray(slides) ? (carousel ? slides[index - 1] : null) :
            !carousel && index === 1 ? item : null;
          if (video?.media_type === 2 && Array.isArray(video.image_versions2?.candidates)) {
            candidates.push(...video.image_versions2.candidates);
          }
          return item;
        });
      } catch { /* A partial script during navigation is not a match. */ }
    }
    if (!carousel && index === 1 && capturedCovers.has(code)) {
      candidates.unshift({ url: capturedCovers.get(code), width: 1, height: 1 });
    }
    return candidates.filter(c => c?.url).sort((a,b) => b.width*b.height - a.width*a.height)
      .map(c => c.url);
  }

  function pageDirectVideo(code) {
    let bestUrl = null;
    let bestArea = -1;
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      const text = script.textContent;
      if (!text.includes(code) || !text.includes("video_versions")) continue;
      try {
        JSON.parse(text, (_, item) => {
          if (item?.code !== code || item.product_type === "story" || Array.isArray(item.carousel_media)) return item;
          if (!Array.isArray(item.video_versions)) return item;
          for (const v of item.video_versions) {
            const valid = validCdnUrl(v?.url, p => /\.mpd$/i.test(p));
            if (!valid) continue;
            const area = (Number(v.width) || 0) * (Number(v.height) || 0);
            if (area >= bestArea) {
              bestArea = area;
              bestUrl = valid;
            }
          }
          return item;
        });
      } catch { /* Partial script during navigation is not a match. */ }
    }
    return bestUrl || capturedVideos.get(code)?.videoUrl || null;
  }

  function carouselVideo(code, index, versions) {
    const sources = (Array.isArray(versions) ? versions : []).filter(v => {
      try {
        const u = new URL(v.url);
        return u.protocol === "https:" && cdn.test(u.hostname) && !u.username && !u.password && !u.port;
      } catch { return false; }
    }).sort((a,b) => b.width*b.height - a.width*a.height);
    return {type:"video", site:"instagram", url:"https://www.instagram.com/p/" + code + "/",
      videoNumber:index + 1, directVideo:sources[0]?.url};
  }

  // Read the full carousel_media array from Instagram's public page JSON payload.
  // Return undefined unless all slides are present so we never mislabel a partial list as "all".
  function pageCarousel(code) {
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      const text = script.textContent;
      if (!text.includes(code) || !text.includes("carousel_media")) continue;
      let found;
      try {
        JSON.parse(text, (_, item) => {
          if (found || item?.code !== code || !Array.isArray(item.carousel_media) || item.carousel_media.length < 2) return item;
          const items = [];
          const seen = new Set();
          for (let i = 0; i < item.carousel_media.length; i++) {
            const slide = item.carousel_media[i];
            if (!slide) continue;
            if (slide.media_type === 2 || slide.video_versions?.length) {
              const key = "v:" + (slide.id || slide.pk || i);
              if (seen.has(key)) continue;
              seen.add(key);
              items.push(carouselVideo(code, i, slide.video_versions));
            } else if (Array.isArray(slide.image_versions2?.candidates)) {
              const best = slide.image_versions2.candidates
                .filter(c => {
                  try {
                    const u = new URL(c?.url);
                    return u.protocol === "https:" && cdn.test(u.hostname);
                  } catch { return false; }
                })
                .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
              if (!best) continue;
              const key = "i:" + new URL(best.url).pathname;
              if (seen.has(key)) continue;
              seen.add(key);
              items.push({ type: "image", site: "instagram", url: best.url, postID: code, imageNumber: i + 1 });
            }
          }
          if (items.length === item.carousel_media.length && items.length >= 2) found = items;
          return item;
        });
      } catch {}
      if (found) return found;
    }
  }

  function carouselDots(scope) {
    if (!scope?.querySelectorAll) return;
    // Home feed uses <button aria-label="Go to slide N"> with aria-current="step"
    const slideBtns = [...scope.querySelectorAll('button[aria-label^="Go to slide "]')];
    if (slideBtns.length >= 2) {
      const activeIndex = slideBtns.findIndex(b => b.getAttribute("aria-current") === "step");
      return { kind: "buttons", dots: slideBtns, activeIndex: activeIndex >= 0 ? activeIndex : 0 };
    }
    // Search/profile dialog popup uses ._acvz > ._acnb with ._acnf for active
    for (const container of scope.querySelectorAll("._acvz")) {
      const dots = [...container.querySelectorAll("._acnb")];
      if (dots.length >= 2) {
        const activeIndex = dots.findIndex(d => d.classList.contains("_acnf"));
        return { kind: "dots", dots, activeIndex: activeIndex >= 0 ? activeIndex : 0 };
      }
    }
  }

  function activeSlideMedia(root) {
    const slides = [...root.querySelectorAll("li")].filter(li =>
      li.style?.transform?.startsWith("translateX(")
    );
    // Feed neighbors stay mounted at fixed offsets. The 1px spacer is
    // also translated but has no media and is never a slide.
    const mounted = slides.filter(li => li.querySelector("video, img"));
    let current;
    if (mounted.some(li => li.hasAttribute("inert"))) {
      const active = mounted.filter(li => !li.hasAttribute("inert"));
      if (active.length !== 1) return;
      current = active[0];
      // A dot can switch before the next slide becomes interactive.
      const offset = li => Number(li.style.transform.match(/^translateX\((-?[\d.]+)px\)$/)?.[1]);
      const positions = mounted.map(offset).sort((a,b) => a-b);
      const stride = Math.min(...positions.slice(1).map((x,i) => x - positions[i]));
      const info = carouselDots(root);
      if (info?.kind === "buttons" && stride > 0 &&
          Math.round(Math.abs(offset(current)) / stride) !== info.activeIndex) return;
    } else {
      // Individual slide translations can remain fixed while the entire list moves.
      const visible = slides.filter(li => {
        const r = li.getBoundingClientRect();
        const clip = li.parentElement.parentElement.getBoundingClientRect();
        return r.width >= 100 && r.left + r.width / 2 >= clip.left &&
          r.left + r.width / 2 < clip.right && li.checkVisibility({visibilityProperty:true});
      });
      current = visible.length === 1 ? visible[0] : slides.find(li => /^translateX\(-?0(?:px)?\)$/.test(li.style.transform)) ||
        slides.find(li => {
          const r = li.getBoundingClientRect();
          return r.width >= 100 && r.left >= 0 && li.querySelector("video, img");
        });
    }
    if (!current) return;
    const video = current.querySelector("video");
    if (video) return video;
    return [...current.querySelectorAll("img")].find(img => {
      try {
        const src = new URL(img.currentSrc || img.src, location.href);
        return cdn.test(src.hostname) && !src.pathname.includes("profile_pic");
      } catch { return false; }
    });
  }

  async function waitForSlide(root, targetIndex, timeoutMs = 2500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const info = carouselDots(root);
      const mediaEl = activeSlideMedia(root);
      if (info && info.activeIndex === targetIndex && mediaEl) {
        if (mediaEl instanceof HTMLVideoElement || mediaEl.complete) {
          await new Promise(r => setTimeout(r, 120));
          if (carouselDots(root)?.activeIndex === targetIndex && activeSlideMedia(root) === mediaEl)
            return mediaEl;
        }
      }
      await new Promise(r => setTimeout(r, 60));
    }
    return null;
  }

  async function stepCarousel(root, code, totalSlides, onProgress) {
    const initial = carouselDots(root);
    if (!initial || initial.dots.length !== totalSlides) return null;
    const originalIndex = initial.activeIndex;
    const clickNav = label => {
      const btn = root.querySelector(`button[aria-label="${label}"]`);
      if (btn) { btn.click(); return true; }
      return false;
    };
    const goTo = idx => {
      const direct = root.querySelector(`button[aria-label="Go to slide ${idx + 1}"]`);
      if (direct) { direct.click(); return true; }
      return false;
    };
    const items = [];
    const seen = new Set();
    try {
      // Move to slide 0 first
      if (initial.activeIndex !== 0 && !goTo(0)) {
        for (let guard = 0; guard < totalSlides; guard++) {
          const info = carouselDots(root);
          if (!info || info.activeIndex === 0) break;
          if (!clickNav("Go back")) break;
          await waitForSlide(root, info.activeIndex - 1);
        }
      }
      for (let idx = 0; idx < totalSlides; idx++) {
        const mediaEl = await waitForSlide(root, idx);
        if (!mediaEl) {
          console.error("MediaGrab IG carousel: timed out waiting for slide", idx + 1, "of", totalSlides);
          break;
        }
        if (mediaEl instanceof HTMLVideoElement) {
          const key = "v:" + idx;
          if (!seen.has(key)) {
            seen.add(key);
            items.push(carouselVideo(code, idx, [{url:mediaEl.currentSrc || mediaEl.src}]));
          }
        } else {
          const src = mediaEl.currentSrc || mediaEl.src;
          const key = "i:" + new URL(src).pathname;
          if (!seen.has(key)) {
            seen.add(key);
            items.push({ type: "image", site: "instagram", url: src, postID: code, imageNumber: idx + 1 });
          }
        }
        if (idx < totalSlides - 1) {
          if (!goTo(idx + 1) && !clickNav("Next")) {
            console.error("MediaGrab IG carousel: could not advance past slide", idx + 1);
            break;
          }
        }
        if (typeof onProgress === "function") onProgress(idx + 1, totalSlides);
      }
    } finally {
      // Restore the original slide
      if (!goTo(originalIndex)) {
        for (let guard = 0; guard < totalSlides; guard++) {
          const info = carouselDots(root);
          if (!info || info.activeIndex === originalIndex) break;
          if (info.activeIndex > originalIndex) {
            if (!clickNav("Go back")) break;
            await waitForSlide(root, info.activeIndex - 1, 1500);
          } else {
            if (!clickNav("Next")) break;
            await waitForSlide(root, info.activeIndex + 1, 1500);
          }
        }
      }
    }
    // Never collapse missing positions or mark a shorter ZIP complete.
    return Array.from({length:totalSlides}, (_, i) =>
      items.find(item => (item.videoNumber || item.imageNumber) === i + 1) ||
      {type:"missing", site:"instagram"});
  }

  function frameReader(video, code, index) {
    const source = video.currentSrc;
    const page = location.href;
    return () => {
      if (!video.isConnected || source !== video.currentSrc || location.href !== page ||
          video.readyState < 2 || !video.videoWidth || video.mediaKeys) return;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      return {type:"image", site:"instagram", postID:code, imageNumber:index,
        frame:true, url:canvas.toDataURL("image/png")};
    };
  }

  let held = false;
  let pointer;
  let override;

  function restoreCursor() {
    if (!override) return;
    const { node, value, priority } = override;
    if (node.style.cursor === "default" && node.style.getPropertyPriority("cursor") === "important") {
      node.style.setProperty("cursor", value, priority);
    }
    override = undefined;
  }

  function updateCursor() {
    if (!held || !pointer) return restoreCursor();
    const node = document.elementFromPoint(pointer.clientX, pointer.clientY);
    if (!node || !node.style) return restoreCursor();
    if (node === override?.node && atPointer(override.media, pointer)) return;
    restoreCursor();
    // The element taking pointer events may be a transparent layer above the media.
    const scope = node.closest('a[href], article, [role="dialog"], main');
    if (!scope) return;
    const media = [...scope.querySelectorAll("video, img")].find(el => atPointer(el, pointer) &&
      (el instanceof HTMLVideoElement || cdn.test(new URL(el.currentSrc || el.src, location.href).hostname)));
    if (!media) return;
    override = { node, media, value: node.style.cursor, priority: node.style.getPropertyPriority("cursor") };
    node.style.setProperty("cursor", "default", "important");
  }

  function trackPointer(event) {
    pointer = { clientX: event.clientX, clientY: event.clientY };
    if (held) updateCursor();
  }
  window.addEventListener("pointerover", trackPointer, true);
  window.addEventListener("pointermove", trackPointer, true);
  window.addEventListener("pointerout", event => {
    if (!event.relatedTarget) {
      pointer = undefined;
      restoreCursor();
    }
  }, true);
  window.addEventListener("scroll", () => { if (held) updateCursor(); }, true);

  function readStoryPkFromMainWorld() {
    const attr = "data-mg-ig-story-pk";
    try {
      document.documentElement.removeAttribute(attr);
      window.dispatchEvent(new CustomEvent("mediagrab-ig-story-pk"));
      const value = document.documentElement.getAttribute(attr);
      document.documentElement.removeAttribute(attr);
      return typeof value === "string" && storyPkPattern.test(value) ? value : null;
    } catch {
      try { document.documentElement.removeAttribute(attr); } catch {}
      return null;
    }
  }

  function resolveStory(event) {
    const urlMatch = location.pathname.match(storyUrlPattern);
    let entry = null;
    if (urlMatch) {
      entry = capturedStories.get(urlMatch[2]) || null;
    } else {
      // No pk in the URL: ask the MAIN-world helper for the active story's pk from React fiber.
      const fiberPk = readStoryPkFromMainWorld();
      if (fiberPk) {
        entry = capturedStories.get(fiberPk) || null;
      }
    }
    if (!entry && !urlMatch) {
      // Fallback: only accept a unique pathname match from the visible media element.
      const path = event.composedPath();
      const scope = path.find(el => el.matches?.('[role="dialog"], section, main')) || document;
      const media = [...scope.querySelectorAll("video, img")].filter(el => atPointer(el, event));
      const target = media.find(el => el instanceof HTMLVideoElement) || media.find(el => {
        const valid = validCdnUrl(el.currentSrc || el.src, p => p.includes("profile_pic"));
        return Boolean(valid);
      });
      if (!target) return;
      const rawSrc = target.currentSrc || target.src || "";
      const isVideoEl = target instanceof HTMLVideoElement;
      const validSrc = validCdnUrl(rawSrc, p => isVideoEl ? /\.mpd$/i.test(p) : p.includes("profile_pic"));
      if (!validSrc) return;
      let targetPath;
      try { targetPath = new URL(validSrc).pathname; } catch { return; }
      const matches = [];
      for (const candidate of capturedStories.values()) {
        const candidateUrl = isVideoEl ? candidate.videoUrl : candidate.imageUrl;
        if (!candidateUrl) continue;
        try {
          if (new URL(candidateUrl).pathname === targetPath) matches.push(candidate);
        } catch {}
      }
      if (matches.length !== 1) return;
      entry = matches[0];
    }
    if (!entry) return;
    // Lock all fields at click time so auto-advance cannot swap the item.
    const lockedPk = String(entry.pk);
    const lockedKind = entry.kind;
    const lockedVideoUrl = entry.videoUrl ? String(entry.videoUrl) : null;
    const lockedImageUrl = entry.imageUrl ? String(entry.imageUrl) : null;
    if (lockedKind === "video" && lockedVideoUrl) {
      return {
        type: "video",
        site: "instagram",
        story: true,
        url: lockedVideoUrl,
        postID: lockedPk,
        videoNumber: 1,
        title: "instagram_story_" + lockedPk,
        hideOpenInNewTab: true,
        verifyAudio: true,
      };
    }
    if (lockedKind === "image" && lockedImageUrl) {
      return {
        type: "image",
        site: "instagram",
        story: true,
        url: lockedImageUrl,
        postID: lockedPk,
        imageNumber: 1,
        title: "instagram_story_" + lockedPk,
      };
    }
  }

  installMediaMenu(event => {
    if (/^\/stories\//.test(location.pathname)) {
      return resolveStory(event);
    }
    const path = event.composedPath();
    const link = path.find(el => el instanceof HTMLAnchorElement && post.test(el.pathname));
    const article = path.find(el => el.matches?.("article"));
    const dialog = path.find(el => el.matches?.('[role="dialog"]'));
    const scope = link || article || dialog || path.find(el => el.matches?.("main")) || document;
    // The click can land on the transparent player controls or carousel overlay.
    const hitSlide = path.find(el => el.matches?.("li") && el.style.transform.startsWith("translateX("));
    const media = [...(hitSlide || scope).querySelectorAll("video, img")].filter(el =>
      atPointer(el, event));
    let target = media.find(el => el instanceof HTMLVideoElement) || media.find(el => {
      const src = new URL(el.currentSrc || el.src, location.href);
      return cdn.test(src.hostname) && !src.pathname.includes("profile_pic");
    });
    // Profile Reels grid tiles can render the cover as CSS background-image
    // with no <img> or <video> inside the matched permalink <a>.
    if (!target && link && !dialog && !article) {
      const linkMatch = link.pathname.match(post);
      const isReelTile = linkMatch && (linkMatch[1] === "reel" || linkMatch[1] === "reels" || Boolean(link.querySelector('svg[aria-label="Clip"]')));
      if (isReelTile) {
        const tileBg = [link, ...link.querySelectorAll("div, span")].find(el => {
          if (!atPointer(el, event)) return false;
          const bg = getComputedStyle(el).backgroundImage;
          const m = bg && bg.match(/^url\(["']?(https:\/\/[^"')]+)["']?\)$/);
          if (!m || !URL.canParse(m[1])) return false;
          const u = new URL(m[1]);
          return cdn.test(u.hostname) && !u.pathname.includes("profile_pic");
        });
        if (tileBg) {
          const code = linkMatch[2];
          const base = "https://www.instagram.com" + link.pathname;
          const bgUrl = getComputedStyle(tileBg).backgroundImage.match(/^url\(["']?(https:\/\/[^"')]+)["']?\)$/)[1];
          const directVideo = pageDirectVideo(code);
          const covers = [bgUrl, ...pageCovers(code, 1, false)].filter(value => {
            if (!value || !URL.canParse(value)) return false;
            const src = new URL(value);
            return src.protocol === "https:" && cdn.test(src.hostname) && !src.pathname.includes("profile_pic");
          });
          return {
            type: "video", site: "instagram", url: base, videoNumber: 1,
            directVideo: directVideo || undefined,
            verifyAudio: Boolean(directVideo),
            postURL: base, postID: code, hideOpenInNewTab: true,
            thumbnail: videoArtwork("instagram", covers, "instagram_" + code + "_1"),
          };
        }
      }
    }
    if (!target) return;
    // Prefer the innermost player boundary with a unique post permalink.
    // A Reel scroller can contain several players and a stale page URL.
    function visibleArea(el) {
      const r = el.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      return { area: w * h, full: Math.max(1, r.width * r.height) };
    }
    function isOnlyPrimaryVideo(video, container) {
      const own = visibleArea(video);
      if (own.area < own.full * 0.5) return false;
      for (const other of container.querySelectorAll("video")) {
        if (other === video) continue;
        if (visibleArea(other).area >= own.area) return false;
      }
      return true;
    }
    let permalink = link;
    let ambiguous = false;
    const onBareReels = /^\/reels\/?$/.test(location.pathname);
    const pageCode = location.pathname.match(post)?.[2];
    for (let node = target.parentElement; !permalink && node; node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      const multiple = node.querySelectorAll("video").length > 1;
      const links = [...node.querySelectorAll("a[href]")].filter(a =>
        a.origin === location.origin && post.test(a.pathname) &&
        (a.querySelector("time") || (!a.querySelector("img, video") && /\/reels?\//.test(a.pathname))));
      const codes = new Set(links.map(a => a.pathname.match(post)[2]));
      if (multiple && !target.closest("li[style*=translateX]")) {
        // In a vertical Reels scroller, only claim a permalink when this exact
        // video is unambiguously the primary reel in view.
        if (isOnlyPrimaryVideo(target, node)) {
          if (codes.size === 1) {
            const singleCode = [...codes][0];
            if (onBareReels || pageCode === singleCode) {
              permalink = links[0];
              break;
            }
          } else if (!onBareReels && pageCode && (codes.size === 0 || codes.has(pageCode))) {
            permalink = links.find(a => a.pathname.match(post)[2] === pageCode) || null;
            break;
          }
        }
        ambiguous = true;
        break;
      }
      if (codes.size > 1) {
        ambiguous = true;
        break;
      }
      if (codes.size === 1) permalink = links[0];
      if (node === scope) break;
    }
    const url = new URL(permalink?.href || location.href);
    const match = url.pathname.match(post);
    if (!match || url.origin !== location.origin) return;
    const slide = target.closest("li[style*=translateX]");
    const offset = slide?.style.transform.match(/^translateX\((-?[\d.]+)px\)$/);
    const pageIndex = location.pathname.match(post)?.[2] === match[2] && new URL(location.href).searchParams.get("img_index");
    const index = offset && slide.clientWidth ? Math.round(Math.abs(Number(offset[1])) / slide.clientWidth) + 1 :
      Number(url.searchParams.get("img_index") || pageIndex || 1);
    if (!Number.isInteger(index) || index < 1 || index > 20) return;
    const base = "https://www.instagram.com" + url.pathname;
    // Use the clicked article first, even inside a dialog wrapping the feed.
    const carouselRoot = article || dialog?.querySelector("article") || dialog || scope;
    const controls = carouselDots(carouselRoot);
    const feed = article && (location.pathname === "/" || controls?.kind === "buttons");
    const isPopupCarousel = Boolean(dialog && !feed);
    const dotInfo = isPopupCarousel ? undefined : controls;
    const isGridCarouselTile = Boolean(
      link && !dialog && !article &&
      link.querySelector('svg[aria-label="Carousel"], svg[aria-label="Sidecar"]')
    );
    const payload = !isPopupCarousel ? pageCarousel(match[2]) : undefined;
    const allItems = payload && payload.length >= (dotInfo?.dots.length || 2) ? payload : undefined;
    const carousel = Boolean(allItems || slide || pageIndex || url.searchParams.has("img_index") || dotInfo || isGridCarouselTile);
    if (target instanceof HTMLVideoElement || match[1] !== "p" || link?.querySelector('svg[aria-label="Clip"]')) {
      const code = match[2];
      const playing = target instanceof HTMLVideoElement;
      const covers = playing ? [target.poster] : posterSources(target);
      if (playing) {
        // A reused dialog can have a grid or another player behind it.
        // Do not use arbitrary overlapping images or an unbound og:image.
        const owned = !ambiguous && (permalink ||
          (!dialog && location.pathname.match(post)?.[2] === code &&
            (scope.querySelectorAll("video").length === 1 || isOnlyPrimaryVideo(target, scope))));
        if (owned) covers.push(...pageCovers(code, index, carousel));
        if (owned && !carousel && index === 1 && match[1] !== "p") {
          for (const anchor of document.querySelectorAll('a[href*="/reel/"],a[href*="/p/"]')) {
            if (anchor.origin !== location.origin || anchor.pathname.match(post)?.[2] !== code ||
                anchor.querySelector("video") || anchor.querySelectorAll("img").length !== 1) continue;
            const img = anchor.querySelector("img");
            if (!img.src.includes("profile_pic") && img.naturalWidth >= 100) covers.push(...posterSources(img));
          }
        }
      }
      const valid = covers.filter(value => {
        if (!value || !URL.canParse(value)) return false;
        const src = new URL(value);
        return src.protocol === "https:" && cdn.test(src.hostname) && !src.pathname.includes("profile_pic");
      });
      const isReel = match[1] === "reel" || match[1] === "reels" || Boolean(link?.querySelector('svg[aria-label="Clip"]'));
      const urlMatchesCode = location.pathname.match(post)?.[2] === code;
      const ownedVideo = (!ambiguous && (Boolean(permalink) ||
        (urlMatchesCode && (scope.querySelectorAll("video").length === 1 || (playing && isOnlyPrimaryVideo(target, scope)))))) ||
        (urlMatchesCode && playing && !target.paused);
      const directVideo = ownedVideo && !carousel && index === 1 ? pageDirectVideo(code) : null;
      const popupHasDots = isPopupCarousel && Boolean(controls);
      const canStep = !isPopupCarousel && carousel && !allItems && dotInfo && dotInfo.dots.length >= 2;
      return { type: "video", site: "instagram", url: base, videoNumber: index, allItems,
        directVideo: directVideo || undefined,
        verifyAudio: Boolean(directVideo),
        allCount: canStep ? dotInfo.dots.length : undefined,
        collectAll: canStep ? (_signal, onProgress) => stepCarousel(carouselRoot, code, dotInfo.dots.length, onProgress) : undefined,
        openPostToDownloadAll: (isGridCarouselTile && !allItems) || (popupHasDots && !isReel),
        postURL: base,
        postID: code,
        hideOpenInNewTab: isReel,
        readFrame:playing ? frameReader(target, code, index) : undefined,
        thumbnail:videoArtwork("instagram", valid, "instagram_" + code + "_" + index) };
    }
    const popupHasDots = isPopupCarousel && Boolean(controls);
    const canStep = !isPopupCarousel && carousel && !allItems && dotInfo && dotInfo.dots.length >= 2;
    return { type: "image", site: "instagram", url: target.currentSrc || target.src,
      postURL: base,
      postID: match[2], imageNumber: index, allItems,
      allCount: canStep ? dotInfo.dots.length : undefined,
      collectAll: canStep ? (_signal, onProgress) => stepCarousel(carouselRoot, match[2], dotInfo.dots.length, onProgress) : undefined,
      openPostToDownloadAll: (isGridCarouselTile && !allItems) || popupHasDots };
  }, active => {
    held = active;
    updateCursor();
  });
})();
