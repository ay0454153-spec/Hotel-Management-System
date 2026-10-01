// scripts/_check-prince-db.js
// Read-only Prince Bar data verification for any samindra.db.
//   node scripts/_check-prince-db.js <dbPath> [dbPath2 ...]
const fs = require('fs');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  for (const p of process.argv.slice(2)) {
    console.log('\n==============================================');
    console.log('DB:', p);
    if (!fs.existsSync(p)) { console.log('  MISSING'); continue; }
    console.log('  size:', fs.statSync(p).size, 'bytes   mtime:', fs.statSync(p).mtime.toISOString());
    const db = new SQL.Database(fs.readFileSync(p));
    const q = (s) => { try { const r = db.exec(s); return r[0] ? r[0].values : []; } catch (e) { return [['ERR: ' + e.message]]; } };
    const one = (s) => { const v = q(s); return v[0] ? v[0][0] : null; };

    console.log('\n== IDENTITY / SETTINGS ==');
    for (const k of ['restaurant_name', 'restaurant_address', 'restaurant_phone', 'excise_district', 'excise_licence_number', 'setup_complete', 'upi_id', 'activation_key']) {
      console.log(`  ${k}:`, JSON.stringify(q(`SELECT value FROM settings WHERE key='${k}'`)[0] || null));
    }

    console.log('\n== COUNTS ==');
    for (const t of ['menu_items', 'inventory_items', 'categories', 'menu_item_prices', 'recipes', 'recipe_ingredients', 'tables', 'users', 'customers', 'suppliers', 'stock_movements', 'bills', 'orders', 'shifts', 'expenses']) {
      console.log(`  ${t}:`, one(`SELECT COUNT(*) FROM ${t}`));
    }
    console.log('  schema_version max:', one('SELECT MAX(version) FROM schema_version'));

    console.log('\n== USERS ==');
    q('SELECT id, name, email, role, is_active FROM users').forEach(r => console.log('  ', JSON.stringify(r)));

    console.log('\n== TABLES (layout) ==');
    q('SELECT COUNT(*) n, floor FROM tables GROUP BY floor').forEach(r => console.log('  floor:', JSON.stringify(r)));
    q('SELECT name, floor FROM tables ORDER BY floor, name LIMIT 20').forEach(r => console.log('   ', JSON.stringify(r)));

    console.log('\n== WHOLESALE BUYERS (customers.permit_holder=1) ==');
    console.log('  permit buyers:', one('SELECT COUNT(*) FROM customers WHERE permit_holder=1'));
    q('SELECT name FROM customers WHERE permit_holder=1 ORDER BY name LIMIT 15').forEach(r => console.log('   ', r[0]));

    console.log('\n== MENU / LIQUOR ==');
    console.log('  liquor menu items:', one('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1'));
    console.log('  peg pours:', one('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL'));
    console.log('  active menu items:', one('SELECT COUNT(*) FROM menu_items WHERE is_available=1'));
    console.log('  zero/NULL price:', one('SELECT COUNT(*) FROM menu_items WHERE price IS NULL OR price=0'));
    console.log('  orphan pegs:', one('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL AND inventory_item_id IS NULL'));
    console.log('  mrp-tier rows:', one("SELECT COUNT(*) FROM menu_item_prices WHERE tier='mrp'"));
    console.log('  tiers:', JSON.stringify(q('SELECT tier, COUNT(*) FROM menu_item_prices GROUP BY tier')));
    console.log('  180ml SKUs:', one('SELECT COUNT(*) FROM inventory_items WHERE bottle_size_ml=180'));

    console.log('\n== CATEGORIES ==');
    q('SELECT name, item_type FROM categories ORDER BY sort_order').forEach(r => console.log('  ', JSON.stringify(r)));

    console.log('\n== SUPPLIERS ==');
    q('SELECT name, COALESCE(scm_party_code,\'\') scm FROM suppliers LIMIT 15').forEach(r => console.log('  ', JSON.stringify(r)));

    console.log('\n== STOCK STATE ==');
    console.log('  items with current_stock>0:', one('SELECT COUNT(*) FROM inventory_items WHERE current_stock>0'));
    console.log('  movements rows:', one('SELECT COUNT(*) FROM stock_movements'));

    db.close();
  }
})().catch(e => { console.error('FATAL', e); process.exit(1); });
