// Collect only artwork associated with the selected player. Never seek or play it.
function videoArtwork(site, values, title = document.title) {
  const sources = new Set();
  for (const value of values) {
    if (!value) continue;
    try {
      const url = new URL(value, location.href);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) sources.add(url.href);
    } catch {}
  }
  if (!sources.size) return;
  return {type:"image", site, title, url:[...sources][0], artwork:[...sources]};
}

function posterSources(img) {
  if (!img) return [];
  const srcset = img.srcset?.split(/,\s*/).map(entry => entry.trim().split(/\s+/)[0]) || [];
  return [img.currentSrc, img.src, ...srcset];
}

function installMediaMenu(resolveMedia, onHeldChange) {
  let held = false;
  function setHeld(value) {
    if (held === value) return;
    held = value;
    onHeldChange?.(value);
  }
  let hotkey = "Backquote";
  chrome.storage?.local.get("hotkey").then(settings => {
    hotkey = settings.hotkey || "Backquote";
  });
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes.hotkey) {
      setHeld(false);
      hotkey = changes.hotkey.newValue || "Backquote";
    }
  });
  let missing = false;
  chrome.storage?.local?.get("companionMissing").then(s => missing = Boolean(s?.companionMissing));
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes.companionMissing) missing = Boolean(changes.companionMissing.newValue);
  });
  let menu;
  let menuItems = [];
  let notice;
  let pending = false;

  function editing(event) {
    return event.composedPath().some(node => node instanceof Element &&
      (node.isContentEditable || node.matches('input, textarea, select, [role="textbox"]')));
  }

  function closeMenu() {
    menu?.remove();
    menu = null;
    menuItems = [];
  }

  window.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMenu();
    const h = UI.parseHotkey(hotkey);
    const match = event.code === h.code &&
      event.ctrlKey === h.ctrl &&
      event.altKey === h.alt &&
      event.shiftKey === h.shift &&
      event.metaKey === h.meta;
    if (match && !event.repeat) setHeld(!editing(event) && !event.isComposing);
  }, true);
  window.addEventListener("keyup", event => {
    const h = UI.parseHotkey(hotkey);
    if (event.code === h.code ||
        (h.ctrl && !event.ctrlKey) ||
        (h.alt && !event.altKey) ||
        (h.shift && !event.shiftKey) ||
        (h.meta && !event.metaKey)) {
      setHeld(false);
    }
  }, true);
  window.addEventListener("blur", () => {
    setHeld(false);
    closeMenu();
  });
  window.addEventListener("scroll", closeMenu, true);
  // Capture before page handlers. Outside a closed shadow root the event target
  // is the host, so resolve the button here instead of bubbling through the page.
  function captureMenu(event) {
    if (!menu) return;
    if (!event.composedPath().includes(menu)) {
      if (event.type === "pointerdown") closeMenu();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "click" || !event.isTrusted || event.button !== 0) return;
    const item = menuItems.find(({ button }) => {
      if (event.detail === 0) return button.matches(":focus");
      const box = button.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX < box.right &&
        event.clientY >= box.top && event.clientY < box.bottom;
    });
    if (!item?.stayOpen) closeMenu();
    item?.run();
  }
  for (const name of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick"]) {
    window.addEventListener(name, captureMenu, { capture: true, passive: false });
  }

  const { el, icon, button, surface } = UI;

  // Part C: On-page compact expandable download queue card (inside closed shadow DOM)
  let queueWidget = null;
  let queueExpanded = false;
  let hasTabQueue = false;
  let widgetDismissed = false;
  let widgetHovered = false;
  let widgetClosing = false;
  let autoFadeTimer = null;
  let autoRemoveTimer = null;
  let lastJobCount = 0;
  const collectingItems = new Map();
  let lastQueueJobs = [];
  let lastQueueBatch = null;
  let collectSeq = 0;

  function mergedQueueJobs() {
    const local = [...collectingItems.values()].map(entry => entry.job);
    return local.length ? [...local, ...lastQueueJobs] : lastQueueJobs;
  }

  function refreshQueueWidget() {
    renderOnPageQueue(mergedQueueJobs(), lastQueueBatch);
  }

  function startGalleryCollection(collectAll, count, zipName, existingEntry = null) {
    if (notice?.host.isConnected) {
      clearNoticeTimers(notice);
      notice.host.remove();
      notice = null;
    }
    const id = existingEntry ? existingEntry.id : `collect-${Date.now()}-${++collectSeq}`;
    const controller = new AbortController();
    let timedOut = false;
    const entry = existingEntry || {
      id,
      collectAll,
      count,
      zipName,
      cancelled: false,
      controller,
      timeoutId: null,
      job: {
        id,
        kind: "downloadAll",
        status: "active",
        phase: "starting",
        title: zipName || "Gallery",
        progress: `Collecting ${count} slides…`,
        percent: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    };
    const resetInactivityTimer = () => {
      if (entry.timeoutId) clearTimeout(entry.timeoutId);
      entry.timeoutId = setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch {}
      }, 25000);
    };
    entry.cancelled = false;
    entry.controller = controller;
    entry.job.status = "active";
    entry.job.phase = "starting";
    entry.job.error = undefined;
    entry.job.progress = `Collecting ${count} slides…`;
    entry.job.updatedAt = Date.now();
    collectingItems.set(id, entry);
    hasTabQueue = true;
    widgetDismissed = false;
    resetInactivityTimer();
    refreshQueueWidget();

    const onProgress = (done, total) => {
      if (entry.cancelled || !collectingItems.has(id)) return;
      resetInactivityTimer();
      if (Number.isInteger(done) && Number.isInteger(total) && total > 0) {
        entry.job.progress = `Collecting ${done} of ${total} slides…`;
        entry.job.updatedAt = Date.now();
        refreshQueueWidget();
      }
    };

    Promise.resolve()
      .then(() => collectAll(controller.signal, onProgress))
      .then(collected => {
        clearTimeout(entry.timeoutId);
        if (entry.cancelled || !collectingItems.has(id)) return;
        if (!Array.isArray(collected) || collected.length < 2) {
          entry.job.status = "failed";
          entry.job.error = timedOut ? "Timed out collecting slides." : "Could not collect all slides.";
          entry.job.progress = entry.job.error;
          entry.job.updatedAt = Date.now();
          refreshQueueWidget();
          return;
        }
        collectingItems.delete(id);
        refreshQueueWidget();
        performAll(collected, zipName);
      })
      .catch(() => {
        clearTimeout(entry.timeoutId);
        if (entry.cancelled || !collectingItems.has(id)) return;
        entry.job.status = "failed";
        entry.job.error = timedOut ? "Timed out collecting slides." : "Could not collect all slides.";
        entry.job.progress = entry.job.error;
        entry.job.updatedAt = Date.now();
        refreshQueueWidget();
      });
  }

  function clearWidgetTimers(force = false) {
    if (widgetClosing && !force) return;
    if (autoFadeTimer) { clearTimeout(autoFadeTimer); autoFadeTimer = null; }
    if (autoRemoveTimer) { clearTimeout(autoRemoveTimer); autoRemoveTimer = null; }
    if (queueWidget?.box) queueWidget.box.classList.remove("is-fading");
    if (queueWidget?.host) queueWidget.host.style.setProperty("pointer-events", "none", "important");
  }

  function hideQueueWidget() {
    widgetClosing = false;
    clearWidgetTimers(true);
    queueExpanded = false;
    if (queueWidget?.host.isConnected) {
      queueWidget.host.remove();
      queueWidget = null;
    }
  }

  function fadeOutQueueWidget(dismiss = true) {
    if (!queueWidget?.host.isConnected) {
      if (dismiss) widgetDismissed = true;
      return;
    }
    if (dismiss) widgetClosing = true;
    if (autoFadeTimer) { clearTimeout(autoFadeTimer); autoFadeTimer = null; }
    if (autoRemoveTimer) return;
    queueWidget.host.style.setProperty("pointer-events", "none", "important");
    queueWidget.box.classList.add("is-fading");
    autoRemoveTimer = setTimeout(() => {
      autoRemoveTimer = null;
      if (!queueWidget) return;
      if (dismiss) widgetDismissed = true;
      hideQueueWidget();
    }, 200);
  }

  function scheduleAllSavedFade() {
    if (widgetClosing) return;
    clearWidgetTimers();
    if (!queueWidget || queueExpanded || widgetHovered) return;
    autoFadeTimer = setTimeout(() => {
      autoFadeTimer = null;
      if (!queueWidget || queueExpanded || widgetHovered || widgetClosing) return;
      queueWidget.box.classList.add("is-fading");
      autoRemoveTimer = setTimeout(() => {
        autoRemoveTimer = null;
        if (!queueWidget || queueExpanded || widgetHovered || widgetClosing) return;
        widgetDismissed = true;
        hideQueueWidget();
      }, 200);
    }, 6000);
  }

  function setQueueExpanded(next) {
    if (!queueWidget) return;
    queueExpanded = Boolean(next);
    if (queueExpanded) {
      clearWidgetTimers();
      queueWidget.expanded.hidden = false;
      queueWidget.expanded.classList.add("is-mounted");
      void queueWidget.expanded.offsetHeight;
      queueWidget.expanded.classList.add("is-open");
      queueWidget.expanded.setAttribute("aria-hidden", "false");
    } else {
      queueWidget.expanded.classList.remove("is-open");
      queueWidget.expanded.setAttribute("aria-hidden", "true");
      const ref = queueWidget.expanded;
      setTimeout(() => {
        if (!queueExpanded && ref) {
          ref.classList.remove("is-mounted");
          ref.hidden = true;
        }
      }, 200);
      if (queueWidget.lastSum?.activeCount === 0 && queueWidget.lastSum?.queuedCount === 0 &&
          queueWidget.lastSum?.failedCount === 0 && queueWidget.lastSum?.savedCount > 0) {
        scheduleAllSavedFade();
      }
    }
    queueWidget.trigger.setAttribute("aria-expanded", String(queueExpanded));
    queueWidget.chevron.classList.toggle("is-open", queueExpanded);
  }

  function ensureQueueWidget() {
    if (queueWidget?.host.isConnected) return queueWidget;
    const { host, box } = surface("mgq-widget", true);
    host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;background:none!important;border:0!important;box-shadow:none!important";
    for (const name of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      box.addEventListener(name, e => e.stopPropagation());
    }
    box.addEventListener("pointerenter", () => {
      if (widgetClosing) return;
      widgetHovered = true;
      clearWidgetTimers();
    });
    box.addEventListener("pointerleave", () => {
      if (widgetClosing) return;
      widgetHovered = false;
      if (queueWidget?.lastSum?.activeCount === 0 && queueWidget.lastSum?.queuedCount === 0 &&
          queueWidget.lastSum?.failedCount === 0 && queueWidget.lastSum?.savedCount > 0) {
        scheduleAllSavedFade();
      }
    });

    const expanded = el("div", "mgq-expanded");
    expanded.hidden = true;
    expanded.style.display = "none";
    expanded.setAttribute("aria-hidden", "true");
    // Remove inline display:none only while mounted/open so unstyled shadow CSS never shows an empty box.
    const syncExpandedInlineDisplay = () => {
      expanded.style.display = expanded.hidden ? "none" : "";
    };
    const origSetExpanded = setQueueExpanded;

    const expHead = el("div", "mgq-expanded-head");
    const expSummary = el("p", "mgq-expanded-summary", "Downloads");
    const expActions = el("div", "mgq-actions");
    const cancelAllBtn = el("button", "mgq-btn-cancel-all", "Cancel all");
    cancelAllBtn.type = "button";
    const clearBtn = el("button", "mgq-btn-clear", "Clear finished");
    clearBtn.type = "button";
    const collapseBtn = el("button", "mgq-icon-btn");
    collapseBtn.type = "button";
    collapseBtn.setAttribute("aria-label", "Collapse downloads");
    collapseBtn.append(window.MGQueue.makeIcon("chevronDown"));
    expActions.append(cancelAllBtn, clearBtn, collapseBtn);
    expHead.append(expSummary, expActions);

    const listWrap = el("div", "mgq-list-wrap");
    const fadeTop = el("div", "mgq-fade-top");
    const listEl = el("div", "mgq-list");
    listEl.setAttribute("role", "list");
    listEl.setAttribute("aria-label", "Downloads");
    const fadeBottom = el("div", "mgq-fade-bottom");
    listWrap.append(fadeTop, listEl, fadeBottom);
    expanded.append(expHead, listWrap);

    const trigger = el("div", "mgq-compact");
    trigger.setAttribute("role", "button");
    trigger.tabIndex = 0;
    trigger.setAttribute("aria-expanded", "false");
    const row = el("div", "mgq-row");
    row.style.width = "100%";
    const badge = el("div", "mgq-badge is-dl");
    badge.append(window.MGQueue.makeIcon("download"));
    const textWrap = el("div", "mgq-text");
    const titleEl = el("p", "mgq-title", "Downloading");
    const subEl = el("p", "mgq-meta is-mono", "");
    textWrap.append(titleEl, subEl);
    const closeBtn = el("button", "mgq-compact-close");
    closeBtn.type = "button";
    closeBtn.hidden = true;
    closeBtn.title = "Hide download card";
    closeBtn.setAttribute("aria-label", "Hide download card");
    closeBtn.append(window.MGQueue.makeIcon("x"));
    const chevron = window.MGQueue.makeIcon("chevronUp", "mgq-chevron");
    row.append(badge, textWrap, closeBtn, chevron);

    const track = el("div", "mgq-bar-track");
    const barFill = el("div", "mgq-bar-fill");
    track.append(barFill);
    trigger.append(row, track);

    box.append(expanded, trigger);

    const listCtrl = window.MGQueue.createListController({
      container: listEl,
      fadeTop,
      fadeBottom,
      onAction: (action, job) => {
        if (typeof job.id === "string" && job.id.startsWith("collect-")) {
          const entry = collectingItems.get(job.id);
          if (!entry) return;
          if (action === "cancel") {
            entry.cancelled = true;
            clearTimeout(entry.timeoutId);
            try { entry.controller?.abort(); } catch {}
            collectingItems.delete(job.id);
            refreshQueueWidget();
          } else if (action === "retry") {
            startGalleryCollection(entry.collectAll, entry.count, entry.zipName, entry);
          } else if (action === "remove") {
            entry.cancelled = true;
            clearTimeout(entry.timeoutId);
            collectingItems.delete(job.id);
            refreshQueueWidget();
          }
          return;
        }
        if (action === "cancel") chrome.runtime.sendMessage({ action: "cancel", id: job.id });
        else if (action === "retry") chrome.runtime.sendMessage({ action: "retryDownload", id: job.id, async: true });
        else if (action === "remove") chrome.runtime.sendMessage({ action: "removeDownload", id: job.id });
        else if (action === "folder") chrome.runtime.sendMessage({ action: "show", file: job.file });
        else if (action === "trim" && job.file?.path) {
          chrome.runtime.sendMessage({ action: "openEditor", path: job.file.path })
            .then(reply => { if (reply?.error) show(reply.error); })
            .catch(() => show("Could not reach MediaGrab. Refresh this page and try again."));
        }
      },
    });

    const toggle = () => {
      const next = !queueExpanded;
      if (next) expanded.style.display = "flex";
      origSetExpanded(next);
      if (!next) setTimeout(syncExpandedInlineDisplay, 210);
    };
    trigger.addEventListener("click", toggle);
    trigger.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
    });
    collapseBtn.addEventListener("click", () => {
      origSetExpanded(false);
      setTimeout(syncExpandedInlineDisplay, 210);
    });
    closeBtn.addEventListener("click", e => {
      e.stopPropagation();
      fadeOutQueueWidget(true);
    });
    clearBtn.addEventListener("click", () => chrome.runtime.sendMessage({ action: "clearFinished" }));
    window.MGQueue.wireConfirmCancelAll(cancelAllBtn, () => {
      for (const entry of [...collectingItems.values()]) {
        if (entry.job.status === "active") {
          entry.cancelled = true;
          clearTimeout(entry.timeoutId);
          try { entry.controller?.abort(); } catch {}
          collectingItems.delete(entry.id);
        }
      }
      refreshQueueWidget();
      chrome.runtime.sendMessage({ action: "cancelAll" });
    });

    queueWidget = {
      host, box, expanded, expSummary, cancelAllBtn, clearBtn, closeBtn,
      trigger, badge, titleEl, subEl, chevron, track, barFill, listCtrl, lastSum: null,
    };
    return queueWidget;
  }

  function renderOnPageQueue(jobs, batch = null) {
    if (!window.MGQueue) return;
    if (!Array.isArray(jobs) || !jobs.length) {
      lastJobCount = 0;
      widgetDismissed = false;
      hideQueueWidget();
      return;
    }
    const activeNow = jobs.some(j => j.status === "active" || j.status === "queued");
    if (jobs.length > lastJobCount || activeNow) {
      if (activeNow && jobs.length > lastJobCount) widgetDismissed = false;
    }
    lastJobCount = jobs.length;
    if (!hasTabQueue || widgetDismissed) return;

    const w = ensureQueueWidget();
    const sum = window.MGQueue.summarize(jobs, batch);
    w.lastSum = sum;
    w.expSummary.textContent = sum.text;
    w.cancelAllBtn.disabled = sum.activeCount + sum.queuedCount === 0;
    w.clearBtn.disabled = sum.finishedCount === 0;
    w.closeBtn.hidden = !(sum.activeCount === 0 && sum.queuedCount === 0 && sum.failedCount > 0);
    w.listCtrl.render(jobs);

    // Update compact trigger pill in place
    w.badge.className = "mgq-badge";
    if (sum.activeCount > 0) {
      clearWidgetTimers();
      w.badge.classList.add("is-dl");
      w.badge.replaceChildren(window.MGQueue.makeIcon("download"));
      w.titleEl.textContent = `${sum.activeCount} downloading`;
      w.subEl.textContent = sum.compactSub;
      w.track.hidden = false;
      w.barFill.style.width = `${sum.batchPct}%`;
    } else if (sum.queuedCount > 0) {
      clearWidgetTimers();
      w.badge.classList.add("is-queued");
      w.badge.replaceChildren(window.MGQueue.makeIcon("clock"));
      w.titleEl.textContent = `${sum.queuedCount} queued`;
      w.subEl.textContent = "Waiting to start…";
      w.track.hidden = true;
    } else if (sum.failedCount > 0) {
      clearWidgetTimers();
      w.badge.classList.add("is-failed");
      w.badge.replaceChildren(window.MGQueue.makeIcon("alert"));
      w.titleEl.textContent = `${sum.failedCount} failed`;
      w.subEl.textContent = sum.savedCount > 0 ? `${sum.savedCount} saved · Click to retry` : "Click to retry";
      w.track.hidden = true;
    } else {
      w.badge.classList.add("is-saved");
      w.badge.replaceChildren(window.MGQueue.makeIcon("check"));
      w.titleEl.textContent = `${sum.savedCount} saved`;
      w.subEl.textContent = "All downloads complete";
      w.track.hidden = true;
      scheduleAllSavedFade();
    }
  }

  // Outside-click close works cleanly even with closed shadow DOM via composedPath().
  document.addEventListener("pointerdown", e => {
    if (queueExpanded && queueWidget && !e.composedPath().includes(queueWidget.host)) {
      setQueueExpanded(false);
    }
  }, true);

  chrome.runtime?.onMessage?.addListener(message => {
    if (message.action === "downloadsUpdated") {
      hasTabQueue = true;
      lastQueueJobs = Array.isArray(message.jobs) ? message.jobs : [];
      lastQueueBatch = message.batch || null;
      if (notice?.host.isConnected) {
        clearNoticeTimers(notice);
        notice.host.remove();
        notice = null;
      }
      refreshQueueWidget();
      return;
    }
    if (pending && message.action === "downloadStatus" && !hasTabQueue) show(message.state.text);
  });

  let cancelBatch = false;
  function clearNoticeTimers(current) {
    if (!current || current.closing) return;
    if (current.timer) { clearTimeout(current.timer); current.timer = null; }
    if (current.fadeTimer) { clearTimeout(current.fadeTimer); current.fadeTimer = null; }
    current.box.classList.remove("is-fading");
    current.host.style.removeProperty("pointer-events");
  }

  function dismissNotice(current, userInitiated = false) {
    if (!current || !current.host.isConnected) return;
    if (userInitiated) current.closing = true;
    if (current.timer) { clearTimeout(current.timer); current.timer = null; }
    if (current.fadeTimer) return;
    current.host.style.setProperty("pointer-events", "none", "important");
    current.box.classList.add("is-fading");
    current.fadeTimer = setTimeout(() => {
      current.fadeTimer = null;
      current.host.remove();
      if (notice === current) notice = null;
    }, 200);
  }

  function scheduleNoticeAutoHide(current) {
    if (!current || current.closing) return;
    clearNoticeTimers(current);
    if (current.running || current.hovered || !current.host.isConnected) return;
    current.timer = setTimeout(() => {
      current.timer = null;
      if (!current.running && !current.hovered && !current.closing) dismissNotice(current, false);
    }, 8000);
  }

  function show(text, file, retry, retryLabel = 'Retry') {
    if (pending && notice?.host.isConnected && notice.running && !notice.closing) {
      clearNoticeTimers(notice);
      notice.label.textContent = text;
      notice.label.title = text;
      const progress = UI.progress(text);
      notice.box.querySelector("progress").replaceWith(progress);
      return;
    }
    if (notice?.closing) notice = null;
    // Replace the progress row in place so completion never creates a second card.
    const current = notice?.host.isConnected ? notice : surface("toast stack");
    notice = current;
    const {host, box} = current;
    clearNoticeTimers(current);
    current.running = pending;
    box.style.removeProperty("border-color");
    host.style.cssText = "bottom:18px!important;right:18px!important;background:none!important;border:0!important;box-shadow:none!important";
    box.setAttribute("role", "status");
    const label = current.label = el("p", "small" + (pending || file ? " ellipsis" : ""), text);
    label.title = file?.path || text;
    const title = pending ? "Downloading" : file ? "Saved" : retry ? "Download failed" : "MediaGrab";
    const symbol = pending ? "download" : file ? "check" : retry ? "alert" : "link";
    const row = el("div", "row", el("span", "badge " + (file ? "success" : retry ? "danger" : ""), icon(symbol)),
      el("div", "grow", el("h3", "", title), label));
    if (pending) row.append(button("Cancel", () => {
      cancelBatch = true;
      chrome.runtime.sendMessage({ action:"cancel" });
    }, "danger"));
    else if (file) {
      if (UI.canTrimFile(file)) {
        const trimBtn = button("", async () => {
          try {
            const reply = await chrome.runtime.sendMessage({ action: "openEditor", path: file.path });
            if (reply?.error) show(reply.error);
          } catch {
            show("Could not reach MediaGrab. Refresh this page and try again.");
          }
        }, "ghost toast-action", "scissors");
        trimBtn.title = "Trim in editor";
        trimBtn.setAttribute("aria-label", trimBtn.title);
        row.append(trimBtn);
      }
      const reveal = button("", () => chrome.runtime.sendMessage({action:"show", file}), "ghost toast-action", "folder");
      reveal.title = "Show in folder";
      reveal.setAttribute("aria-label", reveal.title);
      row.append(reveal);
    }
    else if (retry) {
      const retryBtn = button(retryLabel, retry);
      retryBtn.style.cssText = "background:#e11d48;color:#fff";
      row.append(retryBtn);
    }
    if (!pending) {
      const close = button("", () => dismissNotice(current, true), "ghost toast-action", "x");
      close.setAttribute("aria-label", "Dismiss");
      row.append(close);
    }
    if (retry && !pending && !file) box.style.borderColor = "var(--danger-border)";
    if (!box.firstChild) {
      for (const name of ["pointerdown","mousedown","pointerup","mouseup","click"]) {
        box.addEventListener(name, e => e.stopPropagation());
      }
      box.addEventListener("pointerenter", () => {
        if (current.closing) return;
        current.hovered = true;
        clearNoticeTimers(current);
      });
      box.addEventListener("pointerleave", () => {
        if (current.closing) return;
        current.hovered = false;
        scheduleNoticeAutoHide(current);
      });
    }
    box.replaceChildren(row);
    if (pending) box.append(UI.progress(text));
    else scheduleNoticeAutoHide(current);
  }

  function lockedPanel() {
    const {host,box} = surface("panel stack pad");
    menu = host;
    const lockBadge = el("span", "badge", icon("lock"));
    lockBadge.style.cssText = "background:var(--warning-bg);border:1px solid var(--warning-border);color:var(--warning-text)";
    const lockedList = el("div", "stack");
    lockedList.style.gap = "6px";
    for (const [title, meta] of [
      ["Video downloads", "Save video with available sound"],
      ["Format conversion", "Choose a video format and resolution limit"],
      ["Audio extraction", "Save just the audio track"],
    ]) {
      const item = el("div", "row", el("div", "grow", el("h3", "", title), el("small", "", meta)), icon("lock"));
      item.style.cssText = "padding:10px 12px;border-radius:12px;border:1px solid var(--border-subtle);background:var(--bg-surface-subtle);opacity:0.6";
      lockedList.append(item);
    }
    let companionLabel = "Windows";
    chrome.storage?.local?.get({ platformOs: "win" }).then(s => {
      const sub = box.querySelector("#mg-companion-sub");
      if (sub && s?.platformOs === "linux") sub.textContent = "Set up the Linux companion for video and audio tools.";
    }).catch(() => {});
    const companionSub = el("small", "", `Set up the ${companionLabel} companion for video and audio tools.`);
    companionSub.id = "mg-companion-sub";
    box.append(
      el("div", "row", lockBadge, el("div", "grow", el("h2", "", "Companion Required"), companionSub)),
      lockedList,
      control("Setup instructions", () => chrome.runtime.sendMessage({action:"setup"}), "dark full", "arrowRight"),
      control("Check again", async () => {
        const reply = await chrome.runtime.sendMessage({action:"ping"});
        missing = Boolean(reply.missing);
        show(reply.error || "Companion connected.");
      }, "full"),
      control("Close", closeMenu, "ghost full")
    );
    place((innerWidth - 384)/2, (innerHeight - 360)/2);
  }

  function saveFrame(readFrame) {
    try {
      const frame = readFrame();
      if (frame) return perform(frame, false);
      show("No readable frame. Try again on the current video.");
    } catch {
      show((UI.browserName || "Chrome") + " could not capture this video frame.");
    }
  }

  async function perform(media, open, readFrame) {
    if (missing && media.type === "video" && (!open || ["x","instagram"].includes(media.site))) return lockedPanel();
    if (!media.url) return show(media.missing);
    let result, file;
    try {
      const action = open ? "openMedia" : media.type === "image" ? "downloadImage" : "download";
      if (!open) {
        hasTabQueue = true;
        widgetDismissed = false;
      }
      const reply = await chrome.runtime.sendMessage({ action, ...media, ...(open ? {} : { async: true }) });
      if (reply?.opened) return;
      if (!open && reply?.ok && reply?.id) return;
      file = reply?.file;
      result = reply?.saved ? "Saved" : reply?.error;
      if (!result || (!["x", "instagram"].includes(media.site) && /ERROR:|Traceback|HTTP Error/i.test(result))) {
        result = "Could not download this video. Check the companion log for details.";
      }
    } catch (error) {
      console.error("MediaGrab sendMessage error:", error);
      result = "Could not reach MediaGrab. Refresh this page and try again.";
    }
    if (readFrame && result === "Thumbnail unavailable.") {
      return show(result, null, () => saveFrame(readFrame), "Save current frame");
    }
    if (result?.includes("companion is not installed")) {
      missing = true;
      notice?.host.remove();
      return lockedPanel();
    }
    show(file ? (file.path?.split(/[\\/]/).pop() || "Download complete") : result, file,
      !open && !file && result !== "Cancelled" ? () => perform(media, false) : null);
  }

  async function copy(media, kind) {
    try {
      if (kind === "image") {
        if (globalThis.chrome?.runtime?.getURL?.("").startsWith("moz-extension:")) {
          const reply = await chrome.runtime.sendMessage({ ...media, action: "copyImage" });
          if (reply?.error) throw new Error(reply.error);
          if (!reply?.copied) {
            if (!reply?.png) throw new Error("Could not copy image.");
            const bytes = Uint8Array.from(atob(reply.png.split(",")[1]), c => c.charCodeAt(0));
            await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
          }
        } else {
          // Start the clipboard operation while the menu click still has user activation.
          const png = chrome.runtime.sendMessage({ ...media, action:"copyImage" }).then(reply => {
            if (!reply.png) throw new Error(reply.error);
            const bytes = Uint8Array.from(atob(reply.png.split(",")[1]), c => c.charCodeAt(0));
            return new Blob([bytes], {type:"image/png"});
          });
          await navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
        }
      } else {
        const url = new URL(media.url);
        if (kind === "time") url.searchParams.set("t", media.timestamp + "s");
        await navigator.clipboard.writeText(url.href);
      }
      if (!pending) show(kind === "image" ? "Image copied" : "URL copied");
    } catch (err) {
      if (!pending) {
        const isFf = globalThis.chrome?.runtime?.getURL?.("").startsWith("moz-extension:");
        show((isFf && err?.message) ? err.message : "Could not copy to the clipboard.");
      }
    }
  }

  function place(x, y) {
    menu.style.setProperty("left", Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + "px", "important");
    menu.style.setProperty("top", Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + "px", "important");
  }

  function control(label, run, cls, symbol, stayOpen = false) {
    const node = button(label, null, cls, symbol);
    menuItems.push({button:node, run, stayOpen});
    return node;
  }

  let loadingFormats = false;
  async function moreFormats(media, x, y) {
    if (loadingFormats) return;
    if (missing && media.type === "video" && !media.thumbnail) return lockedPanel();
    loadingFormats = true;
    const key = "formats_" + media.type;
    const panel = surface("panel");
    menu = panel.host;
    const closeBtn = control("", closeMenu, "ghost", "x");
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.title = "Close";
    const header = el("header", "", el("h2", "", "More Formats & Quality"), closeBtn);
    const loadingBody = el("div", "row pad", icon("spinner"), el("span", "", "Loading formats..."));
    const contentBody = el("div", "stack pad");
    contentBody.hidden = true;
    const footer = el("div", "pad");
    footer.hidden = true;
    footer.style.cssText = "background:var(--bg-surface-subtle);border-top:1px solid var(--border-subtle);padding:12px 16px 16px";
    // Build the panel shell once so the open animation only plays on open.
    panel.box.replaceChildren(header, loadingBody, contentBody, footer);
    place(x, y);

    const video = media.type === "video";
    const formats = video ? ["mp4","webm","mkv","mp3","m4a","wav"] : ["original","jpg","png","webp"];
    if (media.thumbnail) formats.push("thumbnail-jpg","thumbnail-png","thumbnail-webp");
    const heights = [0,2160,1440,1080,720,480,360,240,144];
    let last, prefs;
    try {
      const stored = await chrome.storage.local.get({
        [key]: null,
        videoFormat: "MP4",
        resolution: "1080p",
        imageFormat: "Original",
        companionCapabilities: null,
      });
      last = stored[key];
      prefs = stored;
    } catch {} finally {
      loadingFormats = false;
    }
    if (menu !== panel.host) return;
    const defaultFmt = video ? String(prefs?.videoFormat || "mp4").toLowerCase() : String(prefs?.imageFormat || "original").toLowerCase();
    const resMap = { Best: 0, "4K": 2160, "1080p": 1080, "720p": 720 };
    const defaultHeight = resMap[prefs?.resolution] ?? 0;
    let format = media.defaultFormat && formats.includes(media.defaultFormat)
      ? media.defaultFormat
      : (formats.includes(last?.format) ? last.format : (formats.includes(defaultFmt) ? defaultFmt : formats[0]));
    let height = heights.includes(last?.height) ? last.height : (heights.includes(defaultHeight) ? defaultHeight : 0);

    const formatButtons = [];
    const formatGrid = el("div", "grid");
    for (const value of formats) {
      const node = control(value.replace("thumbnail-", "Thumb ").toUpperCase(), () => {
        format = value;
        updateSelection();
      }, "", undefined, true);
      formatButtons.push([value, node]);
      formatGrid.append(node);
    }
    contentBody.append(el("h3", "", "Format"), formatGrid);

    const resolutionSection = el("div", "stack");
    const resolutionButtons = [];
    const resolutionGrid = el("div", "grid");
    for (const value of heights) {
      const node = control(value ? "Up to " + value + "p" : "Best", () => {
        height = value;
        updateSelection();
      }, "", undefined, true);
      resolutionButtons.push([value, node]);
      resolutionGrid.append(node);
    }
    resolutionSection.append(el("h3", "", "Resolution limit"), resolutionGrid);
    contentBody.append(resolutionSection);

    const downloadBtn = control("Download", () => {
      chrome.storage.local.set({[key]:{format,height}}).catch(() => {});
      const {forViewer, thumbnail, readFrame, ...data} = media;
      if (format.startsWith("thumbnail-")) perform({...thumbnail,format:format.slice(10)},false,readFrame);
      else perform({...data,format,height},false);
    }, "primary full", "download");
    footer.append(downloadBtn);

    function updateSelection() {
      for (const [value, node] of formatButtons) {
        node.setAttribute("aria-pressed", String(value === format));
      }
      for (const [value, node] of resolutionButtons) {
        node.setAttribute("aria-pressed", String(value === height));
      }
      resolutionSection.hidden = !["mp4","webm","mkv"].includes(format);
    }

    updateSelection();
    loadingBody.hidden = true;
    contentBody.hidden = false;
    footer.hidden = false;
    // Clamp once after content is revealed; keep position stable on subsequent selections.
    place(x, y);
  }

  function showMenu(x, y, items) {
    const {host,box} = surface("menu");
    menu = host;
    box.append(el("div","brand",el("span","logo",icon("download")),"MediaGrab"));
    for (const {label,run,symbol} of items) box.append(control(label,run,"",symbol));
    place(x,y);
  }

  function showIncomplete(missing, included, total, onRetry, onSaveIncomplete) {
    const current = notice?.host.isConnected ? notice : surface("toast stack");
    notice = current;
    const { host, box } = current;
    clearTimeout(current.timer);
    current.running = false;
    host.style.cssText = "bottom:18px!important;right:18px!important;background:none!important;border:0!important;box-shadow:none!important";
    box.style.borderColor = "var(--warning-border)";
    box.setAttribute("role", "status");
    const listText = missing.slice(0, 10).join(", ") + (missing.length > 10 ? ", ..." : "");
    const label = el("p", "small", `Missing item(s): ${listText} (${included} of ${total} ready)`);
    const close = button("", () => host.remove(), "ghost toast-action", "x");
    close.setAttribute("aria-label", "Dismiss");
    const header = el("div", "row",
      el("span", "badge", icon("alert")),
      el("div", "grow", el("h3", "", `Incomplete (${included} of ${total})`), label),
      close
    );
    const actions = el("div", "row",
      button("Retry", () => { host.remove(); onRetry(); }, "primary grow"),
      button(`Save incomplete ZIP (${included} of ${total})`, () => { host.remove(); onSaveIncomplete(); }, "grow")
    );
    actions.style.gap = "8px";
    box.replaceChildren(header, actions);
  }

  async function performAll(items, postName, allowIncomplete = false) {
    if (!Array.isArray(items) || items.length < 2) return;
    cancelBatch = false;
    hasTabQueue = true;
    widgetDismissed = false;
    const total = items.length;
    let result = "Could not create ZIP.";
    let file;
    try {
      const reply = await chrome.runtime.sendMessage({
        action: "downloadAll",
        items,
        name: postName || "MediaGrab_post",
        allowIncomplete,
        async: true,
      });
      if (reply?.ok && reply?.id) return;
      if (reply?.incomplete) {
        showIncomplete(
          reply.missing || [],
          reply.included || 0,
          reply.total || total,
          () => performAll(items, postName, false),
          () => performAll(items, postName, true)
        );
        return;
      }
      if (reply?.saved) {
        file = reply.file;
        result = `${reply.included} of ${reply.total} saved`;
      } else {
        result = reply?.error || result;
        console.error("MediaGrab downloadAll failed:", result);
      }
    } catch (error) {
      console.error("MediaGrab downloadAll error:", error);
      result = "Could not reach MediaGrab. Refresh this page and try again.";
    }
    show(result, file, !file && !cancelBatch && result !== "Cancelled" ? () => performAll(items, postName, false) : null);
  }

  window.addEventListener("contextmenu", event => {
    closeMenu();
    if (!held || event.button !== 2 || editing(event)) return;
    const media = resolveMedia(event);
    if (!media) return;
    if (!media.url && media.site === "general") {
      event.preventDefault();
      event.stopImmediatePropagation();
      return show(media.missing);
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const x = event.clientX, y = event.clientY;
    const { forViewer, thumbnail, readFrame, allItems, allCount, collectAll, openPostToDownloadAll, postURL, defaultFormat, downloadLabel, directVideo, ...data } = media;
    const downloadData = directVideo && media.type === "video" ? { ...data, url: directVideo } : data;
    const items = [{ symbol: "download", label: downloadLabel || ("Download " + media.type), run: () => perform(downloadData, false) }];
    if (media.type === "video") {
      items.push({
        symbol: "scissors",
        label: "Trim & download",
        run: async () => {
          try {
            const reply = await chrome.runtime.sendMessage({
              action: "openEditor",
              url: downloadData.url,
              videoNumber: data.videoNumber,
              mediaId: data.mediaId,
              defaultFormat: defaultFormat || "mp4",
            });
            if (reply?.error) show(reply.error);
          } catch {
            show("Could not reach MediaGrab. Refresh this page and try again.");
          }
        },
      });
    }
    if (openPostToDownloadAll && (postURL || media.url)) {
      items.push({
        symbol: "external",
        label: "Open post to download all",
        run: () => window.open(postURL || media.url, "_blank", "noopener,noreferrer")
      });
    }
    const count = (Array.isArray(allItems) && allItems.length >= 2) ? allItems.length
      : (Number.isInteger(allCount) && allCount >= 2 && typeof collectAll === "function") ? allCount : 0;
    if (count >= 2) {
      const zipName = media.site === "instagram" && media.postID
        ? "instagram_" + media.postID
        : media.site === "reddit" && media.postID
          ? media.postID
          : media.site === "x" && media.username && media.postID
            ? media.username + "_" + media.postID
            : media.title || (media.site ? media.site + "_post" : "MediaGrab_post");
      items.push({
        symbol: "download",
        label: `Download all (${count})`,
        run() {
          if (Array.isArray(allItems) && allItems.length >= 2) return performAll(allItems, zipName);
          return startGalleryCollection(collectAll, count, zipName);
        }
      });
    }
    if (media.type === "video") items.push({
      symbol:"image", label:thumbnail ? "Download thumbnail" :
        readFrame ? "Save current frame" : "Download thumbnail · Unavailable",
      run:() => thumbnail ? perform(thumbnail, false, readFrame) :
        readFrame ? saveFrame(readFrame) : show("Thumbnail unavailable.")
    });
    if (media.type === "video" && thumbnail) items.push({
      symbol: "external", label: "Open thumbnail in new tab",
      run: () => perform({ ...thumbnail, post: media.url }, true)
    });
    const openUnavailable = media.site === "general" && media.type === "video" && media.direct === false;
    if (!media.hideOpenInNewTab) {
      items.push({
        symbol: "external",
        label: openUnavailable ? "Open in new tab · Unavailable" : "Open in new tab",
        run() {
          if (openUnavailable) return show("No direct video file URL is available for this stream.");
          const selected = forViewer ? forViewer(show) : data;
          if (selected) perform(selected, true);
        }
      });
    }
    items.push({
      symbol: "settings", label: "More formats",
      run: () => moreFormats(directVideo && media.type === "video" ? { ...media, url: directVideo } : media, x, y)
    });
    if (missing && media.type === "video") {
      items[0].symbol = "lock";
      items[0].label = "Download video · Setup required";
    }
    if (media.url) {
      if (media.type === "image") items.push({symbol:"copy", label:"Copy image", run:() => copy(data,"image")});
      items.push({symbol:"link", label:"Copy URL", run:() => copy(data,"url")});
      if (Number.isFinite(media.timestamp)) items.push({
        symbol:"clock", label:"Copy timestamped URL", run:() => copy(data,"time")
      });
    }
    showMenu(x, y, items);
  }, true);
}
