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
  chrome.runtime?.onMessage?.addListener(message => {
    if (pending && message.action === "downloadStatus") show(message.state.text);
  });

  let cancelBatch = false;
  function show(text, file, retry, retryLabel = 'Retry') {
    if (pending && notice?.host.isConnected && notice.running) {
      notice.label.textContent = text;
      notice.label.title = text;
      const progress = UI.progress(text);
      notice.box.querySelector("progress").replaceWith(progress);
      return;
    }
    // Replace the progress row in place so completion never creates a second card.
    const current = notice?.host.isConnected ? notice : surface("toast stack");
    notice = current;
    const {host, box} = current;
    clearTimeout(current.timer);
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
      const close = button("", () => host.remove(), "ghost toast-action", "x");
      close.setAttribute("aria-label", "Dismiss");
      row.append(close);
    }
    if (retry && !pending && !file) box.style.borderColor = "var(--danger-border)";
    if (!box.firstChild) {
      for (const name of ["pointerdown","mousedown","pointerup","mouseup","click"]) {
        box.addEventListener(name, e => e.stopPropagation());
      }
    }
    box.replaceChildren(row);
    if (pending) box.append(UI.progress(text));
    else current.timer = setTimeout(() => host.remove(), 8000);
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
    box.append(
      el("div", "row", lockBadge, el("div", "grow", el("h2", "", "Companion Required"),
        el("small", "", "Set up the Windows companion for video and audio tools."))),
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
      show("Chrome could not capture this video frame.");
    }
  }

  async function perform(media, open, readFrame) {
    if (missing && media.type === "video" && (!open || ["x","instagram"].includes(media.site))) return lockedPanel();
    if (!media.url) return show(media.missing);
    if (!open && pending) return;
    if (!open) {
      pending = true;
      show("Downloading...");
    }
    let result, file;
    try {
      const action = open ? "openMedia" : media.type === "image" ? "downloadImage" : "download";
      const reply = await chrome.runtime.sendMessage({ action, ...media });
      if (reply.opened) return;
      file = reply.file;
      result = reply.saved ? "Saved" : reply.error;
      if (!result || (!["x", "instagram"].includes(media.site) && /ERROR:|Traceback|HTTP Error/i.test(result))) {
        result = "Could not download this video. Check the companion log for details.";
      }
    } catch (error) {
      console.error("MediaGrab sendMessage error:", error);
      result = "Could not reach MediaGrab. Refresh this page and try again.";
    }
    if (!open) pending = false;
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
        // Start the clipboard operation while the menu click still has user activation.
        const png = chrome.runtime.sendMessage({ ...media, action:"copyImage" }).then(reply => {
          if (!reply.png) throw new Error(reply.error);
          const bytes = Uint8Array.from(atob(reply.png.split(",")[1]), c => c.charCodeAt(0));
          return new Blob([bytes], {type:"image/png"});
        });
        await navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
      } else {
        const url = new URL(media.url);
        if (kind === "time") url.searchParams.set("t", media.timestamp + "s");
        await navigator.clipboard.writeText(url.href);
      }
      if (!pending) show(kind === "image" ? "Image copied" : "URL copied");
    } catch {
      if (!pending) show("Could not copy to the clipboard.");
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
    if (pending || !Array.isArray(items) || items.length < 2) return;
    pending = true;
    cancelBatch = false;
    const total = items.length;
    show(`Preparing ZIP (0 of ${total})...`);
    let result = "Could not create ZIP.";
    let file;
    try {
      const reply = await chrome.runtime.sendMessage({
        action: "downloadAll",
        items,
        name: postName || "MediaGrab_post",
        allowIncomplete,
      });
      if (reply?.incomplete) {
        pending = false;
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
    pending = false;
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
    const { forViewer, thumbnail, readFrame, allItems, allCount, collectAll, openPostToDownloadAll, postURL, defaultFormat, downloadLabel, ...data } = media;
    const items = [{ symbol: "download", label: downloadLabel || ("Download " + media.type), run: () => perform(data, false) }];
    if (media.type === "video") {
      items.push({
        symbol: "scissors",
        label: "Trim & download",
        run: async () => {
          try {
            const reply = await chrome.runtime.sendMessage({
              action: "openEditor",
              url: data.url,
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
        async run() {
          if (Array.isArray(allItems) && allItems.length >= 2) return performAll(allItems, zipName);
          if (pending) return;
          pending = true;
          cancelBatch = false;
          show(`Collecting ${count} slides...`);
          let collected;
          try { collected = await collectAll(); } catch {}
          pending = false;
          if (!Array.isArray(collected) || collected.length < 2) {
            return show("Could not collect all slides. Try again or download slides individually.");
          }
          return performAll(collected, zipName);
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
      run: () => moreFormats(media, x, y)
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
