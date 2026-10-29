// Read-only verification: runs the REAL reports:vat + reports:tpSales +
// reports:endOfDay handlers against a copy of the sarovar DB (electron
// ipcMain + getDb stubbed). Applies pending migrations to the COPY so
// the v76 mrp_history as-of-date path is exercised end to end.
const path = require('path');
const Module = require('module');
const { loadProdCopy } = require('../tests/db-helpers');
const { runMigrations } = require('../database/db');

(async () => {
  const db = await loadProdCopy(
    path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db'));

  runMigrations(db);
  console.log('schema_version:', db.exec('SELECT MAX(version) v FROM schema_version')[0].values);
  console.log('mrp_history rows:', db.exec('SELECT COUNT(*) c FROM mrp_history')[0].values);

  const handlers = {};
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } } };
    if (req.endsWith('database/db') || req.endsWith('database\\db')) return { getDb: () => db };
    return origLoad.apply(this, arguments);
  };
  const { registerReportsHandlers } = require('../electron/ipc/reports');
  Module._load = origLoad;
  registerReportsHandlers();

  const start = '2000-01-01', end = '2099-12-31';
  for (const basis of ['billed', 'mrp']) {
    const res = handlers['reports:vat'](null, start, end, basis);
    const sum = res.rows.reduce((a, r) => ({ sale: a.sale + r.sale_price, vat: a.vat + r.vat_amount }), { sale: 0, vat: 0 });
    console.log(`VAT[${basis}] rows=${res.rows.length} sale=${sum.sale.toFixed(2)} vat=${sum.vat.toFixed(2)} warnings=${JSON.stringify(res.warnings)}`);
    console.log('  sample:', JSON.stringify(res.rows.slice(0, 2).map((r) => ({ item: r.item_name, scm: r.scm_item_code, qty: r.qty, sale: r.sale_price, vat: r.vat_amount, basis: r.basis, partial: r.partial }))));
  }
  // As-of MRP check: bump an item's MRP AFTER its bill — the old sale
  // must still price at the pre-change MRP on the mrp basis.
  const target = db.exec(`SELECT ii.id, ii.mrp, bi.item_name_snapshot FROM inventory_items ii
    JOIN bill_items bi ON bi.inventory_item_id = ii.id AND bi.peg_size_ml IS NULL
    JOIN bills b ON b.id = bi.bill_id
    WHERE ii.mrp IS NOT NULL AND b.paid_at IS NOT NULL LIMIT 1`);
  if (target[0].values.length) {
    const [itemId, oldMrp, snap] = target[0].values[0];
    db.run(`INSERT INTO mrp_history (inventory_item_id, mrp, recorded_at, source)
            VALUES (?, ?, '2099-01-01 00:00:00', 'edit')`, [itemId, (oldMrp || 0) + 50]);
    const res = handlers['reports:vat'](null, start, end, 'mrp');
    const row = res.rows.find((r) => r.item_name === snap);
    console.log(`as-of: item ${itemId} '${snap}' mrp was ${oldMrp}, +50 edit at 2099 → resolved mrp=${row ? row.mrp : 'row missing'} (expect ${oldMrp})`);
    db.run(`DELETE FROM mrp_history WHERE source='edit'`);
  } else console.log('as-of: no sealed-bottle MRP sale to test');

  const tp = handlers['reports:tpSales'](null, start, end);
  const t = tp.reduce((a, r) => ({ tp: a.tp + r.tp_value, ntp: a.ntp + r.ntp_value, unk: a.unk + r.unk_value }), { tp: 0, ntp: 0, unk: 0 });
  console.log(`tpSales items=${tp.length} tp=${t.tp.toFixed(2)} ntp=${t.ntp.toFixed(2)} unknown=${t.unk.toFixed(2)}`);
  console.log('  sample:', JSON.stringify(tp.slice(0, 3)));

  // EOD standaloneBots field — poured-but-unbilled bar tickets.
  const today = new Date().toLocaleDateString('en-CA');
  const eod = handlers['reports:endOfDay'](null, today);
  console.log(`endOfDay standaloneBots=${Array.isArray(eod?.standaloneBots) ? eod.standaloneBots.length : 'MISSING FIELD'} sample=${JSON.stringify((eod?.standaloneBots || []).slice(0, 2))}`);

  // hide_non_tp suppression — ntp_lines must vanish from warnings.
  db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('hide_non_tp', 'true')`);
  const hidden = handlers['reports:vat'](null, start, end, 'billed');
  console.log(`hide_non_tp=true → warnings=${JSON.stringify(hidden.warnings)} (ntp_lines must be 0)`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
