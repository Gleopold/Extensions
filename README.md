# Extensions

Personal Chrome extensions (Manifest V3), loaded unpacked via `chrome://extensions` → Developer mode → Load unpacked.

## FitVideoWidth

Scales the currently playing video to the full width of the browser window. Toggle with the toolbar icon or **Alt+Shift+F**; **Esc** exits. Works with videos inside iframes and shadow DOM.

## YTAudio (Video & Audio Download)

Toolbar menu (**Alt+Shift+A**) that downloads the video or audio of the current page. It sends the page URL to a local native-messaging host, which runs [yt-dlp](https://github.com/yt-dlp/yt-dlp), so it works on YouTube and most other sites yt-dlp supports.

- **Video:** MP4, MKV or WebM, at best available quality or capped at 4K, 1440p, 1080p, 720p, 480p or 360p. Saved to `~/Videos/Video Downloads`.
- **Audio only:** MP3, M4A, FLAC, 24-bit WAV (for mixing) or the original Opus stream. Saved to `~/Music/YouTube Audio`.
- Progress with speed and time left, a Cancel button (no partial files left behind), and "Show in folder" when done.
- Sites that show a captcha or login ("you appear to be a bot") fail with a hint; solve it on the page, then press **Retry with my browser session**. The extension asks once per site for permission to read that site's cookies and passes them to yt-dlp for that one download.
- Sites yt-dlp has no support for (e.g. Facebook stories, which fail with "No video formats found" or "Unsupported URL"): the extension looks at the video the page is playing and downloads that stream instead, joining separate video and audio tracks with ffmpeg. Play the video for a moment before pressing Download.
- YouTube sometimes answers HTTP 403 partway through a stream; the host retries and resumes automatically. If downloads keep failing, the popup offers an "Update yt-dlp" button, which fixes most breakage.

Works in Chrome and Brave on Windows. Setup:

1. Install the tools: `winget install yt-dlp.yt-dlp Gyan.FFmpeg DenoLand.Deno Python.Python.3.13` (Python must be on `PATH`).
2. Load `YTAudio/extension` as an unpacked extension.
3. Run `YTAudio/host/install.ps1` to register the host. Re-run it if you move the folder.

## ImprovedHistory

Remembers Facebook and Instagram videos you've seen, so you can get back to them after scrolling away. Every video that starts playing (including autoplay while scrolling) is saved with its post/reel link, caption snippet and thumbnail; reel feeds are recorded as you swipe. The toolbar menu lists them newest first with search and a site filter. Stored locally in the browser (last 2,000 items).

## ShiftClickTabEnd (Shift-Click Tab to End)

Moves tabs to the end of the tab strip: the far right, or the bottom with vertical tabs.

- **Shift+click a tab:** that tab moves to the end, including the tab you are already on. Plain clicks never move anything.
- **Tab groups:** Shift+click a tab in a group moves only that tab (it leaves the group). **Ctrl+Shift+click** a tab in a group moves the whole group to the end.
- **Alt+Shift+End:** moves the current tab to the end. Change the keys in `brave://extensions/shortcuts`.
- **Shift+click a link:** opens it in a new tab at the end instead of a new window (set `OPEN_IN_FOREGROUND = false` in `background.js` to open it in the background).

Brave gives extensions no "tab clicked" event, so a small helper (`host/`, Python) tells the extension when the left mouse button goes down while Shift is held and the browser is in front. It only reads key states with `GetAsyncKeyState` (no input hooks, so no added input lag) and quits when the browser closes. The extension recognises a press on a tab because the browser refuses tab edits while a tab is held down, and on release moves the tab that is then active. Without the helper it falls back to guessing from the page's Shift key and the tab selection, which misses some clicks (Shift isn't seen on `brave://` pages or when the address bar has focus).

Pinned tabs stay where they are. Selecting several tabs at once with Shift+click no longer works while this is on.

Setup (Windows, Python 3 on `PATH`):

1. Load `ShiftClickTabEnd` as an unpacked extension.
2. Run `ShiftClickTabEnd/host/install.ps1` to register the helper. It works out the extension ID from the folder path; re-run it if you move the folder.
3. Reload the extension.
