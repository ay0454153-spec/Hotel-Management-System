// scripts/_audit_master.js — policy/whitelist surface audit for master report
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim();

(async () => {
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();

  console.log('=== POLICIES: agent_jobs / live_sessions / agent_events / audit_log ===');
  const p = await pg.query(`SELECT tablename, cmd, policyname, qual, with_check
    FROM pg_policies WHERE schemaname='public'
    AND tablename IN ('agent_jobs','live_sessions','agent_events','audit_log')
    ORDER BY tablename, cmd`);
  for (const r of p.rows) console.log(`${r.tablename} | ${r.cmd} | ${r.policyname} | qual=${r.qual || '-'} | check=${r.with_check || '-'}`);

  console.log('\n=== portal_enqueue_job WHITELIST ===');
  const w = await pg.query(`SELECT pg_get_functiondef(oid) d FROM pg_proc
    WHERE proname='portal_enqueue_job' AND pronamespace='public'::regnamespace`);
  const m = w.rows[0].d.match(/WHITELIST[\s\S]*?;/);
  console.log(m ? m[0].slice(0, 1800) : 'not found');

  console.log('\n=== installation_status columns ===');
  const c = await pg.query(`SELECT column_name FROM information_schema.columns
    WHERE table_name='installation_status'`);
  console.log(c.rows.map(r => r.column_name).join(', '));

  console.log('\n=== live_sessions RLS ===');
  const ls = await pg.query(`SELECT cmd, policyname, qual FROM pg_policies WHERE tablename='live_sessions'`);
  for (const r of ls.rows) console.log(`${r.cmd} | ${r.policyname} | ${r.qual}`);

  console.log('\n=== all tables with RLS enabled ===');
  const t = await pg.query(`SELECT relname FROM pg_class WHERE relrowsecurity=true AND relnamespace='public'::regnamespace ORDER BY relname`);
  console.log(t.rows.map(r => r.relname).join(', '));

  await pg.end();
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
