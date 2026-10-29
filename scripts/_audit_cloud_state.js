// scripts/_audit_cloud_state.js — read cloud_* pairing state from sarovar DB (read-only)
const { loadProdCopy, all } = require('../tests/db-helpers');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
(async () => {
  const db = await loadProdCopy(DB);
  const rows = all(db, `SELECT key, value, updated_at FROM settings WHERE key LIKE 'cloud%' ORDER BY key`);
  for (const r of rows) {
    const v = r.key.includes('token') ? (r.value ? '<set ' + String(r.value).length + ' chars>' : '<empty>') : r.value;
    console.log(`${r.key} = ${v}  (updated ${r.updated_at})`);
  }
  const queue = all(db, `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cloud_uploads','archive_outbox')`);
  console.log('outbox tables:', queue.map(q => q.name).join(', ') || 'none');
  if (queue.length) {
    for (const t of queue) {
      const c = all(db, `SELECT state, COUNT(*) n FROM ${t.name} GROUP BY state`);
      console.log(`  ${t.name}:`, c.map(r => `${r.state}=${r.n}`).join(', ') || 'empty');
    }
  }
})().catch(e => console.log('ERR ' + e.message));
