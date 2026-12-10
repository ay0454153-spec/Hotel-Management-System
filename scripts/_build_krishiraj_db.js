// Build a clean client DB for HOTEL KRISHIRAJ from resources/seed/hotel-krishiraj.db.
// The seed carries another client's live data — we wipe ALL business rows
// (transactions, catalog, users, tables, identity) keeping app-seeded config
// (settings defaults, tax profiles, expense categories, schema_version=104 so
// first-launch migrations still run). Then we seed the client's rate-card
// menu, 15 tables, and the owner login.
// Writes ONLY %APPDATA%\samindra\clients\hotel-krishiraj\hotel-krishiraj.db — the seed
// file and every other client dir are untouched.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const XLSX = require('xlsx');

const SEED = path.resolve('resources/seed/hotel-krishiraj.db');
const OUT = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
const CARD = 'C:/Users/sachR/Downloads/New Client Rate Card 01-08-2025.xlsx';
const CLIENT_NAME = 'HOTEL KRISHIRAJ';
const OWNER = { name: 'Sachin Nelwade', email: 'sachinnelwade728@gmail.com', password: '252525', pin: '2525' };

// Tables that hold client/business data — wiped to zero rows.
// KEPT: schema_version, settings(identity overwritten), tax_profile*,
//       expense_categories/templates (app defaults), sqlite_sequence(reset below).
const WIPE = [
  'audit_events', 'bar_order_items', 'bar_orders', 'bill_items', 'bill_sequences',
  'bills', 'categories', 'cloud_uploads', 'commercial_idempotency_keys',
  'customer_groups', 'customers', 'daily_register_items', 'daily_register_reports',
  'daily_stock_verifications', 'excise_archive_items', 'excise_archive_movements',
  'expenses', 'inventory_items', 'kot_items', 'kot_tickets', 'lan_devices',
  'legacy_anomalies', 'legacy_payment_reviews', 'menu_item_prices', 'menu_items',
  'mrp_history', 'offers', 'order_items', 'order_v2_status', 'orders',
  'payment_corrections', 'payments', 'price_change_audit', 'purchase_items',
  'purchases', 'recipe_ingredients', 'recipes', 'reconciliation_runs',
  'reporting_periods', 'sales_return_items', 'sales_returns', 'scm_code_map',
  'shifts', 'staff', 'staff_attendance', 'stock_movements', 'stock_transfer_items',
  'stock_transfers', 'supplier_dues', 'supplier_payments', 'suppliers', 'tables',
  'users', 'waiter_tasks',
];
// Identity settings to (over)write; every other settings key keeps its default.
const IDENTITY = {
  restaurant_name: CLIENT_NAME,
  restaurant_address: '', restaurant_phone: '', restaurant_email: OWNER.email,
  restaurant_gstin: '',
  excise_licence_number: '', excise_licence_type: 'FL-III', excise_address: '',
  excise_capacity: '',
  upi_id: '', upi_payee_name: CLIENT_NAME,
};

const cleanName = (full, item) =>
  String(full || '').replace(/\s*\(verify\)\s*/i, ' ').replace(/\s+/g, ' ').trim();
const isAskClient = (s) => /\?\s*-\s*ask client/i.test(String(s || ''));

(async () => {
  // ---- read rate card (POS Import sheet = priced rows only) ----
  const wb = XLSX.readFile(CARD);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['POS Import'], { defval: '' })
    .filter(r => r['Item Code'] && String(r['Rate (₹)'] || r['Rate (Γé╣)'] || '').trim() !== '');
  const rateKey = rows.length ? Object.keys(rows[0]).find(k => /^Rate/.test(k)) : null;
  const items = rows.map(r => ({
    code: String(r['Item Code']).trim(),
    itemName: String(r['Item Name']).trim(),
    full: String(r['Full Name']).trim(),
    cat: String(r['Category']).trim(),
    size: String(r['Size']).trim(),
    rate: parseFloat(r[rateKey]),
  })).filter(r => Number.isFinite(r.rate) && r.rate > 0);
  console.log(`card rows priced: ${items.length}`);

  // ---- open fresh copy of seed ----
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const db = new SQL.Database(fs.readFileSync(SEED));
  const q = (s, a = []) => { const st = db.prepare(s); st.bind(a); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const cols = (t) => q(`PRAGMA table_info(${t})`).map(c => c.name);

  // ---- wipe client data ----
  for (const t of WIPE) { try { db.run(`DELETE FROM "${t}"`); } catch (e) { console.log(`skip ${t}: ${e.message}`); } }
  db.run("DELETE FROM sqlite_sequence"); // restart every autoincrement at 1

  // ---- identity settings ----
  const setSt = db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime("now","localtime"))');
  for (const [k, v] of Object.entries(IDENTITY)) { setSt.run([k, v]); setSt.reset(); }
  setSt.free();

  // ---- categories (bar) — mirror flags from a typical IMFL row before wipe ----
  // (seed cats are already wiped; standard bar/kitchen flags below)
  const catCols = cols('categories');
  const mkCat = (name, type) => {
    const rec = { name, icon: null, sort_order: 0, created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      tax_profile_id: null, item_type: type, print_kot: type === 'kitchen' ? 1 : 0, print_bar: type === 'bar' ? 1 : 0 };
    const ks = Object.keys(rec).filter(k => catCols.includes(k));
    db.run(`INSERT INTO categories (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`, ks.map(k => rec[k]));
    return q('SELECT last_insert_rowid() id')[0].id;
  };
  const catId = { English: mkCat('English', 'bar'), 'Blend/Reserve': mkCat('Blend/Reserve', 'bar'), Beer: mkCat('Beer', 'bar') };

  // ---- field conventions mirrored from the seed's own liquor rows ----
  // (grab before they were wiped? they ARE wiped — use sensible schema defaults)
  const invCols = cols('inventory_items');
  const menuCols = cols('menu_items');
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');

  // brand → bottle inventory item (IMFL 750ml; beer per size, sealed)
  const brandKey = (full) => String(full).replace(/\s*(180|90|60|30)\s*ML\s*$/i, '').replace(/\s+(Large|Small)$/i, '').trim();
  const invMap = new Map(); // "brand|sizeML" -> inv id
  const getInv = (brand, sizeMl, isBeer) => {
    const key = `${brand}|${sizeMl}`;
    if (invMap.has(key)) return invMap.get(key);
    const rec = { name: `${brand} ${sizeMl} ml`, category: isBeer ? 'Beer' : 'Whisky',
      current_stock: 0, store_stock: 0, counter_stock: 0, unit: 'bottles',
      min_stock_level: 0, cost_per_unit: 0, is_liquor: 1, bottle_size_ml: sizeMl,
      commission_type: null, commission_value: 0, barcode: null, created_at: now, updated_at: now,
      excise_class: null, origin: null, case_size: null, mrp: null, abv_percent: null,
      scm_item_code: null, purchase_unit: 'bottles', consumption_unit: isBeer ? 'bottles' : 'ml',
      conversion_qty: isBeer ? 1 : sizeMl, counter_par: 0, counter_auto: 0, display_name: null,
      is_parent_brand: 0, parent_item_id: null, pour_priority: null, store_par: 0,
      preferred_supplier_id: null, counter_sort: 0, store_sort: 0 };
    const ks = Object.keys(rec).filter(k => invCols.includes(k));
    db.run(`INSERT INTO inventory_items (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`, ks.map(k => rec[k]));
    const id = q('SELECT last_insert_rowid() id')[0].id;
    invMap.set(key, id);
    return id;
  };

  // ---- menu items ----
  const pegMl = (size) => { const m = /^(\d+)ML$/i.exec(size); return m ? parseInt(m[1]) : null; };
  const beerMl = (size) => /^large$/i.test(size) ? 650 : (/^small$/i.test(size) ? 330 : null);
  let seeded = 0; const skipped = [];
  const insMenu = db.prepare(
    `INSERT INTO menu_items (${['category_id','name','description','price','is_available','inventory_item_id','peg_size_ml','created_at','short_code'].filter(c => menuCols.includes(c)).join(',')})
     VALUES (?,?,?,?,?,?,?,?,?)`);
  for (const r of items) {
    try {
      const isBeer = r.cat === 'Beer';
      const sizeMl = isBeer ? beerMl(r.size) : pegMl(r.size);
      const name = isAskClient(r.full) ? r.itemName : cleanName(r.full, r.itemName);
      const brand = brandKey(name);
      // Pegs share the brand's 750ml bottle; beer seals sell their own size.
      const invId = getInv(brand, isBeer ? (sizeMl || 650) : 750, isBeer);
      insMenu.run([
        catId[r.cat] ?? null, name, '', r.rate, 1, invId,
        isBeer ? null : sizeMl, now, r.code,
      ]);
      insMenu.reset();
      seeded++;
    } catch (e) { skipped.push(`${r.code} ${r.itemName}: ${e.message}`); }
  }
  insMenu.free();

  // ---- 15 tables ----
  const tCols = cols('tables');
  const insT = db.prepare(
    `INSERT INTO tables (${['table_number','capacity','status','floor_name','created_at','ledger'].filter(c => tCols.includes(c)).join(',')})
     VALUES (?,?,?,?,?,?)`);
  for (let i = 1; i <= 15; i++) {
    insT.run([`T-${String(i).padStart(2, '0')}`, 4, 'available', 'Main', now, 0]);
    insT.reset();
  }
  insT.free();

  // ---- owner user ----
  const uCols = cols('users');
  const rec = { name: OWNER.name, email: OWNER.email,
    password_hash: bcrypt.hashSync(OWNER.password, 10), pin: null,
    role: 'owner', is_active: 1, created_at: now,
    pin_hash: uCols.includes('pin_hash') ? bcrypt.hashSync(OWNER.pin, 10) : undefined };
  const uks = Object.keys(rec).filter(k => uCols.includes(k) && rec[k] !== undefined);
  db.run(`INSERT INTO users (${uks.join(',')}) VALUES (${uks.map(() => '?').join(',')})`, uks.map(k => rec[k]));

  fs.writeFileSync(OUT, Buffer.from(db.export()));
  console.log(`\nWROTE: ${OUT}`);
  console.log(`menu ${q('SELECT COUNT(*) c FROM menu_items')[0].c} · inv ${q('SELECT COUNT(*) c FROM inventory_items')[0].c} · cats ${q('SELECT COUNT(*) c FROM categories')[0].c} · tables ${q('SELECT COUNT(*) c FROM tables')[0].c} · users ${q('SELECT COUNT(*) c FROM users')[0].c} · bills ${q('SELECT COUNT(*) c FROM bills')[0].c}`);
  if (skipped.length) { console.log('SKIPPED:'); skipped.forEach(s => console.log('  !', s)); }
  db.close();
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
