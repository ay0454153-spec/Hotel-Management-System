const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dev = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-rajdhani', 'samindra.db');
const cli = 'C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db';

(async () => {
  const SQL = await initSqlJs();
  for (const [label, p] of [['DEV', dev], ['CLIENT', cli]]) {
    const db = new SQL.Database(fs.readFileSync(p));
    const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
    console.log('===', label, '===');
    for (const r of q('SELECT id, name, email, role, pin, is_active FROM users')) console.log('user:', r.join(' | '));
    for (const r of q("SELECT key, value FROM settings WHERE key IN ('restaurant_name','setup_complete','excise_district','excise_licence_number','upi_id','upi_payee_name','address','phone','activation_key') ORDER BY key")) console.log('set:', r.join(' | '));
    console.log('staff:', q('SELECT COUNT(*) FROM staff')[0] ? q('SELECT COUNT(*) FROM staff')[0][0] : 'no table');
    db.close();
  }
})().catch(e => console.log('ERR', e.message));
