function showMedia() {
  const params = new URLSearchParams(location.hash.slice(1));
  const type = params.get("type");
  const url = new URL(params.get("url"));
  const video = type === "video";
  const allowed = video
    ? ["v.redd.it", "packaged-media.redd.it", "video.twimg.com"]
    : ["i.redd.it", "preview.redd.it", "cf.preview.redd.it", "pbs.twimg.com"];
  const instagram = /^(?:[\w.-]+\.cdninstagram\.com|instagram\.[\w.-]+\.fbcdn\.net)$/.test(url.hostname);
  if ((!video && type !== "image") || url.protocol !== "https:" ||
      url.username || url.password || url.port || (!instagram && !allowed.includes(url.hostname)) ||
      (url.hostname === "pbs.twimg.com" && !/^\/media\/[\w-]+(?:\.\w+)?$/.test(url.pathname)) ||
      url.pathname === "/" || (video && !(instagram || url.hostname === "video.twimg.com"
        ? /\.mp4$/i : /^\/[a-z0-9]+\/.+\.mp4$/i).test(url.pathname))) {
    throw new Error("Invalid media URL");
  }

  const media = document.createElement(video ? "video" : "img");
  if (video) {
    media.controls = true;
    media.muted = false;
    media.autoplay = true;
    media.playsInline = true;
  }
  const stage = document.querySelector("#stage");
  const info = document.querySelector("#info");
  const filename = document.querySelector("#filename");
  const name = decodeURIComponent(url.pathname.split("/").pop() || "MediaGrab");
  filename.textContent = name;

  let zoom = 100;
  const zoomControls = document.querySelector("#zoom-controls");
  const zoomReset = document.querySelector("#zoom-reset");
  if (!video) {
    zoomControls.hidden = false;
    const applyZoom = () => {
      media.style.transform = `scale(${zoom / 100})`;
      zoomReset.textContent = `${zoom}%`;
    };
    document.querySelector("#zoom-out").onclick = () => { zoom = Math.max(50, zoom - 25); applyZoom(); };
    document.querySelector("#zoom-in").onclick = () => { zoom = Math.min(175, zoom + 25); applyZoom(); };
    zoomReset.onclick = () => { zoom = 100; applyZoom(); };
  }

  media.addEventListener(video ? "loadedmetadata" : "load", () => {
    const w = video ? media.videoWidth : media.naturalWidth;
    const h = video ? media.videoHeight : media.naturalHeight;
    info.textContent = `${w} × ${h} • ${url.hostname}`;
    info.hidden = false;
  });
  document.querySelector("#copy").onclick = async () => {
    try { await navigator.clipboard.writeText(url.href); info.textContent = "Link copied"; info.hidden = false; }
    catch { info.textContent = "Could not copy link."; info.hidden = false; }
  };
  document.querySelector("#save").onclick = async () => {
    try {
      await chrome.downloads.download({ url: url.href, conflictAction: "uniquify" });
      info.textContent = "Download started";
      info.hidden = false;
    } catch { info.textContent = "Could not download this file."; info.hidden = false; }
  };
  media.addEventListener("error", () => {
    document.body.textContent = "This media could not load. Reopen it from the original post for a fresh link.";
  });
  stage.replaceChildren(media);
  media.src = url.href;
}

try {
  showMedia();
} catch {
  document.body.textContent = "This is not a supported media link.";
}
