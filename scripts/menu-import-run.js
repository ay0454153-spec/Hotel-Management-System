// scripts/menu-import-run.js — controlled client menu import + price seed.
// Usage: node scripts/menu-import-run.js            -> dry-run preview only
//        node scripts/menu-import-run.js --apply    -> backup + transactional apply + verify
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadPricing, buildPlan, applyPlan, verify, dbAll } = require('./menu-import');
const { backupDbFile } = require('./menu-price-import');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const MENU_XLSX = 'C:/Users/sachR/Downloads/Restaurant_Menu.xlsx';
const BACKUP_DIR = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'backups');
const APPLY = process.argv.includes('--apply');

const INTEGRITY_TABLES = ['categories', 'menu_items', 'inventory_items', 'stock_movements', 'purchases', 'orders', 'bills', 'order_items', 'purchase_items', 'bar_orders', 'bar_order_items', 'kot_tickets', 'kot_items', 'shifts', 'suppliers', 'tables', 'users', 'settings'];
const OPTIONAL_TABLES = ['recipes', 'recipe_ingredients', 'bill_items', 'payments', 'customers'];

function snapshot(db) {
  const s = {};
  for (const t of INTEGRITY_TABLES) { try { s[t] = dbAll(db, `SELECT COUNT(*) c FROM ${t}`)[0].c; } catch (e) { s[t] = 'n/a'; } }
  for (const t of OPTIONAL_TABLES) { try { s[t] = dbAll(db, `SELECT COUNT(*) c FROM ${t}`)[0].c; } catch (e) { s[t] = 'NOT_PRESENT'; } }
  return s;
}

(async () => {
  const SQL = await initSqlJs();
  const clientRows = loadPricing(MENU_XLSX);
  const db = new SQL.Database(fs.readFileSync(DB_PATH));

  const before = snapshot(db);
  const dbItems = dbAll(db, `SELECT m.*, c.name cat_name FROM menu_items m LEFT JOIN categories c ON m.category_id=c.id`);
  const dbCats = dbAll(db, `SELECT * FROM categories`);

  const plan = buildPlan(clientRows, dbItems, dbCats);

  // ---- dry-run preview ----
  console.log('================ MENU IMPORT DRY-RUN ================');
  console.log('Source rows:', clientRows.length);
  const catSet = new Map();
  for (const r of plan.rows) if (r.catAction) catSet.set(r.category, r.catAction);
  console.log('\n-- CATEGORIES --');
  for (const [name, act] of catSet) console.log(`  ${act === 'CREATE_CATEGORY' ? 'CREATE' : 'REUSE '}  ${name}`);
  const actCount = {};
  for (const r of plan.rows) actCount[r.itemAction] = (actCount[r.itemAction] || 0) + 1;
  console.log('\n-- ITEM ACTION TOTALS --');
  Object.entries(actCount).forEach(([k, v]) => console.log(`  ${k}: ${v}`));

  const blocks = plan.rows.filter(r => ['PRICE_CONFLICT', 'INVALID_PRICE', 'AMBIGUOUS'].includes(r.itemAction));
  const reviews = plan.rows.filter(r => r.itemAction === 'REVIEW');
  if (blocks.length) { console.log('\n-- BLOCKS --'); blocks.forEach(b => console.log(`  ${b.itemAction}: ${b.category} | ${b.item} | ${b.price} | ${b.note}`)); }
  if (reviews.length) { console.log('\n-- REVIEW --'); reviews.forEach(b => console.log(`  ${b.category} | ${b.item} | ${b.price} | ${b.note}`)); }

  if (!APPLY) {
    console.log('\n(dry-run only — pass --apply to write)');
    db.close(); return;
  }

  // ---- safety gate ----
  if (blocks.length) {
    console.log('\nABORTED: ' + blocks.length + ' blocking row(s). No changes applied.');
    db.close(); process.exit(2);
  }

  // ---- backup ----
  const backupPath = backupDbFile(fs, path, DB_PATH, BACKUP_DIR);
  console.log('\nBackup verified:', backupPath);

  // ---- apply ----
  const stats = applyPlan(db, plan, dbCats);
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  console.log('Applied:', JSON.stringify(stats));

  // ---- verify ----
  const after = snapshot(db);
  const v = verify(db, clientRows);
  console.log('\n-- POST-IMPORT VERIFY --');
  console.log('checked', v.checked, 'unique source rows | ok:', v.ok, '| problems:', v.problems.length);
  v.problems.slice(0, 40).forEach(p => console.log('  ', p.issue, p.row.category, '|', p.row.item, '|', p.row.price, p.db != null ? `db=${p.db}` : '', p.ids ? `ids=${p.ids}` : ''));

  console.log('\n-- INTEGRITY before -> after --');
  for (const t of Object.keys(before)) {
    const flag = (before[t] !== after[t] && !['categories', 'menu_items'].includes(t)) ? '  <-- CHANGED!' : '';
    console.log(`  ${t}: ${before[t]} -> ${after[t]}${flag}`);
  }

  fs.writeFileSync(path.join(__dirname, 'import-result.json'), JSON.stringify({ before, after, stats, verify: v, plan }, null, 2));
  db.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
