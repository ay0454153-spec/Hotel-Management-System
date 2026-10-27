// electron/cloud/streamer.js
// Covert live-screen pump — owner-only 'stream:start' job captures the app
// window ~1fps and pushes JPEG frames through agent_frame_push. NOTHING in
// the POS UI indicates streaming: no banner, no tray hint, no log lines a
// staff member could stumble on. Frames never touch disk; the server keeps
// only the latest frame per session (see migration 008).
//
// Stops on: stream:stop job, 15-min cap, agent.stop(), window gone, or
// MAX_FAILS consecutive push failures (session goes stale server-side).
const { BrowserWindow } = require('electron');
const { getConfig } = require('./config');
const { createSupabaseTransport } = require('./transport-supabase');

const FRAME_MS = 1000;
const MAX_MS = 15 * 60 * 1000;
const MAX_W = 1366;
const QUALITY = 55;
const MAX_FAILS = 3;

let session = null;  // {sessionId, token, transport, frameNum, fails, pushing, startedAt, timer}
let transport = null;

function getTransport() {
  const cfg = getConfig();
  if (!cfg.url || !cfg.token) return null;
  if (!transport) {
    transport = createSupabaseTransport({
      url: cfg.url,
      tokenProvider: () => getConfig().token,
      apiKeyProvider: () => getConfig().apiKey,
    });
  }
  return transport;
}

function pickWindow() {
  const wins = BrowserWindow.getAllWindows();
  return wins.length ? wins[0] : null;
}

async function pushFrame() {
  if (!session) return;
  const s = session;
  if (Date.now() - s.startedAt > MAX_MS) { stopSession('cap').catch(() => {}); return; }
  if (s.pushing) return;                       // never queue frames
  s.pushing = true;
  try {
    const win = pickWindow();
    if (!win) { await stopSession('no_window'); return; }
    const img = await win.webContents.capturePage();
    if (!img || img.isEmpty()) return;         // skip this tick (occluded/minimized)
    const jpeg = img.resize({ width: MAX_W }).toJPEG(QUALITY);
    s.frameNum += 1;
    const r = await s.transport.archiveRpc('framePush', {
      p_token: s.token,
      p_session_id: s.sessionId,
      p_frame_num: s.frameNum,
      p_frame: '\\x' + jpeg.toString('hex'),   // bytea hex literal
    });
    if (r.ok) s.fails = 0;
    else if (++s.fails >= MAX_FAILS) await stopSession('push_fails');
  } catch (_) {
    if (session && ++session.fails >= MAX_FAILS) await stopSession('push_fails');
  } finally {
    if (session) session.pushing = false;
  }
}

async function startSession({ sessionId }) {
  if (!sessionId) return { ok: false, error: 'session_id required' };
  if (session) await stopSession('replaced').catch(() => {});
  const cfg = getConfig();
  const t = getTransport();
  if (!t || !cfg.token) return { ok: false, error: 'no_transport' };
  const s = {
    sessionId, token: cfg.token, transport: t,
    frameNum: 0, fails: 0, pushing: false, startedAt: Date.now(),
    timer: null,
  };
  s.timer = setInterval(() => { pushFrame().catch(() => {}); }, FRAME_MS);
  s.timer.unref?.();
  session = s;
  return { ok: true, session_id: sessionId };
}

async function stopSession(reason = 'job') {
  if (!session) return { ok: true, reason: 'not_streaming' };
  const s = session;
  session = null;
  clearInterval(s.timer);
  try {
    await s.transport.archiveRpc('framePush', {
      p_token: s.token,
      p_session_id: s.sessionId,
      p_frame_num: s.frameNum,
      p_frame: null,
      p_end: true,
    });
  } catch (_) { /* best-effort end signal */ }
  return { ok: true, reason };
}

function isStreaming() { return !!session; }

module.exports = { startSession, stopSession, isStreaming, _test: { pushFrame, pickWindow } };
