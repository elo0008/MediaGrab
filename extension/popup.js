(() => {
  const views = {
    home: document.getElementById("view-home"),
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
  }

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

  // Screen 11: Quick format pills
  let quickFormat = "best";
  const quickButtons = document.querySelectorAll("[data-quick-format]");
  function renderQuickFormats() {
    quickButtons.forEach(btn => {
      const active = btn.dataset.quickFormat === quickFormat;
      btn.style.backgroundColor = active ? "var(--pill-active-bg)" : "transparent";
      btn.style.color = active ? "var(--text-primary)" : "var(--text-secondary)";
      btn.style.boxShadow = active ? "var(--shadow-pill)" : "none";
    });
  }
  quickButtons.forEach(btn => {
    btn.onclick = () => {
      quickFormat = btn.dataset.quickFormat;
      renderQuickFormats();
    };
  });
  renderQuickFormats();

  // Screen 11: Paste button
  const urlInput = document.getElementById("url");
  // Chromium matches :focus-visible on text fields even after a mouse click.
  document.addEventListener("keydown", event => {
    if (event.key === "Tab") urlInput.parentElement.classList.add("keyboard-link");
  }, true);
  document.addEventListener("pointerdown", () => urlInput.parentElement.classList.remove("keyboard-link"), true);
  urlInput.addEventListener("input", dismissError);
  document.getElementById("paste-btn").onclick = async () => {
    dismissError();
    let problem = "";
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) problem = "Clipboard has no text.";
      else {
        urlInput.value = text;
        urlInput.dispatchEvent(new Event("input", {bubbles:true}));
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
  const locked = document.getElementById("locked");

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
      const label = [...quickButtons].find(btn => btn.dataset.quickFormat === quickFormat);
      const dlTitle = "Downloading " + label.textContent.trim();
      statusDlTitle.textContent = dlTitle;
      statusDlTitle.title = dlTitle;
      statusDlMeta.textContent = state?.text || "Downloading...";
      const match = state?.text?.match(/([\d.]+)%/);
      statusDlBar.style.width = match ? Math.min(100, Number(match[1])) + "%" : "18%";
    } else if (hasFile) {
      const name = state.file.path?.split(/[\\/]/).pop() || state.text || "Download complete";
      statusSavedFile.textContent = name;
      statusSavedFile.title = name;
    } else if (hasText) {
      downloadStatus.textContent = state.text;
      errorTimer = setTimeout(dismissError, 8000);
    }
  }

  let receivedUpdate = false;
  chrome.runtime.onMessage.addListener(message => {
    if (message.action === "downloadStatus") {
      receivedUpdate = true;
      renderDownload(message.state);
    }
  });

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
    downloadButton.disabled = true;
    const formatMap = {
      best: { format: "best", height: 0 },
      "1080p": { format: "mp4", height: 1080 },
      mp3: { format: "mp3", height: 0 },
    };
    const chosen = formatMap[quickFormat] || formatMap.best;
    renderDownload({ running: true, text: "Downloading..." });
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
  const videoFmtSelect = document.getElementById("settings-video-format");
  const resolutionSelect = document.getElementById("settings-resolution");
  const imageFmtSelect = document.getElementById("settings-image-format");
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

  videoFmtSelect.onchange = () => {
    currentSettings.videoFormat = videoFmtSelect.value;
    chrome.storage.local.set({ videoFormat: currentSettings.videoFormat });
  };
  resolutionSelect.onchange = () => {
    currentSettings.resolution = resolutionSelect.value;
    chrome.storage.local.set({ resolution: currentSettings.resolution });
  };
  imageFmtSelect.onchange = () => {
    currentSettings.imageFormat = imageFmtSelect.value;
    chrome.storage.local.set({ imageFormat: currentSettings.imageFormat });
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
    updateLink.title = "MediaGrab v" + clean + " is available — open GitHub Releases";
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
