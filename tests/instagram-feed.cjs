// Pass three external article captures in order. Chrome stays offline.
const {chromium} = require("playwright");
const fs = require("node:fs");
const assert = require("node:assert/strict");

(async () => {
  const captures = process.argv.slice(2,5).map(path => fs.readFileSync(path,"utf8"));
  assert.equal(captures.length,3);
  const browser = await chromium.launch({channel:"chrome"});
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.setContent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><body></body>');
    const script = fs.readFileSync("extension/instagram.js","utf8")
      .replace("  installMediaMenu(event => {","  window.collect = stepCarousel; return; installMediaMenu(event => {");
    await page.evaluate(s => eval(s),script);
    const result = await page.evaluate(async html => {
      const article = document.createElement("article");
      document.body.append(article);
      const frames = html.map(s=>new DOMParser().parseFromString(s,"text/html").querySelector("article"));
      const expected = frames.map((frame,index)=>{
        const active = frame.querySelector('button[aria-current="step"]');
        if (active.getAttribute("aria-label") !== "Go to slide "+(index+1)) throw Error("Unexpected capture order");
        return frame.querySelector("li:not([inert]) img").src;
      });
      function display(n) {
        if (frames[n]) article.innerHTML = frames[n].innerHTML;
      }
      display(0);
      // Replay only recorded states. Slide 4 has no active snapshot.
      article.addEventListener("click",event=>{
        const match = event.target.getAttribute("aria-label")?.match(/^Go to slide (\d+)$/);
        if (match) display(Number(match[1])-1);
      });
      const total = article.querySelectorAll('button[aria-label^="Go to slide "]').length;
      const items = await collect(article,"sample",total);
      const positions = items.slice(0,3).map(item=>item.url ? expected.indexOf(item.url)+1 : null);
      return {positions,total,correct:expected.filter((url,i)=>items[i].url===url).length,
        unique:new Set(expected).size,remainingMissing:items.slice(3).every(item=>item.type==="missing")};
    },captures);
    console.log(result);
    assert.deepEqual(result.positions,[1,2,3]);
    assert.equal(result.correct,3);
    assert.equal(result.unique,3);
    assert.equal(result.total,10);
    assert.equal(result.remainingMissing,true);
  } finally {await browser.close();}
})();
