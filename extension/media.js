function imageCandidates(value, site) {
  const url = new URL(value);
  if (site === "general") {
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return [];
    return [url.href];
  }
  if (site === "instagram") {
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)$/.test(url.hostname)) return [];
    return [url.href];
  }
  if (site === "youtube") {
    const id = url.pathname.match(/^\/vi\/([\w-]{11})\/maxresdefault\.jpg$/)?.[1];
    if (!id || url.origin !== "https://i.ytimg.com" || url.username || url.password) return [];
    return ["maxresdefault", "sddefault", "hqdefault", "mqdefault", "default"]
      .map(size => "https://i.ytimg.com/vi/" + id + "/" + size + ".jpg");
  }
  if (site === "x") {
    if (url.origin !== "https://pbs.twimg.com" || url.username || url.password ||
        !/^\/media\/[\w-]+(?:\.\w+)?$/.test(url.pathname)) return [];
    const original = new URL(url);
    original.searchParams.set("name", "orig");
    return new Set([original.href, url.href]);
  }
  if (!["https://preview.redd.it", "https://cf.preview.redd.it", "https://i.redd.it"].includes(url.origin) ||
      url.username || url.password) return [];
  const name = decodeURIComponent(url.pathname.split("/").pop());
  const match = name.match(/(?:^|-v\d+-)([a-z0-9]+)\.(jpe?g|png|gif|webp|avif)$/i);
  const candidates = new Set();
  if (match) candidates.add("https://i.redd.it/" + match[1] + "." + match[2]);
  candidates.add(url.href);
  return [...candidates];
}

function publicImage(url, job) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connectNative(host);
    const chunks = [];
    const abort = () => { port.disconnect(); reject(Error("Cancelled")); };
    job?.controller.signal.addEventListener("abort", abort, {once:true});
    port.onDisconnect.addListener(() => reject(Error(connectionError(chrome.runtime.lastError))));
    port.onMessage.addListener(async reply => {
      if (reply.chunk) {
        chunks.push(Uint8Array.from(atob(reply.chunk), c => c.charCodeAt(0)));
        return;
      }
      port.disconnect();
      if (reply.error) return reject(Error(reply.error));
      try {
        const blob = new Blob(chunks, {type:reply.mime});
        const bitmap = await createImageBitmap(blob);
        bitmap.close();
        resolve({url, blob, ext:reply.mime === "image/jpeg" ? "jpg" : reply.mime.split("/")[1]});
      } catch { reject(Error("Could not decode this image.")); }
    });
    port.postMessage({action:"publicImage", url});
  });
}

function artworkCandidates(value, site) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return [];
    if (site === "x") {
      if (url.origin !== "https://pbs.twimg.com" ||
          !/^\/(?:ext_tw|amplify|tweet)_video_thumb\//.test(url.pathname)) return [];
      const original = new URL(url);
      original.searchParams.set("name", "orig");
      return [original.href, url.href];
    }
    if (site === "reddit") {
      if (["https://v.redd.it","https://packaged-media.redd.it"].includes(url.origin))
        return /\.(jpg|jpeg|webp|png|avif)$/i.test(url.pathname) ? [url.href] : [];
      if (url.hostname === "i.redd.it" || url.hostname.endsWith("preview.redd.it"))
        return imageCandidates(value, site);
      return [];
    }
    if (["youtube","instagram","general"].includes(site)) return imageCandidates(value, site);
  } catch {}
  return [];
}

async function readImage(value, site, job, artwork) {
  // Only pasted images need native DNS and redirect validation. Page images
  // use Chrome's granted host access and the same decoder as other sites.
  if (site === "pasted") return publicImage(value, job);
  const urls = artwork ? new Set(artwork.flatMap(src => artworkCandidates(src, site))) : imageCandidates(value, site);
  let best;
  for (const url of urls) {
    if (job?.controller.signal.aborted) return;
    try {
      const response = await fetch(url, {
        credentials: "omit", redirect: "error", signal: job ? AbortSignal.any([job.controller.signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000)
      });
      if (!response.ok) continue;
      let blob;
      if (job && response.body) {
        const reader = response.body.getReader();
        const size = Number(response.headers.get("content-length"));
        const chunks = [];
        let bytes = 0, last = 0;
        const start = performance.now();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          bytes += value.length;
          const now = performance.now();
          if (now - last > 250) {
            const percent = size ? Math.min(100, Math.floor(100 * bytes / size)) + "%" : "Downloading...";
            job.progress(percent + " " + Math.round(bytes / Math.max(1, now - start)) + " kB/s");
            last = now;
          }
        }
        blob = new Blob(chunks, { type: response.headers.get("content-type") || "" });
      } else blob = await response.blob();
      const ext = {
        "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
        "image/gif": "gif", "image/avif": "avif", "image/apng": "png"
      }[blob.type.split(";")[0]];
      if (!ext) continue;
      // Decode only to validate. Save the unchanged response, including animation.
      const bitmap = await createImageBitmap(blob);
      const pixels = bitmap.width * bitmap.height;
      bitmap.close();
      if (!artwork) return { url, blob, ext };
      // A higher-quality URL can still return a small placeholder with HTTP 200.
      if (!best || pixels > best.pixels) best = {url, blob, ext, pixels};
    } catch {
      // A missing, redirected or undecodable original may still have a valid preview.
    }
  }
  return best;
}

function imageFilename(message, image) {
  if (Number.isInteger(message.batchIndex) && message.batchIndex >= 1 && message.batchIndex <= 999) {
    return String(message.batchIndex).padStart(2, "0") + "." + image.ext;
  }
  if (message.artwork && message.site !== "youtube") {
    const title = String(message.title || message.site || "Video");
    const stem = Array.from(title.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").trim()).slice(0,80).join("");
    return (stem.replace(/^[. ]+/, "") || "Video") + "_thumbnail." + image.ext;
  }
  if (message.site === "instagram") {
    if (!/^[\w-]{1,64}$/.test(message.postID) || !Number.isInteger(message.imageNumber) ||
        message.imageNumber < 1 || message.imageNumber > 20) throw new Error("Invalid Instagram image");
    return "instagram_" + message.postID + "_" + message.imageNumber +
      (message.frame ? "_frame." : ".") + image.ext;
  }
  if (message.site === "youtube") return new URL(image.url).pathname.split("/")[2] + "_thumbnail." + image.ext;
  if (message.site === "x") {
    const { username, postID, imageNumber } = message;
    if (!/^\w{1,15}$/.test(username) || !/^\d{1,20}$/.test(postID) ||
        !/^[1-9]\d*$/.test(imageNumber)) throw new Error("Invalid photo details");
    return username + "_" + postID + "_" + imageNumber + "." + image.ext;
  }
  const { title } = message;
  const stem = String(title || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ").trim().replace(/^[. ]+/, "");
  let safe = Array.from(stem).slice(0, 80).join("").replace(/[. ]+$/, "") || "Reddit image";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) safe = "_" + safe;
  const name = new URL(image.url).pathname.split("/").pop();
  const id = name.split(".")[0].replace(/[^a-z0-9]/gi, "").slice(-10) || crypto.randomUUID().slice(0, 8);
  return safe + " [" + id + "]." + image.ext;
}

function downloadState(id) {
  return new Promise(resolve => {
    function check(state) {
      if (state === "in_progress") return;
      chrome.downloads.onChanged.removeListener(changed);
      resolve(state === "complete" ? { saved: true } : { error: "The image download was interrupted." });
    }
    function changed(delta) {
      if (delta.id === id && delta.state) check(delta.state.current);
    }
    chrome.downloads.onChanged.addListener(changed);
    // A small file can finish before the listener is registered.
    chrome.downloads.search({ id }).then(items => check(items[0]?.state), () => check());
  });
}

async function openViewer(type, url, post, audio) {
  const viewer = new URL(chrome.runtime.getURL("viewer.html"));
  const params = new URLSearchParams({ type, url });
  if (post) params.set("post", post);
  if (audio === false) params.set("audio", "0");
  viewer.hash = params.toString();
  await chrome.tabs.create({ url: viewer.href });
  return { opened: true };
}

async function handleMedia(message, job) {
  if (message.site === "youtube" && message.type === "video") {
    if (message.action !== "openMedia" || !/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(message.url))
      return { error: "Invalid YouTube video." };
    await chrome.tabs.create({ url: message.url });
    return { opened: true };
  }
  if (message.site === "instagram" && message.type === "video" && message.action === "openMedia") {
    const reply = await chrome.runtime.sendNativeMessage(host, {
      action: "resolveInstagram", url: message.url, videoNumber: message.videoNumber
    }).catch(error => ({ error: connectionError(error) }));
    if (reply.error) return reply;
    if (!imageCandidates(reply.url, "instagram").length || !new URL(reply.url).pathname.endsWith(".mp4"))
      return { error: "Instagram did not provide a direct MP4." };
    return openViewer("video", reply.url, message.url, reply.audio);
  }
  if (message.site === "x" && message.type !== "image") {
    if (message.action !== "openMedia" || message.type !== "video") return { error: "Unsupported media." };
    const { url, videoNumber, mediaId } = message;
    const reply = await chrome.runtime.sendNativeMessage(host, {
      action: "resolveX", url, videoNumber, mediaId
    }).catch(error => ({ error: connectionError(error) }));
    if (reply.error) return reply;
    const direct = new URL(reply.url);
    if (direct.origin !== "https://video.twimg.com" || direct.username || direct.password ||
        !/\.mp4$/i.test(direct.pathname)) return { error: "X did not provide a direct MP4." };
    return openViewer("video", direct.href, message.url, reply.audio);
  }
  if (message.action === "openMedia" && message.type === "video" && message.site === "general") {
    const url = new URL(message.url);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
        /\.(m3u8|mpd)([?#]|$)/i.test(url.pathname + url.search)) {
      return { error: "No direct video file URL is available for this stream." };
    }
    await chrome.tabs.create({ url: url.href });
    return { opened: true };
  }
  if (message.action === "openMedia" && message.type === "video") {
    const url = new URL(message.url);
    if (!["https://packaged-media.redd.it", "https://v.redd.it"].includes(url.origin) ||
        url.username || url.password || !/^\/[a-z0-9]+\/.+\.mp4$/i.test(url.pathname)) {
      return { error: "Reddit did not provide a direct MP4 for this video." };
    }
    const hasAudio = !/\/(?:DASH|CMAF)_\d+\.mp4/i.test(url.pathname);
    return openViewer("video", url.href, message.post, hasAudio);
  }
  let image;
  try {
    if (message.frame && message.site === "instagram" && message.action === "downloadImage") {
      if (!message.url.startsWith("data:image/png;base64,")) throw Error("Invalid video frame.");
      const blob = await (await fetch(message.url)).blob();
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
      image = {blob, ext:"png"};
    } else image = await readImage(message.url, message.site, job, message.artwork);
  }
  catch (error) { return {error:error.message}; }
  if (!image) return { error: message.artwork ? "Thumbnail unavailable." : "Could not load the original image or its preview." };
  if (message.action === "openMedia") {
    return openViewer("image", image.url, message.post);
  }
  let targetFormat = message.format;
  if (!targetFormat && message.action === "downloadImage") {
    const { imageFormat } = await chrome.storage.local.get({ imageFormat: "Original" });
    targetFormat = String(imageFormat || "original").toLowerCase();
  }
  if (targetFormat && targetFormat !== "original") {
    const mime = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[targetFormat];
    if (!mime) return { error: "Unsupported image format." };
    const bitmap = await createImageBitmap(image.blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (targetFormat === "jpg") {
      context.fillStyle = "white";
      context.fillRect(0, 0, bitmap.width, bitmap.height);
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    image.blob = await canvas.convertToBlob({ type: mime, quality: 0.95 });
    if (image.blob.type !== mime) return { error: "Chrome cannot encode this format." };
    image.ext = targetFormat;
  }
  // Use the validated bytes so a second network response cannot save an error page.
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(image.blob);
  });
  if (message.action === "copyImage") return { png: data };
  if (job?.controller.signal.aborted) return { error: "Cancelled" };
  const rawFolder = (await chrome.storage?.local.get({ folder: "" }))?.folder || "";
  const isRelative = rawFolder && !/^[a-zA-Z]:/.test(rawFolder) && !rawFolder.startsWith("/") && !rawFolder.startsWith("\\");
  const baseFolder = isRelative ? rawFolder.replaceAll("\\", "/").replace(/\/+$/, "") : "";
  const safeBatch = message.batchFolder
    ? String(message.batchFolder).replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+/, "").slice(0, 60) || "post"
    : "";
  const parts = [];
  if (baseFolder) parts.push(baseFolder);
  if (safeBatch) parts.push("MediaGrab", safeBatch);
  const filename = (parts.length ? parts.join("/") + "/" : "") + imageFilename(message, image);
  const id = await chrome.downloads.download({
    url: data, filename, conflictAction: "uniquify"
  });
  if (job) {
    job.id = id;
    if (job.controller.signal.aborted) await chrome.downloads.cancel(id);
  }
  const result = await downloadState(id);
  if (job && result.saved) result.file = { id };
  if (safeBatch && rawFolder && !isRelative && result.saved) {
    result.locationNote = "Images saved to Downloads/MediaGrab/" + safeBatch;
  }
  return result;
}
