// READ-ONLY: MRP storage audit — inventory_items.mrp vs menu_item_prices tier='mrp'
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', process.argv[2] || 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const inv = all(`SELECT COUNT(*) n, SUM(CASE WHEN mrp IS NOT NULL AND mrp > 0 THEN 1 ELSE 0 END) with_mrp
                   FROM inventory_items WHERE is_liquor = 1`)[0]
  const tiers = all(`SELECT COUNT(*) n FROM menu_item_prices WHERE tier='mrp'`)[0]
  const sealedRows = all(`SELECT COUNT(*) n FROM menu_items mi JOIN inventory_items ii ON ii.id=mi.inventory_item_id
                          WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1`)[0]
  const sealedWithTier = all(`SELECT COUNT(*) n FROM menu_items mi JOIN inventory_items ii ON ii.id=mi.inventory_item_id
                              JOIN menu_item_prices mp ON mp.menu_item_id=mi.id AND mp.tier='mrp'
                              WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1`)[0]
  const mismatches = all(`SELECT ii.id, ii.name, ii.mrp AS inv_mrp, mp.price AS tier_mrp
                          FROM menu_items mi
                          JOIN inventory_items ii ON ii.id = mi.inventory_item_id
                          JOIN menu_item_prices mp ON mp.menu_item_id = mi.id AND mp.tier='mrp'
                          WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1
                            AND ABS(COALESCE(ii.mrp,0) - mp.price) > 0.001 LIMIT 10`)
  const liquorNoMrp = all(`SELECT ii.id, ii.name FROM inventory_items ii
                           WHERE ii.is_liquor=1 AND (ii.mrp IS NULL OR ii.mrp <= 0)
                             AND COALESCE(ii.is_parent_brand,0)=0 LIMIT 10`)
  const missing = all(`SELECT COUNT(*) n,
                       SUM(CASE WHEN parent_item_id IS NOT NULL THEN 1 ELSE 0 END) sub,
                       SUM(CASE WHEN parent_item_id IS NULL THEN 1 ELSE 0 END) parent
                       FROM inventory_items WHERE is_liquor=1 AND (mrp IS NULL OR mrp<=0)`)[0]
  const parentHasMrp = all(`SELECT COUNT(*) n FROM inventory_items c
                            JOIN inventory_items pa ON pa.id = c.parent_item_id
                            WHERE c.is_liquor=1 AND (c.mrp IS NULL OR c.mrp<=0) AND pa.mrp > 0`)[0]
  const mode = all(`SELECT value FROM settings WHERE key='price_display_mode'`)[0]
  const costs = all(`SELECT COUNT(*) n,
                     SUM(CASE WHEN cost_per_unit > 0 THEN 1 ELSE 0 END) with_cost,
                     SUM(CASE WHEN cost_per_unit IS NULL THEN 1 ELSE 0 END) null_cost,
                     SUM(CASE WHEN cost_per_unit = 0 THEN 1 ELSE 0 END) zero_cost
                     FROM inventory_items WHERE is_liquor=1`)[0]
  const buyRates = all(`SELECT COUNT(DISTINCT pi.inventory_item_id) n FROM purchase_items pi
                        JOIN purchases p ON p.id=pi.purchase_id
                        JOIN inventory_items ii ON ii.id=pi.inventory_item_id
                        WHERE ii.is_liquor=1 AND p.status != 'cancelled' AND pi.rate > 0`)[0]
  const menuLinked = all(`SELECT COUNT(*) n, SUM(CASE WHEN ii.cost_per_unit > 0 THEN 1 ELSE 0 END) costed
                          FROM menu_items mi JOIN inventory_items ii ON ii.id=mi.inventory_item_id
                          WHERE ii.is_liquor=1`)[0]
  const purchases = all(`SELECT COUNT(*) n, SUM(CASE WHEN status='confirmed' THEN 1 ELSE 0 END) conf FROM purchases`)[0]
  const plines = all(`SELECT COUNT(*) n, SUM(CASE WHEN rate > 0 THEN 1 ELSE 0 END) rated FROM purchase_items`)[0]
  const nonLiqCosts = all(`SELECT COUNT(*) n, SUM(CASE WHEN cost_per_unit > 0 THEN 1 ELSE 0 END) costed
                           FROM inventory_items WHERE COALESCE(is_liquor,0)=0`)[0]
  const menuNonLiq = all(`SELECT COUNT(*) n, SUM(CASE WHEN ii.cost_per_unit > 0 THEN 1 ELSE 0 END) costed
                          FROM menu_items mi JOIN inventory_items ii ON ii.id=mi.inventory_item_id
                          WHERE COALESCE(ii.is_liquor,0)=0`)[0]
  const menuUnlinked = all(`SELECT COUNT(*) n FROM menu_items mi
                            LEFT JOIN inventory_items ii ON ii.id=mi.inventory_item_id
                            WHERE mi.inventory_item_id IS NULL`)[0]
  console.log(JSON.stringify({ liquorSkus: inv, mrpTierRows: tiers, sealedMenuRows: sealedRows, sealedWithMrpTier: sealedWithTier, mismatches, liquorNoMrp, missingMrpBreakdown: missing, missingWhereParentHasMrp: parentHasMrp, priceMode: mode, liquorCosts: costs, skusWithBuyRate: buyRates, menuLinkedLiquor: menuLinked, purchases, purchaseLines: plines, nonLiquorCosts: nonLiqCosts, menuNonLiquorLinked: menuNonLiq, menuUnlinked }, null, 1))
  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
