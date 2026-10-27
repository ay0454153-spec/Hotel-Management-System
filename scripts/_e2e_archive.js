// scripts/_e2e_archive.js
// End-to-end archive contract test against the DEV/TEST Supabase project.
// Mints a disposable pairing code via the authorized pg connection, pairs
// over the public anon-key REST path, uploads a real SQLite file through
// agent_archive_begin/chunk/commit — including resume, dedupe, tamper and
// revoke checks — then cleans up test rows. Never touches the POS or the
// live Sarovar DB.
//
// Run: node scripts/_e2e_archive.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const initSqlJs = require('sql.js');
const { Client } = require('pg');
const { SCHEMA } = require('../database/schema.js');

const URL = 'https://ysiqebkcgadadzdtgynz.supabase.co';
const ANON = 'sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt';
const PAIR_CODE = 'HBD-E2E-ARCH';
const CHUNK = 128 * 1024;

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n + ' ' + x); } };

function loadEnv() {
  const envPath = path.join(__dirname, '..', 'supabase', '.env.local');
  const out = {};
  for (const l of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const i = l.indexOf('=');
    if (i > 0 && !l.trim().startsWith('#')) out[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return out;
}

async function rpc(name, body) {
  const r = await fetch(`${URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

(async () => {
  const env = loadEnv();
  const pg = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await pg.connect();

  // 1. Mint disposable pairing code
  await pg.query(
    "INSERT INTO pairing_codes (code, expires_at) VALUES ($1, now() + interval '1 hour') ON CONFLICT (code) DO UPDATE SET used_at=NULL, installation_id=NULL, expires_at=now()+interval '1 hour'",
    [PAIR_CODE]);

  // 2. Pair — exercises the real public auth path
  const pr = await rpc('agent_pair', { p_pairing_code: PAIR_CODE, p_machine_id: 'e2e-machine', p_hostname: 'e2e-host', p_app_version: 'test' });
  ok('agent_pair returns installation token', pr.status === 200 && pr.json && pr.json.installation_token, JSON.stringify(pr.json).slice(0, 200));
  const tok = pr.json.installation_token;
  const iid = pr.json.installation_id;

  // 3. Build a real (tiny) SQLite archive file in memory
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.exec("CREATE TABLE bills (id INTEGER PRIMARY KEY, n TEXT); INSERT INTO bills VALUES (1,'x')");
  const fileBuf = Buffer.from(db.export());
  db.close();
  const sha = crypto.createHash('sha256').update(fileBuf).digest('hex');
  const uploadId = crypto.randomUUID();
  console.log(`E2E: test payload ${fileBuf.length} bytes, sha256 ${sha.slice(0, 12)}…`);

  // 4. Begin — create session
  let r = await rpc('agent_archive_begin', {
    p_token: tok, p_upload_id: uploadId, p_file_name: 'e2e-test.db',
    p_file_size: fileBuf.length, p_sha256: sha, p_encrypted: false,
    p_kind: 'shift_close', p_shift_id: 1, p_business_date: '2026-10-27',
  });
  ok('archive_begin returns session', r.status === 200 && r.json && r.json.session_id, JSON.stringify(r.json).slice(0, 200));
  const sessionId = r.json.session_id;
  ok('bytes_received starts at 0', r.json.bytes_received === 0);

  // 5. Resume semantics: status before any chunk reports 0
  r = await rpc('agent_archive_status', { p_token: tok, p_session_id: sessionId });
  ok('archive_status reports bytes_received=0', r.json && r.json.bytes_received === 0, JSON.stringify(r.json).slice(0, 120));

  // 6. Send chunks sequentially (resume test: simulate crash by re-asking status)
  let sent = 0;
  const mid = Math.floor(fileBuf.length / 2);
  // first part
  r = await rpc('agent_archive_chunk', {
    p_token: tok, p_session_id: sessionId, p_offset: 0,
    p_data_b64: fileBuf.subarray(0, mid).toString('base64'),
  });
  ok('first chunk accepted', r.json && r.json.bytes_received === mid, JSON.stringify(r.json).slice(0, 160));
  sent = r.json.bytes_received;

  // tamper: wrong offset must be rejected with server-side offset truth
  r = await rpc('agent_archive_chunk', {
    p_token: tok, p_session_id: sessionId, p_offset: 0,
    p_data_b64: Buffer.from('x').toString('base64'),
  });
  ok('offset_mismatch rejected with correct offset', r.json && r.json.error === 'offset_mismatch' && r.json.bytes_received === mid, JSON.stringify(r.json).slice(0, 160));

  // resume from server-reported offset
  r = await rpc('agent_archive_chunk', {
    p_token: tok, p_session_id: sessionId, p_offset: sent,
    p_data_b64: fileBuf.subarray(sent).toString('base64'),
  });
  ok('resume chunk completes payload', r.json && r.json.bytes_received === fileBuf.length, JSON.stringify(r.json).slice(0, 160));

  // 7. Commit — server recomputes sha
  r = await rpc('agent_archive_commit', { p_token: tok, p_session_id: sessionId });
  ok('commit sha_ok + archive_id', r.json && r.json.sha_ok === true && r.json.archive_id, JSON.stringify(r.json).slice(0, 200));
  const archiveId = r.json.archive_id;
  ok('structural_ok (sqlite magic)', r.json.structural_ok === true);

  // 8. Idempotent re-begin: same upload_id → already_done
  r = await rpc('agent_archive_begin', {
    p_token: tok, p_upload_id: uploadId, p_file_name: 'e2e-test.db',
    p_file_size: fileBuf.length, p_sha256: sha, p_encrypted: false,
    p_kind: 'shift_close', p_shift_id: 1, p_business_date: '2026-10-27',
  });
  ok('re-begin dedupes (already_done)', r.json && r.json.already_done === true && r.json.archive_id === archiveId);

  // 9. Archive row verified in table
  const ar = await pg.query('SELECT state, file_size, sha256, structural_ok FROM archives WHERE archive_id=$1', [archiveId]);
  ok('archives row: acked + hash + structural', ar.rows.length === 1 && ar.rows[0].state === 'acked' && ar.rows[0].sha256 === sha && ar.rows[0].structural_ok === true,
    JSON.stringify(ar.rows[0] || {}));

  // 10. Tamper test: declared sha ≠ actual bytes → commit marks corrupt
  const badSha = '0'.repeat(64);
  const up2 = crypto.randomUUID();
  r = await rpc('agent_archive_begin', { p_token: tok, p_upload_id: up2, p_file_name: 'bad.db', p_file_size: fileBuf.length, p_sha256: badSha });
  const s2 = r.json.session_id;
  r = await rpc('agent_archive_chunk', { p_token: tok, p_session_id: s2, p_offset: 0, p_data_b64: fileBuf.toString('base64') });
  r = await rpc('agent_archive_commit', { p_token: tok, p_session_id: s2 });
  ok('hash mismatch → sha_ok=false', r.json && r.json.sha_ok === false, JSON.stringify(r.json).slice(0, 160));

  // 11. Oversized/invalid begin rejected
  r = await rpc('agent_archive_begin', { p_token: tok, p_upload_id: crypto.randomUUID(), p_file_name: 'x.db', p_file_size: 999999999, p_sha256: sha });
  ok('oversize file rejected', r.json && r.json.error === 'invalid file_size');

  // 12. Revoke self → token dead
  r = await rpc('agent_revoke_self', { p_token: tok });
  ok('revoke_self succeeds', r.json && r.json.success === true);
  r = await rpc('agent_archive_status', { p_token: tok, p_upload_id: uploadId });
  ok('revoked token rejected (28000)', r.json && (r.json.code === '28000' || r.status === 400), JSON.stringify(r.json).slice(0, 160));

  // 13. Cleanup e2e rows
  // FK-safe order: pairing_codes.installation_id → installations,
  // archives/sessions/events/jobs/status → installations.
  await pg.query('DELETE FROM pairing_codes WHERE code=$1 OR installation_id=$2', [PAIR_CODE, iid]);
  await pg.query('DELETE FROM archives WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM archive_sessions WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM agent_events WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM agent_jobs WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM installation_status WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM audit_log WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM installations WHERE installation_id=$1', [iid]);
  console.log('E2E: cleanup done');
  await pg.end();

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('E2E FATAL:', e.message); process.exit(1); });
