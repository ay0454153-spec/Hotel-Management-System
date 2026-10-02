// electron/ipc/menu.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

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
      const stmt = db.prepare('INSERT INTO categories (name, icon, sort_order, item_type) VALUES (?, ?, ?, ?)');
      stmt.run([name, icon || '🍽️', sort_order || 0, item_type === 'bar' ? 'bar' : 'kitchen']);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:updateCategory', (_, id, data) => {
    const db = getDb();
    try {
      const stmt = db.prepare('UPDATE categories SET name=?, icon=?, sort_order=?, item_type=? WHERE id=?');
      stmt.run([data.name, data.icon, data.sort_order || 0, data.item_type === 'bar' ? 'bar' : 'kitchen', id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:deleteCategory', (_, id) => {
    const db = getDb();
    try {
      const stmt = db.prepare('DELETE FROM categories WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Menu Items
  ipcMain.handle('menu:getItems', (_, categoryId) => {
    const db = getDb();
    const rows = [];
    if (categoryId) {
      const stmt = db.prepare(`
        SELECT mi.*, c.name as category_name, c.icon as category_icon, ii.is_liquor, ii.category as liquor_family, ii.counter_stock, ii.bottle_size_ml, ii.excise_class, ii.name as bottle_name, COALESCE(NULLIF(TRIM(ii.display_name), ''), ii.name) as bottle_display_name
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
        SELECT mi.*, c.name as category_name, c.icon as category_icon, ii.is_liquor, ii.category as liquor_family, ii.counter_stock, ii.bottle_size_ml, ii.excise_class, ii.name as bottle_name, COALESCE(NULLIF(TRIM(ii.display_name), ''), ii.name) as bottle_display_name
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
    const { category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode, short_code } = data;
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

      if (inventory_item_id) {
        const invStmt = db.prepare('SELECT id FROM inventory_items WHERE id=?');
        invStmt.bind([inventory_item_id]);
        invStmt.step();
        const inv = invStmt.getAsObject();
        invStmt.free();
        if (!inv || !inv.id) {
          return { success: false, error: 'Invalid inventory item ID' };
        }
      }

      const stmt = db.prepare(
        'INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode, short_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      stmt.run([category_id, name, description || '', price, is_available !== false ? 1 : 0, inventory_item_id || null, peg_size_ml || null, barcode || null, short_code || null]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:updateItem', (_, id, data) => {
    const db = getDb();
    try {
      const stmt = db.prepare(
        'UPDATE menu_items SET category_id=?, name=?, description=?, price=?, is_available=?, inventory_item_id=?, peg_size_ml=?, barcode=?, short_code=? WHERE id=?'
      );
      stmt.run([data.category_id, data.name, data.description || '', data.price, data.is_available !== false ? 1 : 0, data.inventory_item_id || null, data.peg_size_ml || null, data.barcode || null, data.short_code || null, id]);
      stmt.free();
      saveDb();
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
      saveDb();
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
      saveDb();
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
      const stmt = db.prepare('DELETE FROM menu_items WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('menu:toggleAvailable', (_, id) => {
    const db = getDb();
    const stmt = db.prepare('SELECT is_available FROM menu_items WHERE id=?');
    stmt.bind([id]);
    stmt.step();
    const item = stmt.getAsObject();
    stmt.free();
    if (!item || !item.is_available === undefined) return { success: false, error: 'Not found' };
    const stmt2 = db.prepare('UPDATE menu_items SET is_available=? WHERE id=?');
    stmt2.run([item.is_available ? 0 : 1, id]);
    stmt2.free();
    saveDb();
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
    const sealedStmt = db.prepare(
      'SELECT price FROM menu_items WHERE inventory_item_id = ? AND peg_size_ml IS NULL LIMIT 1'
    );
    sealedStmt.bind([inventory_item_id]);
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
      const invStmt = db.prepare('SELECT id, is_liquor FROM inventory_items WHERE id = ?');
      invStmt.bind([inventory_item_id]);
      invStmt.step();
      const inv = invStmt.getAsObject();
      invStmt.free();
      if (!inv || !inv.id) return { success: false, error: 'Inventory item not found' };
      if (!inv.is_liquor) return { success: false, error: 'Target must be a liquor bottle' };

      db.exec('BEGIN');
      let moved = 0;
      const up = db.prepare('UPDATE menu_items SET inventory_item_id = ? WHERE id = ? AND peg_size_ml IS NOT NULL');
      for (const id of ids) {
        up.run([inventory_item_id, Number(id)]);
        moved += db.exec('SELECT changes() as n')[0].values[0][0];
      }
      up.free();
      db.exec('COMMIT');
      saveDb();
      return { success: true, moved };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerMenuHandlers };
