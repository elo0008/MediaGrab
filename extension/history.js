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
