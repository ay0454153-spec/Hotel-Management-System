// Diagnose shift-handover visibility: who owns the open shift vs who can log in.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
  if (!fs.existsSync(dbPath)) { console.log('DB not found:', dbPath); return }
  const db = new SQL.Database(fs.readFileSync(dbPath));

  console.log('USERS:');
  const users = db.exec("SELECT id, name, role FROM users");
  (users[0]?.values || []).forEach(r => console.log(`  id=${r[0]} (${typeof r[0]}) name=${r[1]} role=${r[2]}`));

  console.log('SHIFTS (last 5):');
  const sh = db.exec("SELECT id, opened_by, shift_name, opening_time, opening_cash, closing_time FROM shifts ORDER BY id DESC LIMIT 5");
  (sh[0]?.values || []).forEach(r => console.log(`  id=${r[0]} opened_by=${r[1]} (${typeof r[1]}) name=${r[2]} open=${r[3]} float=${r[4]} close=${r[5]}`));

  console.log('SHIFT SETTINGS:');
  const set = db.exec("SELECT key, value FROM settings WHERE key LIKE '%shift%'");
  const rows = set[0]?.values || [];
  if (!rows.length) console.log('  (no shift_enabled key — default ON)');
  rows.forEach(r => console.log(`  ${r[0]} = ${r[1]}`));

  console.log('BILLS TODAY (payment split check):');
  const bills = db.exec("SELECT id, bill_number, payment_method, grand_total, COALESCE(khata_status,'') FROM bills WHERE date(paid_at) = date('now','localtime') AND COALESCE(is_voided,0)=0");
  (bills[0]?.values || []).forEach(r => console.log(`  #${r[1]} method=${r[2]} total=${r[3]} khata=${r[4]}`));
  const cash = db.exec("SELECT COALESCE(SUM(amount),0) FROM payments WHERE method='cash' AND date(created_at)=date('now','localtime') AND status IN ('completed','refunded')");
  console.log('  payments-ledger cash today:', cash[0]?.values?.[0]?.[0]);
})().catch(e => console.error('ERR:', e.message));
