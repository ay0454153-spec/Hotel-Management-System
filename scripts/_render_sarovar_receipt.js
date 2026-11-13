// Renders the REAL thermal receipt for the latest live Sarovar bill using the
// actual buildReceiptHTML extracted from electron/ipc/billing.js (sarovar branch).
// Output: scripts/_sarovar_receipt_preview.html
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const billingSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'ipc', 'billing.js'), 'utf8');

// Extract buildReceiptHTML + escHtml — self-contained pure functions.
const startIdx = billingSrc.indexOf('function buildReceiptHTML');
const endIdx = billingSrc.indexOf('// Escape user-supplied text');
const escStart = billingSrc.indexOf('function escHtml');
const escEnd = billingSrc.indexOf('// Dedicated Khata statement renderer');
const fnSrc = billingSrc.slice(startIdx, endIdx) + '\n' + billingSrc.slice(escStart, escEnd);
const buildReceiptHTML = new Function(`${fnSrc}; return buildReceiptHTML;`)();

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s, p = []) => {
    const r = db.exec(s, p);
    return r.length ? r[0].values : [];
  };
  const one = (s, p = []) => {
    const rows = q(s, p);
    return rows.length ? rows[0] : null;
  };

  // Settings dump (receipt-relevant)
  const settingsRows = q(`SELECT key, value FROM settings WHERE key IN
    ('restaurant_name','restaurant_address','restaurant_phone','restaurant_gstin',
     'license_number','last_restaurant_logo','upi_id','upi_payee_name',
     'receipt_footer_text','thermal_paper_size','receipt_font_size','printer_copies')`);
  const settings = Object.fromEntries(settingsRows.map(([k, v]) => [k, v]));
  console.log('=== SETTINGS ===');
  settingsRows.forEach(([k, v]) => console.log(` ${k} = ${v || '(empty)'}`));

  const cols = q('PRAGMA table_info(bills)').map((r) => r[1]);
  console.log('bills cols:', cols.join(','));
  const pick = (c) => (cols.includes(c) ? c : 'NULL');
  const billRow = one(`SELECT id, bill_number, order_id, ${pick('grand_total')}, ${pick('subtotal')},
    ${pick('discount_amount')}, ${pick('payment_method')}, ${pick('paid_at')},
    ${pick('food_gst_amount')}, ${pick('liquor_excise_amount')},
    ${pick('customer_name')}, ${pick('table_label')}
    FROM bills WHERE is_voided=0 ORDER BY id DESC LIMIT 1`);
  if (!billRow) { console.log('NO BILLS'); return; }
  const [billId, billNumber, orderId, grandTotal, subtotal, discount, method, paidAt, foodGst, liqExcise, custName, tableLabel] = billRow;
  const createdAt = paidAt;
  console.log('\n=== LATEST BILL ===');
  console.log(` id=${billId} number=${billNumber} grand=${grandTotal} method=${method} paid=${paidAt}`);

  const items = q('SELECT item_name, quantity, unit_price, quantity*unit_price FROM order_items WHERE order_id=? ORDER BY id', [orderId]);
  console.log(' items:');
  items.forEach(([n, qt, up, t]) => console.log(`  ${qt} x ${n} @${up} = ${t}`));
  const pays = q('SELECT amount, method, status FROM payments WHERE bill_id=? ORDER BY id', [billId]);
  pays.forEach(([a, m, s]) => console.log(`  payment: ${m} ${a} (${s})`));

  const bill = {
    bill_number: billNumber, grand_total: grandTotal, subtotal, discount_amount: discount,
    payment_method: method, paid_at: paidAt, created_at: createdAt,
    food_gst_amount: foodGst, liquor_excise_amount: liqExcise,
    customer_name: custName, table_number: tableLabel,
    order_type: 'dine-in', order_started_at: createdAt,
    cashier_name: 'Staff',
    restaurant_name: settings.restaurant_name,
    restaurant_address: settings.restaurant_address,
    restaurant_phone: settings.restaurant_phone,
    restaurant_gstin: settings.restaurant_gstin,
    restaurant_license: settings.license_number,
    restaurant_logo: settings.last_restaurant_logo,
    upi_id: settings.upi_id, upi_payee_name: settings.upi_payee_name,
    items: items.map(([item_name, quantity, unit_price, total]) => ({ item_name, quantity, unit_price, total })),
    payments: pays.map(([amount, m, status]) => ({ amount, method: m, status })),
  };

  const paperSize = settings.thermal_paper_size || '80mm';
  const html = buildReceiptHTML(bill, paperSize, 'medium', settings.receipt_footer_text || '', null);
  const out = path.join(__dirname, '_sarovar_receipt_preview.html');
  fs.writeFileSync(out, html);
  console.log('\nReceipt HTML written:', out);
  console.log('paperSize:', paperSize, '| UPI QR on bill:', settings.upi_id ? 'YES (' + settings.upi_id + ')' : 'NO — upi_id empty');
  db.close();
});
