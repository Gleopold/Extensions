// 1. Shift+click a link: open it as a new tab at the end of the tab strip.
// 2. Shift+click a tab: move that tab to the end of the tab strip (best with
//    the helper in host/, which sees the real Shift key and mouse button).
//    Ctrl+Shift+click a tab in a tab group: move the whole group (helper only).
// 3. Alt+Shift+End: move the current tab to the end.
// "End" is the far right with horizontal tabs, the bottom with vertical tabs.

const OPEN_IN_FOREGROUND = true; // for links: switch to the new tab

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "shift" && sender.tab) return shiftMessage(msg.down, sender.tab.windowId);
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

// Moves the tab to the end. A tab in a tab group leaves its group, unless
// wholeGroup is set: then the whole group moves to the end instead.
async function moveToEnd(tab, wholeGroup = false) {
  if (!tab) return;
  await deselectOthers(tab);
  const t = await chrome.tabs.get(tab.id);
  if (t.pinned) return; // pinned tabs stay in the pinned area
  if (t.groupId !== -1) {
    if (wholeGroup) return retry(() => chrome.tabGroups.move(t.groupId, { index: -1 }));
    await retry(() => chrome.tabs.ungroup(t.id));
  }
  await retry(() => chrome.tabs.move(t.id, { index: -1 }));
}

// ---- With the helper (host/): it sees the real Shift key and mouse button. ----
// It reports a left-button press while Shift is held and the browser is in
// front, and the release. A press on a tab (not the page, toolbar, etc.) is
// recognised because the browser refuses tab edits while a tab is held down.
// On release, the tab that is then active is the one that was Shift+clicked,
// whether it was already the current tab or not.
let hostReady = false;

function connectHost() {
  let port;
  try {
    port = chrome.runtime.connectNative("shift_click_tab_end");
  } catch {
    return;
  }
  port.onMessage.addListener(onHostMessage);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // not installed, or it quit
    const wasReady = hostReady;
    hostReady = false;
    if (wasReady) setTimeout(connectHost, 2000);
  });
}
connectHost();

let press = null;

async function onHostMessage(m) {
  if (m.ready) hostReady = true;
  if (m.press) {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    const p = (press = { windowId: tab.windowId, onTab: false, released: false, ctrl: !!m.ctrl });
    p.checked = (async () => {
      for (let start = Date.now(); !p.released && Date.now() - start < 400; await sleep(15)) {
        const [a] = await chrome.tabs.query({ windowId: p.windowId, active: true });
        try {
          await chrome.tabs.move(a.id, { index: a.index });
        } catch (e) {
          if (isDragLock(e)) return (p.onTab = true);
        }
      }
    })();
  }
  if (m.release && press) {
    const p = press;
    press = null;
    p.released = true;
    await p.checked;
    if (!p.onTab) return;
    const [a] = await chrome.tabs.query({ windowId: p.windowId, active: true });
    if (!a || !(await mouseReleased(a))) return;
    await sleep(250); // let Brave finish its own selection changes
    const [clicked] = await chrome.tabs.query({ windowId: p.windowId, active: true });
    await moveToEnd(clicked, p.ctrl); // Ctrl+Shift+click: the whole tab group
  }
}

// ---- Without the helper: guess from what the page and tab strip report. ----
// Brave/Chrome have no "tab clicked" event for extensions. Shift+click on a tab
// selects several tabs and makes the clicked one active. A plain click in
// Brave's vertical tabs can also select two tabs for a moment, so act only
// while the page reports Shift held (see shiftMessage below).
let busy = false;
chrome.tabs.onHighlighted.addListener(async ({ windowId, tabIds }) => {
  if (hostReady || tabIds.length < 2 || busy || Date.now() >= shiftUntil) return;
  busy = true;
  try {
    const [clicked] = await chrome.tabs.query({ windowId, active: true });
    if (clicked && (await mouseReleased(clicked))) await moveToEnd(clicked);
  } finally {
    busy = false;
  }
});

// Shift+click on the tab that is already active changes nothing Brave tells
// extensions about. But while any tab is pressed, tab edits are refused. So
// while the page reports Shift held, poll with a no-op move: refused, with the
// same tab still active after the release = Shift+click on that tab.
let shiftUntil = 0; // Shift counts as held until then (heartbeat from content.js)
let watching = false;

function shiftMessage(down, windowId) {
  if (hostReady) return; // the helper reports Shift+clicks more reliably
  shiftUntil = down ? Date.now() + 1000 : 0;
  if (down && !watching) watchShift(windowId);
}

async function watchShift(windowId) {
  watching = true;
  try {
    while (Date.now() < shiftUntil) {
      const [active] = await chrome.tabs.query({ windowId, active: true });
      if (!active) return;
      let pressed = false;
      try {
        await chrome.tabs.move(active.id, { index: active.index });
      } catch (e) {
        pressed = isDragLock(e);
      }
      if (pressed) {
        await mouseReleased(active);
        await sleep(250); // let the selection settle
        const [now] = await chrome.tabs.query({ windowId, active: true });
        // Another tab became active: the onHighlighted path handles that one.
        if (!busy && now?.id === active.id) await moveToEnd(now);
      }
      await sleep(30);
    }
  } finally {
    watching = false;
  }
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "move-tab-to-end") return;
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  moveToEnd(tab);
});
