// scripts/menu-pos-acceptance-audit.js — READ-ONLY POS acceptance audit.
// Cross-checks all 173 client source rows against the live DB and verifies
// category/item/price/liquor/stock invariants. No writes.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadPricing } = require('./menu-import');
const { canon, norm } = require('./menu-reconcile-shared');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const MENU_XLSX = 'C:/Users/sachR/Downloads/Restaurant_Menu.xlsx';
const LIQUOR_FAMILIES = new Set(['whisky', 'rum', 'beer', 'vodka', 'wine', 'brandy', 'gin', 'other']);

function dbAll(db, sql, params = []) { const s = db.prepare(sql); s.bind(params); const o = []; while (s.step()) o.push(s.getAsObject()); s.free(); return o; }

(async () => {
  const SQL = await initSqlJs();
  const clientRows = loadPricing(MENU_XLSX);
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const R = { pass: 0, fail: 0, problems: [] };
  const bad = (cat, item, issue, extra = '') => { R.fail++; R.problems.push({ cat, item, issue, extra }); };

  const items = dbAll(db, `SELECT m.*, c.name cat_name, c.id cid FROM menu_items m LEFT JOIN categories c ON m.category_id=c.id`);
  const cats = dbAll(db, `SELECT * FROM categories`);
  const catByNorm = new Map(cats.map(c => [norm(c.name), c]));
  const byCatCanon = new Map(); // norm(cat)||canon(item) -> [items]
  for (const m of items) { const k = norm(m.cat_name) + '||' + canon(m.name); if (!byCatCanon.has(k)) byCatCanon.set(k, []); byCatCanon.get(k).push(m); }

  // ---- §3/§18: every source row resolves correctly ----
  const seen = new Set();
  for (const r of clientRows) {
    const key = norm(r.category) + '||' + canon(r.item);
    if (seen.has(key)) continue; seen.add(key);
    const found = byCatCanon.get(key) || [];
    if (found.length === 0) { bad(r.category, r.item, 'MISSING'); continue; }
    if (found.length > 1) { bad(r.category, r.item, 'DUPLICATE', found.map(f => f.id).join(',')); continue; }
    const m = found[0];
    if (Number(m.price) !== Number(r.price)) { bad(r.category, r.item, 'PRICE', `db=${m.price} want=${r.price}`); continue; }
    if (m.is_available !== 1) { bad(r.category, r.item, 'NOT_AVAILABLE'); continue; }
    if (m.is_liquor === 1) { bad(r.category, r.item, 'MARKED_LIQUOR'); continue; }
    if (m.inventory_item_id != null) { bad(r.category, r.item, 'INVENTORY_LINKED', `inv=${m.inventory_item_id}`); continue; }
    if (m.peg_size_ml != null) { bad(r.category, r.item, 'PEG_SET', `peg=${m.peg_size_ml}`); continue; }
    R.pass++;
  }

  // ---- §4: category verification ----
  const clientCats = [...new Set(clientRows.map(r => r.category))];
  const catReport = [];
  for (const cc of clientCats) {
    const c = catByNorm.get(norm(cc));
    if (!c) { catReport.push({ cat: cc, ok: false, issue: 'MISSING' }); continue; }
    const cnt = items.filter(m => m.category_id === c.id).length;
    const isLiquorFam = LIQUOR_FAMILIES.has(norm(c.name));
    catReport.push({ cat: cc, id: c.id, items: cnt, ok: cnt > 0 && !isLiquorFam, liquorFam: isLiquorFam });
  }

  // ---- §9: 11 recategorized items (id preserved, correct cat+price) ----
  const recat = items.filter(m => m.id >= 4 && m.id <= 18 && m.category_id >= 10);

  // ---- §10: same-name different-category ----
  const chickenMasala = items.filter(m => canon(m.name) === canon('Chicken Masala'));

  // ---- §11: liquor regression ----
  const liquor = items.filter(m => m.is_liquor === 1);
  const liquorLinked = liquor.filter(m => m.inventory_item_id != null);
  const liquorPeg = liquor.filter(m => m.peg_size_ml != null);
  const pegSizes = {};
  liquor.forEach(m => { if (m.peg_size_ml) pegSizes[m.peg_size_ml] = (pegSizes[m.peg_size_ml] || 0) + 1; });

  // ---- §12: stock safety — no imported food item linked to inventory ----
  const importedLinked = items.filter(m => m.category_id >= 10 && m.inventory_item_id != null);

  // ---- integrity snapshot ----
  const counts = {};
  for (const t of ['categories', 'menu_items', 'inventory_items', 'stock_movements', 'purchases', 'orders', 'bills', 'order_items']) {
    counts[t] = dbAll(db, `SELECT COUNT(*) c FROM ${t}`)[0].c;
  }

  // ---- report ----
  console.log('================ POS ACCEPTANCE AUDIT (READ-ONLY) ================');
  console.log(`Source rows checked: ${seen.size} | PASS ${R.pass} | FAIL ${R.fail}`);
  if (R.problems.length) { console.log('-- PROBLEMS --'); R.problems.forEach(p => console.log(`  ${p.issue}: ${p.cat} | ${p.item} ${p.extra}`)); }
  console.log('\n-- CATEGORIES (client) --');
  catReport.forEach(c => console.log(`  ${c.ok ? 'OK ' : 'BAD'} ${c.cat} (id=${c.id}) items=${c.items}${c.liquorFam ? ' LIQUOR-FAMILY!' : ''}`));
  console.log(`\n-- RECATEGORIZED (id 4-18 now in client cats): ${recat.length} --`);
  recat.forEach(m => console.log(`  [${m.id}] ${m.name} -> ${m.cat_name} @ ${m.price}`));
  console.log(`\n-- SAME-NAME "Chicken Masala": ${chickenMasala.length} rows --`);
  chickenMasala.forEach(m => console.log(`  [${m.id}] ${m.cat_name} @ ${m.price}`));
  console.log(`\n-- LIQUOR REGRESSION --`);
  console.log(`  liquor items: ${liquor.length} | inventory-linked: ${liquorLinked.length} | peg-sized: ${liquorPeg.length}`);
  console.log(`  peg sizes: ${JSON.stringify(pegSizes)}`);
  console.log(`\n-- STOCK SAFETY: imported items linked to inventory: ${importedLinked.length} --`);
  console.log('\n-- INTEGRITY --');
  Object.entries(counts).forEach(([t, c]) => console.log(`  ${t}: ${c}`));

  fs.writeFileSync(path.join(__dirname, 'pos-acceptance-result.json'), JSON.stringify({ pass: R.pass, fail: R.fail, problems: R.problems, catReport, recat: recat.length, chickenMasala: chickenMasala.length, liquor: liquor.length, importedLinked: importedLinked.length, counts }, null, 2));
  db.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
