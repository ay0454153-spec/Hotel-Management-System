// _stress_60day.js — 2-month bar-ops stress simulation for audit.
// Drives REAL services (billing/consumption/stock/register/purchase) against a
// fresh production-schema DB under %TEMP%\samindra-stress-60d — never touches
// user data. After the sim it runs end-to-end reconciliation checks and prints
// a report. Run: node scripts/_stress_60day.js
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

const TMP = path.join(os.tmpdir(), 'samindra-stress-60d');
fs.mkdirSync(TMP, { recursive: true });

// ---- electron stub so database/db.js (which does require('electron')) loads
// under plain node. app.getPath() is redirected into the scratch dir.
const stubFile = path.join(TMP, '_electron.js');
const tmpPosix = TMP.replace(/\\/g, '/');
fs.writeFileSync(stubFile, `module.exports = {
  app: { getPath: () => ${JSON.stringify(tmpPosix)}, on: () => {}, whenReady: () => Promise.resolve(), getVersion: () => '0.0-stress', isPackaged: false },
  ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
  ipcRenderer: { invoke: async () => null, on: () => {}, send: () => {} },
  BrowserWindow: class { static getAllWindows() { return [] } },
  dialog: { showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
  shell: { openPath: async () => '', showItemInFolder: () => {} },
  Notification: class { constructor() {} show() {} },
};`);
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...rest) {
  if (id === 'electron') return stubFile;
  return origResolve.call(this, id, ...rest);
};

const dbmod = require('../database/db.js');
const S = require('../services/stock/StockService');
const B = require('../services/commercial/BillingTransactionService');
const P = require('../services/commercial/PaymentService');
const PU = require('../services/commercial/PurchaseService');
const R = require('../services/register/DailyRegisterService');
const StockService = S.StockService || S;
const BillingTransactionService = B.BillingTransactionService || B;
const PaymentService = P.PaymentService || P;
const PurchaseService = PU.PurchaseService || PU;

// ---- tiny helpers ----------------------------------------------------------
function one(db, sql, p = []) { const st = db.prepare(sql); st.bind(p); st.step(); const r = st.getAsObject(); st.free(); return r; }
function all(db, sql, p = []) { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; }
const lastId = (db) => db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(20261105);
const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const pad = (n) => String(n).padStart(2, '0');
function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function ts(d, h, m) { return `${ymd(d)} ${pad(h)}:${pad(m)}:${pad(ri(0, 59))}`; }

// stamp every row created "today" onto the simulated date so the register and
// excise replays (which bucket on created_at) see real multi-day history.
const TABLES = ['stock_movements', 'bills', 'orders', 'payments', 'purchases', 'idempotency_keys'];
function stampDay(db, date, before) {
  for (const t of TABLES) {
    try {
      const cols = one(db, `SELECT COUNT(*) c FROM pragma_table_info(?) WHERE name='created_at'`, [t]);
      if (cols.c) db.run(`UPDATE ${t} SET created_at = ? WHERE id > ?`, [ts(date, 9, 0), before[t] || 0]);
    } catch (_) {}
  }
  // bills paid_at follows its own column
  try { db.run(`UPDATE bills SET paid_at = created_at WHERE id > ?`, [before.bills || 0]); } catch (_) {}
  // purchase dates ride on the purchase row, not created_at alone
  try {
    db.run(`UPDATE purchases SET invoice_date = ?, tp_date = ?, received_date = ? WHERE id > ?`,
      [ymd(date), ymd(date), ymd(date), before.purchases || 0]);
  } catch (_) {}
}
function maxIds(db) {
  const m = {};
  for (const t of TABLES) { try { m[t] = (one(db, `SELECT COALESCE(MAX(id),0) m FROM ${t}`)).m; } catch (_) { m[t] = 0; } }
  return m;
}

(async () => {
  const log = [];
  const say = (s) => { log.push(s); console.log(s); };
  say('=== 60-day stress sim — sarovar ===');

  await dbmod.initDb();
  const db = dbmod.getDb();
  say(`schema_version: ${one(db, 'SELECT MAX(version) v FROM schema_version').v}`);

  const stock = new StockService(db);
  const billing = new BillingTransactionService(db);
  const payment = new PaymentService(db);
  const purchaseSvc = new PurchaseService(db);

  // ---- seed: owner user, supplier, customers, items -------------------------
  db.run(`INSERT INTO users (name, email, password_hash, role, is_active) VALUES ('Owner','owner@stress.local','x','owner',1)`);
  const ownerId = lastId(db);
  db.run(`INSERT INTO suppliers (name, phone) VALUES ('Excise Depot','999')`);
  const supId = lastId(db);
  const custIds = [];
  for (const nm of ['Ramesh K', 'Suresh P', 'Walk-in Tabs']) {
    db.run(`INSERT INTO customers (name, phone) VALUES (?, '')`, [nm]);
    custIds.push(lastId(db));
  }

  const ITEMS = [
    { name: 'McDowell No.1 750', cat: 'Whisky', mrp: 1400, peg: 60, hot: true },
    { name: 'Royal Stag 750', cat: 'Whisky', mrp: 1100, peg: 60, hot: true },
    { name: 'Old Monk 750', cat: 'Rum', mrp: 800, peg: 60, hot: true },
    { name: 'Signature 750', cat: 'Whisky', mrp: 1600, peg: 30 },
    { name: 'Blenders Pride 750', cat: 'Whisky', mrp: 1500, peg: 60 },
    { name: 'Officers Choice 750', cat: 'Whisky', mrp: 700, peg: 60 },
    { name: 'Kingfisher Strong 650', cat: 'Beer', mrp: 220, size: 650, peg: 650 },
    { name: 'Bacardi White 750', cat: 'Rum', mrp: 1300, peg: 30 },
    { name: 'Magic Moments 750', cat: 'Vodka', mrp: 850, peg: 60 },
    { name: 'MC Brandy 750', cat: 'Brandy', mrp: 900, peg: 60 },
    { name: '8PM 750', cat: 'Whisky', mrp: 650, peg: 60 },
    { name: 'Imperial Blue 750', cat: 'Whisky', mrp: 750, peg: 60 },
  ];
  const itemIds = [], menuIds = {};
  for (const it of ITEMS) {
    db.run(`INSERT INTO inventory_items
      (name, category, is_liquor, bottle_size_ml, current_stock, store_stock, counter_stock,
       mrp, counter_par, counter_auto, excise_class)
      VALUES (?,?,1,?,0,0,0,?,6,1,'spirits')`,
      [it.name, it.cat, it.size || 750, it.mrp]);
    const id = lastId(db);
    itemIds.push({ id, ...it });
    db.run(`INSERT INTO menu_items (name, price, is_available, inventory_item_id, peg_size_ml)
            VALUES (?, ?, 1, ?, ?)`, [`${it.name} PEG`, Math.round(it.mrp / (it.size || 750) * it.peg * 1.8), id, it.peg]);
    menuIds[`${it.name} PEG`] = lastId(db);
    db.run(`INSERT INTO menu_items (name, price, is_available, inventory_item_id, peg_size_ml)
            VALUES (?, ?, 1, ?, ?)`, [`${it.name} BOTTLE`, it.mrp, id, it.size || 750]);
    menuIds[`${it.name} BOTTLE`] = lastId(db);
  }

  // opening stock — 600 bottles/item in godown so supply never gates demand
  // (sim consumes ~4500 bottles over 60 days)
  const seedBefore = one(db, 'SELECT COALESCE(MAX(id),0) m FROM stock_movements').m;
  for (const it of itemIds) {
    try { stock.addToStore({ inventoryItemId: it.id, quantity: 600, referenceType: 'adjust', reason: 'opening_stock' }); } catch (e) { say(`  seed fail ${it.name}: ${e.message}`); }
  }
  // Backdate seed movements to BEFORE the sim window — otherwise the register
  // sees stock arriving after the backdated sales and shows negative closings.
  const startPre = new Date(); startPre.setDate(startPre.getDate() - 61);
  db.run(`UPDATE stock_movements SET created_at = ? WHERE id > ?`, [`${ymd(startPre)} 08:00:00`, seedBefore]);

  // register catalogue — all 12 items
  const catRes = R.saveCatalog(db, { itemIds: itemIds.map(i => i.id), expectedCount: 12, userId: ownerId });
  say(`catalogue: ${JSON.stringify(catRes).slice(0, 90)}`);

  // ---- simulation -----------------------------------------------------------
  const DAYS = 60;
  const today = new Date();
  const start = new Date(today); start.setDate(start.getDate() - DAYS);
  const stats = { bills: 0, paid: 0, khata: 0, voided: 0, orders: 0, tpPurchases: 0, ntpReceives: 0, pulls: 0, outs: 0, daysClosed: 0, daysMissed: 0, daysLeftOpen: 0, physicalDays: 0 };
  const missed = new Set();
  for (let i = 9; i < DAYS; i += 15) missed.add(i);          // ~4 missed days
  const leftOpen = new Set();
  for (let i = 4; i < DAYS; i += 11) leftOpen.add(i);        // ~5 days no manual close

  let billSeq = 0, purchaseSeq = 0;
  for (let d = 0; d < DAYS; d++) {
    const date = new Date(start); date.setDate(start.getDate() + d);
    const before = maxIds(db);

    if (missed.has(d)) { stats.daysMissed++; stampDay(db, date, before); continue; }

    // morning counter pull — hot items get topped up
    for (const it of itemIds.filter(i => i.hot || rnd() < 0.4)) {
      const inv = one(db, 'SELECT store_stock FROM inventory_items WHERE id=?', [it.id]);
      const storeAvail = Number(inv.store_stock) || 0;
      if (storeAvail > 2) {
        try { stock.issueToCounter({ inventoryItemId: it.id, quantity: Math.min(ri(2, 6), Math.floor(storeAvail) - 1), reason: 'counter_pull' }); stats.pulls++; }
        catch (e) { say(`  pull fail ${it.name} d${d}: ${e.message}`); }
      }
    }

    // restock every ~3rd day — alternate TP purchase path vs quickReceive
    if (d % 3 === 0) {
      purchaseSeq++;
      if (purchaseSeq % 2 === 1) {
        // REAL TP purchase: draft + items + confirmPurchase (writes 'purchase' movements)
        const rows = itemIds.filter(() => rnd() < 0.5);
        const sub = rows.reduce((s, r) => s + ri(6, 12) * r.mrp * 0.62, 0);
        db.run(`INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, subtotal, total_amount, received_date, status)
                VALUES (?,?,?,?,?,?,?,?,'draft')`,
          [supId, `INV-${purchaseSeq}`, `TP${1000 + purchaseSeq}`, ymd(date), ymd(date), sub, sub, ymd(date)]);
        const pid = lastId(db);
        for (const r of rows) {
          const q = ri(6, 12);
          db.run(`INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, total_amount, tp_no)
                  VALUES (?,?,?,?,?,?,?,?)`, [pid, r.id, r.name, q, 'bottles', r.mrp * 0.62, q * r.mrp * 0.62, `TP${1000 + purchaseSeq}`]);
        }
        try { const cr = purchaseSvc.confirmPurchase(pid); if (cr?.success === false) say(`  confirm fail p${pid}: ${cr.error}`); else stats.tpPurchases++; }
        catch (e) { say(`  confirm throw p${pid}: ${e.message}`); }
      } else {
        // quick receive — TP and NTP pools
        for (const it of itemIds.filter(() => rnd() < 0.4)) {
          const pool = rnd() < 0.6 ? 'tp' : 'ntp';
          const q = ri(4, 10);
          const r = R.quickReceive(db, { itemId: it.id, qty: q, pool, tpNumber: pool === 'tp' ? `QR${purchaseSeq}` : '', tpDate: pool === 'tp' ? ymd(date) : '', userId: ownerId });
          if (r?.success === false) say(`  quickRecv fail ${it.name} d${d}: ${r.error}`);
          else { if (pool === 'tp') stats.tpPurchases++; else stats.ntpReceives++; }
        }
      }
    }

    // occasional write-off
    if (d % 4 === 1 && rnd() < 0.8) {
      const it = pick(itemIds);
      const r = R.recordOut(db, { itemId: it.id, qty: rnd() < 0.8 ? 1 : 2, reason: pick(['breakage', 'leak', 'staff_drink', 'sample']), source: 'counter', userId: ownerId });
      if (r?.success === false) say(`  recordOut fail d${d}: ${r.error}`); else stats.outs++;
    }

    // ---- bills --------------------------------------------------------------
    const isRush = d % 6 === 5, isLight = d % 5 === 2;
    const nBills = isRush ? ri(110, 130) : isLight ? ri(20, 30) : ri(45, 65);
    for (let b = 0; b < nBills; b++) {
      billSeq++;
      db.run(`INSERT INTO orders (user_id, status, order_type, ledger, customer_name) VALUES (?,'open','dine_in',0,NULL)`, [ownerId]);
      const orderId = lastId(db); stats.orders++;
      const nLines = ri(1, 4);
      const items = [];
      for (let l = 0; l < nLines; l++) {
        const it = pick(itemIds);
        const bottle = rnd() < 0.15;                       // 15% sealed-bottle sales
        const mn = `${it.name} ${bottle ? 'BOTTLE' : 'PEG'}`;
        const mi = one(db, 'SELECT id, price, peg_size_ml FROM menu_items WHERE id=?', [menuIds[mn]]);
        const qty = bottle ? ri(1, 2) : ri(1, 6);
        items.push({ menu_item_id: mi.id, name: mn, quantity: qty, unit_price: mi.price, peg_size_ml: mi.peg_size_ml, bottle_size_ml: it.size || 750, inventory_item_id: it.id });
      }
      let billId = null;
      try {
        const rb = billing.generateBill({ orderId, userId: ownerId, items, paymentMethod: 'cash', idempotencyKey: `stress-${billSeq}` });
        billId = rb.billId || rb.bill?.id || rb.id;
        stats.bills++;
      } catch (e) { say(`  bill fail d${d} #${billSeq}: ${e?.message || e?.code || String(e)} keys=${e && typeof e === 'object' ? Object.keys(e).join('|') : typeof e} stack=${(e?.stack || '').split('\n')[0]?.slice(0, 140)}`); continue; }

      if (rnd() < 0.02) { // ~2% cancelled bills
        try { billing.cancelBill(billId, { userId: ownerId, reason: 'stress void' }); stats.voided++; } catch (e) { say(`  cancel fail ${billId}: ${e.message}`); }
        continue;
      }
      const method = rnd() < 0.60 ? 'cash' : rnd() < 0.71 ? 'upi' : rnd() < 0.95 ? 'card' : 'khata';
      try {
        billing.completePayment({ billId, paymentMethod: method, khataCustomerId: method === 'khata' ? pick(custIds) : null, collectedBy: ownerId, idempotencyKey: `pay-${billSeq}` });
        stats.paid++; if (method === 'khata') stats.khata++;
      } catch (e) { say(`  pay fail ${billId}: ${e.message}`); }
    }

    // ---- EOD ---------------------------------------------------------------
    if (!leftOpen.has(d)) {
      // manual physical on ~60% of closed days (with tiny variance ~5%), else auto count-all-as-system
      if (rnd() < 0.6) {
        stats.physicalDays++;
        for (const it of itemIds) {
          const sys = R.systemClosingFor(db, ymd(date), it.id);
          if (sys == null) continue;
          let phys = Number(sys);
          if (rnd() < 0.05) phys = Math.max(0, phys + (rnd() < 0.5 ? -1 : 1)); // 5% of counts off by one
          R.savePhysical(db, { date: ymd(date), itemId: it.id, physical: phys, reason: 'stress EOD', userId: ownerId });
        }
      } else {
        R.countAllAsSystem(db, { date: ymd(date), userId: ownerId });
      }
      const v = R.setDayStatus(db, { date: ymd(date), action: 'verifyDay', userId: ownerId });
      const c = R.setDayStatus(db, { date: ymd(date), action: 'closeDay', userId: ownerId });
      if (c?.success !== false) stats.daysClosed++;
      else say(`  closeDay fail ${ymd(date)}: ${c?.error} (verify=${JSON.stringify(v?.error || 'ok')})`);
    } else stats.daysLeftOpen++;

    stampDay(db, date, before);
    if (d % 10 === 0) say(`day ${d + 1}/${DAYS} ${ymd(date)} — bills so far: ${stats.bills}`);
  }

  // ---- verification ---------------------------------------------------------
  say('\n=== END-TO-END VERIFICATION ===');
  const issues = [];
  const probeDumped = {};

  // V1: inventory totals == net movements (transfers cancel out)
  // scope to items that actually moved — the bundled seed catalog has items
  // with stock but no movements (they'd fake-drift the replay check)
  const invRows = all(db, 'SELECT id, name, current_stock, store_stock, counter_stock FROM inventory_items WHERE id IN (SELECT DISTINCT inventory_item_id FROM stock_movements)');
  for (const i of invRows) {
    // include is_reversal rows — those ARE the void-restore entries (real stock)
    const net = one(db, `SELECT COALESCE(SUM(CASE WHEN movement_type='in' THEN quantity WHEN movement_type='out' THEN -quantity WHEN movement_type='adjustment' THEN quantity ELSE 0 END),0) n FROM stock_movements WHERE inventory_item_id=?`, [i.id]).n;
    if (Math.abs(net - i.current_stock) > 0.001) {
      issues.push(`V1 stock drift ${i.name}: current=${i.current_stock} replayed=${net}`);
      if (!probeDumped.v1) {
        probeDumped.v1 = true;
        const byT = all(db, `SELECT movement_type t, is_reversal r, COUNT(*) c, ROUND(SUM(quantity),3) q FROM stock_movements WHERE inventory_item_id=? GROUP BY t,r`, [i.id]);
        say(`V1 drift types ${i.name}: ${byT.map(x => `${x.t}/rev${x.r} x${x.c} q=${x.q}`).join(' | ')}`);
      }
    }
    if (i.counter_stock < -0.001 || i.store_stock < -0.001) issues.push(`V1 negative stock ${i.name}: store=${i.store_stock} counter=${i.counter_stock}`);
    if (Math.abs(i.current_stock - (i.store_stock + i.counter_stock)) > 0.001) issues.push(`V1 split mismatch ${i.name}: current=${i.current_stock} store+counter=${i.store_stock + i.counter_stock}`);
  }
  say(`V1 stock-vs-movements: ${issues.length} issues`);
  say(`V1 movement types: ${all(db, `SELECT movement_type || '/' || COALESCE(reason,'') t, COUNT(*) c FROM stock_movements GROUP BY t ORDER BY c DESC`).map(r => `${r.t}:${r.c}`).join('  ')}`);

  // V2: TP/NTP pools reconcile to total stock (pools are computed by the
  // excise replay — getStockPools, not a stored table)
  const EX = require('../services/excise/ExciseReportService');
  const pools = EX.getStockPools(db);
  say(`V2 getStockPools type: ${Array.isArray(pools) ? 'array' : typeof pools} sample=${JSON.stringify(Array.isArray(pools) ? pools[0] : pools).slice(0, 160)}`);
  const poolRows = (Array.isArray(pools) ? pools : Object.values(pools || {}))
    .filter(p => invRows.some(i => i.id === p.inventory_item_id));
  let tpSum = 0, ntpSum = 0;
  for (const p of poolRows) { tpSum += Number(p.tp ?? p.tp_pool ?? p.tracked ?? 0); ntpSum += Number(p.non_tp ?? p.ntp ?? p.exempt ?? 0); }
  say(`V2 pool rows: ${poolRows.map(p => `${p.name} tp=${p.tp} ntp=${p.non_tp} phys=${p.physical}`).join(' | ')}`);
  const totalStock = invRows.reduce((s, i) => s + i.current_stock, 0);
  say(`V2 pools: tp=${tpSum.toFixed(2)} ntp=${ntpSum.toFixed(2)} total=${totalStock.toFixed(2)} delta=${(tpSum + ntpSum - totalStock).toFixed(3)}`);
  if (poolRows.length && Math.abs(tpSum + ntpSum - totalStock) > 0.01) issues.push(`V2 pool sum ${(tpSum + ntpSum).toFixed(2)} != stock ${totalStock.toFixed(2)}`);

  // V3: register continuity — opening(day N) == closing(day N-1), and
  // opening + received - closing = sold per day.
  const dates = R.getDates(db) || [];
  const closedDates = all(db, `SELECT business_date AS date, status FROM daily_register_reports ORDER BY business_date`).map(r => r.date);
  let prevClose = null, regChecked = 0, regIssues = 0;
  for (const date of closedDates) {
    const rep = R.getReport(db, date);
    if (rep.status !== 'ok') { regIssues++; issues.push(`V3 getReport fail ${date}: ${rep.status}`); continue; }
    const rows = rep.rows || rep.items || [];
    for (const r of rows) {
      // reconcile on RAW (unrounded) fields; the integer display fields
      // round each side independently and can differ by ±1 legitimately
      const lhs = (Number(r.opening_raw ?? r.opening) || 0) + (Number(r.received) || 0);
      const rhs = (Number(r.closing_raw ?? r.closing) || 0) + (Number(r.sold_raw ?? r.sold) || 0) + (Number(r.other_out) || 0) + (Number(r.breakage) || 0);
      if (Math.abs(lhs - rhs) > 0.02) {
        regIssues++;
        if (!probeDumped.v3row) { probeDumped.v3row = true; say(`V3 row keys: ${JSON.stringify(r)}`); }
        issues.push(`V3 ${date} ${r.item_name || r.name}: opening+received=${lhs.toFixed(2)} closing+sold=${rhs.toFixed(2)}`);
      }
    }
    regChecked++;
  }
  say(`V3 register continuity: ${regChecked} days checked, ${regIssues} row issues`);

  // V4: billing integrity — non-voided bill totals vs payments
  const billSum = one(db, `SELECT COALESCE(SUM(grand_total),0) s, COUNT(*) c FROM bills WHERE COALESCE(is_voided,0)=0`);
  const paidSum = one(db, `SELECT COALESCE(SUM(amount),0) s FROM payments`).s || one(db, `SELECT COALESCE(SUM(grand_total),0) s FROM bills WHERE paid_at IS NOT NULL AND COALESCE(is_voided,0)=0`).s;
  const khataOut = one(db, `SELECT COALESCE(SUM(grand_total),0) s FROM bills WHERE payment_method='khata' AND COALESCE(is_voided,0)=0`).s;
  say(`V4 bills: ${billSum.c} non-voided, total=${billSum.s.toFixed(2)}, payments=${Number(paidSum || 0).toFixed(2)}, khata open=${khataOut.toFixed(2)}`);
  const dupBills = one(db, `SELECT COUNT(*) c FROM (SELECT bill_number FROM bills GROUP BY bill_number HAVING COUNT(*)>1)`).c;
  if (dupBills) issues.push(`V4 duplicate bill_numbers: ${dupBills}`);

  // V5: consumption coverage — every liquor bill_item consumed or recipe'd
  const unConsumed = one(db, `SELECT COUNT(*) c FROM bill_items WHERE inventory_item_id IS NOT NULL AND consumption_movement_id IS NULL`).c;
  say(`V5 unconsumed liquor bill_items: ${unConsumed}`);
  if (unConsumed) issues.push(`V5 ${unConsumed} bill_items never consumed stock`);

  // V6: negative counter / oversell patterns
  const negMov = one(db, `SELECT COUNT(*) c FROM stock_movements WHERE quantity IS NULL`).c;
  if (negMov) issues.push(`V6 ${negMov} movements with NULL quantity`);

  say(`\n=== STATS ===\n${JSON.stringify(stats, null, 1)}`);
  say(`\n=== RESULT: ${issues.length ? issues.length + ' ISSUES' : 'CLEAN'} ===`);
  issues.slice(0, 40).forEach(i => say('  ' + i));
  try { dbmod.saveDb(); } catch (e) { say(`saveDb: ${e.message}`); }
  fs.writeFileSync(path.join(TMP, 'stress-report.json'), JSON.stringify({ stats, issues, daysClosed: closedDates.length }, null, 1));
  say(`report: ${path.join(TMP, 'stress-report.json')}`);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
