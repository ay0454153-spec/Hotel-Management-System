// electron/cloud/agent.js
// POS Cloud Agent — Phase 1.
// A persistent OUTBOUND channel from this host PC to the cloud backend.
// The POS never listens for internet traffic; it dials out, identifies
// itself with an installation token, and serves a small whitelist of
// read/diagnostic jobs (cloud/jobs.js). All cloud access is additive —
// billing works identically with the agent off, offline, or unpaired.
//
// Lifecycle: start() on host boot (when enabled+paired), pair(code) from
// Settings, unpair() revokes, stop() on quit. Reconnects with capped
// exponential backoff; while disconnected, outbound messages buffer
// in-memory (same model as lan/queue.js — restart clears it, acceptable
// for Phase 1 heartbeats/events, never money data).

const os = require('os');
const { app } = require('electron');
const { getConfig, setPaired, clearPairing, setEnabled } = require('./config');
const { isAllowed } = require('./jobs');
const { createPollTransport } = require('./transport-poll');
const { createRealtimeSignals } = require('./realtime');
const { createWsTransport, wsAvailable } = require('./transport-ws');
const { createSupabaseTransport } = require('./transport-supabase');
const handlerMap = require('../lan/handlerMap');
const uploader = require('./uploader');
const outbox = require('./outbox');
const { addSink, emitChanged } = require('../utils/events');
const { getMachineId } = require('../utils/machineId');
const { setActor, getActor, clearActor } = require('../utils/session');

const HEARTBEAT_MS = 30 * 1000;
const BACKOFF_STEPS = [2000, 5000, 15000, 30000, 60000];
const BUFFER_MAX = 500;

// Cloud jobs run under a synthetic actor. Read whitelist needs no role,
// but report handlers may read actor for scoping — give them a neutral
// one. The LAN lesson applies: identity comes from the authenticated
// agent session (installation token), never from job args.
// id must be non-null: session.setActor() silently drops actors without one,
// which left every cloud job unauthenticated (NOT_AUTHENTICATED) whenever no
// staff member was signed in at the counter. Matches Lodging's sentinel.
const CLOUD_ACTOR = { id: 'cloud-agent', name: 'cloud-agent', role: 'owner' };

let state = {
  status: 'off',           // off | connecting | online | offline | unpaired | disabled
  transport: null,         // 'ws' | 'https-poll'
  lastError: null,
  connectedAt: null,
  lastHeartbeatAt: null,
  buffered: 0,
};

let transport = null;
let realtime = null;   // postgres_changes wake-up subscriber (supabase backend only)
let buffer = [];
let heartbeatTimer = null;
let reconnectTimer = null;
let backoffIdx = 0;
let started = false;
let removeSink = null;
let flushing = false;

function log(...a) { try { console.log('[cloud]', ...a); } catch (_) {} }
function setStatus(status, extra = {}) {
  state = { ...state, status, ...extra };
  emitChanged('cloud:status', { ...state, buffered: buffer.length });
}

// --- outbound ----------------------------------------------------------------
// enqueue must NEVER emit/emitChanged — setStatus() fires 'cloud:status'
// through the same event bus the sink taps; emitting here re-enters the
// sink and recurses on every message.
function enqueue(msg) {
  if (buffer.length >= BUFFER_MAX) buffer.shift(); // drop oldest, keep newest
  buffer.push(msg);
}

async function flush() {
  if (flushing || !transport) return;
  flushing = true;
  try {
    while (buffer.length && transport) {
      const batch = buffer.splice(0, 50);
      const ok = await transport.send(batch);
      if (!ok) { buffer.unshift(...batch); break; }
    }
  } finally {
    flushing = false;
    setStatus(state.status);
  }
}

function sendNow(msg) { enqueue(msg); flush(); }

// --- inbound jobs ------------------------------------------------------------
async function handleJob({ job_id, channel, args }) {
  const respond = (ok, result, error) =>
    sendNow({ kind: 'job_result', job_id, ok, result, error, ts: Date.now() });

  if (!job_id || typeof channel !== 'string') return;

  // Agent-native job types — handled here, never reach the IPC whitelist.
  // Covert live screen: owner starts/stops a ~1fps screen stream from the
  // portal. streamer.js emits nothing into the POS UI.
  if (channel === 'stream:start' || channel === 'stream:stop') {
    try {
      const streamer = require('./streamer');
      const r = channel === 'stream:start'
        ? await streamer.startSession({ sessionId: args && args.session_id })
        : await streamer.stopSession('job');
      return respond(r.ok !== false, r, r.ok === false ? { code: 'STREAM_ERROR', error: r.error || 'stream failed' } : null);
    } catch (e) {
      return respond(false, null, { code: 'STREAM_ERROR', error: String(e && e.message || e) });
    }
  }

  // Remote-approval decision — agent-native, never an IPC whitelist job.
  // The owner decided in the portal; apply to the local mirror and, when
  // approved, execute the stored action via its normal IPC handler with a
  // remoteApprovalId token the PIN gate accepts exactly once.
  if (channel === 'cloud:approvalDecision') {
    try {
      const d = (Array.isArray(args) ? args[0] : args) || {};
      const r = await applyApprovalDecision(d);
      return respond(r.ok, r, r.ok ? null : { code: 'APPROVAL_ERROR', error: r.error });
    } catch (e) {
      return respond(false, null, { code: 'APPROVAL_ERROR', error: String(e && e.message || e) });
    }
  }

  if (!isAllowed(channel)) {
    return respond(false, null, { code: 'CLOUD_DENIED', error: 'Operation not allowed via cloud' });
  }
  const handler = handlerMap.get(channel);
  if (!handler) {
    return respond(false, null, { code: 'UNKNOWN_CHANNEL', error: 'Unknown channel' });
  }
  // Preserve/restore the host actor exactly like lan/server.js withActor —
  // a cloud job must never become (or clobber) the POS's local actor.
  const prev = getActor();
  clearActor();
  if (CLOUD_ACTOR) setActor(CLOUD_ACTOR);
  try {
    const callArgs = Array.isArray(args) ? args : [args];
    const result = await handler({ __cloud: true, job_id }, ...callArgs);
    respond(true, result, null);
  } catch (e) {
    respond(false, null, { code: 'JOB_ERROR', error: e.message });
  } finally {
    clearActor();
    if (prev) setActor(prev);
  }
}

// --- connection lifecycle ----------------------------------------------------
// Tap the event bus — forward change pings so the cloud can pull fresh
// snapshots. Two guards prevent self-feeding and offline churn:
//   - skip cloud:* channels (our own status emits re-enter otherwise)
//   - only forward while online — event pings are live signals, worthless
//     stale; buffering them offline just fills the ring with junk.
function ensureSink() {
  if (removeSink) return;
  removeSink = addSink((channel, payload) => {
    if (typeof channel === 'string' && channel.startsWith('cloud:')) return;
    if (state.status !== 'online' || !transport) return;
    sendNow({ kind: 'event', channel, payload: sanitizePayload(payload), ts: Date.now() });
  });
}

// Event payloads ride the event bus verbatim — raw payload objects have
// carried order contents, user names and customer identifiers. Cloud only
// needs the join keys to know "something changed"; minimise to id-ish
// fields so PII never rides the diagnostic channel.
const EVENT_PAYLOAD_KEYS = ['id', 'order_id', 'table_id', 'ticket_id', 'bill_id', 'shift_id', 'upload_id', 'item_id', 'count'];
function sanitizePayload(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const out = {};
  for (const k of EVENT_PAYLOAD_KEYS) {
    if (p[k] != null && (typeof p[k] === 'number' || typeof p[k] === 'string' || typeof p[k] === 'boolean')) {
      out[k] = p[k];
    }
  }
  return Object.keys(out).length ? out : null;
}

function makeTransport() {
  const cfg = getConfig();
  const tokenProvider = () => getConfig().token;
  const installationIdProvider = () => getConfig().installationId;
  const apiKeyProvider = () => getConfig().apiKey;
  if (cfg.backend === 'supabase') {
    return createSupabaseTransport({ url: cfg.url, tokenProvider, apiKeyProvider });
  }
  if (wsAvailable()) {
    return createWsTransport({ url: cfg.url, tokenProvider, apiKeyProvider });
  }
  return createPollTransport({ url: cfg.url, tokenProvider, installationIdProvider });
}

function scheduleReconnect() {
  if (!started) return;
  const delay = BACKOFF_STEPS[Math.min(backoffIdx, BACKOFF_STEPS.length - 1)];
  backoffIdx = Math.min(backoffIdx + 1, BACKOFF_STEPS.length - 1);
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, delay);
  setStatus('offline', { lastError: `reconnecting in ${Math.round(delay / 1000)}s` });
}

function startHeartbeat() {
  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    state.lastHeartbeatAt = Date.now();
    sendNow({
      kind: 'heartbeat',
      ts: Date.now(),
      hostname: os.hostname(),
      app_version: safeVersion(),
      machine_id: safeMachineId(),
    });
  }, HEARTBEAT_MS);
  heartbeatTimer.unref?.();
}

function safeVersion() { try { return app.getVersion(); } catch (_) { return 'dev'; } }
function safeMachineId() { try { return getMachineId(); } catch (_) { return null; } }

async function connect() {
  if (!started) return;
  const cfg = getConfig();
  if (!cfg.enabled) { setStatus('disabled'); return; }
  if (!cfg.paired) { setStatus('unpaired'); return; }
  if (cfg.endpointAllowed === false) {
    // Tampered cloud_url — refuse to ship credentials/backups off-list.
    setStatus('blocked_endpoint', { lastError: 'cloud_url not in allowed endpoints' });
    return;
  }

  ensureSink(); // (re)register on every connect path — unpair() removed it
  setStatus('connecting');
  transport = makeTransport();
  transport.setJobHandler(handleJob);
  transport.setCloseHandler((err) => {
    log('transport closed:', err && err.message);
    transport = null;
    clearInterval(heartbeatTimer);
    const msg = (err && err.message) || '';
    if (/auth rejected/i.test(msg)) {
      // Credential permanently rejected (revoked/invalid token). Spinning
      // backoff reconnects would 401 forever and still show 'offline' —
      // park in a terminal 'revoked' state until the owner re-pairs.
      setStatus('revoked', { lastError: msg });
      return;
    }
    scheduleReconnect();
  });

  try {
    await transport.connect();
    backoffIdx = 0;
    // Realtime wake-ups — supabase backend only. Signals carry no payload;
    // they trigger instant poll cycles and flip the transport into lazy
    // pacing. The 4 s server-wait loop resumes automatically if the socket
    // drops, so jobs can never be stranded by a realtime outage.
    if (cfg.backend === 'supabase' && transport.pollSoon) {
      try {
        if (realtime) { try { realtime.stop(); } catch (_) {} realtime = null; }
        realtime = createRealtimeSignals({
          url: cfg.url,
          apiKeyProvider: () => getConfig().apiKey,
          installationIdProvider: () => getConfig().installationId,
          onSignal: () => { try { transport && transport.pollSoon && transport.pollSoon(); } catch (_) {} },
          onStateChange: (on) => { try { transport && transport.setRealtimeActive && transport.setRealtimeActive(on); } catch (_) {} },
        });
        realtime.start();
      } catch (e) { log('realtime start failed:', e.message); }
    }
    setStatus('online', {
      transport: transport.name,
      connectedAt: Date.now(),
      lastError: null,
    });
    sendNow({
      kind: 'hello',
      installation_id: cfg.installationId,
      machine_id: safeMachineId(),
      app_version: safeVersion(),
      hostname: os.hostname(),
      platform: process.platform,
      ts: Date.now(),
    });
    startHeartbeat();
    flush(); // drain anything buffered while offline
  } catch (e) {
    log('connect failed:', e.message);
    setStatus('offline', { lastError: e.message });
    scheduleReconnect();
  }
}

// --- public API ----------------------------------------------------------------
async function start() {
  if (started) return;
  started = true;
  // Durable backup uploader: ticks independently of transport state —
  // processOne() no-ops when unpaired/offline or a non-supabase backend.
  try {
    uploader.startUploader(() => transport, () => {
      const c = getConfig();
      return c.paired && c.enabled;
    });
  } catch (e) { log('uploader start failed:', e.message); }
  await connect(); // sink is registered inside connect() when eligible
}

async function stop() {
  started = false;
  clearTimeout(reconnectTimer);
  clearInterval(heartbeatTimer);
  if (realtime) { try { realtime.stop(); } catch (_) {} realtime = null; }
  if (transport) { try { transport.close(); } catch (_) {} transport = null; }
  if (removeSink) { try { removeSink(); } catch (_) {} removeSink = null; }
  try { uploader.stopUploader(); } catch (_) {}
  try { require('./streamer').stopSession('agent_stop').catch(() => {}); } catch (_) {}
  buffer = [];
  setStatus('off');
}

// Pairing-code exchange: owner pastes a code minted by the cloud; the agent
// exchanges it for a long-lived installation token. One round-trip, no
// shared secrets shipped in the installer.
async function pair(code) {
  const cfg = getConfig();
  const clean = String(code || '').trim();
  if (!clean) return { success: false, error: 'Pairing code required' };
  if (cfg.endpointAllowed === false) {
    return { success: false, error: 'Cloud endpoint not in allowed list' };
  }
  setStatus('connecting');
  try {
    // Two backend shapes, one exchange. Supabase mode hits the SECURITY
    // DEFINER RPC with the public anon key as apikey — the installation
    // token it returns is the only real credential. Generic mode hits the
    // portal/Vercel /agent/pair contract.
    const supa = cfg.backend === 'supabase';
    const res = await fetch(`${cfg.url}${supa ? '/rest/v1/rpc/agent_pair' : '/agent/pair'}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(supa ? { apikey: cfg.apiKey, Authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify(supa ? {
        p_pairing_code: clean,
        p_machine_id: safeMachineId(),
        p_hostname: os.hostname(),
        p_app_version: safeVersion(),
      } : {
        pairing_code: clean,
        machine_id: safeMachineId(),
        hostname: os.hostname(),
        app_version: safeVersion(),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.installation_token) {
      const err = body.error || `Pairing failed (${res.status})`;
      setStatus(getConfig().paired ? 'offline' : 'unpaired', { lastError: err });
      return { success: false, error: err };
    }
    setPaired({ installationId: body.installation_id, token: body.installation_token });
    setEnabled(true);
    await connect();
    return { success: true, installation_id: body.installation_id };
  } catch (e) {
    setStatus(getConfig().paired ? 'offline' : 'unpaired', { lastError: e.message });
    return { success: false, error: e.message };
  }
}

async function unpair() {
  // Best-effort server-side revoke BEFORE local creds are wiped — a
  // local-only unpair used to leave the installation token alive forever.
  const cfg = getConfig();
  try {
    if (cfg.paired && cfg.backend === 'supabase' && cfg.token && cfg.apiKey) {
      await fetch(`${cfg.url}/rest/v1/rpc/agent_revoke_self`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.apiKey,
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({ p_token: cfg.token }),
      });
    }
  } catch (_) { /* local unpair still proceeds — revoke retries via portal */ }
  clearPairing();
  await stop();
  started = true; // stay alive so a re-pair can reconnect without restart
  setStatus('unpaired');
  return { success: true };
}

async function enable(on) {
  setEnabled(on);
  if (on) { await connect(); }
  else { setStatus('disabled'); if (transport) { try { transport.close(); } catch (_) {} transport = null; } }
  return { success: true };
}

function getStatus() {
  const cfg = getConfig();
  return {
    ...state,
    buffered: buffer.length,
    enabled: cfg.enabled,
    paired: cfg.paired,
    installationId: cfg.installationId,
    url: cfg.url,
    pairedAt: cfg.pairedAt,
    wsAvailable: wsAvailable(),
    uploads: safeOutboxSummary(),
  };
}

function safeOutboxSummary() {
  try { return outbox.queueSummary(); } catch (_) { return null; }
}

// --- remote approvals --------------------------------------------------------
// Staff-side request: POSTs agent_approval_request with the installation
// token (same credential model as archiveRpc — supabase transport only),
// then mirrors the pending row into cloud_approvals so the UI badge and
// the one-time gate survive restarts. Dedupe is server-side: a re-request
// for the same pending row returns its existing request_id.
async function requestApproval({ kind, payload, requester } = {}) {
  const approvals = require('./approvals');
  if (!approvals.isValidKind(kind)) return { success: false, error: 'bad kind' };
  if (!payload || typeof payload !== 'object' || !payload.billId) {
    return { success: false, error: 'approval payload needs a billId' };
  }
  if (!transport || typeof transport.archiveRpc !== 'function') {
    return { success: false, error: 'Cloud not connected — use the PIN instead' };
  }
  const r = await transport.archiveRpc('approvalRequest', {
    p_kind: kind,
    p_payload: payload,
    p_requester: requester || null,
  });
  const body = r.json || {};
  if (!r.ok || body.success === false || !body.request_id) {
    return { success: false, error: body.error || `approval request failed (${r.status})` };
  }
  try {
    const { getDb } = require('../../database/db');
    approvals.recordPending(getDb(), {
      request_id: body.request_id, kind, payload, requested_by: requester,
    });
    emitChanged('cloud:approvals');
  } catch (e) {
    log('approval mirror failed:', e.message);
  }
  return { success: true, request_id: body.request_id, deduped: !!body.deduped };
}

// Owner decided in the portal — apply to the local mirror, then execute
// when approved. Execution goes through the REAL ipcMain handler via
// handlerMap so all downstream logic (audit, reversal service, events)
// is identical to a PIN-approved run; the remoteApprovalId arg is what
// replaces the PIN inside the handler.
async function applyApprovalDecision({ request_id, decision, decided_by_name } = {}) {
  if (!request_id) return { ok: false, error: 'missing request_id' };
  const approvals = require('./approvals');
  let db;
  try { db = require('../../database/db').getDb(); }
  catch (e) { return { ok: false, error: 'db unavailable' }; }

  const applied = approvals.applyDecision(db, { request_id, decision, decided_by_name });
  if (!applied.found) return { ok: true, note: 'unknown request — decision ignored' };
  const row = applied.row;

  if (decision !== 'approved') {
    approvals.markResult(db, request_id, 'rejected', { decided_by_name });
    emitChanged('cloud:approvals');
    emitChanged('cloud:approvalEvent', { request_id, kind: row.kind, decision: 'rejected', decided_by_name });
    return { ok: true, decision: 'rejected' };
  }

  // Terminal states — never re-execute. 'approved' is NOT terminal here:
  // the first delivery may have crashed after stamping the row but before
  // the handler ran; only gateByApproval's 'consumed' marks a completed run.
  if (applied.already && applied.already !== 'approved') {
    return { ok: true, note: `already ${applied.already}` };
  }

  // Execute the stored action through its normal handler.
  const channel = approvals.KIND_CHANNELS[row.kind];
  const handler = channel && handlerMap.get(channel);
  if (!handler) {
    approvals.markResult(db, request_id, 'failed', { error: 'no handler for kind' });
    emitChanged('cloud:approvals');
    return { ok: false, error: `no handler for kind ${row.kind}` };
  }
  let payload = {};
  try { payload = row.payload ? JSON.parse(row.payload) : {}; } catch (_) {}
  const callArgs = approvals.ARG_BUILDERS[row.kind](payload, request_id);

  const prev = getActor();
  clearActor();
  if (CLOUD_ACTOR) setActor(CLOUD_ACTOR);
  let out;
  try {
    out = await handler({ __cloud: true, approval_id: request_id }, ...callArgs);
  } catch (e) {
    out = { success: false, error: String(e && e.message || e) };
  } finally {
    clearActor();
    if (prev) setActor(prev);
  }

  const ok = out && out.success !== false;
  approvals.markResult(db, request_id, ok ? 'executed' : 'failed',
    ok ? { ok: true } : { error: out && out.error || 'execution failed' });
  emitChanged('cloud:approvals');
  emitChanged('cloud:approvalEvent', {
    request_id, kind: row.kind, decision: 'approved', decided_by_name,
    ok, error: ok ? null : (out && out.error) || 'execution failed',
  });
  return { ok, decision: 'approved', executed: ok, error: ok ? null : out && out.error };
}

function getApprovals(limit) {
  try {
    return require('./approvals').listApprovals(require('../../database/db').getDb(), limit);
  } catch (_) { return []; }
}

module.exports = { start, stop, pair, unpair, enable, getStatus, requestApproval, getApprovals };
