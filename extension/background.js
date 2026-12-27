const host = "com.media_grabber.host";
importScripts("config.js", "media.js", "history.js");
function openSetup() {
  return chrome.tabs.create({ url:chrome.runtime.getURL("welcome.html") });
}
function companionState(missing) {
  chrome.storage.local.set({companionMissing:missing});
}
const origins = ["http://*/*", "https://*/*"];
// Chrome persists the permission even when its prompt closes our popup.
// Serialize permission events, startup recovery and popup requests so a
// delayed grant cannot race an unregister or create duplicate scripts.
let modeQueue = Promise.resolve();
function syncGeneralMode(turnOff = false) {
  const operation = modeQueue.then(async () => {
    if (turnOff) await chrome.permissions.remove({origins});
    const enabled = await chrome.permissions.contains({origins});
    const id = "general-media";
    const scripts = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
    const script = {
      id, matches:origins, persistAcrossSessions:true,
      excludeMatches:[...chrome.runtime.getManifest().content_scripts.flatMap(c => c.matches),
        "*://*.pinterest.com/*", "*://*.facebook.com/*"],
      js:["ui.js","shared.js","general.js"], runAt:"document_start"
    };
    if (enabled) {
      if (!scripts.length) await chrome.scripting.registerContentScripts([script]);
      else if (["matches","excludeMatches","js","runAt"].some(key =>
        JSON.stringify(scripts[0][key]) !== JSON.stringify(script[key]))) {
        await chrome.scripting.updateContentScripts([script]);
      }
    } else if (scripts.length) {
      await chrome.scripting.unregisterContentScripts({ids:[id]});
    }
    await chrome.storage.local.set({generalEnabled:enabled});
    return enabled;
  });
  modeQueue = operation.catch(async error => {
    console.error("Could not synchronize general mode", error);
    await chrome.storage.local.set({generalEnabled:false});
  });
  return operation;
}
const refreshGeneralMode = () => { syncGeneralMode(); };
chrome.runtime.onInstalled.addListener(refreshGeneralMode);
chrome.runtime.onStartup.addListener(refreshGeneralMode);
chrome.permissions.onAdded.addListener(refreshGeneralMode);
chrome.permissions.onRemoved.addListener(refreshGeneralMode);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.action !== "generalMode" || sender.url !== chrome.runtime.getURL("popup.html")) return;
  syncGeneralMode(message.enable === false).then(enabled => respond({ok:true, enabled}),
    () => respond({ok:false}));
  return true;
});

let activePort = null;
let probePort = null;
let imageJob;
let sourceTab;
let portReady = false;
let cancelRequested = false;

function stopProbe() {
  if (!probePort) return;
  const p = probePort;
  probePort = null;
  try { p.postMessage({ action: "cancel" }); } catch {}
  try { p.disconnect(); } catch {}
}

function connectionError(error) {
  if (/not found|not registered/i.test(error?.message)) {
    companionState(true);
    return "The companion is not installed. Run MediaGrabSetup.exe, then check again.";
  }
  return "Chrome lost contact with the companion. Check the companion and try again.";
}

let currentStatus;

async function readStatus() {
  if (currentStatus) return currentStatus;
  try {
    const stored = await chrome.storage?.session?.get("download");
    return currentStatus ?? stored?.download ?? {};
  } catch {
    return currentStatus ?? {};
  }
}

async function setStatus(running, text, file) {
  currentStatus = { running, text, file };
  if (sourceTab != null && running) chrome.tabs.sendMessage(sourceTab, {
    action: "downloadStatus", state: currentStatus
  }).catch(() => {});
  // The popup may close at any time. Keep the native port independent of it.
  chrome.runtime.sendMessage({ action: "downloadStatus", state: currentStatus }).catch(() => {});
  try {
    await chrome.storage?.session?.set({ download: currentStatus });
  } catch {
    // The worker still owns the status while the download is active.
  }
}

async function startDownload({ url, videoNumber, mediaId, format, height, trim }, respond, tab) {
  if (activePort || imageJob) {
    respond({ error: "Another download is already running." });
    return;
  }
  sourceTab = tab;
  let port;
  async function finish(reply) {
    if (port && port !== activePort) return;
    activePort = null;
    const error = reply?.error || "The companion returned no file path.";
    const file = reply?.path ? { path: reply.path } : undefined;
    if (file) {
      recordDownload(file);
      const { autoOpen, folder } = await chrome.storage.local.get({ autoOpen: false, folder: "" });
      if (autoOpen) {
        chrome.runtime.sendNativeMessage(host, { action: "show", path: file.path, folder }).catch(() => {});
      }
    }
    setStatus(false, reply?.path || error, file);
    respond(file ? { saved: true, file } : { error });
  }
  try {
    const defaults = await chrome.storage.local.get({
      folder: "",
      videoFormat: "MP4",
      resolution: "1080p",
      companionCapabilities: null,
    });
    if (trim && Array.isArray(defaults.companionCapabilities) && !defaults.companionCapabilities.includes("trim")) {
      respond({ error: "Update MediaGrab to use trimming." });
      return;
    }
    const resMap = { Best: 0, "4K": 2160, "1080p": 1080, "720p": 720 };
    if (format === undefined) {
      format = defaults.videoFormat === "MP4" ? "best" : defaults.videoFormat.toLowerCase();
    }
    if (height === undefined) {
      height = resMap[defaults.resolution] ?? 0;
    }
    port = chrome.runtime.connectNative(host);
    activePort = port;
    portReady = cancelRequested = false;
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      finish({ error: connectionError(error) });
    });
    port.onMessage.addListener(reply => {
      if (!reply.progress) companionState(false);
      if (reply.progress) {
        if (activePort === port) setStatus(true, reply.progress);
        return;
      }
      finish(reply);
      port.disconnect();
    });
    setStatus(true, "Downloading...");
    const folder = defaults.folder || "";
    if (activePort !== port) return;
    const payload = { action: "download", url, videoNumber, mediaId, format, height, folder };
    if (trim) payload.trim = trim;
    port.postMessage(payload);
    if (cancelRequested) port.postMessage({ action: "cancel" });
    portReady = true;
  } catch (error) {
    finish({ error: connectionError(error) });
    port?.disconnect();
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "editorSession") return;
  let nativePort = null;
  let closed = false;
  let gotTerminal = false;

  const safePost = msg => {
    if (!closed) {
      try { port.postMessage(msg); } catch {}
    }
  };

  port.onMessage.addListener(async msg => {
    if (!msg || typeof msg !== "object") return;
    if (msg.action === "start") {
      if (nativePort) {
        try { nativePort.postMessage({ action: "close" }); } catch {}
        try { nativePort.disconnect(); } catch {}
        nativePort = null;
      }
      gotTerminal = false;
      const { companionMissing, companionCapabilities, folder } = await chrome.storage.local.get({
        companionMissing: false,
        companionCapabilities: null,
        folder: "",
      });
      if (companionMissing) {
        safePost({ event: "error", missing: true, error: "The companion is not installed. Run MediaGrabSetup.exe to use the editor." });
        return;
      }
      if (Array.isArray(companionCapabilities) && !companionCapabilities.includes("editor")) {
        safePost({ event: "error", outdated: true, error: "Update MediaGrab to use the editor." });
        return;
      }
      try {
        nativePort = chrome.runtime.connectNative(host);
        nativePort.onMessage.addListener(reply => {
          if (reply && !reply.progress) companionState(false);
          if (/unsupported action/i.test(reply?.error || "")) {
            gotTerminal = true;
            chrome.storage.local.set({
              companionCapabilities: Array.isArray(companionCapabilities)
                ? companionCapabilities.filter(c => c !== "editor")
                : [],
            }).catch(() => {});
            safePost({ event: "error", outdated: true, error: "Update MediaGrab to use the editor." });
            return;
          }
          if (reply?.event === "error" || reply?.event === "cancelled") {
            gotTerminal = true;
          }
          if (reply?.event === "exportDone" && reply.path) {
            recordDownload({ path: reply.path });
          }
          safePost(reply);
        });
        nativePort.onDisconnect.addListener(() => {
          const err = chrome.runtime.lastError;
          nativePort = null;
          if (!closed && !gotTerminal && err) {
            safePost({
              event: "error",
              missing: /not found|not registered/i.test(err.message),
              error: connectionError(err),
            });
          }
        });
        nativePort.postMessage({
          action: "editSession",
          url: msg.url,
          path: msg.path,
          videoNumber: msg.videoNumber,
          mediaId: msg.mediaId,
          folder: folder || "",
        });
      } catch (err) {
        safePost({ event: "error", error: connectionError(err) });
      }
      return;
    }
    if (nativePort) {
      try { nativePort.postMessage(msg); } catch {}
    }
  });

  port.onDisconnect.addListener(() => {
    closed = true;
    if (nativePort) {
      const p = nativePort;
      nativePort = null;
      try { p.postMessage({ action: "close" }); } catch {}
      try { p.disconnect(); } catch {}
    }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === "openEditor") {
    if (message.path && !message.url) {
      const m = String(message.path).trim().match(/\.([a-z0-9]+)$/i);
      const allowed = new Set([
        "mp4", "m4v", "webm", "mkv", "mov", "avi", "flv", "wmv", "ts", "ogv",
        "mp3", "m4a", "wav", "ogg", "opus", "aac", "flac", "wma",
      ]);
      if (!m || !allowed.has(m[1].toLowerCase())) {
        sendResponse({ error: "Only video and audio files can be opened in the editor." });
        return false;
      }
    }
    const key = "editor_" + crypto.randomUUID();
    const payload = {
      url: message.url,
      path: message.path,
      videoNumber: message.videoNumber,
      mediaId: message.mediaId,
      defaultFormat: message.defaultFormat,
    };
    chrome.storage.session.set({ [key]: payload })
      .then(() => chrome.tabs.create({ url: chrome.runtime.getURL("editor.html?session=" + encodeURIComponent(key)) }))
      .then(() => sendResponse({ ok: true }), () => sendResponse({ error: "Could not open the editor." }));
    return true;
  }
  if (message?.action === "setup") {
    openSetup().then(() => sendResponse({}));
    return true;
  }
  if (message?.action === "getDownloadStatus") {
    readStatus().then(sendResponse);
    return true;
  }
  if (message?.action === "cancelProbe") {
    stopProbe();
    sendResponse({});
    return;
  }
  if (message?.action === "probe") {
    stopProbe();
    chrome.storage.local.get({ companionMissing: false, companionCapabilities: null }).then(({ companionMissing, companionCapabilities }) => {
      if (companionMissing) {
        sendResponse({ error: "Companion not detected.", missing: true });
        return;
      }
      if (Array.isArray(companionCapabilities) && !companionCapabilities.includes("probe")) {
        sendResponse({ error: "Update MediaGrab to use this", outdated: true });
        return;
      }
      let port;
      let done = false;
      function finish(reply) {
        if (done) return;
        done = true;
        if (probePort === port) probePort = null;
        if (/unsupported action/i.test(reply?.error || "")) {
          chrome.storage.local.set({
            companionCapabilities: Array.isArray(companionCapabilities)
              ? companionCapabilities.filter(c => c !== "probe")
              : []
          }).catch(() => {});
          sendResponse({ error: "Update MediaGrab to use this", outdated: true });
          return;
        }
        sendResponse(reply || { error: "Could not inspect this link." });
      }
      try {
        port = chrome.runtime.connectNative(host);
        probePort = port;
        port.onDisconnect.addListener(() => {
          const error = chrome.runtime.lastError;
          if (!done) finish({ error: connectionError(error), missing: /not found|not registered/i.test(error?.message) });
        });
        port.onMessage.addListener(reply => {
          companionState(false);
          finish(reply);
          try { port.disconnect(); } catch {}
        });
        port.postMessage({
          action: "probe",
          url: message.url,
          videoNumber: message.videoNumber,
          mediaId: message.mediaId,
        });
      } catch (error) {
        finish({ error: connectionError(error) });
        try { port?.disconnect(); } catch {}
      }
    });
    return true;
  }
  if (message?.action === "cancel") {
    stopProbe();
    if (activePort && !portReady) cancelRequested = true;
    else activePort?.postMessage({ action: "cancel" });
    imageJob?.controller.abort();
    if (imageJob?.id != null) chrome.downloads.cancel(imageJob.id).catch(() => {});
    sendResponse({});
    return;
  }
  if (message?.action === "pickFolder") {
    chrome.runtime.sendNativeMessage(host, { action: "pickFolder" }, reply => {
      const error = chrome.runtime.lastError;
      if (error) sendResponse({ error: connectionError(error) });
      else sendResponse(reply || {});
    });
    return true;
  }
  if (message?.action === "show") {
    readStatus().then(async state => {
      const file = message.file || state.file;
      if (file?.id != null) await chrome.downloads.show(file.id);
      else if (file?.path) {
        const { folder } = await chrome.storage.local.get({ folder: "" });
        return chrome.runtime.sendNativeMessage(host, { action: "show", path: file.path, folder });
      }
      return {};
    }).then(sendResponse, () => sendResponse({ error: "Could not locate the file." }));
    return true;
  }
  if (message?.action === "copyImage" && message.type === "image") {
    handleMedia({...message, format:"png"}).then(sendResponse, () => sendResponse({error:"Could not copy image."}));
    return true;
  }
  if (message?.action === "downloadImage") {
    if (activePort || imageJob) {
      sendResponse({ error: "Another download is already running." });
      return;
    }
    sourceTab = sender.tab?.id;
    imageJob = { controller: new AbortController(), progress: text => setStatus(true, text) };
    setStatus(true, "Downloading...");
    handleMedia(message, imageJob).catch(() => ({ error: "Chrome could not save this image." })).then(async reply => {
      if (imageJob.controller.signal.aborted && !reply.saved) reply = { error: "Cancelled" };
      imageJob = null;
      if (reply.saved && reply.file?.id != null) {
        const { autoOpen } = await chrome.storage.local.get({ autoOpen: false });
        if (autoOpen) chrome.downloads.show(reply.file.id).catch(() => {});
      }
      setStatus(false, reply.saved ? "Saved" : reply.error, reply.file);
      sendResponse(reply);
    });
    return true;
  }
  if (message?.action === "openMedia") {
    handleMedia(message).then(sendResponse, () => sendResponse({
      error: message.action === "openMedia" ? "Could not open this media." : "Chrome could not save this image."
    }));
    return true;
  }
  if (message?.action === "downloadAll") {
    if (activePort || imageJob) {
      sendResponse({ error: "Another download is already running." });
      return;
    }
    sourceTab = sender.tab?.id;
    const runBrowserZip = () => {
      imageJob = { controller: new AbortController(), progress: text => setStatus(true, text) };
      setStatus(true, "Creating ZIP...");
      downloadAllBrowser(message, imageJob).catch(err => ({ error: err?.message || "Could not create ZIP." })).then(reply => {
        imageJob = null;
        if (reply?.incomplete) {
          setStatus(false, `${reply.included} of ${reply.total} ready`);
          sendResponse(reply);
          return;
        }
        const msg = reply?.saved
          ? `${reply.included} of ${reply.total} saved`
          : (reply?.error || "Could not create ZIP.");
        setStatus(false, msg, reply?.file);
        sendResponse({ ...reply, error: reply?.saved ? undefined : msg });
      });
    };
    const allImages = Array.isArray(message.items) && message.items.every(it => it.type === "image");
    chrome.storage.local.get({ companionMissing: false, companionCapabilities: null, folder: "" }).then(({ companionMissing, companionCapabilities, folder }) => {
      const hasDownloadAll = Array.isArray(companionCapabilities) && companionCapabilities.includes("downloadAll");
      if (companionMissing) return runBrowserZip();
      if (Array.isArray(companionCapabilities) && !hasDownloadAll) {
        if (allImages) return runBrowserZip();
        const msg = "Update MediaGrab to use this";
        setStatus(false, msg);
        sendResponse({ error: msg });
        return;
      }
      let port;
      let fellBack = false;
      function finishAll(reply) {
        if (port && port !== activePort) return;
        activePort = null;
        if (fellBack) return;
        if (/unsupported action/i.test(reply?.error || "")) {
          chrome.storage.local.set({ companionCapabilities: [] }).catch(() => {});
          if (allImages) {
            fellBack = true;
            return runBrowserZip();
          }
          const msg = "Update MediaGrab to use this";
          setStatus(false, msg);
          sendResponse({ error: msg });
          return;
        }
        if (reply?.incomplete) {
          setStatus(false, `${reply.included} of ${reply.total} ready`);
          sendResponse(reply);
          return;
        }
        const file = reply?.path ? { path: reply.path } : undefined;
        if (file) recordDownload(file);
        const msg = file
          ? `${reply.included} of ${reply.total} saved`
          : (reply?.error || "Could not create ZIP.");
        setStatus(false, msg, file);
        sendResponse(file ? { saved: true, file, included: reply.included, total: reply.total, missing: reply.missing } : { error: msg });
      }
      try {
        port = chrome.runtime.connectNative(host);
        activePort = port;
        portReady = cancelRequested = false;
        port.onDisconnect.addListener(() => {
          const error = chrome.runtime.lastError;
          if (/not found|not registered/i.test(error?.message)) {
            companionState(true);
            activePort = null;
            fellBack = true;
            runBrowserZip();
          } else {
            finishAll({ error: connectionError(error) });
          }
        });
        port.onMessage.addListener(reply => {
          if (!reply.progress) companionState(false);
          if (reply.progress) {
            if (activePort === port) setStatus(true, reply.progress);
            return;
          }
          finishAll(reply);
          port.disconnect();
        });
        setStatus(true, "Creating ZIP...");
        port.postMessage({
          action: "downloadAll",
          items: message.items,
          name: message.name,
          folder: folder || "",
          allowIncomplete: Boolean(message.allowIncomplete),
        });
        if (cancelRequested) port.postMessage({ action: "cancel" });
        portReady = true;
      } catch (error) {
        finishAll({ error: connectionError(error) });
        port?.disconnect();
      }
    });
    return true;
  }
  if (message?.action === "download") {
    if (sender.tab) {
      startDownload(message, sendResponse, sender.tab.id);
    } else {
      startDownload(message, () => {}).then(() => sendResponse(currentStatus ?? {}));
    }
    return true;
  }
  if (message?.action !== "ping") return;

  chrome.runtime.sendNativeMessage(host, { action: "ping" }, reply => {
    const error = chrome.runtime.lastError;
    if (!error) {
      companionState(false);
      chrome.storage.local.set({
        companionCapabilities: Array.isArray(reply?.capabilities) ? reply.capabilities : []
      }).catch(() => {});
      sendResponse(reply);
      if (reply?.updateDue) {
        chrome.runtime.sendNativeMessage(host, { action: "update" }).catch(() => {});
      }
    } else {
      sendResponse({ error: connectionError(error), missing: /not found|not registered/i.test(error.message) });
    }
  });
  return true;
});
