// scripts/_verify_013.js — verify migration 013_remote_approvals objects exist.
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const { Client } = require('pg');
const c = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });

(async () => {
  await c.connect();
  let r = await c.query(`select column_name from information_schema.columns
    where table_name='approval_requests' order by ordinal_position`);
  console.log('COLS:', r.rows.map(x => x.column_name).join(','));

  r = await c.query(`select proname, pg_get_function_identity_arguments(oid) as args
    from pg_proc where proname in
    ('agent_approval_request','portal_list_approvals','portal_decide_approval')
    order by proname`);
  console.log('FUNCS:', JSON.stringify(r.rows));

  r = await c.query(`select polname, polcmd from pg_policy p
    join pg_class t on p.polrelid = t.oid where t.relname='approval_requests'`);
  console.log('POLICY:', JSON.stringify(r.rows));

  r = await c.query(`select indexname from pg_indexes where tablename='approval_requests'`);
  console.log('IDX:', r.rows.map(x => x.indexname).join(','));

  r = await c.query(`select relrowsecurity as rls from pg_class where relname='approval_requests'`);
  console.log('RLS:', r.rows[0] && r.rows[0].rls);

  r = await c.query(`select
    has_function_privilege('anon','public.agent_approval_request(text,text,jsonb,text)','execute') as anon_req,
    has_function_privilege('authenticated','public.portal_list_approvals(uuid,int)','execute') as auth_list,
    has_function_privilege('authenticated','public.portal_decide_approval(uuid,text,text)','execute') as auth_dec`);
  console.log('GRANTS:', JSON.stringify(r.rows[0]));

  // Smoke: call agent_approval_request with a bogus token — expect an error
  // envelope (function exists + resolves), not a PostgREST 404.
  r = await c.query(`select public.agent_approval_request('bogus','bill_void','{"billId":1}'::jsonb,'t') as r`);
  console.log('SMOKE:', JSON.stringify(r.rows[0].r));
})().catch(e => console.log('FAIL:', e.message)).finally(() => c.end());
