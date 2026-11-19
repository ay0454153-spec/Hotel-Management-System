// electron/ipc/menu.js
const { ipcMain } = require('electron');
const { getDb, saveDb, flushDbNow, getDbPath } = require('../../database/db');
const { emitChanged } = require('../utils/events');
const { deniedFor, permGate, actorHasRole, actorPerm } = require('../utils/guard');
const { writeAudit } = require('../utils/audit');
const { getActor } = require('../utils/session');
const XLSX = require('xlsx');
const fs = require('fs');

// saveDb + ping. 'menu-changed' reaches the LAN SSE sink (waiter phones,
// client PCs) — desktop screens also listen for it as a window event, and
// the ipcRenderer variant lands via preload's menu.onChanged.
function saveMenuDb() { saveDb(); emitChanged('menu-changed'); }

// Sub-brand link rules (schema v50): peg/pour rows consolidate onto the
// parent-brand shell so the billing resolver can fail over between
// sub-brands; sealed/whole-bottle rows stay 1:1 on a real SKU (or a
// sub-brand) — never on a shell, and peg rows never bypass the shell.
function menuLinkError(inv, pegSizeMl) {
  const isPeg = pegSizeMl != null && pegSizeMl !== '' && Number(pegSizeMl) > 0;
  if (Number(inv.is_parent_brand)) {
    if (!isPeg) return 'Sealed bottles link to a specific sub-brand SKU, not the brand';
    return null;
  }
  if (inv.parent_item_id && isPeg) {
    return 'Peg rows link to the parent brand, not directly to a sub-brand';
  }
  return null;
}

// Schema v50 columns are absent on older/minimal test schemas — append the
// flag list (or a constant 0/NULL stand-in) so queries stay portable.
function invSubBrandCols(db) {
  const st = db.prepare("SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='is_parent_brand'");
  const found = st.step();
  st.free();
  return found ? ', is_parent_brand, parent_item_id' : ', 0 AS is_parent_brand, NULL AS parent_item_id';
}

// Duplicate signature — matches the MenuItems 'Duplicates' chip.
// Kind tag: peg rows keyed by peg size, sealed rows by SKU, unlinked rows
// are 'flat'. A flat row collides with ANY same-named row (it is a shadow
// entry); otherwise only the same kind counts — 'X 750ml' SKU-a and
// 'X 375ml' SKU-b sealed rows coexist, and 'X 90ml' never blocks 'X 180ml'
// because digits stay in the name key.
const normMenuName = n => (n || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const menuKindTag = i =>
  i.peg_size_ml ? `peg:${i.peg_size_ml}`
    : i.inventory_item_id ? `sku:${i.inventory_item_id}`
    : 'flat';

function dupKindExists(db, { name, category_id, peg_size_ml, inventory_item_id, excludeId }) {
  const want = normMenuName(name);
  if (!want) return null;
  const kind = menuKindTag({ peg_size_ml, inventory_item_id });
  const s = db.prepare(
    `SELECT id, name, peg_size_ml, inventory_item_id FROM menu_items
     WHERE (category_id = ? OR (category_id IS NULL AND ? IS NULL))`
  );
  s.bind([category_id, category_id]);
  let hit = null;
  while (s.step()) {
    const r = s.getAsObject();
    if (excludeId != null && r.id === excludeId) continue;
    if (normMenuName(r.name) !== want) continue;
    const rk = menuKindTag(r);
    if (rk === kind || rk === 'flat' || kind === 'flat') { hit = r; break; }
  }
  s.free();
  return hit;
}

// Barcode uniqueness is family-scoped: every pour variant of one bottle SKU
// carries the same physical EAN (e.g. Teachers 50 750 → bottle + 30/60/90/180ml
// all share it — the importer writes them that way). Rows sharing the same
// inventory_item_id may repeat a barcode; any other holder blocks. Unlinked
// items (no inventory_item_id) can never claim an already-used barcode —
// findByBarcode must stay deterministic across families.
function barcodeFamilyConflict(db, barcode, selfInvId, excludeId = null) {
  const val = barcode == null ? '' : String(barcode).trim();
  if (!val) return false;
  const s = db.prepare(`SELECT DISTINCT inventory_item_id FROM menu_items WHERE barcode = ?${excludeId != null ? ' AND id != ?' : ''}`);
  s.bind(excludeId != null ? [val, excludeId] : [val]);
  let conflict = false;
  while (s.step()) {
    const r = s.getAsObject();
    if (selfInvId == null || Number(r.inventory_item_id) !== Number(selfInvId)) { conflict = true; break; }
  }
  s.free();
  return conflict;
}

// Per-floor/parcel rate tiers are removed — rows carry menu price + 'mrp'
// only. Blocked in setTier and CSV commit so nothing resurrects them.
const REMOVED_AREA_TIERS = new Set(['ac', 'restaurant', 'lobby', 'counter', 'hut', 'parcel']);

function registerMenuHandlers() {
  // Categories
  ipcMain.handle('menu:getCategories', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM categories ORDER BY sort_order, name');
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  });

  ipcMain.handle('menu:addCategory', (_, data) => {
    const deny = deniedFor('menu:addCategory');
    if (deny) return deny;
    const db = getDb();
    const { name, icon, sort_order, item_type } = data;
    try {
      const dup = db.prepare('SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1');
      dup.bind([name || '']);
      if (dup.step()) { const h = dup.getAsObject(); dup.free(); return { success: false, error: `Category "${h.name}" already exists` }; }
      dup.free();
      // Station routing defaults to the type intent — caller may override
      // both checkboxes (both on = dual ticket, both off = billed only).
      const printKot = data.print_kot != null ? (data.print_kot ? 1 : 0) : (item_type === 'bar' ? 0 : 1);
      const printBar = data.print_bar != null ? (data.print_bar ? 1 : 0) : (item_type === 'bar' ? 1 : 0);
      const stmt = db.prepare('INSERT INTO categories (name, icon, sort_order, item_type, print_kot, print_bar) VALUES (?, ?, ?, ?, ?, ?)');
      stmt.run([name, icon || '🍽️', sort_order || 0, item_type === 'bar' ? 'bar' : 'kitchen', printKot, printBar]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveMenuDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:updateCategory', (_, id, data) => {
    const deny = deniedFor('menu:updateCategory');
    if (deny) return deny;
    const db = getDb();
    try {
      const dup = db.prepare('SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ? LIMIT 1');
      dup.bind([data.name || '', Number(id)]);
      if (dup.step()) { const h = dup.getAsObject(); dup.free(); return { success: false, error: `Category "${h.name}" already exists` }; }
      dup.free();
      // COALESCE on the print flags — callers that don't know about routing
      // (older payloads) keep the existing checkboxes instead of zeroing them.
      const stmt = db.prepare('UPDATE categories SET name=?, icon=?, sort_order=?, item_type=?, print_kot=COALESCE(?, print_kot), print_bar=COALESCE(?, print_bar) WHERE id=?');
      stmt.run([data.name, data.icon, data.sort_order || 0, data.item_type === 'bar' ? 'bar' : 'kitchen',
        data.print_kot == null ? null : (data.print_kot ? 1 : 0),
        data.print_bar == null ? null : (data.print_bar ? 1 : 0), id]);
      stmt.free();
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:deleteCategory', (_, id) => {
    const deny = deniedFor('menu:deleteCategory');
    if (deny) return deny;
    const db = getDb();
    try {
      // A deleted category orphans its items — NULL-category rows render in
      // 'All' only and vanish from every rail group. Block instead.
      const cnt = db.prepare('SELECT COUNT(*) n FROM menu_items WHERE category_id=?');
      cnt.bind([id]);
      const n = cnt.step() ? (cnt.getAsObject().n || 0) : 0;
      cnt.free();
      if (n > 0) return { success: false, error: `Category still has ${n} item(s) — move or delete them first` };
      const stmt = db.prepare('DELETE FROM categories WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Station-routing checkboxes only (Settings → Hardware grid). Lightweight —
  // doesn't touch name/icon/type, just where the category's tickets land.
  ipcMain.handle('menu:setCategoryRouting', (_, id, printKot, printBar) => {
    const deny = deniedFor('menu:setCategoryRouting');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare('UPDATE categories SET print_kot=?, print_bar=? WHERE id=?');
      stmt.run([printKot ? 1 : 0, printBar ? 1 : 0, Number(id)]);
      stmt.free();
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Menu Items
  ipcMain.handle('menu:getItems', (_, categoryId) => {
    const db = getDb();
    const rows = [];
    // Brand shells (is_parent_brand=1) display the GROUP-TOTAL counter
    // stock of their sub-brands — the POS chip shows what the whole brand
    // can pour, not the (always zero) shell row.
    const pk = db.prepare("SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='is_parent_brand'");
    const hasParent = pk.step();
    pk.free();
    const invCols = hasParent
      ? `CASE WHEN ii.is_parent_brand = 1
             THEN (SELECT COALESCE(SUM(ch.counter_stock), 0) FROM inventory_items ch WHERE ch.parent_item_id = ii.id)
             ELSE ii.counter_stock END AS counter_stock,
         CASE WHEN ii.is_parent_brand = 1
             THEN (SELECT COALESCE(SUM(ch.store_stock), 0) FROM inventory_items ch WHERE ch.parent_item_id = ii.id)
             ELSE ii.store_stock END AS store_stock,
         ii.is_parent_brand, ii.parent_item_id`
      : `ii.counter_stock, ii.store_stock, 0 AS is_parent_brand, NULL AS parent_item_id`;
    if (categoryId) {
      const stmt = db.prepare(`
        SELECT mi.*, c.name as category_name, c.icon as category_icon, ii.is_liquor, ii.category as liquor_family, ${invCols}, ii.counter_sort, ii.bottle_size_ml, ii.excise_class, ii.name as bottle_name, COALESCE(NULLIF(TRIM(ii.display_name), ''), ii.name) as bottle_display_name
        FROM menu_items mi LEFT JOIN categories c ON mi.category_id = c.id
        LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
        WHERE mi.category_id = ? ORDER BY mi.name
      `);
      stmt.bind([categoryId]);
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      stmt.free();
    } else {
      const stmt = db.prepare(`
        SELECT mi.*, c.name as category_name, c.icon as category_icon, ii.is_liquor, ii.category as liquor_family, ${invCols}, ii.counter_sort, ii.bottle_size_ml, ii.excise_class, ii.name as bottle_name, COALESCE(NULLIF(TRIM(ii.display_name), ''), ii.name) as bottle_display_name
        FROM menu_items mi LEFT JOIN categories c ON mi.category_id = c.id
        LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
        ORDER BY c.sort_order, mi.name
      `);
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      stmt.free();
    }
    return rows;
  });

  ipcMain.handle('menu:addItem', (_, data) => {
    const deny = deniedFor('menu:addItem');
    if (deny) return deny;
    const db = getDb();
    let { inventory_item_id } = data;
    const { category_id, name, description, price, is_available, peg_size_ml, barcode, short_code } = data;
    try {
      // Validate foreign keys
      if (category_id) {
        const catStmt = db.prepare('SELECT id FROM categories WHERE id=?');
        catStmt.bind([category_id]);
        catStmt.step();
        const cat = catStmt.getAsObject();
        catStmt.free();
        if (!cat || !cat.id) {
          return { success: false, error: 'Invalid category ID' };
        }
      }

      const invById = id => {
        const s = db.prepare(`SELECT id, mrp${invSubBrandCols(db)} FROM inventory_items WHERE id=?`);
        s.bind([id]);
        s.step();
        const r = s.getAsObject();
        s.free();
        return r && r.id ? r : null;
      };
      const isPeg = peg_size_ml != null && peg_size_ml !== '' && Number(peg_size_ml) > 0;
      let invMrp = null;
      if (inventory_item_id) {
        let inv = invById(inventory_item_id);
        if (!inv) {
          return { success: false, error: 'Invalid inventory item ID' };
        }
        // Peg rows live on the parent-brand shell (design, schema v50): when
        // a caller targets a sub-brand SKU, link the parent shell instead of
        // rejecting — callers still pass the bottle they picked.
        if (isPeg && inv.parent_item_id) {
          const parent = invById(inv.parent_item_id);
          if (parent) { inventory_item_id = parent.id; inv = parent; }
        }
        invMrp = inv?.mrp;
        const linkErr = menuLinkError(inv, peg_size_ml);
        if (linkErr) return { success: false, error: linkErr };
        // Sub-brand sealed row — the brand sells as ONE row. When a sealed
        // row with the same normalized name already exists in this category,
        // reuse it instead of minting a parallel row that splits the display
        // and drains a different sub SKU (RS1/RS2 → single 'RS' on default).
        if (inv.parent_item_id) {
          const want = normMenuName(name);
          const rs = db.prepare(`SELECT id, name FROM menu_items WHERE (category_id = ? OR (category_id IS NULL AND ? IS NULL)) AND peg_size_ml IS NULL`);
          rs.bind([category_id, category_id]);
          let reuseId = null;
          while (rs.step()) { const r = rs.getAsObject(); if (normMenuName(r.name) === want) { reuseId = r.id; break; } }
          rs.free();
          if (reuseId) return { success: true, id: reuseId, reused: true };
        }
      }

      // Duplicate guards — kind-aware (see dupKindExists): same name+kind
      // in the same category is a double entry; shared short_code/barcode
      // makes scans ambiguous. Both block.
      const dup = dupKindExists(db, { name, category_id, peg_size_ml, inventory_item_id });
      if (dup) return { success: false, error: `"${dup.name}" already exists in this category` };
      const codeDup = (col, val) => {
        if (!val || !String(val).trim()) return false;
        const s = db.prepare(`SELECT id FROM menu_items WHERE ${col} = ? LIMIT 1`);
        s.bind([String(val).trim()]);
        const hit = s.step();
        s.free();
        return hit;
      };
      if (codeDup('short_code', short_code)) return { success: false, error: `Short code "${short_code}" is already used` };
      if (barcodeFamilyConflict(db, barcode, inventory_item_id || null)) return { success: false, error: `Barcode "${barcode}" is already used by another product` };

      const stmt = db.prepare(
        'INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode, short_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      stmt.run([category_id, name, description || '', price, is_available !== false ? 1 : 0, inventory_item_id || null, peg_size_ml || null, barcode || null, short_code || null]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      // Sealed-bottle rows inherit the SKU's MRP as their 'mrp' tier so
      // wholesale buyers price off it immediately. Pegs are excluded — a
      // pour has no bottle MRP. Explicit tiers always override this mirror.
      if (inventory_item_id && !peg_size_ml && invMrp > 0) {
        db.run(
          'INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?,?,?) ON CONFLICT(menu_item_id,tier) DO NOTHING',
          [id, 'mrp', Number(invMrp)]
        );
      }
      saveMenuDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:updateItem', (_, id, data) => {
    const deny = deniedFor('menu:updateItem');
    if (deny) return deny;
    const db = getDb();
    try {
      // Preserve-on-omit: fields the caller didn't send keep their stored
      // value. Without this a partial caller (e.g. price-only, link-only)
      // would write NULL/'' and silently unlink the row or blank the name.
      const keepStmt = db.prepare('SELECT * FROM menu_items WHERE id=?');
      keepStmt.bind([id]);
      const keep = keepStmt.step() ? keepStmt.getAsObject() : null;
      keepStmt.free();
      if (!keep || !keep.id) return { success: false, error: 'Menu item not found' };

      // Price writes ride the 'menu.price' permission — owner preset-only,
      // but an explicit Access-drawer grant genuinely allows the reprice
      // (same rule as menu:setPrice). A PIN-flagged grant (2) can't be
      // honored on this pinless channel → PIN_REQUIRED. POS quick-edit rides
      // this channel with price omitted, so the gate stays field-level.
      if (data.price !== undefined && Number(keep.price) !== Number(data.price)) {
        const eff = actorPerm('menu.price');
        if (eff === 0) {
          return { success: false, code: 'FORBIDDEN', error: 'Price change not permitted for this user' };
        }
        if (eff === 2) {
          return { success: false, code: 'PIN_REQUIRED', error: 'Owner approval required for this action' };
        }
      }

      const pick = (k) => data[k] !== undefined ? data[k] : keep[k];
      const isPeg = pick('peg_size_ml') != null && pick('peg_size_ml') !== '' && Number(pick('peg_size_ml')) > 0;
      if (data.inventory_item_id !== undefined && data.inventory_item_id) {
        const invById = x => {
          const s = db.prepare(`SELECT id${invSubBrandCols(db)} FROM inventory_items WHERE id=?`);
          s.bind([x]);
          s.step();
          const r = s.getAsObject();
          s.free();
          return r && r.id ? r : null;
        };
        let inv = invById(data.inventory_item_id);
        if (!inv) return { success: false, error: 'Invalid inventory item ID' };
        // Peg→sub-brand links are legacy/invalid data: relink to the parent
        // shell rather than blocking every edit (name/price/ml) on the row.
        if (isPeg && inv.parent_item_id) {
          const parent = invById(inv.parent_item_id);
          if (parent) { data.inventory_item_id = parent.id; inv = parent; }
        }
        const linkErr = menuLinkError(inv, pick('peg_size_ml'));
        if (linkErr) return { success: false, error: linkErr };
      }
      // Same kind-aware guards as addItem — self excluded so an edit that
      // keeps its own name/code doesn't trip them.
      const dup = dupKindExists(db, { name: pick('name'), category_id: pick('category_id'), peg_size_ml: pick('peg_size_ml'), inventory_item_id: pick('inventory_item_id'), excludeId: Number(id) });
      if (dup) return { success: false, error: `"${dup.name}" already exists in this category` };
      const codeDup = (col, val) => {
        if (!val || !String(val).trim()) return false;
        const s = db.prepare(`SELECT id FROM menu_items WHERE ${col} = ? AND id != ? LIMIT 1`);
        s.bind([String(val).trim(), id]);
        const hit = s.step();
        s.free();
        return hit;
      };
      if (codeDup('short_code', pick('short_code'))) return { success: false, error: `Short code "${pick('short_code')}" is already used` };
      if (barcodeFamilyConflict(db, pick('barcode'), pick('inventory_item_id') || null, Number(id))) return { success: false, error: `Barcode "${pick('barcode')}" is already used by another product` };

      const stmt = db.prepare(
        'UPDATE menu_items SET category_id=?, name=?, description=?, price=?, is_available=?, inventory_item_id=?, peg_size_ml=?, barcode=?, short_code=? WHERE id=?'
      );
      stmt.run([
        pick('category_id'), pick('name'), pick('description') || '', pick('price'),
        data.is_available !== undefined ? (data.is_available !== false ? 1 : 0) : keep.is_available,
        pick('inventory_item_id') || null, pick('peg_size_ml') || null,
        pick('barcode') || null, pick('short_code') || null, id
      ]);
      stmt.free();
      // Menu rate change — audit old→new so the owner report traces every
      // price touch to a person (owner-only gate already applied above).
      if (data.price !== undefined && Number(keep.price) !== Number(data.price)) {
        const actor = getActor();
        writeAudit(db, {
          actorId: actor?.id ?? null, actorName: actor?.name ?? null,
          action: 'menu_price_change', entityType: 'menu_item', entityId: Number(id),
          entityLabel: keep.name,
          detail: `₹${keep.price ?? '?'} → ₹${Number(data.price)}`,
          amount: Number(data.price),
        });
      }
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Lightweight price-only update for the bulk pricing workflow.
  ipcMain.handle('menu:setPrice', (_, id, price, pin = null) => {
    const deny = permGate('menu:setPrice', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      const p = Number(price);
      if (!Number.isFinite(p) || p < 0) return { success: false, error: 'Invalid price' };
      const prev = db.prepare('SELECT name, price FROM menu_items WHERE id=?');
      prev.bind([id]);
      const prevRow = prev.step() ? prev.getAsObject() : null;
      prev.free();
      const stmt = db.prepare('UPDATE menu_items SET price=? WHERE id=?');
      stmt.run([p, id]);
      stmt.free();
      if (prevRow && Number(prevRow.price) !== p) {
        const actor = getActor();
        writeAudit(db, {
          actorId: actor?.id ?? null, actorName: actor?.name ?? null,
          action: 'menu_price_change', entityType: 'menu_item', entityId: Number(id),
          entityLabel: prevRow.name,
          detail: `₹${prevRow.price ?? '?'} → ₹${p}`,
          amount: p,
        });
      }
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Upsert an alternate price tier ('mrp', 'plus10', 'plus5', ...) for a
  // menu item. 'mrp' mirrors onto the linked inventory SKU's mrp column so
  // Bar Stock's MRP view stays in sync. Empty/null price removes the tier.
  ipcMain.handle('menu:setTier', (_, menuItemId, tier, price, pin = null) => {
    const deny = permGate('menu:setTier', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      const t = String(tier || '').trim().toLowerCase();
      if (!/^[a-z0-9]+$/.test(t)) return { success: false, error: 'Invalid tier' };
      if (REMOVED_AREA_TIERS.has(t)) return { success: false, error: `Tier '${t}' is no longer supported` };
      const miStmt = db.prepare('SELECT id, inventory_item_id FROM menu_items WHERE id=?');
      miStmt.bind([menuItemId]);
      const mi = miStmt.step() ? miStmt.getAsObject() : null;
      miStmt.free();
      if (!mi) return { success: false, error: 'Menu item not found' };

      const clearing = price === null || price === undefined || price === '';
      if (clearing) {
        db.run('DELETE FROM menu_item_prices WHERE menu_item_id=? AND tier=?', [menuItemId, t]);
      } else {
        const p = Number(price);
        if (!Number.isFinite(p) || p < 0) return { success: false, error: 'Invalid price' };
        db.run(
          'INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?,?,?) ON CONFLICT(menu_item_id,tier) DO UPDATE SET price=excluded.price',
          [menuItemId, t, p]
        );
      }
      if (t === 'mrp' && mi.inventory_item_id) {
        db.run('UPDATE inventory_items SET mrp=? WHERE id=?', [clearing ? null : Number(price), mi.inventory_item_id]);
      }
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // All menu rows linked to an inventory item's brand family — sealed row(s)
  // plus every peg row (pegs live on the parent shell). The stock screens'
  // rewrite-price modals read this so the table shows REAL menu_items names
  // and prices, never a label rebuilt from the stock row's name.
  ipcMain.handle('menu:getLinked', (_, invId) => {
    const db = getDb();
    try {
      const itStmt = db.prepare(`SELECT id${invSubBrandCols(db)} FROM inventory_items WHERE id=?`);
      itStmt.bind([Number(invId)]);
      const it = itStmt.step() ? itStmt.getAsObject() : null;
      itStmt.free();
      if (!it) return [];
      const rootId = Number(it.is_parent_brand) ? it.id : (it.parent_item_id || it.id);
      const stmt = db.prepare(
        `SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, c.name AS category_name
         FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id
         WHERE m.inventory_item_id IN (
           SELECT f.id FROM inventory_items f WHERE f.id = ? OR f.parent_item_id = ?
         ) ORDER BY (m.peg_size_ml IS NULL) DESC, m.peg_size_ml`
      );
      stmt.bind([rootId, rootId]);
      const out = [];
      while (stmt.step()) out.push(stmt.getAsObject());
      stmt.free();
      return out;
    } catch { return []; }
  });

  // All tier prices for one menu item — { mrp: 220, plus10: ..., ... }
  ipcMain.handle('menu:getTiers', (_, menuItemId) => {
    const db = getDb();
    const stmt = db.prepare('SELECT tier, price FROM menu_item_prices WHERE menu_item_id=? ORDER BY tier');
    stmt.bind([menuItemId]);
    const out = {};
    while (stmt.step()) { const r = stmt.getAsObject(); out[r.tier] = r.price; }
    stmt.free();
    return out;
  });

  // {menu_item_id: {tier: price}} — one-shot tier map for the POS cart.
  ipcMain.handle('menu:getAllTiers', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT menu_item_id, tier, price FROM menu_item_prices');
    const out = {};
    while (stmt.step()) {
      const r = stmt.getAsObject();
      (out[r.menu_item_id] ||= {})[r.tier] = r.price;
    }
    stmt.free();
    // Fallback: sealed liquor rows (no peg, linked SKU) without an explicit
    // 'mrp' tier adopt the SKU's mrp — covers items created before addItem
    // started writing the tier. Explicit tiers win.
    try {
      const fb = db.prepare(`
        SELECT mi.id as mid, ii.mrp as m
        FROM menu_items mi
        JOIN inventory_items ii ON mi.inventory_item_id = ii.id
        WHERE mi.peg_size_ml IS NULL AND ii.is_liquor = 1
          AND ii.mrp IS NOT NULL AND ii.mrp > 0
          AND NOT EXISTS (
            SELECT 1 FROM menu_item_prices mp
            WHERE mp.menu_item_id = mi.id AND mp.tier = 'mrp'
          )
      `);
      while (fb.step()) {
        const r = fb.getAsObject();
        (out[r.mid] ||= {}).mrp = r.m;
      }
      fb.free();
    } catch (e) { /* is_liquor/mrp columns absent on older schemas */ }
    return out;
  });

  // Items that still need a selling price (price 0 / NULL).
  ipcMain.handle('menu:getUnpriced', () => {
    const db = getDb();
    const stmt = db.prepare(
      `SELECT m.id, m.name, m.price, m.is_available, m.import_source, c.name as category_name
       FROM menu_items m LEFT JOIN categories c ON m.category_id = c.id
       WHERE m.price IS NULL OR m.price = 0
       ORDER BY m.name`
    );
    const out = [];
    while (stmt.step()) out.push(stmt.getAsObject());
    stmt.free();
    return out;
  });

  ipcMain.handle('menu:deleteItem', (_, id, pin = null) => {
    const deny = permGate('menu:deleteItem', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      // Tier prices are keyed by menu_item_id — drop them with the item so
      // getAllTiers doesn't keep dead rows on a recycled id.
      const tierStmt = db.prepare('DELETE FROM menu_item_prices WHERE menu_item_id=?');
      tierStmt.run([id]);
      tierStmt.free();
      const stmt = db.prepare('DELETE FROM menu_items WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:toggleAvailable', (_, id) => {
    const deny = deniedFor('menu:toggleAvailable');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare('SELECT is_available FROM menu_items WHERE id=?');
    stmt.bind([id]);
    const found = stmt.step();
    const item = stmt.getAsObject();
    stmt.free();
    if (!found || !item) return { success: false, error: 'Not found' };
    const stmt2 = db.prepare('UPDATE menu_items SET is_available=? WHERE id=?');
    stmt2.run([item.is_available ? 0 : 1, id]);
    stmt2.free();
    saveMenuDb();
    return { success: true };
  });

  ipcMain.handle('menu:calculatePrice', (_, data) => {
    const db = getDb();
    const { inventory_item_id, peg_size_ml } = data;
    const itemStmt = db.prepare(
      'SELECT cost_per_unit, bottle_size_ml, commission_type, commission_value FROM inventory_items WHERE id = ?'
    );
    itemStmt.bind([inventory_item_id]);
    // sql.js: getAsObject() returns {} when step() didn't land on a row —
    // gate on step() itself so a missing item can't slip through as {}
    const item = itemStmt.step() ? itemStmt.getAsObject() : null;
    itemStmt.free();

    if (!item) return { success: false, error: 'Item not found' };

    // Single price model — the sealed bottle row's price anchors the whole
    // pour ladder (same ₹/ml, floored at cost). The stored commission fields
    // remain as a suggestion fallback only for bottles with no price yet.
    // Brand shells carry no sealed row of their own — the anchor comes from
    // any of their sub-brands' sealed rows (all share the shell's size).
    const hasParent = invSubBrandCols(db).includes('is_parent_brand,') || invSubBrandCols(db).includes('is_parent_brand');
    const sealedStmt = db.prepare(
      hasParent
        ? `SELECT m.price FROM menu_items m
           WHERE (m.inventory_item_id = ?
              OR m.inventory_item_id IN (SELECT c.id FROM inventory_items c WHERE c.parent_item_id = ?))
             AND m.peg_size_ml IS NULL AND COALESCE(m.price,0) > 0
           ORDER BY (m.inventory_item_id = ?) DESC
           LIMIT 1`
        : `SELECT price FROM menu_items WHERE inventory_item_id = ? AND peg_size_ml IS NULL LIMIT 1`
    );
    sealedStmt.bind(hasParent
      ? [inventory_item_id, inventory_item_id, inventory_item_id]
      : [inventory_item_id]);
    const sealed = sealedStmt.step() ? sealedStmt.getAsObject() : null;
    sealedStmt.free();

    const { calculateSellingPrice, suggestPegPrice } = require('../utils/pricing');
    let price = suggestPegPrice(sealed?.price, item.bottle_size_ml, peg_size_ml, item.cost_per_unit);
    if (!(price > 0)) {
      price = calculateSellingPrice(
        item.cost_per_unit,
        item.bottle_size_ml,
        peg_size_ml,
        item.commission_type,
        item.commission_value
      );
    }

    return { success: true, price };
  });

  ipcMain.handle('menu:findByBarcode', (_, barcode) => {
    const db = getDb();
    const itemStmt = db.prepare(`
      SELECT mi.*, c.name as category_name, c.icon as category_icon
      FROM menu_items mi
      LEFT JOIN categories c ON mi.category_id = c.id
      WHERE (mi.barcode = ? OR mi.short_code = ?)
        AND mi.is_available = 1
      ORDER BY CASE WHEN mi.peg_size_ml IS NULL THEN 0 ELSE 1 END, mi.id
      LIMIT 1
    `);
    itemStmt.bind([barcode.trim(), barcode.trim()]);
    itemStmt.step();
    const item = itemStmt.getAsObject();
    itemStmt.free();
    return item || null;
  });

  // Pour-source switch — point peg menu rows at a different SKU of the same
  // brand (e.g. "Royal Stag 750 pegs now drain the 375 bottle"). Peg rows
  // only; whole-unit rows never move.
  ipcMain.handle('menu:relinkItems', (_, data, pin = null) => {
    const deny = permGate('menu:relinkItems', pin);
    if (deny) return deny;
    const db = getDb();
    const { ids, inventory_item_id } = data || {};
    if (!Array.isArray(ids) || !ids.length || !inventory_item_id) {
      return { success: false, error: 'ids[] and inventory_item_id required' };
    }
    try {
      const invStmt = db.prepare(`SELECT id, is_liquor${invSubBrandCols(db)} FROM inventory_items WHERE id = ?`);
      invStmt.bind([inventory_item_id]);
      invStmt.step();
      const inv = invStmt.getAsObject();
      invStmt.free();
      if (!inv || !inv.id) return { success: false, error: 'Inventory item not found' };
      if (!inv.is_liquor) return { success: false, error: 'Target must be a liquor bottle' };
      // Peg rows consolidate on the parent brand (or a standalone SKU) —
      // pointing them at a sub-brand would bypass group failover.
      if (inv.parent_item_id) return { success: false, error: 'Peg rows link to the parent brand, not a sub-brand' };

      db.exec('BEGIN');
      let moved = 0;
      const up = db.prepare('UPDATE menu_items SET inventory_item_id = ? WHERE id = ? AND peg_size_ml IS NOT NULL');
      for (const id of ids) {
        up.run([inventory_item_id, Number(id)]);
        moved += db.exec('SELECT changes() as n')[0].values[0][0];
      }
      up.free();
      db.exec('COMMIT');
      saveMenuDb();
      return { success: true, moved };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  // ---------------------------------------------------------------------
  // Menu CSV import — the Menu Items export doubles as the edit vehicle:
  // client exports → changes names/prices/codes in Excel → re-imports.
  // Columns are matched by HEADER NAME (order/case tolerant); the header
  // row is located by an 'id'+'item' pair so the doc title/meta lines are
  // skipped. ID present → update (blank/'—' = keep), blank ID → create.
  // Every row re-runs the screen's own guards; SCM/Excise/Stock/Source
  // columns are inventory-owned and ignored.
  // ---------------------------------------------------------------------
  // '—' shows up as mojibake (â€\u009d) when a client saves the CSV as ANSI
  // — treat it as empty either way so it never lands as a literal value.
  const MOJI_DASH = /^\s*(—|–|-|â€[\"\u2013\u2014]|\?)\s*$/;
  const emptyCell = v => v == null || String(v).trim() === '' || MOJI_DASH.test(String(v).trim());
  const strOrNull = v => emptyCell(v) ? null : String(v).trim();
  const numOrNull = (v) => {
    if (emptyCell(v)) return null;
    // Strip ₹ (+ its cp1252 mojibake â‚¹/â¹) and commas, then require a
    // clean numeric remainder — 'w=500' in a price column still errors.
    const s = String(v).replace(/₹|â‚¹|â¹|â€™|,|\s/g, '').trim();
    if (!s) return null;
    if (!/^-?\d*\.?\d+$/.test(s)) return NaN;
    return Number(s);
  };
  const parseSizeCell = (v) => {
    if (emptyCell(v)) return null;
    const s = String(v).trim().toLowerCase();
    const m = s.match(/(\d+(?:\.\d+)?)\s*ml/);
    if (!m) return { bad: s };
    return { ml: Number(m[1]), peg: /\bpeg\b/.test(s) || /peg$|peg\b/.test(s) };
  };
  const parseStatusCell = (v) => {
    if (emptyCell(v)) return null;
    const s = String(v).trim().toLowerCase();
    if (/^(unavailable|inactive|no|hidden|off|0|n)$/.test(s)) return 0;
    if (/^(available|active|yes|on|1|y)$/.test(s)) return 1;
    return undefined; // unrecognised token
  };
  const parseTierCell = (v) => {
    // 'plus5=₹110, w=₹95' → {plus5:110, w:95}; '—'/blank → {}
    const out = {}, bad = [];
    if (emptyCell(v)) return { tiers: out, bad };
    for (const part of String(v).split(/[,;]/)) {
      const m = part.trim().match(/^([a-z0-9]+)\s*=\s*₹?\s*([\d.,]+)/i);
      if (m) { const p = Number(String(m[2]).replace(/,/g, '')); if (Number.isFinite(p)) out[m[1].toLowerCase()] = p; else bad.push(part.trim()); }
      else if (part.trim()) bad.push(part.trim());
    }
    return { tiers: out, bad };
  };

  function readMenuCsv(filePath) {
    // Decode UTF-8 ourselves — XLSX guesses ANSI for BOM-less CSVs and
    // mangles ₹/— into mojibake before we ever see the cells.
    const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const wb = XLSX.read(text, { type: 'string' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
    // Header = first row carrying both 'id' and 'item' cells.
    let hi = -1;
    for (let i = 0; i < Math.min(grid.length, 30); i++) {
      const cells = (grid[i] || []).map(c => String(c ?? '').trim().toLowerCase());
      if (cells.includes('id') && cells.includes('item')) { hi = i; break; }
    }
    if (hi < 0) return { error: 'No header row found — use a Menu Items export CSV' };
    const head = (grid[hi] || []).map(c => String(c ?? '').trim().toLowerCase());
    const col = (...names) => names.map(n => head.indexOf(n)).find(i => i >= 0) ?? -1;
    const C = {
      id: col('id', 'menu id'), item: col('item', 'name', 'item name'), type: col('type'),
      category: col('category'), price: col('price', 'selling price'), mrp: col('mrp', 'mrp price'),
      tiers: col('other tiers', 'tiers'), short: col('short code', 'shortcode', 'code'),
      barcode: col('barcode', 'ean'), size: col('size', 'size (ml)'),
      bottle: col('linked bottle', 'bottle', 'sku'), status: col('status', 'available'),
      desc: col('description', 'desc'),
    };
    if (C.item < 0) return { error: "Header has no 'Item' column" };
    const rows = [];
    for (let i = hi + 1; i < grid.length; i++) {
      const r = grid[i] || [];
      const first = String(r[0] ?? '').trim();
      if (/^total items/i.test(first)) break;                       // export footer
      if (r.every(c => emptyCell(c))) continue;                     // blank spacer
      const get = k => (C[k] >= 0 ? r[C[k]] : null);
      rows.push({
        row: i + 1, id: C.id >= 0 && !emptyCell(r[C.id]) ? Number(String(r[C.id]).replace(/\D/g, '')) : null,
        name: strOrNull(get('item')), type: strOrNull(get('type')), category: strOrNull(get('category')),
        price: get('price'), mrp: get('mrp'), tiers: get('tiers'), short: get('short'),
        barcode: get('barcode'), size: get('size'), bottle: get('bottle'),
        status: get('status'), desc: get('desc'),
      });
    }
    return { rows };
  }

  // Lookups built once per import: category-by-name, inventory-by-name
  // (name + display_name), menu-by-id, inventory-by-id.
  function menuImportLookups(db) {
    const catByName = new Map();
    let s = db.prepare('SELECT id, name, item_type FROM categories');
    while (s.step()) { const r = s.getAsObject(); catByName.set(String(r.name).toLowerCase().trim(), r); }
    s.free();
    const invById = new Map(), invByName = new Map();
    s = db.prepare(`SELECT id, name, display_name, mrp, is_liquor${invSubBrandCols(db)} FROM inventory_items`);
    const normInv = n => String(n || '').toLowerCase().trim();
    while (s.step()) {
      const r = s.getAsObject();
      invById.set(r.id, r);
      for (const n of [r.name, r.display_name]) {
        const k = normInv(n);
        if (!k) continue;
        if (!invByName.has(k)) invByName.set(k, new Set());
        invByName.get(k).add(r.id);
      }
    }
    s.free();
    const menuById = new Map();
    s = db.prepare('SELECT * FROM menu_items');
    while (s.step()) { const r = s.getAsObject(); menuById.set(r.id, r); }
    s.free();
    return { catByName, invById, invByName, menuById };
  }

  function classifyMenuCsvRow(db, rec, L) {
    const out = { row: rec.row, name: rec.name || '', id: rec.id, action: 'skip', fields: {}, tiers: {}, changes: [], warnings: [], errors: [] };
    const { fields, tiers, changes, warnings, errors } = out;
    const cur = rec.id ? L.menuById.get(rec.id) : null;

    if (rec.id && !cur) { errors.push(`ID ${rec.id} not found`); return out; }
    // Name — required on create; blank keeps old on update.
    if (!cur && emptyCell(rec.name)) { errors.push('Name required for a new item'); return out; }
    if (cur && !emptyCell(rec.name) && rec.name !== cur.name) { fields.name = rec.name; changes.push({ field: 'Name', from: cur.name, to: rec.name }); }
    if (!cur) { fields.name = rec.name; }

    // Category — blank keeps; unknown name warns (update keeps old, create
    // lands uncategorized so the row still lands and is fixable on-screen).
    if (!emptyCell(rec.category)) {
      const cat = L.catByName.get(rec.category.toLowerCase().trim());
      if (!cat) warnings.push(`Category "${rec.category}" not found${cur ? ' — unchanged' : ' — created uncategorized'}`);
      else if (!cur || cat.id !== cur.category_id) { fields.category_id = cat.id; if (cur) changes.push({ field: 'Category', from: cur.category_id, to: cat.id }); }
    }

    // Price — ₹/commas stripped; blank keeps; 0 allowed (unpriced queue).
    const price = numOrNull(rec.price);
    if (Number.isNaN(price)) errors.push(`Bad price "${rec.price}"`);
    else if (price != null && (!cur || Number(cur.price) !== price)) { fields.price = price; if (cur) changes.push({ field: 'Price', from: cur.price, to: price }); }
    if (!cur && price == null) { fields.price = 0; warnings.push('No price — added as unpriced'); }

    // MRP → 'mrp' tier upsert (setTier semantics mirror to inventory).
    const mrp = numOrNull(rec.mrp);
    if (Number.isNaN(mrp)) errors.push(`Bad MRP "${rec.mrp}"`);
    else if (mrp != null) { tiers.mrp = mrp; if (cur) changes.push({ field: 'MRP', from: 'tier', to: mrp }); }

    // Other tiers — 'a=₹x, b=₹y'; only upserts (never deletes a tier).
    const tt = parseTierCell(rec.tiers);
    Object.assign(tiers, tt.tiers);
    for (const b of tt.bad) warnings.push(`Tier "${b}" not parsed (want name=price)`);
    for (const [t, p] of Object.entries(tt.tiers)) if (cur) changes.push({ field: `Tier ${t}`, to: p });

    // Codes — '—'/blank clears (only way to clear via CSV); guards below.
    const sc = strOrNull(rec.short);
    if (!cur || (sc ?? null) !== (cur.short_code ?? null)) { fields.short_code = sc; if (cur) changes.push({ field: 'Short Code', from: cur.short_code, to: sc }); }
    const bc = strOrNull(rec.barcode);
    if (!cur || (bc ?? null) !== (cur.barcode ?? null)) { fields.barcode = bc; if (cur) changes.push({ field: 'Barcode', from: cur.barcode, to: bc }); }

    // Size — '60ml peg' moves a peg row's pour size; sealed rows keep the
    // bottle-derived size (a peg is a different kind of row, not an edit).
    const size = parseSizeCell(rec.size);
    if (size?.bad) warnings.push(`Size "${rec.size}" not parsed`);
    else if (size) {
      const curPeg = cur ? cur.peg_size_ml : null;
      if (curPeg && size.ml !== curPeg) { fields.peg_size_ml = size.ml; changes.push({ field: 'Peg (ml)', from: curPeg, to: size.ml }); }
      else if (!cur && size.peg) { fields.peg_size_ml = size.ml; }
      else if (cur && !curPeg && size.peg) errors.push('Sealed bottle row cannot become a peg row');
      else if (cur && !curPeg && !size.peg) { /* bottle size is bottle-derived — ignore */ }
    }

    // Linked bottle — resolves by inventory name/display_name; peg links
    // rehome to the parent shell exactly like menu:addItem.
    const resolveBottle = (label) => {
      const ids = L.invByName.get(String(label).toLowerCase().trim());
      if (!ids || !ids.size) return { err: `Bottle "${label}" not found` };
      if (ids.size > 1) return { err: `Bottle "${label}" is ambiguous (${ids.size} SKUs)` };
      return { inv: L.invById.get([...ids][0]) };
    };
    const willBePeg = (fields.peg_size_ml ?? cur?.peg_size_ml) != null;
    if (!emptyCell(rec.bottle)) {
      const r = resolveBottle(rec.bottle);
      if (r.err) errors.push(r.err);
      else {
        let inv = r.inv;
        if (willBePeg && inv.parent_item_id && L.invById.has(inv.parent_item_id)) inv = L.invById.get(inv.parent_item_id);
        if (!cur || inv.id !== cur.inventory_item_id) { fields.inventory_item_id = inv.id; if (cur) changes.push({ field: 'Linked Bottle', from: cur.inventory_item_id, to: inv.id }); }
        const linkErr = menuLinkError(inv, willBePeg ? (fields.peg_size_ml ?? cur?.peg_size_ml) : null);
        if (linkErr) errors.push(linkErr);
      }
    }

    // Status — tokens tolerated; blank keeps; unrecognised warns.
    const st = parseStatusCell(rec.status);
    if (st === undefined) warnings.push(`Status "${rec.status}" not understood (want Available/Unavailable)`);
    else if (st != null && (!cur || Number(cur.is_available) !== st)) { fields.is_available = st; if (cur) changes.push({ field: 'Status', from: cur.is_available ? 'Available' : 'Unavailable', to: st ? 'Available' : 'Unavailable' }); }

    // Description — export round-trips empty as ''; always applied.
    const desc = strOrNull(rec.desc) ?? '';
    if (!cur || desc !== (cur.description || '')) { fields.description = desc; if (cur && desc !== (cur.description || '')) changes.push({ field: 'Description', from: cur.description, to: desc }); }

    // Merged-state guards — same checks the form path runs.
    if (!errors.length) {
      const merged = {
        name: fields.name ?? cur?.name,
        category_id: fields.category_id ?? cur?.category_id ?? null,
        peg_size_ml: fields.peg_size_ml ?? cur?.peg_size_ml ?? null,
        inventory_item_id: fields.inventory_item_id ?? cur?.inventory_item_id ?? null,
      };
      const dup = dupKindExists(db, { ...merged, excludeId: cur?.id ?? null });
      if (dup) errors.push(`"${dup.name}" already exists in this category`);
      const scv = fields.short_code !== undefined ? fields.short_code : cur?.short_code;
      if (scv) {
        const s = db.prepare(`SELECT id FROM menu_items WHERE short_code = ?${cur ? ' AND id != ?' : ''} LIMIT 1`);
        s.bind(cur ? [String(scv), cur.id] : [String(scv)]);
        if (s.step()) errors.push(`Short code "${scv}" is already used`);
        s.free();
      }
      const bcv = fields.barcode !== undefined ? fields.barcode : cur?.barcode;
      if (barcodeFamilyConflict(db, bcv, merged.inventory_item_id, cur?.id ?? null)) errors.push(`Barcode "${bcv}" is already used by another product`);
    }

    out.action = errors.length ? 'skip' : cur ? 'update' : 'create';
    if (out.action === 'update' && !changes.length && !Object.keys(tiers).length) out.action = 'skip';
    return out;
  }

  function applyMenuCsvRow(db, it, L) {
    if (it.action === 'update') {
      const cols = Object.keys(it.fields).filter(k => it.fields[k] !== undefined);
      if (cols.length) {
        const s = db.prepare(`UPDATE menu_items SET ${cols.map(c => `${c}=?`).join(', ')} WHERE id=?`);
        s.run([...cols.map(c => it.fields[c]), it.id]);
        s.free();
      }
    } else if (it.action === 'create') {
      const f = it.fields;
      const s = db.prepare('INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode, short_code) VALUES (?,?,?,?,?,?,?,?,?)');
      s.run([f.category_id ?? null, f.name, f.description ?? '', f.price ?? 0, f.is_available ?? 1, f.inventory_item_id ?? null, f.peg_size_ml ?? null, f.barcode ?? null, f.short_code ?? null]);
      it.id = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
      s.free();
      // addItem parity — sealed row inherits the SKU MRP as its 'mrp' tier
      // unless the CSV itself set one.
      const inv = f.inventory_item_id ? L.invById.get(f.inventory_item_id) : null;
      if (inv && !f.peg_size_ml && inv.mrp > 0 && it.tiers.mrp == null) {
        db.run('INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?,?,?) ON CONFLICT(menu_item_id,tier) DO NOTHING', [it.id, 'mrp', Number(inv.mrp)]);
      }
    }
    // Tier upserts — setTier semantics: 'mrp' also mirrors to inventory.mrp.
    const invId = it.fields.inventory_item_id ?? (it.id ? (L.menuById.get(it.id)?.inventory_item_id ?? null) : null);
    for (const [t, p] of Object.entries(it.tiers || {})) {
      if (!/^[a-z0-9]+$/.test(t) || REMOVED_AREA_TIERS.has(t)) continue;
      db.run('INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?,?,?) ON CONFLICT(menu_item_id,tier) DO UPDATE SET price=excluded.price', [it.id, t, p]);
      if (t === 'mrp' && invId) db.run('UPDATE inventory_items SET mrp=? WHERE id=?', [Number(p), invId]);
    }
  }

  ipcMain.handle('menu:importPreview', (_, filePath, pin = null) => {
    const deny = permGate('menu:importPreview', pin);
    if (deny) return deny;
    try {
      if (!filePath || !fs.existsSync(filePath)) return { success: false, error: 'File not found' };
      const parsed = readMenuCsv(filePath);
      if (parsed.error) return { success: false, error: parsed.error };
      if (!parsed.rows.length) return { success: false, error: 'File has no data rows' };
      const db = getDb();
      const L = menuImportLookups(db);
      const items = parsed.rows.map(rec => classifyMenuCsvRow(db, rec, L));
      const c = (a) => items.filter(i => i.action === a).length;
      const errs = items.reduce((n, i) => n + i.errors.length, 0);
      return {
        success: true, total: items.length,
        updates: c('update'), creates: c('create'), skips: c('skip'), errors: errs, items,
      };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:commitImport', (_, payload, pin = null) => {
    const deny = permGate('menu:commitImport', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      const items = (payload?.items || []).filter(i => (i.action === 'update' || i.action === 'create') && !(i.errors || []).length);
      if (!items.length) return { success: false, error: 'Nothing to apply — every row was skipped or unchanged' };
      // Snapshot before bulk write — same file-level pattern as the reset flow.
      flushDbNow();
      const dbPath = getDbPath();
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      fs.copyFileSync(dbPath, `${dbPath}.pre-menu-import-${ts}.bak`);

      const L = menuImportLookups(db);
      const errors = [];
      let updated = 0, created = 0;
      db.exec('BEGIN');
      for (const it of items) {
        try { applyMenuCsvRow(db, it, L); if (it.action === 'update') updated++; else created++; }
        catch (e) { errors.push({ row: it.row, name: it.name, error: e.message }); }
      }
      db.exec('COMMIT');
      saveMenuDb();
      return { success: true, updated, created, skipped: (payload?.items?.length || 0) - items.length, errors };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  // Sold-quantity ranking for the POS menu browser — repeat sellers bubble
  // to the top of the brand grid. Window defaults to 30 days like the
  // dashboard's Top Items; paid orders only so held/test orders don't skew it.
  ipcMain.handle('menu:topItems', (_, days) => {
    const db = getDb();
    try {
      const windowDays = Math.max(1, Math.min(365, parseInt(days) || 30));
      const stmt = db.prepare(`
        SELECT oi.menu_item_id, SUM(oi.quantity) as qty
        FROM order_items oi
        JOIN orders o ON oi.order_id = o.id
        WHERE o.status = 'paid' AND oi.menu_item_id IS NOT NULL
          AND o.updated_at >= datetime('now', ? || ' days', 'localtime')
        GROUP BY oi.menu_item_id
      `);
      stmt.bind([`-${windowDays}`]);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      return [];
    }
  });
}

module.exports = { registerMenuHandlers };
