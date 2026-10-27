// scripts/_verify_009.js — whitelist-drift fix verification on dev/test.
// Seeds test user+owner+installation, calls portal_enqueue_job in member
// context for EVERY previously-blocked channel, asserts enqueue success;
// asserts stream:* and non-member still rejected. Cleans up.
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim();
const SUPABASE_URL = 'https://ysiqebkcgadadzdtgynz.supabase.co';
const ANON = 'sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt';

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + ' ' + x); } };

const NEW_CHANNELS = [
  'reports:paymentMethods','reports:topProducts','reports:categoryRevenue',
  'reports:inventoryValue','reports:liquorMargin','reports:rateChanges',
  'recon:getStatus',
  'expenses:getAll','expenses:getCategories','expenses:getById',
  'purchases:getAll','purchases:getById','purchases:lastRates','purchases:getSuppliers',
  'excise:getDailyRegister','excise:getMonthlyStatement','excise:getDateRange',
  'excise:getChatai','excise:getFLR4','excise:getLitreStatement','excise:scmSalesPreview',
];
const UID = '11111111-2222-3333-4444-555555555555';

async function rpc(name, body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

(async () => {
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();

  await pg.query(
    `INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                             email_confirmed_at, created_at, updated_at,
                             raw_app_meta_data, raw_user_meta_data)
     VALUES ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated',
             'wltest@example.com', '', now(), now(), now(), '{}', '{}')
     ON CONFLICT (id) DO NOTHING`, [UID]);
  const biz = await pg.query(`INSERT INTO businesses (name, created_by) VALUES ('WL Test Biz', $1) RETURNING business_id`, [UID]);
  const bid = biz.rows[0].business_id;
  await pg.query(`INSERT INTO business_members (business_id, user_id, role, status) VALUES ($1,$2,'owner','active') ON CONFLICT DO NOTHING`, [bid, UID]);

  const CODE = 'HBD-WL-TEST';
  await pg.query(`INSERT INTO pairing_codes (code, expires_at) VALUES ($1, now()+interval '1 hour')
                  ON CONFLICT (code) DO UPDATE SET used_at=NULL, installation_id=NULL, expires_at=now()+interval '1 hour'`, [CODE]);
  const pr = await rpc('agent_pair', { p_pairing_code: CODE, p_machine_id: 'wl-test', p_hostname: 'wl-host', p_app_version: 'test' });
  const iid = pr.json && pr.json.installation_id;
  ok('agent_pair', !!iid, JSON.stringify(pr.json).slice(0, 100));
  await pg.query(`UPDATE installations SET business_id=$2 WHERE installation_id=$1`, [iid, bid]);

  const member = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await member.connect();
  await member.query(`SET request.jwt.claims = '${JSON.stringify({ sub: UID, role: 'authenticated' })}'`);

  // every previously-blocked channel must now enqueue — a rate_limited
  // error (20-pending cap) also proves the channel cleared the whitelist
  for (const ch of NEW_CHANNELS) {
    const r = await member.query(`SELECT portal_enqueue_job($1, $2, '[]'::jsonb) AS jid`, [iid, ch]).catch(e => ({ err: e.message }));
    const okEnqueue = !!(r.rows && r.rows[0] && r.rows[0].jid);
    const okRateLimited = !!(r.err && /rate_limited/.test(r.err));
    ok(`enqueue ${ch}`, okEnqueue || okRateLimited, (r.err || '').slice(0, 80));
  }

  // stream:* must STILL be rejected (agent-native, owner-gated path only)
  const st = await member.query(`SELECT portal_enqueue_job($1, 'stream:start', '[]'::jsonb) AS jid`, [iid]).catch(e => ({ err: e.message }));
  ok('stream:start still denied', !!(st.err && /channel not allowed/.test(st.err)), st.err || 'accepted!');

  // non-member rejected
  const nobody = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await nobody.connect();
  await nobody.query(`SET request.jwt.claims = '${JSON.stringify({ sub: '99999999-9999-9999-9999-999999999999', role: 'authenticated' })}'`);
  const nm = await nobody.query(`SELECT portal_enqueue_job($1, 'recon:getStatus', '[]'::jsonb) AS jid`, [iid]).catch(e => ({ err: e.message }));
  ok('non-member still denied', !!(nm.err && /not a member|42501/.test(nm.err)), nm.err || 'accepted!');
  await nobody.end();

  const jcount = await pg.query(`SELECT count(DISTINCT channel)::int AS n FROM agent_jobs WHERE installation_id=$1`, [iid]);
  ok('20 distinct channels landed (21st rate-limited by pending cap)', jcount.rows[0].n === 20, `got ${jcount.rows[0].n}`);

  await member.end();
  await pg.query(`DELETE FROM agent_jobs WHERE installation_id=$1`, [iid]);
  await pg.query(`DELETE FROM audit_log WHERE business_id=$1 OR installation_id=$2`, [bid, iid]);
  await pg.query(`DELETE FROM pairing_codes WHERE code=$1 OR installation_id=$2`, [CODE, iid]);
  await pg.query(`DELETE FROM installation_status WHERE installation_id=$1`, [iid]);
  await pg.query(`DELETE FROM installations WHERE installation_id=$1`, [iid]);
  await pg.query(`DELETE FROM business_members WHERE business_id=$1`, [bid]);
  await pg.query(`DELETE FROM businesses WHERE business_id=$1`, [bid]);
  await pg.query(`DELETE FROM profiles WHERE user_id=$1`, [UID]);
  await pg.query(`DELETE FROM auth.users WHERE id=$1`, [UID]);
  await pg.end();

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FATAL ' + e.message); process.exit(1); });
