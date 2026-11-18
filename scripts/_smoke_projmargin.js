// Read-only smoke of reports:projectedMargin SQL against the live deepali DB.
const initSqlJs = require('sql.js');
const fs = require('fs');
const DBP = process.env.HBD_DB || `${process.env.APPDATA}\\samindra\\clients\\hotel-deepali\\samindra.db`;

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const hasCol = (t, c) => { const s = db.prepare(`SELECT name FROM pragma_table_info('${t}')`); const cols = []; while (s.step()) cols.push(s.getAsObject().name); s.free(); return cols.includes(c); };
  const hasTbl = (t) => { const s = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`); s.bind([t]); const ok = s.step(); s.free(); return ok; };
  const lb = 30;
  const settingOf = (k) => { const s = db.prepare(`SELECT value FROM settings WHERE key=?`); s.bind([k]); const v = s.step() ? s.getAsObject().value : null; s.free(); return v; };
  const hideNtp = settingOf('hide_non_tp') === 'true';
  const mrpMode = settingOf('price_display_mode') === 'mrp';
  const hasExempt = hasCol('purchases', 'excise_exempt');
  const hasTierTbl = hasTbl('menu_item_prices');
  const hasRetQty = hasCol('bill_items', 'returned_quantity');
  const hasIsVoided = hasCol('bills', 'is_voided');
  const hasIsAvail = hasCol('menu_items', 'is_available');
  const hasShell = hasCol('inventory_items', 'is_parent_brand');
  const voidedSql = hasIsVoided ? 'AND COALESCE(b.is_voided,0)=0' : '';
  const retSql = hasRetQty ? ' - COALESCE(bi.returned_quantity,0)' : '';
  const exemptSql = (hideNtp && hasExempt) ? 'AND COALESCE(p.excise_exempt,0)=0' : '';
  const stmt = db.prepare(`
    SELECT ii.id AS item_id, ii.name, ii.bottle_size_ml, ii.cost_per_unit, ii.mrp,
           COALESCE(ii.current_stock,0) AS stock,
           lr.rate AS last_buy_rate, lr.invoice_date AS last_buy_date,
           sm.price AS menu_price, mt.price AS mrp_tier_price,
           lb.rate AS last_sold, lb.paid_at AS last_sold_date, vel.units AS units_lb
    FROM inventory_items ii
    LEFT JOIN (
      SELECT pi.inventory_item_id, pi.rate, p.invoice_date
      FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
      WHERE pi.inventory_item_id IS NOT NULL AND p.status != 'cancelled' ${exemptSql}
        AND (pi.inventory_item_id, p.invoice_date, p.id, pi.id) IN (
          SELECT pi2.inventory_item_id, MAX(p2.invoice_date), MAX(p2.id), MAX(pi2.id)
          FROM purchase_items pi2 JOIN purchases p2 ON p2.id = pi2.purchase_id
          WHERE p2.status != 'cancelled' ${exemptSql}
          GROUP BY pi2.inventory_item_id)
    ) lr ON lr.inventory_item_id = ii.id
    LEFT JOIN (
      SELECT inventory_item_id, MAX(id) AS mid FROM menu_items
      WHERE peg_size_ml IS NULL AND inventory_item_id IS NOT NULL
      ${hasIsAvail ? 'AND COALESCE(is_available,1)=1' : ''}
      GROUP BY inventory_item_id
    ) sml ON sml.inventory_item_id = ii.id
    LEFT JOIN menu_items sm ON sm.id = sml.mid
    ${hasTierTbl ? `LEFT JOIN menu_item_prices mt ON mt.menu_item_id = sml.mid AND mt.tier = 'mrp'` : 'LEFT JOIN (SELECT NULL AS menu_item_id, NULL AS price) mt ON 0'}
    LEFT JOIN (
      SELECT bi.inventory_item_id, bi.unit_price AS rate, b.paid_at
      FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
      WHERE bi.peg_size_ml IS NULL AND bi.inventory_item_id IS NOT NULL ${voidedSql}
        AND b.paid_at = (SELECT MAX(b2.paid_at) FROM bill_items bi2 JOIN bills b2 ON b2.id = bi2.bill_id
          WHERE bi2.inventory_item_id = bi.inventory_item_id AND bi2.peg_size_ml IS NULL ${voidedSql})
    ) lb ON lb.inventory_item_id = ii.id
    LEFT JOIN (
      SELECT bi.inventory_item_id, SUM(bi.quantity${retSql}) AS units
      FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
      WHERE bi.peg_size_ml IS NULL AND bi.inventory_item_id IS NOT NULL ${voidedSql}
        AND date(b.paid_at) >= date('now','localtime','-${lb} days')
      GROUP BY bi.inventory_item_id
    ) vel ON vel.inventory_item_id = ii.id
    WHERE ii.is_liquor = 1 ${hasShell ? 'AND COALESCE(ii.is_parent_brand,0) = 0' : ''}
    ORDER BY ii.name`);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  console.log('rows:', rows.length, '| mrpMode:', mrpMode, '| hasTier:', hasTierTbl, '| hasShell:', hasShell, '| hasVoided:', hasIsVoided, '| hasRetQty:', hasRetQty);
  const stock = rows.filter(r => r.stock >= 0.05);
  console.log('stocked rows:', stock.length);
  const unpriced = stock.filter(r => !(r.menu_price > 0 || r.mrp_tier_price > 0 || r.mrp > 0 || r.last_sold > 0));
  console.log('unpriced (all sources empty):', unpriced.map(r => r.name).join(' | ') || 'none');
  const noCost = stock.filter(r => !(r.last_buy_rate > 0 || r.cost_per_unit > 0));
  console.log('no-cost rows:', noCost.map(r => r.name).join(' | ') || 'none');
  console.log('sample:', JSON.stringify(stock.slice(0, 3).map(r => ({ n: r.name, stock: r.stock, buy: r.last_buy_rate, menu: r.menu_price, mrp: r.mrp, sold: r.last_sold, u30: r.units_lb })), null, 1));
  db.close();
})().catch(e => { console.error('SMOKE FAIL:', e.message); process.exit(1); });
