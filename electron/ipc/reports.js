// electron/ipc/reports.js
const { ipcMain } = require('electron');
const { getDb } = require('../../database/db');
const { visClause } = require('../utils/ledger');

function registerReportsHandlers() {
  ipcMain.handle('reports:dashboard', () => {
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
      WHERE o.status='paid' AND o.updated_at >= datetime('now','-30 days','localtime') ${visClause(db, 'orders', 'o')}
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
      return {
        todaySales: 0,
        todayOrders: 0,
        activeTables: 0,
        lowStock: 0,
        barLowStock: 0,
        kitchenLowStock: 0,
        pendingKot: 0,
        pendingBar: 0,
        khataPending: 0,
        khataPendingCount: 0,
        unpaidBilledCount: 0,
        unpaidBilledAmount: 0,
        weeklyRevenue: [],
        topItems: [],
        lowStockItems: [],
        recentBills: [],
      };
    }
  });

  ipcMain.handle('reports:salesByDate', (_, startDate, endDate) => {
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
      return [];
    }
  });

  ipcMain.handle('reports:paymentMethods', (_, startDate, endDate) => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT payment_method, COUNT(*) as count, SUM(grand_total) as total
      FROM bills
      WHERE date(paid_at) BETWEEN date(?) AND date(?) AND COALESCE(is_voided,0)=0 ${visClause(db, 'bills')}
      GROUP BY payment_method
    `);
    stmt.bind([startDate, endDate]);
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
    } catch (e) {
      console.error('reports:paymentMethods error:', e.message);
      return [];
    }
  });

  ipcMain.handle('reports:topProducts', (_, startDate, endDate, limit) => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT oi.item_name, mi.price as current_price,
        MIN(COALESCE(c.name,'Uncategorised')) as category,
        SUM(oi.quantity) as qty_sold,
        SUM(oi.quantity * oi.unit_price) as revenue
      FROM order_items oi
      JOIN orders o ON oi.order_id=o.id
      LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
      LEFT JOIN categories c ON mi.category_id=c.id
      WHERE o.status='paid' AND date(o.updated_at) BETWEEN date(?) AND date(?) ${visClause(db, 'orders', 'o')}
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
      return [];
    }
  });

  ipcMain.handle('reports:categoryRevenue', (_, startDate, endDate) => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT COALESCE(c.name,'Uncategorised') as category, c.icon,
        SUM(oi.quantity * oi.unit_price) as revenue,
        SUM(oi.quantity) as qty
      FROM order_items oi
      JOIN orders o ON oi.order_id=o.id
      LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
      LEFT JOIN categories c ON mi.category_id=c.id
      WHERE o.status='paid' AND date(o.updated_at) BETWEEN date(?) AND date(?) ${visClause(db, 'orders', 'o')}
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
      return [];
    }
  });

  ipcMain.handle('reports:inventoryValue', () => {
    const db = getDb();
    try {
      const stmt = db.prepare('SELECT name, current_stock, cost_per_unit, unit FROM inventory_items');
    const items = [];
    while (stmt.step()) {
      items.push(stmt.getAsObject());
    }
    stmt.free();
      const totalValue = items.reduce((s, i) => s + i.current_stock * (i.cost_per_unit || 0), 0);
      return { items, totalValue };
    } catch (e) {
      console.error('reports:inventoryValue error:', e.message);
      return { items: [], totalValue: 0 };
    }
  });

  ipcMain.handle('reports:exportCSV', (_, type, startDate, endDate) => {
    const db = getDb();
    try {
      let rows = [];
      let headers = [];

    if (type === 'sales') {
      headers = ['Date', 'Bill Number', 'Table', 'Grand Total', 'Payment Method', 'GST', 'Discount'];
      const stmt = db.prepare(`
        SELECT date(b.paid_at) as date, b.bill_number, COALESCE(b.table_label, t.table_number) as table_number,
          b.grand_total, b.payment_method, b.gst_amount, b.discount_amount
        FROM bills b
        LEFT JOIN orders o ON b.order_id=o.id
        LEFT JOIN tables t ON o.table_id=t.id
        WHERE date(b.paid_at) BETWEEN date(?) AND date(?) AND COALESCE(b.is_voided,0)=0 ${visClause(db, 'bills', 'b')}
        ORDER BY b.paid_at DESC
      `);
      stmt.bind([startDate, endDate]);
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      stmt.free();
    } else if (type === 'inventory') {
      headers = ['Name', 'Category', 'Current Stock', 'Unit', 'Min Level', 'Cost/Unit', 'Total Value'];
      const stmt = db.prepare('SELECT name, category, current_stock, unit, min_stock_level, cost_per_unit, (current_stock*cost_per_unit) as total_value FROM inventory_items ORDER BY name');
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      stmt.free();
    }

    const csvLines = [headers.join(',')];
    for (const row of rows) {
      csvLines.push(Object.values(row).map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
    }
    return csvLines.join('\n');
    } catch (e) {
      console.error('reports:exportCSV error:', e.message);
      return '';
    }
  });

  ipcMain.handle('reports:liquorMargin', (_, startDate, endDate) => {
    const db = getDb();
    try {
      return db.prepare(`
      SELECT
        mi.name as item_name,
        ii.name as brand_name,
        ii.bottle_size_ml,
        mi.peg_size_ml,
        ii.commission_type,
        ii.commission_value,
        SUM(oi.quantity) as units_sold,
        SUM(oi.quantity * oi.unit_price) as revenue,
        SUM(oi.quantity * (
          ii.cost_per_unit / ii.bottle_size_ml * mi.peg_size_ml
        )) as total_cost,
        SUM(oi.quantity * oi.unit_price) -
        SUM(oi.quantity * (
          ii.cost_per_unit / ii.bottle_size_ml * mi.peg_size_ml
        )) as total_margin
      FROM order_items oi
      JOIN orders o ON oi.order_id = o.id
      JOIN menu_items mi ON oi.menu_item_id = mi.id
      JOIN inventory_items ii ON mi.inventory_item_id = ii.id
      WHERE o.status = 'paid'
        AND date(o.updated_at) BETWEEN date(?) AND date(?)
        AND ii.is_liquor = 1 ${visClause(db, 'orders', 'o')}
      GROUP BY mi.id
        ORDER BY total_margin DESC
      `).all(startDate, endDate);
    } catch (e) {
      console.error('reports:liquorMargin error:', e.message);
      return [];
    }
  });

  ipcMain.handle('reports:endOfDay', (_, date) => {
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
    // payment_method='cash' + khata_status='pending' — split them out so
    // "collections" never overstates what is actually in hand.
    const paymentBreakdownStmt = db.prepare(`
      SELECT
        CASE WHEN khata_status = 'pending' THEN 'khata_pending'
             ELSE payment_method END AS payment_method,
        COUNT(*) as count,
        SUM(grand_total) as total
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
      WHERE e.expense_date = date(?) AND e.status != 'void'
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

    // Top selling items today
    const topItemsStmt = db.prepare(`
      SELECT
        oi.item_name,
        SUM(oi.quantity) as qty,
        SUM(oi.quantity * oi.unit_price) as revenue
      FROM order_items oi
      JOIN orders o ON oi.order_id = o.id
      WHERE o.status = 'paid'
        AND date(o.updated_at) = date(?) ${visClause(db, 'orders', 'o')}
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

    // Hourly breakdown
    const hourlyBreakdownStmt = db.prepare(`
      SELECT
        strftime('%H', paid_at, 'localtime') as hour,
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
      SELECT id, name, store_stock, counter_stock, current_stock, unit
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

    return {
      date: targetDate,
      totalSales,
      paymentBreakdown,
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
      };
    } catch (e) {
      console.error('reports:endOfDay error:', e.message);
      return null;
    }
  });

  // Line-level rate overrides — every bill item whose charged price differs
  // from list, with the diff and who/when. Old DBs lack the columns → empty.
  ipcMain.handle('reports:rateChanges', (_, startDate, endDate) => {
    const db = getDb();
    try {
      const { hasColumn } = require('../utils/ledger');
      if (!hasColumn(db, 'bill_items', 'price_overridden')
          || !hasColumn(db, 'bill_items', 'original_price')) return [];
      const stmt = db.prepare(`
        SELECT bi.id, bi.item_name, bi.quantity,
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
      return [];
    }
  });
}

module.exports = { registerReportsHandlers };
