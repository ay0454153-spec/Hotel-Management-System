// scripts/_verify_011.js — proves portal_mint_pairing_code works for a real
// owner by simulating their JWT inside a transaction, then ROLLING BACK so
// nothing is persisted. Pass UID + BIZ via env or defaults (praful/sarovar).
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const { Client } = require('pg');
const UID = process.env.TEST_UID || '3a57b6b8-f61d-4006-8983-ccde2b57b498'; // praful
const BIZ = process.env.TEST_BIZ || '3031f8bc-ec20-4393-893b-423c882dbd51';

const c = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  await c.connect();
  await c.query('begin');
  try {
    // same GUC PostgREST sets for an authenticated caller
    await c.query(`set local "request.jwt.claims" = $1`,
      [JSON.stringify({ sub: UID, role: 'authenticated' })]);
    const r = await c.query(`select * from public.portal_mint_pairing_code($1)`, [BIZ]);
    console.log('MINT OK →', JSON.stringify(r.rows));
  } finally {
    await c.query('rollback'); // nothing persists — dry run only
    console.log('rolled back (no code persisted)');
  }
  await c.end();
})().catch(e => { console.error('FAILED:', e.message); process.exitCode = 1; });
