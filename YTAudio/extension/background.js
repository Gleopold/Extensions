// Runs downloads for the popup: sends the URL to the native helper (yt-dlp)
// and tracks progress per URL. The open port keeps this worker alive.
const HOST = 'com.lggpl.ytaudio';
const jobs = new Map();  // url -> { status: 'running' | 'done' | 'error' | 'cancelled', pct, speed, eta, part, stage, file, error }
const ports = new Map(); // url -> native port of the running download

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'get') reply(jobs.get(msg.url) || null);
  if (msg.type === 'download') {
    start(msg.url, msg.format, msg.quality, msg.withCookies, msg.tabId);
    reply(jobs.get(msg.url));
  }
  if (msg.type === 'cancel') {
    cancel(msg.url);
    reply(jobs.get(msg.url) || null);
  }
  if (msg.type === 'open') chrome.runtime.sendNativeMessage(HOST, { open: msg.file });
  if (msg.type === 'update') {
    chrome.runtime.sendNativeMessage(HOST, { update: true }, r =>
      reply(r || { ok: false, message: chrome.runtime.lastError?.message || 'helper did not answer' }));
    return true; // reply is asynchronous
  }
});

// The browser's cookies for a page, in the Netscape format yt-dlp reads. Needs the
// site permission the popup asks for when a download fails on a captcha or login.
async function cookieFile(url) {
  const list = await chrome.cookies.getAll({ url });
  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of list) {
    lines.push([
      (c.httpOnly ? '#HttpOnly_' : '') + c.domain,
      c.domain.startsWith('.') ? 'TRUE' : 'FALSE',
      c.path,
      c.secure ? 'TRUE' : 'FALSE',
      c.session ? 0 : Math.floor(c.expirationDate || 0),
      c.name,
      c.value,
    ].join('\t'));
  }
  return lines.join('\n') + '\n';
}

// Runs in the page (main world, every frame it may access): the video element and the
// stream URLs the page has loaded, for sites yt-dlp has no support for.
async function scanPage() {
  const videos = [...document.querySelectorAll('video')];
  const size = v => v.clientWidth * v.clientHeight;
  const main = videos.filter(v => !v.paused).sort((a, b) => size(b) - size(a))[0]
    || videos.sort((a, b) => size(b) - size(a))[0];
  const read = () => performance.getEntriesByType('resource').map(e => e.name);
  let resources = read();
  if (resources.length >= 250) {
    // The browser stops recording requests after 250. Make room and listen a few
    // seconds while the video plays, so the stream it is on now shows up.
    performance.setResourceTimingBufferSize(20000);
    performance.clearResourceTimings();
    await new Promise(r => setTimeout(r, 4000));
    resources = resources.concat(read());
  }
  return {
    src: main && /^https?:/.test(main.currentSrc) ? main.currentSrc : '',
    playing: !!main && !main.paused,
    duration: main && isFinite(main.duration) ? main.duration : 0,
    resources, title: document.title, href: location.href, ua: navigator.userAgent,
  };
}

function decodeEfg(value) {
  try { return JSON.parse(atob(value.replace(/-/g, '+').replace(/_/g, '/'))); } catch { return {}; }
}

// Chooses what to download from the scan: separate Facebook/Instagram video and audio
// tracks, else the video element's own file, else an HLS/DASH playlist, else a media file.
function pickMedia(frames) {
  const top = frames[0] || {};
  const base = { title: top.title, referer: top.href, ua: top.ua,
    duration: (frames.find(f => f.playing) || top).duration || 0 };
  const resources = frames.flatMap(f => f.resources || []);

  const tracks = [];
  for (const raw of resources) {
    let u;
    try { u = new URL(raw); } catch { continue; }
    if (!/(^|\.)(fbcdn\.net|cdninstagram\.com)$/.test(u.hostname) || !/\.mp4$/.test(u.pathname)) continue;
    const efg = decodeEfg(u.searchParams.get('efg') || '');
    // Players fetch byte ranges; without the range the URL serves the whole track.
    u.searchParams.delete('bytestart');
    u.searchParams.delete('byteend');
    tracks.push({ url: u.href, audio: /audio/i.test(efg.vencode_tag || ''), id: String(efg.video_id || ''),
      bitrate: Number(efg.bitrate) || Number(/_q(\d+)/.exec(efg.vencode_tag || '')?.[1]) || 0 });
  }
  if (tracks.length) {
    const id = tracks[tracks.length - 1].id; // the video requested last is the one on screen
    const mine = tracks.filter(t => t.id === id);
    const best = list => list.reduce((a, t) => (!a || t.bitrate >= a.bitrate ? t : a), null);
    const video = best(mine.filter(t => !t.audio)), audio = best(mine.filter(t => t.audio));
    if (video || audio) return { ...base, video: video?.url, audio: audio?.url };
  }

  const src = frames.find(f => f.src && f.playing)?.src || frames.find(f => f.src)?.src;
  if (src) return { ...base, video: src };
  const playlists = resources.filter(r => /\.m3u8(\?|$)/i.test(r));
  const playlist = playlists.find(r => /master|playlist|index/i.test(r)) || playlists[0]
    || resources.find(r => /\.mpd(\?|$)/i.test(r));
  if (playlist) return { ...base, video: playlist };
  const file = resources.filter(r => /\.(mp4|webm|m4v|mov)(\?|$)/i.test(r)).pop();
  return file ? { ...base, video: file } : null;
}

async function findPageMedia(tabId) {
  const run = allFrames => chrome.scripting.executeScript(
    { target: { tabId, allFrames }, world: 'MAIN', func: scanPage });
  let results;
  try { results = await run(true); } catch { results = await run(false); } // frames we may not touch
  return pickMedia(results.map(r => r.result).filter(Boolean));
}

async function start(url, format, quality, withCookies, tabId, media) {
  if (jobs.get(url)?.status === 'running' && !media) return;
  update(url, media ? { status: 'running', stage: 'Taking the video from the page' } : { status: 'running' });

  let cookies;
  if (withCookies) {
    try {
      cookies = await cookieFile(url);
    } catch (e) {
      return update(url, { status: 'error', error: `Could not read this site's cookies: ${e.message}` });
    }
  }

  const port = chrome.runtime.connectNative(HOST);
  ports.set(url, port);
  const finish = job => {
    if (ports.get(url) === port) ports.delete(url);
    update(url, job);
  };
  port.onMessage.addListener(m => {
    const cancelling = jobs.get(url)?.cancelling; // keep the flag while late progress still arrives
    if (m.progress) update(url, { status: 'running', cancelling, pct: Number(m.progress), speed: m.speed, eta: m.eta, part: m.part });
    if (m.stage) update(url, { status: 'running', cancelling, stage: m.stage });
    if (m.done) finish({ status: 'done', file: m.file });
    if (m.error && m.needsPage && tabId != null) {
      if (ports.get(url) === port) ports.delete(url);
      retryFromPage(url, format, quality, withCookies, tabId, m.error);
    } else if (m.error) {
      finish({ status: 'error', error: m.error, needsCookies: m.needsCookies });
    }
    if (m.cancelled) finish({ status: 'cancelled' });
  });
  port.onDisconnect.addListener(() => {
    const message = chrome.runtime.lastError?.message;
    if (ports.get(url) !== port) return; // already finished
    const cancelling = jobs.get(url)?.cancelling;
    finish(cancelling ? { status: 'cancelled' } : { status: 'error', error: message || 'helper disconnected' });
  });
  port.postMessage({ url, format, quality, cookies, media });
}

// yt-dlp has no support for this site: download the stream the page itself is playing.
async function retryFromPage(url, format, quality, withCookies, tabId, ytdlpError) {
  update(url, { status: 'running', stage: 'Looking for the video on the page' });
  let media = null, problem = '';
  try {
    media = await findPageMedia(tabId);
  } catch (e) {
    problem = e.message;
  }
  if (jobs.get(url)?.cancelling) return update(url, { status: 'cancelled' });
  if (!media) {
    return update(url, { status: 'error', error: `${ytdlpError}\n\nyt-dlp does not support this site, and no video ` +
      `was found playing on the page${problem ? ` (${problem})` : ''}. Play the video for a few seconds, ` +
      'then press Download again with this popup opened from the same tab.' });
  }
  start(url, format, quality, withCookies, tabId, media);
}

function cancel(url) {
  const port = ports.get(url);
  const job = jobs.get(url);
  if (!port || job?.status !== 'running') return;
  update(url, { ...job, cancelling: true });
  port.postMessage({ cancel: true });
  // If the helper never confirms, closing the port stops it too.
  setTimeout(() => {
    if (ports.get(url) !== port) return;
    ports.delete(url);
    port.disconnect();
    update(url, { status: 'cancelled' });
  }, 5000);
}

function update(url, job) {
  jobs.set(url, job);
  const running = [...jobs.values()].filter(j => j.status === 'running');
  const first = running[0];
  chrome.action.setBadgeText({ text: !first ? '' : first.pct != null && !first.stage ? `${first.pct}%` : '...' });
  chrome.action.setBadgeBackgroundColor({ color: '#1f6feb' });
  chrome.runtime.sendMessage({ type: 'job', url, job }).catch(() => {}); // popup may be closed
}
