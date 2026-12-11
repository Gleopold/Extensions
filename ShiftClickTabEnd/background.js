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

const isDragLock = (e) => /cannot be edited|dragging/i.test(e?.message);

// Resolves once no mouse button is held on the tab strip: until then the
// browser refuses tab edits, so a no-op move tells us when the click is over.
async function mouseReleased(tab) {
  for (let i = 0; i < 100; i++) {
    try {
      await chrome.tabs.move(tab.id, { index: tab.index });
      return true;
    } catch (e) {
      if (!isDragLock(e)) return true;
      await sleep(50);
    }
  }
  return false;
}

// Deselect every other selected tab, so nothing is carried along.
async function deselectOthers(tab) {
  const selected = await chrome.tabs.query({ windowId: tab.windowId, highlighted: true });
  for (const t of selected) {
    if (t.id !== tab.id) await retry(() => chrome.tabs.update(t.id, { highlighted: false }));
  }
}

async function moveToEnd(tab) {
  if (!tab) return;
  await deselectOthers(tab);
  if (tab.pinned) return; // pinned tabs stay in the pinned area
  await retry(() => chrome.tabs.move(tab.id, { index: -1 }));
}

// Brave/Chrome have no "tab clicked" event for extensions. Shift+click on a tab
// selects several tabs and makes the clicked one active, and they stay selected
// after the mouse button is released. A plain click can also select two tabs
// while the button is down (Brave's vertical tabs do this), but only one is
// left once it is released. So: wait for the release, then check.
let busy = false;
chrome.tabs.onHighlighted.addListener(async ({ windowId, tabIds }) => {
  if (tabIds.length < 2 || busy) return;
  busy = true;
  try {
    const [first] = await chrome.tabs.query({ windowId, active: true });
    if (!first || !(await mouseReleased(first))) return;
    await sleep(250); // the selection settles ~60 ms after the release
    const selected = await chrome.tabs.query({ windowId, highlighted: true });
    const active = selected.find((t) => t.active);
    if (selected.length >= 2 && active) await moveToEnd(active);
  } finally {
    busy = false;
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "move-tab-to-end") return;
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  moveToEnd(tab);
});
