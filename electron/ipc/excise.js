// electron/ipc/excise.js
const { ipcMain, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../../database/db');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getExciseMeta(db) {
  const stmt = db.prepare(
    "SELECT key, value FROM settings WHERE key IN ('restaurant_name', 'excise_licence_number', 'excise_licence_type', 'excise_district', 'excise_capacity')"
  );
  const pairs = {};
  while (stmt.step()) {
    const row = stmt.getAsObject();
    pairs[row.key] = row.value;
  }
  stmt.free();

  return {
    restaurantName: pairs.restaurant_name || 'Samindra Bar & Restaurant',
    licenceNumber: pairs.excise_licence_number || 'FL-III/JALNA/2024/001',
    licenceType: pairs.excise_licence_type || 'FL-III',
    district: pairs.excise_district || 'Jalna',
    capacity: pairs.excise_capacity || '50 persons',
  };
}

function getDailyRegisterData(db, date) {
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
      (
        brand.current_stock +
        outAfterDate.total -
        inAfterDate.total -
        inOnDate.total +
        outOnDate.total
      ).toFixed(3)
    );

    const purchasedToday = parseFloat(inOnDate.total.toFixed(3));
    const soldToday = parseFloat(outOnDate.total.toFixed(3));
    const closingStock = parseFloat((openingStock + purchasedToday - soldToday).toFixed(3));

    const purchaseDetailsStmt = db.prepare(`
      SELECT p.invoice_number, p.tp_number, p.tp_date, pi.quantity, p.supplier_id,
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
}

function getMonthlyStatementData(db, year, month) {
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const endDate = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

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

    const currentStockStmt = db.prepare('SELECT current_stock FROM inventory_items WHERE id = ?');
    currentStockStmt.bind([brand.id]);
    currentStockStmt.step();
    const currentStock = currentStockStmt.getAsObject();
    currentStockStmt.free();

    const closingStock = parseFloat((currentStock.current_stock + outAfter.total - inAfter.total).toFixed(3));
    const openingStock = parseFloat((closingStock + totalOut.total - totalIn.total).toFixed(3));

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

  const monthName = new Date(year, month - 1, 1).toLocaleString('en-IN', {
    month: 'long',
    year: 'numeric',
  });

  return {
    year,
    month,
    month_name: monthName,
    statement: result,
    generated_at: new Date().toISOString(),
  };
}

function buildDailyPdfHtml(meta, data) {
  const totalSold = data.register.reduce((sum, r) => sum + r.sold_today, 0);
  const totalPurchased = data.register.reduce((sum, r) => sum + r.purchased_today, 0);

  const rows = data.register
    .map((row, idx) => {
      const tpNos = row.purchase_details.length > 0
        ? row.purchase_details
            .map((p) => (p.tp_number || '').trim())
            .filter(Boolean)
        : [];

      const uniqueTp = [...new Set(tpNos)];
      const tpDisplay = uniqueTp.length > 0 ? uniqueTp.join(', ') : '-';

      const remarks = row.purchase_details.length > 0
        ? row.purchase_details.map((p) => `Inv: ${p.invoice_number || '-'}`).join(', ')
        : '';

      return `
      <tr>
        <td class="center">${idx + 1}</td>
        <td>${escapeHtml(row.brand_name)}</td>
        <td class="center">${escapeHtml(row.bottle_size_ml)} ml</td>
        <td class="num">${Number(row.opening_stock).toFixed(3)}</td>
        <td class="num">${Number(row.purchased_today).toFixed(3)}</td>
        <td class="num">${Number(row.sold_today).toFixed(3)}</td>
        <td class="num">${Number(row.closing_stock).toFixed(3)}</td>
        <td>${escapeHtml(tpDisplay)}</td>
        <td>${escapeHtml(remarks)}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 20px; }
    .title { text-align: center; font-size: 16px; font-weight: 700; margin-bottom: 6px; }
    .subtitle { text-align: center; font-size: 13px; font-weight: 700; margin-bottom: 12px; }
    .meta { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    .meta td { padding: 4px 6px; border: 1px solid #333; }
    table.main { width: 100%; border-collapse: collapse; }
    table.main th, table.main td { border: 1px solid #333; padding: 4px 6px; vertical-align: top; }
    table.main th { background: #f4f4f4; font-size: 11px; }
    .num { text-align: right; font-family: Consolas, monospace; }
    .center { text-align: center; }
    .footer { margin-top: 12px; }
  </style>
</head>
<body>
  <div class="title">${escapeHtml(meta.restaurantName)}</div>
  <div class="subtitle">Excise Stock Register - Form FLR 1/A</div>

  <table class="meta">
    <tr>
      <td><strong>FL Licence No:</strong> ${escapeHtml(meta.licenceNumber)}</td>
      <td><strong>Licence Type:</strong> ${escapeHtml(meta.licenceType)}</td>
    </tr>
    <tr>
      <td><strong>District:</strong> ${escapeHtml(meta.district)}</td>
      <td><strong>Licensed Capacity:</strong> ${escapeHtml(meta.capacity)}</td>
    </tr>
    <tr>
      <td colspan="2"><strong>Date:</strong> ${escapeHtml(data.date)}</td>
    </tr>
  </table>

  <table class="main">
    <thead>
      <tr>
        <th style="width:4%">Sr</th>
        <th style="width:22%">Brand Name</th>
        <th style="width:10%">Bottle Size</th>
        <th style="width:10%">Opening</th>
        <th style="width:10%">Purchased</th>
        <th style="width:10%">Sold</th>
        <th style="width:10%">Closing</th>
        <th style="width:12%">TP No</th>
        <th style="width:12%">Remarks</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="9" class="center">No records</td></tr>'}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="4"><strong>Total</strong></td>
        <td class="num"><strong>${totalPurchased.toFixed(3)}</strong></td>
        <td class="num"><strong>${totalSold.toFixed(3)}</strong></td>
        <td colspan="3"></td>
      </tr>
    </tfoot>
  </table>

  <div class="footer">Generated: ${new Date(data.generated_at).toLocaleString('en-IN')}</div>
</body>
</html>`;
}

function buildMonthlyPdfHtml(meta, data) {
  const totalOpening = data.statement.reduce((sum, r) => sum + r.opening_stock, 0);
  const totalPurchased = data.statement.reduce((sum, r) => sum + r.total_purchased, 0);
  const totalSold = data.statement.reduce((sum, r) => sum + r.total_sold, 0);
  const totalClosing = data.statement.reduce((sum, r) => sum + r.closing_stock, 0);

  const rows = data.statement
    .map((row, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td>${escapeHtml(row.brand_name)}</td>
        <td class="center">${escapeHtml(row.bottle_size_ml)} ml</td>
        <td class="num">${Number(row.opening_stock).toFixed(3)}</td>
        <td class="num">${Number(row.total_purchased).toFixed(3)}</td>
        <td class="num">${Number(row.total_sold).toFixed(3)}</td>
        <td class="num">${Number(row.closing_stock).toFixed(3)}</td>
      </tr>`)
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 20px; }
    .title { text-align: center; font-size: 16px; font-weight: 700; margin-bottom: 6px; }
    .subtitle { text-align: center; font-size: 13px; font-weight: 700; margin-bottom: 12px; }
    .meta { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    .meta td { padding: 4px 6px; border: 1px solid #333; }
    table.main { width: 100%; border-collapse: collapse; }
    table.main th, table.main td { border: 1px solid #333; padding: 4px 6px; }
    table.main th { background: #f4f4f4; font-size: 11px; }
    .num { text-align: right; font-family: Consolas, monospace; }
    .center { text-align: center; }
    .footer { margin-top: 12px; }
  </style>
</head>
<body>
  <div class="title">${escapeHtml(meta.restaurantName)}</div>
  <div class="subtitle">Monthly Statement of Excise - Form FLR-4</div>

  <table class="meta">
    <tr>
      <td><strong>FL Licence No:</strong> ${escapeHtml(meta.licenceNumber)}</td>
      <td><strong>Licence Type:</strong> ${escapeHtml(meta.licenceType)}</td>
    </tr>
    <tr>
      <td><strong>District:</strong> ${escapeHtml(meta.district)}</td>
      <td><strong>Month:</strong> ${escapeHtml(data.month_name)}</td>
    </tr>
  </table>

  <table class="main">
    <thead>
      <tr>
        <th style="width:4%">Sr</th>
        <th style="width:30%">Brand Name</th>
        <th style="width:12%">Bottle Size</th>
        <th style="width:12%">Opening</th>
        <th style="width:12%">Purchased</th>
        <th style="width:12%">Sold</th>
        <th style="width:12%">Closing</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="7" class="center">No records</td></tr>'}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="3"><strong>Total</strong></td>
        <td class="num"><strong>${totalOpening.toFixed(3)}</strong></td>
        <td class="num"><strong>${totalPurchased.toFixed(3)}</strong></td>
        <td class="num"><strong>${totalSold.toFixed(3)}</strong></td>
        <td class="num"><strong>${totalClosing.toFixed(3)}</strong></td>
      </tr>
    </tfoot>
  </table>

  <div class="footer">Generated: ${new Date(data.generated_at).toLocaleString('en-IN')}</div>
</body>
</html>`;
}

async function exportPdfFromHtml(win, html, title, defaultPath) {
  const saveResult = await dialog.showSaveDialog(win, {
    title,
    defaultPath,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return { success: false, canceled: true };
  }

  const pdfWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: false,
      offscreen: true,
    },
  });

  try {
    await pdfWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
    const buffer = await pdfWindow.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      marginsType: 1,
      landscape: false,
    });

    fs.writeFileSync(saveResult.filePath, buffer);
    return { success: true, path: saveResult.filePath };
  } finally {
    if (!pdfWindow.isDestroyed()) {
      pdfWindow.destroy();
    }
  }
}

function registerExciseHandlers() {
  ipcMain.handle('excise:getDailyRegister', (_, date) => {
    const db = getDb();
    try {
      return getDailyRegisterData(db, date);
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
      return getMonthlyStatementData(db, year, month);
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

  ipcMain.handle('excise:exportDailyPDF', async (event, date) => {
    const db = getDb();
    try {
      const data = getDailyRegisterData(db, date);
      const meta = getExciseMeta(db);
      const html = buildDailyPdfHtml(meta, data);
      const win = BrowserWindow.fromWebContents(event.sender);
      const fileName = `excise-register-${date}.pdf`;
      return await exportPdfFromHtml(win, html, 'Export Excise Daily Register PDF', path.join(process.env.USERPROFILE || '', 'Downloads', fileName));
    } catch (e) {
      console.error('excise:exportDailyPDF error:', e.message);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('excise:exportMonthlyPDF', async (event, year, month) => {
    const db = getDb();
    try {
      const data = getMonthlyStatementData(db, year, month);
      const meta = getExciseMeta(db);
      const html = buildMonthlyPdfHtml(meta, data);
      const win = BrowserWindow.fromWebContents(event.sender);
      const monthCode = `${year}-${String(month).padStart(2, '0')}`;
      const fileName = `excise-monthly-${monthCode}.pdf`;
      return await exportPdfFromHtml(win, html, 'Export Excise Monthly Statement PDF', path.join(process.env.USERPROFILE || '', 'Downloads', fileName));
    } catch (e) {
      console.error('excise:exportMonthlyPDF error:', e.message);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerExciseHandlers };
