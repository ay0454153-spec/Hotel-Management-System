// electron/cloud/realtime.js
// Minimal Phoenix-channel client for Supabase Realtime postgres_changes —
// zero new dependencies (uses the already-bundled `ws` package).
//
// Subscribes to INSERTs on agent_job_signals filtered to this installation.
// Each signal is a WAKE-UP PING ONLY: it carries no payload, so the job is
// still fetched through the token-authenticated agent_poll RPC. The design
// keeps credentials out of the realtime path entirely.
//
// Protocol notes (vsn=1.0.0):
//   join:    topic realtime:public:<table>, event phx_join,
//            payload.config.postgres_changes = [{event, schema, table, filter}]
//   inbound: event 'postgres_changes' → payload.data.record
//   keepalive: event 'heartbeat' on topic 'phoenix' every ~25s
//   auth:    apikey query param + access_token push (anon key — RLS on the
//            signals table is what authorizes the rows, not the token)

function wsAvailable() {
  try { require.resolve('ws'); return true; } catch (_) { return false; }
}

const HEARTBEAT_MS = 25000;
const BACKOFF = [2000, 5000, 15000, 30000, 60000];

function createRealtimeSignals({ url, apiKeyProvider, installationIdProvider, onSignal, onStateChange }) {
  let ws = null;
  let closed = true;
  let refSeq = 0;
  let hbTimer = null;
  let reconnectTimer = null;
  let backoffIdx = 0;
  let connected = false;

  function log(...a) { try { console.log('[cloud-rt]', ...a); } catch (_) {} }
  function setConn(on) {
    if (connected === on) return;
    connected = on;
    try { onStateChange && onStateChange(on); } catch (_) {}
  }
  function nextRef() { return String(++refSeq); }
  function sendmsg(msg) {
    try { ws && ws.readyState === 1 && ws.send(JSON.stringify(msg)); } catch (_) {}
  }

  function topic() { return 'realtime:public:agent_job_signals'; }

  function join() {
    const installationId = installationIdProvider();
    if (!installationId) return;
    sendmsg({
      topic: topic(),
      event: 'phx_join',
      payload: {
        config: {
          postgres_changes: [{
            event: 'INSERT',
            schema: 'public',
            table: 'agent_job_signals',
            filter: `installation_id=eq.${installationId}`,
          }],
          broadcast: { ack: false, self: false },
          presence: { key: '' },
        },
        access_token: apiKeyProvider(),
      },
      ref: nextRef(),
    });
  }

  function startHeartbeat() {
    clearInterval(hbTimer);
    hbTimer = setInterval(() => {
      sendmsg({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: nextRef() });
    }, HEARTBEAT_MS);
    hbTimer.unref?.();
  }

  function scheduleReconnect() {
    if (closed) return;
    const delay = BACKOFF[Math.min(backoffIdx, BACKOFF.length - 1)];
    backoffIdx = Math.min(backoffIdx + 1, BACKOFF.length - 1);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
    reconnectTimer.unref?.();
  }

  function connect() {
    if (closed) return;
    if (!wsAvailable()) { log('ws package unavailable — realtime off'); return; }
    const apiKey = apiKeyProvider();
    if (!apiKey || !url) return;
    try {
      const WebSocket = require('ws');
      const wsUrl = `${url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(apiKey)}&vsn=1.0.0`;
      ws = new WebSocket(wsUrl);
    } catch (e) { log('connect error:', e.message); scheduleReconnect(); return; }

    ws.on('open', () => {
      backoffIdx = 0;
      join();
      startHeartbeat();
    });
    ws.on('message', (raw) => {
      let msg = null;
      try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
      if (!msg) return;
      if (msg.event === 'phx_reply' && msg.topic === topic()) {
        const status = msg.payload && msg.payload.status;
        if (status === 'ok') { setConn(true); log('subscribed'); }
        else { log('join refused:', JSON.stringify(msg.payload || {}).slice(0, 200)); }
        return;
      }
      if (msg.event === 'postgres_changes') {
        const rec = msg.payload && msg.payload.data && msg.payload.data.record;
        if (rec) {
          try { onSignal && onSignal(rec); } catch (_) {}
        }
      }
    });
    ws.on('close', () => {
      setConn(false);
      clearInterval(hbTimer);
      if (!closed) scheduleReconnect();
    });
    ws.on('error', (e) => {
      log('ws error:', e.message);
      try { ws.close(); } catch (_) {}
    });
  }

  return {
    start() {
      if (!closed) return;
      closed = false;
      backoffIdx = 0;
      connect();
    },
    stop() {
      closed = true;
      clearTimeout(reconnectTimer);
      clearInterval(hbTimer);
      setConn(false);
      try { ws && ws.close(); } catch (_) {}
      ws = null;
    },
    isConnected() { return connected; },
  };
}

module.exports = { createRealtimeSignals };
