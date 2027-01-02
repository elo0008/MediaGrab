const host = "com.media_grabber.host";
if (typeof importScripts === "function") {
  importScripts("config.js", "media.js", "history.js");
}
const isFirefox = Boolean(chrome.runtime?.getURL?.("").startsWith("moz-extension:"));
function portDisconnectError(port) {
  return port?.error || chrome.runtime.lastError || null;
}
function isCompanionMissingError(error) {
  return /not found|not registered|no such native application/i.test(error?.message || "");
}

function openSetup() {
  return chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
}
function companionState(missing) {
  chrome.storage.local.set({ companionMissing: missing });
}

const origins = ["http://*/*", "https://*/*"];
// Chrome persists the permission even when its prompt closes our popup.
// Serialize permission events, startup recovery and popup requests so a
// delayed grant cannot race an unregister or create duplicate scripts.
let modeQueue = Promise.resolve();
function syncGeneralMode(turnOff = false) {
  const operation = modeQueue.then(async () => {
    if (turnOff) await chrome.permissions.remove({ origins });
    const enabled = await chrome.permissions.contains({ origins });
    const id = "general-media";
    const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
    const script = {
      id, matches: origins, persistAcrossSessions: true,
      excludeMatches: [...chrome.runtime.getManifest().content_scripts.flatMap(c => c.matches),
        "*://*.pinterest.com/*", "*://*.facebook.com/*"],
      js: ["ui.js", "queue.js", "shared.js", "general.js"], runAt: "document_start"
    };
    if (enabled) {
      if (!scripts.length) await chrome.scripting.registerContentScripts([script]);
      else if (["matches", "excludeMatches", "js", "runAt"].some(key =>
        JSON.stringify(scripts[0][key]) !== JSON.stringify(script[key]))) {
        await chrome.scripting.updateContentScripts([script]);
      }
    } else if (scripts.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    }
    await chrome.storage.local.set({ generalEnabled: enabled });
    return enabled;
  });
  modeQueue = operation.catch(async error => {
    console.error("Could not synchronize general mode", error);
    await chrome.storage.local.set({ generalEnabled: false });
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
  syncGeneralMode(message.enable === false).then(enabled => respond({ ok: true, enabled }),
    () => respond({ ok: false }));
  return true;
});

let probePort = null;
function stopProbe() {
  if (!probePort) return;
  const p = probePort;
  probePort = null;
  try { p.postMessage({ action: "cancel" }); } catch {}
  try { p.disconnect(); } catch {}
}

let platformOsPromise = null;
function getPlatformOs() {
  if (!platformOsPromise) {
    platformOsPromise = (chrome.runtime.getPlatformInfo?.() || Promise.resolve({ os: "win" }))
      .then(info => {
        const os = info?.os || "win";
        chrome.storage.local.set({ platformOs: os }).catch(() => {});
        return os;
      })
      .catch(() => "win");
  }
  return platformOsPromise;
}
let cachedPlatformOs = "win";
getPlatformOs().then(os => { cachedPlatformOs = os; });

function companionMissingMessage(suffix = "then check again.") {
  return cachedPlatformOs === "linux"
    ? `The companion is not installed. Install the MediaGrab .deb package (or run install.sh from the tar.gz), ${suffix}`
    : `The companion is not installed. Run MediaGrabSetup.exe, ${suffix}`;
}

function connectionError(error) {
  if (isCompanionMissingError(error)) {
    companionState(true);
    return companionMissingMessage("then check again.");
  }
  return isFirefox
    ? "Firefox lost contact with the companion. Check the companion and try again."
    : "Chrome lost contact with the companion. Check the companion and try again.";
}

// ---------------------------------------------------------------------------
// Multi-download queue engine (Phase 1: up to 3 active, rest queued FIFO)
// ---------------------------------------------------------------------------
const MAX_ACTIVE_DOWNLOADS = 3;
const MAX_FINISHED_JOBS = 25;
const QUEUE_STORAGE_KEY = "downloadQueue";
const BATCH_STORAGE_KEY = "downloadBatch";

const jobs = new Map();     // jobId -> serializable job record
const handles = new Map();  // jobId -> { port, portReady, cancelRequested, controller, id, respond }
let batch = { active: false, ids: [], clearedDone: 0, clearedFailed: 0 };
let currentStatus = null;
let persistTimer = null;
let queueHydrated = false;
let hydratePromise = null;

function batchAddJob(id) {
  const hasBusy = [...jobs.values()].some(j => j.id !== id && (j.status === "active" || j.status === "queued"));
  if (!batch.active && !hasBusy) {
    batch = { active: true, ids: [id], clearedDone: 0, clearedFailed: 0 };
    return;
  }
  batch.active = true;
  if (!batch.ids.includes(id)) batch.ids.push(id);
}

function batchRemoveId(id) {
  batch.ids = batch.ids.filter(x => x !== id);
}

function batchSyncIdle() {
  const hasBusy = [...jobs.values()].some(j => j.status === "active" || j.status === "queued");
  if (!hasBusy) batch.active = false;
}

function batchSnapshot() {
  return {
    active: batch.active,
    ids: batch.ids.slice(),
    clearedDone: batch.clearedDone,
    clearedFailed: batch.clearedFailed,
  };
}

function isTerminal(status) {
  return status === "completed" || status === "failed" || status === "cancelled" ||
         status === "incomplete" || status === "interrupted";
}

function activeJobs() {
  return [...jobs.values()].filter(j => j.status === "active");
}

function queuedJobs() {
  return [...jobs.values()]
    .filter(j => j.status === "queued")
    .sort((a, b) => a.createdAt - b.createdAt);
}

function newestJobForUI() {
  const active = activeJobs().sort((a, b) => b.createdAt - a.createdAt);
  if (active.length) return active[0];
  const queued = [...jobs.values()].filter(j => j.status === "queued").sort((a, b) => b.createdAt - a.createdAt);
  if (queued.length) return queued[0];
  const all = [...jobs.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  return all[0] || null;
}

function buildLegacyStatus(job) {
  if (!job) return {};
  const running = job.status === "active" || job.status === "queued";
  const text = job.status === "completed"
    ? (job.file?.path || job.progress || "Saved")
    : (job.status === "failed" || job.status === "cancelled" || job.status === "interrupted"
      ? (job.error || job.progress || "Failed")
      : (job.progress || (job.status === "queued" ? "Queued..." : "Downloading...")));
  return {
    running,
    text,
    file: job.status === "completed" ? job.file : undefined,
    id: job.id,
  };
}

function parseJobProgress(job, rawText) {
  const text = String(rawText || "").trim();
  job.progress = text;
  const pctMatch = text.match(/([\d.]+)%/);
  if (pctMatch) {
    const pct = Math.max(0, Math.min(100, Number(pctMatch[1])));
    const speedRaw = text.replace(pctMatch[0], "").replace(/Unknown\s+B\/s/i, "").trim();
    if (job.phase === "finishing") return;
    if (typeof job.maxPercent === "number" && pct < job.maxPercent) {
      if (job.maxPercent >= 95) {
        job.phase = "finishing";
        job.percent = 100;
        job.speed = "";
      }
      return;
    }
    job.maxPercent = pct;
    job.percent = pct;
    job.speed = speedRaw;
    job.phase = pct >= 100 ? "finishing" : "downloading";
    if (job.phase === "finishing") job.speed = "";
  } else if (/convert|trim|merg|finaliz|finish|creat.*zip/i.test(text)) {
    if ((job.maxPercent || 0) > 0) {
      job.phase = "finishing";
      job.percent = 100;
      job.speed = "";
    }
  }
}

function emitQueueSnapshot(extra = {}) {
  const list = [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  const b = batchSnapshot();
  chrome.runtime.sendMessage({
    action: "downloadsUpdated",
    jobs: list,
    batch: b,
    maxActive: MAX_ACTIVE_DOWNLOADS,
    ...extra,
  }).catch(() => {});
  const tabIds = new Set(list.map(j => j.tabId).filter(id => id != null));
  if (extra.tabId != null) tabIds.add(extra.tabId);
  for (const tabId of tabIds) {
    chrome.tabs.sendMessage(tabId, {
      action: "downloadsUpdated",
      jobs: list,
      batch: b,
      maxActive: MAX_ACTIVE_DOWNLOADS,
      ...extra,
    }).catch(() => {});
  }
}

function pruneFinishedJobs() {
  const finished = [...jobs.values()]
    .filter(j => isTerminal(j.status))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (let i = MAX_FINISHED_JOBS; i < finished.length; i++) {
    jobs.delete(finished[i].id);
    handles.delete(finished[i].id);
  }
}

function persistQueue(immediate = false) {
  const write = () => {
    persistTimer = null;
    try {
      chrome.storage?.session?.set({
        [QUEUE_STORAGE_KEY]: [...jobs.values()],
        [BATCH_STORAGE_KEY]: batchSnapshot(),
        download: currentStatus || {},
      }).catch(() => {});
    } catch {
      // Worker still owns in-memory state while active.
    }
  };
  if (immediate) {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    write();
    return;
  }
  if (!persistTimer) {
    persistTimer = setTimeout(write, 200);
  }
}

function broadcastStatus(job, immediate = false) {
  const focusJob = newestJobForUI();
  currentStatus = buildLegacyStatus(focusJob);

  const jobTab = job?.tabId;
  if (jobTab != null) {
    const tabState = buildLegacyStatus(job);
    chrome.tabs.sendMessage(jobTab, {
      action: "downloadStatus",
      state: tabState,
      job,
    }).catch(() => {});
  }
  chrome.runtime.sendMessage({
    action: "downloadStatus",
    state: currentStatus,
    job,
  }).catch(() => {});
  emitQueueSnapshot({ tabId: job?.tabId ?? null });
  persistQueue(immediate);
}

async function readStatus() {
  await ensureHydrated();
  if (currentStatus) return currentStatus;
  try {
    const stored = await chrome.storage?.session?.get("download");
    return currentStatus ?? stored?.download ?? {};
  } catch {
    return currentStatus ?? {};
  }
}

function ensureHydrated() {
  if (queueHydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const stored = await chrome.storage?.session?.get([QUEUE_STORAGE_KEY, BATCH_STORAGE_KEY, "download"]);
      const savedList = Array.isArray(stored?.[QUEUE_STORAGE_KEY]) ? stored[QUEUE_STORAGE_KEY] : [];
      if (stored?.[BATCH_STORAGE_KEY] && Array.isArray(stored[BATCH_STORAGE_KEY].ids)) {
        batch = {
          active: Boolean(stored[BATCH_STORAGE_KEY].active),
          ids: stored[BATCH_STORAGE_KEY].ids.filter(id => typeof id === "string"),
          clearedDone: Number(stored[BATCH_STORAGE_KEY].clearedDone) || 0,
          clearedFailed: Number(stored[BATCH_STORAGE_KEY].clearedFailed) || 0,
        };
      }
      let resumedQueued = false;
      for (const rec of savedList) {
        if (!rec || typeof rec.id !== "string") continue;
        if (rec.status === "active") {
          // The native port / AbortController died when the service worker restarted.
          rec.status = "interrupted";
          rec.error = isFirefox
            ? "Interrupted when Firefox or the background script restarted. Use Retry to start again."
            : "Interrupted when Chrome or the worker restarted. Use Retry to start again.";
          rec.progress = "Interrupted";
          rec.updatedAt = Date.now();
        } else if (rec.status === "queued") {
          resumedQueued = true;
        }
        jobs.set(rec.id, rec);
      }
      if (jobs.size) {
        batchSyncIdle();
        currentStatus = buildLegacyStatus(newestJobForUI());
      } else if (stored?.download) {
        currentStatus = stored.download;
      }
      queueHydrated = true;
      if (resumedQueued) pumpQueue();
    } catch {
      queueHydrated = true;
    }
  })();
  return hydratePromise;
}

function createJob(kind, request, tabId, respond) {
  const now = Date.now();
  const id = "dl_" + crypto.randomUUID();
  const job = {
    id,
    kind,
    status: "queued",
    phase: "queued",
    percent: 0,
    maxPercent: 0,
    speed: "",
    title: typeof request?.title === "string" ? request.title.trim().slice(0, 200) : "",
    url: typeof request?.url === "string" ? request.url : "",
    progress: "Queued...",
    error: undefined,
    file: undefined,
    included: undefined,
    total: undefined,
    missing: undefined,
    createdAt: now,
    updatedAt: now,
    tabId: tabId ?? null,
    request,
  };
  jobs.set(id, job);
  batchAddJob(id);
  handles.set(id, { port: null, portReady: false, cancelRequested: false, controller: null, downloadId: null, respond });
  pruneFinishedJobs();
  broadcastStatus(job, true);
  return job;
}

function finalizeJob(job, patch, responsePayload) {
  if (!job || isTerminal(job.status)) return;
  const tabId = job.tabId;
  Object.assign(job, patch, { updatedAt: Date.now() });
  const h = handles.get(job.id);
  handles.delete(job.id);
  // Cancelled items leave the list and batch total immediately.
  if (job.status === "cancelled") {
    jobs.delete(job.id);
    batchRemoveId(job.id);
    batchSyncIdle();
    currentStatus = buildLegacyStatus(newestJobForUI());
    emitQueueSnapshot({ tabId, removedId: job.id });
    persistQueue(true);
  } else {
    batchSyncIdle();
    pruneFinishedJobs();
    broadcastStatus(job, true);
  }
  if (h && typeof h.respond === "function") {
    try { h.respond(responsePayload); } catch {}
  }
  pumpQueue();
}

function pumpQueue() {
  let active = activeJobs().length;
  for (const job of queuedJobs()) {
    if (active >= MAX_ACTIVE_DOWNLOADS) break;
    active += 1;
    job.status = "active";
    job.phase = "starting";
    job.percent = 0;
    job.maxPercent = 0;
    job.speed = "";
    job.updatedAt = Date.now();
    if (job.kind === "download") {
      job.progress = "Starting download...";
      broadcastStatus(job, true);
      launchCompanionDownload(job);
    } else if (job.kind === "downloadImage") {
      job.progress = "Starting download...";
      broadcastStatus(job, true);
      launchImageDownload(job);
    } else if (job.kind === "downloadAll") {
      job.progress = "Creating ZIP...";
      broadcastStatus(job, true);
      launchDownloadAll(job);
    }
  }
}

async function launchCompanionDownload(job) {
  const h = handles.get(job.id);
  if (!h) return;
  const req = job.request || {};
  let { url, videoNumber, mediaId, format, height, trim, verifyAudio } = req;

  try {
    const defaults = await chrome.storage.local.get({
      folder: "",
      videoFormat: "MP4",
      resolution: "1080p",
      companionCapabilities: null,
    });
    if (h.cancelRequested) {
      finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
      return;
    }
    if (trim && Array.isArray(defaults.companionCapabilities) && !defaults.companionCapabilities.includes("trim")) {
      const err = "Update MediaGrab to use trimming.";
      finalizeJob(job, { status: "failed", error: err, progress: err }, { error: err, id: job.id });
      return;
    }
    const resMap = { Best: 0, "4K": 2160, "1080p": 1080, "720p": 720 };
    if (format === undefined) {
      format = defaults.videoFormat === "MP4" ? "best" : defaults.videoFormat.toLowerCase();
    }
    if (height === undefined) {
      height = resMap[defaults.resolution] ?? 0;
    }

    const port = chrome.runtime.connectNative(host);
    h.port = port;
    let settled = false;

    const finish = async reply => {
      if (settled) return;
      settled = true;
      h.port = null;
      if (h.cancelRequested && !reply?.path) {
        finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
        return;
      }
      const error = reply?.error || "The companion returned no file path.";
      const file = reply?.path ? { path: reply.path } : undefined;
      if (file) {
        recordDownload(file);
        const { autoOpen, folder } = await chrome.storage.local.get({ autoOpen: false, folder: "" });
        if (autoOpen) {
          chrome.runtime.sendNativeMessage(host, { action: "show", path: file.path, folder }).catch(() => {});
        }
        finalizeJob(job, { status: "completed", file, progress: file.path }, { saved: true, file, id: job.id });
      } else {
        const st = /cancelled/i.test(error) ? "cancelled" : "failed";
        finalizeJob(job, { status: st, error, progress: error }, { error, id: job.id });
      }
    };

    port.onDisconnect.addListener(p => {
      const error = isFirefox ? portDisconnectError(p || port) : chrome.runtime.lastError;
      finish({ error: connectionError(error) });
    });
    port.onMessage.addListener(reply => {
      if (!reply.progress) companionState(false);
      if (reply.progress) {
        if (!settled && job.status === "active") {
          parseJobProgress(job, reply.progress);
          job.updatedAt = Date.now();
          broadcastStatus(job, false);
        }
        return;
      }
      finish(reply);
      try { port.disconnect(); } catch {}
    });

    const folder = defaults.folder || "";
    const payload = { action: "download", id: job.id, url, videoNumber, mediaId, format, height, folder };
    if (trim) payload.trim = trim;
    if (verifyAudio) payload.verifyAudio = true;
    port.postMessage(payload);
    h.portReady = true;
    if (h.cancelRequested) {
      try { port.postMessage({ action: "cancel" }); } catch {}
    }
  } catch (error) {
    const msg = connectionError(error);
    finalizeJob(job, { status: "failed", error: msg, progress: msg }, { error: msg, id: job.id });
    try { h.port?.disconnect(); } catch {}
  }
}

function launchImageDownload(job) {
  const h = handles.get(job.id);
  if (!h) return;
  const controller = new AbortController();
  h.controller = controller;
  const imageCtx = {
    controller,
    get id() { return h.downloadId; },
    set id(val) { h.downloadId = val; },
    progress: text => {
      if (job.status === "active") {
        job.progress = text;
        job.updatedAt = Date.now();
        broadcastStatus(job, false);
      }
    },
  };
  if (h.cancelRequested) {
    controller.abort();
    finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
    return;
  }
  handleMedia(job.request, imageCtx)
    .catch(err => ({
      error: isFirefox
        ? (err?.message || "Firefox could not save this image.")
        : "Chrome could not save this image."
    }))
    .then(async reply => {
      if ((controller.signal.aborted || h.cancelRequested) && !reply?.saved) {
        reply = { error: "Cancelled" };
      }
      if (reply?.saved && reply.file?.id != null) {
        const { autoOpen } = await chrome.storage.local.get({ autoOpen: false });
        if (autoOpen) chrome.downloads.show(reply.file.id).catch(() => {});
        finalizeJob(job, { status: "completed", file: reply.file, progress: "Saved" }, { ...reply, id: job.id });
      } else {
        const err = reply?.error || (isFirefox ? "Firefox could not save this image." : "Chrome could not save this image.");
        const st = /cancelled/i.test(err) ? "cancelled" : "failed";
        finalizeJob(job, { status: st, error: err, progress: err }, { error: err, id: job.id });
      }
    });
}

function launchDownloadAll(job) {
  const h = handles.get(job.id);
  if (!h) return;
  const message = job.request || {};
  const allImages = Array.isArray(message.items) && message.items.every(it => it.type === "image");

  const runBrowserZip = () => {
    const controller = new AbortController();
    h.controller = controller;
    if (h.cancelRequested) {
      finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
      return;
    }
    const zipCtx = {
      controller,
      get id() { return h.downloadId; },
      set id(val) { h.downloadId = val; },
      progress: text => {
        if (job.status === "active") {
          job.progress = text;
          job.updatedAt = Date.now();
          broadcastStatus(job, false);
        }
      },
    };
    job.progress = "Creating ZIP...";
    broadcastStatus(job, false);
    downloadAllBrowser(message, zipCtx)
      .catch(err => ({ error: err?.message || "Could not create ZIP." }))
      .then(reply => {
        if ((controller.signal.aborted || h.cancelRequested) && !reply?.saved) {
          finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
          return;
        }
        if (reply?.incomplete) {
          const msg = `${reply.included} of ${reply.total} ready`;
          finalizeJob(job, { status: "incomplete", progress: msg, included: reply.included, total: reply.total, missing: reply.missing }, { ...reply, id: job.id });
          return;
        }
        if (reply?.saved) {
          const msg = `${reply.included} of ${reply.total} saved`;
          finalizeJob(job, { status: "completed", file: reply.file, progress: msg, included: reply.included, total: reply.total, missing: reply.missing }, { ...reply, id: job.id });
        } else {
          const msg = reply?.error || "Could not create ZIP.";
          finalizeJob(job, { status: "failed", error: msg, progress: msg }, { error: msg, id: job.id });
        }
      });
  };

  chrome.storage.local.get({ companionMissing: false, companionCapabilities: null, folder: "" }).then(({ companionMissing, companionCapabilities, folder }) => {
    if (h.cancelRequested) {
      finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
      return;
    }
    const hasDownloadAll = Array.isArray(companionCapabilities) && companionCapabilities.includes("downloadAll");
    if (companionMissing) return runBrowserZip();
    if (Array.isArray(companionCapabilities) && !hasDownloadAll) {
      if (allImages) return runBrowserZip();
      const msg = "Update MediaGrab to use this";
      finalizeJob(job, { status: "failed", error: msg, progress: msg }, { error: msg, id: job.id });
      return;
    }

    let port;
    let settled = false;
    let fellBack = false;
    const finishAll = reply => {
      if (settled || fellBack) return;
      settled = true;
      h.port = null;
      if (/unsupported action/i.test(reply?.error || "")) {
        chrome.storage.local.set({ companionCapabilities: [] }).catch(() => {});
        if (allImages) {
          fellBack = true;
          settled = false;
          return runBrowserZip();
        }
        const msg = "Update MediaGrab to use this";
        finalizeJob(job, { status: "failed", error: msg, progress: msg }, { error: msg, id: job.id });
        return;
      }
      if (h.cancelRequested && !reply?.path) {
        finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
        return;
      }
      if (reply?.incomplete) {
        const msg = `${reply.included} of ${reply.total} ready`;
        finalizeJob(job, { status: "incomplete", progress: msg, included: reply.included, total: reply.total, missing: reply.missing }, { ...reply, id: job.id });
        return;
      }
      const file = reply?.path ? { path: reply.path } : undefined;
      if (file) {
        recordDownload(file);
        const msg = `${reply.included} of ${reply.total} saved`;
        finalizeJob(job, { status: "completed", file, progress: msg, included: reply.included, total: reply.total, missing: reply.missing },
          { saved: true, file, included: reply.included, total: reply.total, missing: reply.missing, id: job.id });
      } else {
        const msg = reply?.error || "Could not create ZIP.";
        const st = /cancelled/i.test(msg) ? "cancelled" : "failed";
        finalizeJob(job, { status: st, error: msg, progress: msg }, { error: msg, id: job.id });
      }
    };

    try {
      port = chrome.runtime.connectNative(host);
      h.port = port;
      port.onDisconnect.addListener(p => {
        const error = isFirefox ? portDisconnectError(p || port) : chrome.runtime.lastError;
        if (isCompanionMissingError(error)) {
          companionState(true);
          h.port = null;
          fellBack = true;
          runBrowserZip();
        } else {
          finishAll({ error: connectionError(error) });
        }
      });
      port.onMessage.addListener(reply => {
        if (!reply.progress) companionState(false);
        if (reply.progress) {
          if (!settled && job.status === "active") {
            job.progress = reply.progress;
            job.updatedAt = Date.now();
            broadcastStatus(job, false);
          }
          return;
        }
        finishAll(reply);
        try { port.disconnect(); } catch {}
      });
      port.postMessage({
        action: "downloadAll",
        id: job.id,
        items: message.items,
        name: message.name,
        folder: folder || "",
        allowIncomplete: Boolean(message.allowIncomplete),
      });
      h.portReady = true;
      if (h.cancelRequested) {
        try { port.postMessage({ action: "cancel" }); } catch {}
      }
    } catch (error) {
      finishAll({ error: connectionError(error) });
      try { port?.disconnect(); } catch {}
    }
  });
}

function cancelJobById(jobId) {
  const job = jobs.get(jobId);
  if (!job || isTerminal(job.status)) return false;
  const h = handles.get(jobId);
  if (job.status === "queued") {
    finalizeJob(job, { status: "cancelled", error: "Cancelled", progress: "Cancelled" }, { error: "Cancelled", id: job.id });
    return true;
  }
  if (h) {
    h.cancelRequested = true;
    if (h.port && h.portReady) {
      try { h.port.postMessage({ action: "cancel" }); } catch {}
    }
    h.controller?.abort();
    if (h.downloadId != null) {
      chrome.downloads.cancel(h.downloadId).catch(() => {});
    }
  }
  return true;
}

// Kick off hydration immediately on worker startup.
ensureHydrated();

// ---------------------------------------------------------------------------
// Separate editor session ports (never share the 3-download queue cap)
// ---------------------------------------------------------------------------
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
        const os = await getPlatformOs();
        const msg = os === "linux"
          ? "The companion is not installed. Install the MediaGrab .deb package (or run install.sh from the tar.gz) to use the editor."
          : "The companion is not installed. Run MediaGrabSetup.exe to use the editor.";
        safePost({ event: "error", missing: true, error: msg });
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
          if ((reply?.event === "exportDone" || reply?.event === "frameSaved") && reply.path) {
            recordDownload({ path: reply.path });
          }
          safePost(reply);
        });
        nativePort.onDisconnect.addListener(p => {
          const err = isFirefox ? portDisconnectError(p || nativePort) : chrome.runtime.lastError;
          nativePort = null;
          if (!closed && !gotTerminal && err) {
            safePost({
              event: "error",
              missing: isCompanionMissingError(err),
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

// ---------------------------------------------------------------------------
// Message router
// ---------------------------------------------------------------------------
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
  if (message?.action === "getDownloads") {
    ensureHydrated().then(() => {
      sendResponse({
        maxActive: MAX_ACTIVE_DOWNLOADS,
        batch: batchSnapshot(),
        jobs: [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt),
      });
    });
    return true;
  }
  if (message?.action === "retryDownload") {
    ensureHydrated().then(() => {
      const prev = jobs.get(message.id);
      if (!prev || !prev.request) {
        sendResponse({ error: "Download not found." });
        return;
      }
      if (prev.status === "active" || prev.status === "queued" || handles.has(prev.id)) {
        sendResponse({ ok: false, duplicate: true, error: "Download is already active or queued.", id: prev.id });
        return;
      }
      // Reuse the exact same job object and ID (failed -> queued -> starting -> downloading).
      prev.status = "queued";
      prev.phase = "queued";
      prev.percent = 0;
      prev.maxPercent = 0;
      prev.speed = "";
      prev.error = undefined;
      prev.file = undefined;
      prev.progress = "Queued...";
      prev.updatedAt = Date.now();
      handles.set(prev.id, {
        port: null, portReady: false, cancelRequested: false,
        controller: null, downloadId: null,
        respond: message.async ? null : sendResponse,
      });
      broadcastStatus(prev, true);
      if (message.async) {
        sendResponse({ ok: true, id: prev.id, status: prev.status });
      }
      pumpQueue();
    });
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
        port.onDisconnect.addListener(p => {
          const error = isFirefox ? portDisconnectError(p || port) : chrome.runtime.lastError;
          if (!done) finish({ error: connectionError(error), missing: isCompanionMissingError(error) });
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
  if (message?.action === "cancelAll") {
    stopProbe();
    ensureHydrated().then(() => {
      const ids = [...jobs.values()].filter(j => !isTerminal(j.status)).map(j => j.id);
      for (const id of ids) cancelJobById(id);
      sendResponse({ ok: true, count: ids.length });
    });
    return true;
  }
  if (message?.action === "clearFinished") {
    ensureHydrated().then(() => {
      const tabsToNotify = new Set();
      let removed = 0;
      for (const [id, job] of [...jobs.entries()]) {
        if (isTerminal(job.status)) {
          if (job.tabId != null) tabsToNotify.add(job.tabId);
          if (batch.ids.includes(id)) {
            batchRemoveId(id);
            if (job.status === "completed") batch.clearedDone += 1;
            else batch.clearedFailed += 1;
          }
          jobs.delete(id);
          handles.delete(id);
          removed += 1;
        }
      }
      batchSyncIdle();
      currentStatus = buildLegacyStatus(newestJobForUI());
      for (const tabId of tabsToNotify) {
        chrome.tabs.sendMessage(tabId, { action: "downloadsUpdated", jobs: [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt), batch: batchSnapshot(), maxActive: MAX_ACTIVE_DOWNLOADS }).catch(() => {});
      }
      emitQueueSnapshot();
      persistQueue(true);
      sendResponse({ ok: true, removed });
    });
    return true;
  }
  if (message?.action === "removeDownload") {
    ensureHydrated().then(() => {
      const id = typeof message.id === "string" ? message.id : "";
      const job = jobs.get(id);
      if (!job || !isTerminal(job.status)) {
        sendResponse({ ok: false });
        return;
      }
      const tabId = job.tabId;
      jobs.delete(id);
      batchRemoveId(id);
      batchSyncIdle();
      handles.delete(id);
      currentStatus = buildLegacyStatus(newestJobForUI());
      emitQueueSnapshot({ tabId, removedId: id });
      persistQueue(true);
      sendResponse({ ok: true, id });
    });
    return true;
  }
  if (message?.action === "openFile") {
    const file = message.file;
    if (file?.id != null && chrome.downloads?.open) {
      chrome.downloads.open(file.id).then(() => sendResponse({ ok: true }), () => sendResponse({ error: "Could not open file." }));
      return true;
    }
    if (file?.path) {
      chrome.storage.local.get({ folder: "" }).then(({ folder }) =>
        chrome.runtime.sendNativeMessage(host, { action: "show", path: file.path, folder })
      ).then(() => sendResponse({ ok: true }), () => sendResponse({ error: "Could not open file." }));
      return true;
    }
    sendResponse({ error: "File not available." });
    return false;
  }
  if (message?.action === "cancel") {
    stopProbe();
    ensureHydrated().then(() => {
      let targetId = typeof message.id === "string" ? message.id : null;
      if (!targetId) {
        const focus = newestJobForUI();
        if (focus && !isTerminal(focus.status)) targetId = focus.id;
      }
      const ok = targetId ? cancelJobById(targetId) : false;
      sendResponse({ ok, id: targetId });
    });
    return true;
  }
  if (message?.action === "pickFolder") {
    if (isFirefox) {
      chrome.runtime.sendNativeMessage(host, { action: "pickFolder" }).then(
        reply => sendResponse(reply || {}),
        error => sendResponse({ error: connectionError(error) })
      );
      return true;
    }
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
    handleMedia({ ...message, format: "png" }).then(sendResponse, () => sendResponse({ error: "Could not copy image." }));
    return true;
  }
  if (message?.action === "downloadImage") {
    ensureHydrated().then(() => {
      const job = createJob("downloadImage", { ...message }, sender.tab?.id ?? null, sendResponse);
      if (message.async) {
        handles.get(job.id).respond = null;
        sendResponse({ ok: true, id: job.id, status: job.status });
      }
      pumpQueue();
    });
    return true;
  }
  if (message?.action === "openMedia") {
    handleMedia(message).then(sendResponse, () => sendResponse({
      error: "Could not open this media."
    }));
    return true;
  }
  if (message?.action === "downloadAll") {
    ensureHydrated().then(() => {
      const job = createJob("downloadAll", { ...message }, sender.tab?.id ?? null, sendResponse);
      if (message.async) {
        handles.get(job.id).respond = null;
        sendResponse({ ok: true, id: job.id, status: job.status });
      }
      pumpQueue();
    });
    return true;
  }
  if (message?.action === "download") {
    ensureHydrated().then(() => {
      const isTab = Boolean(sender.tab);
      const job = createJob("download", {
        url: message.url,
        videoNumber: message.videoNumber,
        mediaId: message.mediaId,
        format: message.format,
        height: message.height,
        trim: message.trim,
        verifyAudio: Boolean(message.verifyAudio),
      }, sender.tab?.id ?? null, isTab ? sendResponse : null);
      pumpQueue();
      if (!isTab) {
        sendResponse(buildLegacyStatus(job));
      } else if (message.async) {
        handles.get(job.id).respond = null;
        sendResponse({ ok: true, id: job.id, status: job.status });
      }
    });
    return true;
  }
  if (message?.action !== "ping") return;

  if (isFirefox) {
    chrome.runtime.sendNativeMessage(host, { action: "ping" }).then(
      reply => {
        companionState(false);
        chrome.storage.local.set({
          companionCapabilities: Array.isArray(reply?.capabilities) ? reply.capabilities : []
        }).catch(() => {});
        sendResponse(reply);
        if (reply?.updateDue) {
          chrome.runtime.sendNativeMessage(host, { action: "update" }).catch(() => {});
        }
      },
      error => {
        sendResponse({ error: connectionError(error), missing: isCompanionMissingError(error) });
      }
    );
    return true;
  }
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
