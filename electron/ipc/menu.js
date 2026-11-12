// electron/ipc/menu.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { emitChanged } = require('../utils/events');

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
    const db = getDb();
    const { name, icon, sort_order, item_type } = data;
    try {
      const dup = db.prepare('SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1');
      dup.bind([name || '']);
      if (dup.step()) { const h = dup.getAsObject(); dup.free(); return { success: false, error: `Category "${h.name}" already exists` }; }
      dup.free();
      const stmt = db.prepare('INSERT INTO categories (name, icon, sort_order, item_type) VALUES (?, ?, ?, ?)');
      stmt.run([name, icon || '🍽️', sort_order || 0, item_type === 'bar' ? 'bar' : 'kitchen']);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveMenuDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:updateCategory', (_, id, data) => {
    const db = getDb();
    try {
      const dup = db.prepare('SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ? LIMIT 1');
      dup.bind([data.name || '', Number(id)]);
      if (dup.step()) { const h = dup.getAsObject(); dup.free(); return { success: false, error: `Category "${h.name}" already exists` }; }
      dup.free();
      const stmt = db.prepare('UPDATE categories SET name=?, icon=?, sort_order=?, item_type=? WHERE id=?');
      stmt.run([data.name, data.icon, data.sort_order || 0, data.item_type === 'bar' ? 'bar' : 'kitchen', id]);
      stmt.free();
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:deleteCategory', (_, id) => {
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
         ii.is_parent_brand, ii.parent_item_id`
      : `ii.counter_stock, 0 AS is_parent_brand, NULL AS parent_item_id`;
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
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Lightweight price-only update for the bulk pricing workflow.
  ipcMain.handle('menu:setPrice', (_, id, price) => {
    const db = getDb();
    try {
      const p = Number(price);
      if (!Number.isFinite(p) || p < 0) return { success: false, error: 'Invalid price' };
      const stmt = db.prepare('UPDATE menu_items SET price=? WHERE id=?');
      stmt.run([p, id]);
      stmt.free();
      saveMenuDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Upsert an alternate price tier ('mrp', 'plus10', 'plus5', ...) for a
  // menu item. 'mrp' mirrors onto the linked inventory SKU's mrp column so
  // Bar Stock's MRP view stays in sync. Empty/null price removes the tier.
  ipcMain.handle('menu:setTier', (_, menuItemId, tier, price) => {
    const db = getDb();
    try {
      const t = String(tier || '').trim().toLowerCase();
      if (!/^[a-z0-9]+$/.test(t)) return { success: false, error: 'Invalid tier' };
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

  ipcMain.handle('menu:deleteItem', (_, id) => {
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
  ipcMain.handle('menu:relinkItems', (_, data) => {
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
