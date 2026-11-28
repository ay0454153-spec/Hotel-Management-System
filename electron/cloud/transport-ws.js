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

// Archive/frame/approval RPCs — identical PostgREST contract to
// transport-supabase. Available only when cfg.url's ORIGIN is the Supabase
// project itself (the edge-function endpoint shape); on a pure relay host
// apiKey is null and these fail fast instead of shipping the token
// cross-origin.
const RPC_PATH = {
  archiveBegin: '/rest/v1/rpc/agent_archive_begin',
  archiveChunk: '/rest/v1/rpc/agent_archive_chunk',
  archiveCommit: '/rest/v1/rpc/agent_archive_commit',
  archiveStatus: '/rest/v1/rpc/agent_archive_status',
  framePush: '/rest/v1/rpc/agent_frame_push',
  approvalRequest: '/rest/v1/rpc/agent_approval_request',
};

function createWsTransport({ url, tokenProvider, apiKeyProvider }) {
  let ws = null;
  let onJob = null;
  let onClose = null;

  async function archiveRpc(name, body = {}) {
    const path = RPC_PATH[name];
    if (!path) return { ok: false, status: 0, json: { error: 'unknown_rpc' }, authRejected: false };
    const apiKey = apiKeyProvider && apiKeyProvider();
    if (!apiKey) return { ok: false, status: 0, json: { error: 'no_api_key' }, authRejected: false };
    try {
      const r = await fetch(`${new URL(url).origin}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ p_token: tokenProvider(), ...body }),
      });
      const json = await r.json().catch(() => null);
      const authRejected = r.status === 401 || r.status === 403 || (json && json.code === '28000');
      return { ok: r.ok && !authRejected, status: r.status, json, authRejected };
    } catch (e) {
      return { ok: false, status: 0, json: { error: e.message }, authRejected: false };
    }
  }

  return {
    name: 'ws',
    connect() {
      return new Promise((resolve, reject) => {
        if (!wsAvailable()) return reject(new Error('ws package not installed'));
        const WebSocket = require('ws');
        const t = tokenProvider();
        const u = new URL(url);
        u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
        // /agent/ws is the relay path (api.hotelbardost.com); a configured
        // path (…/functions/v1/agent-ws edge function) is kept as-is —
        // backendFor() already classifies that URL as agent-http
        if (!u.pathname || u.pathname === '/') u.pathname = '/agent/ws';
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
    archiveRpc,
  };
}

module.exports = { createWsTransport, wsAvailable };
