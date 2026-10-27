// scripts/_supa_reload.js — force PostgREST schema-cache reload after DDL.
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n')
    .filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const { Client } = require('pg');
const c = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
c.connect()
  .then(() => c.query("NOTIFY pgrst, 'reload schema'"))
  .then(() => console.log('schema reload notified'))
  .catch(e => { console.error('ERR', e.message); process.exitCode = 1; })
  .finally(() => c.end());
