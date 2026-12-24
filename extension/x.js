(() => {
  function photoDetails(url) {
    if (url.origin !== "https://x.com") return;
    const match = url.pathname.match(/^\/(\w{1,15})\/status\/(\d+)\/photo\/([1-9]\d*)\/?$/);
    if (!match) return;
    const [, username, postID, imageNumber] = match;
    return { username, postID, imageNumber };
  }

  function clickedImage(root, event) {
    for (const img of root.querySelectorAll('img[src^="https://pbs.twimg.com/media/"]')) {
      const box = img.getBoundingClientRect();
      if (box.left <= event.clientX && event.clientX < box.right &&
          box.top <= event.clientY && event.clientY < box.bottom &&
          img.checkVisibility({ visibilityProperty: true })) return img;
    }
  }

  const player = '[data-testid="videoPlayer"], [data-testid="videoComponent"]';
  const tile = player + ', video, img[src^="https://pbs.twimg.com/ext_tw_video_thumb/"], img[src^="https://pbs.twimg.com/amplify_video_thumb/"], img[src^="https://pbs.twimg.com/tweet_video_thumb/"]';

  function postLink(href) {
    if (!href) return;
    const url = new URL(href);
    if (!["https://x.com", "https://twitter.com"].includes(url.origin)) return;
    const match = url.pathname.match(/^\/(\w{1,15})\/status\/(\d+)(?:\/video\/([1-9]\d*))?\/?$/);
    if (match) return { url: url.origin + "/" + match[1] + "/status/" + match[2], number: Number(match[3]) };
  }

  function owner(node) {
    // Search inside the quoted post before considering its enclosing post.
    for (let root = node; root && root !== document.body; root = root.parentElement) {
      const direct = postLink(root.href);
      if (direct) return direct;
      for (const anchor of root.querySelectorAll('a[href*="/status/"]')) {
        const post = postLink(anchor.href);
        if (post?.number && !root.matches('article, [data-testid="tweet"]') &&
            (anchor.contains(node) || anchor.parentElement.contains(node) &&
             anchor.parentElement.querySelectorAll('a[href*="/video/"]').length === 1)) return post;
      }
      const timed = postLink(root.querySelector("a[href*='/status/'] time")?.closest("a")?.href);
      if (timed) return timed;
      if (root.matches('[role="link"], article, [data-testid="tweet"]')) {
        const permalink = postLink(root.querySelector('a[href*="/status/"]')?.href);
        if (permalink && !permalink.number) return permalink;
      }
      if (root.matches('article, [data-testid="tweet"], [role="dialog"]')) break;
    }
    return postLink(location.href);
  }

  function postAllItems(scope, postUrl) {
    if (!scope || !postUrl) return;
    const seen = new Set();
    const items = [];
    const nodes = [...scope.querySelectorAll('img[src^="https://pbs.twimg.com/media/"], ' + tile)];
    let photoIdx = 0;
    let videoIdx = 0;
    for (const el of nodes) {
      if (el.parentElement?.closest(player)) continue;
      if (el.matches('img[src^="https://pbs.twimg.com/media/"]')) {
        const link = el.closest("a[href]");
        const details = photoDetails(new URL(link?.href || location.href));
        const key = "p:" + new URL(el.currentSrc || el.src).pathname;
        if (seen.has(key)) continue;
        seen.add(key);
        photoIdx++;
        if (details) items.push({ type: "image", site: "x", url: el.currentSrc || el.src, ...details });
        else {
          const m = postUrl.match(/^https:\/\/(?:x|twitter)\.com\/(\w{1,15})\/status\/(\d+)/);
          if (m) items.push({ type: "image", site: "x", url: el.currentSrc || el.src, username: m[1], postID: m[2], imageNumber: String(photoIdx) });
        }
      } else if (el.matches(tile)) {
        const ownerPost = owner(el);
        if (ownerPost?.url !== postUrl) continue;
        const video = el.matches("video") ? el : el.querySelector("video");
        const thumb = el.matches("img") ? el : el.querySelector('img[src*="_video_thumb/"]');
        const mediaId = [video?.poster, video?.currentSrc, video?.src, thumb?.src].join(" ")
          .match(/\/(?:ext_tw|amplify|tweet)_video(?:_thumb)?\/([\w-]+)/)?.[1];
        videoIdx++;
        const key = "v:" + (mediaId || videoIdx);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ type: "video", site: "x", url: mediaId ? postUrl : postUrl + "/video/" + videoIdx, mediaId, videoNumber: videoIdx });
      }
    }
    return items.length >= 2 ? items : undefined;
  }

  function clickedVideo(path, event) {
    const scope = path.find(el => el.matches?.('article, [data-testid="tweet"], [role="dialog"]')) ||
      path.find(el => el.matches?.('a[href*="/video/"]'))?.parentElement ||
      path.find(el => el !== document.body && el !== document.documentElement &&
        el.querySelector?.(tile) && el.querySelector('a[href*="/status/"] time')) ||
      path.find(el => el.matches?.(player)) || path.find(el => el instanceof HTMLVideoElement);
    if (!scope) return;
    const tiles = [scope, ...scope.querySelectorAll(tile)].filter(el =>
      el.matches(tile) && !el.parentElement?.closest(player));
    const target = tiles.find(el => path.includes(el)) || tiles.find(el => {
      const box = el.getBoundingClientRect();
      return el.checkVisibility({ visibilityProperty: true }) &&
        event.clientX >= box.left && event.clientX < box.right &&
        event.clientY >= box.top && event.clientY < box.bottom;
    });
    if (!target) return;
    const post = owner(target);
    if (!post) return { type: "video", missing: "Could not identify the X post for this video." };
    const video = target.matches("video") ? target : target.querySelector("video");
    const thumb = target.matches("img") ? target : target.querySelector('img[src*="_video_thumb/"]');
    const sources = [video?.poster, video?.currentSrc, video?.src, thumb?.src];
    const mediaId = sources.join(" ").match(/\/(?:ext_tw|amplify|tweet)_video(?:_thumb)?\/([\w-]+)/)?.[1];
    const siblings = tiles.filter(el => owner(el)?.url === post.url);
    const videoNumber = post.number || siblings.indexOf(target) + 1;
    if (post.number && !mediaId) post.url += "/video/" + post.number;
    const thumbnail = videoArtwork("x", [video?.poster, ...posterSources(thumb)],
      post.url.split("/")[3] + "_" + post.url.split("/")[5] + "_" + videoNumber);
    const allItems = postAllItems(scope, post.url.replace(/\/video\/\d+$/, ""));
    return { type: "video", site: "x", url: post.url, mediaId, videoNumber, thumbnail, allItems };
  }

  installMediaMenu(event => {
    const path = event.composedPath();
    const link = path.find(node => node instanceof HTMLAnchorElement && node.href);
    const details = photoDetails(new URL(link ? link.href : location.href));
    if (!details || path.some(node => node instanceof HTMLVideoElement)) return clickedVideo(path, event);

    // X puts a numbered link over an inert sibling containing the photo.
    // Restrict the search to that tile, even when the post has several images.
    let img = path.find(node => node instanceof HTMLImageElement);
    if (!img && link) {
      img = clickedImage(link, event) || clickedImage(link.parentElement, event);
    } else if (!img) {
      // On a /photo/N route an overlay can sit above the displayed image.
      img = document.elementsFromPoint(event.clientX, event.clientY)
        .find(node => node instanceof HTMLImageElement);
      if (!img) {
        const dialog = path.find(node => node.matches?.('dialog, [role="dialog"]'));
        if (dialog) img = clickedImage(dialog, event);
      }
    }
    const url = img?.currentSrc || img?.src;
    if (!url || !/^https:\/\/pbs\.twimg\.com\/media\/[\w-]+(?:\.\w+)?(?:[?#]|$)/.test(url)) return;
    const scope = path.find(el => el.matches?.('article, [data-testid="tweet"], [role="dialog"]'));
    const allItems = postAllItems(scope, "https://x.com/" + details.username + "/status/" + details.postID);
    return { type: "image", site: "x", url, ...details, allItems };
  });
})();
