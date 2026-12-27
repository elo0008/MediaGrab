const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const extDir = path.join(__dirname, "..", "extension");
const code = fs.readFileSync(path.join(extDir, "youtube.js"), "utf8");

class FakeClassList {
  constructor(items = []) { this.set = new Set(items); }
  contains(cls) { return this.set.has(cls); }
}

class FakeElement {
  constructor(tag, { attrs = {}, classes = [], links = [], imgs = [], parent = null } = {}) {
    this.tag = tag.toLowerCase();
    this.attrs = attrs;
    this.classList = new FakeClassList(classes);
    this.links = links;
    this.imgs = imgs;
    this.parent = parent;
    this.href = attrs.href || "";
    this.src = attrs.src || "";
  }
  matches(sel) {
    return sel.split(",").map(s => s.trim()).some(part => {
      if (part.startsWith("#")) return this.attrs.id === part.slice(1);
      if (part.startsWith(".")) return this.classList.contains(part.slice(1));
      const m = part.match(/^([a-z0-9-]+)(?:\.[a-z0-9_-]+)?\[href\*="([^"]+)"\]$/i);
      if (m) return this.tag === m[1].toLowerCase() && (this.href || "").includes(m[2]);
      return this.tag === part.toLowerCase();
    });
  }
  getAttribute(name) { return this.attrs[name] ?? null; }
  hasAttribute(name) { return name in this.attrs; }
  closest(sel) { let cur = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parent; } return null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    if (sel.includes("a.ytp-title-link") || sel.includes("a[href")) return this.links;
    if (sel.includes("img[src")) return this.imgs;
    return [];
  }
}

function runOn(href, eventPath, domMap = {}) {
  let resolver;
  const ctx = {
    location: { href, hostname: new URL(href).hostname },
    URL,
    Element: FakeElement,
    document: {
      elementsFromPoint: () => [],
      querySelector: sel => domMap[sel] || null,
    },
    installMediaMenu: fn => { resolver = fn; },
    videoArtwork: (site, urls) => ({ site, urls }),
  };
  vm.runInNewContext(code, ctx);
  return resolver({ composedPath: () => eventPath, clientX: 100, clientY: 100 });
}

// 1. Minimized bottom bar on / with ad-created + playing-mode -> TRACK111111
const mp1 = new FakeElement("div", {
  attrs: { id: "movie_player" },
  classes: ["ytp-livebadge-color", "ad-created", "playing-mode"],
  links: [new FakeElement("a", { attrs: { href: "https://music.youtube.com/watch?v=TRACK111111" } })],
});
const bar = new FakeElement("ytmusic-player-bar");
const r1 = runOn("https://music.youtube.com/", [new FakeElement("img"), bar], { "#movie_player": mp1 });
assert.strictEqual(r1.url, "https://www.youtube.com/watch?v=TRACK111111");
assert.strictEqual(r1.format, "mp3");
assert.strictEqual(r1.defaultFormat, "mp3");
assert.strictEqual(r1.downloadLabel, "Download MP3");

// 2. After Next track while minimized on / (with list= param) -> TRACK222222 (stripped)
const mp2 = new FakeElement("div", {
  attrs: { id: "movie_player" },
  classes: ["ytp-livebadge-color", "paused-mode"],
  links: [new FakeElement("a", { attrs: { href: "https://music.youtube.com/watch?v=TRACK222222&list=PL123" } })],
});
const r2 = runOn("https://music.youtube.com/", [new FakeElement("img"), bar], { "#movie_player": mp2 });
assert.strictEqual(r2.url, "https://www.youtube.com/watch?v=TRACK222222");
assert.strictEqual(r2.format, "mp3");

// 3. Now-playing artwork/video (ytmusic-player) -> TRACK222222
const ytmPlayer = new FakeElement("ytmusic-player", {
  links: [new FakeElement("a", { attrs: { href: "https://music.youtube.com/watch?v=TRACK222222&list=PL123" } })],
});
const r3 = runOn("https://music.youtube.com/", [new FakeElement("img"), ytmPlayer], { "#movie_player": mp2, "ytmusic-player": ytmPlayer });
assert.strictEqual(r3.url, "https://www.youtube.com/watch?v=TRACK222222");

// 4. Active ad (ad-showing / ad-interrupting) -> undefined
const mpAd1 = new FakeElement("div", {
  attrs: { id: "movie_player" },
  classes: ["ad-showing", "playing-mode"],
  links: [new FakeElement("a", { attrs: { href: "https://music.youtube.com/watch?v=ADVIDID1234" } })],
});
assert.strictEqual(runOn("https://music.youtube.com/", [bar], { "#movie_player": mpAd1 }), undefined);
assert.strictEqual(runOn("https://music.youtube.com/", [ytmPlayer], { "#movie_player": mpAd1 }), undefined);

const mpAd2 = new FakeElement("div", {
  attrs: { id: "movie_player" },
  classes: ["ad-interrupting", "playing-mode"],
  links: [new FakeElement("a", { attrs: { href: "https://music.youtube.com/watch?v=ADVIDID1234" } })],
});
assert.strictEqual(runOn("https://music.youtube.com/", [bar], { "#movie_player": mpAd2 }), undefined);

// 5. Fallback to location.href if no #movie_player or ytmusic-player watch link
const r5 = runOn("https://music.youtube.com/watch?v=TRACK111111", [bar], {});
assert.strictEqual(r5.url, "https://www.youtube.com/watch?v=TRACK111111");

// 6. Standard YouTube -> unchanged (no forced MP3)
const ytTile = new FakeElement("ytd-rich-item-renderer", {
  links: [new FakeElement("a", { attrs: { href: "https://www.youtube.com/watch?v=YTVideo1234" } })],
});
const r6 = runOn("https://www.youtube.com/", [ytTile]);
assert.strictEqual(r6.url, "https://www.youtube.com/watch?v=YTVideo1234");
assert.strictEqual(r6.format, undefined);
assert.strictEqual(r6.downloadLabel, undefined);

console.log("ALL YTM PLAYER-BAR FIX TESTS PASSED");

require("./youtube-music-items.cjs");
