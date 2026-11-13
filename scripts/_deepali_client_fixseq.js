// Re-seed bill_sequences rows wiped during fresh-reset — billing needs the prefix rows.
const fs = require('fs');
const initSqlJs = require('sql.js');
const F = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali_forClient\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(F));
  const all = s => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const existing = all('SELECT prefix FROM bill_sequences').map(r => r[0]);
  console.log('existing:', JSON.stringify(existing));
  db.run('BEGIN');
  try {
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    for (const p of ['BILL-', 'C-']) {
      if (!existing.includes(p)) {
        const st = db.prepare('INSERT INTO bill_sequences (prefix,next_number,updated_at) VALUES (?,1,?)');
        st.bind([p, now]); st.step(); st.free();
        console.log('inserted', p, '-> 1');
      }
    }
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); console.log('FAILED:', e.message); process.exit(1); }
  fs.writeFileSync(F, Buffer.from(db.export()));
  console.log('seq:', JSON.stringify(all('SELECT id,prefix,next_number FROM bill_sequences')));
  console.log('bills:', JSON.stringify(all('SELECT COUNT(*) FROM bills')), '| integrity:', JSON.stringify(all('PRAGMA integrity_check')), '| fk:', JSON.stringify(all('PRAGMA foreign_key_check')));
  db.close();
}).catch(e => console.log('ERR', e.message));
