// electron/ipc/excise.js
const { ipcMain } = require('electron');
const { getDb } = require('../../database/db');

function registerExciseHandlers() {
  ipcMain.handle('excise:getDailyRegister', (_, date) => {
    const db = getDb();
    try {
      // Get all liquor inventory items
    const brandsStmt = db.prepare(`
      SELECT id, name, category, bottle_size_ml,
        current_stock
      FROM inventory_items
      WHERE is_liquor = 1
      ORDER BY category, name
    `);
    const brands = [];
    while (brandsStmt.step()) {
      brands.push(brandsStmt.getAsObject());
    }
    brandsStmt.free();

    const result = [];

    for (const brand of brands) {

      // Total OUT on this date (bar sales)
      const outOnDateStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'out'
          AND date(created_at) = date(?)
      `);
      outOnDateStmt.bind([brand.id, date]);
      outOnDateStmt.step();
      const outOnDate = outOnDateStmt.getAsObject();
      outOnDateStmt.free();

      // Total IN on this date (purchases received)
      const inOnDateStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'in'
          AND date(created_at) = date(?)
      `);
      inOnDateStmt.bind([brand.id, date]);
      inOnDateStmt.step();
      const inOnDate = inOnDateStmt.getAsObject();
      inOnDateStmt.free();

      // Opening stock = current stock
      // + total out after this date
      // - total in after this date
      // This reconstructs what opening was on that date

      const outAfterDateStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'out'
          AND date(created_at) > date(?)
      `);
      outAfterDateStmt.bind([brand.id, date]);
      outAfterDateStmt.step();
      const outAfterDate = outAfterDateStmt.getAsObject();
      outAfterDateStmt.free();

      const inAfterDateStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'in'
          AND date(created_at) > date(?)
      `);
      inAfterDateStmt.bind([brand.id, date]);
      inAfterDateStmt.step();
      const inAfterDate = inAfterDateStmt.getAsObject();
      inAfterDateStmt.free();

      const openingStock = parseFloat(
        (brand.current_stock
          + outAfterDate.total
          - inAfterDate.total
          - inOnDate.total
          + outOnDate.total
        ).toFixed(3)
      );

      const purchasedToday = parseFloat(
        inOnDate.total.toFixed(3)
      );

      const soldToday = parseFloat(
        outOnDate.total.toFixed(3)
      );

      const closingStock = parseFloat(
        (openingStock + purchasedToday - soldToday).toFixed(3)
      );

      // Get purchase details for today
      // (invoice numbers for the register)
      const purchaseDetailsStmt = db.prepare(`
        SELECT p.invoice_number, pi.quantity, p.supplier_id,
          s.name as supplier_name
        FROM stock_movements sm
        JOIN purchase_items pi ON sm.reference_id = pi.purchase_id
          AND sm.reference_type = 'purchase'
        JOIN purchases p ON pi.purchase_id = p.id
        JOIN suppliers s ON p.supplier_id = s.id
        WHERE sm.inventory_item_id = ?
          AND sm.movement_type = 'in'
          AND date(sm.created_at) = date(?)
      `);
      purchaseDetailsStmt.bind([brand.id, date]);
      const purchaseDetails = [];
      while (purchaseDetailsStmt.step()) {
        purchaseDetails.push(purchaseDetailsStmt.getAsObject());
      }
      purchaseDetailsStmt.free();

      // Get bar order details for today
      // (how many pegs of each size were sold)
      const salesDetailsStmt = db.prepare(`
        SELECT boi.peg_size, SUM(boi.quantity) as total_pegs,
          mi.peg_size_ml,
          SUM(boi.quantity * mi.peg_size_ml) as total_ml
        FROM stock_movements sm
        JOIN bar_orders bo ON sm.reference_id = bo.id
          AND sm.reference_type = 'bar_order'
        JOIN bar_order_items boi ON boi.bar_order_id = bo.id
        LEFT JOIN menu_items mi ON boi.menu_item_id = mi.id
        WHERE sm.inventory_item_id = ?
          AND sm.movement_type = 'out'
          AND date(sm.created_at) = date(?)
          AND mi.peg_size_ml IS NOT NULL
        GROUP BY mi.peg_size_ml
      `);
      salesDetailsStmt.bind([brand.id, date]);
      const salesDetails = [];
      while (salesDetailsStmt.step()) {
        salesDetails.push(salesDetailsStmt.getAsObject());
      }
      salesDetailsStmt.free();

      result.push({
        brand_id: brand.id,
        brand_name: brand.name,
        category: brand.category,
        bottle_size_ml: brand.bottle_size_ml,
        opening_stock: openingStock,
        purchased_today: purchasedToday,
        sold_today: soldToday,
        closing_stock: closingStock,
        purchase_details: purchaseDetails,
        sales_breakdown: salesDetails,
      });
    }

      return {
        date,
        register: result,
        generated_at: new Date().toISOString(),
      };
    } catch (e) {
      console.error('excise:getDailyRegister error:', e.message);
      return {
        date,
        register: [],
        generated_at: new Date().toISOString(),
      };
    }
  });

  ipcMain.handle('excise:getMonthlyStatement', (_, year, month) => {
    const db = getDb();
    try {
      // month is 1-12, year is YYYY
    // Maharashtra excise month runs 12th to 11th
    // but for simplicity we use calendar month
    // Client can adjust with CA

    const startDate = `${year}-${String(month).padStart(2,'0')}-01`;
    const lastDay = new Date(year, month, 0).getDate()
    const endDate = `${year}-${String(month).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`

    const brandsStmt = db.prepare(`
      SELECT id, name, category, bottle_size_ml
      FROM inventory_items
      WHERE is_liquor = 1
      ORDER BY category, name
    `);
    const brands = [];
    while (brandsStmt.step()) {
      brands.push(brandsStmt.getAsObject());
    }
    brandsStmt.free();

    const result = [];

    for (const brand of brands) {
      const totalInStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'in'
          AND date(created_at) BETWEEN date(?) AND date(?)
      `);
      totalInStmt.bind([brand.id, startDate, endDate]);
      totalInStmt.step();
      const totalIn = totalInStmt.getAsObject();
      totalInStmt.free();

      const totalOutStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'out'
          AND date(created_at) BETWEEN date(?) AND date(?)
      `);
      totalOutStmt.bind([brand.id, startDate, endDate]);
      totalOutStmt.step();
      const totalOut = totalOutStmt.getAsObject();
      totalOutStmt.free();

      // Opening stock for month = reconstruct same way
      const outAfterStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'out'
          AND date(created_at) > date(?)
      `);
      outAfterStmt.bind([brand.id, endDate]);
      outAfterStmt.step();
      const outAfter = outAfterStmt.getAsObject();
      outAfterStmt.free();

      const inAfterStmt = db.prepare(`
        SELECT COALESCE(SUM(quantity), 0) as total
        FROM stock_movements
        WHERE inventory_item_id = ?
          AND movement_type = 'in'
          AND date(created_at) > date(?)
      `);
      inAfterStmt.bind([brand.id, endDate]);
      inAfterStmt.step();
      const inAfter = inAfterStmt.getAsObject();
      inAfterStmt.free();

      const currentStockStmt = db.prepare(
        'SELECT current_stock FROM inventory_items WHERE id = ?'
      );
      currentStockStmt.bind([brand.id]);
      currentStockStmt.step();
      const currentStock = currentStockStmt.getAsObject();
      currentStockStmt.free();

      const closingStock = parseFloat(
        (currentStock.current_stock + outAfter.total
          - inAfter.total).toFixed(3)
      );

      const openingStock = parseFloat(
        (closingStock + totalOut.total
          - totalIn.total).toFixed(3)
      );

      result.push({
        brand_id: brand.id,
        brand_name: brand.name,
        category: brand.category,
        bottle_size_ml: brand.bottle_size_ml,
        opening_stock: openingStock,
        total_purchased: parseFloat(totalIn.total.toFixed(3)),
        total_sold: parseFloat(totalOut.total.toFixed(3)),
        closing_stock: closingStock,
      });
    }

    const monthName = new Date(year, month-1, 1)
      .toLocaleString('en-IN', { month: 'long', year: 'numeric' });

      return {
        year,
        month,
        month_name: monthName,
        statement: result,
        generated_at: new Date().toISOString(),
      };
    } catch (e) {
      console.error('excise:getMonthlyStatement error:', e.message);
      return {
        year,
        month,
        month_name: '',
        statement: [],
        generated_at: new Date().toISOString(),
      };
    }
  });

  ipcMain.handle('excise:getDateRange', () => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
      SELECT DISTINCT date(created_at) as date
      FROM stock_movements
      WHERE inventory_item_id IN (
        SELECT id FROM inventory_items WHERE is_liquor = 1
      )
        ORDER BY date DESC
        LIMIT 90
      `);
      const dates = [];
      while (stmt.step()) {
        dates.push(stmt.getAsObject());
      }
      stmt.free();
      return dates;
    } catch (e) {
      console.error('excise:getDateRange error:', e.message);
      return [];
    }
  });
}

module.exports = { registerExciseHandlers };
