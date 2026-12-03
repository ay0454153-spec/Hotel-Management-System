// electron/ipc/reports.js
const { ipcMain } = require('electron');
const { getDb } = require('../../database/db');
const { visClause } = require('../utils/ledger');
const { getSaleLinePools, buildExciseDataset, closingAt } = require('../../services/excise/ExciseReportService');
const { normalizeUnit } = require('../../services/stock/RecipeService');
const { deniedFor } = require('../utils/guard');

function registerReportsHandlers() {
  ipcMain.handle('reports:dashboard', () => {
    const deny = deniedFor('reports:dashboard');
    if (deny) return deny;
    const db = getDb();
    try {
      // Local date — toISOString() is UTC and reports yesterday's sales as
      // "today" between 00:00–05:30 IST (paid_at is stored localtime).
      const today = new Date().toLocaleDateString('en-CA');

      const todaySalesStmt = db.prepare(
            `SELECT COALESCE(SUM(grand_total),0) as total, COUNT(*) as count FROM bills WHERE date(paid_at)=date(?) AND COALESCE(is_voided,0)=0 ${visClause(db, 'bills')}`
    );
    todaySalesStmt.bind([today]);
    todaySalesStmt.step();
    const todaySales = todaySalesStmt.getAsObject();
    todaySalesStmt.free();

    const activeTablesStmt = db.prepare(
      `SELECT COUNT(*) as count FROM tables WHERE status IN ('occupied','billing') ${visClause(db, 'tables')}`
    );
    activeTablesStmt.step();
    const activeTables = activeTablesStmt.getAsObject();
    activeTablesStmt.free();

    const lowStockStmt = db.prepare(
      "SELECT COUNT(*) as count FROM inventory_items WHERE current_stock <= min_stock_level"
    );
    lowStockStmt.step();
    const lowStock = lowStockStmt.getAsObject();
    lowStockStmt.free();

    const barLowStockStmt = db.prepare(
      "SELECT COUNT(*) as count FROM inventory_items WHERE current_stock <= min_stock_level AND is_liquor = 1"
    );
    barLowStockStmt.step();
    const barLowStock = barLowStockStmt.getAsObject();
    barLowStockStmt.free();

    const kitchenLowStockStmt = db.prepare(
      "SELECT COUNT(*) as count FROM inventory_items WHERE current_stock <= min_stock_level AND is_liquor = 0"
    );
    kitchenLowStockStmt.step();
    const kitchenLowStock = kitchenLowStockStmt.getAsObject();
    kitchenLowStockStmt.free();

    const pendingKotStmt = db.prepare(
      `SELECT COUNT(*) as count FROM kot_tickets k LEFT JOIN orders o ON k.order_id = o.id WHERE k.status IN ('new','preparing') ${visClause(db, 'orders', 'o')}`
    );
    pendingKotStmt.step();
    const pendingKot = pendingKotStmt.getAsObject();
    pendingKotStmt.free();

    const pendingBarStmt = db.prepare(
      `SELECT COUNT(*) as count FROM bar_orders bo LEFT JOIN orders o ON bo.order_id = o.id WHERE bo.status IN ('new','preparing') ${visClause(db, 'orders', 'o')}`
    );
    pendingBarStmt.step();
    const pendingBar = pendingBarStmt.getAsObject();
    pendingBarStmt.free();

    // Outstanding = grand_total minus completed collections — a partially
    // collected khata bill must show only what is still owed.
    const khataPendingStmt = db.prepare(`
      SELECT
        COUNT(*) as count,
        COALESCE(SUM(b.grand_total - COALESCE(pc.collected, 0)), 0) as amount
      FROM bills b
      LEFT JOIN (SELECT bill_id, SUM(amount) as collected FROM payments WHERE status = 'completed' GROUP BY bill_id) pc
        ON pc.bill_id = b.id
      WHERE b.khata_status = 'pending' ${visClause(db, 'bills', 'b')}
    `);
    khataPendingStmt.step();
    const khataPending = khataPendingStmt.getAsObject();
    khataPendingStmt.free();

    // Weekly revenue (last 7 days)
    const weeklyRevenueStmt = db.prepare(`
      SELECT date(paid_at) as date, SUM(grand_total) as total
      FROM bills
      WHERE paid_at >= datetime('now','-7 days','localtime') AND COALESCE(is_voided,0)=0 ${visClause(db, 'bills')}
      GROUP BY date(paid_at)
      ORDER BY date ASC
    `);
    const weeklyRevenue = [];
    while (weeklyRevenueStmt.step()) {
      weeklyRevenue.push(weeklyRevenueStmt.getAsObject());
    }
    weeklyRevenueStmt.free();

    // Top items (last 30 days)
    const topItemsStmt = db.prepare(`
      SELECT oi.item_name, SUM(oi.quantity) as qty_sold, SUM(oi.quantity * oi.unit_price) as revenue
      FROM order_items oi
      JOIN orders o ON oi.order_id=o.id
      LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
      WHERE o.status='paid' AND COALESCE(b.paid_at, b.billed_at, o.updated_at) >= datetime('now','-30 days','localtime') ${visClause(db, 'orders', 'o')}
      GROUP BY oi.item_name
      ORDER BY revenue DESC
      LIMIT 8
    `);
    const topItems = [];
    while (topItemsStmt.step()) {
      topItems.push(topItemsStmt.getAsObject());
    }
    topItemsStmt.free();

    // Low stock items
    const lowStockItemsStmt = db.prepare(`
      SELECT name, current_stock, min_stock_level, unit
      FROM inventory_items WHERE current_stock <= min_stock_level
      ORDER BY (current_stock / MAX(min_stock_level, 0.01)) ASC
      LIMIT 5
    `);
    const lowStockItems = [];
    while (lowStockItemsStmt.step()) {
      lowStockItems.push(lowStockItemsStmt.getAsObject());
    }
    lowStockItemsStmt.free();

    // Recent transactions
    const recentBillsStmt = db.prepare(`
      SELECT b.bill_number, b.grand_total, b.payment_method, b.paid_at, b.is_voided, COALESCE(b.table_label, t.table_number) as table_number
      FROM bills b
      LEFT JOIN orders o ON b.order_id=o.id
      LEFT JOIN tables t ON o.table_id=t.id
      WHERE 1=1 ${visClause(db, 'bills', 'b')}
      ORDER BY b.paid_at DESC LIMIT 8
    `);
    const recentBills = [];
    while (recentBillsStmt.step()) {
      recentBills.push(recentBillsStmt.getAsObject());
    }
    recentBillsStmt.free();

    // Generated-but-unpaid bills are invisible to paid_at-keyed totals —
    // surface them so dead revenue can't hide.
    const unpaidBillsStmt = db.prepare(`
      SELECT COUNT(*) as count, COALESCE(SUM(grand_total), 0) as amount
      FROM bills
      WHERE paid_at IS NULL AND COALESCE(is_voided,0)=0 ${visClause(db, 'bills')}
    `);
    unpaidBillsStmt.step();
    const unpaidBills = unpaidBillsStmt.getAsObject();
    unpaidBillsStmt.free();

    return {
      todaySales: todaySales?.total || 0,
      todayOrders: todaySales?.count || 0,
      activeTables: activeTables?.count || 0,
      unpaidBilledCount: unpaidBills?.count || 0,
      unpaidBilledAmount: unpaidBills?.amount || 0,
      lowStock: lowStock?.count || 0,
      barLowStock: barLowStock?.count || 0,
      kitchenLowStock: kitchenLowStock?.count || 0,
      pendingKot: pendingKot?.count || 0,
      pendingBar: pendingBar?.count || 0,
      khataPending: khataPending?.amount || 0,
      khataPendingCount: khataPending?.count || 0,
      weeklyRevenue,
      topItems,
      lowStockItems,
      recentBills,
    };
    } catch (e) {
      console.error('reports:dashboard error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  ipcMain.handle('reports:salesByDate', (_, startDate, endDate) => {
    const deny = deniedFor('reports:salesByDate');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT date(paid_at) as date,
        SUM(grand_total) as total,
        COUNT(*) as bill_count,
        SUM(gst_amount) as gst_total,
        SUM(discount_amount) as discount_total
      FROM bills
      WHERE date(paid_at) BETWEEN date(?) AND date(?) AND COALESCE(is_voided,0)=0 ${visClause(db, 'bills')}
      GROUP BY date(paid_at)
      ORDER BY date ASC
    `);
    stmt.bind([startDate, endDate]);
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
    } catch (e) {
      console.error('reports:salesByDate error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Payment-wise Sales — reads the payments LEDGER per leg, not
  // bills.payment_method (which only remembers the last method used: a
  // cash+UPI split hid one leg under the other). Part = a bill settled by
  // more than one leg, or not yet fully covered — flagged so the owner can
  // spot split/partial collections. Khata shows as outstanding credit.
  ipcMain.handle('reports:paymentMethods', (_, startDate, endDate) => {
    const deny = deniedFor('reports:paymentMethods');
    if (deny) return deny;
    const db = getDb();
    try {
      const q = (sql, p = []) => {
        const st = db.prepare(sql); st.bind(p);
        const r = []; while (st.step()) r.push(st.getAsObject());
        st.free(); return r;
      };
      const vis = visClause(db, 'bills', 'b');
      const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

      // Every money leg in range (completed receipts + refunds), non-voided.
      const legs = q(`
        SELECT p.bill_id, p.method, p.amount, p.status, b.grand_total
        FROM payments p JOIN bills b ON b.id = p.bill_id
        WHERE date(COALESCE(p.completed_at, p.created_at)) BETWEEN date(?) AND date(?)
          AND COALESCE(b.is_voided,0)=0 ${vis}`, [startDate, endDate]);

      // Whole-bill settlement state for every bill touched in range — legs
      // may span days, so judge 'part' on the full ledger, not this window.
      const billPaid = new Map();
      for (const r of q(`
        SELECT bill_id,
          SUM(CASE WHEN status='completed' THEN amount WHEN status='refunded' THEN -amount ELSE 0 END) AS paid,
          SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS legs
        FROM payments GROUP BY bill_id`)) billPaid.set(r.bill_id, r);

      // Khata (credit) bills raised in range — no sale-time payment row.
      const khata = q(`
        SELECT b.id, b.grand_total,
          COALESCE((SELECT SUM(CASE WHEN p.status='completed' THEN p.amount WHEN p.status='refunded' THEN -p.amount ELSE 0 END)
                    FROM payments p WHERE p.bill_id = b.id), 0) AS collected
        FROM bills b
        WHERE b.payment_method='khata' AND COALESCE(b.is_voided,0)=0
          AND date(b.paid_at) BETWEEN date(?) AND date(?) ${vis}`, [startDate, endDate]);

      // Legacy safety net — paid non-khata bills with NO payment rows at all
      // (pre-ledger data) still show under their stamped method.
      const legacy = q(`
        SELECT b.id, b.payment_method, b.grand_total
        FROM bills b
        WHERE date(b.paid_at) BETWEEN date(?) AND date(?) AND COALESCE(b.is_voided,0)=0 ${vis}
          AND COALESCE(b.payment_method,'cash') <> 'khata'
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.bill_id = b.id AND p.status='completed')`,
        [startDate, endDate]);

      const rows = new Map();
      const row = (m) => {
        if (!rows.has(m)) rows.set(m, { payment_method: m, _bills: new Set(), _part: new Set(), total: 0, part_total: 0 });
        return rows.get(m);
      };
      ['cash', 'upi', 'card', 'khata'].forEach(row); // canonical modes always present

      const gtOf = new Map();
      const signed = (l) => (l.status === 'completed' ? 1 : -1) * (Number(l.amount) || 0);
      for (const l of legs) {
        gtOf.set(l.bill_id, Number(l.grand_total) || 0);
        if (l.status !== 'completed' && l.status !== 'refunded') continue;
        const r = row(l.method || 'cash');
        r.total += signed(l);
        if (l.status === 'completed') r._bills.add(l.bill_id);
      }
      // part = multi-leg or under-settled bill; tag every mode that carried
      // its in-range money.
      for (const l of legs) {
        if (l.status !== 'completed' && l.status !== 'refunded') continue;
        const info = billPaid.get(l.bill_id) || { paid: 0, legs: 0 };
        const gt = gtOf.get(l.bill_id) || 0;
        if (info.legs > 1 || Number(info.paid) < gt - 0.005) {
          const r = row(l.method || 'cash');
          r._part.add(l.bill_id);
          r.part_total += signed(l);
        }
      }
      for (const b of legacy) {
        const r = row(b.payment_method || 'cash');
        r.total += Number(b.grand_total) || 0;
        r._bills.add(b.id);
      }
      for (const k of khata) {
        const r = row('khata');
        const out = Math.max(0, (Number(k.grand_total) || 0) - (Number(k.collected) || 0));
        r.total += out;
        r._bills.add(k.id);
        if (k.collected > 0.005 && out > 0.005) { r._part.add(k.id); r.part_total += out; }
      }

      const ORDER = { cash: 0, upi: 1, card: 2, khata: 3, room: 4 };
      return [...rows.values()]
        .map(r => ({
          payment_method: r.payment_method,
          count: r._bills.size,
          total: round2(r.total),
          part_count: r._part.size,
          part_total: round2(r.part_total),
        }))
        .sort((a, b) => (ORDER[a.payment_method] ?? 9) - (ORDER[b.payment_method] ?? 9) || b.total - a.total);
    } catch (e) {
      console.error('reports:paymentMethods error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  ipcMain.handle('reports:topProducts', (_, startDate, endDate, limit) => {
    const deny = deniedFor('reports:topProducts');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT oi.item_name, mi.price as current_price,
        MIN(COALESCE(c.name,'Uncategorised')) as category,
        SUM(oi.quantity) as qty_sold,
        -- Volume sold: peg lines qty×peg ml, sealed lines qty×bottle ml.
        -- bottle_size_ml lets panels convert to bottle-equivalents
        -- (the register-book unit) instead of raw line counts.
        SUM(oi.quantity * COALESCE(NULLIF(mi.peg_size_ml, 0), ii.bottle_size_ml, 0)) as ml_sold,
        MIN(ii.bottle_size_ml) as bottle_size_ml,
        SUM(oi.quantity * oi.unit_price) as revenue
      FROM order_items oi
      JOIN orders o ON oi.order_id=o.id
      LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
      LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
      LEFT JOIN inventory_items ii ON mi.inventory_item_id=ii.id
      LEFT JOIN categories c ON mi.category_id=c.id
      WHERE o.status='paid' AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) BETWEEN date(?) AND date(?) ${visClause(db, 'orders', 'o')}
      GROUP BY oi.item_name
      ORDER BY revenue DESC
      LIMIT ?
    `);
    stmt.bind([startDate, endDate, limit || 10]);
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
    } catch (e) {
      console.error('reports:topProducts error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  ipcMain.handle('reports:categoryRevenue', (_, startDate, endDate) => {
    const deny = deniedFor('reports:categoryRevenue');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT COALESCE(c.name,'Uncategorised') as category, c.icon,
        SUM(oi.quantity * oi.unit_price) as revenue,
        SUM(oi.quantity) as qty
      FROM order_items oi
      JOIN orders o ON oi.order_id=o.id
      LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
      LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
      LEFT JOIN categories c ON mi.category_id=c.id
      WHERE o.status='paid' AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) BETWEEN date(?) AND date(?) ${visClause(db, 'orders', 'o')}
      GROUP BY c.id
      ORDER BY revenue DESC
    `);
    stmt.bind([startDate, endDate]);
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
    } catch (e) {
      console.error('reports:categoryRevenue error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Inventory valuation — optionally AS-OF a date. Stock is backward-replayed
  // from current_stock through stock_movements (same in/out-only signing the
  // register's closingAt uses — transfers net zero item-wide, adjustment-kind
  // rows stay the documented residual). Cost resolves as-of the same date
  // from cost_history so a valuation for last month uses last month's rates.
  // No date = today, which collapses to live stock × latest cost.
  ipcMain.handle('reports:inventoryValue', (_, asOfDate) => {
    const deny = deniedFor('reports:inventoryValue');
    if (deny) return deny;
    const db = getDb();
    try {
      const useAsOf = typeof asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate);
      // Net movement AFTER the as-of date per item (in +, out −) — reversal-
      // pair rows excluded on both sides, exactly like the excise dataset.
      const netAfter = new Map();
      if (useAsOf) {
        const mv = db.prepare(`
          SELECT inventory_item_id,
                 SUM(CASE WHEN movement_type = 'in' THEN quantity
                          WHEN movement_type = 'out' THEN -quantity ELSE 0 END) AS net
          FROM stock_movements
          WHERE date(created_at) > date(?)
            AND COALESCE(is_reversal, 0) = 0
            AND id NOT IN (SELECT related_movement_id FROM stock_movements
                           WHERE is_reversal = 1 AND related_movement_id IS NOT NULL)
            AND movement_type IN ('in', 'out')
          GROUP BY inventory_item_id`);
        mv.bind([asOfDate]);
        while (mv.step()) {
          const r = mv.getAsObject();
          netAfter.set(Number(r.inventory_item_id), Number(r.net) || 0);
        }
        mv.free();
      }
      // Cost history — latest row per item at or before the as-of instant.
      // Without a date the effective instant is "now", i.e. the newest entry.
      let histRows = [];
      try {
        const hq = db.prepare(`
          SELECT inventory_item_id, cost_per_unit, recorded_at
          FROM cost_history ORDER BY inventory_item_id, recorded_at, id`);
        const byItemHist = new Map();
        while (hq.step()) {
          const r = hq.getAsObject();
          if (!byItemHist.has(r.inventory_item_id)) byItemHist.set(r.inventory_item_id, []);
          byItemHist.get(r.inventory_item_id).push(r);
        }
        hq.free();
        histRows = byItemHist;
      } catch (_) { /* pre-v116 schema — no history */ }
      const costAsOf = (itemId, ts) => {
        const rows = histRows.get(itemId);
        if (!rows || !rows.length) return null;
        if (!ts) return rows[rows.length - 1].cost_per_unit;
        let best = null;
        for (const r of rows) {
          if (r.recorded_at <= ts) best = r.cost_per_unit;
          else break;
        }
        return best;
      };
      const cutoff = useAsOf ? asOfDate + ' 23:59:59' : null;
      const stmt = db.prepare('SELECT id, name, current_stock, cost_per_unit, unit FROM inventory_items');
      const items = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        const id = Number(row.id);
        const stockNow = Number(row.current_stock) || 0;
        const stockAt = useAsOf ? stockNow - (netAfter.get(id) || 0) : stockNow;
        const cost = costAsOf(id, cutoff) ?? (Number(row.cost_per_unit) || 0);
        items.push({
          name: row.name,
          current_stock: Math.round(stockAt * 1000) / 1000,
          cost_per_unit: cost,
          unit: row.unit,
        });
      }
      stmt.free();
      const totalValue = items.reduce((s, i) => s + i.current_stock * (i.cost_per_unit || 0), 0);
      return { items, totalValue, as_of: asOfDate || null };
    } catch (e) {
      console.error('reports:inventoryValue error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  ipcMain.handle('reports:liquorMargin', (_, startDate, endDate) => {
    const deny = deniedFor('reports:liquorMargin');
    if (deny) return deny;
    const db = getDb();
    try {
      // Channel-aware margin. Three moving parts:
      //   1. Row-level sales (no SQL aggregation) — channel splits are
      //      per-bill-line, so grouping must happen in JS after attribution.
      //   2. Pool attribution comes from getSaleLinePools — the SAME exempt-
      //      pool replay the excise registers use, so the margin report never
      //      disagrees with the register about which bottle was TP vs NTP.
      //   3. Cost resolves as-of the sale datetime PER CHANNEL: purchase rows
      //      carry their excise visibility (exempt→ntp, tracked→tp); channel-
      //      less rows (master edits, baselines) apply to both. Fallback:
      //      as-of → live master cost → latest purchase rate.
      const tableExists = (name) => {
        try {
          const q = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
          q.bind([name]);
          const found = q.step();
          q.free();
          return !!found;
        } catch (_) { return false }
      };
      const hasCostHist = tableExists('cost_history');
      const hasMrpHist = tableExists('mrp_history');
      const hasChannel = hasCostHist && (() => {
        try {
          const q = db.prepare("SELECT 1 FROM pragma_table_info('cost_history') WHERE name='channel'");
          const f = q.step(); q.free(); return !!f;
        } catch (_) { return false }
      })();
      const saleTs = "COALESCE(b.paid_at, b.billed_at, o.updated_at)";
      const mrpAsof = hasMrpHist
        ? `(SELECT mh.mrp FROM mrp_history mh WHERE mh.inventory_item_id = ii.id AND mh.recorded_at <= ${saleTs} ORDER BY mh.recorded_at DESC, mh.id DESC LIMIT 1)`
        : 'NULL';
      const mrpRate = `COALESCE(${mrpAsof}, ii.mrp)`;
      const mrpScaled = `CASE
            WHEN mi.peg_size_ml IS NULL OR mi.peg_size_ml = 0 THEN ${mrpRate}
            WHEN ii.bottle_size_ml > 0 THEN ${mrpRate} / ii.bottle_size_ml * mi.peg_size_ml
            ELSE NULL
          END`;
      const stmt = db.prepare(`
      SELECT
        oi.id as order_item_id,
        mi.id as menu_item_id,
        mi.name as item_name,
        ii.name as brand_name,
        ii.id as inventory_item_id,
        ii.bottle_size_ml,
        ii.mrp,
        ii.cost_per_unit,
        ii.unit as stock_unit,
        ii.purchase_unit,
        ii.conversion_qty,
        lr.rate as buy_rate,
        mi.price as menu_price,
        mi.peg_size_ml,
        ii.commission_type,
        ii.commission_value,
        oi.quantity,
        oi.unit_price,
        ${saleTs} as sale_ts,
        oi.quantity * COALESCE(NULLIF(mi.peg_size_ml, 0), ii.bottle_size_ml, 0) as row_ml,
        oi.quantity * oi.unit_price as row_revenue,
        oi.quantity * (${mrpScaled}) as row_mrp
      FROM order_items oi
      JOIN orders o ON oi.order_id = o.id
      LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
      JOIN menu_items mi ON oi.menu_item_id = mi.id
      JOIN inventory_items ii ON mi.inventory_item_id = ii.id
      LEFT JOIN (
        SELECT pi.inventory_item_id, pi.rate
        FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
        WHERE pi.inventory_item_id IS NOT NULL AND p.status != 'cancelled' AND pi.rate > 0
          AND (pi.inventory_item_id, p.invoice_date, p.id, pi.id) IN (
            SELECT pi2.inventory_item_id, MAX(p2.invoice_date), MAX(p2.id), MAX(pi2.id)
            FROM purchase_items pi2 JOIN purchases p2 ON p2.id = pi2.purchase_id
            WHERE p2.status != 'cancelled'
            GROUP BY pi2.inventory_item_id)
      ) lr ON lr.inventory_item_id = ii.id
      WHERE o.status = 'paid'
        AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) BETWEEN date(?) AND date(?)
        AND ii.is_liquor = 1 ${visClause(db, 'orders', 'o')}
      `);
      stmt.bind([startDate, endDate]);
      const lines = [];
      while (stmt.step()) lines.push(stmt.getAsObject());
      stmt.free();

      // Cost history in memory — tiny table (one row per price event);
      // per-(item, channel) ascending by time for as-of binary resolution.
      const costByItem = new Map(); // iid → [{recorded_at, cost, channel, id}]
      if (hasCostHist) {
        try {
          const q = db.prepare(`SELECT inventory_item_id, cost_per_unit, recorded_at${hasChannel ? ', channel' : ", NULL as channel"}, id, source FROM cost_history ORDER BY recorded_at, id`);
          while (q.step()) {
            const r = q.getAsObject();
            const iid = Number(r.inventory_item_id);
            if (!costByItem.has(iid)) costByItem.set(iid, []);
            costByItem.get(iid).push({ at: String(r.recorded_at), cost: Number(r.cost_per_unit), channel: r.channel || null, id: Number(r.id), source: r.source || null });
          }
          q.free();
        } catch (_) { /* absent on pre-v116 schemas */ }
      }
      // As-of cost per channel: latest row ≤ saleTs, skipping rows of the
      // OTHER channel. Newer information always wins (a later channel-less
      // master edit is the operator correcting cost); channel-specific rows
      // only break same-timestamp ties. List is time-ascending.
      // Returns the winning ROW (not just the cost) — the source matters:
      // purchase-confirm writes pack-priced rates for case-bought items
      // (rate × conversion_qty = per-BOX), while baselines and manual cost
      // entries are per stock unit. The report prices per bottle, so only
      // purchase-sourced rows on pack-converted items get divided back down.
      const costAsof = (iid, channel, ts) => {
        const list = costByItem.get(Number(iid));
        if (!list || !list.length) return null;
        let best = null;
        for (const r of list) {
          if (r.at > ts) break;
          if (channel && r.channel && r.channel !== channel) continue;
          best = r; // time-ascending — the last qualifying row is the resolution
        }
        return best;
      };
      const canonU = (u) => normalizeUnit(u || '').toLowerCase().replace(/s$/, '');
      // Per-bottle normalization: pack-purchased items (stock unit ≠ purchase
      // unit, conversion_qty > 1) store purchase-derived costs per PACK.
      const perBottle = (cost, source, ln) => {
        // purchase + purchase_backfill rows both store the pack-priced rate
        // (rate × conversion_qty); baseline/manual rows are per stock unit.
        if (cost == null || !source || !source.startsWith('purchase')) return cost;
        const conv = Number(ln.conversion_qty) || 0;
        const stockU = canonU(ln.stock_unit), packU = canonU(ln.purchase_unit);
        if (packU && conv > 1 && stockU && stockU !== packU) return cost / conv;
        return cost;
      };

      // Pool attribution — bill_item → {qty, ntp} from the excise replay,
      // bridged onto order items. Share, not absolute qty, is what transfers
      // (stock units vs sale units differ on peg rows).
      let linePools = new Map();
      try { linePools = getSaleLinePools(db) || new Map(); } catch (_) { /* excise replay unavailable */ }
      const bridge = new Map(); // order_item_id → {qty, ntp}
      try {
        const q = db.prepare('SELECT id, order_item_id FROM bill_items WHERE order_item_id IS NOT NULL');
        while (q.step()) {
          const r = q.getAsObject();
          const lp = linePools.get(Number(r.id));
          if (!lp || !lp.qty) continue;
          const key = Number(r.order_item_id);
          const cur = bridge.get(key) || { qty: 0, ntp: 0 };
          cur.qty += Number(lp.qty) || 0;
          cur.ntp += Number(lp.ntp) || 0;
          bridge.set(key, cur);
        }
        q.free();
      } catch (_) { /* bill_items absent on minimal schemas */ }

      // Aggregate per menu_item × channel. A line with no attribution (data
      // drift, never-consumed rows) lands in channel NULL — displayed untagged,
      // costed channel-less, exactly like the pre-split report.
      const groups = new Map(); // `${menu_item_id}|${channel}` → agg
      for (const ln of lines) {
        const split = bridge.get(Number(ln.order_item_id));
        const shares = [];
        if (split && split.qty > 0) {
          const ntpShare = Math.min(1, Math.max(0, (split.ntp || 0) / split.qty));
          if (ntpShare > 0.0001) shares.push({ channel: 'ntp', share: ntpShare });
          if (ntpShare < 0.9999) shares.push({ channel: 'tp', share: 1 - ntpShare });
        }
        if (!shares.length) shares.push({ channel: null, share: 1 });

        const peg = Number(ln.peg_size_ml) || 0;
        const btl = Number(ln.bottle_size_ml) || 0;
        const scale = (rate) => {
          if (rate == null) return null;
          if (!peg) return rate;
          return btl > 0 ? rate / btl * peg : null;
        };
        for (const { channel, share } of shares) {
          const key = `${ln.menu_item_id}|${channel || ''}`;
          if (!groups.has(key)) {
            groups.set(key, {
              item_name: ln.item_name, brand_name: ln.brand_name,
              inventory_item_id: ln.inventory_item_id, bottle_size_ml: ln.bottle_size_ml,
              mrp: ln.mrp, cost_per_unit: ln.cost_per_unit, buy_rate: ln.buy_rate,
              menu_price: ln.menu_price, peg_size_ml: ln.peg_size_ml,
              commission_type: ln.commission_type, commission_value: ln.commission_value,
              channel,
              units_sold: 0, ml_sold: 0, revenue: 0, total_cost: 0, total_mrp: 0,
              costKnown: false,
            });
          }
          const g = groups.get(key);
          const qShare = Number(ln.quantity) * share;
          const ts = String(ln.sale_ts || '');
          // Channel-aware rate → channel-less as-of → live master → latest buy.
          // History rows win as whole rows so a purchase-sourced rate keeps
          // its pack-pricing provenance into perBottle normalization.
          const rowCh = channel ? costAsof(ln.inventory_item_id, channel, ts) : null;
          const rowAny = costAsof(ln.inventory_item_id, null, ts);
          const master = Number(ln.cost_per_unit) || 0;
          const fallback = master > 0 ? master : (Number(ln.buy_rate) || null);
          const win = rowCh || rowAny;
          const rate = win ? perBottle(win.cost, win.source, ln) : fallback;
          // Unknown cost ≠ zero cost — the panel must not show ₹0 for a brand
          // that simply has no rate data anywhere in the chain.
          if (rate != null) g.costKnown = true;
          const scaled = scale(rate);
          const cost = scaled == null ? 0 : qShare * scaled;

          g.units_sold += qShare;
          g.ml_sold += (Number(ln.row_ml) || 0) * share;
          g.revenue += (Number(ln.row_revenue) || 0) * share;
          g.total_cost += cost;
          g.total_mrp += (Number(ln.row_mrp) || 0) * share;
        }
      }
      const rows = [...groups.values()].map(g => ({
        ...g,
        total_margin: g.revenue - g.total_cost,
        mrp_margin: g.total_mrp - g.revenue,
        avg_cost_per_unit: g.units_sold > 0 ? g.total_cost / g.units_sold : null,
        avg_mrp_per_unit: g.units_sold > 0 ? g.total_mrp / g.units_sold : null,
        avg_sell_per_unit: g.units_sold > 0 ? g.revenue / g.units_sold : null,
      }));
      rows.sort((a, b) => (b.total_margin || 0) - (a.total_margin || 0));
      return rows;
    } catch (e) {
      console.error('reports:liquorMargin error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Stock summary — range stock book per liquor item:
  //   Opening (= previous close at the day before start) + Receipts + Returns
  //   − Sales − Breakage − Other Out ± Adjustments = Closing.
  // Opening/closing replay through the SAME closingAt machinery the daily
  // register uses, so the report chains exactly with the register's close.
  // Adjustments are the honest balancing residual — adjustment-kind movements
  // are not delta-quantifiable (documented excise limitation), so anything the
  // known buckets can't explain lands there instead of silently breaking the
  // arithmetic.
  ipcMain.handle('reports:stockSummary', (_, startDate, endDate, scope) => {
    const deny = deniedFor('reports:stockSummary');
    if (deny) return deny;
    const db = getDb();
    try {
      // Day before the range — opening IS the previous day's closing.
      const d0 = new Date(startDate + 'T00:00:00');
      d0.setDate(d0.getDate() - 1);
      const before = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
      const kitchen = scope === 'kitchen';
      const rows = [];

      if (!kitchen) {
        // LIQUOR — replay through the same machinery as the daily register.
        const ds = buildExciseDataset(db);
        for (const item of ds.items) {
          const opening = closingAt(ds, item, before);
          const closing = closingAt(ds, item, endDate);
          const movs = (ds.byItem.get(item.id) || [])
            .filter((m) => m.move_date >= startDate && m.move_date <= endDate);
          const sum = (pred) => movs.filter(pred).reduce((s, m) => s + m.quantity, 0);
          const receipts = sum((m) => m.kind === 'receipt');
          const returns = sum((m) => m.kind === 'sale_return');
          const sales = sum((m) => m.kind === 'sale');
          const breakage = sum((m) => m.kind === 'breakage');
          const otherOut = sum((m) => m.kind === 'other_out');
          const residual = closing - opening - (receipts + returns - sales - breakage - otherOut);
          const hasActivity = movs.length > 0 || Math.abs(opening) > 0.0005 || Math.abs(closing) > 0.0005;
          if (!hasActivity) continue;
          rows.push({
            inventory_item_id: item.id,
            item_name: item.name,
            category: item.category || 'Other',
            bottle_size_ml: item.bottle_size_ml,
            opening: Math.round(opening * 1000) / 1000,
            receipts: Math.round(receipts * 1000) / 1000,
            returns: Math.round(returns * 1000) / 1000,
            sales: Math.round(sales * 1000) / 1000,
            breakage: Math.round(breakage * 1000) / 1000,
            other_out: Math.round(otherOut * 1000) / 1000,
            adjustments: Math.round(residual * 1000) / 1000,
            closing: Math.round(closing * 1000) / 1000,
          });
        }
      } else {
        // KITCHEN — non-liquor items. The excise dataset is liquor-only, so
        // this scope replays raw stock_movements with the same signing rules
        // (in +/out −, reversal pairs excluded both sides, transfers net zero
        // item-wide) and the same kind classification. Adjustments stay the
        // honest balancing residual, identical to the liquor scope.
        const BREAKAGE_RE = /break|damage|waste|spoil|expir|leak/i;
        const items = [];
        const iq = db.prepare("SELECT id, name, category, unit, current_stock FROM inventory_items WHERE COALESCE(is_liquor,0) = 0");
        while (iq.step()) items.push(iq.getAsObject());
        iq.free();
        // All movements for kitchen items, reversal-annotated.
        const reversedIds = new Set();
        const rv = db.prepare('SELECT DISTINCT related_movement_id AS id FROM stock_movements WHERE is_reversal = 1 AND related_movement_id IS NOT NULL');
        while (rv.step()) reversedIds.add(Number(rv.getAsObject().id));
        rv.free();
        const mv = db.prepare(`
          SELECT id, inventory_item_id, movement_type, reference_type, quantity, reason, created_at, is_reversal
          FROM stock_movements`);
        const byItem = new Map();
        while (mv.step()) {
          const m = mv.getAsObject();
          m.quantity = Number(m.quantity) || 0;
          m.move_date = String(m.created_at || '').slice(0, 10);
          if (Number(m.is_reversal) === 1 || reversedIds.has(Number(m.id))) continue;
          if (!byItem.has(m.inventory_item_id)) byItem.set(m.inventory_item_id, []);
          byItem.get(m.inventory_item_id).push(m);
        }
        mv.free();
        const closeAt = (itemId, stockNow, date) => {
          let netAfter = 0;
          for (const m of (byItem.get(itemId) || [])) {
            if (m.move_date <= date) continue;
            if (m.movement_type === 'in') netAfter += m.quantity;
            else if (m.movement_type === 'out') netAfter -= m.quantity;
          }
          return stockNow - netAfter;
        };
        for (const item of items) {
          const id = Number(item.id);
          const stockNow = Number(item.current_stock) || 0;
          const opening = closeAt(id, stockNow, before);
          const closing = closeAt(id, stockNow, endDate);
          const movs = (byItem.get(id) || []).filter((m) => m.move_date >= startDate && m.move_date <= endDate);
          let receipts = 0, returns = 0, sales = 0, breakage = 0, otherOut = 0;
          for (const m of movs) {
            if (m.movement_type === 'in') {
              if (m.reference_type === 'sales_return') returns += m.quantity;
              else receipts += m.quantity; // purchase or manual-in — kitchen treats any 'in' as receipt; adjustments surface via residual anyway
            } else if (m.movement_type === 'out') {
              if (m.reference_type === 'bill') sales += m.quantity;
              else if (BREAKAGE_RE.test(String(m.reason || ''))) breakage += m.quantity;
              else otherOut += m.quantity;
            }
          }
          const residual = closing - opening - (receipts + returns - sales - breakage - otherOut);
          const hasActivity = movs.length > 0 || Math.abs(opening) > 0.0005 || Math.abs(closing) > 0.0005;
          if (!hasActivity) continue;
          rows.push({
            inventory_item_id: id,
            item_name: item.name,
            category: item.category || 'Other',
            bottle_size_ml: null,
            unit: item.unit || 'units',
            opening: Math.round(opening * 1000) / 1000,
            receipts: Math.round(receipts * 1000) / 1000,
            returns: Math.round(returns * 1000) / 1000,
            sales: Math.round(sales * 1000) / 1000,
            breakage: Math.round(breakage * 1000) / 1000,
            other_out: Math.round(otherOut * 1000) / 1000,
            adjustments: Math.round(residual * 1000) / 1000,
            closing: Math.round(closing * 1000) / 1000,
          });
        }
      }
      rows.sort((a, b) => a.category.localeCompare(b.category) || a.item_name.localeCompare(b.item_name));
      return rows;
    } catch (e) {
      console.error('reports:stockSummary error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Food margin — non-liquor sales costed the same way the bill consumes
  // them: recipe (BOM) first, direct inventory link for packaged goods,
  // latest purchase rate as the buy-history fallback. Items with no cost
  // source are flagged so a bogus full-margin row can't slip through.
  ipcMain.handle('reports:foodMargin', (_, startDate, endDate) => {
    const deny = deniedFor('reports:foodMargin');
    if (deny) return deny;
    const db = getDb();
    try {
      // AS-OF-DATE COSTING — same defect class as the liquor margin fix:
      // every sale row is costed at the rate in force on ITS sale datetime.
      // Recipe ingredients and direct stock links both resolve through
      // cost_history (v116); cost edits today never reprice past sales.
      // Rows resolve per-sale then group in JS — unit_cost shown on the
      // report is the average across the range (rows may span cost eras).
      const { RecipeService, convertUnit } = require('../../services/stock/RecipeService');
      const recipeSvc = new RecipeService(db);

      // cost_history → per-item sorted rows.
      const byItemHist = new Map();
      try {
        const hq = db.prepare('SELECT inventory_item_id, cost_per_unit, recorded_at FROM cost_history ORDER BY inventory_item_id, recorded_at, id');
        while (hq.step()) {
          const r = hq.getAsObject();
          if (!byItemHist.has(r.inventory_item_id)) byItemHist.set(r.inventory_item_id, []);
          byItemHist.get(r.inventory_item_id).push(r);
        }
        hq.free();
      } catch (_) { /* pre-v116 schema */ }
      // Live cost fallback per inventory item.
      const liveCost = new Map();
      const lc = db.prepare('SELECT id, cost_per_unit FROM inventory_items');
      while (lc.step()) {
        const r = lc.getAsObject();
        liveCost.set(Number(r.id), Number(r.cost_per_unit) || 0);
      }
      lc.free();
      const costAsOf = (itemId, ts) => {
        const rows = byItemHist.get(itemId);
        if (rows && rows.length) {
          let best = null;
          for (const r of rows) {
            if (r.recorded_at <= ts) best = r.cost_per_unit;
            else break;
          }
          if (best != null && best > 0) return best;
        }
        const live = liveCost.get(itemId);
        return live > 0 ? live : null;
      };

      // Per-sale-row query — grouping happens in JS after as-of resolution.
      const stmt = db.prepare(`
      SELECT
        mi.id as menu_item_id,
        oi.item_name,
        mi.price as menu_price,
        mi.inventory_item_id,
        oi.quantity,
        oi.unit_price,
        COALESCE(b.paid_at, b.billed_at, o.updated_at) as sale_ts
      FROM order_items oi
      JOIN orders o ON oi.order_id = o.id
      LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
      JOIN menu_items mi ON oi.menu_item_id = mi.id
      LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
      WHERE o.status = 'paid'
        AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) BETWEEN date(?) AND date(?)
        AND COALESCE(ii.is_liquor, 0) = 0 ${visClause(db, 'orders', 'o')}
      `);
      stmt.bind([startDate, endDate]);

      // Recipe structure cache — ingredients don't change within a report run.
      const recipeCache = new Map();
      const recipeFor = (menuItemId) => {
        if (!recipeCache.has(menuItemId)) recipeCache.set(menuItemId, recipeSvc.getRecipeForMenuItem(menuItemId) || null);
        return recipeCache.get(menuItemId);
      };
      // As-of recipe cost at a sale timestamp — identical math to
      // RecipeService.recipeCost but ingredient costs resolve at `ts`.
      const recipeCostAsOf = (menuItemId, ts) => {
        const recipe = recipeFor(menuItemId);
        if (!recipe) return null;
        const yld = Number(recipe.yield_servings) > 0 ? Number(recipe.yield_servings) : 1;
        let cost = 0, incomplete = false;
        for (const ing of recipe.ingredients) {
          const conv = Number(ing.conversion_qty) || 0;
          const ingCost = costAsOf(Number(ing.inventory_item_id), ts);
          if (conv <= 0 || !(ingCost > 0)) { incomplete = true; continue; }
          const costPerConsumption = ingCost / conv;
          const qty = convertUnit((Number(ing.quantity) || 0) / yld, ing.unit, ing.consumption_unit || ing.unit);
          if (qty === null) { incomplete = true; continue; }
          cost += qty * costPerConsumption;
        }
        return { cost, incomplete: incomplete || !(cost > 0) };
      };

      const grouped = new Map();
      while (stmt.step()) {
        const r = stmt.getAsObject();
        const menuItemId = Number(r.menu_item_id);
        const qty = Number(r.quantity) || 0;
        const lineRevenue = qty * (Number(r.unit_price) || 0);
        const ts = String(r.sale_ts || '');
        let unitCost = null, costSrc = null, incomplete = false;
        const rc = recipeCostAsOf(menuItemId, ts);
        if (rc) {
          unitCost = rc.cost > 0 ? rc.cost : null;
          costSrc = 'recipe';
          incomplete = rc.incomplete;
        } else {
          const linkId = Number(r.inventory_item_id) || null;
          const c = linkId ? costAsOf(linkId, ts) : null;
          if (c != null) { unitCost = c; costSrc = 'stock'; }
        }
        if (!grouped.has(menuItemId)) {
          grouped.set(menuItemId, {
            menu_item_id: menuItemId,
            item_name: r.item_name,
            menu_price: r.menu_price,
            inventory_item_id: r.inventory_item_id,
            units_sold: 0, revenue: 0, total_cost: 0, costed_units: 0,
            cost_src: costSrc, cost_incomplete: false, any_cost: false,
          });
        }
        const g = grouped.get(menuItemId);
        g.units_sold += qty;
        g.revenue += lineRevenue;
        if (unitCost != null) {
          g.total_cost += unitCost * qty;
          g.costed_units += qty;
          g.any_cost = true;
          if (!g.cost_src) g.cost_src = costSrc;
        }
        if (incomplete) g.cost_incomplete = true;
      }
      stmt.free();
      const rows = [...grouped.values()].map((g) => ({
        menu_item_id: g.menu_item_id,
        item_name: g.item_name,
        menu_price: g.menu_price,
        inventory_item_id: g.inventory_item_id,
        units_sold: g.units_sold,
        revenue: g.revenue,
        unit_cost: g.costed_units > 0 ? Math.round((g.total_cost / g.costed_units) * 100) / 100 : null,
        cost_src: g.cost_src,
        cost_incomplete: g.cost_incomplete,
        total_cost: g.any_cost ? Math.round(g.total_cost * 100) / 100 : null,
        total_margin: g.any_cost ? Math.round((g.revenue - g.total_cost) * 100) / 100 : null,
      })).sort((a, b) => b.revenue - a.revenue);
      return rows;
    } catch (e) {
      console.error('reports:foodMargin error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // liquor stock sells out, what does it earn? Raw inputs per SKU (buy rate,
  // MRP, menu price, last billed rate, velocity); the panel picks the sell
  // basis — no silent price substitution anywhere in this report.
  ipcMain.handle('reports:projectedMargin', (_, lookbackDays) => {
    const deny = deniedFor('reports:projectedMargin');
    if (deny) return deny;
    const db = getDb();
    try {
      const hasCol = (t, c) => { const s = db.prepare(`SELECT name FROM pragma_table_info('${t}')`); const cols = []; while (s.step()) cols.push(s.getAsObject().name); s.free(); return cols.includes(c); };
      const hasTbl = (t) => { const s = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`); s.bind([t]); const ok = s.step(); s.free(); return ok; };
      const lb = [30, 60, 90].includes(Number(lookbackDays)) ? Number(lookbackDays) : 30;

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
               COALESCE(ii.counter_stock,0) AS counter_stock, COALESCE(ii.store_stock,0) AS store_stock,
               lr.rate AS last_buy_rate, lr.invoice_date AS last_buy_date,
               sm.price AS menu_price, sm.id AS sealed_menu_item_id,
               mt.price AS mrp_tier_price,
               lb.rate AS last_sold, lb.paid_at AS last_sold_date,
               vel.units AS units_lb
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
      // Billing charges the 'mrp' tier for sealed bottles when the setting says
      // so — mirror that here or the projection overstates menu-price revenue.
      for (const r of rows) {
        r.sell_price_menu = (mrpMode && r.mrp_tier_price > 0) ? r.mrp_tier_price : r.menu_price;
        delete r.sealed_menu_item_id;
      }
      return { items: rows, lookbackDays: lb, mrpMode };
    } catch (e) {
      console.error('reports:projectedMargin error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  ipcMain.handle('reports:endOfDay', (_, date) => {
    const deny = deniedFor('reports:endOfDay');
    if (deny) return deny;
    const db = getDb();
    try {
      // Local date — toISOString() is UTC and is wrong 00:00–05:30 IST.
      const targetDate = date || new Date().toLocaleDateString('en-CA');

    // Total sales — voided bills keep paid_at; exclude them or dead money
    // inflates the day's collection.
    const totalSalesStmt = db.prepare(`
      SELECT
        COUNT(*) as bill_count,
        COALESCE(SUM(grand_total), 0) as grand_total,
        COALESCE(SUM(food_subtotal), 0) as food_total,
        COALESCE(SUM(food_gst_amount), 0) as food_gst,
        COALESCE(SUM(liquor_subtotal), 0) as liquor_total,
        COALESCE(SUM(discount_amount), 0) as total_discount
      FROM bills
      WHERE date(paid_at) = date(?) AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
    `);
    totalSalesStmt.bind([targetDate]);
    totalSalesStmt.step();
    const totalSales = totalSalesStmt.getAsObject();
    totalSalesStmt.free();

    // Payment method breakdown. Khata-pending bills are stored as
    // payment_method='khata' + khata_status='pending' — split them out so
    // "collections" never overstates what is actually in hand, and the
    // pending total is the owed remainder (grand_total − payments − returns).
    const paymentBreakdownStmt = db.prepare(`
      SELECT
        CASE WHEN khata_status = 'pending' THEN 'khata_pending'
             ELSE payment_method END AS payment_method,
        COUNT(*) as count,
        SUM(CASE WHEN khata_status = 'pending' THEN grand_total
              - COALESCE((SELECT SUM(p.amount) FROM payments p
                WHERE p.bill_id = bills.id AND p.status = 'completed'), 0)
              - COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
                WHERE r.bill_id = bills.id), 0)
              ELSE grand_total END) as total
      FROM bills
      WHERE date(paid_at) = date(?) AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
      GROUP BY CASE WHEN khata_status = 'pending' THEN 'khata_pending'
                    ELSE payment_method END
      ORDER BY total DESC
    `);
    paymentBreakdownStmt.bind([targetDate]);
    const paymentBreakdown = [];
    while (paymentBreakdownStmt.step()) {
      paymentBreakdown.push(paymentBreakdownStmt.getAsObject());
    }
    paymentBreakdownStmt.free();

    // Day's expenses — cash ones left the drawer (drawer reconciliation),
    // non-cash are informational for the EOD view.
    const expensesStmt = db.prepare(`
      SELECT e.id, e.expense_number, e.expense_date, e.amount,
             e.payment_method, e.status, e.payee, e.notes, e.shift_id,
             COALESCE(c.name, 'Uncategorised') AS category_name,
             u.name AS created_by_name
      FROM expenses e
      LEFT JOIN expense_categories c ON e.category_id = c.id
      LEFT JOIN users u ON e.created_by = u.id
      WHERE date(COALESCE(e.paid_date, e.expense_date)) = date(?)
        AND e.status IN ('recorded', 'paid')
      ORDER BY e.id
    `);
    expensesStmt.bind([targetDate]);
    const expenses = [];
    while (expensesStmt.step()) {
      expenses.push(expensesStmt.getAsObject());
    }
    expensesStmt.free();
    const cashExpenses = expenses.filter(e => e.payment_method === 'cash');
    const nonCashExpenses = expenses.filter(e => e.payment_method !== 'cash');

    // Bill-level discounts — the cash book's right-hand column. One row per
    // discounted bill; the reason column carries the type (percent/fixed).
    const discountsStmt = db.prepare(`
      SELECT bill_number, grand_total, discount_amount, discount_type, payment_method
      FROM bills
      WHERE date(paid_at) = date(?) AND COALESCE(is_voided, 0) = 0
        AND COALESCE(discount_amount, 0) > 0 ${visClause(db, 'bills')}
      ORDER BY bill_number
    `);
    discountsStmt.bind([targetDate]);
    const discounts = [];
    while (discountsStmt.step()) {
      discounts.push(discountsStmt.getAsObject());
    }
    discountsStmt.free();

    // Top selling items today
    const topItemsStmt = db.prepare(`
      SELECT
        oi.item_name,
        SUM(oi.quantity) as qty,
        SUM(oi.quantity * oi.unit_price) as revenue
      FROM order_items oi
      JOIN orders o ON oi.order_id = o.id
      LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
      WHERE o.status = 'paid'
        AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) = date(?) ${visClause(db, 'orders', 'o')}
      GROUP BY oi.item_name
      ORDER BY revenue DESC
      LIMIT 10
    `);
    topItemsStmt.bind([targetDate]);
    const topItems = [];
    while (topItemsStmt.step()) {
      topItems.push(topItemsStmt.getAsObject());
    }
    topItemsStmt.free();

    // Hourly breakdown — paid_at is already stored in local time, so no
    // 'localtime' modifier (it would add another +5:30 and shift hours).
    const hourlyBreakdownStmt = db.prepare(`
      SELECT
        strftime('%H', paid_at) as hour,
        COUNT(*) as bill_count,
        SUM(grand_total) as total
      FROM bills
      WHERE date(paid_at) = date(?) AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
      GROUP BY hour
      ORDER BY hour ASC
    `);
    hourlyBreakdownStmt.bind([targetDate]);
    const hourlyBreakdown = [];
    while (hourlyBreakdownStmt.step()) {
      hourlyBreakdown.push(hourlyBreakdownStmt.getAsObject());
    }
    hourlyBreakdownStmt.free();

    // Tables summary
    const tablesSummaryStmt = db.prepare(`
      SELECT
        COALESCE(b.table_label, t.table_number) as table_number,
        COUNT(b.id) as bill_count,
        SUM(b.grand_total) as total
      FROM bills b
      JOIN orders o ON b.order_id = o.id
      JOIN tables t ON o.table_id = t.id
      WHERE date(b.paid_at) = date(?) AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
      GROUP BY COALESCE(b.table_label, t.table_number)
      ORDER BY total DESC
    `);
    tablesSummaryStmt.bind([targetDate]);
    const tablesSummary = [];
    while (tablesSummaryStmt.step()) {
      tablesSummary.push(tablesSummaryStmt.getAsObject());
    }
    tablesSummaryStmt.free();

    // Yesterday comparison
    const yesterday = new Date(targetDate);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayDate = yesterday.toISOString().split('T')[0];

    const yesterdaySalesStmt = db.prepare(`
      SELECT COALESCE(SUM(grand_total), 0) as total,
        COUNT(*) as bill_count
      FROM bills
      WHERE date(paid_at) = date(?) AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
    `);
    yesterdaySalesStmt.bind([yesterdayDate]);
    yesterdaySalesStmt.step();
    const yesterdaySales = yesterdaySalesStmt.getAsObject();
    yesterdaySalesStmt.free();

    // Shifts overlapping this date — a shift may run for days and auto-resume
    // means several can touch one date (opened today, or opened earlier and
    // still running into it). shiftInfo stays = latest overlapping row.
    const dayShiftsStmt = db.prepare(`
      SELECT s.*,
        u1.name as opened_by_name,
        u2.name as closed_by_name
      FROM shifts s
      LEFT JOIN users u1 ON s.opened_by = u1.id
      LEFT JOIN users u2 ON s.closed_by = u2.id
      WHERE date(s.opening_time) <= date(?)
        AND date(COALESCE(s.closing_time, '9999-12-31')) >= date(?)
      ORDER BY s.opening_time DESC
    `);
    dayShiftsStmt.bind([targetDate, targetDate]);
    const dayShifts = [];
    while (dayShiftsStmt.step()) {
      dayShifts.push(dayShiftsStmt.getAsObject());
    }
    dayShiftsStmt.free();
    const shiftInfo = dayShifts[0] || null;

    // Per-shift collections — same window rule as shifts:getStats (prev
    // close → this close) so a day with several settles shows what each
    // shift actually took in, method-wise, plus its discount total.
    for (const s of dayShifts) {
      if (!s.closing_time) continue;
      s.payment_breakdown = [];
      s.discount_total = 0;
      try {
        const pv = db.prepare(
          `SELECT closing_time FROM shifts
            WHERE id != ? AND closing_time IS NOT NULL AND closing_time <= ?
            ORDER BY closing_time DESC LIMIT 1`);
        pv.bind([s.id, s.opening_time]);
        const pr = pv.step() ? pv.getAsObject() : null;
        pv.free();
        const wStart = pr?.closing_time || s.opening_time;
        const pb = db.prepare(
          `SELECT
            CASE WHEN khata_status = 'pending' THEN 'khata_pending'
                 ELSE payment_method END AS payment_method,
            COUNT(*) as count,
            COALESCE(SUM(CASE WHEN khata_status = 'pending' THEN grand_total
                  - COALESCE((SELECT SUM(p.amount) FROM payments p
                    WHERE p.bill_id = bills.id AND p.status = 'completed'), 0)
                  - COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
                    WHERE r.bill_id = bills.id), 0)
                  ELSE grand_total END), 0) as total,
            COALESCE(SUM(discount_amount), 0) as discount_total
          FROM bills
          WHERE paid_at >= ? AND paid_at <= ?
            AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
          GROUP BY CASE WHEN khata_status = 'pending' THEN 'khata_pending'
                        ELSE payment_method END
          ORDER BY total DESC`);
        pb.bind([wStart, s.closing_time]);
        while (pb.step()) {
          const r = pb.getAsObject();
          s.discount_total += Number(r.discount_total) || 0;
          delete r.discount_total;
          s.payment_breakdown.push(r);
        }
        pb.free();
      } catch (_) { /* breakdown stays empty — row still renders */ }
    }

    // Bills generated but never completed — paid_at stays NULL so every
    // total above misses them; surface them or the revenue vanishes.
    const unpaidBillsStmt = db.prepare(`
      SELECT b.id, b.bill_number, b.grand_total, b.billed_at,
        COALESCE(b.table_label, t.table_number) as table_number
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE b.paid_at IS NULL AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
      ORDER BY b.billed_at DESC
      LIMIT 20
    `);
    const unpaidBills = [];
    while (unpaidBillsStmt.step()) {
      unpaidBills.push(unpaidBillsStmt.getAsObject());
    }
    unpaidBillsStmt.free();

    // Negative stock pools drift under the never-block-a-sale design —
    // list the worst offenders so EOD can catch the drift early.
    const negativeStockStmt = db.prepare(`
      SELECT id, name,
        ROUND(store_stock, 3) as store_stock,
        ROUND(counter_stock, 3) as counter_stock,
        ROUND(current_stock, 3) as current_stock, unit
      FROM inventory_items
      WHERE store_stock < -0.001 OR counter_stock < -0.001
      ORDER BY (store_stock + counter_stock) ASC
      LIMIT 20
    `);
    const negativeStock = [];
    while (negativeStockStmt.step()) {
      negativeStock.push(negativeStockStmt.getAsObject());
    }
    negativeStockStmt.free();

    // Standalone bar tickets (no POS order) never consume stock and never
    // reach bill_items unless a waiter re-enters them — poured stock with
    // no sale attached. EOD lists them so the owner can confirm billing.
    let standaloneBots = [];
    try {
      const botStmt = db.prepare(`
        SELECT bo.id, bo.status, bo.created_at,
          COALESCE(b.table_label, t.table_number, '—') AS table_number,
          SUM(boi.quantity * COALESCE(boi.unit_price, 0)) AS est_value,
          COUNT(boi.id) AS item_count
        FROM bar_orders bo
        JOIN bar_order_items boi ON boi.bar_order_id = bo.id
        LEFT JOIN tables t ON bo.table_id = t.id
        LEFT JOIN bills b ON b.order_id = bo.order_id AND COALESCE(b.is_voided,0) = 0
        WHERE bo.order_id IS NULL
          AND date(bo.created_at) = date(?)
          AND COALESCE(bo.status, '') NOT IN ('cancelled', 'void')
        GROUP BY bo.id
        ORDER BY bo.created_at DESC
      `);
      botStmt.bind([targetDate]);
      while (botStmt.step()) standaloneBots.push(botStmt.getAsObject());
      botStmt.free();
    } catch (_) { /* bar tables absent on old schemas */ }

    return {
      date: targetDate,
      totalSales,
      paymentBreakdown,
      discounts,
      topItems,
      hourlyBreakdown,
      tablesSummary,
        yesterdaySales,
        shiftInfo,
        dayShifts,
        cashExpenses,
        nonCashExpenses,
        unpaidBills,
        negativeStock,
        standaloneBots,
      };
    } catch (e) {
      console.error('reports:endOfDay error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Line-level rate overrides — every bill item whose charged price differs
  // from list, with the diff and who/when. Old DBs lack the columns → empty.
  ipcMain.handle('reports:rateChanges', (_, startDate, endDate) => {
    const deny = deniedFor('reports:rateChanges');
    if (deny) return deny;
    const db = getDb();
    try {
      const { hasColumn } = require('../utils/ledger');
      if (!hasColumn(db, 'bill_items', 'price_overridden')
          || !hasColumn(db, 'bill_items', 'original_price')) return [];
      const stmt = db.prepare(`
        SELECT bi.id, bi.item_name_snapshot as item_name, bi.quantity,
          bi.original_price, bi.unit_price,
          (bi.unit_price - bi.original_price) * bi.quantity as line_diff,
          b.bill_number, COALESCE(b.paid_at, b.billed_at) as paid_at,
          COALESCE(b.table_label, t.table_number) as table_number,
          u.name as billed_by
        FROM bill_items bi
        JOIN bills b ON bi.bill_id = b.id
        JOIN orders o ON b.order_id = o.id
        LEFT JOIN tables t ON o.table_id = t.id
        LEFT JOIN users u ON b.created_by = u.id
        WHERE bi.price_overridden = 1
          AND date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?)
          AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
        ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
      `);
      stmt.bind([startDate, endDate]);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:rateChanges error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // ---- VAT (Maharashtra MVAT Schedule D) ----
  // Liquor sits outside GST and stays under MVAT — charged on the sale
  // price, which for vend licences is MRP (+₹10 permitted markup on IMFL
  // sealed bottles; beer/mild/wine sell at flat MRP). Rates per Schedule D:
  // foreign liquor 50% (IMFL, beer, mild), wine 40%, country liquor 50%.
  // Prices are tax-inclusive → VAT = salePrice × rate/(100+rate).
  // basis 'billed' = actual charged price (permit-room pours + counter);
  // basis 'mrp'    = sealed bottles recomputed at MRP(+₹10) — statutory
  // vend view. Pegs/pours always report on billed price (no MRP basis).
  const VAT_CLASS = {
    spirits: 'IMFL', country: 'Country Liquor', mml: 'Country Liquor',
    fermented: 'Beer / Mild', mild: 'Beer / Mild',
    wine: 'Wine',
  };
  const VAT_RATE = { spirits: 50, country: 50, mml: 50, fermented: 50, mild: 50, wine: 40 };
  const VAT_MRP_MARKUP = { spirits: 10, country: 10, mml: 10 }; // ₹/sealed bottle

  const round2 = (n) => Math.round(n * 100) / 100;
  const round3 = (n) => Math.round(n * 1000) / 1000;

  // Liquor sale lines in range + TP/NTP source split from the excise
  // exempt-pool ledger (NTP stock is consumed first unless TP-first /
  // clear_tp / sale_ntp markers say otherwise). tp_frac = TP-sourced
  // share of the line; attributed=0 → no linked stock movement, source
  // unknown (kept out of TP totals, surfaced as a warning).
  function loadLiquorSaleLines(db, startDate, endDate) {
    const { hasColumn } = require('../utils/ledger');
    const hasClass = hasColumn(db, 'inventory_items', 'excise_class');
    const hasScm = hasColumn(db, 'inventory_items', 'scm_item_code');
    // Live SKU MRP — the as-of-history trail keeps showing stale baseline
    // values for old bills and can never reflect an MRP saved after the
    // fact, so the report reads the current column directly.
    const mrpExpr = 'ii.mrp';
    const stmt = db.prepare(`
      SELECT
        bi.id AS bill_item_id,
        bi.item_name_snapshot AS item_name,
        bi.quantity, bi.line_total, bi.peg_size_ml, b.paid_at AS sold_at,
        ii.id AS inventory_item_id, ii.name AS brand_name, ${mrpExpr} AS mrp,
        ${hasClass ? 'ii.excise_class' : 'NULL'} AS excise_class,
        ${hasScm ? 'ii.scm_item_code' : 'NULL'} AS scm_item_code,
        ${hasColumn(db, 'inventory_items', 'bottle_size_ml') ? 'ii.bottle_size_ml' : 'NULL'} AS bottle_size_ml
      FROM bill_items bi
      JOIN bills b ON bi.bill_id = b.id
      JOIN inventory_items ii ON bi.inventory_item_id = ii.id
      WHERE date(b.paid_at) BETWEEN date(?) AND date(?)
        AND COALESCE(b.is_voided, 0) = 0
        AND ii.is_liquor = 1 ${visClause(db, 'bills', 'b')}
      ORDER BY bi.item_name_snapshot
    `);
    stmt.bind([startDate, endDate]);
    const raw = [];
    while (stmt.step()) raw.push(stmt.getAsObject());
    stmt.free();
    if (raw.length === 0) return raw;

    const pools = getSaleLinePools(db);
    for (const r of raw) {
      const p = pools.get(r.bill_item_id);
      if (!p) { r.attributed = 0; r.tp_frac = 0; r.bottles = 0; r.tp_bottles = 0; continue; }
      r.attributed = 1;
      r.bottles = p.qty;
      r.tp_bottles = Math.max(0, p.qty - p.ntp);
      r.tp_frac = p.qty > 0 ? Math.min(1, Math.max(0, r.tp_bottles / p.qty)) : 0;
    }
    return raw;
  }

  // VAT on TP-sourced stock only — non-TP (exempt/direct/manual) stock is
  // invisible to excise and stays out of the VAT basis, the same rule the
  // FL-3A registers apply. Mixed lines contribute only their TP share.
  ipcMain.handle('reports:vat', (_, startDate, endDate, basis) => {
    const deny = deniedFor('reports:vat');
    if (deny) return deny;
    const db = getDb();
    const empty = { rows: [], warnings: { unattributed: 0, ntp_lines: 0, unclassified: 0 } };
    try {
      // Owner-only mode — existence of non-TP sales must not leak via the
      // exclusion banner (same rule as the hidden report tiles).
      let hideNonTp = false;
      try {
        const hs = db.prepare("SELECT value FROM settings WHERE key='hide_non_tp'");
        if (hs.step()) hideNonTp = hs.getAsObject().value === 'true';
        hs.free();
      } catch (_) { /* settings absent */ }
      const raw = loadLiquorSaleLines(db, startDate, endDate);
      const mrpMode = basis === 'mrp';
      const warnings = { unattributed: 0, ntp_lines: 0, unclassified: 0, pour_lines: 0 };
      const rows = [];
      for (const r of raw) {
        // Sealed bottles only — pours carry no MRP/vend basis and are kept
        // out of the report entirely rather than shown on an estimate.
        if (r.peg_size_ml != null) { warnings.pour_lines += 1; continue; }
        if (!r.attributed) { warnings.unattributed += 1; continue; }
        if (r.tp_frac <= 0) { warnings.ntp_lines += 1; continue; }
        const isUnclassified = !r.excise_class || !VAT_CLASS[r.excise_class];
        if (isUnclassified) warnings.unclassified += 1;
        const excise = r.excise_class || 'unclassified';
        const cls = VAT_CLASS[r.excise_class] || 'Unclassified';
        const rate = VAT_RATE[r.excise_class] ?? 50;
        const missingMrp = !(Number(r.mrp) > 0);
        const tpQty = (Number(r.quantity) || 0) * r.tp_frac;
        let sale = (Number(r.line_total) || 0) * r.tp_frac;
        let used = 'billed';
        if (mrpMode && !missingMrp) {
          sale = (Number(r.mrp) + (VAT_MRP_MARKUP[r.excise_class] || 0)) * tpQty;
          used = 'mrp';
        }
        const vat = sale * rate / (100 + rate);
        rows.push({
          inventory_item_id: r.inventory_item_id, sold_at: r.sold_at,
          item_name: r.item_name, brand_name: r.brand_name,
          scm_item_code: r.scm_item_code || null,
          excise_class: excise, vat_class: cls, vat_rate: rate,
          unclassified: isUnclassified ? 1 : 0,
          sealed: 1,
          peg_size_ml: r.peg_size_ml != null ? Number(r.peg_size_ml) : null,
          bottle_size_ml: r.bottle_size_ml != null ? Number(r.bottle_size_ml) : null,
          qty: round3(tpQty),
          partial: r.tp_frac < 1 ? 1 : 0,
          mrp: r.mrp, basis: used, mrp_missing: missingMrp ? 1 : 0,
          sale_price: round2(sale),
          taxable: round2(sale - vat),
          vat_amount: round2(vat),
        });
      }
      if (hideNonTp) warnings.ntp_lines = 0;
      return { rows, warnings };
    } catch (e) {
      console.error('reports:vat error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // TP vs Non-TP sales — every liquor sale line split by stock source,
  // grouped per sold item (menu line). qty = units sold, bottles = stock
  // consumed, value = line_total share.
  ipcMain.handle('reports:tpSales', (_, startDate, endDate) => {
    const deny = deniedFor('reports:tpSales');
    if (deny) return deny;
    const db = getDb();
    try {
      const raw = loadLiquorSaleLines(db, startDate, endDate);
      const map = new Map();
      for (const r of raw) {
        const key = `${r.inventory_item_id}|${r.item_name}`;
        const g = map.get(key) || {
          item_name: r.item_name, brand_name: r.brand_name,
          scm_item_code: r.scm_item_code || null,
          excise_class: r.excise_class || 'unclassified',
          tp_qty: 0, ntp_qty: 0, unk_qty: 0,
          tp_bottles: 0, ntp_bottles: 0,
          tp_value: 0, ntp_value: 0, unk_value: 0,
        };
        const qty = Number(r.quantity) || 0;
        const val = Number(r.line_total) || 0;
        if (!r.attributed) {
          g.unk_qty += qty; g.unk_value += val;
        } else {
          g.tp_qty += qty * r.tp_frac; g.ntp_qty += qty * (1 - r.tp_frac);
          g.tp_value += val * r.tp_frac; g.ntp_value += val * (1 - r.tp_frac);
          g.tp_bottles += r.tp_bottles; g.ntp_bottles += r.bottles - r.tp_bottles;
        }
        map.set(key, g);
      }
      return [...map.values()].map((g) => ({
        ...g,
        tp_qty: round3(g.tp_qty), ntp_qty: round3(g.ntp_qty), unk_qty: round3(g.unk_qty),
        tp_bottles: round3(g.tp_bottles), ntp_bottles: round3(g.ntp_bottles),
        tp_value: round2(g.tp_value), ntp_value: round2(g.ntp_value), unk_value: round2(g.unk_value),
      }));
    } catch (e) {
      console.error('reports:tpSales error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Item Recipe Sale (consumption) — Petpooja-style: every sold line that
  // links to a stock SKU, grouped per SKU × menu item. Pour lines consume
  // peg_size_ml × qty; sealed lines consume the whole bottle (or the SKU's
  // base unit for piece goods). bottles_equiv = ml ÷ bottle_size_ml lets
  // the owner reconcile sales against physical stock drop.
  ipcMain.handle('reports:recipeConsumption', (_, startDate, endDate) => {
    const deny = deniedFor('reports:recipeConsumption');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT
          bi.inventory_item_id,
          ii.name AS brand_name, ii.bottle_size_ml, ii.unit, ii.is_liquor,
          bi.item_name_snapshot AS item_name,
          bi.peg_size_ml,
          SUM(bi.quantity) AS qty,
          SUM(bi.line_total) AS revenue,
          SUM(bi.quantity * COALESCE(bi.peg_size_ml, ii.bottle_size_ml, 0)) AS consumed_ml
        FROM bill_items bi
        JOIN bills b ON bi.bill_id = b.id
        JOIN inventory_items ii ON bi.inventory_item_id = ii.id
        WHERE date(b.paid_at) BETWEEN date(?) AND date(?)
          AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
        GROUP BY bi.inventory_item_id, bi.item_name_snapshot
        ORDER BY ii.name, bi.item_name_snapshot
      `);
      stmt.bind([startDate, endDate]);
      const rows = [];
      while (stmt.step()) {
        const r = stmt.getAsObject();
        rows.push({
          ...r,
          qty: round3(Number(r.qty) || 0),
          revenue: round2(Number(r.revenue) || 0),
          consumed_ml: round3(Number(r.consumed_ml) || 0),
          bottles_equiv: r.bottle_size_ml > 0 ? round3((Number(r.consumed_ml) || 0) / r.bottle_size_ml) : null,
        });
      }
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:recipeConsumption error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Waiter performance report — sales and order metrics by waiter
  ipcMain.handle('reports:waiterPayments', (_, startDate, endDate, waiterId = null) => {
    const deny = deniedFor('reports:waiterPayments');
    if (deny) return deny;
    const db = getDb();
    try {
      const { hasColumn } = require('../utils/ledger');
      if (!hasColumn(db, 'orders', 'served_by')) return [];
      const hasStaffUser = hasColumn(db, 'staff', 'user_id');

      // Sales basis = non-void bills in the date range (paid_at preferred).
      // One staff row per user via MIN(id) so duplicate links cannot double sales.
      let sql = `
        SELECT
          u.id as waiter_id,
          u.name as waiter_name,
          ${hasStaffUser ? 's.monthly_salary, s.daily_rate, s.pay_type,' : 'NULL as monthly_salary, NULL as daily_rate, NULL as pay_type,'}
          COUNT(DISTINCT o.id) as order_count,
          COUNT(DISTINCT o.table_id) as tables_served,
          COALESCE(SUM(b.grand_total), 0) as total_sales,
          COALESCE(SUM(b.grand_total), 0) / NULLIF(COUNT(DISTINCT o.id), 0) as avg_order_value
        FROM bills b
        JOIN orders o ON o.id = b.order_id
        LEFT JOIN users u ON o.served_by = u.id
        ${hasStaffUser ? `LEFT JOIN staff s ON s.id = (
            SELECT MIN(s2.id) FROM staff s2
            WHERE s2.user_id = u.id AND s2.is_active = 1
          )` : ''}
        WHERE COALESCE(b.is_voided, 0) = 0
          AND o.served_by IS NOT NULL
          AND date(COALESCE(b.paid_at, o.updated_at, o.created_at)) BETWEEN date(?) AND date(?)
      `;

      const params = [startDate, endDate];

      if (waiterId) {
        sql += ' AND o.served_by = ?';
        params.push(Number(waiterId));
      }

      sql += hasStaffUser
        ? ' GROUP BY u.id, u.name, s.monthly_salary, s.daily_rate, s.pay_type ORDER BY total_sales DESC'
        : ' GROUP BY u.id, u.name ORDER BY total_sales DESC';

      const stmt = db.prepare(sql);
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        rows.push({
          ...row,
          order_count: Number(row.order_count) || 0,
          tables_served: Number(row.tables_served) || 0,
          total_sales: round2(Number(row.total_sales) || 0),
          avg_order_value: round2(Number(row.avg_order_value) || 0),
          monthly_salary: row.monthly_salary != null ? round2(Number(row.monthly_salary) || 0) : null,
          daily_rate: row.daily_rate != null ? round2(Number(row.daily_rate) || 0) : null,
          pay_type: row.pay_type || null,
        });
      }
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:waiterPayments error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Waiter × table section report — which tables each waiter actually
  // billed. Aggregates at bill level first (bill_items join would
  // duplicate grand_total per line).
  ipcMain.handle('reports:waiterTables', (_, startDate, endDate, waiterId = null) => {
    const deny = deniedFor('reports:waiterTables');
    if (deny) return deny;
    const db = getDb();
    try {
      const { hasColumn } = require('../utils/ledger');
      if (!hasColumn(db, 'orders', 'served_by')) return [];
      let sql = `
        SELECT
          waiter_id, waiter_name, table_id, table_number,
          COUNT(*) as bill_count,
          COUNT(DISTINCT order_id) as order_count,
          SUM(items_qty) as items_qty,
          SUM(grand_total) as total_sales
        FROM (
          SELECT
            b.id as bill_id, o.id as order_id,
            o.served_by as waiter_id, u.name as waiter_name,
            o.table_id,
            COALESCE(t.table_number, CASE o.order_type
              WHEN 'delivery' THEN 'DELIVERY' ELSE 'TAKEAWAY' END) as table_number,
            b.grand_total,
            (SELECT COALESCE(SUM(bi.quantity),0) FROM bill_items bi WHERE bi.bill_id = b.id) as items_qty
          FROM bills b
          JOIN orders o ON o.id = b.order_id
          LEFT JOIN users u ON o.served_by = u.id
          LEFT JOIN tables t ON o.table_id = t.id
          WHERE COALESCE(b.is_voided, 0) = 0
            AND o.served_by IS NOT NULL
            AND date(COALESCE(b.paid_at, o.updated_at, o.created_at)) BETWEEN date(?) AND date(?)
        )
      `;
      const params = [startDate, endDate];
      if (waiterId) {
        sql += ' WHERE waiter_id = ?';
        params.push(Number(waiterId));
      }
      sql += ' GROUP BY waiter_id, table_id ORDER BY waiter_name, table_number';
      const stmt = db.prepare(sql);
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:waiterTables error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // GST Summary — per-day taxable / GST split (food vs liquor) + totals.
  ipcMain.handle('reports:gstSummary', (_, startDate, endDate) => {
    const deny = deniedFor('reports:gstSummary');
    if (deny) return deny;
    const db = getDb();
    try {
      const dayStmt = db.prepare(`
        SELECT date(paid_at) AS date,
          COUNT(*) AS bills,
          COALESCE(SUM(subtotal),0) AS taxable,
          COALESCE(SUM(food_subtotal),0) AS food_taxable,
          COALESCE(SUM(liquor_subtotal),0) AS liquor_taxable,
          COALESCE(SUM(food_gst_amount),0) AS food_gst,
          COALESCE(SUM(gst_amount),0) AS liquor_gst,
          COALESCE(SUM(food_gst_amount) + SUM(gst_amount),0) AS gst_total,
          COALESCE(SUM(grand_total),0) AS total
        FROM bills
        WHERE date(paid_at) BETWEEN date(?) AND date(?) AND COALESCE(is_voided,0)=0 ${visClause(db, 'bills')}
        GROUP BY date(paid_at) ORDER BY date ASC
      `);
      dayStmt.bind([startDate, endDate]);
      const days = [];
      while (dayStmt.step()) days.push(dayStmt.getAsObject());
      dayStmt.free();
      return {
        days,
        totals: days.reduce((t, d) => ({
          bills: t.bills + (d.bills || 0),
          taxable: t.taxable + (d.taxable || 0),
          gst_total: t.gst_total + (d.gst_total || 0),
          total: t.total + (d.total || 0),
        }), { bills: 0, taxable: 0, gst_total: 0, total: 0 }),
      };
    } catch (e) {
      console.error('reports:gstSummary error:', e.message);
      return { days: [], totals: { bills: 0, taxable: 0, gst_total: 0, total: 0 } };
    }
  });

  // Voided bills — audit view: who voided, when, why, was it paid.
  ipcMain.handle('reports:voidedBills', (_, startDate, endDate) => {
    const deny = deniedFor('reports:voidedBills');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT b.id, b.bill_number, b.grand_total, b.paid_at, b.billed_at,
               b.voided_at, b.void_reason, COALESCE(u.name, '—') AS voided_by
        FROM bills b
        LEFT JOIN users u ON b.voided_by = u.id
        WHERE b.is_voided = 1
          AND date(COALESCE(b.voided_at, b.billed_at)) BETWEEN date(?) AND date(?) ${visClause(db, 'bills', 'b')}
        ORDER BY b.voided_at DESC
      `);
      stmt.bind([startDate, endDate]);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:voidedBills error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Wastage / breakage — stock out movements flagged with loss reasons.
  ipcMain.handle('reports:wastage', (_, startDate, endDate) => {
    const deny = deniedFor('reports:wastage');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT sm.id, date(sm.created_at) AS date, i.name AS item_name,
               i.is_liquor, sm.reason, sm.quantity AS qty,
               COALESCE(i.cost_per_unit,0) AS cost_price,
               sm.quantity * COALESCE(i.cost_per_unit,0) AS loss_value
        FROM stock_movements sm
        JOIN inventory_items i ON sm.inventory_item_id = i.id
        WHERE sm.movement_type = 'out'
          AND sm.reason IN ('breakage','wastage','uttage','damaged')
          AND date(sm.created_at) BETWEEN date(?) AND date(?) ${visClause(db, 'stock_movements', 'sm')}
        ORDER BY sm.created_at DESC
      `);
      stmt.bind([startDate, endDate]);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:wastage error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });

  // Kitchen consumption — ingredient-level: what kitchen/food stock each
  // menu line drained. Reads stock_movements (the BOM engine writes one
  // row per ingredient) so recipe-driven items show their real usage.
  ipcMain.handle('reports:kitchenConsumption', (_, startDate, endDate) => {
    const deny = deniedFor('reports:kitchenConsumption');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT
          i.id AS inventory_item_id, i.name AS item_name, i.unit,
          oi.item_name AS menu_item_name,
          SUM(sm.quantity) AS consumed_qty,
          SUM(sm.quantity * COALESCE(i.cost_per_unit, 0)) AS cost_value,
          COUNT(DISTINCT sm.reference_id) AS bill_count
        FROM stock_movements sm
        JOIN inventory_items i ON sm.inventory_item_id = i.id
        LEFT JOIN order_items oi ON sm.order_item_id = oi.id
        WHERE sm.movement_type = 'out' AND sm.is_reversal = 0
          AND sm.reference_type IN ('bill','sale')
          AND COALESCE(i.is_liquor, 0) = 0
          AND date(sm.created_at) BETWEEN date(?) AND date(?)
          ${visClause(db, 'stock_movements', 'sm')}
        GROUP BY i.id, oi.item_name
        ORDER BY cost_value DESC
      `);
      stmt.bind([startDate, endDate]);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      console.error('reports:kitchenConsumption error:', e.message);
      return { success: false, code: 'REPORT_ERROR', error: e.message };
    }
  });
}

module.exports = { registerReportsHandlers };
