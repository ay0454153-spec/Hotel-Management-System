// electron/utils/receiptPrint.js
// Canonical customer-bill renderer + thermal print plumbing.
//
// One builder, eight operator-selectable layouts (settings.receipt_layout):
//   'sections' — premium: BAR MENU / FOOD MENU banded sections (default)
//   'classic'  — old-school mono ledger, dashed rules, plain subtotal rows
//   'compact'  — paper-saver: smallest footprint, single-line items
//   'modern'   — sans-serif, inverted bands, two-line item rows
//   'folio'    — invoice look: serial-numbered items, boxed grand total
//   'docket'   — counter stub: huge bill no + total, single-line items
//   'contour'  — minimal sans: zero rules, whitespace-separated blocks
//   'register' — ruled ledger grid, every row lined, most rows per roll
//
// Presentation only — this module reads a bill object and emits HTML / print
// jobs. It never writes to the database and never recreates transactions.

const { isVirtualPrinter, resolvePrintTarget } = require('./silentPrint');

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function _readSetting(db, key, fallback) {
  try {
    const s = db.prepare('SELECT value FROM settings WHERE key=?');
    s.bind([key]);
    s.step();
    const v = s.getAsObject()?.value;
    s.free();
    return v ?? fallback;
  } catch (_) { return fallback; }
}

// Every receipt-relevant setting in one read — callers stop repeating 5 stmts.
function receiptSettings(db) {
  return {
    paperSize: _readSetting(db, 'thermal_paper_size', '80mm') || '80mm',
    fontSize: _readSetting(db, 'thermal_font_size', 'medium') || 'medium',
    copies: parseInt(_readSetting(db, 'thermal_copies', '1')) || 1,
    footerText: _readSetting(db, 'receipt_footer_text', '') || '',
    printerName: _readSetting(db, 'thermal_printer_name', '') || '',
    layout: _readSetting(db, 'receipt_layout', 'sections') || 'sections',
  };
}

// ---------------------------------------------------------------------------
// Canonical print data — everything every layout needs, computed once.
// ---------------------------------------------------------------------------

const _fmtD = (v) => {
  if (!v) return '';
  const d = new Date(String(v).replace(' ', 'T'));
  if (isNaN(d)) return '';
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};
const _fmtT = (v) => {
  if (!v) return '';
  const d = new Date(String(v).replace(' ', 'T'));
  if (isNaN(d)) return '';
  let h = d.getHours(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ap}`;
};
const _money = (n) => Number(n || 0).toFixed(2);

// Groups items into bar/food using the SAME is_liquor rule the billing
// service uses (menu_items.is_liquor OR inventory_items.is_liquor). Section
// subtotals are computed from lines so they always reconcile with the paper.
function prepBill(bill) {
  const items = Array.isArray(bill.items) ? bill.items : [];
  const tagged = items.map(i => ({
    name: i.item_name || i.name || '',
    qty: Number(i.quantity || 0),
    rate: Number(i.unit_price || 0),
    total: i.total != null ? Number(i.total) : Number(i.quantity || 0) * Number(i.unit_price || 0),
    isLiquor: !!(i.is_liquor || i.mi_liquor || i.inv_liquor),
    peg: i.peg_size_ml ? `${i.peg_size_ml}ml` : '',
  }));
  const barItems = tagged.filter(i => i.isLiquor);
  const foodItems = tagged.filter(i => !i.isLiquor);
  const barSub = barItems.reduce((s, i) => s + i.total, 0);
  const foodSub = foodItems.reduce((s, i) => s + i.total, 0);
  const totalQty = tagged.reduce((s, i) => s + i.qty, 0);

  const pays = (bill.payments || []).filter(p => p.status === 'completed');
  const methodLabel = pays.length > 1
    ? pays.map(p => String(p.method).toUpperCase()).join('+')
    : String(bill.payment_method || '').toUpperCase();
  const paidSum = pays.reduce((s, p) => s + Number(p.amount || 0), 0);
  const balance = Number(bill.grand_total || 0) - paidSum;

  const outTime = bill.paid_at || bill.created_at;
  const orderLabel = bill.table_number
    ? `Table: ${bill.table_number}${bill.floor_name ? ' · ' + bill.floor_name : ''}`
    : (bill.order_type === 'delivery' ? 'DELIVERY' : bill.order_type === 'takeaway' ? 'TAKEAWAY' : 'QUICK BILL');
  const custName = bill.customer_name || bill.khata_customer_name || '';

  // Left/right cells zipped — empty values collapse, never print bare labels.
  const metaLefts = [
    custName ? `Cust: ${custName}` : '',
    orderLabel,
    bill.order_type && bill.table_number ? `Type: ${String(bill.order_type).replace(/^\w/, c => c.toUpperCase())}` : '',
    `Bill By: ${bill.cashier_name || 'Staff'}`,
    bill.waiter_name ? `Waiter: ${bill.waiter_name}` : '',
    `Mode: ${methodLabel || '—'}`,
  ].filter(Boolean);
  const metaRights = [
    `Bill No: ${bill.bill_number || ''}`,
    bill.replaces_bill_number ? `Replaces: ${bill.replaces_bill_number} (voided)` : '',
    `Date: ${_fmtD(outTime)}`,
    `Time: ${_fmtT(outTime)}`,
  ].filter(Boolean);
  const metaRows = [];
  for (let i = 0, n = Math.max(metaLefts.length, metaRights.length); i < n; i++) {
    metaRows.push([metaLefts[i] || '', metaRights[i] || '']);
  }

  // Tax/discount rows — only materialized when > 0, so no dead paper.
  const adjRows = [];
  if (Number(bill.food_gst_amount) > 0) adjRows.push([`Food GST ${bill.food_gst_percent || ''}%`, _money(bill.food_gst_amount)]);
  if (Number(bill.liquor_excise_amount) > 0) adjRows.push([`Excise ${bill.liquor_excise_percent || ''}%`, _money(bill.liquor_excise_amount)]);
  if (Number(bill.gst_amount) > 0 && !adjRows.length) adjRows.push([`GST ${bill.gst_percent || ''}%`, _money(bill.gst_amount)]);
  if (Number(bill.discount_amount) > 0) adjRows.push(['Discount', `-${_money(bill.discount_amount)}`]);

  return {
    bill, barItems, foodItems, barSub, foodSub, totalQty,
    hasBar: barItems.length > 0, hasFood: foodItems.length > 0,
    showSections: barItems.length > 0 && foodItems.length > 0,
    subtotal: tagged.reduce((s, i) => s + i.total, 0),
    adjRows, pays, paidSum, balance: Math.max(0, balance),
    metaRows, methodLabel, outTime, custName,
  };
}

// ---------------------------------------------------------------------------
// Shared CSS / chrome helpers
// ---------------------------------------------------------------------------

const _fontMap = (paperSize) => ({
  small:  paperSize === '58mm' ? 8  : 9,
  medium: paperSize === '58mm' ? 10 : 11,
  large:  paperSize === '58mm' ? 12 : 13,
});

function _chrome({ bill, d, paperSize, baseFontSize, footerText, upiQrDataUrl, fontStack }) {
  const customFooter = String(footerText || '').trim() || 'THANK YOU, VISIT AGAIN....!';
  const head = `
${bill.restaurant_logo ? `<div class="center" style="font-size:32px;margin-bottom:2px">${esc(bill.restaurant_logo)}</div>` : ''}
<div class="center name">${esc(bill.restaurant_name || 'HotelBarDost Bar & Restaurant')}</div>
${bill.restaurant_address ? `<div class="center">${esc(bill.restaurant_address)}</div>` : ''}
${bill.restaurant_phone ? `<div class="center">${esc(bill.restaurant_phone)}</div>` : ''}
${bill.restaurant_gstin ? `<div class="center quiet">GSTIN: ${esc(bill.restaurant_gstin)}</div>` : ''}
${bill.restaurant_license ? `<div class="center quiet">Lic: ${esc(bill.restaurant_license)}</div>` : ''}`;

  const metaTable = `<table class="meta">${d.metaRows.map(([l, r]) =>
    `<tr><td class="l">${esc(l)}</td><td class="r">${esc(r)}</td></tr>`).join('')}</table>`;

  const qrBlock = upiQrDataUrl
    ? `<div class="qr"><img src="${esc(upiQrDataUrl)}" style="width:${paperSize === '58mm' ? '22mm' : '30mm'};height:${paperSize === '58mm' ? '22mm' : '30mm'}" /><div><div style="font-weight:700">SCAN &amp; PAY</div><div class="quiet">${esc(bill.upi_id || '')}</div></div></div>`
    : '';

  const foot = `
<div class="center" style="margin:2px 0">
  ${customFooter.split('\n').map(line => `<div>${esc(line)}</div>`).join('')}
</div>
${qrBlock}
<div class="center powered">Powered by HotelBarDost</div>`;

  return { head, metaTable, foot, customFooter };
}

const _payRows = (d) => {
  if (d.pays.length <= 1) return '';
  let h = d.pays.map(p =>
    `<tr><td>${esc(String(p.method).toUpperCase())}</td><td class="amt">${_money(p.amount)}</td></tr>`).join('');
  if (d.balance > 0.001) h += `<tr><td class="lbl">Balance Due</td><td class="amt">₹${d.balance.toFixed(2)}</td></tr>`;
  return h;
};

const _itemRow = (i, pad = '2px 2px') => `
<tr>
  <td style="text-align:left;padding:${pad} 0 0;vertical-align:top;word-break:break-word">${esc(i.name)}${i.peg ? ` <span style="font-size:85%">${esc(i.peg)}</span>` : ''}</td>
  <td style="text-align:center;padding:${pad};vertical-align:top;width:12%">${i.qty}</td>
  <td style="text-align:right;padding:${pad};vertical-align:top;width:20%;white-space:nowrap">${_money(i.rate)}</td>
  <td style="text-align:right;padding:${pad} 0;vertical-align:top;width:24%;white-space:nowrap">${_money(i.total)}</td>
</tr>`;

const _itemsTable = (list, pad) => `
<table><thead>
  <tr style="font-weight:700">
    <th style="text-align:left;padding:1px 0">ITEM</th>
    <th style="text-align:center;padding:1px 2px;width:12%">QTY</th>
    <th style="text-align:right;padding:1px 2px;width:20%">RATE</th>
    <th style="text-align:right;padding:1px 0;width:24%">AMT</th>
  </tr></thead>
  <tbody>${list.map(i => _itemRow(i, pad)).join('')}</tbody>
</table>`;

// ---------------------------------------------------------------------------
// LAYOUT 1 — 'sections' (premium, default)
// BAR MENU / FOOD MENU dashed bands + per-section subtotals + tax rows.
// ---------------------------------------------------------------------------
function _buildSections(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  const sec = (label, list, sub) => `
<div class="band">· ${label} ·</div>
${_itemsTable(list)}
<table class="tot"><tr><td class="lbl">${label === 'BAR MENU' ? 'Bar' : 'Food'} Subtotal</td><td class="amt">${_money(sub)}</td></tr></table>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Cascadia Mono','Cascadia Code','Consolas','Lucida Console','Courier New',monospace; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2mm 2mm 2mm 3mm; color: #000; background: #fff; line-height: 1.3; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 5}px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 1px; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.line { border-top: 1px solid #000; margin: 3px 0; }
.line-thick { border-top: 2px solid #000; margin: 4px 0; }
.band { font-weight: 900; text-transform: uppercase; text-align: center; letter-spacing: 1px;
        border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 2px 0; margin: 3px 0 2px; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
.meta td { vertical-align: top; padding: 0.5px 0; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 1px 0; } .tot .lbl { font-weight: 700; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 4 : 6)}px; font-weight: 900; line-height: 1.25; letter-spacing: 0.5px; }
.grand-total td { border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 3px 0; }
.qr { display: flex; align-items: center; gap: 5mm; margin: 3px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="line"></div>
${metaTable}
${d.showSections
  ? `${d.hasBar ? sec('BAR MENU', d.barItems, d.barSub) : ''}${d.hasFood ? sec('FOOD MENU', d.foodItems, d.foodSub) : ''}`
  : `<div class="line"></div>${_itemsTable([...d.barItems, ...d.foodItems])}`}
<div class="line"></div>
<table class="tot">
  <tr><td class="lbl">Total Qty</td><td class="amt">${d.totalQty}</td></tr>
  <tr><td class="lbl">Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td class="lbl">${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
  <tr class="grand-total"><td class="lbl net">GRAND TOTAL</td><td class="amt net">₹${_money(bill.grand_total)}</td></tr>
  ${_payRows(d)}
</table>
<div class="line-thick"></div>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 2 — 'classic' — old-school mono ledger, dashed rules.
// ---------------------------------------------------------------------------
function _buildClassic(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  const flat = [...d.barItems, ...d.foodItems];
  const groupRows = [];
  if (d.showSections && d.hasBar) {
    groupRows.push(`<tr><td colspan="4" style="font-weight:700;padding-top:2px">-- BAR ITEMS --</td></tr>`);
    groupRows.push(...d.barItems.map(i => _itemRow(i, '1px 2px')));
    groupRows.push(`<tr><td colspan="3" style="text-align:right;font-weight:700">Bar Total</td><td style="text-align:right;font-weight:700;white-space:nowrap">${_money(d.barSub)}</td></tr>`);
  }
  if (d.showSections && d.hasFood) {
    groupRows.push(`<tr><td colspan="4" style="font-weight:700;padding-top:2px">-- FOOD ITEMS --</td></tr>`);
    groupRows.push(...d.foodItems.map(i => _itemRow(i, '1px 2px')));
    groupRows.push(`<tr><td colspan="3" style="text-align:right;font-weight:700">Food Total</td><td style="text-align:right;font-weight:700;white-space:nowrap">${_money(d.foodSub)}</td></tr>`);
  }
  const body = d.showSections ? groupRows.join('') : flat.map(i => _itemRow(i, '1px 2px')).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Cascadia Mono','Cascadia Code','Consolas','Lucida Console','Courier New',monospace; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2mm 2mm 2mm 3mm; color: #000; background: #fff; line-height: 1.3; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 4}px; font-weight: 700; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.dash { border-top: 1px dashed #000; margin: 3px 0; }
.solid { border-top: 1px solid #000; margin: 3px 0; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
.meta td { vertical-align: top; padding: 0.5px 0; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 1px 0; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.gross td { border-top: 1px solid #000; padding-top: 2px; font-weight: 700; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 3 : 4)}px; font-weight: 700; }
.grand td { border-top: 1px solid #000; border-bottom: 1px dashed #000; padding: 3px 0; }
.qr { display: flex; align-items: center; gap: 5mm; margin: 3px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="dash"></div>
${metaTable}
<div class="dash"></div>
<table><thead>
  <tr style="font-weight:700">
    <th style="text-align:left">PRODUCT</th><th style="text-align:center;width:12%">QTY</th>
    <th style="text-align:right;width:20%">RATE</th><th style="text-align:right;width:24%">AMT</th>
  </tr></thead><tbody>${body}
  <tr class="gross"><td>TOTAL QTY</td><td style="text-align:center">${d.totalQty}</td><td colspan="2"></td></tr>
</tbody></table>
<div class="dash"></div>
<table class="tot">
  <tr><td>Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
  <tr class="grand"><td class="net">GRAND TOTAL</td><td class="amt net">Rs.${_money(bill.grand_total)}</td></tr>
  ${_payRows(d)}
</table>
<div class="solid"></div>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 3 — 'compact' — paper saver. One line per item, minimal chrome.
// ---------------------------------------------------------------------------
function _buildCompact(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  const oneLine = (i) => `<tr><td style="padding:0.5px 0;vertical-align:top;word-break:break-word">${i.qty}× ${esc(i.name)}${i.peg ? ` ${esc(i.peg)}` : ''}</td><td style="text-align:right;padding:0.5px 0;vertical-align:top;width:26%;white-space:nowrap">${_money(i.total)}</td></tr>`;
  const sec = (label, list, sub) => `
<tr><td colspan="2" style="font-weight:700;padding:1.5px 0 0.5px">· ${label} ·</td></tr>
${list.map(oneLine).join('')}
<tr><td style="text-align:right;font-weight:700;font-size:${o.baseFontSize - 1}px">${label.split(' ')[0]} subtotal</td><td style="text-align:right;font-weight:700;white-space:nowrap;font-size:${o.baseFontSize - 1}px">${_money(sub)}</td></tr>`;

  const rows = d.showSections
    ? `${d.hasBar ? sec('BAR MENU', d.barItems, d.barSub) : ''}${d.hasFood ? sec('FOOD MENU', d.foodItems, d.foodSub) : ''}`
    : [...d.barItems, ...d.foodItems].map(oneLine).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Cascadia Mono','Cascadia Code','Consolas','Lucida Console','Courier New',monospace; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 1.5mm 2mm; color: #000; background: #fff; line-height: 1.22; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 3}px; font-weight: 700; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.line { border-top: 1px solid #000; margin: 2px 0; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
.meta td { vertical-align: top; padding: 0; font-size: ${o.baseFontSize - 1}px; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 0.5px 0; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 3 : 4)}px; font-weight: 900; }
.grand td { border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 2px 0; }
.qr { display: flex; align-items: center; gap: 4mm; margin: 2px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="line"></div>
${metaTable}
<div class="line"></div>
<table><tbody>${rows}</tbody></table>
<div class="line"></div>
<table class="tot">
  <tr><td>Qty ${d.totalQty} · Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
  <tr class="grand"><td class="net">GRAND TOTAL</td><td class="amt net">₹${_money(bill.grand_total)}</td></tr>
  ${_payRows(d)}
</table>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 4 — 'modern' — sans-serif, inverted bands, two-line item rows.
// ---------------------------------------------------------------------------
function _buildModern(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  const item = (i) => `
<tr>
  <td style="padding:1.5px 0 0;vertical-align:top;word-break:break-word">${esc(i.name)}${i.peg ? ` <span class="quiet">${esc(i.peg)}</span>` : ''}</td>
  <td rowspan="2" style="text-align:right;vertical-align:top;padding:1.5px 0 0;width:26%;white-space:nowrap;font-weight:600">${_money(i.total)}</td>
</tr>
<tr><td class="quiet" style="padding:0 0 1.5px">${i.qty} × ${_money(i.rate)}</td></tr>`;
  const sec = (label, list, sub) => `
<div class="band">${label}</div>
<table>${list.map(item).join('')}
<tr><td style="text-align:right;font-weight:700;border-top:1px solid #000;padding-top:1px">${label.split(' ')[0]} subtotal</td><td style="text-align:right;font-weight:700;border-top:1px solid #000;white-space:nowrap">${_money(sub)}</td></tr>
</table>`;

  const body = d.showSections
    ? `${d.hasBar ? sec('BAR MENU', d.barItems, d.barSub) : ''}${d.hasFood ? sec('FOOD MENU', d.foodItems, d.foodSub) : ''}`
    : `<div class="band">ITEMS</div><table>${[...d.barItems, ...d.foodItems].map(item).join('')}</table>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Segoe UI Variable Text','Segoe UI','Nirmala UI',Arial,sans-serif; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2mm 2.5mm; color: #000; background: #fff; line-height: 1.3; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 4}px; font-weight: 800; letter-spacing: 0.5px; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.line { border-top: 1px solid #000; margin: 3px 0; }
.band { background: #000; color: #fff; font-weight: 800; font-size: ${o.baseFontSize}px; letter-spacing: 1.5px;
        text-transform: uppercase; text-align: center; padding: 2px 4px; margin: 3px 0 1px; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
.meta td { vertical-align: top; padding: 0.5px 0; font-size: ${o.baseFontSize - 1}px; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 1px 0; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.grand { background: #000; color: #fff; }
.grand td { padding: 4px 4px; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 4 : 6)}px; font-weight: 800; letter-spacing: 0.5px; }
.qr { display: flex; align-items: center; gap: 5mm; margin: 3px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="line"></div>
${metaTable}
${body}
<table class="tot">
  <tr><td>Total Qty</td><td class="amt">${d.totalQty}</td></tr>
  <tr><td>Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
</table>
<table class="tot grand"><tr><td class="net">GRAND TOTAL</td><td class="amt net">₹${_money(bill.grand_total)}</td></tr></table>
<table class="tot">${_payRows(d)}</table>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 5 — 'folio' — invoice look. Serial-numbered items, thin rules,
// boxed GRAND TOTAL, Customer Copy tag. For clients who hand the bill out
// as a quasi-invoice.
// ---------------------------------------------------------------------------
function _buildFolio(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  let n = 0;
  const item = (i) => `
<tr>
  <td class="c sno">${++n}.</td>
  <td style="text-align:left;padding:1.5px 0 0;vertical-align:top;word-break:break-word">${esc(i.name)}${i.peg ? ` <span class="quiet">${esc(i.peg)}</span>` : ''}</td>
  <td class="c" style="width:10%">${i.qty}</td>
  <td class="r" style="width:19%;white-space:nowrap">${_money(i.rate)}</td>
  <td class="r" style="width:24%;white-space:nowrap">${_money(i.total)}</td>
</tr>`;
  const sec = (label, list, sub) => `
<div class="sec">${label}</div>
<table><tbody>
  ${list.map(item).join('')}
  <tr><td colspan="4" class="r sub-l">${label.split(' ')[0]} Subtotal</td><td class="r sub-v">${_money(sub)}</td></tr>
</tbody></table>`;

  const body = d.showSections
    ? `${d.hasBar ? sec('BAR MENU', d.barItems, d.barSub) : ''}${d.hasFood ? sec('FOOD MENU', d.foodItems, d.foodSub) : ''}`
    : `<table><thead><tr style="font-weight:700"><th class="l">#</th><th class="l">ITEM</th><th class="c" style="width:10%">QTY</th><th class="r" style="width:19%">RATE</th><th class="r" style="width:24%">AMT</th></tr></thead><tbody>${[...d.barItems, ...d.foodItems].map(item).join('')}</tbody></table>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Cascadia Mono','Cascadia Code','Consolas','Lucida Console','Courier New',monospace; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2mm 2mm; color: #000; background: #fff; line-height: 1.3; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 4}px; font-weight: 900; letter-spacing: 1.5px; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.l { text-align: left; } .c { text-align: center; } .r { text-align: right; }
.rule { border-top: 1px solid #000; margin: 3px 0; }
.sec { font-weight: 800; text-transform: uppercase; letter-spacing: 1px; font-size: ${o.baseFontSize}px;
       border-bottom: 1px solid #000; padding: 2px 0 1px; margin-top: 3px; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
td { vertical-align: top; }
.meta td { vertical-align: top; padding: 0.5px 0; font-size: ${o.baseFontSize - 1}px; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.sno { width: 8%; color: #000; }
.sub-l { font-weight: 700; border-top: 1px dashed #000; padding-top: 1px; }
.sub-v { font-weight: 700; border-top: 1px dashed #000; white-space: nowrap; }
.tot td { padding: 1px 0; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.box { border: 2px solid #000; margin-top: 3px; }
.box td { padding: 4px 6px; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 4 : 6)}px; font-weight: 900; letter-spacing: 0.5px; }
.copy { text-align: center; font-size: ${o.baseFontSize - 1}px; letter-spacing: 2px; margin-top: 2px; }
.qr { display: flex; align-items: center; gap: 5mm; margin: 3px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="rule"></div>
${metaTable}
<div class="rule"></div>
${body}
<table class="tot">
  <tr><td>Total Qty</td><td class="amt">${d.totalQty}</td></tr>
  <tr><td>Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
</table>
<table class="tot box"><tr><td class="net">GRAND TOTAL</td><td class="amt net">₹${_money(bill.grand_total)}</td></tr></table>
<table class="tot">${_payRows(d)}</table>
<div class="copy">· CUSTOMER COPY ·</div>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 6 — 'docket' — counter speed stub. Huge bill number + huge total,
// single-line items, minimal chrome. Shortest readable hand-off.
// ---------------------------------------------------------------------------
function _buildDocket(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  const line = (i) => `<tr><td style="padding:0.5px 0;vertical-align:top;word-break:break-word">${i.qty}× ${esc(i.name)}${i.peg ? ` ${esc(i.peg)}` : ''}</td><td class="r" style="width:26%;white-space:nowrap">${_money(i.total)}</td></tr>`;
  const sec = (label, list, sub) => `
<tr><td colspan="2" class="sec">${label}</td></tr>
${list.map(line).join('')}
<tr><td class="r" style="font-weight:700">${label.split(' ')[0]} subtotal</td><td class="r" style="font-weight:700;white-space:nowrap">${_money(sub)}</td></tr>`;

  const rows = d.showSections
    ? `${d.hasBar ? sec('BAR ITEMS', d.barItems, d.barSub) : ''}${d.hasFood ? sec('FOOD ITEMS', d.foodItems, d.foodSub) : ''}`
    : [...d.barItems, ...d.foodItems].map(line).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Cascadia Mono','Cascadia Code','Consolas','Lucida Console','Courier New',monospace; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2mm 2mm; color: #000; background: #fff; line-height: 1.22; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 3}px; font-weight: 900; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.r { text-align: right; }
.billno { text-align: center; font-size: ${o.baseFontSize + (o.is58 ? 5 : 7)}px; font-weight: 900;
          letter-spacing: 1px; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 3px 0; margin: 3px 0; }
.rule { border-top: 1px dashed #000; margin: 3px 0; }
.sec { font-weight: 800; padding: 1.5px 0 0.5px; letter-spacing: 1px; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
.meta td { vertical-align: top; padding: 0; font-size: ${o.baseFontSize - 1}px; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 0.5px 0; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.giant { text-align: center; font-size: ${o.baseFontSize + (o.is58 ? 8 : 11)}px; font-weight: 900;
         border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 3px 0; margin: 3px 0; }
.qr { display: flex; align-items: center; gap: 4mm; margin: 2px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="billno">BILL ${esc(bill.bill_number || '')}</div>
${metaTable}
<div class="rule"></div>
<table><tbody>${rows}</tbody></table>
<div class="rule"></div>
<table class="tot">
  <tr><td>Qty ${d.totalQty} · Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
</table>
<div class="giant">₹${_money(bill.grand_total)}</div>
<table class="tot">${_payRows(d)}</table>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 7 — 'contour' — modern minimal sans. Zero rules and dashes;
// whitespace separates blocks. Name+amount rows with a quiet qty×rate
// under-line. Cleanest customer-facing skin.
// ---------------------------------------------------------------------------
function _buildContour(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  const item = (i) => `
<tr>
  <td style="padding:2px 0 0;vertical-align:top;word-break:break-word;font-weight:600">${esc(i.name)}${i.peg ? ` <span class="quiet">${esc(i.peg)}</span>` : ''}</td>
  <td class="r" rowspan="2" style="vertical-align:top;padding:2px 0 0;width:26%;white-space:nowrap;font-weight:700">₹${_money(i.total)}</td>
</tr>
<tr><td class="quiet" style="padding:0 0 2px">${i.qty} × ${_money(i.rate)}</td></tr>`;
  const sec = (label, list, sub) => `
<div class="sec">${label}</div>
<table>${list.map(item).join('')}
<tr><td class="quiet" style="text-align:right;padding:2px 0 0">${label.split(' ')[0]} subtotal</td><td class="r" style="font-weight:700;white-space:nowrap;padding:2px 0 0">₹${_money(sub)}</td></tr>
</table>`;

  const body = d.showSections
    ? `${d.hasBar ? sec('Bar', d.barItems, d.barSub) : ''}${d.hasFood ? sec('Food', d.foodItems, d.foodSub) : ''}`
    : `<table>${[...d.barItems, ...d.foodItems].map(item).join('')}</table>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Segoe UI Variable Text','Segoe UI','Nirmala UI',Arial,sans-serif; font-size: ${o.baseFontSize}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2.5mm 2.5mm; color: #000; background: #fff; line-height: 1.32; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 5}px; font-weight: 800; letter-spacing: 0.5px; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; color: #333; }
.r { text-align: right; }
.sec { font-size: ${o.baseFontSize - 1}px; font-weight: 800; letter-spacing: 3px; text-transform: uppercase;
       color: #000; margin: 5px 0 1px; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize}px; }
td { vertical-align: top; }
.meta td { vertical-align: top; padding: 0.5px 0; font-size: ${o.baseFontSize - 1}px; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 1.5px 0; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 5 : 7)}px; font-weight: 800; letter-spacing: 0.5px; }
.space { height: 4px; }
.qr { display: flex; align-items: center; gap: 5mm; margin: 4px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="space"></div>
${metaTable}
<div class="space"></div>
${body}
<div class="space"></div>
<table class="tot">
  <tr><td class="quiet">Total Qty</td><td class="amt">${d.totalQty}</td></tr>
  <tr><td class="quiet">Subtotal</td><td class="amt">₹${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td class="quiet">${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
  <tr><td class="net">GRAND TOTAL</td><td class="amt net">₹${_money(bill.grand_total)}</td></tr>
  ${_payRows(d)}
</table>
<div class="space"></div>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// LAYOUT 8 — 'register' — ruled ledger grid. Every cell bordered, serial
// numbers, section rows inside the grid. Most rows per roll; excise-book
// look for scrutiny-heavy counters.
// ---------------------------------------------------------------------------
function _buildRegister(bill, o, d) {
  const { head, metaTable, foot } = _chrome({ bill, d, ...o });
  let n = 0;
  const item = (i) => `
<tr>
  <td class="c">${++n}</td>
  <td style="text-align:left;word-break:break-word">${esc(i.name)}${i.peg ? ` ${esc(i.peg)}` : ''}</td>
  <td class="c">${i.qty}</td>
  <td class="r">${_money(i.rate)}</td>
  <td class="r">${_money(i.total)}</td>
</tr>`;
  const grp = (label, list, sub) => `
<tr><td colspan="5" class="grp">${label}</td></tr>
${list.map(item).join('')}
<tr><td colspan="4" class="r grp-sub">${label.split(' ')[0]} Subtotal</td><td class="r grp-sub">${_money(sub)}</td></tr>`;

  const rows = d.showSections
    ? `${d.hasBar ? grp('BAR MENU', d.barItems, d.barSub) : ''}${d.hasFood ? grp('FOOD MENU', d.foodItems, d.foodSub) : ''}`
    : [...d.barItems, ...d.foodItems].map(item).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${o.pageSizeMm} auto; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Cascadia Mono','Cascadia Code','Consolas','Lucida Console','Courier New',monospace; font-size: ${o.baseFontSize - 1}px;
       width: ${o.widthMm}mm; margin: 0 auto; padding: 2mm 1.5mm; color: #000; background: #fff; line-height: 1.25; }
.center { text-align: center; }
.name { font-size: ${o.baseFontSize + 4}px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; }
.quiet { font-size: ${o.baseFontSize - 1}px; }
.c { text-align: center; } .r { text-align: right; }
.rule { border-top: 1.5px solid #000; margin: 3px 0; }
table { width: 100%; border-collapse: collapse; font-size: ${o.baseFontSize - 1}px; }
.grid th, .grid td { border: 1px solid #000; padding: 1.5px 3px; vertical-align: top; }
.grid th { font-weight: 800; text-transform: uppercase; font-size: ${o.baseFontSize - 2}px; letter-spacing: 0.5px; }
.grp { font-weight: 800; text-transform: uppercase; letter-spacing: 1px; text-align: center; }
.grp-sub { font-weight: 700; border-top: 1px solid #000; white-space: nowrap; }
.meta td { vertical-align: top; padding: 0.5px 0; font-size: ${o.baseFontSize - 1}px; border: none; }
.meta .l { width: 55%; } .meta .r { width: 45%; text-align: right; white-space: nowrap; }
.tot td { padding: 1px 0; border: none; } .tot .amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.net { font-size: ${o.baseFontSize + (o.is58 ? 3 : 5)}px; font-weight: 900; }
.gnet td { border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 3px 0; }
.qr { display: flex; align-items: center; gap: 4mm; margin: 3px 0; }
.powered { font-size: ${o.baseFontSize - 2}px; }
</style></head><body>
${head}
<div class="rule"></div>
${metaTable}
<div class="rule"></div>
<table class="grid">
<thead><tr><th style="width:8%">#</th><th style="text-align:left">ITEM</th><th style="width:9%">QTY</th><th style="width:18%;text-align:right">RATE</th><th style="width:23%;text-align:right">AMT</th></tr></thead>
<tbody>${rows}</tbody>
</table>
<table class="tot">
  <tr><td>Total Qty</td><td class="amt">${d.totalQty}</td></tr>
  <tr><td>Subtotal</td><td class="amt">${_money(d.subtotal)}</td></tr>
  ${d.adjRows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="amt">${esc(v)}</td></tr>`).join('')}
  <tr class="gnet"><td class="net">GRAND TOTAL</td><td class="amt net">₹${_money(bill.grand_total)}</td></tr>
  ${_payRows(d)}
</table>
${foot}
</body></html>`;
}

// ---------------------------------------------------------------------------
// Public builder
// ---------------------------------------------------------------------------
function buildReceiptHTML(bill, { paperSize = '80mm', fontSize = 'medium', footerText = '', upiQrDataUrl = null, layout = 'sections' } = {}) {
  const is58 = paperSize === '58mm';
  const o = {
    is58,
    widthMm: is58 ? 52 : 72,
    pageSizeMm: is58 ? '58mm' : '80mm',
    baseFontSize: (_fontMap(paperSize)[fontSize] || _fontMap(paperSize).medium),
    paperSize,
    footerText,
    upiQrDataUrl,
  };
  const d = prepBill(bill);
  switch (layout) {
    case 'classic': return _buildClassic(bill, o, d);
    case 'compact': return _buildCompact(bill, o, d);
    case 'modern': return _buildModern(bill, o, d);
    case 'folio': return _buildFolio(bill, o, d);
    case 'docket': return _buildDocket(bill, o, d);
    case 'contour': return _buildContour(bill, o, d);
    case 'register': return _buildRegister(bill, o, d);
    case 'sections':
    default: return _buildSections(bill, o, d);
  }
}

// ---------------------------------------------------------------------------
// Shared thermal print transport — hidden window → webContents.print().
// Never destroys a WebContents with an in-flight native print job.
// ---------------------------------------------------------------------------
function printThermalHtml(html, { paperSize = '80mm', printerName = '', copies = 1, silentTimeoutMs = 15000 } = {}) {
  const { BrowserWindow } = require('electron');
  let printWin = null;
  let printIssued = false;
  let printSettled = false;

  return (async () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    try {
      printWin = new BrowserWindow({
        width: 400, height: 800, show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      });
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      const printTarget = await resolvePrintTarget(printWin.webContents, printerName);
      const silentMode = !printTarget.virtual;

      await Promise.race([
        new Promise((resolve, reject) => {
          printIssued = true;
          printWin.webContents.print({
            silent: silentMode,
            printBackground: true,
            deviceName: printTarget.deviceName || undefined,
            copies: Math.max(1, Number(copies) || 1),
            pageSize: { width: paperSize === '58mm' ? 58000 : 80000, height: 297000 },
            margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
          }, (success, reason) => {
            printSettled = true;
            try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
            success ? resolve() : reject(new Error(reason || 'Print failed'));
          });
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Print timeout')), silentMode ? silentTimeoutMs : 120000)),
      ]);

      printWin = null;
      if (win && !win.isDestroyed()) win.focus();
      return { success: true };
    } catch (err) {
      if (printWin && !printWin.isDestroyed()) {
        const w = printWin;
        if (printSettled || !printIssued) {
          try { w.close(); } catch (_) {}
        } else {
          const sweep = setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }, 120000);
          if (sweep.unref) sweep.unref();
        }
      }
      const w2 = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
      if (w2 && !w2.isDestroyed()) w2.focus();
      return { success: false, error: err.message };
    }
  })();
}

module.exports = {
  esc,
  receiptSettings,
  prepBill,
  buildReceiptHTML,
  printThermalHtml,
  isVirtualPrinter,
};
