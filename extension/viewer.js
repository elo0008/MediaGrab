function safePostUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !parsed.username && !parsed.password) return parsed.href;
  } catch {}
  return null;
}

function showError(message, postUrl, directUrl) {
  const stage = document.querySelector("#stage");
  const card = document.createElement("div");
  card.className = "viewer-error";
  const badge = document.createElement("span");
  badge.className = "badge danger";
  badge.append(UI.icon("alert"));
  const title = document.createElement("h2");
  title.style.fontSize = "15px";
  title.style.margin = "0";
  title.textContent = "Unable to play media";
  const text = document.createElement("p");
  text.textContent = message;
  card.append(badge, title, text);
  if (directUrl || postUrl) {
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;flex-wrap:wrap;justify-content:center;gap:8px";
    if (directUrl) {
      const openFile = document.createElement("button");
      openFile.type = "button";
      openFile.append(UI.icon("external"), document.createTextNode("Open video file"));
      openFile.onclick = () => {
        if (chrome?.tabs?.create) chrome.tabs.create({ url: directUrl });
        else window.open(directUrl, "_blank", "noopener,noreferrer");
      };
      actions.append(openFile);
    }
    if (postUrl) {
      const btn = document.createElement("button");
      btn.type = "button";
      if (directUrl) btn.style.cssText = "background:#1c202b;border:1px solid #2a3040;color:#e2e8f0";
      btn.append(UI.icon("external"), document.createTextNode("Open original post"));
      btn.onclick = () => {
        if (chrome?.tabs?.create) chrome.tabs.create({ url: postUrl });
        else window.open(postUrl, "_blank", "noopener,noreferrer");
      };
      actions.append(btn);
    }
    card.append(actions);
  }
  stage.replaceChildren(card);
}

function showMedia() {
  const params = new URLSearchParams(location.hash.slice(1));
  const type = params.get("type");
  const postUrl = safePostUrl(params.get("post"));
  const noAudio = params.get("audio") === "0";
  const url = new URL(params.get("url"));
  const video = type === "video";
  const allowed = video
    ? ["v.redd.it", "packaged-media.redd.it", "video.twimg.com"]
    : ["i.ytimg.com", "i.redd.it", "preview.redd.it", "cf.preview.redd.it", "pbs.twimg.com", "v.redd.it", "packaged-media.redd.it"];
  const instagram = /^(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)$/.test(url.hostname);
  if ((!video && type !== "image") || url.protocol !== "https:" ||
      url.username || url.password || url.port || (!instagram && !allowed.includes(url.hostname)) ||
      (url.hostname === "pbs.twimg.com" && !/^\/(?:media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\/[\w-]+(?:\.\w+)?/.test(url.pathname)) ||
      url.pathname === "/" || (video && !(instagram || url.hostname === "video.twimg.com"
        ? /\.mp4$/i : /^\/[a-z0-9]+\/.+\.mp4$/i).test(url.pathname))) {
    showError("This media host is not allowed in the MediaGrab viewer. Open the original post to view it.", postUrl);
    return;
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
    info.textContent = `${w} × ${h} • ${url.hostname}` + (video && noAudio ? " • No audio track" : "");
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
    console.error("MediaGrab viewer error", { code: media.error?.code, message: media.error?.message, host: url.hostname });
    const detail = media.error?.code ? ` (error code ${media.error.code})` : "";
    showError(
      `This media could not load or its link has expired${detail}. Open the original post for a fresh link.`,
      postUrl,
      video ? url.href : null
    );
  });
  stage.replaceChildren(media);
  media.src = url.href;
}

try {
  showMedia();
} catch {
  const params = new URLSearchParams(location.hash.slice(1));
  showError("This is not a supported media link.", safePostUrl(params.get("post")));
}
