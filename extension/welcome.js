const skip = document.querySelector("#skip");
const check = document.querySelector("#check");
const result = document.querySelector("#result");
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
