// scripts/_audit_poll_error.js — reproduce the agent_poll 500 with full error body.
const fs = require('fs');
const path = require('path');
const { loadProdCopy, one } = require('../tests/db-helpers');

const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

(async () => {
  const db = await loadProdCopy(DB);
  const tok = one(db, `SELECT value FROM settings WHERE key='cloud_installation_token'`).value;
  db.close();

  for (const wait of [0, 4000]) {
    const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/agent_poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}` },
      body: JSON.stringify({ p_token: tok, p_wait_ms: wait }),
    });
    const body = await r.text();
    console.log(`wait=${wait} status=${r.status}`);
    console.log(body.slice(0, 500));
    console.log('---');
  }
})().catch(e => console.error('ERR', e.message));
