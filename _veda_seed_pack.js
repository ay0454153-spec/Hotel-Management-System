// Hotel Veda — audit machine-specific settings, scrub, then pack
// live hotel-veda DB as resources/seed/samindra.db
// Usage: node _veda_seed_pack.js
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-veda', 'samindra.db');
const SEED = path.join(__dirname, 'resources', 'seed', 'samindra.db');

// keys that must NOT ship in a client seed (machine/session identity)
const SCRUB_KEYS = [
  'activation_key', 'cloud_installation_id', 'cloud_pair_token', 'cloud_token',
  'cloud_business_id', 'cloud_installation_key', 'cloud_base_url', 'cloud_last_sync',
  'lan_pair_token', 'device_id', 'machine_id',
];

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, b) => { const p = db.prepare(s); if (b) p.bind(b); const o = []; while (p.step()) o.push(p.getAsObject()); p.free(); return o; };
  const run = (s, b) => { const p = db.prepare(s); p.run(b); p.free(); };

  // audit sensitive/machine-bound settings
  const flagged = all(`SELECT key, value FROM settings
    WHERE key LIKE 'cloud%' OR key LIKE '%activation%' OR key LIKE '%license%'
       OR key LIKE 'lan_%' OR key LIKE 'upi%' OR key LIKE '%device%' OR key LIKE '%machine%'
    ORDER BY key`);
  console.log('--- flagged settings ---');
  flagged.forEach(v => console.log('  ', v.key, '=', String(v.value).slice(0, 60)));

  // scrub machine identity (keep business config like upi_id — that's client data)
  let scrubbed = [];
  for (const k of SCRUB_KEYS) {
    const hit = flagged.find(v => v.key === k);
    if (hit) { run('DELETE FROM settings WHERE key = ?', [k]); scrubbed.push(`${k}=${String(hit.value).slice(0, 20)}`); }
  }
  // lan_devices / cloud tables rows — machine registrations, wipe
  for (const t of ['lan_devices', 'cloud_uploads', 'outbox', 'sync_queue']) {
    try { const n = all(`SELECT COUNT(*) c FROM "${t}"`)[0].c; if (n) { run(`DELETE FROM "${t}"`); scrubbed.push(`${t}:${n}`); } } catch (e) { }
  }
  console.log('--- scrubbed ---', scrubbed.join(', ') || 'nothing');

  fs.writeFileSync(DB, db.export());
  db.close();

  // pack as seed
  fs.copyFileSync(DB, SEED);
  console.log('SEED <-', DB);
  console.log('seed size:', fs.statSync(SEED).length);
  console.log('DONE');
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });
