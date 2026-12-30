// No host, browsing history, tabs, storage, camera, or network permissions.
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  let origin;
  try { origin = new URL(sender.url).origin; } catch { return; }
  if (origin !== "https://exam-forge-alpha.vercel.app") return;
  if (message?.type !== "EXAMFORGE_READINESS_CHECK" ||
      typeof message.nonce !== "string" || !/^[a-f0-9-]{36}$/i.test(message.nonce)) return;
  sendResponse({ type: "EXAMFORGE_READINESS_RESPONSE", nonce: message.nonce, version: chrome.runtime.getManifest().version });
});
