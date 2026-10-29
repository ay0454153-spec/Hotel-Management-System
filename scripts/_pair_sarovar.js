// scripts/_pair_sarovar.js — pre-pairs the sarovar DB to the cloud agent.
// Exchanges the pairing code via agent_pair (anon key — exactly what the POS
// does), then writes cloud_* settings rows so agent.start() connects on boot.
// Run ONLY while the app is closed (sql.js file is loaded into memory by app).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getSql, one } = require('../tests/db-helpers');

const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const CODE = process.env.PAIR_CODE || 'SAROVAR-2026';

(async () => {
  const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/agent_pair`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`,
    },
    body: JSON.stringify({
      p_pairing_code: CODE,
      p_machine_id: `prepair-${os.hostname()}`,
      p_hostname: os.hostname(),
      p_app_version: '1.0.0',
    }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body.installation_token) {
    console.error(`PAIR FAILED (${r.status}):`, JSON.stringify(body).slice(0, 300));
    process.exitCode = 1; return;
  }
  console.log(`paired: installation_id=${body.installation_id}`);

  const SQL = await getSql();
  const db = new SQL.Database(fs.readFileSync(DB));
  const rows = [
    ['cloud_installation_id', body.installation_id],
    ['cloud_installation_token', body.installation_token],
    ['cloud_paired_at', new Date().toISOString()],
    ['cloud_enabled', 'true'],
  ];
  for (const [k, v] of rows) {
    db.run(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))`, [k, v]);
  }
  const chk = one(db, `SELECT value FROM settings WHERE key='cloud_enabled'`);
  fs.writeFileSync(DB, Buffer.from(db.export()));
  db.close();
  console.log(`settings written, cloud_enabled=${chk.value}`);
})().catch(e => { console.error('ERR', e.message); process.exitCode = 1; });
