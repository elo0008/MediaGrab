const {chromium} = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({channel:"chrome"});
  try {
    const page = await browser.newPage();
    await page.route("**/*",route=>route.fulfill({contentType:"text/html", body:"<main></main>"}));
    for (const path of ["/","/p/sample/"]) {
      await page.goto("https://www.instagram.com"+path);
      await page.evaluate(()=>{
        window.installMediaMenu = fn => window.resolveMedia = fn;
        window.videoArtwork = ()=>undefined;
      });
      await page.addScriptTag({path:"extension/instagram.js"});
      const result = await page.evaluate(()=>{
        document.querySelector("main").innerHTML = `
          <div role="dialog"><article></article><article>
            <a href="/p/sample/"><time></time></a>
            <img width="320" height="320" src="https://a.cdninstagram.com/image.jpg">
            <button aria-label="Go to slide 1" aria-current="step"></button>
            <button aria-label="Go to slide 2"></button>
          </article></div>`;
        const img = document.querySelector("img");
        const resolve = () => resolveMedia({clientX:60,clientY:60,
          composedPath:()=>[img,img.closest("article"),img.closest("[role=dialog]")].filter(Boolean)});
        const nested = resolve();
        document.querySelector("[role=dialog]").removeAttribute("role");
        const normal = resolve();
        const script = document.createElement("script");
        script.type = "application/json";
        script.textContent = JSON.stringify({code:"sample",carousel_media:[
          {media_type:1,image_versions2:{candidates:[{url:img.src}]}},
          {media_type:2,id:"v2",video_versions:[{url:"https://a.cdninstagram.com/v.mp4"}]}]});
        document.body.append(script);
        document.querySelectorAll("button").forEach(el=>el.remove());
        const items = resolve().allItems;
        return [nested.allCount,normal.allCount,items.length,items[1].type,items[1].videoNumber,items[1].directVideo];
      });
      assert.deepEqual(result,[2,2,2,"video",2,"https://a.cdninstagram.com/v.mp4"]);
      console.log("Carousel menu data passed",path);
    }
  } finally {await browser.close();}
})();
