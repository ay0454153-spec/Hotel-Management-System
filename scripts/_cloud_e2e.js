// scripts/_cloud_e2e.js
// End-to-end smoke test for the POS cloud agent <-> Supabase contract.
// Requires 001_agent_foundation.sql applied in the Supabase SQL Editor.
// Usage: node scripts/_cloud_e2e.js [pairing_code]
//
// Covers the FULL agent loop without Electron:
//   pair -> hello+heartbeat push -> event push -> poll (empty)
//   -> seed job via service_role -> poll receives job -> job_result push
//   -> verify job marked done via service_role.
// Uses the anon key for the agent side (same headers the agent sends) and
// service_role ONLY for seeding/verification — matching production roles.

const SUPABASE_URL = process.env.HBD_CLOUD_URL || 'https://ysiqebkcgadadzdtgynz.supabase.co';
const ANON = 'sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt';
// Service role is a SECRET — never commit it. Resolved from HBD_SERVICE_KEY
// or gitignored supabase/.env.local (SUPABASE_SERVICE_ROLE_JWT).
const SERVICE = process.env.HBD_SERVICE_KEY || (() => {
  try {
    const fs = require('fs'), path = require('path');
    const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
    const m = env.match(/^\s*SUPABASE_SERVICE_ROLE_JWT\s*=\s*(.+)\s*$/m);
    if (m) return m[1].trim();
  } catch (_) { /* no .env.local */ }
  return null;
})();
if (!SERVICE) {
  console.error('No service key: set HBD_SERVICE_KEY or SUPABASE_SERVICE_ROLE_JWT in supabase/.env.local');
  process.exit(1);
}
const CODE = process.argv[2] || `HBD-E2E-${Date.now().toString(36).toUpperCase()}`;

let pass = 0, fail = 0;
function check(name, ok, detail) {
  const tag = ok ? 'PASS' : 'FAIL';
  if (ok) pass++; else fail++;
  console.log(`${tag}  ${name}${detail ? ' — ' + detail : ''}`);
}

const headers = (key) => ({
  'Content-Type': 'application/json',
  apikey: key,
  Authorization: `Bearer ${key}`,
});

async function rpc(key, fn, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: headers(key), body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function run() {
  console.log(`endpoint: ${SUPABASE_URL}  code: ${CODE}`);

  // 0. Mint a fresh pairing code (service_role only — same channel the
  //    portal will use later; pairing codes are single-use so each run
  //    needs a new one).
  const mint = await fetch(`${SUPABASE_URL}/rest/v1/pairing_codes`, {
    method: 'POST',
    headers: { ...headers(SERVICE), Prefer: 'return=minimal' },
    body: JSON.stringify({ code: CODE, expires_at: new Date(Date.now() + 3600e3).toISOString() }),
  });
  check('service_role mints pairing code', mint.ok, `status=${mint.status}`);

  // 1. Pair
  const pair = await rpc(ANON, 'agent_pair', {
    p_pairing_code: CODE, p_machine_id: 'e2e-test', p_hostname: 'test-pc', p_app_version: '0.0.0-test',
  });
  check('agent_pair returns token', pair.status === 200 && pair.body && pair.body.success === true,
    `status=${pair.status} body=${JSON.stringify(pair.body).slice(0, 160)}`);
  if (!pair.body || !pair.body.installation_token) {
    console.log('aborting — no installation token'); process.exit(1);
  }
  const token = pair.body.installation_token;
  const iid = pair.body.installation_id;
  check('token format hbd_inst_*', /^hbd_inst_[0-9a-f]{48}$/.test(token));

  // 2. Push hello + heartbeat + event (agent message batch)
  const push1 = await rpc(ANON, 'agent_push', {
    p_token: token,
    p_messages: [
      { kind: 'hello', installation_id: iid, machine_id: 'e2e-test', hostname: 'test-pc', app_version: '0.0.0-test', platform: 'win32', ts: Date.now() },
      { kind: 'heartbeat', ts: Date.now(), hostname: 'test-pc', app_version: '0.0.0-test' },
      { kind: 'event', channel: 'billing:test', payload: { n: 1 }, ts: Date.now() },
    ],
  });
  check('agent_push accepts batch', push1.status === 200 && push1.body && push1.body.success === true,
    `status=${push1.status} body=${JSON.stringify(push1.body).slice(0, 160)}`);

  // 3. Poll — expect empty jobs (fast path; function waits up to 4s)
  const t0 = Date.now();
  const poll1 = await rpc(ANON, 'agent_poll', { p_token: token, p_wait_ms: 4000 });
  check('agent_poll returns jobs:[]', poll1.status === 200 && poll1.body && Array.isArray(poll1.body.jobs),
    `status=${poll1.status} wait=${Date.now() - t0}ms`);

  // 4. Seed a job as the portal would (service_role), then poll for it
  const seed = await fetch(`${SUPABASE_URL}/rest/v1/agent_jobs`, {
    method: 'POST',
    headers: { ...headers(SERVICE), Prefer: 'return=representation' },
    body: JSON.stringify({ installation_id: iid, channel: 'reports:dashboard', args: [] }),
  });
  const seedBody = await seed.json().catch(() => null);
  const jobId = Array.isArray(seedBody) && seedBody[0] ? seedBody[0].job_id : null;
  check('service_role seeds agent_job', seed.ok && jobId != null, `status=${seed.status}`);

  const poll2 = await rpc(ANON, 'agent_poll', { p_token: token, p_wait_ms: 4000 });
  const got = poll2.body && poll2.body.jobs && poll2.body.jobs.find(j => j.job_id === jobId);
  check('agent_poll delivers seeded job', !!got, got ? `job_id=${jobId} channel=${got.channel}` : JSON.stringify(poll2.body).slice(0, 160));

  // 5. Push job_result -> job becomes done
  const push2 = await rpc(ANON, 'agent_push', {
    p_token: token,
    p_messages: [{ kind: 'job_result', job_id: jobId, ok: true, result: { todaySales: 12345 }, ts: Date.now() }],
  });
  check('agent_push accepts job_result', push2.status === 200 && push2.body && push2.body.success === true);

  const jobCheck = await fetch(`${SUPABASE_URL}/rest/v1/agent_jobs?job_id=eq.${jobId}&select=status,result`, {
    headers: headers(SERVICE),
  });
  const jobRows = await jobCheck.json().catch(() => []);
  const job = jobRows[0] || {};
  check('job marked done with result', job.status === 'done' && job.result && job.result.todaySales === 12345,
    `status=${job.status} result=${JSON.stringify(job.result)}`);

  // 6. Negative: bad token must be rejected everywhere. PostgREST maps
  // errcode 28000 -> 403; transport-supabase treats 401/403/28000 as
  // auth-revoked either way. Assert 4xx AND no data leaked.
  const rejected = (r) => r.status >= 400 && r.status < 500;
  const badPoll = await rpc(ANON, 'agent_poll', { p_token: 'hbd_inst_deadbeef', p_wait_ms: 0 });
  check('bad token rejected by agent_poll', rejected(badPoll) && !badPoll.body?.jobs?.length,
    `status=${badPoll.status}`);
  const badPush = await rpc(ANON, 'agent_push', { p_token: 'hbd_inst_deadbeef', p_messages: [{ kind: 'heartbeat' }] });
  check('bad token rejected by agent_push', rejected(badPush) && badPush.body?.success !== true,
    `status=${badPush.status}`);

  // 7. RLS: anon must NOT read tables directly
  const rls = await fetch(`${SUPABASE_URL}/rest/v1/installations?select=installation_id&limit=1`, { headers: headers(ANON) });
  const rlsBody = await rls.json().catch(() => []);
  check('RLS blocks direct table read', rls.status === 401 || (Array.isArray(rlsBody) && rlsBody.length === 0),
    `status=${rls.status} rows=${Array.isArray(rlsBody) ? rlsBody.length : '?'}`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

run().catch(e => { console.error('FATAL', e); process.exit(1); });
