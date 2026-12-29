const UI = (() => {
  const drawings = {"sun": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.9", "viewBox": "0 0 24 24"}, [["circle", {"cx": "12", "cy": "12", "r": "4"}], ["path", {"stroke-linecap": "round", "d": "M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"}]]], "moon": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.9", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"}]]], "download": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3"}]]], "copy": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["rect", {"x": "9", "y": "9", "width": "13", "height": "13", "rx": "2"}], ["path", {"d": "M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"}]]], "external": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3"}]]], "sliders": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"}]]], "slidersHorizontal": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M4 8h10m4 0h2M4 16h2m4 0h10"}], ["circle", {"cx": "16", "cy": "8", "r": "2"}], ["circle", {"cx": "8", "cy": "16", "r": "2"}]]], "music": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M9 18V5l12-2v13"}], ["circle", {"cx": "6", "cy": "18", "r": "3"}], ["circle", {"cx": "18", "cy": "16", "r": "3"}]]], "clock": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["circle", {"cx": "12", "cy": "12", "r": "9"}], ["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M12 7v5l3 2"}]]], "image": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["rect", {"x": "3", "y": "3", "width": "18", "height": "18", "rx": "2"}], ["circle", {"cx": "8.5", "cy": "8.5", "r": "1.5"}], ["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M21 15l-5-5L5 21"}]]], "video": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["rect", {"x": "2", "y": "5", "width": "15", "height": "14", "rx": "2"}], ["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M17 9l5-3v12l-5-3"}]]], "chevronRight": [{"class": "w-3.5 h-3.5 opacity-60", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M9 18l6-6-6-6"}]]], "arrowRight": [{"class": "w-3.5 h-3.5", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5 12h14m-6-6l6 6-6 6"}]]], "arrowLeft": [{"class": "w-3.5 h-3.5", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M19 12H5m6-6l-6 6 6 6"}]]], "check": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "2.2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5 13l4 4L19 7"}]]], "alert": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"}]]], "folder": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"}]]], "settings": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["circle", {"cx": "12", "cy": "12", "r": "3"}], ["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"}]]], "heart": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"}]]], "flag": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"}], ["line", {"x1": "4", "x2": "4", "y1": "22", "y2": "15"}]]], "scissors": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["circle", {"cx": "6", "cy": "6", "r": "3"}], ["circle", {"cx": "6", "cy": "18", "r": "3"}], ["line", {"x1": "20", "y1": "4", "x2": "8.12", "y2": "15.88"}], ["line", {"x1": "14.47", "y1": "14.48", "x2": "20", "y2": "20"}], ["line", {"x1": "8.12", "y1": "8.12", "x2": "12", "y2": "12"}]]], "lock": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.9", "viewBox": "0 0 24 24"}, [["rect", {"x": "3", "y": "11", "width": "18", "height": "11", "rx": "2"}], ["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M7 11V7a5 5 0 0110 0v4"}]]], "trash": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "1.8", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2m2 0v14a2 2 0 01-2 2H8a2 2 0 01-2-2V6"}]]], "x": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M18 6L6 18M6 6l12 12"}]]], "pause": [{"class": "w-3.5 h-3.5", "fill": "none", "stroke": "currentColor", "stroke-width": "2.2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "d": "M10 4v16M14 4v16"}]]], "play": [{"class": "w-3.5 h-3.5", "fill": "currentColor", "viewBox": "0 0 24 24"}, [["path", {"d": "M8 5v14l11-7z"}]]], "logo": [{"class": "w-3.5 h-3.5 text-white", "fill": "none", "stroke": "currentColor", "stroke-width": "2.3", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3"}]]], "zoomIn": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["circle", {"cx": "11", "cy": "11", "r": "7"}], ["path", {"stroke-linecap": "round", "d": "M21 21l-4.35-4.35M11 8v6M8 11h6"}]]], "zoomOut": [{"class": "w-4 h-4", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["circle", {"cx": "11", "cy": "11", "r": "7"}], ["path", {"stroke-linecap": "round", "d": "M21 21l-4.35-4.35M8 11h6"}]]], "refresh": [{"class": "w-3.5 h-3.5", "fill": "none", "stroke": "currentColor", "stroke-width": "2", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M21 12a9 9 0 11-2.64-6.36L21 8m0-5v5h-5"}]]], "spinner": [{"class": "w-4 h-4 animate-spin", "fill": "none", "viewBox": "0 0 24 24"}, [["circle", {"class": "opacity-25", "cx": "12", "cy": "12", "r": "10", "stroke": "currentColor", "stroke-width": "3"}], ["path", {"class": "opacity-90", "fill": "currentColor", "d": "M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"}]]], "link": [{"class": "w-3.5 h-3.5", "fill": "none", "stroke": "currentColor", "stroke-width": "1.9", "viewBox": "0 0 24 24"}, [["path", {"stroke-linecap": "round", "stroke-linejoin": "round", "d": "M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"}]]]};
  function el(tag, cls = "", ...children) {
    const node = document.createElement(tag);
    node.className = cls;
    node.append(...children);
    return node;
  }
  function icon(name) {
    const [attrs, children] = drawings[name === "close" ? "x" : name];
    function shape(tag, properties) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [key,value] of Object.entries(properties)) node.setAttribute(key,value);
      return node;
    }
    const svg = shape("svg", attrs);
    svg.setAttribute("aria-hidden","true");
    for (const [tag, props] of children) svg.append(shape(tag, props));
    return svg;
  }
  function button(label, action, cls="", symbol) {
    const b = el("button", cls, label);
    b.type = "button";
    if (symbol) b.prepend(icon(symbol));
    b.onclick = action;
    return b;
  }
  function progress(text) {
    const bar = el("progress");
    const match = text?.match(/([\d.]+)%/);
    bar.hidden = !match;
    bar.max = 100;
    if (match) bar.value = Number(match[1]);
    return bar;
  }
  const system = matchMedia("(prefers-color-scheme:dark)");
  const isFirefox = location.protocol === "moz-extension:" ||
    Boolean(globalThis.chrome?.runtime?.getURL?.("").startsWith("moz-extension:"));
  const browserName = isFirefox ? "Firefox" : "Chrome";
  const page = location.protocol === "chrome-extension:" ||
    location.protocol === "moz-extension:" ||
    location.protocol === "file:";
  const targets = new Set();
  let theme = "system";
  function apply() {
    for (const node of targets) {
      if (!node.isConnected) { targets.delete(node); continue; }
      node.dataset.theme = theme === "system" ? (system.matches ? "dark" : "light") : theme;
    }
    if (page) document.querySelectorAll("[data-mode]").forEach(b => b.setAttribute("aria-pressed", b.dataset.mode === theme));
  }
  system.addEventListener("change", apply);
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes.theme) { theme = changes.theme.newValue || "system"; apply(); }
  });
  chrome.storage?.local?.get("theme").then(s => { theme = s?.theme || "system"; apply(); });
  const sheet = typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : null;
  const queueSheet = typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : null;
  let uiCssText = "";
  let queueCssText = "";
  function singleKeyName(code = "Backquote") {
    const keys = {Backquote:"\x60", Minus:"-", Equal:"=", BracketLeft:"[", BracketRight:"]",
      Backslash:"\\", Semicolon:";", Quote:"'", Comma:",", Period:".", Slash:"/", Space:"Space"};
    return keys[code] || code.replace(/^(Key|Digit)/,"");
  }
  function parseHotkey(value = "Backquote") {
    if (value && typeof value === "object") {
      return {
        ctrl: Boolean(value.ctrl),
        alt: Boolean(value.alt),
        shift: Boolean(value.shift),
        meta: Boolean(value.meta),
        code: value.code || "Backquote"
      };
    }
    const str = String(value || "Backquote");
    if (!str.includes("+")) {
      return { ctrl: false, alt: false, shift: false, meta: false, code: str };
    }
    const parts = str.split("+").map(s => s.trim()).filter(Boolean);
    const modSet = new Set(parts.slice(0, -1).map(p => p.toLowerCase()));
    let keyPart = parts[parts.length - 1] || "Backquote";
    if (/^[A-Za-z]$/.test(keyPart)) keyPart = "Key" + keyPart.toUpperCase();
    else if (/^\d$/.test(keyPart)) keyPart = "Digit" + keyPart;
    return {
      ctrl: modSet.has("ctrl") || modSet.has("control"),
      alt: modSet.has("alt"),
      shift: modSet.has("shift"),
      meta: modSet.has("cmd") || modSet.has("meta") || modSet.has("win"),
      code: keyPart
    };
  }
  function hotkeyName(value = "Backquote") {
    const h = parseHotkey(value);
    const parts = [];
    if (h.ctrl) parts.push("Ctrl");
    if (h.alt) parts.push("Alt");
    if (h.shift) parts.push("Shift");
    if (h.meta) parts.push("Win");
    parts.push(singleKeyName(h.code));
    return parts.join(" + ");
  }
  function gesture(code) {
    document.querySelectorAll("[data-gesture]").forEach(node => {
      node.textContent = "hold " + hotkeyName(code) + " + right-click";
    });
  }
  const asset = path => chrome?.runtime?.getURL ? chrome.runtime.getURL(path) : path;
  if (page) {
    gesture();
    chrome.storage?.local?.get("hotkey").then(s => gesture(s?.hotkey));
    chrome.storage?.onChanged?.addListener((changes,area) => {
      if (area === "local" && changes.hotkey) gesture(changes.hotkey.newValue);
    });
    targets.add(document.documentElement);
    document.querySelectorAll("[data-browser-name]").forEach(n => n.textContent = browserName);
    document.querySelectorAll("[data-icon]").forEach(n => n.prepend(icon(n.dataset.icon)));
    document.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => {
      theme = b.dataset.mode;
      apply();
      chrome.storage.local.set({theme});
    });
    apply();
  } else {
    if (isFirefox) {
      fetch(asset("InterVariable.woff2"))
        .then(r => r.arrayBuffer())
        .then(buf => {
          const font = new FontFace("MediaGrabInter", buf, {weight:"100 900"});
          return font.load().then(() => document.fonts.add(font));
        })
        .catch(() => {});
    } else {
      try {
        const font = new FontFace("MediaGrabInter", "url(" + asset("InterVariable.woff2") + ")", {weight:"100 900"});
        document.fonts.add(font);
      } catch {}
    }
    fetch(asset("ui.css")).then(r => r.text()).then(css => {
      uiCssText = css.replace(/url\(InterVariable\.woff2\)/g, "url(" + asset("InterVariable.woff2") + ")");
      if (!isFirefox && sheet) {
        try { sheet.replaceSync(uiCssText); } catch {}
      }
    }).catch(() => {});
    fetch(asset("queue.css")).then(r => r.text()).then(css => {
      queueCssText = css;
      if (!isFirefox && queueSheet) {
        try { queueSheet.replaceSync(css); } catch {}
      }
    }).catch(() => {});
  }
  function attachStyles(root, withQueue) {
    if (page) {
      const styles = el("link");
      styles.rel = "stylesheet";
      styles.href = "ui.css";
      root.append(styles);
      if (withQueue) {
        const qStyles = el("link");
        qStyles.rel = "stylesheet";
        qStyles.href = "queue.css";
        root.append(qStyles);
      }
      return;
    }
    if (!isFirefox && sheet && queueSheet) {
      try {
        root.adoptedStyleSheets = withQueue ? [sheet, queueSheet] : [sheet];
        return;
      } catch {}
    }
    if (uiCssText) {
      const style = el("style");
      style.textContent = uiCssText;
      root.append(style);
    } else {
      const link = el("link");
      link.rel = "stylesheet";
      link.href = asset("ui.css");
      root.append(link);
    }
    if (withQueue) {
      if (queueCssText) {
        const qStyle = el("style");
        qStyle.textContent = queueCssText;
        root.append(qStyle);
      } else {
        const qLink = el("link");
        qLink.rel = "stylesheet";
        qLink.href = asset("queue.css");
        root.append(qLink);
      }
    }
  }
  function surface(cls, withQueue = false) {
    const host = el("div");
    const root = host.attachShadow({mode:"closed"});
    attachStyles(root, withQueue);
    const box = el("div", "mg " + cls);
    root.append(box);
    document.documentElement.append(host);
    targets.add(box);
    apply();
    return {host, box};
  }
  const TRIMMABLE_EXTS = new Set([
    "mp4", "m4v", "webm", "mkv", "mov", "avi", "flv", "wmv", "ts", "ogv",
    "mp3", "m4a", "wav", "ogg", "opus", "aac", "flac", "wma",
  ]);
  function canTrimFile(file) {
    if (!file || typeof file !== "object") return false;
    const filePath = typeof file.path === "string" ? file.path.trim() : "";
    if (!filePath) return false;
    if (file.source && file.source !== "companion") return false;
    if (file.zip || file.isImage || ["image", "zip", "thumbnail", "frame"].includes(file.kind)) return false;
    const m = filePath.match(/\.([a-z0-9]+)$/i);
    if (!m) return false;
    return TRIMMABLE_EXTS.has(m[1].toLowerCase());
  }
  return {el, button, icon, progress, surface, hotkeyName, parseHotkey, canTrimFile, isFirefox, browserName};
})();
