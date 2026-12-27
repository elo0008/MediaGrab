const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const extDir = path.join(__dirname, "..", "extension");
const hookCode = fs.readFileSync(path.join(extDir, "youtube-music-data-hook.js"), "utf8");
const ytCode = fs.readFileSync(path.join(extDir, "youtube.js"), "utf8");

function makeEnv({ href = "https://music.youtube.com/search" } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const elementsAtPoint = [];
  const documentElement = {
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: k => attrs.delete(k),
  };
  const win = {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: ev => {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
    },
  };
  class FakeElement {
    constructor(tag, { data = null, rawProps = null, attrs = {}, links = [], imgs = [] } = {}) {
      this.tagName = tag.toUpperCase();
      this.tag = tag.toLowerCase();
      this.data = data;
      this.rawProps = rawProps;
      this.attrs = attrs;
      this.links = links;
      this.imgs = imgs;
      this.href = attrs.href || "";
      this.src = attrs.src || "";
    }
    matches(sel) {
      return sel.split(",").map(s => s.trim()).some(part => {
        if (part.startsWith("#")) return this.attrs.id === part.slice(1);
        const m = part.match(/^([a-z0-9-]+)(?:\[href\*="([^"]+)"\])?$/i);
        if (m) return this.tag === m[1].toLowerCase() && (!m[2] || (this.href || "").includes(m[2]));
        return this.tag === part.toLowerCase();
      });
    }
    getAttribute(name) { return this.attrs[name] ?? null; }
    hasAttribute(name) { return name in this.attrs; }
    closest() { return null; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      if (sel.includes("a[href")) return this.links;
      if (sel.includes("img[src")) return this.imgs;
      return [];
    }
  }
  class FakeCustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  let resolver;
  const ctx = {
    window: win,
    document: {
      documentElement,
      elementsFromPoint: () => elementsAtPoint,
      querySelector: () => null,
    },
    location: { href, hostname: new URL(href).hostname },
    URL,
    Element: FakeElement,
    CustomEvent: FakeCustomEvent,
    installMediaMenu: fn => { resolver = fn; },
    videoArtwork: (site, urls) => ({ site, urls }),
  };
  vm.runInNewContext(hookCode, ctx);
  vm.runInNewContext(ytCode, ctx);
  const resolveEl = el => {
    elementsAtPoint.length = 0;
    elementsAtPoint.push(el);
    const res = resolver({ composedPath: () => [el], clientX: 50, clientY: 50 });
    assert.strictEqual(attrs.has("data-mg-ytm-id"), false, "transient attribute must be cleaned up");
    return res;
  };
  return { FakeElement, resolveEl };
}

// 1. Song row with playlistItemData.videoId + decoy radio track in menu
{
  const { FakeElement, resolveEl } = makeEnv();
  const row = new FakeElement("ytmusic-responsive-list-item-renderer", {
    data: {
      playlistItemData: { videoId: "AAAAAAAAAAA" },
      menu: { menuRenderer: { items: [{ navigationEndpoint: { watchEndpoint: { videoId: "RADIORADIO1", playlistId: "RDAMVM1" } } }] } },
    },
  });
  const res = resolveEl(row);
  assert.strictEqual(res.url, "https://www.youtube.com/watch?v=AAAAAAAAAAA");
  assert.strictEqual(res.format, "mp3");
  assert.strictEqual(res.downloadLabel, "Download MP3");

  // 2. Same recycled element now holds a different song -> must NOT return cached ID
  row.data = { playlistItemData: { videoId: "BBBBBBBBBBB" } };
  const res2 = resolveEl(row);
  assert.strictEqual(res2.url, "https://www.youtube.com/watch?v=BBBBBBBBBBB");
}

// 3. Two-row song with watchEndpoint + playlistId
{
  const { FakeElement, resolveEl } = makeEnv();
  const card = new FakeElement("ytmusic-two-row-item-renderer", {
    data: { navigationEndpoint: { watchEndpoint: { videoId: "CCCCCCCCCCC", playlistId: "PL123" } } },
  });
  assert.strictEqual(resolveEl(card).url, "https://www.youtube.com/watch?v=CCCCCCCCCCC");
}

// 4. Album with decoy videoId in menu/overlay -> blocked
{
  const { FakeElement, resolveEl } = makeEnv();
  const album = new FakeElement("ytmusic-two-row-item-renderer", {
    data: {
      navigationEndpoint: { browseEndpoint: { browseId: "MPREb_12345" } },
      menu: { watchEndpoint: { videoId: "DECOY123456" } },
      overlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: { watchPlaylistEndpoint: { playlistId: "OLAK5uy_x" } } } } } },
    },
  });
  assert.strictEqual(resolveEl(album), undefined);
}

// 5. Artist with decoy videoId -> blocked
{
  const { FakeElement, resolveEl } = makeEnv();
  const artist = new FakeElement("ytmusic-responsive-list-item-renderer", {
    data: {
      navigationEndpoint: { browseEndpoint: { browseId: "UC1234567890" } },
      playlistItemData: { videoId: "DECOY123456" },
    },
  });
  assert.strictEqual(resolveEl(artist), undefined);
}

// 6. Playlist with watchPlaylistEndpoint + decoy videoId -> blocked
{
  const { FakeElement, resolveEl } = makeEnv();
  const pl = new FakeElement("ytmusic-two-row-item-renderer", {
    data: {
      navigationEndpoint: { watchPlaylistEndpoint: { playlistId: "PL99999" } },
      playlistItemData: { videoId: "DECOY123456" },
    },
  });
  assert.strictEqual(resolveEl(pl), undefined);
}

// 7. yt-lockup-view-model song with ID only in rawProps.data
{
  const { FakeElement, resolveEl } = makeEnv();
  const lockup = new FakeElement("yt-lockup-view-model", {
    rawProps: {
      data: {
        contentType: "VIDEO",
        contentId: "DDDDDDDDDDD",
        rendererContext: { commandContext: { onTap: { innertubeCommand: { watchEndpoint: { videoId: "DDDDDDDDDDD" } } } } },
      },
    },
  });
  assert.strictEqual(resolveEl(lockup).url, "https://www.youtube.com/watch?v=DDDDDDDDDDD");
}

// 8. yt-lockup-view-model album/playlist -> blocked
{
  const { FakeElement, resolveEl } = makeEnv();
  const lockupAlbum = new FakeElement("yt-lockup-view-model", {
    data: {
      contentType: "ALBUM",
      contentId: "MPREb_999",
      rendererContext: { commandContext: { onTap: { innertubeCommand: { watchEndpoint: { videoId: "DECOY123456" } } } } },
    },
  });
  assert.strictEqual(resolveEl(lockupAlbum), undefined);
}

// 9. Top result card shelf: uses own onTap, never nested contents row
{
  const { FakeElement, resolveEl } = makeEnv();
  const cardShelf = new FakeElement("ytmusic-card-shelf-renderer", {
    data: {
      onTap: { watchEndpoint: { videoId: "EEEEEEEEEEE" } },
      contents: [{ musicResponsiveListItemRenderer: { playlistItemData: { videoId: "NESTED12345" } } }],
      menu: { watchEndpoint: { videoId: "RADIORADIO2" } },
    },
  });
  assert.strictEqual(resolveEl(cardShelf).url, "https://www.youtube.com/watch?v=EEEEEEEEEEE");
}

// 10. Top result card shelf for artist/album with nested song rows -> blocked
{
  const { FakeElement, resolveEl } = makeEnv();
  const cardShelfArtist = new FakeElement("ytmusic-card-shelf-renderer", {
    data: {
      onTap: { browseEndpoint: { browseId: "UC9999999999" } },
      contents: [{ musicResponsiveListItemRenderer: { playlistItemData: { videoId: "NESTED12345" } } }],
    },
  });
  assert.strictEqual(resolveEl(cardShelfArtist), undefined);
}

// 11. Invalid ID format rejected
{
  const { FakeElement, resolveEl } = makeEnv();
  const bad = new FakeElement("ytmusic-responsive-list-item-renderer", {
    data: { playlistItemData: { videoId: "too-short" } },
  });
  assert.strictEqual(resolveEl(bad), undefined);
}

console.log("ALL 11 YTM MAIN-WORLD DATA HOOK TESTS PASSED");
