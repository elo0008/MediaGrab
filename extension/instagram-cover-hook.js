(() => {
  const endpointRe = /^\/(?:graphql\/query\/?|api\/graphql\/?|api\/v1\/)/i;
  const codeRe = /^[\w-]{4,64}$/;
  const cdnRe = /^(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)$/;
  const buffer = new Map();

  function recordEntries(entries) {
    for (const { code, url } of entries) {
      if (buffer.size >= 500 && !buffer.has(code)) {
        buffer.delete(buffer.keys().next().value);
      }
      buffer.set(code, url);
    }
    try {
      window.postMessage({ source: "mediagrab-ig-covers", entries }, location.origin);
    } catch {}
  }

  // Replay buffered covers once the isolated content script attaches its listener.
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (!event.data || typeof event.data !== "object" || event.data.source !== "mediagrab-ig-ready") return;
    if (!buffer.size) return;
    try {
      const entries = [...buffer.entries()].map(([code, url]) => ({ code, url }));
      window.postMessage({ source: "mediagrab-ig-covers", entries }, location.origin);
    } catch {}
  });

  function validCover(raw) {
    if (typeof raw !== "string" || !raw) return null;
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
      if (!cdnRe.test(u.hostname) || u.pathname.includes("profile_pic")) return null;
      return u.href;
    } catch {
      return null;
    }
  }

  function pickCover(node) {
    const candidates = node.image_versions2?.candidates;
    if (Array.isArray(candidates) && candidates.length) {
      let bestUrl = null;
      let bestArea = -1;
      for (const c of candidates) {
        const url = validCover(c?.url);
        if (!url) continue;
        const area = (Number(c.width) || 0) * (Number(c.height) || 0);
        if (area >= bestArea) {
          bestArea = area;
          bestUrl = url;
        }
      }
      if (bestUrl) return bestUrl;
    }
    return validCover(node.display_uri);
  }

  function scanText(urlRaw, text) {
    if (typeof text !== "string" || text.length < 50) return;
    if (!text.includes("image_versions2") && !text.includes("display_uri")) return;
    let pathname = "";
    try { pathname = new URL(urlRaw, location.href).pathname; } catch { return; }
    if (!endpointRe.test(pathname)) return;

    const cleaned = text.startsWith("for (;;);") ? text.slice(9) : text;
    let data;
    try { data = JSON.parse(cleaned); } catch { return; }

    const entries = [];
    const seen = new Set();

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 18 || entries.length >= 120) return;
      if (typeof node.code === "string" && codeRe.test(node.code) &&
          (node.media_type === 2 || Array.isArray(node.video_versions)) &&
          !seen.has(node.code)) {
        const url = pickCover(node);
        if (url) {
          seen.add(node.code);
          entries.push({ code: node.code, url });
        }
      }
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i], depth + 1);
      } else {
        for (const k of Object.keys(node)) {
          walk(node[k], depth + 1);
        }
      }
    }

    try { walk(data, 0); } catch { return; }
    if (entries.length) recordEntries(entries);
  }

  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function(...args) {
        const promise = origFetch.apply(this, args);
        try {
          const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
          const pathname = new URL(reqUrl, location.href).pathname;
          if (endpointRe.test(pathname)) {
            promise.then(res => {
              if (!res || !res.ok) return;
              res.clone().text().then(t => scanText(reqUrl, t)).catch(() => {});
            }).catch(() => {});
          }
        } catch {}
        return promise;
      };
    }

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      try { this.__mgUrl = typeof url === "string" ? url : String(url || ""); } catch {}
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function(...args) {
      try {
        const reqUrl = this.__mgUrl || "";
        const pathname = reqUrl ? new URL(reqUrl, location.href).pathname : "";
        if (endpointRe.test(pathname)) {
          this.addEventListener("load", () => {
            try {
              if (this.status >= 200 && this.status < 300 &&
                  (this.responseType === "" || this.responseType === "text")) {
                scanText(reqUrl, this.responseText);
              }
            } catch {}
          }, { once: true });
        }
      } catch {}
      return origSend.apply(this, args);
    };
  } catch {}
})();
