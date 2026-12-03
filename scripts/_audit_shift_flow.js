// Read-only audit of the shift/cash-drawer flow against a client DB.
// Usage: node scripts/_audit_shift_flow.js [dbPath]
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = process.argv[2] || path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
console.log('DB:', dbPath);

const q = (db, sql, args = []) => {
  const stmt = db.prepare(sql);
  stmt.bind(args);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
};

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));

  // schema snapshot
  const shiftCols = q(db, "SELECT name FROM pragma_table_info('shifts')").map(r => r.name);
  const expCols = q(db, "SELECT name FROM pragma_table_info('expenses')").map(r => r.name);
  console.log('\n== shifts columns ==\n', shiftCols.join(', '));
  console.log('expenses has shift_id:', expCols.includes('shift_id'));

  const shifts = q(db, `SELECT s.*, u1.name opened_by_name, u2.name closed_by_name
    FROM shifts s LEFT JOIN users u1 ON s.opened_by=u1.id LEFT JOIN users u2 ON s.closed_by=u2.id
    ORDER BY s.id DESC LIMIT 15`);
  console.log('\n== last 15 shifts ==');
  for (const s of shifts) {
    console.log(`#${s.id} open=${s.opening_time} close=${s.closing_time || 'OPEN'} open_cash=${s.opening_cash} close_cash=${s.closing_cash} expected=${s.expected_closing_cash} var=${s.cash_variance} out=${s.cash_withdrawn} carried=${s.cash_carried} by=${s.opened_by_name}/${s.closed_by_name || '-'}`);
  }

  const openShifts = q(db, 'SELECT * FROM shifts WHERE closing_time IS NULL ORDER BY id');
  console.log('\n== currently open shifts ==', openShifts.length);
  for (const s of openShifts) console.log(`#${s.id} opened ${s.opening_time} float ${s.opening_cash}`);
  if (openShifts.length > 1) console.log('!! MULTIPLE OPEN SHIFTS — ghost rows exist');

  // continuity: does each shift's opening_cash equal the previous close's cash_carried?
  console.log('\n== float continuity (opening vs prior carried) ==');
  const allAsc = q(db, 'SELECT * FROM shifts ORDER BY id');
  for (let i = 1; i < allAsc.length; i++) {
    const prev = allAsc[i - 1], cur = allAsc[i];
    const prevCarried = prev.cash_carried != null ? prev.cash_carried : (prev.closing_cash - (prev.cash_withdrawn || 0));
    if (prev.closing_time && Number(cur.opening_cash || 0) !== Number(prevCarried || 0)) {
      console.log(`MISMATCH #${cur.id}: opening_cash=${cur.opening_cash} vs prev #${prev.id} carried=${prevCarried}`);
    }
  }
  console.log('(only mismatches shown)');

  // per-shift cash reconciliation: opening + cash payments(in window) - cash expenses vs expected_closing_cash
  console.log('\n== per-shift drawer reconciliation ==');
  for (const s of allAsc) {
    // window: prev close -> this close/now
    const prev = q(db, `SELECT closing_time FROM shifts WHERE id != ? AND closing_time IS NOT NULL AND closing_time <= ? ORDER BY closing_time DESC LIMIT 1`, [s.id, s.opening_time]);
    const wStart = prev[0]?.closing_time || s.opening_time;
    const wEnd = s.closing_time || '9999-12-31';
    const cash = q(db, `SELECT COALESCE(SUM(CASE WHEN p.status='refunded' THEN -p.amount ELSE p.amount END),0) v
      FROM payments p JOIN bills b ON p.bill_id=b.id
      WHERE p.method='cash' AND p.status IN ('completed','refunded')
        AND p.created_at >= ? AND p.created_at <= ? AND COALESCE(b.is_voided,0)=0`, [wStart, wEnd])[0].v;
    const exp = q(db, `SELECT COALESCE(SUM(amount),0) v FROM expenses
      WHERE payment_method='cash' AND status IN ('recorded','paid')
        AND (shift_id = ? OR (shift_id IS NULL AND created_at >= ? AND created_at <= ?))`, [s.id, wStart, wEnd])[0].v;
    const expected = Number(s.opening_cash || 0) + Number(cash) - Number(exp);
    const drift = s.closing_time ? (Number(s.expected_closing_cash || 0) - expected) : null;
    console.log(`#${s.id} ${s.opening_time}→${s.closing_time || 'now'} | open=${s.opening_cash} cashSales=${cash.toFixed(2)} cashOut=${exp.toFixed(2)} => expected=${expected.toFixed(2)}${s.closing_time ? ` | stored_expected=${s.expected_closing_cash} drift=${drift.toFixed(2)} counted=${s.closing_cash} var=${s.cash_variance}` : ' (open)'}`);
  }

  // bills paid but outside ALL shift windows (should be ~0 with auto-resume)
  const orphans = q(db, `SELECT b.id, b.bill_number, b.paid_at, b.grand_total FROM bills b
    WHERE b.paid_at IS NOT NULL AND COALESCE(b.is_voided,0)=0
      AND NOT EXISTS (SELECT 1 FROM shifts s WHERE s.opening_time <= b.paid_at AND COALESCE(s.closing_time,'9999') >= b.paid_at)
      AND NOT EXISTS (SELECT 1 FROM shifts s WHERE s.closing_time IS NOT NULL AND s.closing_time <= b.paid_at
          AND NOT EXISTS (SELECT 1 FROM shifts s2 WHERE s2.id != s.id AND s2.opening_time < b.paid_at AND s2.closing_time IS NOT NULL AND s2.closing_time < s.closing_time))
    ORDER BY b.paid_at DESC LIMIT 20`);
  // simpler orphan check: paid bills not covered by (prev close -> close) window of any shift
  const orphans2 = q(db, `SELECT b.id, b.bill_number, b.paid_at, b.grand_total FROM bills b
    WHERE b.paid_at IS NOT NULL AND COALESCE(b.is_voided,0)=0
      AND NOT EXISTS (
        SELECT 1 FROM shifts s
        WHERE b.paid_at >= COALESCE((SELECT MAX(s2.closing_time) FROM shifts s2 WHERE s2.closing_time IS NOT NULL AND s2.closing_time <= s.opening_time AND s2.id != s.id), s.opening_time)
          AND b.paid_at <= COALESCE(s.closing_time, '9999-12-31')
      )
    ORDER BY b.paid_at DESC LIMIT 20`);
  console.log('\n== paid bills outside every shift window ==', orphans2.length);
  for (const b of orphans2) console.log(`${b.bill_number} paid ${b.paid_at} ₹${b.grand_total}`);

  // today's picture
  const today = new Date().toLocaleDateString('en-CA');
  const tb = q(db, `SELECT COUNT(*) c, COALESCE(SUM(grand_total),0) t FROM bills WHERE date(paid_at)=? AND COALESCE(is_voided,0)=0`, [today]);
  const tc = q(db, `SELECT COALESCE(SUM(p.amount),0) v FROM payments p JOIN bills b ON p.bill_id=b.id WHERE p.method='cash' AND p.status IN ('completed','refunded') AND date(p.created_at)=? AND COALESCE(b.is_voided,0)=0`, [today]);
  const te = q(db, `SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE payment_method='cash' AND status IN ('recorded','paid') AND date(created_at)=?`, [today]);
  console.log(`\n== today ${today} == bills ${tb[0].c} total ₹${tb[0].t} | cash payments ₹${tc[0].v} | cash expenses ₹${te[0].v}`);

  // settings that could hide the UI
  const sets = q(db, `SELECT key, value FROM settings WHERE key IN ('sidebar_hidden','sidebar_order','hide_non_tp','screen_reports') OR key LIKE 'screen_%' OR key LIKE '%shift%'`);
  console.log('\n== relevant settings ==');
  for (const s of sets) console.log(`${s.key} = ${String(s.value).slice(0, 200)}`);

  db.close();
})();
