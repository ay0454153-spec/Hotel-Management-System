// Read-only audit: TP/non-TP stock attribution coverage for the VAT report.
// Checks scm_item_code coverage, bill_item_id linkage on sale movements,
// exempt-pool machinery presence, and sample attribution on the sarovar DB.
const path = require('path');
const { loadProdCopy, all, one } = require('../tests/db-helpers');

(async () => {
  const db = await loadProdCopy(
    path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db'));

  console.log('== scm_item_code coverage (liquor SKUs) ==');
  console.log(all(db, `SELECT CASE WHEN scm_item_code IS NULL OR scm_item_code='' THEN 'none' ELSE 'set' END s, COUNT(*) n
                        FROM inventory_items WHERE is_liquor=1 GROUP BY s`));

  console.log('== purchases by excise_exempt ==');
  try { console.log(all(db, `SELECT COALESCE(excise_exempt,0) e, COUNT(*) n FROM purchases GROUP BY e`)); }
  catch (e) { console.log('no excise_exempt col:', e.message); }

  console.log('== sale movements: bill_item_id linkage ==');
  console.log(all(db, `SELECT CASE WHEN bill_item_id IS NULL THEN 'unlinked' ELSE 'linked' END s, COUNT(*) n
                        FROM stock_movements WHERE reference_type='bill' AND movement_type='out' GROUP BY s`));

  console.log('== sale movement reasons ==');
  console.log(all(db, `SELECT COALESCE(reason,'(blank)') rsn, COUNT(*) n
                        FROM stock_movements WHERE reference_type='bill' AND movement_type='out' GROUP BY rsn`));

  console.log('== exempt-tracked receipts (purchase vs manual in) ==');
  console.log(all(db, `SELECT reference_type, COUNT(*) n FROM stock_movements
                        WHERE movement_type='in' GROUP BY reference_type`));

  console.log('== sample: TP/NTP attribution on the 18 liquor bill lines ==');
  // Mirror the exempt-pool pass per item (chronological) for items that appear in sales.
  const items = all(db, `SELECT id, name FROM inventory_items WHERE is_liquor=1`);
  const exemptCol = one(db, `SELECT COUNT(*) c FROM pragma_table_info('purchases') WHERE name='excise_exempt'`).c > 0;
  const movs = all(db, `SELECT sm.id, sm.inventory_item_id, sm.movement_type, sm.quantity,
                          sm.reference_type, sm.reason, sm.bill_item_id,
                          ${exemptCol ? 'p.excise_exempt' : '0'} AS excise_exempt
                        FROM stock_movements sm
                        LEFT JOIN purchases p ON sm.reference_type='purchase' AND sm.reference_id=p.id
                        ORDER BY sm.id`);
  const pool = {};
  const attrib = {}; // movement_id -> exempt_out
  for (const it of items) pool[it.id] = 0;
  for (const m of movs) {
    if (m.movement_type === 'in') {
      const exempt = m.reference_type !== 'purchase' || Number(m.excise_exempt) === 1;
      if (exempt) pool[m.inventory_item_id] = (pool[m.inventory_item_id] || 0) + m.quantity;
    } else if (m.movement_type === 'out') {
      const rsn = (m.reason || '').toLowerCase().trim();
      const p0 = pool[m.inventory_item_id] || 0;
      const take = (rsn === 'clear_tp') ? 0 : (rsn === 'sale_ntp' || rsn === 'transfer_out' ? m.quantity : Math.min(p0, m.quantity));
      attrib[m.id] = take;
      pool[m.inventory_item_id] = p0 - take;
    }
  }
  const lines = all(db, `SELECT bi.id, bi.item_name_snapshot nm, bi.quantity qty, bi.line_total lt,
                           sm.id mid, sm.quantity mqty
                        FROM bill_items bi
                        JOIN stock_movements sm ON sm.bill_item_id = bi.id
                        JOIN inventory_items ii ON bi.inventory_item_id = ii.id
                        WHERE ii.is_liquor=1 LIMIT 10`);
  console.log(lines.map((l) => ({
    item: l.nm, line_qty: l.qty, move_qty: l.mqty,
    ntp_portion: attrib[l.mid] || 0,
    tp_portion: l.mqty - (attrib[l.mid] || 0),
  })));
})();
