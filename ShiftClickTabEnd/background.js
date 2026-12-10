// 1. Shift+click a link: open it as a new tab at the end of the tab strip.
// 2. Shift+click a tab: move that tab to the end of the tab strip.
// 3. Alt+Shift+End: move the current tab to the end.
// "End" is the far right with horizontal tabs, the bottom with vertical tabs.

const OPEN_IN_FOREGROUND = true; // for links: switch to the new tab

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "openAtEnd" || !msg.url || !sender.tab) return;
  chrome.tabs.create({
    url: msg.url,
    windowId: sender.tab.windowId,
    index: 100000, // past the last tab = end of the strip
    active: OPEN_IN_FOREGROUND,
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// While the mouse button is still down on a tab, the browser refuses tab edits
// ("Tabs cannot be edited right now (user may be dragging a tab)"), so retry
// until the click is over.
async function retry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 50 || !/cannot be edited|dragging/i.test(e?.message)) throw e;
      await sleep(100);
    }
  }
}

async function moveToEnd(tab) {
  if (!tab || tab.pinned) return; // pinned tabs stay in the pinned area
  const moved = await retry(() => chrome.tabs.move(tab.id, { index: -1 }));
  const t = Array.isArray(moved) ? moved[0] : moved;
  // Leave only this tab selected.
  await retry(() => chrome.tabs.highlight({ windowId: t.windowId, tabs: [t.index] }));
}

// Brave/Chrome have no "tab clicked" event for extensions. Shift+click on a tab
// selects the range from the current tab to the clicked one and makes the
// clicked tab active, so: several neighbouring tabs selected with the active
// one at the edge of the range = a Shift+click on that tab.
chrome.tabs.onHighlighted.addListener(async ({ windowId, tabIds }) => {
  if (tabIds.length < 2) return;
  const tabs = await chrome.tabs.query({ windowId });
  const sel = tabs.filter((t) => t.highlighted).map((t) => t.index).sort((a, b) => a - b);
  const contiguous = sel.every((v, i) => i === 0 || v === sel[i - 1] + 1);
  const active = tabs.find((t) => t.active);
  if (!contiguous || !active) return;
  if (active.index !== sel[0] && active.index !== sel[sel.length - 1]) return;
  moveToEnd(active);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "move-tab-to-end") return;
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  moveToEnd(tab);
});
