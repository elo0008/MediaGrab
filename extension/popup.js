(() => {
  const views = {
    home: document.getElementById("view-home"),
    downloads: document.getElementById("view-downloads"),
    settings: document.getElementById("view-settings"),
    history: document.getElementById("view-history"),
    welcome: document.getElementById("view-welcome"),
  };

  let currentView = "home";
  let previousView = "home";

  function showView(name) {
    if (name !== currentView) previousView = currentView;
    currentView = name;
    for (const [key, node] of Object.entries(views)) {
      node.hidden = key !== name;
      node.classList.remove("view-enter");
    }
    const active = views[name];
    if (active) {
      void active.offsetWidth;
      active.classList.add("view-enter");
    }
    if (name === "history") {
      chrome.storage.local.get("history").then(data => drawHistory(data.history || []));
    }
    if (name === "settings") {
      loadSettingsUI();
    }
    if (name === "downloads") {
      refreshDownloadsQueue();
    }
  }

  let isLinux = false;
  function applyPlatformText() {
    if (!isLinux) return;
    const notice = document.querySelector("#companion-missing-notice p, #home-missing-text");
    for (const p of document.querySelectorAll("p")) {
      if (p.textContent.includes("Video and audio downloads need the Windows companion.")) {
        p.textContent = "Video and audio downloads need the Linux companion. Image tools still work.";
      }
      if (p.textContent.includes("The companion includes yt-dlp and Deno. Setup downloads and verifies FFmpeg")) {
        p.textContent = "The companion uses pinned yt-dlp and Deno binaries plus system FFmpeg to inspect, merge and convert tracks. Images work in " + UI.browserName + " alone.";
      }
    }
    for (const span of document.querySelectorAll("span")) {
      if (span.textContent.trim() === "Windows companion") span.textContent = "Linux companion";
      if (span.textContent.trim() === "2. Set up the Windows companion") span.textContent = "2. Set up the Linux companion";
    }
    const ol = document.querySelector("#view-welcome .setup-steps");
    if (ol) {
      const items = ol.querySelectorAll("li");
      if (items[0]) {
        items[0].replaceChildren("Run ", UI.el("b", "", "companion/install.sh"), " for your Linux account. No sudo is required.");
      }
      if (items[1]) {
        items[1].replaceChildren("Install ", UI.el("b", "", "ffmpeg"), " from your package manager (for example, ", UI.el("b", "", "sudo apt install ffmpeg"), ") if it is not already installed.");
      }
    }
  }
  chrome.runtime.getPlatformInfo?.().then(info => {
    isLinux = info?.os === "linux";
    applyPlatformText();
  }).catch(() => {});

  // First-open Welcome check
  chrome.storage.local.get({ welcomeSeen: false, history: [], hotkey: "Backquote" }).then(data => {
    document.getElementById("history-count").textContent = String((data.history || []).length);
    updateHotkeyDisplays(data.hotkey);
    if (!data.welcomeSeen) {
      showView("welcome");
    }
  });

  function markWelcomeSeen() {
    chrome.storage.local.set({ welcomeSeen: true }).catch(() => {});
  }

  function updateHotkeyDisplays(code) {
    const label = UI.hotkeyName(code || "Backquote");
    const homeKbd = document.getElementById("home-hotkey-kbd");
    const histTxt = document.getElementById("history-hotkey-text");
    const welcomeKey = document.getElementById("welcome-hotkey");
    welcomeKey.textContent = label;
    welcomeKey.parentElement.style.minWidth = Math.min(155, Math.max(96, 6 * label.length + 12)) + "px";
    if (homeKbd) homeKbd.textContent = label;
    if (histTxt) histTxt.textContent = label;
  }

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.theme) {
      currentSettings.theme = changes.theme.newValue || "light";
      if (currentView === "settings") renderSettingsControls();
    }
    if (changes.hotkey) updateHotkeyDisplays(changes.hotkey.newValue);
    if (changes.history) {
      const items = changes.history.newValue || [];
      document.getElementById("history-count").textContent = String(items.length);
      if (currentView === "history") drawHistory(items);
    }
  });

  const report = document.getElementById("report-issue");
  if (typeof GITHUB_ISSUES_URL === "string" && GITHUB_ISSUES_URL.trim() && URL.canParse(GITHUB_ISSUES_URL)) {
    const url = new URL(GITHUB_ISSUES_URL);
    if (url.origin === "https://github.com" && !url.username && !url.password &&
        /^\/[\w.-]+\/[\w.-]+\/issues(?:\/new(?:\/choose)?)?\/?$/.test(url.pathname)) {
      report.hidden = false;
      report.onclick = () => chrome.tabs.create({ url: url.href });
    }
  }

  const allSites = document.getElementById("all-sites");
  function displaySites(enabled) {
    allSites.setAttribute("aria-checked", String(enabled));
    allSites.style.background = enabled ? "var(--accent)" : "var(--border-strong)";
    allSites.firstElementChild.style.transform = enabled ? "translateX(20px)" : "none";
  }
  const siteNote = document.getElementById("site-note");
  function updateSites(enabled) {
    displaySites(enabled);
    siteNote.textContent = enabled ? "Reload open tabs to use the gesture." : "General mode is off.";
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.generalEnabled) updateSites(!!changes.generalEnabled.newValue);
  });
  async function syncSites(enable) {
    allSites.disabled = true;
    try {
      // The permission prompt must be started directly by the user's click.
      if (enable && !await chrome.permissions.request({origins:["http://*/*","https://*/*"]})) {
        displaySites(false);
        siteNote.textContent = "Permission declined. General mode is off.";
        return;
      }
      const reply = await chrome.runtime.sendMessage({action:"generalMode", enable});
      if (!reply.ok) throw Error();
      updateSites(reply.enabled);
      if (enable !== undefined && enable !== reply.enabled) throw Error();
    } catch { siteNote.textContent = "Could not change site permissions."; }
    finally { allSites.disabled = false; }
  }
  allSites.onclick = () => syncSites(allSites.getAttribute("aria-checked") !== "true");
  syncSites();

  // Navigation buttons (all inside popup, never opening a new tab)
  document.getElementById("open-settings").onclick = () => showView("settings");
  document.getElementById("settings-back").onclick = () => showView("home");
  document.getElementById("history").onclick = () => showView("history");
  document.getElementById("back").onclick = () => showView("home");
  document.getElementById("home-downloads-row").onclick = () => showView("downloads");
  document.getElementById("downloads-back").onclick = () => showView("home");
  document.getElementById("setup").onclick = () => showView("welcome");
  document.getElementById("settings-open-welcome").onclick = () => showView("welcome");

  document.getElementById("welcome-back").onclick = () => {
    markWelcomeSeen();
    showView(previousView === "settings" ? "settings" : "home");
  };
  document.getElementById("welcome-skip").onclick = () => {
    markWelcomeSeen();
    showView("home");
  };

  // Screen 11: Quick format pills + Smart Link Detection
  const quickFormatsEl = document.getElementById("quick-formats");
  const probeCard = document.getElementById("probe-card");
  const probeLoading = document.getElementById("probe-loading");
  const probeCancel = document.getElementById("probe-cancel");
  const probeInfo = document.getElementById("probe-info");
  const probeTitle = document.getElementById("probe-title");
  const probeMeta = document.getElementById("probe-meta");
  const probeError = document.getElementById("probe-error");

  const DEFAULT_FORMAT_OPTIONS = [
    { key: "best", label: "MP4 \u2022 Best", format: "best", height: 0 },
    { key: "1080p", label: "1080p", format: "mp4", height: 1080 },
    { key: "mp3", label: "MP3 Audio", format: "mp3", height: 0 },
  ];
  let formatOptions = [...DEFAULT_FORMAT_OPTIONS];
  let quickFormat = "best";
  let lastProbe = null;
  let lastProbeUrl = "";
  let probeNotice = "";
  let probeSeq = 0;
  let probeTimer = null;
  let probing = false;

  function isYouTubeMusicUrl(raw) {
    if (typeof raw !== "string" || !URL.canParse(raw)) return false;
    try {
      return new URL(raw).hostname.toLowerCase() === "music.youtube.com";
    } catch { return false; }
  }

  function isImageLink(raw) {
    if (typeof raw !== "string" || !URL.canParse(raw)) return false;
    try {
      const link = new URL(raw);
      return /^https?:$/.test(link.protocol) && /\.(?:jpe?g|png|gif|webp|avif)$/i.test(link.pathname);
    } catch { return false; }
  }

  function heightLabel(h) {
    if (h === 2160) return "4K";
    return h + "p";
  }

  function buildProbeOptions(probe, defaults) {
    const defFmt = (defaults?.videoFormat || "MP4").toLowerCase();
    const defLabel = defaults?.videoFormat || "MP4";
    const apiFmt = defFmt === "mp4" ? "best" : defFmt;
    if (probe.audioOnly) {
      return [
        { key: "mp3", label: "MP3 Audio", format: "mp3", height: 0 },
        { key: "m4a", label: "M4A Audio", format: "m4a", height: 0 },
        { key: "wav", label: "WAV Audio", format: "wav", height: 0 },
      ];
    }
    const opts = [];
    const heights = Array.isArray(probe.selectableHeights) && probe.selectableHeights.length
      ? probe.selectableHeights
      : (Array.isArray(probe.heights) ? probe.heights : []);
    if (probe.hasVideo) {
      const maxH = heights[0] || 0;
      const bestLabel = maxH ? defLabel + " \u2022 " + heightLabel(maxH) : defLabel + " \u2022 Best";
      opts.push({ key: "best", label: bestLabel, format: apiFmt, height: 0, displayHeight: maxH });
      for (const h of heights) {
        if (opts.length >= (probe.hasAudio ? 5 : 6)) break;
        if (h === maxH) continue;
        opts.push({ key: "h" + h, label: heightLabel(h), format: defFmt, height: h });
      }
    }
    if (probe.hasAudio) {
      opts.push({ key: "mp3", label: "MP3 Audio", format: "mp3", height: 0 });
    }
    return opts.length ? opts : [...DEFAULT_FORMAT_OPTIONS];
  }

  function chooseDefaultSelection(probe, defaults, rawUrl, options) {
    const resMap = { Best: 0, "4K": 2160, "1080p": 1080, "720p": 720 };
    const defFmt = defaults?.videoFormat || "MP4";
    const targetH = resMap[defaults?.resolution] ?? 0;
    if (isYouTubeMusicUrl(rawUrl)) {
      const mp3Opt = options.find(o => o.key === "mp3");
      if (mp3Opt) return { key: mp3Opt.key, notice: "" };
    }
    if (probe.audioOnly) {
      const isVideoDefault = ["MP4", "WebM", "MKV"].includes(defFmt);
      return {
        key: "mp3",
        notice: isVideoDefault ? `Audio only — downloading MP3 instead of ${defFmt}.` : "",
      };
    }
    if (targetH > 0) {
      const exact = options.find(o => (o.displayHeight || o.height) === targetH);
      if (exact) return { key: exact.key, notice: "" };
      const bestBelow = options
        .filter(o => (o.displayHeight || o.height) > 0 && (o.displayHeight || o.height) <= targetH)
        .sort((a, b) => (b.displayHeight || b.height) - (a.displayHeight || a.height))[0];
      if (bestBelow) return { key: bestBelow.key, notice: "" };
    }
    return { key: options[0]?.key || "best", notice: "" };
  }

  function formatSummary(probe) {
    const parts = [];
    if (probe.audioOnly) {
      parts.push("Audio only");
    } else if (probe.hasVideo) {
      const maxH = probe.heights?.[0];
      parts.push(maxH ? "Video up to " + heightLabel(maxH) : "Video");
      if (probe.hasAudio) parts.push("Audio");
    }
    if (probe.duration) {
      const m = Math.floor(probe.duration / 60);
      const s = Math.floor(probe.duration % 60);
      parts.push(m + ":" + String(s).padStart(2, "0"));
    }
    return parts.join(" \u2022 ");
  }

  function renderQuickFormats() {
    const buttons = quickFormatsEl.querySelectorAll("[data-quick-format]");
    buttons.forEach(btn => {
      const active = btn.dataset.quickFormat === quickFormat;
      btn.style.backgroundColor = active ? "var(--pill-active-bg)" : "transparent";
      btn.style.color = active ? "var(--text-primary)" : "var(--text-secondary)";
      btn.style.boxShadow = active ? "var(--shadow-pill)" : "none";
    });
  }

  function setFormatOptions(options, selectedKey) {
    formatOptions = options;
    quickFormat = selectedKey;
    quickFormatsEl.replaceChildren();
    for (const opt of options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.quickFormat = opt.key;
      btn.className = "btn-tactile py-1.5 px-2 rounded-lg text-[11px] font-semibold truncate";
      btn.textContent = opt.label;
      btn.title = opt.label;
      btn.onclick = () => {
        quickFormat = opt.key;
        renderQuickFormats();
      };
      quickFormatsEl.append(btn);
    }
    renderQuickFormats();
  }

  function resetProbeUI() {
    clearTimeout(probeTimer);
    probeSeq++;
    probing = false;
    lastProbe = null;
    lastProbeUrl = "";
    probeNotice = "";
    probeCard.hidden = true;
    probeLoading.hidden = true;
    probeInfo.hidden = true;
    probeError.hidden = true;
    setFormatOptions([...DEFAULT_FORMAT_OPTIONS], "best");
  }

  function showProbeError(msg) {
    probeCard.hidden = false;
    probeLoading.hidden = true;
    probeInfo.hidden = true;
    probeError.hidden = false;
    probeError.textContent = msg;
    probeError.title = msg;
  }

  function cancelActiveProbe() {
    clearTimeout(probeTimer);
    probeSeq++;
    if (probing) {
      probing = false;
      chrome.runtime.sendMessage({ action: "cancelProbe" }).catch(() => {});
    }
    probeLoading.hidden = true;
    if (!lastProbe && probeError.hidden) probeCard.hidden = true;
  }

  async function runProbe(rawUrl) {
    const url = (rawUrl || "").trim();
    if (!url || !URL.canParse(url) || !/^https?:\/\//i.test(url) || isImageLink(url)) {
      resetProbeUI();
      return;
    }
    if (url === lastProbeUrl && lastProbe) return;
    cancelActiveProbe();
    const seq = ++probeSeq;
    probing = true;
    lastProbe = null;
    lastProbeUrl = url;
    probeNotice = "";
    probeCard.hidden = false;
    probeLoading.hidden = false;
    probeInfo.hidden = true;
    probeError.hidden = true;
    try {
      const [reply, defaults] = await Promise.all([
        chrome.runtime.sendMessage({ action: "probe", url }),
        chrome.storage.local.get({ videoFormat: "MP4", resolution: "1080p" }),
      ]);
      if (seq !== probeSeq) return;
      probing = false;
      probeLoading.hidden = true;
      if (!reply?.ok || !reply.probe) {
        setFormatOptions([...DEFAULT_FORMAT_OPTIONS], "best");
        showProbeError(reply?.error || "Could not inspect this link.");
        return;
      }
      lastProbe = reply.probe;
      const options = buildProbeOptions(reply.probe, defaults);
      const chosen = chooseDefaultSelection(reply.probe, defaults, url, options);
      probeNotice = chosen.notice;
      setFormatOptions(options, chosen.key);
      probeTitle.textContent = reply.probe.title || "Media ready";
      probeTitle.title = probeTitle.textContent;
      probeMeta.textContent = chosen.notice || formatSummary(reply.probe);
      probeMeta.title = probeMeta.textContent;
      probeInfo.hidden = false;
      probeError.hidden = true;
    } catch {
      if (seq !== probeSeq) return;
      probing = false;
      probeLoading.hidden = true;
      setFormatOptions([...DEFAULT_FORMAT_OPTIONS], "best");
      showProbeError("Could not inspect this link.");
    }
  }

  probeCancel.onclick = cancelActiveProbe;
  setFormatOptions([...DEFAULT_FORMAT_OPTIONS], "best");

  // Screen 11: Paste button
  const urlInput = document.getElementById("url");
  // Chromium matches :focus-visible on text fields even after a mouse click.
  document.addEventListener("keydown", event => {
    if (event.key === "Tab") urlInput.parentElement.classList.add("keyboard-link");
  }, true);
  document.addEventListener("pointerdown", () => urlInput.parentElement.classList.remove("keyboard-link"), true);
  urlInput.addEventListener("input", () => {
    dismissError();
    const val = urlInput.value.trim();
    clearTimeout(probeTimer);
    if (!val || !URL.canParse(val) || !/^https?:\/\//i.test(val) || isImageLink(val)) {
      cancelActiveProbe();
      resetProbeUI();
      updateTrimAvailability();
      return;
    }
    updateTrimAvailability();
    if (val !== lastProbeUrl) {
      probeTimer = setTimeout(() => runProbe(val), 450);
    }
  });
  document.getElementById("paste-btn").onclick = async () => {
    dismissError();
    let problem = "";
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) problem = "Clipboard has no text.";
      else {
        urlInput.value = text;
        urlInput.dispatchEvent(new Event("input", {bubbles:true}));
        clearTimeout(probeTimer);
        runProbe(text);
      }
    } catch {
      problem = "Cannot read clipboard. Try Ctrl+V.";
    }
    if (problem && !running) renderDownload({text:problem});

  };

  // Screen 11: Download state
  const downloadButton = document.getElementById("download");
  const downloadBtnIcon = document.getElementById("download-btn-icon");
  const downloadBtnLabel = document.getElementById("download-btn-label");
  const statusCard = document.getElementById("status-card");
  const statusDownloading = document.getElementById("status-downloading");
  const statusSaved = document.getElementById("status-saved");
  const statusMessage = document.getElementById("status-message");
  const downloadStatus = document.getElementById("download-status");
  const statusDlTitle = document.getElementById("status-dl-title");
  const statusDlMeta = document.getElementById("status-dl-meta");
  const statusDlBar = document.getElementById("status-dl-bar");
  const statusSavedFile = document.getElementById("status-saved-file");
  const cancel = document.getElementById("cancel");
  const show = document.getElementById("show");
  const savedTrim = document.getElementById("saved-trim");
  const locked = document.getElementById("locked");
  const trimOpenBtn = document.getElementById("trim-open");
  const trimReason = document.getElementById("trim-reason");

  let lastSavedFile = null;
  let lastSavedPath = "";
  let companionCaps = null;
  function updateTrimAvailability() {
    const isImg = isImageLink(urlInput.value.trim());
    trimOpenBtn.hidden = isImg;
    const outdated = Array.isArray(companionCaps) && !companionCaps.includes("editor");
    const unavailable = companionMissing || outdated;
    trimOpenBtn.disabled = unavailable;
    trimOpenBtn.style.opacity = unavailable ? "0.55" : "1";
    if (!isImg && unavailable) {
      trimReason.textContent = companionMissing ? "Companion required for trimming." : "Update MediaGrab to use the editor.";
      trimReason.hidden = false;
    } else {
      trimReason.hidden = true;
    }
    savedTrim.hidden = !UI.canTrimFile(lastSavedFile) || unavailable;
  }
  trimOpenBtn.onclick = async () => {
    if (trimOpenBtn.disabled) return;
    const url = urlInput.value.trim();
    if (!url || !URL.canParse(url) || !/^https?:\/\//i.test(url)) {
      renderDownload({ text: "Paste a public HTTP or HTTPS link first." });
      return;
    }
    const chosenOpt = formatOptions.find(o => o.key === quickFormat) || formatOptions[0];
    const defaultFormat = chosenOpt?.format && chosenOpt.format !== "best" ? chosenOpt.format : "mp4";
    try {
      const reply = await chrome.runtime.sendMessage({ action: "openEditor", url, defaultFormat });
      if (reply?.error) renderDownload({ text: reply.error });
    } catch {
      renderDownload({ text: "Could not open the editor. Reload MediaGrab and try again." });
    }
  };
  savedTrim.onclick = async () => {
    if (!lastSavedPath) return;
    try {
      const reply = await chrome.runtime.sendMessage({ action: "openEditor", path: lastSavedPath });
      if (reply?.error) renderDownload({ text: reply.error });
    } catch {
      renderDownload({ text: "Could not open the editor. Reload MediaGrab and try again." });
    }
  };
  chrome.storage.local.get({ companionCapabilities: null }).then(({ companionCapabilities }) => {
    companionCaps = companionCapabilities;
    updateTrimAvailability();
  });

  let running = false;
  let companionMissing = false;

  cancel.onclick = () => chrome.runtime.sendMessage({ action: "cancel" });
  show.onclick = () => chrome.runtime.sendMessage({ action: "show" });

  let errorTimer;
  function dismissError() {
    clearTimeout(errorTimer);
    if (!statusMessage.hidden) {
      statusCard.hidden = statusMessage.hidden = true;
      downloadStatus.textContent = "";
    }
  }
  document.getElementById("dismiss-error").onclick = dismissError;
  function renderDownload(state) {
    clearTimeout(errorTimer);
    running = Boolean(state?.running);
    downloadButton.disabled = running || companionMissing;
    downloadBtnLabel.textContent = running ? "Downloading..." : "Download";
    downloadBtnIcon.replaceChildren(UI.icon(running ? "spinner" : "download"));

    const hasFile = Boolean(state?.file);
    const hasText = Boolean(state?.text);
    statusCard.hidden = !running && !hasFile && !hasText;
    statusDownloading.hidden = !running;
    statusSaved.hidden = running || !hasFile;
    statusMessage.hidden = running || hasFile || !hasText;

    if (running) {
      const chosenOpt = formatOptions.find(o => o.key === quickFormat) || formatOptions[0];
      const dlTitle = "Downloading " + (chosenOpt?.label || "media");
      statusDlTitle.textContent = dlTitle;
      statusDlTitle.title = dlTitle;
      statusDlMeta.textContent = state?.text || "Downloading...";
      const match = state?.text?.match(/([\d.]+)%/);
      statusDlBar.style.width = match ? Math.min(100, Number(match[1])) + "%" : "18%";
    } else if (hasFile) {
      const name = state.file.path?.split(/[\\/]/).pop() || state.text || "Download complete";
      lastSavedFile = state.file;
      lastSavedPath = state.file.path || "";
      statusSavedFile.textContent = name;
      statusSavedFile.title = name;
      updateTrimAvailability();
    } else if (hasText) {
      downloadStatus.textContent = state.text;
      errorTimer = setTimeout(dismissError, 8000);
    }
  }

  let receivedUpdate = false;
  // Multi-download queue view (Part B)
  const homeDownloadsWrap = document.getElementById("home-downloads-wrap");
  const homeDownloadsSummary = document.getElementById("home-downloads-summary");
  const downloadsSummary = document.getElementById("downloads-summary");
  const downloadsCancelAll = document.getElementById("downloads-cancel-all");
  const downloadsClearFinished = document.getElementById("downloads-clear-finished");

  const queueController = window.MGQueue.createListController({
    container: document.getElementById("downloads-list"),
    fadeTop: document.getElementById("downloads-fade-top"),
    fadeBottom: document.getElementById("downloads-fade-bottom"),
    onAction: (action, job) => {
      if (action === "cancel") chrome.runtime.sendMessage({ action: "cancel", id: job.id });
      else if (action === "retry") chrome.runtime.sendMessage({ action: "retryDownload", id: job.id, async: true });
      else if (action === "remove") chrome.runtime.sendMessage({ action: "removeDownload", id: job.id });
      else if (action === "folder") chrome.runtime.sendMessage({ action: "show", file: job.file });
      else if (action === "trim" && job.file?.path) chrome.runtime.sendMessage({ action: "openEditor", path: job.file.path });
    },
  });

  window.MGQueue.wireConfirmCancelAll(downloadsCancelAll, () => {
    chrome.runtime.sendMessage({ action: "cancelAll" });
  });
  downloadsClearFinished.onclick = () => {
    chrome.runtime.sendMessage({ action: "clearFinished" });
  };

  function applyDownloadsState(jobs = []) {
    const sum = window.MGQueue.summarize(jobs);
    homeDownloadsWrap.hidden = sum.totalCount === 0;
    homeDownloadsSummary.textContent = sum.text;
    downloadsSummary.textContent = sum.text;
    downloadsCancelAll.disabled = sum.activeCount + sum.queuedCount === 0;
    downloadsClearFinished.disabled = sum.finishedCount === 0;
    queueController.render(jobs);
  }

  function refreshDownloadsQueue() {
    chrome.runtime.sendMessage({ action: "getDownloads" })
      .then(res => applyDownloadsState(res?.jobs || []))
      .catch(() => {});
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message.action === "downloadStatus") {
      receivedUpdate = true;
      renderDownload(message.state);
    } else if (message.action === "downloadsUpdated") {
      applyDownloadsState(message.jobs || []);
    }
  });
  refreshDownloadsQueue();

  chrome.runtime.sendMessage({ action: "getDownloadStatus" }).then(state => {
    if (!receivedUpdate && (state?.running || state?.file)) renderDownload(state);
  }).catch(() => renderDownload({ text: "Could not read download status. Reload MediaGrab." }));

  async function startDownload() {
    if (running || downloadButton.disabled) return;
    const url = urlInput.value.trim();
    if (!url) {
      renderDownload({ text: "Paste a video link first." });
      return;
    }
    cancelActiveProbe();
    downloadButton.disabled = true;
    const chosenOpt = formatOptions.find(o => o.key === quickFormat) || formatOptions[0] || { format: "best", height: 0 };
    const chosen = { format: chosenOpt.format, height: chosenOpt.height };
    const startText = (chosen.format === "mp3" && probeNotice) ? probeNotice : "Downloading...";
    renderDownload({ running: true, text: startText });
    try {
      if (!URL.canParse(url) || !/^https?:\/\//i.test(url)) {
        renderDownload({text:"Paste a public HTTP or HTTPS link."});
        return;
      }
      const link = new URL(url);
      if (/^https?:$/.test(link.protocol) && /\.(?:jpe?g|png|gif|webp|avif)$/i.test(link.pathname)) {
        const reply = await chrome.runtime.sendMessage({action:"downloadImage", type:"image", site:"pasted",
          url, title:link.pathname.split("/").pop().replace(/\.[^.]+$/, "")});
        if (reply.error) renderDownload({text:reply.error});
        return;
      }
      const state = await chrome.runtime.sendMessage({ action: "download", url, ...chosen });
      if (state?.running !== undefined) renderDownload(state);
    } catch {
      renderDownload({ text: "Could not start the download. Reload the extension and try again." });
    }
  }

  downloadButton.addEventListener("click", startDownload);
  urlInput.addEventListener("keydown", e => {
    if (e.key === "Enter") startDownload();
  });

  // Companion check (Home + Welcome)
  const checkBtn = document.getElementById("check");
  const companionDot = document.getElementById("companion-dot");
  const companionLabel = document.getElementById("companion-label");
  const companionIcon = document.getElementById("companion-icon");
  const statusLine = document.getElementById("status");
  const versionsList = document.getElementById("versions");
  const readyPill = document.getElementById("home-ready-pill");
  const readyDot = document.getElementById("home-ready-dot");
  const readyText = document.getElementById("home-ready-text");

  function updateReadyPill(missing) {
    companionMissing = Boolean(missing);
    locked.hidden = !companionMissing;
    downloadButton.disabled = running || companionMissing;
    updateTrimAvailability();
    if (companionMissing) {
      readyPill.style.backgroundColor = "var(--warning-bg)";
      readyPill.style.borderColor = "var(--warning-border)";
      readyPill.style.color = "var(--warning-text)";
      readyDot.className = "w-1.5 h-1.5 rounded-full bg-amber-500";
      readyText.textContent = "Setup";
    } else {
      readyPill.style.backgroundColor = "var(--success-bg)";
      readyPill.style.borderColor = "var(--success-border)";
      readyPill.style.color = "var(--success-text)";
      readyDot.className = "w-1.5 h-1.5 rounded-full bg-emerald-500";
      readyText.textContent = "Ready";
    }
  }

  let downloadsRoot = "";
  function updateImageNote(folder) {
    const normalize = path => path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
    const absolute = /^(?:[a-z]:[\\/]|[\\/])/i.test(folder);
    document.getElementById("image-folder-note").hidden =
      !absolute || normalize(folder) === normalize(downloadsRoot);
  }

  async function checkCompanion(manual) {
    checkBtn.disabled = true;
    versionsList.replaceChildren();
    versionsList.hidden = true;
    statusLine.hidden = true;
    if (manual) {
      companionDot.style.backgroundColor = "#f59e0b";
      companionLabel.textContent = "Checking companion...";
      companionLabel.style.color = "var(--text-primary)";
      companionIcon.replaceChildren(UI.icon("refresh"));
      companionIcon.classList.add("animate-spin");
    }
    try {
      const reply = await chrome.runtime.sendMessage({ action: "ping" });
      downloadsRoot = reply.downloadsRoot || "";
      if (Array.isArray(reply.capabilities)) companionCaps = reply.capabilities;
      updateImageNote(currentSettings.folder);
      updateReadyPill(reply.missing);
      companionIcon.classList.remove("animate-spin");
      if (!manual && !reply.missing && reply.versions) {
        companionDot.style.backgroundColor = "#10b981";
        companionLabel.textContent = "Companion connected";
        companionLabel.style.color = "var(--success-text)";
        companionIcon.replaceChildren(UI.icon("check"));
        return;
      }
      if (!manual) return;
      if (reply.error) {
        companionDot.style.backgroundColor = "#f59e0b";
        companionLabel.textContent = "Companion not detected";
        companionLabel.style.color = "var(--warning-text)";
        companionIcon.replaceChildren(UI.icon("refresh"));
        statusLine.textContent = reply.error;
        statusLine.hidden = false;
        return;
      }
      companionDot.style.backgroundColor = "#10b981";
      companionLabel.textContent = "Companion connected";
      companionLabel.style.color = "var(--success-text)";
      companionIcon.replaceChildren(UI.icon("check"));
      for (const [name, version] of Object.entries(reply.versions || {})) {
        const item = document.createElement("li");
        item.textContent = name + ": " + version;
        versionsList.append(item);
      }
      versionsList.hidden = !versionsList.children.length;
    } catch {
      companionIcon.classList.remove("animate-spin");
      companionDot.style.backgroundColor = "#f59e0b";
      companionLabel.textContent = "Check companion";
      statusLine.textContent = "The check failed. Reload the extension and try again.";
      statusLine.hidden = false;
    } finally {
      checkBtn.disabled = false;
    }
  }
  checkBtn.addEventListener("click", () => checkCompanion(true));
  checkCompanion(false);

  const welcomeCheck = document.getElementById("welcome-check");
  const welcomeResult = document.getElementById("welcome-result");
  const welcomeSkip = document.getElementById("welcome-skip");
  const welcomeBrowserStep = document.getElementById("welcome-browser-step");
  if (UI.isFirefox && welcomeBrowserStep) {
    welcomeBrowserStep.replaceChildren(
      "Install the signed MediaGrab Firefox ",
      UI.el("b", "", ".xpi"),
      " from GitHub Releases and approve the install prompt. After an upgrade, install the new signed ",
      UI.el("b", "", ".xpi"),
      " and refresh open tabs."
    );
  }
  welcomeCheck.onclick = async () => {
    if (welcomeCheck.disabled) return;
    welcomeCheck.disabled = true;
    welcomeCheck.textContent = "Checking...";
    welcomeResult.hidden = false;
    welcomeResult.textContent = "Checking companion...";
    try {
      const reply = await chrome.runtime.sendMessage({ action: "ping" });
      updateReadyPill(reply.missing);
      const missing = Object.entries(reply.versions || {}).filter(([, v]) => /missing|failed/i.test(v)).map(([k]) => k);
      welcomeResult.textContent = reply.error || (missing.length ? "Check installation of " + missing.join(", ") : "Companion connected.");
      if (reply.versions && !missing.length) {
        welcomeSkip.textContent = "Done";
        markWelcomeSeen();
      }
    } catch {
      welcomeResult.textContent = "Could not check the companion.";
    } finally {
      welcomeCheck.disabled = false;
      welcomeCheck.textContent = "Check companion";
    }
  };

  // Screen 5: History
  const entries = document.getElementById("entries");
  const historyEmpty = document.getElementById("history-empty");
  const warning = document.getElementById("warning");
  const clearAll = document.getElementById("clear");

  async function historyAction(message) {
    warning.hidden = true;
    try {
      const reply = await chrome.runtime.sendMessage(message);
      if (reply?.error) {
        warning.textContent = reply.error;
        warning.hidden = false;
      }
    } catch {
      warning.textContent = "Could not complete the action.";
      warning.hidden = false;
    }
  }

  function drawHistory(items) {
    const { el, button, icon } = UI;
    clearAll.hidden = !items.length;
    document.getElementById("summary").textContent = items.length
      ? items.length + " recent " + (items.length === 1 ? "file" : "files")
      : "0 items";
    historyEmpty.hidden = items.length > 0;
    entries.hidden = items.length === 0;
    entries.replaceChildren();

    items.forEach((item, idx) => {
      const isImage = /\.(png|webp|jpe?g|gif|avif)$/i.test(item.name);
      const isAudio = /\.(mp3|m4a|wav|opus|ogg)$/i.test(item.name);
      const badgeSymbol = isImage ? "image" : isAudio ? "music" : "video";
      const badgeColors = isImage
        ? "background-color: var(--success-bg); color: var(--success-text);"
        : isAudio
        ? "background-color: var(--warning-bg); color: var(--warning-text);"
        : "background-color: var(--accent-soft); color: var(--accent-text);";

      const badge = el("div", "w-9 h-9 rounded-xl flex items-center justify-center shrink-0", icon(badgeSymbol));
      badge.style.cssText = badgeColors;

      const nameEl = el("div", "text-xs font-semibold truncate", item.name);
      nameEl.style.color = "var(--text-primary)";
      nameEl.title = item.name;

      const metaEl = el("div", "text-[11px]", new Date(item.at).toLocaleString());
      metaEl.style.color = "var(--text-muted)";

      const left = el("div", "flex items-center gap-3 min-w-0 flex-1 overflow-hidden", badge, el("div", "min-w-0 flex-1 overflow-hidden", nameEl, metaEl));

      const reveal = button("", () => historyAction({ action: "show", file: item.file }), "btn-tactile p-1.5 rounded-lg", "folder");
      reveal.title = "Show in folder";
      reveal.setAttribute("aria-label", "Show in folder");
      reveal.style.color = "var(--text-muted)";

      const remove = button("", () => {
        row.classList.add("removing");
        setTimeout(() => historyAction({ action: "removeRecord", key: item.key }), 220);
      }, "btn-tactile p-1.5 rounded-lg", "trash");
      remove.title = "Remove from history";
      remove.setAttribute("aria-label", "Remove from history");
      remove.style.color = "var(--danger-text)";

      const actions = el("div", "flex items-center gap-1 shrink-0", reveal, remove);
      const row = el("div", "history-item px-4 py-3 flex items-center justify-between gap-3", left, actions);
      if (idx > 0) row.style.borderTop = "1px solid var(--border-subtle)";
      entries.append(row);
    });
  }

  clearAll.onclick = () => historyAction({ action: "clearRecords" });

  // Screen 6: Settings (wired in full in Phase 2, initialized here)
  const hotkeyBtn = document.getElementById("settings-hotkey-btn");
  const hotkeyHint = document.getElementById("settings-hotkey-hint");
  const folderText = document.getElementById("settings-folder-text");
  const folderChange = document.getElementById("settings-folder-change");
  const folderManual = document.getElementById("settings-folder-manual");
  const folderInput = document.getElementById("settings-folder-input");
  const folderSave = document.getElementById("settings-folder-save");
  const folderStatus = document.getElementById("settings-folder-status");
  const videoFmtSelect = window.MGDropdown.create({
    id: "settings-video-format",
    labelledBy: "settings-video-format-label",
    variant: "simple",
    compact: true,
    options: [
      { value: "MP4", label: "MP4" },
      { value: "WebM", label: "WebM" },
      { value: "MKV", label: "MKV" },
    ],
    value: "MP4",
    onChange: val => {
      currentSettings.videoFormat = val;
      chrome.storage.local.set({ videoFormat: currentSettings.videoFormat });
    },
  });
  document.getElementById("settings-video-format-mount").append(videoFmtSelect.el);

  const resolutionSelect = window.MGDropdown.create({
    id: "settings-resolution",
    labelledBy: "settings-resolution-label",
    variant: "simple",
    compact: true,
    options: [
      { value: "Best", label: "Best" },
      { value: "4K", label: "4K" },
      { value: "1080p", label: "1080p" },
      { value: "720p", label: "720p" },
    ],
    value: "1080p",
    onChange: val => {
      currentSettings.resolution = val;
      chrome.storage.local.set({ resolution: currentSettings.resolution });
    },
  });
  document.getElementById("settings-resolution-mount").append(resolutionSelect.el);

  const imageFmtSelect = window.MGDropdown.create({
    id: "settings-image-format",
    labelledBy: "settings-image-format-label",
    variant: "simple",
    compact: true,
    options: [
      { value: "Original", label: "Original" },
      { value: "PNG", label: "PNG" },
      { value: "WebP", label: "WebP" },
      { value: "JPG", label: "JPG" },
    ],
    value: "Original",
    onChange: val => {
      currentSettings.imageFormat = val;
      chrome.storage.local.set({ imageFormat: currentSettings.imageFormat });
    },
  });
  document.getElementById("settings-image-format-mount").append(imageFmtSelect.el);
  const autoOpenBtn = document.getElementById("settings-auto-open");
  const autoOpenKnob = document.getElementById("settings-auto-open-knob");

  let recordingHotkey = false;
  let currentSettings = {
    theme: "light",
    hotkey: "Backquote",
    folder: "",
    videoFormat: "MP4",
    resolution: "1080p",
    imageFormat: "Original",
    autoOpen: false,
  };

  function renderSettingsControls() {
    document.querySelectorAll("[data-mode]").forEach(btn => {
      const active = btn.dataset.mode === (currentSettings.theme === "dark" ? "dark" : "light");
      btn.style.backgroundColor = active ? "var(--pill-active-bg)" : "transparent";
      btn.style.color = active ? "var(--text-primary)" : "var(--text-secondary)";
      btn.style.boxShadow = active ? "var(--shadow-pill)" : "none";
    });
    hotkeyBtn.textContent = recordingHotkey ? "Press keys..." : UI.hotkeyName(currentSettings.hotkey);
    hotkeyBtn.style.borderColor = recordingHotkey ? "var(--accent)" : "var(--border-subtle)";
    hotkeyBtn.style.backgroundColor = recordingHotkey ? "var(--accent-soft)" : "var(--bg-surface-subtle)";
    hotkeyBtn.style.color = recordingHotkey ? "var(--accent-text)" : "var(--text-primary)";

    folderText.textContent = currentSettings.folder || "Downloads";
    updateImageNote(currentSettings.folder);
    videoFmtSelect.value = currentSettings.videoFormat;
    resolutionSelect.value = currentSettings.resolution;
    imageFmtSelect.value = currentSettings.imageFormat;

    autoOpenBtn.setAttribute("aria-checked", String(currentSettings.autoOpen));
    autoOpenBtn.style.backgroundColor = currentSettings.autoOpen ? "var(--accent)" : "var(--border-strong)";
    autoOpenKnob.style.transform = currentSettings.autoOpen ? "translateX(20px)" : "translateX(0px)";
  }

  async function loadSettingsUI() {
    const prevTheme = currentSettings.theme;
    const data = await chrome.storage.local.get({
      theme: "light",
      hotkey: "Backquote",
      folder: "",
      videoFormat: "MP4",
      resolution: "1080p",
      imageFormat: "Original",
      autoOpen: false,
    });
    currentSettings = data;
    if (document.documentElement.dataset.theme === "dark" || document.documentElement.dataset.theme === "light") {
      currentSettings.theme = document.documentElement.dataset.theme;
    } else if (currentSettings.theme === "system") {
      currentSettings.theme = matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light";
    }
    if (prevTheme && document.documentElement.dataset.theme) {
      currentSettings.theme = document.documentElement.dataset.theme;
    }
    renderSettingsControls();
  }

  document.querySelectorAll("[data-mode]").forEach(btn => {
    btn.onclick = async () => {
      currentSettings.theme = btn.dataset.mode;
      await chrome.storage.local.set({ theme: currentSettings.theme });
      renderSettingsControls();
    };
  });

  hotkeyBtn.onclick = () => {
    recordingHotkey = !recordingHotkey;
    hotkeyHint.hidden = true;
    renderSettingsControls();
  };

  window.addEventListener("keydown", async e => {
    if (!recordingHotkey) return;
    if (e.key === "Tab") return;
    e.preventDefault();
    if (e.key === "Escape") {
      recordingHotkey = false;
      renderSettingsControls();
      return;
    }
    if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    const validCode = /^(Key[A-Z]|Digit\d|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Space)$/.test(e.code);
    if (!validCode) {
      hotkeyHint.textContent = "Choose a letter, digit, Space, or punctuation key (with optional Ctrl/Alt/Shift).";
      hotkeyHint.hidden = false;
      return;
    }
    const parts = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Win");
    parts.push(e.code);
    currentSettings.hotkey = parts.length > 1 ? parts.join(" + ") : e.code;
    recordingHotkey = false;
    hotkeyHint.hidden = true;
    await chrome.storage.local.set({ hotkey: currentSettings.hotkey });
    renderSettingsControls();
  });

  folderChange.onclick = async () => {
    if (folderChange.disabled) return;
    folderStatus.hidden = true;
    if (!companionMissing) {
      folderChange.disabled = true;
      folderChange.textContent = "Opening...";
      try {
        const reply = await chrome.runtime.sendMessage({ action: "pickFolder" });
        if (reply?.folder !== undefined) {
          currentSettings.folder = reply.folder;
          await chrome.storage.local.set({ folder: reply.folder });
          folderManual.hidden = true;
          renderSettingsControls();
          return;
        }
        if (reply?.cancelled) return;
        if (reply?.error) {
          folderStatus.textContent = reply.error;
          folderStatus.hidden = false;
        }
      } catch {
        // Fall back to subfolder input below
      } finally {
        folderChange.disabled = false;
        folderChange.textContent = "Change";
      }
    }
    folderManual.hidden = !folderManual.hidden;
    if (!folderManual.hidden) {
      folderInput.value = /^[a-zA-Z]:/.test(currentSettings.folder) ? "" : currentSettings.folder;
      folderInput.focus();
    }
  };

  folderSave.onclick = async () => {
    const path = folderInput.value.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    if (path && path.split("/").some(part => !part || part.trim() !== part ||
        /[<>:"|?*\x00-\x1f]|[.]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) {
      folderStatus.textContent = "Enter a valid subfolder name inside Downloads (e.g. MediaGrab).";
      folderStatus.hidden = false;
      return;
    }
    folderStatus.hidden = true;
    currentSettings.folder = path;
    await chrome.storage.local.set({ folder: path });
    folderManual.hidden = true;
    renderSettingsControls();
  };

  autoOpenBtn.onclick = () => {
    currentSettings.autoOpen = !currentSettings.autoOpen;
    chrome.storage.local.set({ autoOpen: currentSettings.autoOpen });
    renderSettingsControls();
  };

  const support = document.getElementById("support");
  support.hidden = !SUPPORT_URL;
  support.onclick = () => chrome.tabs.create({url: SUPPORT_URL});

  // Daily GitHub release update check (no user data, no new permissions).
  const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
  const updateNotice = document.getElementById("update-notice");
  const updateLink = document.getElementById("update-link");
  const updateText = document.getElementById("update-text");
  const updateDismiss = document.getElementById("update-dismiss");

  function parseVersion(raw) {
    if (typeof raw !== "string") return null;
    const m = raw.trim().match(/^v?(\d+(?:\.\d+)*)$/);
    return m ? m[1].split(".").map(Number) : null;
  }

  function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa || !pb) return null;
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const av = pa[i] || 0;
      const bv = pb[i] || 0;
      if (av !== bv) return av > bv ? 1 : -1;
    }
    return 0;
  }

  function showUpdateNotice(latest, current, dismissedVersion) {
    if (!updateNotice || !latest || dismissedVersion === latest) return;
    if (compareVersions(latest, current) !== 1) return;
    const clean = latest.replace(/^v/i, "");
    updateText.textContent = "Update available";
    updateLink.title = UI.isFirefox
      ? "MediaGrab v" + clean + " is available — download the signed .xpi from GitHub Releases"
      : "MediaGrab v" + clean + " is available — open GitHub Releases";
    updateLink.onclick = () => chrome.tabs.create({ url: GITHUB_RELEASES_PAGE_URL });
    updateDismiss.onclick = async () => {
      updateNotice.hidden = true;
      const prev = (await chrome.storage.local.get({ updateCheck: {} })).updateCheck || {};
      await chrome.storage.local.set({ updateCheck: { ...prev, dismissedVersion: latest } }).catch(() => {});
    };
    updateNotice.hidden = false;
  }

  async function checkForUpdate() {
    if (typeof GITHUB_RELEASES_API_URL !== "string" || typeof GITHUB_RELEASES_PAGE_URL !== "string") return;
    const current = chrome.runtime.getManifest?.().version || "";
    if (!parseVersion(current)) return;
    const stored = (await chrome.storage.local.get({ updateCheck: {} })).updateCheck || {};
    const now = Date.now();
    const dismissedVersion = typeof stored.dismissedVersion === "string" ? stored.dismissedVersion : "";
    if (typeof stored.checkedAt === "number" && now - stored.checkedAt >= 0 && now - stored.checkedAt < UPDATE_INTERVAL_MS) {
      if (typeof stored.latestVersion === "string") {
        showUpdateNotice(stored.latestVersion, current, dismissedVersion);
      }
      return;
    }
    let latestVersion = "";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(GITHUB_RELEASES_API_URL, {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        if (data && !data.draft && !data.prerelease && typeof data.tag_name === "string" && parseVersion(data.tag_name)) {
          latestVersion = data.tag_name.trim();
        }
      }
    } catch {
      // Offline, rate-limited, timed out or invalid JSON: show nothing.
    } finally {
      clearTimeout(timer);
    }
    await chrome.storage.local.set({
      updateCheck: { checkedAt: now, latestVersion, dismissedVersion },
    }).catch(() => {});
    if (latestVersion) showUpdateNotice(latestVersion, current, dismissedVersion);
  }

  checkForUpdate();
})();
