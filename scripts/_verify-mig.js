// Verify migration integrity: fresh DB via SCHEMA, then apply all
// migrations in order; check schema parity, orders.status CHECK, and
// that migration-23 tables/columns exist.
const { getSql, one, all } = require('../tests/db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: phase5 } = require('../database/phase5_purchase_migrations');
const { MIGRATIONS: mainMigs } = require('../database/db');

(async () => {
  const SQL = await getSql();

  // A. Fresh DB from SCHEMA alone — should contain migration-23 objects.
  const fresh = new SQL.Database();
  fresh.run(SCHEMA);
  const freshTables = all(fresh, "SELECT name FROM sqlite_master WHERE type='table'").map(r => r.name);
  const need23 = ['tax_profiles', 'tax_profile_components', 'recipes', 'recipe_ingredients', 'customers'];
  console.log('A. Fresh SCHEMA has mig-23 tables:', need23.map(t => t + '=' + freshTables.includes(t)).join(', '));
  const invCols = all(fresh, "PRAGMA table_info(inventory_items)").map(c => c.name);
  console.log('   inventory_items has purchase_unit/consumption_unit/conversion_qty:',
    ['purchase_unit', 'consumption_unit', 'conversion_qty'].map(c => c + '=' + invCols.includes(c)).join(', '));
  const catCols = all(fresh, "PRAGMA table_info(categories)").map(c => c.name);
  console.log('   categories.tax_profile_id:', catCols.includes('tax_profile_id'));
  const billCols = all(fresh, "PRAGMA table_info(bills)").map(c => c.name);
  console.log('   bills.tax_profile_id/tax_breakdown:', billCols.includes('tax_profile_id'), billCols.includes('tax_breakdown'));

  // orders.status CHECK — must allow open,held,billed,paid,cancelled.
  const ordersSql = one(fresh, "SELECT sql FROM sqlite_master WHERE name='orders'").sql;
  const chk = ordersSql.match(/status[^)]*CHECK[^)]*\(([^)]*)\)/i);
  console.log('   orders.status CHECK:', chk ? chk[1] : 'NO CHECK FOUND');

  // B. Apply all migrations in order on top of SCHEMA — should not error.
  const migDb = new SQL.Database();
  migDb.run(SCHEMA);
  let applied = 0, errs = [];
  const runMigs = (list, tag) => {
    for (const m of list) {
      try { m.up(migDb); applied++; } catch (e) { errs.push(tag + ' v' + m.version + ': ' + e.message); }
    }
  };
  runMigs(phase1, 'phase1');
  runMigs(phase5, 'phase5');
  runMigs(mainMigs, 'main');
  console.log('B. Migrations applied:', applied, '| errors:', errs.length ? errs : 'none');

  // C. Verify seeded tax profiles exist after migration 23.
  const profs = all(migDb, 'SELECT name, total_percent FROM tax_profiles ORDER BY total_percent');
  console.log('C. Seeded tax profiles:', profs.map(p => p.name + '(' + p.total_percent + '%)').join(', ') || 'NONE');
  const comps = all(migDb, 'SELECT tp.name, c.name as comp, c.percent FROM tax_profile_components c JOIN tax_profiles tp ON c.profile_id=tp.id ORDER BY tp.id, c.sort_order');
  console.log('   Components:', comps.map(c => c.name + ':' + c.comp + '=' + c.percent).join(', ') || 'NONE');

  // D. orders.status accepts all legacy values.
  migDb.run("INSERT INTO users (id,name,email,password_hash,role) VALUES (1,'a','a@a','h','owner')");
  migDb.run("INSERT INTO tables (id,table_number,floor_name,status) VALUES (1,'T1','G','available')");
  const statuses = ['open', 'held', 'billed', 'paid', 'cancelled'];
  const ok = [];
  for (const st of statuses) {
    try { migDb.run('INSERT INTO orders (table_id,status) VALUES (1,?)', [st]); ok.push(st + '=ok'); }
    catch (e) { ok.push(st + '=FAIL'); }
  }
  console.log('D. orders.status accepts:', ok.join(', '));
})();
