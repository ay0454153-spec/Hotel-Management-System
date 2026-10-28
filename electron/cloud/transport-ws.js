// electron/cloud/transport-ws.js
// WebSocket transport — preferred channel per the audit (F.3). Uses the
// `ws` package when present; degrades to unavailable so the agent can fall
// back to HTTPS long-poll without a hard dependency.
// Protocol (JSON):
//   -> {kind:'hello'|'heartbeat'|'event'|'job_result', ...}
//   <- {kind:'job', job_id, channel, args}
//   <- {kind:'ping'}  (answered with {kind:'pong'})

function wsAvailable() {
  try { require.resolve('ws'); return true; } catch (_) { return false; }
}

function createWsTransport({ url, tokenProvider }) {
  let ws = null;
  let onJob = null;
  let onClose = null;

  return {
    name: 'ws',
    connect() {
      return new Promise((resolve, reject) => {
        if (!wsAvailable()) return reject(new Error('ws package not installed'));
        const WebSocket = require('ws');
        const t = tokenProvider();
        const u = new URL(url);
        u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
        u.pathname = '/agent/ws';
        ws = new WebSocket(u.toString(), {
          headers: t ? { Authorization: `Bearer ${t}` } : {},
        });
        const onOpen = () => { cleanup(); resolve(); };
        const onErr = (e) => { cleanup(); reject(e); };
        const cleanup = () => {
          ws.removeListener('open', onOpen);
          ws.removeListener('error', onErr);
        };
        ws.once('open', onOpen);
        ws.once('error', onErr);
        ws.on('message', (data) => {
          let msg = null;
          try { msg = JSON.parse(String(data)); } catch (_) { return; }
          if (!msg || typeof msg !== 'object') return;
          if (msg.kind === 'ping') { try { ws.send(JSON.stringify({ kind: 'pong', ts: Date.now() })) } catch (_) {} return; }
          if (msg.kind === 'job') { try { onJob && onJob(msg); } catch (_) {} }
        });
        ws.on('close', (code, reason) => {
          onClose && onClose(new Error(`ws closed: ${code} ${reason}`));
        });
      });
    },
    send(messages) {
      const list = Array.isArray(messages) ? messages : [messages];
      if (!ws || ws.readyState !== 1) return Promise.resolve(false);
      for (const m of list) {
        try { ws.send(JSON.stringify(m)); } catch (_) { return Promise.resolve(false); }
      }
      return Promise.resolve(true);
    },
    setJobHandler(fn) { onJob = fn; },
    setCloseHandler(fn) { onClose = fn; },
    close() { try { ws && ws.close(); } catch (_) {} ws = null; },
  };
}

module.exports = { createWsTransport, wsAvailable };
