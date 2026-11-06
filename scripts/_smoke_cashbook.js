// End-to-end smoke test for the Cash Book feature — REAL ipc handlers on a
// COPY of the live sarovar DB. electron is stubbed to capture handlers;
// flushDbNow/backups/cloud are stubbed so nothing touches live data.
const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');
const { loadProdCopy, one } = require('../tests/db-helpers');
const { runMigrations } = require('../database/db');

(async () => {
  const livePath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const tmpDir = path.join(os.tmpdir(), 'cashbook-smoke');
  fs.mkdirSync(path.join(tmpDir, 'backups', 'shifts'), { recursive: true });
  const copyPath = path.join(tmpDir, 'copy.db');
  fs.copyFileSync(livePath, copyPath);

  const db = await loadProdCopy(copyPath);
  runMigrations(db);

  // ── 1. Schema: v99 applied + cash_denoms column present ──
  const ver = one(db, 'SELECT MAX(version) v FROM schema_version').v;
  const hasCol = !!one(db, `SELECT COUNT(*) c FROM pragma_table_info('shifts') WHERE name='cash_denoms'`).c;
  console.log(`[1] schema_version=${ver} (want 99) | cash_denoms col present=${hasCol}`);

  // ── Stub electron + db side-effects, register REAL handlers ──
  const handlers = {};
  const origLoad = Module._load;
  Module._load = function (req) {
    if (req === 'electron') return {
      ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
      app: { getPath: () => tmpDir },
    };
    if (req.endsWith('database/db') || req.endsWith('database\\db')) {
      return {
        getDb: () => db,
        saveDb: () => {}, flushDbNow: () => {},
        getDbFilePath: () => copyPath,
        isValidSQLiteDatabase: () => true,
        rotateBackups: () => {},
      };
    }
    if (req.includes('cloud')) return { enqueueBackup: () => {}, kick: () => {} };
    return origLoad.apply(this, arguments);
  };
  const { registerReportsHandlers } = require('../electron/ipc/reports');
  const { registerShiftHandlers } = require('../electron/ipc/shifts');
  Module._load = origLoad;
  registerReportsHandlers();
  registerShiftHandlers();

  // ── 2. endOfDay: discounts[] lands + sums reconcile across recent days ──
  const today = new Date().toLocaleDateString('en-CA');
  for (const dt of [today, '2026-11-05', '2026-11-04', '2026-11-03']) {
    const eod = handlers['reports:endOfDay'](null, dt);
    if (!eod) { console.log(`[2] ${dt}: NULL`); continue; }
    const dSum = (eod.discounts || []).reduce((s, x) => s + Number(x.discount_amount), 0);
    const match = Math.abs(dSum - Number(eod.totalSales.total_discount)) < 0.01;
    console.log(`[2] ${dt}: sales=${eod.totalSales.grand_total} bills=${eod.totalSales.bill_count} | methods=${eod.paymentBreakdown.map(p => p.payment_method + ':' + p.total).join('|') || 'none'} | discounts[]=${(eod.discounts || []).length} sum=${dSum} vs field=${eod.totalSales.total_discount} match=${match} | cashExp=${eod.cashExpenses.length} nonCashExp=${eod.nonCashExpenses.length} dayShifts=${eod.dayShifts.length}`);
    if (eod.discounts.length) console.log('      sample:', JSON.stringify(eod.discounts.slice(0, 3)));
  }

  // ── 3. shifts:close end-to-end WITH denoms (copy only) ──
  let cur = handlers['shifts:getCurrent'](null);
  if (!cur?.id) {
    const openRes = await handlers['shifts:open'](null, { opened_by: 1, shift_name: 'Smoke', opening_cash: 1000, notes: 'smoke' });
    console.log(`[3] opened fresh shift: ${JSON.stringify(openRes)}`);
    cur = handlers['shifts:getCurrent'](null);
  }
  const sid = cur.id;
  console.log(`[3] closing shift ${sid} (opening_cash=${cur.opening_cash}) counted=1250 denoms 500x2+200x1+50x1`);
  const closeRes = await handlers['shifts:close'](null, sid, {
    closed_by: 1, closing_cash: 1250, expected_closing_cash: 1200,
    cash_variance: 50, cash_withdrawn: 300, cash_carried: 950, shift_notes: 'smoke close',
    cash_denoms: [{ d: 500, n: 2 }, { d: 200, n: 1 }, { d: 50, n: 1 }],
  });
  console.log(`[3] close result: ${JSON.stringify(closeRes)}`);
  const row = one(db, 'SELECT closing_cash, expected_closing_cash, cash_variance, cash_withdrawn, cash_carried, cash_denoms FROM shifts WHERE id=?', [sid]);
  const denoms = JSON.parse(row.cash_denoms || '[]');
  const dTot = denoms.reduce((s, x) => s + x.d * x.n, 0);
  console.log(`[3] stored: ${JSON.stringify(row)}`);
  console.log(`[3] denoms parsed=${JSON.stringify(denoms)} total=${dTot} (counted=1250, match=${dTot === 1250})`);
  const next = one(db, 'SELECT id, opening_cash FROM shifts WHERE id=?', [closeRes.nextShiftId]);
  console.log(`[3] next shift id=${next.id} opening_cash=${next.opening_cash} (want 950 = carried)`);
  const again = await handlers['shifts:close'](null, sid, { closed_by: 1 });
  console.log(`[3] re-close guard: success=${again.success} err='${again.error}' (want fail 'Shift already closed')`);
  const stats = handlers['shifts:getStats'](null, sid);
  console.log(`[3] getStats on closed shift: bills=${stats?.bill_count} cash_sales=${stats?.cash_sales} breakdown=${(stats?.payment_breakdown || []).map(p => p.payment_method + ':' + p.total).join('|')}`);

  // ── 4. endOfDay now exposes cash_denoms on the settled shift ──
  const eod2 = handlers['reports:endOfDay'](null, today);
  const sm = eod2.dayShifts.find(s => s.id === sid);
  console.log(`[4] endOfDay shift ${sid}: cash_denoms=${sm?.cash_denoms} carried=${sm?.cash_carried} expected=${sm?.expected_closing_cash}`);

  // ── 5. close WITHOUT denoms — backward compat ──
  const sid2 = closeRes.nextShiftId;
  const close2 = await handlers['shifts:close'](null, sid2, {
    closed_by: 1, closing_cash: 900, expected_closing_cash: 950, cash_variance: -50,
    cash_withdrawn: 0, cash_carried: 900, shift_notes: '',
  });
  const row2 = one(db, 'SELECT cash_denoms FROM shifts WHERE id=?', [sid2]);
  console.log(`[5] no-denoms close: success=${close2.success} cash_denoms=${JSON.stringify(row2.cash_denoms)} (null = clean skip)`);

  // ── 6. junk denoms are normalized, never crash the close ──
  const sid3 = close2.nextShiftId;
  const close3 = await handlers['shifts:close'](null, sid3, {
    closed_by: 1, closing_cash: 800, expected_closing_cash: 900, cash_variance: -100,
    cash_withdrawn: 0, cash_carried: 800, shift_notes: '',
    cash_denoms: [{ d: 500, n: 0 }, { d: 'abc', n: 2 }, { d: 100, n: '3' }, { d: -5, n: 9 }],
  });
  const row3 = one(db, 'SELECT cash_denoms FROM shifts WHERE id=?', [sid3]);
  console.log(`[6] junk denoms close: success=${close3.success} stored=${row3.cash_denoms} (want [{"d":100,"n":3}])`);

  // ── 7. backup path wrote into the temp dir (exercised, sandboxed) ──
  const bkDir = path.join(tmpDir, 'backups', 'shifts');
  const bks = fs.existsSync(bkDir) ? fs.readdirSync(bkDir) : [];
  console.log(`[7] sandbox shift backups written: ${bks.length} → ${bks[0] || 'none'}`);

  // ── 8. discounts[] surfaces a REAL discounted bill (live DB had none) ──
  const cols = one(db, "SELECT GROUP_CONCAT(name) c FROM pragma_table_info('bills') WHERE name != 'id'").c.split(',');
  const src = one(db, 'SELECT * FROM bills ORDER BY id DESC LIMIT 1');
  const vals = cols.map(n => {
    if (n === 'bill_number') return 'SMOKE-DISC-1';
    if (n === 'discount_amount') return 100;
    if (n === 'discount_type') return 'percent';
    if (n === 'discount_value') return 10;
    if (n === 'paid_at') return `${today} 12:00:00`;
    if (n === 'is_voided') return 0;
    return src[n] ?? null;
  });
  db.run(`INSERT INTO bills (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals);
  const eod3 = handlers['reports:endOfDay'](null, today);
  const dRow = (eod3.discounts || []).find(x => x.bill_number === 'SMOKE-DISC-1');
  console.log(`[8] discounted bill row: ${JSON.stringify(dRow)} | total_discount now=${eod3.totalSales.total_discount}`);
  db.run("DELETE FROM bills WHERE bill_number = 'SMOKE-DISC-1'");

  console.log('SMOKE DONE');
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
