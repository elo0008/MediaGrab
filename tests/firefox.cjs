"use strict";
const assert = require("assert");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const REPO_ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(REPO_ROOT, "extension");
const PACKAGING_DIR = path.join(REPO_ROOT, "packaging");

// ---------------------------------------------------------------------------
// 1. Build Firefox extension & verify manifest/packaging parity
// ---------------------------------------------------------------------------
function testManifestAndPackaging() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-ff-test-"));
  const stagedDir = path.join(tmpDir, "firefox");
  const xpiPath = path.join(tmpDir, "mediagrab.xpi");
  try {
    const py = process.platform === "win32" ? "python" : "python3";
    execFileSync(py, [
      path.join(PACKAGING_DIR, "build_firefox.py"),
      "--out-dir", stagedDir,
      "--xpi", xpiPath,
    ], { stdio: "pipe" });

    assert.ok(fs.existsSync(xpiPath), "Expected .xpi archive to be created");
    const chromeManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
    const ffManifest = JSON.parse(fs.readFileSync(path.join(stagedDir, "manifest.json"), "utf8"));
    const ffHostManifest = JSON.parse(fs.readFileSync(path.join(PACKAGING_DIR, "host-firefox.json"), "utf8"));

    assert.strictEqual(ffManifest.manifest_version, 3);
    assert.strictEqual(ffManifest.name, chromeManifest.name);
    assert.strictEqual(ffManifest.version, chromeManifest.version);
    assert.strictEqual(ffManifest.key, undefined, "Chrome key must be stripped for Firefox");
    assert.strictEqual(ffManifest.options_page, undefined, "options_page must be converted to options_ui");
    assert.deepStrictEqual(ffManifest.options_ui, { page: "settings.html", open_in_tab: true });
    assert.strictEqual(ffManifest.background.service_worker, undefined);
    assert.deepStrictEqual(ffManifest.background.scripts, ["config.js", "media.js", "history.js", "background.js"]);
    assert.deepStrictEqual(ffManifest.permissions, chromeManifest.permissions);
    assert.deepStrictEqual(ffManifest.host_permissions, chromeManifest.host_permissions);
    assert.deepStrictEqual(ffManifest.optional_host_permissions, chromeManifest.optional_host_permissions);
    assert.deepStrictEqual(ffManifest.content_scripts, chromeManifest.content_scripts);
    assert.deepStrictEqual(ffManifest.web_accessible_resources, chromeManifest.web_accessible_resources);

    const gecko = ffManifest.browser_specific_settings?.gecko;
    assert.ok(gecko?.id, "gecko.id is required for Firefox native messaging");
    assert.strictEqual(gecko.id, "mediagrab@elo0008.github.io");
    assert.deepStrictEqual(gecko.data_collection_permissions, { required: ["none"] });
    assert.deepStrictEqual(ffHostManifest.allowed_extensions, [gecko.id]);
    assert.strictEqual(ffHostManifest.allowed_origins, undefined);

    // Every referenced asset in the Firefox manifest must exist in the staged folder.
    const referenced = new Set([
      ...ffManifest.background.scripts,
      ffManifest.action.default_popup,
      ffManifest.options_ui.page,
      ...Object.values(ffManifest.icons),
      ...Object.values(ffManifest.action.default_icon),
      ...ffManifest.content_scripts.flatMap(cs => cs.js || []),
      ...ffManifest.web_accessible_resources.flatMap(w => w.resources || []),
    ]);
    for (const rel of referenced) {
      assert.ok(fs.existsSync(path.join(stagedDir, rel)), `Missing staged Firefox file: ${rel}`);
    }

    // Native messaging registry keys present across installer and dev scripts.
    for (const relFile of ["packaging/setup.iss", "companion/install.ps1", "companion/uninstall.ps1"]) {
      const content = fs.readFileSync(path.join(REPO_ROOT, relFile), "utf8");
      assert.ok(
        content.includes("Mozilla\\NativeMessagingHosts"),
        `${relFile} must include Firefox Mozilla\\NativeMessagingHosts registry path`
      );
    }

    // Popup CSS must clamp to 100vw so Firefox's ~320px Extensions menu panel never clips the right edge.
    const layoutCss = fs.readFileSync(path.join(EXT_DIR, "layout.css"), "utf8");
    assert.ok(
      /body\.popup\{[^}]*max-width:100vw/.test(layoutCss),
      "body.popup must include max-width:100vw for narrow Firefox overflow panels"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 2-5. Firefox background event page runtime tests (no importScripts,
//      missing native host detection, blob: downloads, browser.clipboard)
// ---------------------------------------------------------------------------
function makeBackgroundHarness({ protocol = "moz-extension:", nativeSend, nativeConnect, hasBrowserClipboard = true } = {}) {
  const storageLocal = new Map();
  const storageSession = new Map();
  const messageListeners = [];
  const downloadChangedListeners = [];
  const downloads = [];
  const createdUrls = [];
  const revokedUrls = [];
  const copiedImages = [];

  const ffManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
  const chrome = {
    runtime: {
      id: "mediagrab@elo0008.github.io",
      lastError: undefined,
      getURL: p => `${protocol}//test-uuid/${p || ""}`,
      getManifest: () => ffManifest,
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onConnect: { addListener() {} },
      onMessage: { addListener: fn => messageListeners.push(fn) },
      sendMessage: async () => ({}),
      sendNativeMessage: nativeSend || (async () => ({})),
      connectNative: nativeConnect || (() => {
        const listeners = { message: [], disconnect: [] };
        return {
          onMessage: { addListener: fn => listeners.message.push(fn) },
          onDisconnect: { addListener: fn => listeners.disconnect.push(fn) },
          postMessage() {},
          disconnect() {},
          _listeners: listeners,
        };
      }),
    },
    permissions: {
      onAdded: { addListener() {} },
      onRemoved: { addListener() {} },
      contains: async () => false,
      remove: async () => true,
    },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: async () => {},
      updateContentScripts: async () => {},
      unregisterContentScripts: async () => {},
    },
    storage: {
      local: {
        get: async keys => {
          if (typeof keys === "string") return { [keys]: storageLocal.get(keys) };
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) if (storageLocal.has(k)) out[k] = storageLocal.get(k);
            return out;
          }
          const out = { ...keys };
          for (const k of Object.keys(keys || {})) {
            if (storageLocal.has(k)) out[k] = storageLocal.get(k);
          }
          return out;
        },
        set: async obj => {
          for (const [k, v] of Object.entries(obj || {})) storageLocal.set(k, v);
        },
      },
      session: {
        get: async keys => {
          if (typeof keys === "string") return { [keys]: storageSession.get(keys) };
          const out = {};
          for (const k of Array.isArray(keys) ? keys : Object.keys(keys || {})) {
            if (storageSession.has(k)) out[k] = storageSession.get(k);
          }
          return out;
        },
        set: async obj => {
          for (const [k, v] of Object.entries(obj || {})) storageSession.set(k, v);
        },
      },
    },
    tabs: {
      create: async () => ({ id: 1 }),
      sendMessage: async () => ({}),
    },
    downloads: {
      onChanged: {
        addListener: fn => downloadChangedListeners.push(fn),
        removeListener: fn => {
          const i = downloadChangedListeners.indexOf(fn);
          if (i >= 0) downloadChangedListeners.splice(i, 1);
        },
      },
      download: async opts => {
        const id = downloads.length + 1;
        downloads.push({ id, ...opts });
        return id;
      },
      search: async ({ id }) => [{ id, state: "complete", byExtensionId: "mediagrab@elo0008.github.io", filename: "saved.png" }],
      cancel: async () => {},
      show: async () => {},
      open: async () => {},
    },
  };

  class FakeFileReader {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(buf => {
        this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(buf).toString("base64")}`;
        if (this.onload) this.onload();
      });
    }
  }

  class FakeURL extends URL {
    static createObjectURL(blob) {
      const u = `blob:${protocol}//test-uuid/${createdUrls.length + 1}`;
      createdUrls.push({ url: u, type: blob.type, size: blob.size });
      return u;
    }
    static revokeObjectURL(u) {
      revokedUrls.push(u);
    }
  }
  const UrlCtor = protocol === "moz-extension:" ? FakeURL : URL;

  const ctx = {
    chrome,
    browser: hasBrowserClipboard ? {
      clipboard: {
        setImageData: async (buf, fmt) => {
          copiedImages.push({ byteLength: buf.byteLength, fmt });
        },
      },
    } : undefined,
    URL: UrlCtor,
    URLSearchParams,
    Blob,
    Uint8Array,
    Uint32Array,
    DataView,
    TextEncoder,
    FileReader: FakeFileReader,
    AbortController,
    AbortSignal,
    crypto: require("crypto").webcrypto,
    setTimeout: (fn, ms) => {
      // Execute revoke timers promptly when <= 1000ms during tests
      if (ms <= 1000) return setTimeout(fn, 5);
      return setTimeout(fn, ms);
    },
    clearTimeout,
    console,
    atob: s => Buffer.from(s, "base64").toString("binary"),
    performance: { now: () => Date.now() },
    createImageBitmap: async () => ({ width: 100, height: 100, close() {} }),
    fetch: async () => ({
      ok: true,
      headers: { get: k => (k.toLowerCase() === "content-type" ? "image/png" : null) },
      blob: async () => new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" }),
    }),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  // Load in exact Firefox background.scripts order WITHOUT importScripts defined!
  for (const script of ["config.js", "media.js", "history.js", "background.js"]) {
    vm.runInContext(fs.readFileSync(path.join(EXT_DIR, script), "utf8"), ctx, { filename: script });
  }

  function sendRuntimeMessage(message, sender = {}) {
    return new Promise(resolve => {
      for (const listener of messageListeners) {
        let responded = false;
        const ret = listener(message, sender, reply => {
          responded = true;
          resolve(reply);
        });
        if (ret === true || responded) return;
      }
      resolve(undefined);
    });
  }

  return { ctx, storageLocal, downloads, createdUrls, revokedUrls, copiedImages, sendRuntimeMessage };
}

async function testFirefoxBackgroundRuntime() {
  // 2 & 3a. Ping rejects with Firefox's exact missing native host error
  {
    const h = makeBackgroundHarness({
      nativeSend: async () => { throw new Error("No such native application com.media_grabber.host"); },
    });
    const reply = await h.sendRuntimeMessage({ action: "ping" });
    assert.strictEqual(reply.missing, true, "Firefox missing native host error must set missing=true");
    assert.match(reply.error, /companion is not installed/i);
    assert.strictEqual(h.storageLocal.get("companionMissing"), true);
  }

  // 3b. Probe disconnect reports port.error (Firefox) when runtime.lastError is undefined
  {
    const h = makeBackgroundHarness({
      nativeConnect: () => {
        const listeners = { message: [], disconnect: [] };
        const port = {
          error: new Error("No such native application com.media_grabber.host"),
          onMessage: { addListener: fn => listeners.message.push(fn) },
          onDisconnect: { addListener: fn => listeners.disconnect.push(fn) },
          postMessage() {
            queueMicrotask(() => {
              for (const fn of listeners.disconnect) fn(port);
            });
          },
          disconnect() {},
        };
        return port;
      },
    });
    const reply = await h.sendRuntimeMessage({ action: "probe", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    assert.strictEqual(reply.missing, true, "probe onDisconnect must inspect port.error");
    assert.match(reply.error, /companion is not installed/i);
  }

  // 3c. Generic disconnect mentions Firefox, not Chrome
  {
    const h = makeBackgroundHarness({
      nativeSend: async () => { throw new Error("Native application exited unexpectedly"); },
    });
    const reply = await h.sendRuntimeMessage({ action: "ping" });
    assert.strictEqual(reply.missing, false);
    assert.match(reply.error, /^Firefox lost contact/);
  }

  // 4a. Firefox downloads use blob: URL (never data: URL) and revoke afterwards
  {
    const h = makeBackgroundHarness({ protocol: "moz-extension:" });
    const res = await h.ctx.downloadBlob(new Blob(["abc"], { type: "image/png" }), "pic.png", null);
    assert.strictEqual(res.saved, true);
    assert.strictEqual(h.downloads.length, 1);
    assert.ok(h.downloads[0].url.startsWith("blob:moz-extension://"), "Firefox must download via blob: URL");
    await new Promise(r => setTimeout(r, 25));
    assert.strictEqual(h.revokedUrls.length, 1, "Firefox blob URL must be revoked after download finishes");
  }

  // 4b. Chrome downloads still use data: URL
  {
    const h = makeBackgroundHarness({ protocol: "chrome-extension:", hasBrowserClipboard: false });
    const res = await h.ctx.downloadBlob(new Blob(["abc"], { type: "image/png" }), "pic.png", null);
    assert.strictEqual(res.saved, true);
    assert.strictEqual(h.downloads.length, 1);
    assert.ok(h.downloads[0].url.startsWith("data:image/png;base64,"), "Chrome must keep data: URL download");
  }

  // 5. Firefox copyImage uses browser.clipboard.setImageData directly
  {
    const h = makeBackgroundHarness({ protocol: "moz-extension:", hasBrowserClipboard: true });
    const res = await h.ctx.handleMedia({
      action: "copyImage",
      type: "image",
      site: "general",
      url: "https://example.com/photo.png",
      format: "original",
    });
    assert.strictEqual(res.copied, true);
    assert.strictEqual(res.png, undefined);
    assert.strictEqual(h.copiedImages.length, 1);
    assert.strictEqual(h.copiedImages[0].fmt, "png");
    assert.strictEqual(h.copiedImages[0].byteLength, 4);
  }
}

// ---------------------------------------------------------------------------
// 6. ui.js Firefox page detection & Xray-safe ShadowRoot styles
// ---------------------------------------------------------------------------
async function testUiJsFirefox() {
  const uiSrc = fs.readFileSync(path.join(EXT_DIR, "ui.js"), "utf8");

  // 6a. Extension page under moz-extension:
  {
    const browserNameNodes = [{ textContent: "Chrome" }];
    const ctx = {
      location: { protocol: "moz-extension:" },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      chrome: {
        runtime: { getURL: p => `moz-extension://uuid/${p}` },
        storage: {
          local: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener() {} },
        },
      },
      document: {
        documentElement: { dataset: {}, isConnected: true, append() {} },
        querySelectorAll: sel => (sel === "[data-browser-name]" ? browserNameNodes : []),
        createElement: tag => ({ tag, dataset: {}, append() {} }),
      },
      CSSStyleSheet: class { replaceSync() {} },
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(uiSrc + "\nthis.__UI = UI;", ctx, { filename: "ui.js" });
    assert.strictEqual(ctx.__UI.isFirefox, true);
    assert.strictEqual(ctx.__UI.browserName, "Firefox");
    assert.strictEqual(browserNameNodes[0].textContent, "Firefox", "[data-browser-name] must update to Firefox");
  }

  // 6b. Content script on webpage under Firefox: adoptedStyleSheets throws Xray error -> falls back cleanly
  {
    const appendedToShadow = [];
    const shadowRoot = {
      append: (...nodes) => appendedToShadow.push(...nodes),
    };
    Object.defineProperty(shadowRoot, "adoptedStyleSheets", {
      set() { throw new Error("Accessing from Xray wrapper is not supported."); },
      get() { throw new Error("Accessing from Xray wrapper is not supported."); },
    });

    const ctx = {
      location: { protocol: "https:" },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      chrome: {
        runtime: { getURL: p => `moz-extension://uuid/${p}` },
        storage: {
          local: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener() {} },
        },
      },
      document: {
        documentElement: { dataset: {}, isConnected: true, append() {} },
        fonts: { add() { throw new Error("SecurityError: Xray font blocked"); } },
        querySelectorAll: () => [],
        createElement: tag => ({
          tag,
          className: "",
          dataset: {},
          isConnected: true,
          append() {},
          attachShadow: () => shadowRoot,
        }),
      },
      FontFace: class {
        constructor() {}
        async load() { return this; }
      },
      fetch: async url => ({
        text: async () => (url.endsWith("ui.css") ? "body{color:red} @font-face{src:url(InterVariable.woff2)}" : ".q{}"),
        arrayBuffer: async () => new ArrayBuffer(8),
      }),
      CSSStyleSheet: class { replaceSync() {} },
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(uiSrc + "\nthis.__UI = UI;", ctx, { filename: "ui.js" });
    await new Promise(r => setTimeout(r, 10));

    const surface = ctx.__UI.surface("menu", true);
    assert.ok(surface.host && surface.box);
    const styles = appendedToShadow.filter(n => n.tag === "style");
    assert.strictEqual(styles.length, 2, "Firefox content script should inject <style> for ui.css and queue.css");
    assert.ok(
      styles[0].textContent.includes("url(moz-extension://uuid/InterVariable.woff2)"),
      "Font URL inside ui.css must be rewritten to moz-extension:// URL"
    );
  }
}

// ---------------------------------------------------------------------------
// 7. Xray compartment test for YouTube Music CustomEvent.detail
// ---------------------------------------------------------------------------
function testYtmXrayCompartmentSafety() {
  const hookCode = fs.readFileSync(path.join(EXT_DIR, "youtube-music-data-hook.js"), "utf8");
  const ytCode = fs.readFileSync(path.join(EXT_DIR, "youtube.js"), "utf8");

  const attrs = new Map();
  const listeners = new Map();
  const elementsAtPoint = [];
  const win = {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: ev => {
      // Simulate Firefox Xray compartment restriction: reading properties of a non-primitive
      // object passed in CustomEvent.detail from an isolated content script throws Permission denied!
      let deliveredDetail = ev.detail;
      if (deliveredDetail !== null && typeof deliveredDetail === "object") {
        deliveredDetail = new Proxy(deliveredDetail, {
          get() { throw new Error("Permission denied to access property on Xray object"); },
        });
      }
      for (const fn of listeners.get(ev.type) || []) {
        fn({ type: ev.type, detail: deliveredDetail });
      }
    },
  };
  class FakeElement {
    constructor(tag, data) {
      this.tagName = tag.toUpperCase();
      this.tag = tag.toLowerCase();
      this.data = data;
    }
    matches(sel) { return sel.split(",").map(s => s.trim()).includes(this.tag); }
    getAttribute() { return null; }
    hasAttribute() { return false; }
    closest() { return null; }
    querySelectorAll() { return []; }
  }
  class FakeCustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  let resolver;
  const ctx = {
    window: win,
    document: {
      documentElement: {
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
        removeAttribute: k => attrs.delete(k),
      },
      elementsFromPoint: () => elementsAtPoint,
      querySelector: () => null,
    },
    location: { href: "https://music.youtube.com/search", hostname: "music.youtube.com" },
    URL,
    Element: FakeElement,
    CustomEvent: FakeCustomEvent,
    installMediaMenu: fn => { resolver = fn; },
    videoArtwork: (site, urls) => ({ site, urls }),
  };
  vm.runInNewContext(hookCode, ctx);
  vm.runInNewContext(ytCode, ctx);

  const row = new FakeElement("ytmusic-responsive-list-item-renderer", {
    playlistItemData: { videoId: "FFXRAY12345" },
  });
  elementsAtPoint.push(row);
  const res = resolver({ composedPath: () => [row], clientX: 80, clientY: 90 });
  assert.ok(res, "YTM row must resolve cleanly across Firefox Xray boundary");
  assert.strictEqual(res.url, "https://www.youtube.com/watch?v=FFXRAY12345");
  assert.strictEqual(res.format, "mp3");
}

(async () => {
  testManifestAndPackaging();
  await testFirefoxBackgroundRuntime();
  await testUiJsFirefox();
  testYtmXrayCompartmentSafety();
  console.log("ALL FIREFOX COMPATIBILITY TESTS PASSED");
})().catch(err => {
  console.error(err);
  process.exit(1);
});
