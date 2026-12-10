// Set to true to switch to the new tab instead of opening it in the background.
const OPEN_IN_FOREGROUND = false;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "openAtEnd" || !msg.url || !sender.tab) return;
  chrome.tabs.create({
    url: msg.url,
    windowId: sender.tab.windowId,
    index: 100000, // past the last tab = far right, or bottom with vertical tabs
    active: OPEN_IN_FOREGROUND,
  });
});
