"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const EXT_DIR = path.resolve(__dirname, "..", "extension");
const hookSrc = fs.readFileSync(path.join(EXT_DIR, "instagram-cover-hook.js"), "utf8");
const igSrc = fs.readFileSync(path.join(EXT_DIR, "instagram.js"), "utf8");

function makeHarness(pathname) {
  const listeners = new Map();
  const posted = [];
  const win = {
    location: {
      origin: "https://www.instagram.com",
      href: "https://www.instagram.com" + pathname,
      pathname,
    },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    postMessage(msg, targetOrigin) {
      posted.push({ msg, targetOrigin });
      for (const fn of listeners.get("message") || []) {
        fn({ source: win, origin: win.location.origin, data: msg });
      }
    },
    fetch: async () => ({
      headers: { get: () => "application/json" },
      clone() { return this; },
      text: async () => "",
    }),
    XMLHttpRequest: class {
      open() {}
      addEventListener() {}
      getResponseHeader() { return "application/json"; }
    },
  };
  let resolver = null;
  const attrs = new Map();
  let docElements = [];
  const doc = {
    body: {},
    documentElement: {
      getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: k => attrs.delete(k),
    },
    querySelectorAll(sel) {
      if (sel === "video, img") return docElements;
      if (sel === "video") return docElements.filter(e => e instanceof MockHTMLVideoElement);
      if (sel === "img") return docElements.filter(e => e instanceof MockHTMLImageElement);
      return [];
    },
    elementFromPoint() { return null; },
  };
  win.dispatchEvent = ev => {
    for (const fn of listeners.get(ev.type) || []) fn(ev);
    return true;
  };
  class MockCustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  class MockHTMLAnchorElement {}
  class MockHTMLVideoElement {}
  class MockHTMLImageElement {}
  const ctx = {
    window: win,
    location: win.location,
    document: doc,
    CustomEvent: MockCustomEvent,
    URL,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    Math,
    RegExp,
    innerWidth: 1280,
    innerHeight: 800,
    HTMLAnchorElement: MockHTMLAnchorElement,
    HTMLVideoElement: MockHTMLVideoElement,
    HTMLImageElement: MockHTMLImageElement,
    getComputedStyle: () => ({ backgroundImage: "none" }),
    installMediaMenu(fn) { resolver = fn; },
    posterSources: el => (el.src ? [el.src] : []),
    videoArtwork: (_site, covers, name) => (covers.length ? { url: covers[0], name } : undefined),
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(hookSrc, ctx, { filename: "instagram-cover-hook.js" });
  vm.runInContext(igSrc, ctx, { filename: "instagram.js" });
  return {
    win,
    posted,
    getResolver: () => resolver,
    setElements(els) { docElements = els; },
    VideoEl: MockHTMLVideoElement,
    ImgEl: MockHTMLImageElement,
    dispatchRawMessage(msg, source = win, origin = win.location.origin) {
      for (const fn of listeners.get("message") || []) {
        fn({ source, origin, data: msg });
      }
    },
  };
}

function makeMediaEl(Ctor, src) {
  const el = new Ctor();
  el.src = src;
  el.currentSrc = src;
  el.getBoundingClientRect = () => ({ left: 100, top: 100, right: 500, bottom: 700, width: 400, height: 600 });
  el.checkVisibility = () => true;
  return el;
}

function makeEvent(clientX = 250, clientY = 300) {
  return { clientX, clientY, composedPath: () => [] };
}

// 1. Hook parses product_type: "story", selects largest progressive video (skips .mpd DASH), largest image, rejects bad hosts/creds/ports/pk
async function testHookParsing() {
  const payload = JSON.stringify({
    items: [
      {
        pk: "1234567890",
        product_type: "story",
        has_audio: true,
        video_versions: [
          { url: "https://instagram.fxxx.fbcdn.net/v/low.mp4", width: 480, height: 854 },
          { url: "https://instagram.fxxx.fbcdn.net/v/dash.mpd", width: 1080, height: 1920 },
          { url: "https://evil.example.com/v/bad.mp4", width: 2160, height: 3840 },
          { url: "https://instagram.fxxx.fbcdn.net/v/best.mp4", width: 720, height: 1280 },
          { url: "https://user:pass@instagram.fxxx.fbcdn.net/v/creds.mp4", width: 1080, height: 1920 },
          { url: "https://instagram.fxxx.fbcdn.net:8443/v/port.mp4", width: 1080, height: 1920 },
        ],
        image_versions2: {
          candidates: [
            { url: "https://instagram.fxxx.fbcdn.net/i/small.jpg", width: 320, height: 568 },
            { url: "https://instagram.fxxx.fbcdn.net/i/large.jpg", width: 720, height: 1280 },
            { url: "https://instagram.fxxx.fbcdn.net/i/profile_pic.jpg", width: 2000, height: 2000 },
          ],
        },
      },
      {
        pk: "not-a-pk",
        product_type: "story",
        image_versions2: { candidates: [{ url: "https://instagram.fxxx.fbcdn.net/i/bad.jpg", width: 1000, height: 1000 }] },
      },
      {
        pk: "9876543210",
        product_type: "story",
        image_versions2: {
          candidates: [
            { url: "https://scontent.cdninstagram.com/i/photo.jpg", width: 1080, height: 1920 },
          ],
        },
      },
    ],
  });

  // 1a. Verify hook fetch parsing end-to-end
  const hHook = makeHarness("/stories/alice/1234567890/");
  // Replace underlying fetch response by loading hook with a custom response fixture
  const hookCtx = {
    location: { origin: "https://www.instagram.com", href: "https://www.instagram.com/stories/alice/", pathname: "/stories/alice/" },
    URL, Map, Set, Array, Object, String, Number, Boolean, JSON, Math, RegExp, console,
    addEventListener() {},
    postMessage(msg) { hookCtx._posted.push(msg); },
    _posted: [],
    fetch: async () => ({
      ok: true,
      headers: { get: () => "application/json; charset=utf-8" },
      clone() { return this; },
      text: async () => payload,
    }),
    XMLHttpRequest: class { open() {} addEventListener() {} getResponseHeader() { return ""; } },
  };
  hookCtx.window = hookCtx;
  vm.createContext(hookCtx);
  vm.runInContext(hookSrc, hookCtx, { filename: "instagram-cover-hook.js" });
  await hookCtx.fetch("https://www.instagram.com/graphql/query");
  await new Promise(r => setImmediate(r));
  const storyMsg = hookCtx._posted.find(m => m.source === "mediagrab-ig-stories");
  assert.ok(storyMsg, "hook should emit mediagrab-ig-stories");
  assert.strictEqual(storyMsg.entries.length, 2, "should skip invalid pk");
  const vid = storyMsg.entries.find(e => e.pk === "1234567890");
  assert.strictEqual(vid.kind, "video");
  assert.strictEqual(vid.videoUrl, "https://instagram.fxxx.fbcdn.net/v/best.mp4");
  assert.strictEqual(vid.imageUrl, "https://instagram.fxxx.fbcdn.net/i/large.jpg");
  assert.strictEqual(vid.hasAudio, true);
  const img = storyMsg.entries.find(e => e.pk === "9876543210");
  assert.strictEqual(img.kind, "image");
  assert.strictEqual(img.imageUrl, "https://scontent.cdninstagram.com/i/photo.jpg");

  // 1b. Verify instagram.js validation and click-time lock
  const h = hHook;
  h.posted.length = 0;
  h.dispatchRawMessage({
    source: "mediagrab-ig-stories",
    entries: [
      {
        pk: "1234567890",
        kind: "video",
        hasAudio: true,
        videoUrl: "https://instagram.fxxx.fbcdn.net/v/best.mp4",
        imageUrl: "https://instagram.fxxx.fbcdn.net/i/large.jpg",
      },
      {
        pk: "9999999999",
        kind: "video",
        hasAudio: true,
        videoUrl: "https://evil.example.com/v/bad.mp4",
      },
      {
        pk: "8888888888",
        kind: "video",
        hasAudio: true,
        videoUrl: "https://instagram.fxxx.fbcdn.net/v/manifest.mpd",
      },
    ],
  });
  const res = h.getResolver()(makeEvent());
  assert.ok(res, "should resolve story for explicit pk in URL");
  assert.strictEqual(res.type, "video");
  assert.strictEqual(res.story, true);
  assert.strictEqual(res.postID, "1234567890");
  assert.strictEqual(res.url, "https://instagram.fxxx.fbcdn.net/v/best.mp4");
  assert.strictEqual(res.verifyAudio, true);
  assert.strictEqual(res.hideOpenInNewTab, true);
  assert.strictEqual(res.allItems, undefined);
  assert.strictEqual(res.collectAll, undefined);

  // Click-time lock: mutating/overwriting entry afterwards must not affect locked object
  h.dispatchRawMessage({
    source: "mediagrab-ig-stories",
    entries: [
      {
        pk: "1234567890",
        kind: "image",
        imageUrl: "https://instagram.fxxx.fbcdn.net/i/other.jpg",
      },
    ],
  });
  assert.strictEqual(res.type, "video");
  assert.strictEqual(res.url, "https://instagram.fxxx.fbcdn.net/v/best.mp4");

  // Rejects bad host
  h.win.location.pathname = "/stories/alice/9999999999/";
  assert.strictEqual(h.getResolver()(makeEvent()), undefined);

  // Rejects DASH .mpd
  h.win.location.pathname = "/stories/alice/8888888888/";
  assert.strictEqual(h.getResolver()(makeEvent()), undefined);

  // Rejects untrusted origin
  h.dispatchRawMessage({
    source: "mediagrab-ig-stories",
    entries: [
      { pk: "7777777777", kind: "image", imageUrl: "https://scontent.cdninstagram.com/i/ok.jpg" },
    ],
  }, h.win, "https://evil.example.com");
  h.win.location.pathname = "/stories/alice/7777777777/";
  assert.strictEqual(h.getResolver()(makeEvent()), undefined);
}

// 2. Bare /stories/<user>/ without pk: matches unique visible pathname, never guesses when ambiguous or missing
function testBareStoryPath() {
  const h = makeHarness("/stories/alice/");
  h.dispatchRawMessage({
    source: "mediagrab-ig-stories",
    entries: [
      { pk: "1111111111", kind: "image", imageUrl: "https://scontent.cdninstagram.com/i/unique.jpg?oh=1" },
      { pk: "2222222222", kind: "image", imageUrl: "https://scontent.cdninstagram.com/i/dup.jpg?oh=1" },
      { pk: "3333333333", kind: "image", imageUrl: "https://scontent.cdninstagram.com/i/dup.jpg?oh=2" },
    ],
  });

  // Unique match
  h.setElements([makeMediaEl(h.ImgEl, "https://scontent.cdninstagram.com/i/unique.jpg?oh=9")]);
  const res = h.getResolver()(makeEvent());
  assert.ok(res, "should resolve unique bare story image");
  assert.strictEqual(res.type, "image");
  assert.strictEqual(res.postID, "1111111111");
  assert.strictEqual(res.url, "https://scontent.cdninstagram.com/i/unique.jpg?oh=1");

  // Ambiguous duplicate pathname -> undefined
  h.setElements([makeMediaEl(h.ImgEl, "https://scontent.cdninstagram.com/i/dup.jpg?oh=3")]);
  assert.strictEqual(h.getResolver()(makeEvent()), undefined);

  // Blob video with no pk -> undefined (never guess)
  h.setElements([makeMediaEl(h.VideoEl, "blob:https://www.instagram.com/abc")]);
  assert.strictEqual(h.getResolver()(makeEvent()), undefined);
}

// 3. /stories/highlights/<id>/ is not treated as an item pk
function testHighlightIgnored() {
  const h = makeHarness("/stories/highlights/1234567890123/");
  h.dispatchRawMessage({
    source: "mediagrab-ig-stories",
    entries: [
      { pk: "1234567890123", kind: "image", imageUrl: "https://scontent.cdninstagram.com/i/h.jpg" },
    ],
  });
  h.setElements([]);
  assert.strictEqual(h.getResolver()(makeEvent()), undefined);
}

// 4. Bare /stories/<user>/ with blob: video resolves pk synchronously via React fiber (ignoring 0x0 preloads and disagreeing pks)
function testFiberPkLookup() {
  const h = makeHarness("/stories/example_user/");
  h.dispatchRawMessage({
    source: "mediagrab-ig-stories",
    entries: [
      {
        pk: "1234567890123456789",
        kind: "video",
        hasAudio: true,
        videoUrl: "https://instagram.fxxx.fbcdn.net/v/story_fiber.mp4",
      },
    ],
  });

  const preload = new h.VideoEl();
  preload.src = "blob:https://www.instagram.com/preload";
  preload.currentSrc = preload.src;
  preload.paused = true;
  preload.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  preload.checkVisibility = () => false;

  const active = new h.VideoEl();
  active.src = "blob:https://www.instagram.com/active";
  active.currentSrc = active.src;
  active.paused = false;
  active.getBoundingClientRect = () => ({ left: 357, top: 35, right: 736, bottom: 709, width: 379, height: 674 });
  active.checkVisibility = () => true;
  active.parentElement = {
    __reactFiber$abc: {
      memoizedProps: { mediaId: "1234567890123456789" },
      return: {
        memoizedProps: { media: { pk: "1234567890123456789" } },
        return: null,
      },
    },
    parentElement: null,
  };

  h.setElements([preload, active]);
  const res = h.getResolver()(makeEvent(500, 350));
  assert.ok(res, "should resolve bare blob story via fiber pk");
  assert.strictEqual(res.type, "video");
  assert.strictEqual(res.postID, "1234567890123456789");
  assert.strictEqual(res.url, "https://instagram.fxxx.fbcdn.net/v/story_fiber.mp4");
  assert.strictEqual(res.verifyAudio, true);

  // Disagreeing mediaId vs media.pk -> refuse to guess (undefined)
  active.parentElement.__reactFiber$abc.return.memoizedProps.media.pk = "9999999999999999999";
  assert.strictEqual(h.getResolver()(makeEvent(500, 350)), undefined);
}

// 5. Reel ownership: active playing video matching URL code gets directVideo even with equal-size paused videos;
//    a paused video without a permalink never steals the URL code's video.
function testReelOwnership() {
  const h = makeHarness("/reels/ReelCodeA/");
  h.dispatchRawMessage({
    source: "mediagrab-ig-videos",
    entries: [
      { code: "ReelCodeA", videoUrl: "https://instagram.fxxx.fbcdn.net/v/reel_a.mp4", hasAudio: true },
    ],
  });
  const mkVid = (left, top, paused) => {
    const v = new h.VideoEl();
    v.src = "blob:https://www.instagram.com/vid";
    v.currentSrc = v.src;
    v.paused = paused;
    v.poster = "";
    v.getBoundingClientRect = () => ({ left, top, right: left + 265, bottom: top + 353, width: 265, height: 353 });
    v.checkVisibility = () => true;
    v.closest = () => null;
    v.matches = () => false;
    v.parentElement = null;
    return v;
  };
  const playingA = mkVid(140, 88, false);
  const pausedB = mkVid(406, 88, true);
  const scope = {
    matches: sel => sel === "main",
    querySelectorAll: sel => (sel === "video, img" || sel === "video") ? [playingA, pausedB] : [],
  };
  playingA.parentElement = scope;
  pausedB.parentElement = scope;
  h.setElements([playingA, pausedB]);

  const evA = { clientX: 200, clientY: 200, composedPath: () => [playingA, scope] };
  const resA = h.getResolver()(evA);
  assert.ok(resA, "playing reel matching URL code should resolve");
  assert.strictEqual(resA.directVideo, "https://instagram.fxxx.fbcdn.net/v/reel_a.mp4");
  assert.strictEqual(resA.verifyAudio, true);

  const evB = { clientX: 460, clientY: 200, composedPath: () => [pausedB, scope] };
  const resB = h.getResolver()(evB);
  assert.ok(resB, "paused neighbour returns menu fallback");
  assert.strictEqual(resB.directVideo, undefined, "paused neighbour without permalink must NOT borrow ReelCodeA directVideo");
}

(async () => {
  await testHookParsing();
  testBareStoryPath();
  testHighlightIgnored();
  testFiberPkLookup();
  testReelOwnership();
  console.log("instagram-stories tests passed (5/5)");
})().catch(err => {
  console.error(err);
  process.exit(1);
});
