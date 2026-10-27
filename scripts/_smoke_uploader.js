// scripts/_smoke_uploader.js
// In-app uploader smoke — exercises the REAL module stack:
//   initDb (electron stub) → settings → outbox.enqueueBackup →
//   uploader._test.processOne → transport-supabase.archiveRpc →
//   agent_archive_* RPCs on the dev/test project.
// This proves the in-app upload path, not just the RPC contract.
// Uses a scratch client dir + disposable test installation. Cleans up.
//
// Run: node scripts/_smoke_uploader.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hbd-smoke-'));
const APPDATA = path.join(TMP, 'appData');
const DOCS = path.join(TMP, 'documents');
const USERDATA = path.join(TMP, 'userData');
const CLIENT = 'e2e-smoke';
const PAIR_CODE = 'HBD-E2E-SMOKE';
const SUPABASE_URL = 'https://ysiqebkcgadadzdtgynz.supabase.co';
const ANON = 'sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt';

// Electron stub — db.js/outbox/uploader/config call app.getPath for real dirs.
const stub = {
  app: {
    isPackaged: false,
    getVersion: () => 'smoke-test',
    getPath: (n) => ({ appData: APPDATA, documents: DOCS, userData: USERDATA, temp: TMP }[n] || TMP),
    whenReady: () => Promise.resolve(),
    quit: () => {},
  },
  ipcMain: { handle: () => {}, on: () => {} },
  BrowserWindow: { getAllWindows: () => [] },
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return stub;
  return origLoad.apply(this, [request, ...rest]);
};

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
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

(async () => {
  const { Client } = require('pg');
  const pg = new Client({ connectionString: loadEnv().DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await pg.connect();

  // 1. Fresh client dir + a real (minimal) sqlite DB
  const samindraRoot = path.join(APPDATA, 'samindra');
  fs.mkdirSync(path.join(samindraRoot, 'clients', CLIENT), { recursive: true });
  fs.writeFileSync(path.join(samindraRoot, 'client.json'), JSON.stringify({ active: CLIENT }));

  const initSqlJs = require('sql.js');
  const { SCHEMA } = require('../database/schema.js');
  const { runMigrations } = require('../database/db.js');
  const SQL = await initSqlJs();
  const seed = new SQL.Database();
  seed.exec(SCHEMA);
  runMigrations(seed);
  const dbPath = path.join(samindraRoot, 'clients', CLIENT, 'samindra.db');
  fs.writeFileSync(dbPath, Buffer.from(seed.export()));
  seed.close();
  ok('scratch client DB built (SCHEMA + migrations)', fs.existsSync(dbPath));

  // 2. initDb loads it — exercises migration path inside the real function
  const dbMod = require('../database/db.js');
  await dbMod.initDb();
  const db = dbMod.getDb();
  ok('initDb loaded scratch DB', !!db);
  ok('cloud_uploads exists (v73)', db.exec("SELECT 1 FROM sqlite_master WHERE name='cloud_uploads'").length === 1);
  ok('recon tables exist (v74)', db.exec("SELECT 1 FROM sqlite_master WHERE name='reporting_periods'").length === 1);

  // 3. Pair a disposable installation
  await pg.query(
    "INSERT INTO pairing_codes (code, expires_at) VALUES ($1, now() + interval '1 hour') ON CONFLICT (code) DO UPDATE SET used_at=NULL, installation_id=NULL, expires_at=now()+interval '1 hour'",
    [PAIR_CODE]);
  const pr = await rpc('agent_pair', { p_pairing_code: PAIR_CODE, p_machine_id: 'smoke-machine', p_hostname: 'smoke-host', p_app_version: 'smoke' });
  ok('agent_pair', pr.json && pr.json.installation_token, JSON.stringify(pr.json).slice(0, 120));
  const tok = pr.json.installation_token, iid = pr.json.installation_id;

  // 4. Write pairing into the scratch DB's settings exactly as config.js expects
  const cfg = require('../electron/cloud/config.js');
  cfg.setUrl(SUPABASE_URL);
  cfg.setEnabled(true);
  cfg.setPaired({ installationId: iid, token: tok });
  const tokBack = cfg.getConfig();
  ok('config round-trip (token stored)', tokBack.token === tok && tokBack.installationId === iid);
  ok('backend detected as supabase', tokBack.backend === 'supabase', tokBack.backend);

  // 5. Enqueue the snapshot and drive the REAL uploader
  const outbox = require('../electron/cloud/outbox.js');
  const up = outbox.enqueueBackup({
    kind: 'shift_close', shiftId: 1, businessDate: '2026-10-27',
    filePath: dbPath,
  });
  const uploadId = up && up.uploadId;
  ok('enqueueBackup → pending', !!up && up.ok !== false && !!uploadId, JSON.stringify(up || {}).slice(0, 160));

  const { createSupabaseTransport } = require('../electron/cloud/transport-supabase.js');
  const transport = createSupabaseTransport({
    url: SUPABASE_URL,
    tokenProvider: () => tok,
    apiKeyProvider: () => ANON,
  });
  const uploader = require('../electron/cloud/uploader.js');
  uploader.startUploader(() => transport, () => true);

  await uploader._test.processOne();
  let row = db.exec(`SELECT state, session_id, bytes_sent, server_archive_id FROM cloud_uploads WHERE upload_id='${uploadId}'`)[0].values[0];
  ok('uploader moved row to uploading/acked', ['uploading', 'acked'].includes(row[0]), `state=${row[0]}`);
  ok('bytes_sent = full file', row[2] === fs.statSync(dbPath).size, `${row[2]} vs ${fs.statSync(dbPath).size}`);

  await uploader._test.processOne(); // commit happens on second pass (fresh-session flow)
  row = db.exec(`SELECT state, server_archive_id FROM cloud_uploads WHERE upload_id='${uploadId}'`)[0].values[0];
  ok('upload acked by server', row[0] === 'acked', `state=${row[0]}`);
  const archiveId = row[1];
  ok('server_archive_id recorded', !!archiveId);

  // 6. Server-side verify → pollVerifyStates flips the outbox row
  const ar = await pg.query('SELECT state, structural_ok FROM archives WHERE archive_id=$1', [archiveId]);
  ok('archive row acked+structural', ar.rows[0] && ar.rows[0].state === 'acked' && ar.rows[0].structural_ok === true,
    JSON.stringify(ar.rows[0] || {}));

  await pg.query("UPDATE archives SET state='verified', verified_at=now() WHERE archive_id=$1", [archiveId]);
  await uploader._test.pollVerifyStates();
  row = db.exec(`SELECT state, verified_at FROM cloud_uploads WHERE upload_id='${uploadId}'`)[0].values[0];
  ok('outbox flipped to verified', row[0] === 'verified', `state=${row[0]}`);

  // 7. Cleanup — remote rows + installation + scratch dirs
  await pg.query('DELETE FROM pairing_codes WHERE code=$1 OR installation_id=$2', [PAIR_CODE, iid]);
  await pg.query('DELETE FROM archives WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM archive_sessions WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM agent_events WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM agent_jobs WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM installation_status WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM audit_log WHERE installation_id=$1', [iid]);
  await pg.query('DELETE FROM installations WHERE installation_id=$1', [iid]);
  uploader.stopUploader();
  await pg.end();
  fs.rmSync(TMP, { recursive: true, force: true });

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('SMOKE FATAL:', e.stack || e.message);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  process.exit(1);
});
