(() => {
  const MIN_SEG_DURATION = 0.25;
  const VIDEO_FORMATS = [
    { value: "mp4", label: "MP4", category: "Video", group: "VIDEO", icon: "video" },
    { value: "webm", label: "WebM", category: "Video", group: "VIDEO", icon: "video" },
    { value: "mkv", label: "MKV", category: "Video", group: "VIDEO", icon: "video" },
    { value: "mp3", label: "MP3", category: "Audio", group: "AUDIO ONLY", icon: "audio" },
    { value: "m4a", label: "M4A", category: "Audio", group: "AUDIO ONLY", icon: "audio" },
    { value: "wav", label: "WAV", category: "Audio", group: "AUDIO ONLY", icon: "audio" },
  ];
  const AUDIO_FORMATS = [
    { value: "mp3", label: "MP3", category: "Audio", group: "AUDIO ONLY", icon: "audio" },
    { value: "m4a", label: "M4A", category: "Audio", group: "AUDIO ONLY", icon: "audio" },
    { value: "wav", label: "WAV", category: "Audio", group: "AUDIO ONLY", icon: "audio" },
  ];

  // Sync theme with extension setting (no remote assets).
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  let themePref = "system";
  function applyTheme() {
    document.documentElement.dataset.theme =
      themePref === "system" ? (systemDark.matches ? "dark" : "light") : themePref;
    if (state.ready) renderTimelineBg();
  }
  systemDark.addEventListener("change", applyTheme);
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes.theme) {
      themePref = changes.theme.newValue || "system";
      applyTheme();
    }
  });
  chrome.storage?.local?.get({ theme: "system" }).then(s => {
    themePref = s.theme || "system";
    applyTheme();
  });

  const state = {
    uiState: "preparing", // preparing | ready | exporting | saved | error
    ready: false,
    session: null,
    duration: 0,
    fps: 0,
    scrubUrl: null,
    isAudioOnly: false,
    isPlaying: false,
    currentTime: 0,
    volume: 0.85,
    isMuted: false,
    zoom: 1.0,
    segments: [],
    selectedSegmentId: null,
    history: [],
    future: [],
    isDirty: false,
    lastSavedPath: null,
    exportStartTs: 0,
    thumbs: [], // Array of { ratio, canvas } extracted from real video
    thumbRatio: 16 / 9,
    thumbGen: 0,
    waveform: [],
    port: null,
    request: null,
    sessionKey: null,
    canRetryPrepare: false,
    lastErrorMode: "prepare", // prepare | export | fatal
    prepMaxPct: 0,
    prepPostDownload: false,
    prepPillShownAt: 0,
    prepPillShowTimer: null,
    prepPillHideTimer: null,
    exportMaxPct: 0,
    savingFrame: false,
  };

  const els = {
    filename: document.getElementById("editor-filename"),
    statePreparing: document.getElementById("state-preparing"),
    stateExporting: document.getElementById("state-exporting"),
    stateSaved: document.getElementById("state-saved"),
    stateError: document.getElementById("state-error"),
    workspace: document.getElementById("editor-workspace"),
    modalDiscard: document.getElementById("modal-discard"),
    prepRingSvg: document.getElementById("prep-ring-svg"),
    prepCircle: document.getElementById("prep-circle"),
    prepSub: document.getElementById("prep-sub"),
    prepMeta: document.getElementById("prep-meta"),
    prepPct: document.getElementById("prep-pct"),
    prepSep: document.getElementById("prep-sep"),
    prepDetail: document.getElementById("prep-detail"),
    exportSub: document.getElementById("export-sub"),
    exportRingSvg: document.getElementById("export-ring-svg"),
    exportCircle: document.getElementById("export-circle"),
    exportMeta: document.getElementById("export-meta"),
    exportPct: document.getElementById("export-pct"),
    exportSep: document.getElementById("export-sep"),
    exportElapsed: document.getElementById("export-elapsed"),
    savedDur: document.getElementById("saved-dur"),
    savedFmt: document.getElementById("saved-fmt"),
    savedSize: document.getElementById("saved-size"),
    savedFilename: document.getElementById("saved-filename"),
    savedFolder: document.getElementById("saved-folder"),
    btnCopyFolder: document.getElementById("btn-copy-folder"),
    savedCopyIcon: document.getElementById("saved-copy-icon"),
    savedCopyLabel: document.getElementById("saved-copy-label"),
    errorTitle: document.getElementById("error-title"),
    errorMessage: document.getElementById("error-message"),
    btnErrorBack: document.getElementById("btn-error-back"),
    btnErrorClose: document.getElementById("btn-error-close"),
    btnErrorRetry: document.getElementById("btn-error-retry"),
    video: document.getElementById("preview-video"),
    audioCanvas: document.getElementById("audio-canvas"),
    deletedBadge: document.getElementById("deleted-badge"),
    audioBadge: document.getElementById("audio-badge"),
    previewCopyBadge: document.getElementById("preview-copy-badge"),
    iconPlay: document.getElementById("icon-play"),
    iconPause: document.getElementById("icon-pause"),
    timeCurrent: document.getElementById("time-current"),
    timeTotal: document.getElementById("time-total"),
    btnSaveFrame: document.getElementById("btn-save-frame"),
    iconVolOn: document.getElementById("icon-vol-on"),
    iconVolOff: document.getElementById("icon-vol-off"),
    volumeSlider: document.getElementById("volume-slider"),
    iconDelete: document.getElementById("icon-delete"),
    iconRestore: document.getElementById("icon-restore"),
    btnDelete: document.getElementById("btn-delete"),
    btnUndo: document.getElementById("btn-undo"),
    btnRedo: document.getElementById("btn-redo"),
    inputStart: document.getElementById("input-start"),
    inputEnd: document.getElementById("input-end"),
    zoomSlider: document.getElementById("zoom-slider"),
    zoomLabel: document.getElementById("zoom-label"),
    timelineInner: document.getElementById("timeline-inner"),
    timeRuler: document.getElementById("time-ruler"),
    timelineTrack: document.getElementById("timeline-track"),
    timelineBg: document.getElementById("timeline-bg-canvas"),
    trimMasks: document.getElementById("trim-masks-layer"),
    segmentsLayer: document.getElementById("segments-layer"),
    playhead: document.getElementById("playhead"),
    playheadKnob: document.getElementById("playhead-knob"),
    segmentStatus: document.getElementById("segment-status-text"),
    finalLength: document.getElementById("final-length"),
    formatSelect: null,
    toast: document.getElementById("toast"),
  };

  const formatDropdown = window.MGDropdown.create({
    id: "format-select",
    labelledBy: "format-select-label",
    variant: "format",
    minMenuWidth: 210,
    options: VIDEO_FORMATS,
    value: "mp4",
  });
  document.getElementById("format-select-mount").append(formatDropdown.el);
  els.formatSelect = formatDropdown;

  let savedFrameCard = null;
  function clearSavedFrameTimers(card) {
    if (!card || card.closing) return;
    if (card.autoTimer) { clearTimeout(card.autoTimer); card.autoTimer = null; }
    if (card.fadeTimer) { clearTimeout(card.fadeTimer); card.fadeTimer = null; }
    card.box.classList.remove("is-fading");
    card.host.style.removeProperty("pointer-events");
  }

  function dismissSavedFrameCard(card, userInitiated = false) {
    if (!card || !card.host.isConnected) return;
    if (userInitiated) card.closing = true;
    if (card.autoTimer) { clearTimeout(card.autoTimer); card.autoTimer = null; }
    if (card.fadeTimer) return;
    card.host.style.setProperty("pointer-events", "none", "important");
    card.box.classList.add("is-fading");
    card.fadeTimer = setTimeout(() => {
      card.fadeTimer = null;
      card.host.remove();
      if (savedFrameCard === card) savedFrameCard = null;
    }, 200);
  }

  function scheduleSavedFrameFade(card) {
    if (!card || card.closing) return;
    clearSavedFrameTimers(card);
    if (card.hovered || !card.host.isConnected) return;
    card.autoTimer = setTimeout(() => {
      card.autoTimer = null;
      if (!card.hovered && !card.closing) dismissSavedFrameCard(card, false);
    }, 8000);
  }

  function showSavedFrameCard(savedPath) {
    const { el, icon, button, surface } = UI;
    if (savedFrameCard?.closing) savedFrameCard = null;
    const current = savedFrameCard?.host.isConnected ? savedFrameCard : (() => {
      const created = surface("toast stack");
      created.host.style.cssText = "bottom:18px!important;right:18px!important;background:none!important;border:0!important;box-shadow:none!important";
      created.box.setAttribute("role", "status");
      created.autoTimer = null;
      created.fadeTimer = null;
      created.hovered = false;
      created.closing = false;
      for (const name of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        created.box.addEventListener(name, e => e.stopPropagation());
      }
      created.box.addEventListener("pointerenter", () => {
        if (created.closing) return;
        created.hovered = true;
        clearSavedFrameTimers(created);
      });
      created.box.addEventListener("pointerleave", () => {
        if (created.closing) return;
        created.hovered = false;
        scheduleSavedFrameFade(created);
      });
      return created;
    })();
    savedFrameCard = current;
    clearSavedFrameTimers(current);

    const fileName = savedPath ? (savedPath.split(/[\\/]/).pop() || "Frame saved") : "Frame saved";
    const label = el("p", "small ellipsis", fileName);
    label.title = savedPath || fileName;
    const row = el(
      "div",
      "row",
      el("span", "badge success", icon("check")),
      el("div", "grow", el("h3", "", "Saved"), label)
    );
    if (savedPath) {
      const openBtn = button("", () => state.port?.postMessage({ action: "open", path: savedPath }), "ghost toast-action", "external");
      openBtn.title = "Open file";
      openBtn.setAttribute("aria-label", "Open file");
      const folderBtn = button("", () => state.port?.postMessage({ action: "show", path: savedPath }), "ghost toast-action", "folder");
      folderBtn.title = "Show in folder";
      folderBtn.setAttribute("aria-label", "Show in folder");
      row.append(openBtn, folderBtn);
    }
    const closeBtn = button("", () => dismissSavedFrameCard(current, true), "ghost toast-action", "x");
    closeBtn.setAttribute("aria-label", "Dismiss");
    row.append(closeBtn);

    current.box.replaceChildren(row);
    scheduleSavedFrameFade(current);
  }

  let toastTimer;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2400);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function formatTime(sec) {
    const max = state.duration > 0 ? state.duration : Math.max(0, sec);
    const clamped = Math.max(0, Math.min(max, sec));
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
    if (state.duration >= 3600 || h > 0) {
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
    }
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
  }

  function parseTime(str) {
    const s = String(str || "").trim();
    const m = s.match(/^(?:(\d+):)?([0-5]?\d):([0-5]?\d(?:\.\d{1,3})?)$/);
    if (!m) return null;
    const h = m[1] ? Number(m[1]) : 0;
    const min = Number(m[2]);
    const sec = Number(m[3]);
    return Math.max(0, Math.min(state.duration, h * 3600 + min * 60 + sec));
  }

  function setUIState(name) {
    // Never show the empty editing workspace without loaded media.
    if (name === "ready" && !state.ready) return;
    state.uiState = name;
    els.statePreparing.classList.toggle("hidden", name !== "preparing");
    els.stateExporting.classList.toggle("hidden", name !== "exporting");
    els.stateSaved.classList.toggle("hidden", name !== "saved");
    els.stateError.classList.toggle("hidden", name !== "error");
    els.workspace.classList.toggle("hidden", name !== "ready");
    if (name !== "ready") {
      state.isPlaying = false;
      els.video.pause();
      updatePlayUI();
    } else {
      requestAnimationFrame(() => renderAll());
    }
  }

  function showError(title, message, mode = "prepare") {
    state.lastErrorMode = mode;
    els.errorTitle.textContent = title;
    els.errorMessage.textContent = message;
    const canGoBack = state.ready && mode === "export";
    els.btnErrorBack.classList.toggle("hidden", !canGoBack);
    els.btnErrorClose.classList.toggle("hidden", canGoBack);
    const canRetry = mode === "export" || (mode !== "fatal" && Boolean(state.request));
    els.btnErrorRetry.classList.toggle("hidden", !canRetry);
    setUIState("error");
  }

  // History (undo/redo)
  function snapshot() {
    return JSON.stringify({
      segments: state.segments,
      selectedSegmentId: state.selectedSegmentId,
    });
  }

  function pushHistory(snap = snapshot()) {
    state.history.push(snap);
    if (state.history.length > 40) state.history.shift();
    state.future = [];
    state.isDirty = true;
    updateUndoRedoButtons();
  }

  function undo() {
    if (!state.history.length) return;
    state.future.push(snapshot());
    const prev = JSON.parse(state.history.pop());
    state.segments = prev.segments;
    state.selectedSegmentId = prev.selectedSegmentId;
    state.isDirty = state.history.length > 0;
    renderAll();
    showToast("Undid last change");
  }

  function redo() {
    if (!state.future.length) return;
    state.history.push(snapshot());
    const next = JSON.parse(state.future.pop());
    state.segments = next.segments;
    state.selectedSegmentId = next.selectedSegmentId;
    state.isDirty = true;
    renderAll();
    showToast("Redid change");
  }

  function updateUndoRedoButtons() {
    els.btnUndo.disabled = state.history.length === 0;
    els.btnRedo.disabled = state.future.length === 0;
  }

  // Segment editing
  function splitAtPlayhead() {
    if (!state.ready) return;
    const t = state.currentTime;
    const idx = state.segments.findIndex(s => t > s.start + MIN_SEG_DURATION && t < s.end - MIN_SEG_DURATION);
    if (idx === -1) {
      showToast("Move playhead inside a part to split");
      return;
    }
    pushHistory();
    const target = state.segments[idx];
    const stamp = Date.now();
    const left = { id: "seg-" + stamp + "a", start: target.start, end: t, deleted: target.deleted };
    const right = { id: "seg-" + stamp + "b", start: t, end: target.end, deleted: target.deleted };
    state.segments.splice(idx, 1, left, right);
    state.selectedSegmentId = right.id;
    renderAll();
  }

  function toggleDeleteSelected() {
    if (!state.ready) return;
    const seg = state.segments.find(s => s.id === state.selectedSegmentId);
    if (!seg) return;
    const activeCount = state.segments.filter(s => !s.deleted).length;
    if (!seg.deleted && activeCount <= 1) {
      showToast("Keep at least one active part");
      return;
    }
    pushHistory();
    seg.deleted = !seg.deleted;
    seekTo(clampToActiveTime(state.currentTime, 0));
    renderAll();
  }

  function resetEdits() {
    if (!state.ready) return;
    if (state.segments.length === 1 && !state.segments[0].deleted &&
        Math.abs(state.segments[0].start) < 0.001 && Math.abs(state.segments[0].end - state.duration) < 0.001) {
      return;
    }
    pushHistory();
    state.segments = [{ id: "seg-1", start: 0, end: state.duration, deleted: false }];
    state.selectedSegmentId = "seg-1";
    seekTo(0);
    state.isDirty = false;
    renderAll();
    showToast("Reset to original");
  }

  function applyTimeFieldChange() {
    const seg = state.segments.find(s => s.id === state.selectedSegmentId);
    if (!seg) return;
    const newStart = parseTime(els.inputStart.value);
    const newEnd = parseTime(els.inputEnd.value);
    if (newStart === null || newEnd === null || newEnd - newStart < MIN_SEG_DURATION) {
      renderTimeFields();
      return;
    }
    const idx = state.segments.indexOf(seg);
    const minAllowed = idx === 0 ? 0 : state.segments[idx - 1].end;
    const maxAllowed = idx === state.segments.length - 1 ? state.duration : state.segments[idx + 1].start;
    const clampedStart = Math.max(minAllowed, Math.min(newStart, maxAllowed - MIN_SEG_DURATION));
    const clampedEnd = Math.min(maxAllowed, Math.max(newEnd, clampedStart + MIN_SEG_DURATION));
    if (Math.abs(clampedStart - seg.start) < 0.001 && Math.abs(clampedEnd - seg.end) < 0.001) {
      renderTimeFields();
      return;
    }
    pushHistory();
    seg.start = clampedStart;
    seg.end = clampedEnd;
    renderAll();
  }

  // Active playback bounds & seeking
  function getActiveBounds() {
    const active = state.segments.filter(s => !s.deleted);
    if (!active.length) return { start: 0, end: state.duration };
    return { start: active[0].start, end: active[active.length - 1].end };
  }

  function clampToActiveTime(t, direction = 0) {
    const active = state.segments.filter(s => !s.deleted);
    if (!active.length) return Math.max(0, Math.min(state.duration, t));
    if (active.find(s => t >= s.start && t <= s.end)) return t;
    if (direction > 0) {
      const next = active.find(s => s.start > t);
      return next ? next.start : active[active.length - 1].end;
    }
    if (direction < 0) {
      for (let i = active.length - 1; i >= 0; i--) {
        if (active[i].end < t) return active[i].end;
      }
      return active[0].start;
    }
    let best = active[0].start;
    let bestDist = Infinity;
    for (const s of active) {
      if (Math.abs(t - s.start) < bestDist) { bestDist = Math.abs(t - s.start); best = s.start; }
      if (Math.abs(t - s.end) < bestDist) { bestDist = Math.abs(t - s.end); best = s.end; }
    }
    return best;
  }

  // Never queue multiple seeks simultaneously.
  let seekBusy = false;
  let pendingSeekTime = null;
  els.video.addEventListener("seeked", () => {
    seekBusy = false;
    if (pendingSeekTime !== null) {
      const next = pendingSeekTime;
      pendingSeekTime = null;
      applyVideoSeek(next);
    }
  });

  function applyVideoSeek(t) {
    if (!Number.isFinite(els.video.duration)) return;
    if (Math.abs(els.video.currentTime - t) <= 0.005) return;
    if (seekBusy) {
      pendingSeekTime = t;
      return;
    }
    seekBusy = true;
    try {
      els.video.currentTime = t;
    } catch {
      seekBusy = false;
    }
  }

  function seekTo(t) {
    const clamped = Math.max(0, Math.min(state.duration, t));
    state.currentTime = clamped;
    applyVideoSeek(clamped);
    updatePlayhead();
    updateTimeReadout();
    updateDeletedBadge();
    if (state.isAudioOnly) renderAudioCanvas();
  }

  function updatePlayUI() {
    els.iconPlay.classList.toggle("hidden", state.isPlaying);
    els.iconPause.classList.toggle("hidden", !state.isPlaying);
  }

  function togglePlay() {
    if (!state.ready) return;
    if (state.isPlaying) {
      els.video.pause();
      state.isPlaying = false;
      updatePlayUI();
      return;
    }
    const bounds = getActiveBounds();
    if (state.currentTime >= bounds.end - 0.1 || state.currentTime < bounds.start) {
      seekTo(bounds.start);
    }
    els.video.volume = state.isMuted ? 0 : state.volume;
    els.video.play().then(() => {
      state.isPlaying = true;
      updatePlayUI();
    }).catch(() => {
      showToast("Playback blocked. Press Play again.");
    });
  }

  function syncPlaybackLoop() {
    if (state.isPlaying && state.ready) {
      const t = els.video.currentTime;
      const bounds = getActiveBounds();
      const seg = state.segments.find(s => t >= s.start && t < s.end);
      if (!seg || seg.deleted) {
        const nextActive = state.segments.find(s => s.start >= t && !s.deleted);
        if (nextActive) {
          els.video.currentTime = nextActive.start;
          state.currentTime = nextActive.start;
        } else {
          els.video.pause();
          state.isPlaying = false;
          state.currentTime = bounds.end;
          updatePlayUI();
        }
      } else {
        state.currentTime = t;
      }
      if (t >= bounds.end) {
        els.video.pause();
        state.isPlaying = false;
        state.currentTime = bounds.end;
        updatePlayUI();
      }
      updatePlayhead();
      updateTimeReadout();
      updateDeletedBadge();
      if (state.isAudioOnly) renderAudioCanvas();
    }
    requestAnimationFrame(syncPlaybackLoop);
  }

  function updateDeletedBadge() {
    const seg = state.segments.find(s => state.currentTime >= s.start && state.currentTime <= s.end);
    els.deletedBadge.classList.toggle("hidden", !(seg && seg.deleted));
  }

  // Real audio waveform canvas
  function renderAudioCanvas() {
    const canvas = els.audioCanvas;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    ctx.fillStyle = "#0c0e14";
    ctx.fillRect(0, 0, w, h);

    const peaks = state.waveform;
    const bars = peaks.length || 1;
    const startX = w * 0.06;
    const spanW = w * 0.88;
    const barW = spanW / bars;
    const midY = h * 0.5;

    for (let i = 0; i < bars; i++) {
      const barTime = (i / bars) * state.duration;
      const seg = state.segments.find(s => barTime >= s.start && barTime <= s.end);
      const isDel = !seg || seg.deleted;
      const amp = Math.max(0.06, peaks[i] || 0);
      const barH = amp * (h * 0.62);
      if (isDel) ctx.fillStyle = "rgba(148, 163, 184, 0.16)";
      else if (barTime <= state.currentTime) ctx.fillStyle = "#6366f1";
      else ctx.fillStyle = "rgba(165, 180, 252, 0.45)";
      ctx.fillRect(startX + i * barW + 1, midY - barH / 2, Math.max(1.5, barW - 2), barH);
    }

    const px = startX + (state.duration > 0 ? (state.currentTime / state.duration) * spanW : 0);
    ctx.strokeStyle = "#f43f5e";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, h * 0.14);
    ctx.lineTo(px, h * 0.86);
    ctx.stroke();
    ctx.restore();
  }

  // Real video thumbnail strip extraction at true aspect ratio (progressively denser when zoomed).
  async function extractThumbnails(url, duration) {
    if (!url || !duration || state.isAudioOnly) return;
    const myGen = ++state.thumbGen;
    const trackRect = els.timelineTrack.getBoundingClientRect();
    const trackH = Math.max(48, Math.round(trackRect.height || 64));
    const trackW = Math.max(320, Math.round((trackRect.width || 960)));
    const probeVideo = document.createElement("video");
    probeVideo.muted = true;
    probeVideo.playsInline = true;
    probeVideo.preload = "auto";
    probeVideo.src = url;
    try {
      await new Promise((resolve, reject) => {
        probeVideo.addEventListener("loadeddata", resolve, { once: true });
        probeVideo.addEventListener("error", reject, { once: true });
      });
      if (myGen !== state.thumbGen) return;
      const vw = Math.max(1, probeVideo.videoWidth || 16);
      const vh = Math.max(1, probeVideo.videoHeight || 9);
      const ratio = vw / vh;
      state.thumbRatio = ratio;
      const cellW = Math.max(24, Math.round(trackH * ratio));
      const count = Math.max(8, Math.min(120, Math.ceil(trackW / cellW)));
      const th = trackH;
      const tw = Math.max(24, Math.round(th * ratio));
      state.thumbs = new Array(count).fill(null);
      for (let i = 0; i < count; i++) {
        if (myGen !== state.thumbGen) return;
        const t = Math.min(Math.max(0, duration - 0.05), ((i + 0.5) / count) * duration);
        probeVideo.currentTime = t;
        await new Promise(resolve => probeVideo.addEventListener("seeked", resolve, { once: true }));
        if (myGen !== state.thumbGen) return;
        const c = document.createElement("canvas");
        c.width = tw;
        c.height = th;
        c.getContext("2d").drawImage(probeVideo, 0, 0, tw, th);
        state.thumbs[i] = c;
        renderTimelineBg();
      }
    } catch {
      // Leave background solid/waveform if browser refuses seeking for thumbnails.
    } finally {
      probeVideo.removeAttribute("src");
      probeVideo.load();
    }
  }

  function renderTimelineBg() {
    const canvas = els.timelineBg;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    if (state.isAudioOnly || !state.thumbs.some(Boolean)) {
      const peaks = state.waveform;
      if (peaks.length) {
        const count = Math.min(peaks.length, Math.floor(w / 4));
        for (let i = 0; i < count; i++) {
          const p = peaks[Math.floor((i / count) * peaks.length)] || 0;
          const amp = Math.max(0.08, p) * (h * 0.78);
          ctx.fillStyle = document.documentElement.dataset.theme === "dark"
            ? "rgba(129, 140, 248, 0.45)"
            : "rgba(79, 70, 229, 0.38)";
          ctx.fillRect((i / count) * w, (h - amp) / 2, Math.max(2, w / count - 1.5), amp);
        }
      }
      return;
    }
    const count = state.thumbs.length;
    const cellW = w / count;
    const ratio = state.thumbRatio || (16 / 9);
    for (let i = 0; i < count; i++) {
      const thumb = state.thumbs[i];
      if (!thumb) continue;
      // Draw at true aspect ratio (cover crop, never stretched).
      const targetRatio = cellW / h;
      let sx = 0, sy = 0, sw = thumb.width, sh = thumb.height;
      if (targetRatio > ratio) {
        sh = Math.round(thumb.width / targetRatio);
        sy = Math.max(0, Math.round((thumb.height - sh) / 2));
      } else if (targetRatio < ratio) {
        sw = Math.round(thumb.height * targetRatio);
        sx = Math.max(0, Math.round((thumb.width - sw) / 2));
      }
      ctx.drawImage(thumb, sx, sy, sw, sh, i * cellW, 0, cellW + 0.5, h);
    }
  }

  function renderTrimMasks() {
    els.trimMasks.replaceChildren();
    let cursor = 0;
    const addMask = (s, e) => {
      if (e - s <= 0.01 || state.duration <= 0) return;
      const m = document.createElement("div");
      m.className = "ed-mask";
      m.style.left = (s / state.duration) * 100 + "%";
      m.style.width = ((e - s) / state.duration) * 100 + "%";
      els.trimMasks.append(m);
    };
    for (const seg of state.segments) {
      if (seg.start > cursor) addMask(cursor, seg.start);
      cursor = seg.end;
    }
    if (cursor < state.duration) addMask(cursor, state.duration);
  }

  function renderSegments() {
    els.segmentsLayer.replaceChildren();
    const isMulti = state.segments.length > 1;
    for (const seg of state.segments) {
      const leftPct = state.duration > 0 ? (seg.start / state.duration) * 100 : 0;
      const widthPct = state.duration > 0 ? ((seg.end - seg.start) / state.duration) * 100 : 100;
      const isSelected = seg.id === state.selectedSegmentId;
      const node = document.createElement("div");
      node.dataset.segId = seg.id;
      node.className = "ed-seg" + (isSelected ? " selected" : "") + (seg.deleted ? " deleted" : "");
      node.style.left = isMulti ? `calc(${leftPct}% + 1px)` : `${leftPct}%`;
      node.style.width = isMulti ? `calc(${widthPct}% - 2px)` : `${widthPct}%`;

      if (!seg.deleted) {
        for (const side of ["left", "right"]) {
          const handle = document.createElement("div");
          handle.className = `ed-handle ${side}`;
          const bar = document.createElement("div");
          bar.className = "ed-handle-bar";
          handle.append(bar);
          handle.addEventListener("mousedown", e => startDrag({ type: "seg-" + side, segId: seg.id }, e));
          handle.addEventListener("touchstart", e => startDrag({ type: "seg-" + side, segId: seg.id }, e), { passive: false });
          node.append(handle);
        }
      }

      // Fix mockup flaw: clicking a kept part selects it AND moves the playhead there.
      node.addEventListener("click", e => {
        e.stopPropagation();
        state.selectedSegmentId = seg.id;
        if (!seg.deleted) {
          const clickedTime = getTimeFromClientX(e.clientX);
          seekTo(Math.max(seg.start, Math.min(seg.end, clickedTime)));
        }
        renderSegments();
        renderTimeFields();
        updateDeleteButtonUI();
      });

      els.segmentsLayer.append(node);
    }
    renderTrimMasks();
    const delCount = state.segments.filter(s => s.deleted).length;
    els.segmentStatus.textContent = `${state.segments.length} ${state.segments.length === 1 ? "part" : "parts"} • ${delCount} deleted`;
  }

  function updatePlayhead() {
    const pct = state.duration > 0 ? (state.currentTime / state.duration) * 100 : 0;
    els.playhead.style.left = pct + "%";
  }

  function updateTimeReadout() {
    els.timeCurrent.textContent = formatTime(state.currentTime);
    els.timeTotal.textContent = formatTime(state.duration);
  }

  function renderTimeFields() {
    const seg = state.segments.find(s => s.id === state.selectedSegmentId);
    if (!seg) return;
    els.inputStart.value = formatTime(seg.start);
    els.inputEnd.value = formatTime(seg.end);
  }

  function updateDeleteButtonUI() {
    const seg = state.segments.find(s => s.id === state.selectedSegmentId);
    const isDel = Boolean(seg && seg.deleted);
    els.iconDelete.classList.toggle("hidden", isDel);
    els.iconRestore.classList.toggle("hidden", !isDel);
    els.btnDelete.title = isDel ? "Restore selected part (Delete)" : "Delete selected part (Delete)";
    els.btnDelete.setAttribute("aria-label", isDel ? "Restore selected part" : "Delete selected part");
  }

  function calculateFinalLength() {
    let total = 0;
    for (const seg of state.segments) {
      if (!seg.deleted && seg.end > seg.start) total += seg.end - seg.start;
    }
    els.finalLength.textContent = formatTime(total);
    return total;
  }

  function renderTimeRuler() {
    const steps = Math.max(2, Math.round(5 * state.zoom));
    els.timeRuler.replaceChildren();
    for (let i = 0; i <= steps; i++) {
      const span = document.createElement("span");
      span.textContent = formatTime((i / steps) * state.duration).replace(/\.\d$/, "");
      els.timeRuler.append(span);
    }
  }

  let zoomThumbTimer;
  function setZoom(val) {
    state.zoom = Math.max(1, Math.min(4, parseFloat(val) || 1));
    els.zoomSlider.value = state.zoom;
    els.zoomLabel.textContent = state.zoom.toFixed(1) + "x";
    els.timelineInner.style.width = state.zoom * 100 + "%";
    renderTimeRuler();
    renderTimelineBg();
    if (state.ready && !state.isAudioOnly && state.session?.url) {
      clearTimeout(zoomThumbTimer);
      zoomThumbTimer = setTimeout(() => {
        const thumbSrc = state.scrubUrl || state.session.url;
        extractThumbnails(thumbSrc, state.duration);
      }, 180);
    }
  }

  function renderAll() {
    renderSegments();
    updatePlayhead();
    updateTimeReadout();
    renderTimeFields();
    updateDeleteButtonUI();
    calculateFinalLength();
    updateUndoRedoButtons();
    renderTimeRuler();
    renderTimelineBg();
    updateDeletedBadge();
    if (state.isAudioOnly) renderAudioCanvas();
  }

  // Dragging (only pushes undo history on mouseup if the segment actually changed!)
  let dragMode = null;

  function getTimeFromClientX(clientX) {
    const rect = els.timelineTrack.getBoundingClientRect();
    if (!rect.width) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * state.duration;
  }

  function startDrag(mode, e) {
    e.preventDefault();
    e.stopPropagation();
    const extra = {};
    if (mode.type === "seg-left" || mode.type === "seg-right") {
      const seg = state.segments.find(s => s.id === mode.segId);
      if (!seg) return;
      state.selectedSegmentId = mode.segId;
      extra.beforeSnap = snapshot();
      extra.origStart = seg.start;
      extra.origEnd = seg.end;
    }
    dragMode = { ...mode, ...extra };
    handleDragMove(e);
  }

  function handleDragMove(e) {
    if (!dragMode) return;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const t = getTimeFromClientX(clientX);
    if (dragMode.type === "playhead") {
      seekTo(clampToActiveTime(t, 0));
      return;
    }
    const idx = state.segments.findIndex(s => s.id === dragMode.segId);
    if (idx === -1) return;
    const seg = state.segments[idx];
    if (dragMode.type === "seg-left") {
      const minS = idx === 0 ? 0 : state.segments[idx - 1].end;
      const maxS = seg.end - MIN_SEG_DURATION;
      seg.start = Math.max(minS, Math.min(maxS, t));
      seekTo(seg.start);
    } else if (dragMode.type === "seg-right") {
      const minE = seg.start + MIN_SEG_DURATION;
      const maxE = idx === state.segments.length - 1 ? state.duration : state.segments[idx + 1].start;
      seg.end = Math.max(minE, Math.min(maxE, t));
      seekTo(seg.end);
    }
    const node = els.segmentsLayer.querySelector(`[data-seg-id="${seg.id}"]`);
    if (node) {
      const isMulti = state.segments.length > 1;
      const leftPct = (seg.start / state.duration) * 100;
      const widthPct = ((seg.end - seg.start) / state.duration) * 100;
      node.style.left = isMulti ? `calc(${leftPct}% + 1px)` : `${leftPct}%`;
      node.style.width = isMulti ? `calc(${widthPct}% - 2px)` : `${widthPct}%`;
    }
    renderTrimMasks();
    renderTimeFields();
    calculateFinalLength();
  }

  function endDrag() {
    if (!dragMode) return;
    if (dragMode.type === "seg-left" || dragMode.type === "seg-right") {
      const seg = state.segments.find(s => s.id === dragMode.segId);
      const changed = seg && (Math.abs(seg.start - dragMode.origStart) > 0.005 || Math.abs(seg.end - dragMode.origEnd) > 0.005);
      // Fix mockup flaw: a drag with no change adds no undo step.
      if (changed) pushHistory(dragMode.beforeSnap);
      renderSegments();
    }
    dragMode = null;
  }

  els.playheadKnob.addEventListener("mousedown", e => startDrag({ type: "playhead" }, e));
  els.playheadKnob.addEventListener("touchstart", e => startDrag({ type: "playhead" }, e), { passive: false });
  els.timelineTrack.addEventListener("mousedown", e => {
    if (e.target === els.timelineTrack || e.target === els.timelineBg) {
      startDrag({ type: "playhead" }, e);
    }
  });
  window.addEventListener("mousemove", handleDragMove);
  window.addEventListener("touchmove", handleDragMove, { passive: false });
  window.addEventListener("mouseup", endDrag);
  window.addEventListener("touchend", endDrag);

  // Close / Discard confirmation + beforeunload
  function requestClose() {
    if (state.isDirty && state.uiState === "ready") {
      els.modalDiscard.classList.remove("hidden");
      return;
    }
    confirmDiscard();
  }

  function confirmDiscard() {
    state.isDirty = false;
    if (state.sessionKey) chrome.storage.session.remove(state.sessionKey).catch(() => {});
    try { state.port?.postMessage({ action: "close" }); } catch {}
    window.close();
  }

  window.addEventListener("beforeunload", e => {
    if (state.isDirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // Export flow
  function startExport() {
    const kept = state.segments.filter(s => !s.deleted).map(s => ({ start: s.start, end: s.end }));
    if (!kept.length) {
      showToast("Keep at least one part to export");
      return;
    }
    const fmt = els.formatSelect.value;
    const delCount = state.segments.filter(s => s.deleted).length;
    els.exportSub.textContent = `Encoding ${fmt.toUpperCase()} • ${delCount ? `Skipping ${delCount} deleted ${delCount === 1 ? "part" : "parts"}` : "Trimming selection"}`;
    state.exportMaxPct = 0;
    els.exportPct.textContent = "";
    els.exportElapsed.textContent = "";
    els.exportSep.classList.add("hidden");
    els.exportMeta.classList.remove("is-visible");
    state.exportStartTs = performance.now();
    setUIState("exporting");
    state.port.postMessage({ action: "export", format: fmt, ranges: kept });
  }

  function cancelActiveOperation() {
    try { state.port?.postMessage({ action: "cancel" }); } catch {}
    if (state.uiState === "exporting") {
      // Fix mockup flaw: keep all edits intact on cancel.
      setUIState("ready");
      showToast("Export cancelled — edits kept");
    } else if (state.uiState === "preparing") {
      window.close();
    }
  }

  // Bind UI buttons
  document.getElementById("btn-close").onclick = requestClose;
  document.getElementById("btn-cancel").onclick = requestClose;
  document.getElementById("btn-prep-cancel").onclick = cancelActiveOperation;
  document.getElementById("btn-export-cancel").onclick = cancelActiveOperation;
  document.getElementById("btn-discard-keep").onclick = () => els.modalDiscard.classList.add("hidden");
  document.getElementById("btn-discard-confirm").onclick = confirmDiscard;
  document.getElementById("btn-save").onclick = startExport;
  document.getElementById("btn-saved-back").onclick = () => setUIState("ready");
  document.getElementById("btn-error-back").onclick = () => setUIState("ready");
  document.getElementById("btn-error-close").onclick = confirmDiscard;
  document.getElementById("btn-error-retry").onclick = () => {
    if (state.lastErrorMode === "export") startExport();
    else if (state.request) startSession(state.request);
  };
  let copyFolderTimer;
  els.btnCopyFolder.onclick = async () => {
    const dir = els.savedFolder.textContent || "";
    if (!dir) return;
    try {
      await navigator.clipboard.writeText(dir);
    } catch {
      return;
    }
    els.savedCopyIcon.classList.add("hidden");
    els.savedCopyLabel.classList.remove("hidden");
    clearTimeout(copyFolderTimer);
    copyFolderTimer = setTimeout(() => {
      els.savedCopyIcon.classList.remove("hidden");
      els.savedCopyLabel.classList.add("hidden");
    }, 1600);
  };
  document.getElementById("btn-open-file").onclick = () => {
    if (state.lastSavedPath) state.port?.postMessage({ action: "open", path: state.lastSavedPath });
  };
  document.getElementById("btn-show-folder").onclick = () => {
    if (state.lastSavedPath) state.port?.postMessage({ action: "show", path: state.lastSavedPath });
  };
  function saveCurrentFrame() {
    if (!state.ready || state.isAudioOnly || state.uiState !== "ready" || state.savingFrame) return;
    if (!state.port) return;
    state.isPlaying = false;
    els.video.pause();
    updatePlayUI();
    const t = Number.isFinite(els.video.currentTime) ? els.video.currentTime : state.currentTime;
    state.savingFrame = true;
    if (els.btnSaveFrame) els.btnSaveFrame.disabled = true;
    try {
      state.port.postMessage({ action: "saveFrame", timestamp: Math.max(0, Math.min(state.duration, t)) });
    } catch {
      state.savingFrame = false;
      if (els.btnSaveFrame) els.btnSaveFrame.disabled = false;
      showToast("Could not reach MediaGrab Companion");
    }
  }

  document.getElementById("btn-play").onclick = togglePlay;
  if (els.btnSaveFrame) els.btnSaveFrame.onclick = saveCurrentFrame;
  document.getElementById("btn-mute").onclick = () => {
    state.isMuted = !state.isMuted;
    els.video.volume = state.isMuted ? 0 : state.volume;
    els.iconVolOn.classList.toggle("hidden", state.isMuted);
    els.iconVolOff.classList.toggle("hidden", !state.isMuted);
    els.volumeSlider.value = state.isMuted ? 0 : state.volume;
  };
  els.volumeSlider.oninput = e => {
    state.volume = parseFloat(e.target.value);
    state.isMuted = state.volume === 0;
    els.video.volume = state.volume;
    els.iconVolOn.classList.toggle("hidden", state.isMuted);
    els.iconVolOff.classList.toggle("hidden", !state.isMuted);
  };
  document.getElementById("btn-split").onclick = splitAtPlayhead;
  document.getElementById("btn-delete").onclick = toggleDeleteSelected;
  document.getElementById("btn-undo").onclick = undo;
  document.getElementById("btn-redo").onclick = redo;
  document.getElementById("btn-reset").onclick = resetEdits;
  els.inputStart.onchange = applyTimeFieldChange;
  els.inputEnd.onchange = applyTimeFieldChange;
  document.getElementById("btn-zoom-out").onclick = () => setZoom(state.zoom - 0.5);
  document.getElementById("btn-zoom-in").onclick = () => setZoom(state.zoom + 0.5);
  els.zoomSlider.oninput = e => setZoom(e.target.value);

  // Shortcuts tooltip: Escape close + live keycap highlight when open
  const shortcutHelp = document.querySelector(".ed-shortcut-help");
  const shortcutsTooltip = document.getElementById("shortcuts-tooltip");
  const btnShortcuts = document.getElementById("btn-shortcuts");
  const shortcutHighlightTimers = new Map();

  function isShortcutsTooltipOpen() {
    if (!shortcutHelp || shortcutHelp.classList.contains("is-dismissed")) return false;
    return shortcutHelp.matches(":hover") || shortcutHelp.matches(":focus-within") ||
      shortcutHelp.classList.contains("is-open");
  }

  function highlightShortcutRow(id) {
    if (!shortcutsTooltip || !isShortcutsTooltipOpen()) return;
    const row = shortcutsTooltip.querySelector(`[data-shortcut-id="${id}"]`);
    if (!row) return;
    row.classList.remove("is-active");
    void row.offsetWidth;
    row.classList.add("is-active");
    if (shortcutHighlightTimers.has(id)) clearTimeout(shortcutHighlightTimers.get(id));
    shortcutHighlightTimers.set(id, setTimeout(() => {
      row.classList.remove("is-active");
      shortcutHighlightTimers.delete(id);
    }, 380));
  }

  if (shortcutHelp) {
    shortcutHelp.addEventListener("pointerleave", () => {
      shortcutHelp.classList.remove("is-dismissed");
    });
    shortcutHelp.addEventListener("focusout", e => {
      if (!shortcutHelp.contains(e.relatedTarget)) {
        shortcutHelp.classList.remove("is-dismissed");
      }
    });
  }
  if (btnShortcuts) {
    btnShortcuts.addEventListener("pointerenter", () => {
      shortcutHelp?.classList.remove("is-dismissed");
    });
  }

  // Fix mockup flaw: keyboard shortcuts work after using range sliders (ignore only text inputs/selects/textareas/open dropdowns).
  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && isShortcutsTooltipOpen()) {
      e.preventDefault();
      shortcutHelp.classList.add("is-dismissed");
      shortcutHelp.classList.remove("is-open");
      if (shortcutHelp.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      return;
    }
    if (state.uiState !== "ready" || !els.modalDiscard.classList.contains("hidden")) return;
    if (window.MGDropdown?.anyOpen()) return;
    const active = document.activeElement;
    if (active && (active.tagName === "SELECT" || active.tagName === "TEXTAREA" ||
        (active.tagName === "INPUT" && active.type !== "range"))) {
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      highlightShortcutRow("play-pause");
      togglePlay();
    } else if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      highlightShortcutRow("split");
      splitAtPlayhead();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      highlightShortcutRow("delete-restore");
      toggleDeleteSelected();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) {
        highlightShortcutRow("redo");
        redo();
      } else {
        highlightShortcutRow("undo");
        undo();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      highlightShortcutRow("redo");
      redo();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      highlightShortcutRow(e.shiftKey ? "jump-second" : "step-frame");
      const step = e.shiftKey ? 1.0 : (1 / (state.fps > 0 ? state.fps : 30));
      seekTo(clampToActiveTime(Math.max(0, state.currentTime - step), -1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      highlightShortcutRow(e.shiftKey ? "jump-second" : "step-frame");
      const step = e.shiftKey ? 1.0 : (1 / (state.fps > 0 ? state.fps : 30));
      seekTo(clampToActiveTime(Math.min(state.duration, state.currentTime + step), 1));
    } else if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!state.isAudioOnly) {
        e.preventDefault();
        highlightShortcutRow("save-frame");
        saveCurrentFrame();
      }
    }
  });

  window.addEventListener("resize", () => {
    if (state.ready && state.uiState === "ready") {
      renderTimelineBg();
      if (state.isAudioOnly) renderAudioCanvas();
    }
  });

  // Boot edit session from query string parameters
  const params = new URLSearchParams(location.search);
  const sessionKey = params.get("session");
  state.sessionKey = sessionKey;

  function clearPrepPillTimers() {
    if (state.prepPillShowTimer) {
      clearTimeout(state.prepPillShowTimer);
      state.prepPillShowTimer = null;
    }
    if (state.prepPillHideTimer) {
      clearTimeout(state.prepPillHideTimer);
      state.prepPillHideTimer = null;
    }
  }

  function schedulePrepPillShow() {
    if (state.prepPostDownload || els.prepMeta.classList.contains("is-visible") || state.prepPillShowTimer) return;
    state.prepPillShowTimer = setTimeout(() => {
      state.prepPillShowTimer = null;
      if (state.prepPostDownload || state.uiState !== "preparing") return;
      state.prepPillShownAt = performance.now();
      els.prepMeta.classList.add("is-visible");
    }, 400);
  }

  function hidePrepPillSmoothly() {
    if (state.prepPillShowTimer) {
      clearTimeout(state.prepPillShowTimer);
      state.prepPillShowTimer = null;
    }
    if (!els.prepMeta.classList.contains("is-visible")) return;
    const elapsed = performance.now() - state.prepPillShownAt;
    const remain = Math.max(0, 500 - elapsed);
    if (remain === 0) {
      els.prepMeta.classList.remove("is-visible");
      return;
    }
    if (state.prepPillHideTimer) clearTimeout(state.prepPillHideTimer);
    state.prepPillHideTimer = setTimeout(() => {
      state.prepPillHideTimer = null;
      els.prepMeta.classList.remove("is-visible");
    }, remain);
  }

  function startSession(req) {
    if (req?.path && !req?.url && typeof UI !== "undefined" && !UI.canTrimFile({ path: req.path })) {
      showError("Unsupported file type", "Only video and audio files can be trimmed in the editor.", "fatal");
      return;
    }
    clearPrepPillTimers();
    state.ready = false;
    state.request = req;
    state.prepMaxPct = 0;
    state.prepPostDownload = false;
    state.prepPillShownAt = 0;
    els.prepSub.textContent = "Downloading stream & generating timeline thumbnails";
    els.prepPct.textContent = "";
    els.prepDetail.textContent = "";
    els.prepSep.classList.add("hidden");
    els.prepMeta.classList.remove("is-visible");
    setUIState("preparing");

    if (state.port) {
      try { state.port.disconnect(); } catch {}
      state.port = null;
    }

    const port = chrome.runtime.connect({ name: "editorSession" });
    state.port = port;
    port.onMessage.addListener(msg => {
      if (state.port !== port) return;
      if (msg.event === "prepareProgress" || msg.progress) {
        const text = String(msg.progress || "Preparing media…").trim();
        const pctMatch = text.match(/([\d.]+)%/);
        if (pctMatch) {
          const pct = Math.max(0, Math.min(100, Number(pctMatch[1])));
          if (state.prepPostDownload) {
            els.prepSub.textContent = "Finishing download…";
            hidePrepPillSmoothly();
            return;
          }
          if (pct < state.prepMaxPct) {
            if (state.prepMaxPct >= 95) {
              state.prepPostDownload = true;
              els.prepSub.textContent = "Finishing download…";
              hidePrepPillSmoothly();
            }
            return;
          }
          state.prepMaxPct = pct;
          if (pct >= 100) {
            state.prepPostDownload = true;
            els.prepSub.textContent = "Finalizing media…";
            hidePrepPillSmoothly();
            return;
          }
          els.prepPct.textContent = Math.round(pct) + "%";
          const rest = text.replace(pctMatch[0], "").replace(/Unknown\s+B\/s/i, "").trim();
          els.prepDetail.textContent = rest;
          els.prepSep.classList.toggle("hidden", !rest);
          schedulePrepPillShow();
        } else {
          if (state.prepMaxPct > 0) state.prepPostDownload = true;
          els.prepSub.textContent = text;
          hidePrepPillSmoothly();
        }
        return;
      }
      if (msg.event === "ready") {
        clearPrepPillTimers();
        const s = msg.session;
        state.session = s;
        state.duration = s.duration || 0;
        state.fps = Number(s.fps) > 0 ? Number(s.fps) : 0;
        state.scrubUrl = null;
        state.isAudioOnly = Boolean(s.audioOnly);
        state.waveform = Array.isArray(s.waveform) ? s.waveform : [];
        state.segments = [{ id: "seg-1", start: 0, end: state.duration, deleted: false }];
        state.selectedSegmentId = "seg-1";
        state.ready = true;
        els.filename.textContent = s.filename;
        els.filename.title = s.filename;

        // Populate only formats the companion supports (never MOV).
        const opts = state.isAudioOnly ? AUDIO_FORMATS : VIDEO_FORMATS;
        const preferred = (req.defaultFormat || (state.isAudioOnly ? "mp3" : "mp4")).toLowerCase();
        const initial = opts.some(o => o.value === preferred) ? preferred : opts[0].value;
        els.formatSelect.setOptions(opts, initial);

        els.video.src = s.url;
        els.video.volume = state.volume;
        els.video.classList.toggle("hidden", state.isAudioOnly);
        if (els.btnSaveFrame) {
          els.btnSaveFrame.classList.toggle("hidden", state.isAudioOnly);
          els.btnSaveFrame.disabled = false;
        }
        state.savingFrame = false;
        els.audioCanvas.classList.toggle("hidden", !state.isAudioOnly);
        els.audioBadge.classList.toggle("hidden", !state.isAudioOnly);
        if (state.isAudioOnly) {
          const sr = s.sampleRate ? (s.sampleRate / 1000).toFixed(s.sampleRate % 1000 ? 1 : 0) + " kHz" : "";
          const ch = s.channels === 1 ? "Mono" : s.channels === 2 ? "Stereo" : "";
          els.audioBadge.textContent = ["Audio Only", sr, ch].filter(Boolean).join(" • ");
        }
        els.previewCopyBadge.classList.toggle("hidden", !s.previewTranscoded);

        setUIState("ready");
        if (!state.isAudioOnly) extractThumbnails(s.url, state.duration);
        return;
      }
      if (msg.event === "scrubReady" && msg.url && state.ready && !state.isAudioOnly) {
        state.scrubUrl = msg.url;
        const wasPlaying = state.isPlaying;
        const resumeTime = state.currentTime;
        const vol = state.isMuted ? 0 : state.volume;
        seekBusy = false;
        pendingSeekTime = null;
        els.video.addEventListener("loadedmetadata", () => {
          els.video.volume = vol;
          try { els.video.currentTime = resumeTime; } catch {}
          if (wasPlaying) els.video.play().catch(() => {});
        }, { once: true });
        els.video.src = msg.url;
        els.previewCopyBadge.classList.remove("hidden");
        return;
      }
      if (msg.event === "exportProgress") {
        const raw = Number(msg.percent);
        if (!Number.isFinite(raw)) return;
        const pct = Math.max(state.exportMaxPct, Math.min(100, raw));
        state.exportMaxPct = pct;
        if (pct > 0) {
          els.exportPct.textContent = Math.round(pct) + "%";
          const elapsedSec = Math.floor((performance.now() - state.exportStartTs) / 1000);
          els.exportElapsed.textContent = elapsedSec + "s elapsed";
          els.exportSep.classList.remove("hidden");
          els.exportMeta.classList.add("is-visible");
        }
        return;
      }
      if (msg.event === "exportDone") {
        state.lastSavedPath = msg.path;
        state.isDirty = false;
        const name = msg.path.split(/[\\/]/).pop() || msg.path;
        const dir = msg.path.split(/[\\/]/).slice(0, -1).join("\\");
        els.savedDur.textContent = formatTime(msg.duration || 0);
        els.savedFmt.textContent = (els.formatSelect.value || "").toUpperCase() || "—";
        els.savedSize.textContent = formatBytes(msg.fileSize) || "—";
        els.savedFilename.textContent = name;
        els.savedFilename.title = name;
        els.savedFolder.textContent = dir;
        els.savedFolder.title = dir;
        setUIState("saved");
        return;
      }
      if (msg.event === "exportCancelled") {
        setUIState("ready");
        return;
      }
      if (msg.event === "exportError") {
        showError("Couldn’t export this file", msg.error || "Export failed. Your edits are still intact.", "export");
        return;
      }
      if (msg.event === "frameSaved") {
        state.savingFrame = false;
        if (els.btnSaveFrame) els.btnSaveFrame.disabled = false;
        showSavedFrameCard(msg.path || "");
        return;
      }
      if (msg.event === "frameError") {
        state.savingFrame = false;
        if (els.btnSaveFrame) els.btnSaveFrame.disabled = false;
        showToast(msg.error || "Could not save frame.");
        return;
      }
      if (msg.event === "cancelled") {
        confirmDiscard();
        return;
      }
      if (msg.event === "error") {
        showError(
          msg.outdated ? "Update required" : "Couldn’t open this file",
          msg.error || "Could not prepare media for editing.",
          msg.outdated || msg.missing ? "fatal" : "prepare"
        );
      }
    });
    port.onDisconnect.addListener(() => {
      if (state.port !== port) return;
      if (!state.ready && state.uiState === "preparing") {
        showError("Companion disconnected", "Make sure MediaGrab Companion is installed and try again.", "prepare");
      }
    });
    port.postMessage({ action: "start", ...req });
  }

  async function boot() {
    if (!sessionKey) {
      showError("Nothing to edit", "Open a video or audio file from MediaGrab to launch the editor.", "fatal");
      return;
    }
    const stored = await chrome.storage.session.get(sessionKey);
    const req = stored?.[sessionKey];
    if (!req) {
      showError("Session expired", "Start Trim & download again from MediaGrab.", "fatal");
      return;
    }
    // Keep sessionKey until the tab is explicitly closed so Retry/reload works.
    startSession(req);
  }

  requestAnimationFrame(syncPlaybackLoop);
  boot();
})();
