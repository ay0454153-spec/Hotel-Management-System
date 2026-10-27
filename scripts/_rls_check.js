// scripts/_rls_check.js — dump all RLS policies on portal-facing tables
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim();
(async () => {
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();
  const r = await pg.query(
    "SELECT tablename, policyname, cmd, qual::text, with_check::text FROM pg_policies WHERE schemaname='public' ORDER BY tablename, policyname");
  for (const row of r.rows) {
    console.log(`${row.tablename} | ${row.policyname} | ${row.cmd}`);
    console.log(`   qual: ${(row.qual || '(none)').slice(0, 200)}`);
    if (row.with_check) console.log(`   check: ${row.with_check.slice(0, 140)}`);
  }
  // also: is RLS actually enabled on each table?
  const rl = await pg.query(
    "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') ORDER BY relname");
  console.log('\n--- RLS enabled ---');
  for (const row of rl.rows) console.log(`${row.relname}: rls=${row.relrowsecurity} force=${row.relforcerowsecurity}`);
  await pg.end();
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
