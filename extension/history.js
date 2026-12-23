// Only completed MediaGrab downloads enter history. Do not persist source URLs.
let changes = Promise.resolve();
function updateHistory(change) {
  const task = changes.then(async () => {
    const { history = [], completed = history.length } = await chrome.storage.local.get(["history","completed"]);
    const next = change(history);
    const success = next.length > history.length;
    const total = completed + Number(success);
    await chrome.storage.local.set({history:next, completed:total});
  });
  changes = task.catch(error => console.error("Could not update history", error));
  return task;
}

function recordDownload(file, path = file.path) {
  const item = {key: crypto.randomUUID(), at: Date.now(), file, name: path.split(/[\\/]/).pop()};
  return updateHistory(history => [item, ...history]);
}

chrome.downloads.onChanged.addListener(async delta => {
  if (delta.state?.current !== "complete") return;
  const [entry] = await chrome.downloads.search({id:delta.id});
  if (entry?.byExtensionId === chrome.runtime.id && entry.filename) {
    await recordDownload({id:entry.id}, entry.filename);
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.action !== "removeRecord" && message?.action !== "clearRecords") return;
  updateHistory(items => message.action === "clearRecords" ? [] : items.filter(i => i.key !== message.key))
    .then(() => reply({}), () => reply({error:"Could not update history."}));
  return true;
});

function supportLink() {
  if (!SUPPORT_URL) return;
  try {
    const url = new URL(SUPPORT_URL);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port &&
        ["buymeacoffee.com","paypal.me","www.paypal.me","paypal.com","www.paypal.com"].includes(url.hostname)) return url.href;
  } catch { return; }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const url = supportLink();
  if (message?.action === "supportStatus") {
    reply({enabled:Boolean(url)});
    return;
  }
  if (message?.action === "openSupport" && sender.url === chrome.runtime.getURL("popup.html") && url) {
    chrome.tabs.create({url}).then(() => reply({opened:true}), () => reply({opened:false}));
    return true;
  }
});
