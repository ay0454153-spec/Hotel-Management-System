// Final cleanup: wipe legacy_payment_reviews + legacy_anomalies (dead bill-history),
// restore the 3 lan_devices rows (waiter phone pairing) from the client's live backup.
const fs = require('fs');
const initSqlJs = require('sql.js');
const ORIG = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794577716763.db';
const F = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali_forClient\\samindra.db';
initSqlJs().then(SQL => {
  const o = new SQL.Database(fs.readFileSync(ORIG));
  const n = new SQL.Database(fs.readFileSync(F));
  const all = (db, s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const run = (db, s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free(); };

  const devs = all(o, 'SELECT * FROM lan_devices WHERE revoked=0');
  console.log('devices to restore:', devs.length, JSON.stringify(devs.map(d => d.device_id)));

  n.run('BEGIN');
  try {
    for (const t of ['legacy_payment_reviews', 'legacy_anomalies']) {
      const c = all(n, `SELECT COUNT(*) n FROM ${t}`)[0].n;
      if (c > 0) { run(n, `DELETE FROM ${t}`); console.log(`wiped ${t}: ${c}`); }
    }
    for (const d of devs) {
      const ex = all(n, 'SELECT id FROM lan_devices WHERE device_id=?', [d.device_id]);
      if (ex.length) continue;
      run(n, 'INSERT INTO lan_devices (device_id,label,first_user_id,first_seen,last_seen,last_user_id,last_ip,revoked,revoked_at,revoked_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [d.device_id, d.label, d.first_user_id, d.first_seen, d.last_seen, d.last_user_id, d.last_ip, d.revoked, d.revoked_at, d.revoked_by]);
    }
    n.run('COMMIT');
  } catch (e) { n.run('ROLLBACK'); console.log('FAILED:', e.message); process.exit(1); }

  fs.writeFileSync(F, Buffer.from(n.export()));
  console.log('wrote:', F, fs.statSync(F).size);
  const q = s => all(n, s);
  console.log('lan_devices now:', JSON.stringify(q('SELECT device_id,label,revoked FROM lan_devices')));
  console.log('legacy_reviews:', JSON.stringify(q('SELECT COUNT(*) FROM legacy_payment_reviews')), '| anomalies:', JSON.stringify(q('SELECT COUNT(*) FROM legacy_anomalies')));
  console.log('integrity:', JSON.stringify(q('PRAGMA integrity_check')), '| fk:', JSON.stringify(q('PRAGMA foreign_key_check')));
  o.close(); n.close();
}).catch(e => console.log('ERR', e.message));
