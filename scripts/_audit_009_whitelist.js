// scripts/_audit_009_whitelist.js — verify 009 applied: enqueue a job on a
// channel that only exists in 009's enlarged whitelist ('expenses:getAll').
// Owner JWT via password grant; job itself is read-only diagnostics.
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const U = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const INST = '4bbcdb8a-5eaa-4505-ab0e-0d4efc7f97c7';

(async () => {
  const login = await fetch(`${U}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'sarovar@hotelbardost.com', password: 'Sarovar#2026' }),
  });
  const tok = await login.json();
  if (!tok.access_token) { console.error('LOGIN FAILED:', JSON.stringify(tok).slice(0, 200)); process.exit(1); }
  console.log('owner login: OK');

  const H = { apikey: KEY, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' };
  // 009-only channel — rejected by the old 16-channel whitelist if 009 missing
  const r = await fetch(`${U}/rest/v1/rpc/portal_enqueue_job`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ p_installation_id: INST, p_channel: 'expenses:getAll', p_args: [] }),
  });
  const body = await r.text();
  console.log(`enqueue expenses:getAll → ${r.status}: ${body.slice(0, 200)}`);
  if (!r.ok) return;

  // end-to-end: did the agent pick it up and answer?
  for (let i = 0; i < 8; i++) {
    await new Promise(s => setTimeout(s, 3000));
    const g = await fetch(`${U}/rest/v1/rpc/portal_get_job`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ p_job_id: Number(body) }),
    });
    const job = await g.json().catch(() => null);
    const j = Array.isArray(job) ? job[0] : job;
    if (j && (j.status === 'done' || j.status === 'error')) {
      console.log(`job ${body} → ${j.status}`);
      console.log(JSON.stringify(j.result || j.error).slice(0, 400));
      return;
    }
    console.log(`poll ${i + 1}: ${j ? j.status : '?'}`);
  }
  console.log('job still pending — agent may not be polling');
})().catch(e => console.error('ERR', e.message));
