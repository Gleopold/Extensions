// Shift+click on a link: open it in a new tab at the end of the tab strip
// instead of Chrome/Brave's default new window.
(() => {
  const OPENABLE = /^(https?|file|ftp|chrome|brave|chrome-extension):/i;

  function findLink(event) {
    // composedPath() reaches links inside shadow DOM too.
    for (const node of event.composedPath()) {
      if (node instanceof Element && node.matches("a[href], area[href]")) return node;
    }
    return null;
  }

  window.addEventListener(
    "click",
    (event) => {
      if (event.button !== 0 || !event.shiftKey) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return; // keep Ctrl+Shift+click etc. as is
      const link = findLink(event);
      if (!link) return;
      const url = link.href; // already resolved to an absolute URL
      if (!url || !OPENABLE.test(url)) return; // leave javascript:, mailto: etc. alone

      event.preventDefault();
      event.stopImmediatePropagation();
      chrome.runtime.sendMessage({ type: "openAtEnd", url });
    },
    true // capture phase: run before the page's own click handlers
  );

  // Tell the background while Shift is held (repeating, as a heartbeat), so it
  // can notice a Shift+click on the tab that is already active: Brave reports
  // nothing for that click.
  let lastSent = 0;
  function shift(down) {
    const now = Date.now();
    if (down && now - lastSent < 300) return;
    lastSent = down ? now : 0;
    try {
      chrome.runtime.sendMessage({ type: "shift", down });
    } catch {} // extension reloaded: this old content script is orphaned
  }
  window.addEventListener("keydown", (e) => e.key === "Shift" && shift(true), true);
  window.addEventListener("keyup", (e) => e.key === "Shift" && shift(false), true);
})();
