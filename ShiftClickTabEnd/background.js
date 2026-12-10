// Set to false to open the new tab in the background instead of switching to it.
const OPEN_IN_FOREGROUND = true;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "openAtEnd" || !msg.url || !sender.tab) return;
  chrome.tabs.create({
    url: msg.url,
    windowId: sender.tab.windowId,
    index: 100000, // past the last tab = far right, or bottom with vertical tabs
    active: OPEN_IN_FOREGROUND,
  });
});
