const skip = document.querySelector("#skip");
const check = document.querySelector("#check");
const result = document.querySelector("#result");
const browserStep = document.querySelector("#welcome-browser-step");
if (UI.isFirefox && browserStep) {
  browserStep.replaceChildren(
    "Install the signed MediaGrab Firefox ",
    UI.el("b", "", ".xpi"),
    " from GitHub Releases and approve the install prompt. After an upgrade, install the new signed ",
    UI.el("b", "", ".xpi"),
    " and refresh open tabs."
  );
}
chrome.runtime.getPlatformInfo?.().then(info => {
  if (info?.os !== "linux") return;
  const h2 = document.querySelector("h2");
  if (h2 && h2.textContent.includes("Windows companion")) {
    h2.textContent = "2. Set up the optional Linux companion";
  }
  const firstLi = document.querySelector("ol li");
  if (firstLi && firstLi.textContent.includes("MediaGrabSetup.exe")) {
    firstLi.replaceChildren("Install the MediaGrab ", UI.el("b", "", ".deb"), " package (or run ", UI.el("b", "", "install.sh"), " from the tar.gz).");
  }
}).catch(() => {});
skip.onclick = () => chrome.tabs.getCurrent().then(tab => chrome.tabs.remove(tab.id));
check.onclick = async () => {
  check.disabled = true;
  result.textContent = "Checking companion…";
  try {
    const reply = await chrome.runtime.sendMessage({action:"ping"});
    const missing = Object.entries(reply.versions || {}).filter(([,v]) => /missing|failed/i.test(v)).map(([k]) => k);
    result.textContent = reply.error || (missing.length ? "Check installation of " + missing.join(", ") : "Companion connected.");
    if (reply.versions && !missing.length) skip.textContent = "Done";
  } catch { result.textContent = "Could not check the companion."; }
  finally { check.disabled = false; }
};
