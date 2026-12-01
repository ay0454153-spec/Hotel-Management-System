// electron/cloud/transport-supabase.js
// Supabase transport — the POS agent talks directly to PostgREST RPC
// functions (agent_pair/agent_poll/agent_push from 001_agent_foundation.sql).
// No website/Vercel dependency. Zero new npm packages — plain fetch.
//
// Protocol:
//   POST {url}/rest/v1/rpc/agent_poll {p_token, p_wait_ms} -> {jobs:[...]}
//   POST {url}/rest/v1/rpc/agent_push {p_token, p_messages} -> {success:true}
// Headers: apikey + Authorization carry the project's ANON key (public by
// design); the actual agent credential is p_token — a SECURITY DEFINER
// function validates its hash server-side. PostgREST would reject the
// installation token as Bearer anyway since it isn't a JWT.
//
// Poll cadence: the SQL function internally waits up to ~4 s for pending
// jobs, then returns — so the agent short-polls instead of long-polling.
// Command latency ≤ ~4 s, no 25 s held connections on free tier.

const RPC = {
  poll: '/rest/v1/rpc/agent_poll',
  push: '/rest/v1/rpc/agent_push',
  archiveBegin: '/rest/v1/rpc/agent_archive_begin',
  archiveChunk: '/rest/v1/rpc/agent_archive_chunk',
  archiveCommit: '/rest/v1/rpc/agent_archive_commit',
  archiveStatus: '/rest/v1/rpc/agent_archive_status',
  framePush: '/rest/v1/rpc/agent_frame_push',
  approvalRequest: '/rest/v1/rpc/agent_approval_request',
};

const POLL_WAIT_MS = 4000; // must match the function's internal cap

function createSupabaseTransport({ url, tokenProvider, apiKeyProvider }) {
  let closed = false;
  let polling = false;
  let onJob = null;
  let onClose = null;
  // Realtime-aware pacing. With live postgres_changes signals the agent no
  // longer needs the server-side 4 s hold: polls become instant round-trips
  // fired on wake-up pings, with a slow safety cycle underneath. Without
  // realtime the classic tight loop runs unchanged. inFlight serializes
  // polls — concurrent agent_poll calls could both read the same pending
  // job before either marks it delivered (the RPC is not atomic-claim).
  let rtActive = false;
  let inFlight = false;
  let dirty = false;
  let idleTimer = null;
  let idleResolve = null;
  const RT_IDLE_MS = 45000; // fallback cycle when realtime drives the wakeups

  const headers = () => ({
    'Content-Type': 'application/json',
    apikey: apiKeyProvider(),
    Authorization: `Bearer ${apiKeyProvider()}`,
  });

  async function rpc(path, body) {
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, json };
  }

  async function send(messages) {
    const list = Array.isArray(messages) ? messages : [messages];
    if (!list.length) return false;
    try {
      const r = await rpc(RPC.push, { p_token: tokenProvider(), p_messages: list });
      if (r.status === 401 || r.status === 403 || (r.json && r.json.code === '28000')) {
        onClose && onClose(new Error('auth rejected'));
        return false;
      }
      return r.ok && !(r.json && r.json.success === false);
    } catch (_) {
      return false;
    }
  }

  async function pollOnce() {
    if (inFlight) { dirty = true; return true; }
    inFlight = true;
    try {
      do {
        dirty = false;
        const r = await rpc(RPC.poll, {
          p_token: tokenProvider(),
          // Realtime-connected: instant round-trip, the wake-up ping decides
          // WHEN. Fallback mode: server holds up to 4 s re-checking itself.
          p_wait_ms: rtActive ? 0 : POLL_WAIT_MS,
        });
        if (closed) return false;
        if (r.status === 401 || r.status === 403 || (r.json && r.json.code === '28000')) {
          polling = false;
          onClose && onClose(new Error(`auth rejected: ${r.status}`));
          return false;
        }
        if (!r.ok) {
          polling = false;
          onClose && onClose(new Error(`poll failed: ${r.status}`));
          return false;
        }
        const jobs = (r.json && r.json.jobs) || [];
        for (const job of jobs) {
          try { onJob && onJob(job); } catch (_) {}
        }
        // dirty = a wake-up arrived mid-poll; re-poll immediately so a job
        // inserted during this round-trip isn't left for the idle timer.
      } while (dirty && !closed);
      return !closed;
    } catch (err) {
      if (!closed) { polling = false; onClose && onClose(err); }
      return false;
    } finally {
      inFlight = false;
    }
  }

  async function pollLoop() {
    polling = true;
    while (!closed) {
      const alive = await pollOnce();
      if (closed) return;
      if (!alive || !polling) return; // closed/auth-dead — agent reconnects fresh
      if (rtActive) {
        // Realtime drives wake-ups; sleep the fallback cycle but wake
        // instantly on a signal (pollSoon) or mode flip.
        await new Promise((res) => {
          idleResolve = res;
          idleTimer = setTimeout(() => { idleResolve = null; res(); }, RT_IDLE_MS);
          idleTimer.unref?.();
        });
        clearTimeout(idleTimer);
        idleResolve = null;
      }
      // fallback mode: loop straight back — the server already held the
      // previous request up to 4 s, so the cadence is bounded server-side.
    }
  }

  // Realtime wake-up: interrupt the idle sleep so the next poll cycle fires
  // now. Mid-poll signals are absorbed by the dirty flag inside pollOnce.
  function pollSoon() {
    if (idleResolve) { try { idleResolve(); } catch (_) {} }
    else dirty = true;
  }

  // Flip pacing modes live. Realtime up → instant polls + lazy fallback;
  // realtime down → classic tight server-wait loop. Wakes the idle sleep
  // either way so the new mode applies immediately.
  function setRealtimeActive(on) {
    rtActive = !!on;
    if (idleResolve) { try { idleResolve(); } catch (_) {} }
  }

  // Archive upload RPCs (agent_archive_* from supabase migration 005).
  // Same credential model as send/poll: anon-key headers + p_token arg.
  // Returns {ok, status, json, authRejected} — caller maps failures to the
  // durable outbox, which owns retry/backoff policy.
  async function archiveRpc(name, body = {}) {
    const path = RPC[name];
    if (!path) return { ok: false, status: 0, json: { error: 'unknown_rpc' } };
    try {
      const r = await rpc(path, { p_token: tokenProvider(), ...body });
      const authRejected = r.status === 401 || r.status === 403
        || (r.json && r.json.code === '28000');
      return { ok: r.ok && !authRejected, status: r.status, json: r.json, authRejected };
    } catch (e) {
      return { ok: false, status: 0, json: { error: e.message }, authRejected: false };
    }
  }

  return {
    name: 'supabase',
    connect() {
      closed = false;
      if (!polling) pollLoop().catch(() => {});
      return Promise.resolve();
    },
    send,
    archiveRpc,
    pollSoon,
    setRealtimeActive,
    setJobHandler(fn) { onJob = fn; },
    setCloseHandler(fn) { onClose = fn; },
    close() {
      closed = true;
      if (idleResolve) { try { idleResolve(); } catch (_) {} }
    },
  };
}

module.exports = { createSupabaseTransport };
