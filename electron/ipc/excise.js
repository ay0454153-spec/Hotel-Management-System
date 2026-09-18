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

const REGISTER_SIZES = [2000, 1000, 750, 650, 500, 375, 330, 275, 180, 90, 60];

function formatRegisterNumber(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.0005) return '';
  const rounded = Math.round(num);
  if (Math.abs(num - rounded) < 0.001) return String(rounded);
  return num.toFixed(3).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

function findNearestRegisterSize(size) {
  if (REGISTER_SIZES.includes(size)) return size;
  if (!size || !Number.isFinite(size)) return null;
  return REGISTER_SIZES.reduce((nearest, current) =>
    Math.abs(current - size) < Math.abs(nearest - size) ? current : nearest
  , REGISTER_SIZES[0]);
}

function createBlankSizeMap() {
  const map = {};
  REGISTER_SIZES.forEach((size) => {
    map[size] = 0;
  });
  return map;
}

function buildRegisterBuckets(row) {
  const opening = createBlankSizeMap();
  const receipts = createBlankSizeMap();
  const sales = createBlankSizeMap();
  const closing = createBlankSizeMap();

  const bottleSize = findNearestRegisterSize(Number(row.bottle_size_ml));
  if (bottleSize) {
    opening[bottleSize] += Number(row.opening_stock || 0);
    receipts[bottleSize] += Number(row.purchased_today || 0);
    closing[bottleSize] += Number(row.closing_stock || 0);
  }

  (row.sales_breakdown || []).forEach((sale) => {
    const sourceSize = Number(sale.peg_size_ml);
    const mappedSize = findNearestRegisterSize(sourceSize);
    if (!mappedSize) return;

    const totalMl = Number(sale.total_ml || 0);
    if (!Number.isFinite(totalMl) || totalMl <= 0) return;

    // Convert sold volume into equivalent units for the mapped legal register size.
    sales[mappedSize] += totalMl / mappedSize;
  });

  return { opening, receipts, sales, closing };
}

function formatRegisterDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

function formatRegisterSizeLabel(size) {
  if (size === 2000) return '2 ltr';
  if (size === 1000) return '1 ltr';
  return String(size);
}

function getExciseMeta(db) {
  const stmt = db.prepare(
    "SELECT key, value FROM settings WHERE key IN ('restaurant_name', 'restaurant_address', 'excise_licence_number', 'excise_licence_type', 'excise_district', 'excise_capacity', 'excise_address')"
  );
  const pairs = {};
  while (stmt.step()) {
    const row = stmt.getAsObject();
    pairs[row.key] = row.value;
  }
  stmt.free();

  return {
    restaurantName: pairs.restaurant_name || 'HotelBarDost Bar & Restaurant',
    address: pairs.excise_address || pairs.restaurant_address || '',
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
        AND pi.inventory_item_id = sm.inventory_item_id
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
        AND mi.inventory_item_id = sm.inventory_item_id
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
  const grouped = data.register.reduce((acc, row) => {
    const key = row.category || 'Liquor';
    if (!acc[key]) acc[key] = [];
    acc[key].push(row);
    return acc;
  }, {});

  const groupedEntries = Object.entries(grouped).sort((a, b) => a[0].localeCompare(b[0]));

  const totals = {
    opening: createBlankSizeMap(),
    receipts: createBlankSizeMap(),
    sales: createBlankSizeMap(),
    closing: createBlankSizeMap(),
  };

  const sectionRows = groupedEntries.map(([categoryName, rows]) => {
    const categoryTotals = {
      opening: createBlankSizeMap(),
      receipts: createBlankSizeMap(),
      sales: createBlankSizeMap(),
      closing: createBlankSizeMap(),
    };

    const bodyRows = rows.map((row) => {
      const tpNos = row.purchase_details.length > 0
        ? row.purchase_details
            .map((p) => (p.tp_number || '').trim())
            .filter(Boolean)
        : [];
      const tpDisplay = [...new Set(tpNos)].join(', ');
      const buckets = buildRegisterBuckets(row);

      REGISTER_SIZES.forEach((size) => {
        categoryTotals.opening[size] += buckets.opening[size];
        categoryTotals.receipts[size] += buckets.receipts[size];
        categoryTotals.sales[size] += buckets.sales[size];
        categoryTotals.closing[size] += buckets.closing[size];

        totals.opening[size] += buckets.opening[size];
        totals.receipts[size] += buckets.receipts[size];
        totals.sales[size] += buckets.sales[size];
        totals.closing[size] += buckets.closing[size];
      });

      const renderSizeCells = (sizeMap) => REGISTER_SIZES
        .map((size) => `<td class="num">${formatRegisterNumber(sizeMap[size])}</td>`)
        .join('');

      return `
        <tr>
          <td class="brand">${escapeHtml(row.brand_name)}</td>
          <td class="tp">${escapeHtml(tpDisplay)}</td>
          ${renderSizeCells(buckets.opening)}
          ${renderSizeCells(buckets.receipts)}
          ${renderSizeCells(buckets.sales)}
          ${renderSizeCells(buckets.closing)}
        </tr>`;
    }).join('');

    const renderTotalCells = (sizeMap) => REGISTER_SIZES
      .map((size) => `<td class="num bold">${formatRegisterNumber(sizeMap[size])}</td>`)
      .join('');

    return `
      <tr class="category-row">
        <td class="brand">${escapeHtml(categoryName.toUpperCase())}</td>
        <td class="tp"></td>
        ${REGISTER_SIZES.map(() => '<td></td>').join('')}
        ${REGISTER_SIZES.map(() => '<td></td>').join('')}
        ${REGISTER_SIZES.map(() => '<td></td>').join('')}
        ${REGISTER_SIZES.map(() => '<td></td>').join('')}
      </tr>
      ${bodyRows}
      <tr class="section-total">
        <td class="brand">S. ${escapeHtml(categoryName.toUpperCase())}</td>
        <td class="tp"></td>
        ${renderTotalCells(categoryTotals.opening)}
        ${renderTotalCells(categoryTotals.receipts)}
        ${renderTotalCells(categoryTotals.sales)}
        ${renderTotalCells(categoryTotals.closing)}
      </tr>`;
  }).join('');

  const renderGrandTotalCells = (sizeMap) => REGISTER_SIZES
    .map((size) => `<td class="num bold">${formatRegisterNumber(sizeMap[size])}</td>`)
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    body { font-family: 'Times New Roman', serif; font-size: 9px; color: #111; margin: 0; }
    .header { text-align: center; line-height: 1.1; margin-bottom: 4px; }
    .form-title { font-size: 22px; font-weight: 700; letter-spacing: 0.4px; }
    .shop-title { font-size: 27px; font-weight: 700; margin-top: 2px; }
    .licence-line { font-size: 26px; font-weight: 700; margin-top: 2px; }
    .meta-line { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
    .meta-line td { padding: 0 2px; font-size: 10px; vertical-align: middle; }
    .right { text-align: right; }
    .main { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .main th, .main td { border: 0.8px solid #111; padding: 1px 2px; text-align: center; font-size: 8px; }
    .main thead th { font-weight: 700; }
    .main .group { font-size: 7px; text-transform: uppercase; letter-spacing: 0.2px; }
    .main .size { font-size: 7px; }
    .brand { text-align: left !important; width: 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tp { width: 36px; font-size: 7px; }
    .num { text-align: right !important; font-family: 'Courier New', monospace; padding-right: 3px !important; }
    .category-row td { border-top-width: 1.2px; }
    .category-row .brand { font-weight: 700; letter-spacing: 0.2px; }
    .section-total td { border-top-width: 1.2px; }
    .grand-total td { border-top-width: 1.3px; border-bottom-width: 1.3px; }
    .bold { font-weight: 700; }
  </style>
</head>
<body>
  <div class="header">
    <div class="form-title">FORM F.L.R. - 1A/2A/3A</div>
    <div class="shop-title">${escapeHtml(meta.restaurantName.toUpperCase())}</div>
    <div class="licence-line">LICENSE NO. ${escapeHtml(meta.licenceType)} ${escapeHtml(meta.licenceNumber)}</div>
  </div>

  <table class="meta-line">
    <tr>
      <td></td>
      <td class="right"><strong>Date :</strong> ${escapeHtml(formatRegisterDate(data.date))}</td>
      <td class="right"><strong>Page No :</strong> 1</td>
    </tr>
  </table>

  <table class="main">
    <thead>
      <tr>
        <th rowspan="2" class="brand">Brand</th>
        <th rowspan="2" class="tp">TP.<br>No.</th>
        <th colspan="7" class="group">Opening</th>
        <th colspan="7" class="group">Receipts</th>
        <th colspan="7" class="group">Sales</th>
        <th colspan="7" class="group">Closing</th>
      </tr>
      <tr>
        ${REGISTER_SIZES.map((size) => `<th class="size">${formatRegisterSizeLabel(size)}</th>`).join('')}
        ${REGISTER_SIZES.map((size) => `<th class="size">${formatRegisterSizeLabel(size)}</th>`).join('')}
        ${REGISTER_SIZES.map((size) => `<th class="size">${formatRegisterSizeLabel(size)}</th>`).join('')}
        ${REGISTER_SIZES.map((size) => `<th class="size">${formatRegisterSizeLabel(size)}</th>`).join('')}
      </tr>
    </thead>
    <tbody>
      ${sectionRows || `<tr><td colspan="30">No records</td></tr>`}
    </tbody>
    <tfoot>
      <tr class="grand-total">
        <td class="brand bold">GRAND TOTAL</td>
        <td></td>
        ${renderGrandTotalCells(totals.opening)}
        ${renderGrandTotalCells(totals.receipts)}
        ${renderGrandTotalCells(totals.sales)}
        ${renderGrandTotalCells(totals.closing)}
      </tr>
    </tfoot>
  </table>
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

async function exportPdfFromHtml(win, html, title, defaultPath, pdfOptions = {}) {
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
      ...pdfOptions,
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
      return await exportPdfFromHtml(
        win,
        html,
        'Export Excise Daily Register PDF',
        path.join(process.env.USERPROFILE || '', 'Downloads', fileName),
        { landscape: true }
      );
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
