/* node tests/reddit.cjs first.html middle.html [--live] (Playwright Chromium).
   Captures stay external. Only --live contacts the image hosts. */
const { chromium } = require("playwright");
const fs = require("node:fs");
const {execFileSync} = require("node:child_process");
(async () => {
  const browser = await chromium.launch({channel:"chrome"});
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.evaluate(() => {
      window.installMediaMenu = fn => window.resolveMedia = fn;
      window.fetch = async () => ({ok:false});
    });
    await page.addScriptTag({path:"extension/reddit.js"});
    let reference;
    for (const file of process.argv.slice(2,4)) {
      const {items, expected} = await page.evaluate(html => {
        const source = new DOMParser().parseFromString(html,"text/html");
        const gallery = source.querySelector("gallery-carousel");
        const post = document.createElement("shreddit-post");
        post.id = gallery.getAttribute("post-id");
        post.append(gallery);
        document.body.replaceChildren(post);
        const img = [...gallery.querySelectorAll("figure img[src]")].find(el=>el.checkVisibility({visibilityProperty:true}) && el.getBoundingClientRect().width>=72);
        const media = resolveMedia({composedPath:()=>[img,post]});
        const expected = Array.from(gallery.querySelectorAll("li[slot]"))
          .sort((a,b)=>Number(a.slot.slice(5))-Number(b.slot.slice(5)))
          .map(li=>li.querySelector('img[src^="https://i.redd.it/"]').src);
        return media.collectAll().then(items=>({items,expected}));
      },fs.readFileSync(file,"utf8"));
      reference ??= expected;
      const ordered = items?.filter((item,i)=>item.type==="image" && item.url===reference[i]).length || 0;
      console.log("Originals in correct positions:",ordered,"of",expected.length);
      if (ordered!==6 || items.length!==6 || new Set(reference).size!==6 ||
          JSON.stringify(expected)!==JSON.stringify(reference)) process.exitCode=1;
      if(process.argv.includes("--live")) {
        const result = execFileSync("python",["-c",[
          "import json,sys,tempfile,zipfile,logging",
          "from unittest.mock import patch",
          "from companion import host",
          "logging.disable(logging.CRITICAL)",
          "with tempfile.TemporaryDirectory() as folder, patch.object(host,'destination',return_value=host.Path(folder)):",
          " r=host.download_all(json.load(sys.stdin),allow_incomplete=True)",
          " print(r['included'],r['total'])",
          " if r['included']:",
          "  with zipfile.ZipFile(r['path']) as z:",
          "   assert not z.testzip() and len(z.namelist())==r['included']",
          "   assert all(z.read(n).startswith(b'\\xff\\xd8') for n in z.namelist())"
        ].join("\n")],{input:JSON.stringify(items),encoding:"utf8"});
        console.log("Live ZIP included / total:", result.trim());
        if(result.trim()!=="6 6") process.exitCode=1;
      }
    }
    const mixed = await page.evaluate(async () => {
      window.videoArtwork = ()=>undefined;
      document.body.innerHTML = `<shreddit-post id="t3_sample"><gallery-carousel>
        <li slot="page-1"><img src="https://i.redd.it/test.jpg"></li>
        <li slot="page-2"><video src="https://v.redd.it/example/DASH_720.mp4"></video></li>
      </gallery-carousel></shreddit-post>`;
      const target = document.querySelector("video");
      const resolve = () => resolveMedia({composedPath:()=>[target]}).collectAll();
      const dom = await resolve();
      target.removeAttribute("src");
      const missing = await resolve();
      const data = {gallery_data:{items:[{media_id:"photo"},{media_id:"example"}]},
        media_metadata:{example:{e:"RedditVideo",p:[{u:"https://preview.redd.it/poster.jpg"}]}}};
      window.fetch = async ()=>({ok:true,json:async()=>[{data:{children:[{data}]}}]});
      const json = await resolve();
      return [dom[0].type,dom[1].url,missing[1].type,Boolean(missing[1].url),json[1].url];
    });
    require("node:assert/strict").deepEqual(mixed,["image","https://v.redd.it/example","video",false,"https://v.redd.it/example"]);
    console.log("Mixed gallery DOM and JSON passed");
  } finally { await browser.close(); }
})();
