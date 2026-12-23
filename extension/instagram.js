(() => {
  const post = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)\/?$/;
  const cdn = /^(?:[\w.-]+\.cdninstagram\.com|instagram\.[\w.-]+\.fbcdn\.net)$/;

  function atPointer(node, event) {
    const rect = node.getBoundingClientRect();
    return rect.width >= 100 && rect.height >= 100 && node.checkVisibility({ visibilityProperty: true }) &&
      rect.left <= event.clientX && event.clientX < rect.right &&
      rect.top <= event.clientY && event.clientY < rect.bottom;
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

  installMediaMenu(event => {
    const path = event.composedPath();
    const link = path.find(el => el instanceof HTMLAnchorElement && post.test(el.pathname));
    const article = path.find(el => el.matches?.("article"));
    const dialog = path.find(el => el.matches?.('[role="dialog"]'));
    const scope = link || article || dialog || path.find(el => el.matches?.("main")) || document;
    // Comment timestamps precede the post timestamp in Instagram's dialog.
    // Re-read the current article on each gesture, even when the dialog is reused.
    const permalink = (article || dialog) && [...scope.querySelectorAll("a[href] time")]
      .map(time => time.closest("a"))
      .find(anchor => anchor.origin === location.origin && post.test(anchor.pathname));
    const url = new URL(link?.href || permalink?.href || location.href);
    const match = url.pathname.match(post);
    if (!match || url.origin !== location.origin) return;

    // The click can land on the transparent player controls or carousel overlay.
    const hitSlide = path.find(el => el.matches?.("li") && el.style.transform.startsWith("translateX("));
    const media = [...(hitSlide || scope).querySelectorAll("video, img")].filter(el =>
      atPointer(el, event));
    const target = media.find(el => el instanceof HTMLVideoElement) || media.find(el => {
      const src = new URL(el.currentSrc || el.src, location.href);
      return cdn.test(src.hostname) && !src.pathname.includes("profile_pic");
    });
    if (!target) return;
    const slide = target.closest("li");
    const offset = slide?.style.transform.match(/^translateX\((-?[\d.]+)px\)$/);
    const index = offset && slide.clientWidth ? Math.round(Math.abs(Number(offset[1])) / slide.clientWidth) + 1 :
      Number(url.searchParams.get("img_index") || 1);
    if (!Number.isInteger(index) || index < 1 || index > 20) return;
    const base = "https://www.instagram.com" + url.pathname;
    if (target instanceof HTMLVideoElement || match[1] !== "p" || link?.querySelector('svg[aria-label="Clip"]')) {
      const covers = [target.poster];
      for (const img of media) {
        if (!(img instanceof HTMLImageElement) || (slide && img.closest("li") !== slide)) continue;
        if (!img.src.includes("profile_pic")) covers.push(...posterSources(img));
      }
      if (!dialog && !slide && index === 1 && post.test(location.pathname) &&
          location.pathname.match(post)[2] === match[2]) {
        covers.push(document.querySelector('meta[property="og:image"]')?.content);
      }
      return { type: "video", site: "instagram", url: base, videoNumber: index,
        thumbnail:videoArtwork("instagram", covers, "instagram_" + match[2] + "_" + index) };
    }
    return { type: "image", site: "instagram", url: target.currentSrc || target.src,
      postID: match[2], imageNumber: index };
  }, active => {
    held = active;
    updateCursor();
  });
})();
