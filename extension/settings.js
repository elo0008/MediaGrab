let isLinux = false;
chrome.runtime.getPlatformInfo?.().then(info => {
  isLinux = info?.os === "linux";
  if (isLinux) {
    const footer = document.querySelector("footer");
    if (footer && footer.firstChild && footer.firstChild.nodeType === 3) {
      footer.firstChild.textContent = "Linux companion ";
    }
  }
}).catch(() => {});
document.querySelector("#setup").onclick = () => chrome.runtime.sendMessage({action:"setup"});
let selectedKey;
const key = document.querySelector("#key");
const folder = document.querySelector("#folder");
const notice = document.querySelector('[role="status"]');
chrome.storage.local.get({ hotkey: "Backquote", folder: "" }).then(settings => {
  selectedKey = settings.hotkey;
  key.value = UI.hotkeyName(selectedKey);
  folder.value = settings.folder;
  document.querySelector("#save").disabled = false;
});

key.onkeydown = event => {
  if (event.key === "Tab") return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      !/^(Key[A-Z]|Digit\d|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash)$/.test(event.code)) {
    notice.textContent = "Choose a single letter, digit or punctuation key.";
    return;
  }
  selectedKey = event.code;
  key.value = UI.hotkeyName(selectedKey);
  notice.textContent = "";
};

document.querySelector("#reset").onclick = () => { selectedKey = "Backquote"; key.value = UI.hotkeyName(selectedKey); };
document.querySelector("form").onsubmit = async event => {
  event.preventDefault();
  const path = folder.value.replaceAll("\\", "/");
  if (path && path.split("/").some(part => !part || part.trim() !== part ||
      /[<>:"|?*\x00-\x1f]|[.]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) {
    notice.textContent = isLinux
      ? "Enter a relative folder such as Media/Videos."
      : "Enter a relative Windows folder such as Media/Videos.";
    return;
  }
  await chrome.storage.local.set({ hotkey: selectedKey, folder: path });
  folder.value = path;
  notice.textContent = "Settings saved.";
};
