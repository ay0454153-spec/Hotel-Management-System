// electron/cloud/transport-poll.js
// HTTPS long-poll transport — the zero-dependency fallback that works
// against any plain HTTPS endpoint today (Vercel/Supabase edge functions).
// Protocol:
//   GET  /agent/poll?installation_id=..&wait_ms=25000  -> {jobs:[...]} | 204
//   POST /agent/push                                   {installation_id, messages:[...]}
//     messages are {kind:'hello'|'heartbeat'|'event'|'job_result', ...}
// Auth: Authorization: Bearer <installation_token> on every request.
// Long-poll holds the GET ~25s server-side; agent reconnects immediately on
// return so the command loop is effectively persistent.

function createPollTransport({ url, tokenProvider, installationIdProvider }) {
  let closed = false;
  let pollAbort = null;
  let onJob = null;   // ({job_id, channel, args}) => void
  let onClose = null; // (err) => void — signals transport loss so agent can backoff

  const headers = () => {
    const t = tokenProvider();
    return {
      'Content-Type': 'application/json',
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
    };
  };

  async function send(messages) {
    const list = Array.isArray(messages) ? messages : [messages];
    if (!list.length) return;
    try {
      const res = await fetch(`${url}/agent/push`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          installation_id: installationIdProvider ? installationIdProvider() : null,
          messages: list,
        }),
      });
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  async function pollLoop() {
    while (!closed) {
      try {
        pollAbort = new AbortController();
        const iid = installationIdProvider ? installationIdProvider() : null;
        const qs = `wait_ms=25000${iid ? `&installation_id=${encodeURIComponent(iid)}` : ''}`;
        const res = await fetch(`${url}/agent/poll?${qs}`, {
          headers: headers(),
          signal: pollAbort.signal,
        });
        if (closed) return;
        if (res.status === 401 || res.status === 403) {
          onClose && onClose(new Error(`auth rejected: ${res.status}`));
          return;
        }
        if (!res.ok) {
          onClose && onClose(new Error(`poll failed: ${res.status}`));
          return;
        }
        const body = await res.json().catch(() => null);
        const jobs = body?.jobs || [];
        for (const job of jobs) {
          try { onJob && onJob(job); } catch (_) {}
        }
        // Loop immediately — server held the request ~wait_ms already.
      } catch (err) {
        if (closed) return;
        onClose && onClose(err);
        return;
      }
    }
  }

  return {
    name: 'https-poll',
    connect() {
      closed = false;
      pollLoop();
      return Promise.resolve();
    },
    send,
    setJobHandler(fn) { onJob = fn; },
    setCloseHandler(fn) { onClose = fn; },
    close() {
      closed = true;
      try { pollAbort && pollAbort.abort(); } catch (_) {}
    },
  };
}

module.exports = { createPollTransport };
