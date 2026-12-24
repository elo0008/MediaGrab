(() => {
  let enabled = false;
  chrome.storage.local.get("generalEnabled").then(s => enabled = !!s.generalEnabled);
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === "local" && changes.generalEnabled) enabled = !!changes.generalEnabled.newValue;
  });

  function web(value) {
    if (!value) return;
    try {
      const url = new URL(value, location.href);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
    } catch {}
  }

  installMediaMenu(event => {
    if (!enabled) return;
    const stack = [...new Set([...event.composedPath(), ...document.elementsFromPoint(event.clientX,event.clientY)])]
      .filter(node => node instanceof Element);
    const video = stack.find(node => node instanceof HTMLVideoElement);
    const img = stack.find(node => node instanceof HTMLImageElement);
    if (video) {
      if (video.mediaKeys || video.srcObject) return;
      const direct = web(video.currentSrc || video.src || video.querySelector("source")?.src);
      const stream = !direct || /\.(m3u8|mpd)([?#]|$)/i.test(direct);
      const covers = [video.poster];
      const background = getComputedStyle(video).backgroundImage;
      covers.push(background.match(/url\("([^"]+)"\)/)?.[1]);
      if (document.querySelectorAll("video").length === 1 &&
          document.querySelector('meta[property="og:video"],meta[property="og:video:url"]')) {
        covers.push(document.querySelector('meta[property="og:image"]')?.content);
      }
      return {type:"video",site:"general",url:stream ? location.href : direct,
        direct:!stream,post:location.href,thumbnail:videoArtwork("general", covers)};
    }

    let url = web(img?.currentSrc || img?.src);
    if (!url) {
      for (const node of stack) {
        const background = getComputedStyle(node).backgroundImage;
        url = web(background.match(/url\("([^"]+)"\)/)?.[1]);
        if (url) break;
      }
    }
    if (url) return {type:"image",site:"general",url,title:img?.alt || document.title || "Image"};
  });
})();
