// scripts/_supa_debug.js — diagnose why /rest/v1/rpc/agent_* 404s.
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
  .then(() => c.query(`
    select p.proname, pg_get_function_arguments(p.oid) as args,
           p.prosecdef, r.rolname as owner
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      join pg_roles r on r.oid = p.proowner
     where n.nspname = 'public' and p.proname like 'agent_%'`))
  .then(r => { console.log('FUNCS:', JSON.stringify(r.rows, null, 1)); })
  .then(() => c.query(`
    select grantee, privilege_type
      from information_schema.routine_privileges
     where routine_schema='public' and routine_name in ('agent_pair','agent_poll','agent_push','_agent_resolve')
     order by routine_name, grantee`))
  .then(r => { console.log('GRANTS:', JSON.stringify(r.rows, null, 1)); })
  .then(() => c.query(`begin`))
  .then(() => c.query(`set local role anon`))
  .then(() => c.query(`select public.agent_pair('HBD-DEVTEST','dbg','dbg-host','0.0')`))
  .then(r => { console.log('ANON CALL OK:', JSON.stringify(r.rows)); })
  .catch(e => { console.log('ANON CALL FAILED:', e.message); })
  .then(() => c.query(`rollback`))
  .catch(() => {})
  .finally(() => c.end());
