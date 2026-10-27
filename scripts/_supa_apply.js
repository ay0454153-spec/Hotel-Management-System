// scripts/_supa_apply.js
// Applies a supabase/migrations/*.sql file over a direct Postgres
// connection. Credentials come from supabase/.env.local (gitignored).
// Usage: node scripts/_supa_apply.js [migration-file]
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '..', 'supabase', '.env.local');
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf8')
    .split('\n')
    .filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);

const sqlFile = process.argv[2] || path.join(__dirname, '..', 'supabase', 'migrations', '001_agent_foundation.sql');
const sql = fs.readFileSync(sqlFile, 'utf8');
console.log(`applying: ${path.basename(sqlFile)} (${sql.length} bytes)`);

const { Client } = require('pg');
const client = new Client({
  connectionString: env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

client.connect()
  .then(() => client.query(sql))
  .then(() => client.query(`
    select proname from pg_proc
     where proname in ('agent_pair','agent_poll','agent_push','_agent_resolve')
     order by proname`))
  .then(r => {
    console.log('functions present:', r.rows.map(x => x.proname).join(', '));
    return client.query(`select code, expires_at, used_at from public.pairing_codes order by created_at`);
  })
  .then(r => { console.log('pairing_codes:', JSON.stringify(r.rows)); })
  .then(() => { console.log('MIGRATION APPLIED'); })
  .catch(e => { console.error('FAILED:', e.message); process.exitCode = 1; })
  .finally(() => client.end());
