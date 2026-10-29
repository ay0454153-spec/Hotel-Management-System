// scripts/_fix_poll_timeout.js — re-assert statement_timeout on agent_poll
// (005's CREATE OR REPLACE silently reset 003's ALTER). Idempotent.
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const { Client } = require('pg');

// db.<ref> is IPv6-only (unreachable here) — try pooler hostnames, session
// mode (:5432 supports DDL; :6543 transaction mode does not).
const REF = env.SUPABASE_PROJECT_REF;
const PASS = 'Ravi7588%40%23%24';
const CANDIDATES = ['ap-south-1', 'ap-southeast-1', 'us-east-1', 'eu-west-1', 'eu-central-1']
  .map(r => `postgresql://postgres.${REF}:${PASS}@aws-0-${r}.pooler.supabase.com:5432/postgres`);

async function tryConnect(url) {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 });
  await c.connect();
  return c;
}

(async () => {
  let c = null;
  for (const url of [env.DATABASE_URL, ...CANDIDATES]) {
    const host = url.match(/@([^/]+)/)?.[1];
    try { c = await tryConnect(url); console.log('connected via', host); break; }
    catch (e) { console.log(`${host}: ${e.message.slice(0, 80)}`); }
  }
  if (!c) { console.error('FAILED: no reachable Postgres endpoint'); process.exitCode = 1; return; }
  await c.query(`alter function public.agent_poll(text, int) set statement_timeout = '10s'`);
  const r = await c.query(`select pg_get_functiondef(oid) def from pg_proc where proname='agent_poll'`);
  console.log('ALTER applied. statement_timeout in def:', /10s/i.test(r.rows[0].def));
  await c.end();
})().catch(e => { console.error('FAILED:', e.message); process.exitCode = 1; });
