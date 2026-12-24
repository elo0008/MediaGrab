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
    closeMenu();
    item?.run();
  }
  for (const name of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick"]) {
    window.addEventListener(name, captureMenu, { capture: true, passive: false });
  }

  const { el, icon, button, surface } = UI;
  chrome.runtime?.onMessage?.addListener(message => {
    if (pending && message.action === "downloadStatus") show(message.state.text);
  });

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
    if (pending) row.append(button("Cancel", () => chrome.runtime.sendMessage({ action:"cancel" }), "danger"));
    else if (file) {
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
    } catch {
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

  function control(label, run, cls, symbol) {
    const node = button(label, null, cls, symbol);
    menuItems.push({button:node, run});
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
    const closeLoading = control("", closeMenu, "ghost", "x");
    closeLoading.setAttribute("aria-label", "Close");
    const loadingBody = el("div", "row pad", icon("spinner"), el("span", "", "Loading formats..."));
    panel.box.replaceChildren(el("header", "", el("h2", "", "More Formats & Quality"), closeLoading), loadingBody);
    place(x, y);
    const video = media.type === "video";
    const formats = video ? ["mp4","webm","mkv","mp3","m4a","wav"] : ["original","jpg","png","webp"];
    if (media.thumbnail) formats.push("thumbnail-jpg","thumbnail-png","thumbnail-webp");
    const heights = [0,2160,1440,1080,720,480,360,240,144];
    let last, prefs;
    try {
      const stored = await chrome.storage.local.get({ [key]: null, videoFormat: "MP4", resolution: "1080p", imageFormat: "Original" });
      last = stored[key];
      prefs = stored;
    } catch {} finally {
      loadingFormats = false;
    }
    if (menu !== panel.host) return;
    const defaultFmt = video ? String(prefs?.videoFormat || "mp4").toLowerCase() : String(prefs?.imageFormat || "original").toLowerCase();
    const resMap = { Best: 0, "4K": 2160, "1080p": 1080, "720p": 720 };
    const defaultHeight = resMap[prefs?.resolution] ?? 0;
    let format = formats.includes(last?.format) ? last.format : (formats.includes(defaultFmt) ? defaultFmt : formats[0]);
    let height = heights.includes(last?.height) ? last.height : (heights.includes(defaultHeight) ? defaultHeight : 0);
    function draw() {
      menu = panel.host;
      document.documentElement.append(menu);
      menuItems = [];
      const body = el("div","stack pad");
      function choices(label, values, selected, describe, select) {
        const grid = el("div","grid");
        for (const value of values) {
          const node = control(describe(value), () => { select(value); draw(); });
          node.setAttribute("aria-pressed", value === selected);
          grid.append(node);
        }
        body.append(el("h3","",label), grid);
      }
      choices("Format", formats, format, v => v.replace("thumbnail-", "Thumb ").toUpperCase(), v => format = v);
      if (["mp4","webm","mkv"].includes(format)) {
        choices("Resolution limit", heights, height, n => n ? "Up to " + n + "p" : "Best", n => height = n);
      }
      const closeBtn = control("", closeMenu, "ghost", "x");
      closeBtn.setAttribute("aria-label", "Close");
      closeBtn.title = "Close";
      const footer = el("div", "pad", control("Download", () => {
        chrome.storage.local.set({[key]:{format,height}}).catch(() => {});
        const {forViewer, thumbnail, readFrame, ...data} = media;
        if (format.startsWith("thumbnail-")) perform({...thumbnail,format:format.slice(10)},false,readFrame);
        else perform({...data,format,height},false);
      }, "primary full", "download"));
      footer.style.cssText = "background:var(--bg-surface-subtle);border-top:1px solid var(--border-subtle);padding:12px 16px 16px";
      panel.box.replaceChildren(
        el("header", "", el("h2", "", "More Formats & Quality"), closeBtn),
        body,
        footer
      );
      place(x,y);
    }
    draw();
  }

  function showMenu(x, y, items) {
    const {host,box} = surface("menu");
    menu = host;
    box.append(el("div","brand",el("span","logo",icon("download")),"MediaGrab"));
    for (const {label,run,symbol} of items) box.append(control(label,run,"",symbol));
    place(x,y);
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
    const { forViewer, thumbnail, readFrame, ...data } = media;
    const items = [{ symbol: "download", label: "Download " + media.type, run: () => perform(data, false) }];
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
    items.push({
      symbol: "external",
      label: openUnavailable ? "Open in new tab · Unavailable" : "Open in new tab",
      run() {
        if (openUnavailable) return show("No direct video file URL is available for this stream.");
        const selected = forViewer ? forViewer(show) : data;
        if (selected) perform(selected, true);
      }
    }, {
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
