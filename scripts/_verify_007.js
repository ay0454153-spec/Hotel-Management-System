// scripts/_verify_007.js — verify migration 007 landed on dev/test
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim();
(async () => {
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();
  const fns = await pg.query(
    "SELECT proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('admin_disable_member','admin_enable_member','portal_list_members','portal_list_events','sync_profile') ORDER BY proname");
  console.log('functions:', fns.rows.map(r => r.proname).join(', '));
  const col = await pg.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name='business_members' AND column_name='status'");
  console.log('business_members.status:', col.rows.length ? 'PRESENT' : 'MISSING');
  const prof = await pg.query('SELECT count(*) AS n FROM profiles');
  console.log('profiles rows:', prof.rows[0].n);
  // is_member now checks status='active' — verify definition updated
  const def = await pg.query(
    "SELECT pg_get_functiondef(oid) AS d FROM pg_proc WHERE proname='is_member' AND pronamespace='public'::regnamespace");
  console.log('is_member checks status:', /status = 'active'/.test(def.rows[0].d) ? 'YES' : 'NO');
  await pg.end();
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
