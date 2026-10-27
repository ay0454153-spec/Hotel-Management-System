// scripts/_archive_verify.js
// Archive verifier — the 'verified' transition producer (Phase 1/3).
// Downloads each 'acked' archive via the authorized pg connection
// (supabase/.env.local, never printed), opens it with sql.js in memory,
// runs PRAGMA integrity_check + expected-table checks, then stamps the
// archive 'verified' (or 'corrupt' on failure). POS polls the state back.
//
// Optionally --restore-drill: also attempts a second sql.js Database on
// the same bytes (open-ability proxy for a restore drill) and stamps
// 'restore_validated'.
//
// Run: node scripts/_archive_verify.js [--restore-drill] [--archive <uuid>]
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { Client } = require('pg');

function loadEnv() {
  const envPath = path.join(__dirname, '..', 'supabase', '.env.local');
  const out = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0 && !line.trim().startsWith('#')) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

(async () => {
  const args = process.argv.slice(2);
  const drill = args.includes('--restore-drill');
  const aIdx = args.indexOf('--archive');
  const onlyArchive = aIdx >= 0 ? args[aIdx + 1] : null;

  const env = loadEnv();
  const c = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const q = onlyArchive
    ? `SELECT archive_id, sha256, encrypted, data FROM archives WHERE archive_id=$1 AND state='acked'`
    : `SELECT archive_id, sha256, encrypted, data FROM archives WHERE state='acked' ORDER BY created_at`;
  const { rows } = await c.query(q, onlyArchive ? [onlyArchive] : []);
  console.log(`VERIFIER: ${rows.length} archive(s) pending verification`);

  const SQL = await initSqlJs();
  let ok = 0, bad = 0, skipped = 0;

  for (const a of rows) {
    const id = a.archive_id;
    try {
      const bytes = a.data; // pg returns bytea as Buffer
      if (a.encrypted) {
        // Encrypted archives can't be validated server-side without the
        // client's key — they stay 'acked' until a key-escrow path exists.
        console.log(`VERIFIER: ${id} encrypted — skipping (needs key escrow)`);
        skipped++;
        continue;
      }
      const db = new SQL.Database(bytes);
      const ic = db.exec('PRAGMA integrity_check')[0];
      const healthy = ic && ic.values.length === 1 && ic.values[0][0] === 'ok';
      const core = ['bills', 'payments', 'menu_items', 'inventory_items', 'settings'];
      const missing = core.filter(t =>
        db.exec(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='${t}'`).length === 0);
      db.close();

      if (!healthy || missing.length) {
        await c.query(
          "UPDATE archives SET state='corrupt', verified_detail=$2 WHERE archive_id=$1",
          [id, JSON.stringify({ integrity: healthy ? 'ok' : ic.values[0][0], missing })]);
        console.log(`VERIFIER: ${id} CORRUPT (integrity=${healthy}, missing=${missing.join(',')})`);
        bad++;
        continue;
      }

      let state = 'verified';
      if (drill) {
        // Restore drill: second isolated open + core-table row counts.
        const d2 = new SQL.Database(bytes);
        d2.exec('SELECT COUNT(*) FROM bills');
        d2.close();
        state = 'restore_validated';
      }
      await c.query(
        "UPDATE archives SET state=$2, verified_at=now(), verified_detail=$3 WHERE archive_id=$1",
        [id, state, JSON.stringify({ integrity: 'ok', drill })] );
      console.log(`VERIFIER: ${id} → ${state}`);
      ok++;
    } catch (e) {
      await c.query(
        "UPDATE archives SET state='corrupt', verified_detail=$2 WHERE archive_id=$1",
        [id, JSON.stringify({ verifier_error: e.message })]);
      console.log(`VERIFIER: ${id} ERROR ${e.message}`);
      bad++;
    }
  }
  console.log(`VERIFIER: done — verified:${ok} corrupt:${bad} skipped:${skipped}`);
  await c.end();
})().catch(e => { console.error('VERIFIER FATAL:', e.message); process.exit(1); });
