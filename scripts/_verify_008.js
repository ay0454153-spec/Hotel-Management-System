// scripts/_verify_008.js — live-screen migration verification on dev/test.
// Covers the FULL path without a browser: seed a test auth user + member
// (direct SQL), drive portal_live_start/frame/stop via real function calls
// with request.jwt.claims set (that is exactly what auth.uid() reads), and
// push a real JPEG frame via REST agent_frame_push. Cleans up everything.
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim();
const SUPABASE_URL = 'https://ysiqebkcgadadzdtgynz.supabase.co';
const ANON = 'sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt';

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + ' ' + x); } };

async function rpc(name, body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const JPEG_1PX = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AfwA//9k=',
  'base64');

const UID = '11111111-2222-3333-4444-555555555555';

(async () => {
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();

  // ── seed: minimal auth user + business + owner membership ──
  await pg.query(
    `INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password,
                             email_confirmed_at, created_at, updated_at,
                             raw_app_meta_data, raw_user_meta_data)
     VALUES ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated',
             'livetest@example.com', '', now(), now(), now(), '{}', '{}')
     ON CONFLICT (id) DO NOTHING`, [UID]);
  const biz = await pg.query(
    `INSERT INTO businesses (name, created_by) VALUES ('Live Test Biz', $1)
     RETURNING business_id`, [UID]);
  const bid = biz.rows[0].business_id;
  await pg.query(`INSERT INTO business_members (business_id, user_id, role, status)
                  VALUES ($1,$2,'owner','active') ON CONFLICT DO NOTHING`, [bid, UID]);
  ok('test user + owner member seeded', !!bid);

  // ── pair a disposable installation + bind it ──
  const CODE = 'HBD-LIVE-TEST';
  await pg.query(`INSERT INTO pairing_codes (code, expires_at) VALUES ($1, now()+interval '1 hour')
                  ON CONFLICT (code) DO UPDATE SET used_at=NULL, installation_id=NULL, expires_at=now()+interval '1 hour'`, [CODE]);
  const pr = await rpc('agent_pair', { p_pairing_code: CODE, p_machine_id: 'live-test', p_hostname: 'live-host', p_app_version: 'test' });
  const tok = pr.json && pr.json.installation_token, iid = pr.json && pr.json.installation_id;
  ok('agent_pair', !!tok, JSON.stringify(pr.json).slice(0, 120));
  await pg.query(`UPDATE installations SET business_id=$2 WHERE installation_id=$1`, [iid, bid]);
  await pg.query(`INSERT INTO installation_status (installation_id, business_id, status, last_seen_at)
                  VALUES ($1,$2,'online',now()) ON CONFLICT (installation_id) DO UPDATE SET last_seen_at=now()`, [iid, bid]);

  // ── member context: auth.uid() reads request.jwt.claims ──
  const asMember = async (sql, params) => {
    const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
    await c.connect();
    await c.query(`SET request.jwt.claims = '${JSON.stringify({ sub: UID, role: 'authenticated' })}'`);
    const r = await c.query(sql, params);
    await c.end();
    return r;
  };
  const asNobody = async (sql, params) => {
    const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
    await c.connect();
    await c.query(`SET request.jwt.claims = '${JSON.stringify({ sub: '99999999-9999-9999-9999-999999999999', role: 'authenticated' })}'`);
    const r = await c.query(sql, params);
    await c.end();
    return r;
  };

  // ── portal_live_start: real call as the owner ──
  const st = await asMember('SELECT portal_live_start($1) AS r', [iid]);
  const sid = st.rows[0].r && st.rows[0].r.session_id;
  ok('portal_live_start (owner)', !!sid, JSON.stringify(st.rows[0].r).slice(0, 140));

  const job = await pg.query(`SELECT channel, args->>'session_id' AS sid FROM agent_jobs
                              WHERE installation_id=$1 AND channel='stream:start' ORDER BY job_id DESC LIMIT 1`, [iid]);
  ok('stream:start job enqueued with session_id', job.rows[0] && job.rows[0].sid === sid, JSON.stringify(job.rows[0] || {}));
  const audit = await pg.query(`SELECT action FROM audit_log WHERE business_id=$1 AND action='live_view_started'`, [bid]);
  ok('audit_log live_view_started', audit.rows.length === 1);

  // double-start → already_live
  const st2 = await asMember('SELECT portal_live_start($1) AS r', [iid]);
  ok('second start → already_live', st2.rows[0].r && st2.rows[0].r.error === 'already_live', JSON.stringify(st2.rows[0].r));

  // ── agent_frame_push via REST (the path streamer.js uses) ──
  const hex = '\\x' + JPEG_1PX.toString('hex');
  const fp = await rpc('agent_frame_push', { p_token: tok, p_session_id: sid, p_frame_num: 1, p_frame: hex });
  ok('agent_frame_push accepted', fp.json && fp.json.success === true, JSON.stringify(fp.json).slice(0, 120));

  const back = await pg.query('SELECT frame_num::int AS n, length(frame) AS len, state FROM live_sessions WHERE session_id=$1', [sid]);
  ok('frame upserted as bytea', back.rows[0] && back.rows[0].len === JPEG_1PX.length, JSON.stringify(back.rows[0] || {}));

  await rpc('agent_frame_push', { p_token: tok, p_session_id: sid, p_frame_num: 2, p_frame: hex });
  const back2 = await pg.query('SELECT frame_num::int AS n FROM live_sessions WHERE session_id=$1', [sid]);
  ok('latest frame wins (n=2, single row)', back2.rows[0].n === 2, String(back2.rows[0].n));

  // wrong token rejected
  const bad = await rpc('agent_frame_push', { p_token: 'bogus-token-12345', p_session_id: sid, p_frame_num: 3, p_frame: hex });
  ok('bad token rejected', bad.status === 400 || (bad.json && (bad.json.code === '28000' || bad.json.error)), `status=${bad.status}`);

  // ── portal_live_frame: member polls → base64 frame ──
  const fr = await asMember('SELECT portal_live_frame($1) AS r', [sid]);
  const frj = fr.rows[0].r;
  ok('portal_live_frame returns frame_b64', frj && String(frj.frame_num) === '2' && !!frj.frame_b64, JSON.stringify(frj).slice(0, 120));
  ok('frame_b64 decodes to JPEG', frj && Buffer.from(frj.frame_b64, 'base64').length === JPEG_1PX.length);

  // ── portal_live_stop: member ends it, stop job enqueued ──
  const sp = await asMember('SELECT portal_live_stop($1) AS r', [sid]);
  ok('portal_live_stop', sp.rows[0].r && sp.rows[0].r.success === true, JSON.stringify(sp.rows[0].r));
  const st4 = await pg.query(`SELECT state FROM live_sessions WHERE session_id=$1`, [sid]);
  ok('session state=ended', st4.rows[0].state === 'ended');
  const stopJob = await pg.query(`SELECT channel FROM agent_jobs WHERE installation_id=$1 AND channel='stream:stop'`, [iid]);
  ok('stream:stop job enqueued', stopJob.rows.length === 1);

  // non-member can't read the session
  const nm = await asNobody('SELECT portal_live_frame($1) AS r', [sid]);
  ok('non-member → not_a_member', nm.rows[0].r && nm.rows[0].r.error === 'not_a_member', JSON.stringify(nm.rows[0].r));

  // agent push to an ended session is rejected
  const late = await rpc('agent_frame_push', { p_token: tok, p_session_id: sid, p_frame_num: 9, p_frame: hex });
  ok('push to ended session rejected', late.json && late.json.error === 'no_live_session', JSON.stringify(late.json).slice(0, 100));

  // ── cleanup everything ──
  await pg.query('DELETE FROM live_sessions WHERE business_id=$1', [bid]);
  await pg.query('DELETE FROM agent_jobs WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM audit_log WHERE business_id=$1 OR installation_id=$2', [bid, iid]);
  await pg.query('DELETE FROM pairing_codes WHERE code=$1 OR installation_id=$2', [CODE, iid]);
  await pg.query('DELETE FROM installation_status WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM installations WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM business_members WHERE business_id=$1', [bid]);
  await pg.query('DELETE FROM businesses WHERE business_id=$1', [bid]);
  await pg.query('DELETE FROM profiles WHERE user_id=$1', [UID]);
  await pg.query('DELETE FROM auth.users WHERE id=$1', [UID]);
  await pg.end();

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FATAL ' + e.message); process.exit(1); });
