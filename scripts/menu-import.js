// scripts/menu-import.js — controlled CLIENT MENU IMPORT + PRICE SEED.
// Pure, testable logic operating on a sql.js Database. No Electron deps.
// Creates client categories + menu items, seeds authoritative prices.
// Reuses the app's own insert shapes (see electron/ipc/menu.js).
const XLSX = require('xlsx');
const { canon, norm, validatePrice } = require('./menu-reconcile-shared');

// ---------- load client pricing rows ----------
function loadPricing(file) {
  const wb = XLSX.readFile(file, { cellDates: true });
  const ws = wb.Sheets['Menu'] || wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  let hi = rows.findIndex(r => r && r.some(c => /item/i.test(String(c || ''))) && r.some(c => /price|rate|amount/i.test(String(c || ''))));
  if (hi < 0) hi = 0;
  const head = rows[hi].map(c => norm(c));
  const ci = head.findIndex(h => /categor/.test(h));
  const ii = head.findIndex(h => /item/.test(h));
  const pi = head.findIndex(h => /price|rate|amt|amount/.test(h));
  const out = [];
  for (let r = hi + 1; r < rows.length; r++) {
    const row = rows[r]; if (!row) continue;
    const item = row[ii]; if (item == null || String(item).trim() === '') continue;
    out.push({
      category: row[ci] != null ? String(row[ci]).trim() : '',
      item: String(item).trim(),
      price: row[pi],
    });
  }
  return out;
}

// ---------- helpers ----------
const isFoodItem = (m) => m && m.is_liquor !== 1 && m.inventory_item_id == null && m.peg_size_ml == null;

// ---------- build the import plan (dry-run). No writes. ----------
// clientRows: [{category,item,price}]  dbItems: menu_items rows  dbCats: categories rows
function buildPlan(clientRows, dbItems, dbCats) {
  const catByNorm = new Map(); // norm(name) -> category row
  for (const c of dbCats) { const k = norm(c.name); if (!catByNorm.has(k)) catByNorm.set(k, c); }
  const itemsByCanon = new Map(); // canon(name) -> [menu_items]  (all categories)
  const itemsByCatCanon = new Map(); // category_id -> Map(canon -> [menu_items])
  for (const m of dbItems) {
    const k = canon(m.name);
    if (!itemsByCanon.has(k)) itemsByCanon.set(k, []);
    itemsByCanon.get(k).push(m);
    if (m.category_id != null) {
      if (!itemsByCatCanon.has(m.category_id)) itemsByCatCanon.set(m.category_id, new Map());
      const sub = itemsByCatCanon.get(m.category_id);
      if (!sub.has(k)) sub.set(k, []);
      sub.get(k).push(m);
    }
  }

  // client-side duplicate detection: same norm(cat)+norm(item)
  const seen = new Map();
  const rows = [];
  const conflicts = [];
  for (const r of clientRows) {
    const key = norm(r.category) + '||' + norm(r.item);
    const priceCheck = validatePrice(r.price);
    if (seen.has(key)) {
      const prev = seen.get(key);
      if (Number(prev.price) === Number(r.price)) {
        rows.push({ ...r, catName: r.category, itemAction: 'DUP_COLLAPSED', note: 'duplicate row, same price — collapsed' });
        continue;
      }
      conflicts.push({ category: r.category, item: r.item, prices: [prev.price, r.price] });
      rows.push({ ...r, catName: r.category, itemAction: 'PRICE_CONFLICT', note: `conflicting prices ${prev.price} vs ${r.price}` });
      continue;
    }
    seen.set(key, r);

    if (!priceCheck.ok) {
      rows.push({ ...r, catName: r.category, itemAction: 'INVALID_PRICE', note: priceCheck.reason });
      continue;
    }
    const price = priceCheck.value;

    // resolve category
    const existingCat = catByNorm.get(norm(r.category));
    const catAction = existingCat ? 'REUSE_CATEGORY' : 'CREATE_CATEGORY';
    const catId = existingCat ? existingCat.id : null; // filled at apply time for creates

    // resolve item identity. FIRST within the target category (idempotent
    // re-runs), THEN across all categories for a same-item-different-category
    // recategorize. canon() = deterministic alias matching.
    const ck = canon(r.item);
    const inCat = existingCat ? (itemsByCatCanon.get(existingCat.id) || new Map()).get(ck) || [] : [];
    const allCands = itemsByCanon.get(ck) || [];
    let itemAction, dbItem = null, note = '';
    if (inCat.length > 1) {
      itemAction = 'AMBIGUOUS'; note = 'dup in category: ' + inCat.map(c => `#${c.id}`).join(';');
    } else if (inCat.length === 1) {
      dbItem = inCat[0];
      itemAction = Number(dbItem.price) === price ? 'NO_CHANGE' : 'UPDATE_PRICE';
    } else if (allCands.length > 1) {
      itemAction = 'AMBIGUOUS'; note = 'multi-category match: ' + allCands.map(c => `#${c.id} ${c.name}`).join('; ');
    } else if (allCands.length === 1) {
      dbItem = allCands[0];
      if (!isFoodItem(dbItem)) {
        itemAction = 'REVIEW'; note = 'canon-matches a liquor/inventory-linked item — not touched';
      } else {
        // same item, different category → re-categorize + price (preserve id/name)
        itemAction = 'RECATEGORIZE';
        note = `move cat ${dbItem.category_id}→client "${r.category}"; name kept "${dbItem.name}"`;
      }
    } else {
      itemAction = 'CREATE_MENU_ITEM';
    }

    rows.push({
      category: r.category, item: r.item, price,
      catAction, catId, catName: existingCat ? existingCat.name : r.category,
      itemAction, dbItemId: dbItem ? dbItem.id : null,
      dbItemName: dbItem ? dbItem.name : null,
      dbCatId: dbItem ? dbItem.category_id : null,
      dbPrice: dbItem ? dbItem.price : null,
      note,
    });
  }
  return { rows, conflicts };
}

// ---------- apply the plan inside one transaction ----------
// categories created first (idempotent via norm-name reuse), then items.
function applyPlan(db, plan, dbCats) {
  const catByNorm = new Map();
  for (const c of dbCats) catByNorm.set(norm(c.name), c.id);
  let maxSort = dbCats.reduce((m, c) => Math.max(m, c.sort_order || 0), 0);

  const stats = { categoriesCreated: 0, categoriesReused: 0, itemsCreated: 0, itemsReused: 0, pricesUpdated: 0, alreadyCorrect: 0, review: 0, blocked: 0 };
  const catIdFor = new Map(); // norm(clientCat) -> id

  db.run('BEGIN');
  try {
    // 1) categories — create in client-file order
    const catStmt = db.prepare('INSERT INTO categories (name, icon, sort_order) VALUES (?, ?, ?)');
    for (const r of plan.rows) {
      const k = norm(r.category);
      if (catIdFor.has(k)) continue;
      const existing = catByNorm.get(k);
      if (existing != null) { catIdFor.set(k, existing); stats.categoriesReused++; }
      else {
        catStmt.run([r.catName, '🍽️', ++maxSort]);
        const id = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
        catIdFor.set(k, id); catByNorm.set(k, id); stats.categoriesCreated++;
      }
    }
    catStmt.free();

    // 2) items
    const insStmt = db.prepare('INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const updCatPrice = db.prepare('UPDATE menu_items SET category_id=?, price=? WHERE id=?');
    const updPrice = db.prepare('UPDATE menu_items SET price=? WHERE id=?');
    for (const r of plan.rows) {
      const cid = catIdFor.get(norm(r.category));
      switch (r.itemAction) {
        case 'CREATE_MENU_ITEM':
          insStmt.run([cid, r.item, '', r.price, 1, null, null, null]);
          stats.itemsCreated++; break;
        case 'RECATEGORIZE':
          updCatPrice.run([cid, r.price, r.dbItemId]);
          stats.itemsReused++; stats.pricesUpdated++; break;
        case 'UPDATE_PRICE':
          updPrice.run([r.price, r.dbItemId]);
          stats.itemsReused++; stats.pricesUpdated++; break;
        case 'NO_CHANGE':
          stats.itemsReused++; stats.alreadyCorrect++; break;
        case 'REVIEW': case 'AMBIGUOUS': stats.review++; break;
        case 'PRICE_CONFLICT': case 'INVALID_PRICE': case 'DUP_COLLAPSED': stats.blocked++; break;
        default: stats.blocked++;
      }
    }
    insStmt.free(); updCatPrice.free(); updPrice.free();
    db.run('COMMIT');
  } catch (e) {
    try { db.run('ROLLBACK'); } catch (_) {}
    throw e;
  }
  return stats;
}

// ---------- post-import verification ----------
function verify(db, clientRows) {
  const items = dbAll(db, `SELECT m.id,m.name,m.price,m.category_id,c.name cat FROM menu_items m LEFT JOIN categories c ON m.category_id=c.id`);
  const byCatItem = new Map();
  for (const m of items) { const k = norm(m.cat) + '||' + canon(m.name); if (!byCatItem.has(k)) byCatItem.set(k, []); byCatItem.get(k).push(m); }
  let ok = 0; const problems = [];
  const seenKeys = new Set();
  for (const r of clientRows) {
    const key = norm(r.category) + '||' + canon(r.item);
    if (seenKeys.has(key)) continue; seenKeys.add(key);
    const found = byCatItem.get(key) || [];
    const price = Number(r.price);
    if (found.length === 0) problems.push({ row: r, issue: 'MISSING' });
    else if (found.length > 1) problems.push({ row: r, issue: 'DUPLICATE', ids: found.map(f => f.id) });
    else if (Number(found[0].price) !== price) problems.push({ row: r, issue: 'PRICE_MISMATCH', db: found[0].price, want: price });
    else ok++;
  }
  return { ok, problems, checked: seenKeys.size };
}

function dbAll(db, sql, params = []) { const s = db.prepare(sql); s.bind(params); const o = []; while (s.step()) o.push(s.getAsObject()); s.free(); return o; }

module.exports = { loadPricing, buildPlan, applyPlan, verify, dbAll, isFoodItem };
