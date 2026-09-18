// electron/ipc/import.js — staged imports from client files.
// Flow: pick file -> parse -> preview (match/flag) -> commit (transaction).
// Nothing is written during preview; unmatched rows are surfaced, never
// silently discarded.
const { ipcMain, dialog } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { parseTpFile, groupIntoPurchases } = require('../utils/tpParser');
const { parseRawMaterialFile, parseRecipeFile } = require('../utils/clientImportParser');

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

function oneRow(db, sql, params = []) {
  return allRows(db, sql, params)[0] || null;
}

// ---------- matching helpers ----------
function matchSupplier(db, { scm_party_code, party_name }) {
  if (scm_party_code) {
    const r = oneRow(db, 'SELECT id, name FROM suppliers WHERE scm_party_code = ?', [scm_party_code]);
    if (r) return { id: r.id, name: r.name, by: 'scm_party_code' };
  }
  if (party_name) {
    const r = oneRow(db, 'SELECT id, name FROM suppliers WHERE lower(name) = ?', [norm(party_name)]);
    if (r) return { id: r.id, name: r.name, by: 'name' };
  }
  return null;
}

function matchInventoryByCodeOrName(db, { scm_item_code, item_name }) {
  if (scm_item_code) {
    const r = oneRow(db, 'SELECT id, name FROM inventory_items WHERE scm_item_code = ?', [scm_item_code]);
    if (r) return { id: r.id, name: r.name, by: 'scm_item_code' };
  }
  if (item_name) {
    const r = oneRow(db, 'SELECT id, name FROM inventory_items WHERE lower(name) = ?', [norm(item_name)]);
    if (r) return { id: r.id, name: r.name, by: 'name' };
  }
  return null;
}

function matchInventoryByName(db, name) {
  if (!name) return null;
  const r = oneRow(db, 'SELECT id, name FROM inventory_items WHERE lower(name) = ?', [norm(name)]);
  return r ? { id: r.id, name: r.name, by: 'name' } : null;
}

function matchMenuByName(db, name) {
  if (!name) return null;
  const r = oneRow(db, 'SELECT id, name, price FROM menu_items WHERE lower(name) = ?', [norm(name)]);
  return r ? { id: r.id, name: r.name, price: r.price, by: 'name' } : null;
}

function registerImportHandlers() {
  // ---- file picker ----
  ipcMain.handle('import:pickFile', async (event, kind) => {
    const filters = kind === 'tp'
      ? [{ name: 'TP Details', extensions: ['xls', 'xlsx', 'html', 'htm'] }]
      : [{ name: 'Spreadsheet', extensions: ['xls', 'xlsx'] }];
    const win = require('electron').BrowserWindow.fromWebContents(event.sender);
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters,
    });
    if (r.canceled || !r.filePaths[0]) return { success: false, canceled: true };
    return { success: true, filePath: r.filePaths[0] };
  });

  // ---- TP preview ----
  ipcMain.handle('import:previewTP', (_, filePath) => {
    const db = getDb();
    try {
      const parsed = parseTpFile(filePath);
      const grouped = groupIntoPurchases(parsed);
      const purchases = grouped.purchases.map((p) => {
        const supplier = matchSupplier(db, p);
        const lines = p.lines.map((l) => ({
          ...l,
          match: matchInventoryByCodeOrName(db, l),
        }));
        return {
          ...p,
          supplier_match: supplier,
          lines,
          unmatched_lines: lines.filter(l => !l.match).length,
        };
      });
      return {
        success: true,
        licensee: grouped.licensee,
        purchases,
        total_purchases: purchases.length,
        total_lines: purchases.reduce((s, p) => s + p.lines.length, 0),
        unmatched_lines: purchases.reduce((s, p) => s + p.unmatched_lines, 0),
        unmatched_suppliers: purchases.filter(p => !p.supplier_match).length,
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- TP commit: create draft purchase(s) ----
  // payload: { purchases: [{...preview purchase, supplier_id, lines:[{...,
  //   inventory_item_id, create_new}]}] }
  ipcMain.handle('import:commitTP', (_, payload) => {
    const db = getDb();
    try {
      const created = [];
      const duplicates = [];
      db.run('BEGIN');
      try {
        for (const p of payload.purchases || []) {
          let supplierId = p.supplier_id || p.supplier_match?.id || null;
          // create supplier if requested
          if (!supplierId && p.create_supplier && p.party_name) {
            db.run(
              'INSERT INTO suppliers (name, scm_party_code, district) VALUES (?, ?, ?)',
              [p.party_name, p.scm_party_code || null, p.district || null]
            );
            supplierId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
          }

          const total = (p.lines || []).reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.rate) || Number(l.mrp) || 0), 0);

          // Duplicate protection — same supplier + TP number + TP date already
          // imported. Never relies on TP number alone (false collisions); when
          // TP number is absent, falls back to a supplier+date+total fingerprint.
          const tpNo = (p.auto_tp_no || '').trim();
          let existing = null;
          if (tpNo) {
            existing = oneRow(db,
              `SELECT id, status, tp_number, tp_date, supplier_id FROM purchases
               WHERE tp_number = ? AND tp_date = ? AND supplier_id IS ?`,
              [tpNo, p.tp_date || '', supplierId]);
          } else {
            existing = oneRow(db,
              `SELECT id, status, tp_number, tp_date, supplier_id FROM purchases
               WHERE supplier_id IS ? AND tp_date = ? AND total_amount = ? AND notes LIKE 'TP import%'`,
              [supplierId, p.tp_date || '', total]);
          }
          if (existing) {
            duplicates.push({
              auto_tp_no: tpNo, tp_date: p.tp_date || '', party_name: p.party_name || '',
              existing_purchase_id: existing.id, existing_status: existing.status,
            });
            continue; // do NOT create another draft
          }

          db.run(
            `INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date,
               subtotal, tax_amount, total_amount, status, notes, created_by,
               manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
               transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              supplierId, p.auto_tp_no || '', p.auto_tp_no || '', p.tp_date || '', p.tp_date || '', '',
              total, 0, total, `TP import ${p.auto_tp_no || ''}`, p.created_by || null,
              p.manual_tp_no || null, p.received_date || null, null, null,
              p.transporter_name || null, p.transporter_address || null, p.transporter_route || null,
              p.vehicle_no || null, p.driver_name || null, p.driver_mobile || null,
              p.driver_license || null, p.transporter_city || null,
            ]
          );
          const purchaseId = oneRow(db, 'SELECT last_insert_rowid() as id').id;

          for (const l of p.lines || []) {
            let itemId = l.inventory_item_id || l.match?.id || null;
            if (!itemId && l.create_new && l.item_name) {
              db.run(
                `INSERT INTO inventory_items (name, category, unit, is_liquor, bottle_size_ml, case_size, mrp, abv_percent, scm_item_code)
                 VALUES (?, 'Liquor', 'bottles', 1, ?, ?, ?, ?, ?)`,
                [l.item_name, l.bottle_size_ml || null, l.case_size || null, l.mrp || null, l.abv_percent || null, l.scm_item_code || null]
              );
              itemId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
            }
            db.run(
              `INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount,
                 tp_no, qty_cases, batch_no, mfg_month, mrp)
               VALUES (?, ?, ?, ?, 'bottles', ?, 0, ?, ?, ?, ?, ?, ?)`,
              [
                purchaseId, itemId, l.item_name, Number(l.quantity) || 0,
                Number(l.rate) || Number(l.mrp) || 0,
                (Number(l.quantity) || 0) * (Number(l.rate) || Number(l.mrp) || 0),
                l.tp_no || p.auto_tp_no || null, l.qty_cases || null,
                l.batch_no || null, l.mfg_month || null, l.mrp || null,
              ]
            );
          }
          created.push({ purchase_id: purchaseId, auto_tp_no: p.auto_tp_no, lines: (p.lines || []).length });
        }
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
      saveDb();
      return { success: true, created, duplicates };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- Raw material preview ----
  ipcMain.handle('import:previewRawMaterials', (_, filePath) => {
    const db = getDb();
    try {
      const parsed = parseRawMaterialFile(filePath);
      const seen = new Map();
      const items = parsed.items.map((it) => {
        const key = norm(it.name);
        const dup = seen.has(key);
        seen.set(key, true);
        const match = matchInventoryByName(db, it.name);
        return {
          ...it,
          match,
          duplicate_in_file: dup,
          status: match ? 'matched' : 'new',
        };
      });
      return {
        success: true,
        total: items.length,
        matched: items.filter(i => i.match).length,
        new_items: items.filter(i => !i.match && !i.duplicate_in_file).length,
        duplicates: items.filter(i => i.duplicate_in_file).length,
        inactive: items.filter(i => !i.active).length,
        items,
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- Raw material commit ----
  ipcMain.handle('import:commitRawMaterials', (_, payload) => {
    const db = getDb();
    try {
      let inserted = 0, updated = 0, skipped = 0;
      db.run('BEGIN');
      try {
        for (const it of payload.items || []) {
          if (it.skip || it.duplicate_in_file) { skipped++; continue; }
          const existing = it.match?.id ? { id: it.match.id } : matchInventoryByName(db, it.name);
          if (existing) {
            db.run(
              `UPDATE inventory_items SET purchase_unit=?, consumption_unit=?, conversion_qty=?,
                 cost_per_unit=?, min_stock_level=?, category=?, is_liquor=?,
                 barcode=COALESCE(?, barcode), updated_at=datetime('now','localtime')
               WHERE id=?`,
              [it.purchase_unit, it.consumption_unit, it.conversion_qty,
               it.purchase_price, it.min_stock_level, it.category || 'General', it.is_liquor,
               it.barcode, existing.id]
            );
            updated++;
          } else {
            db.run(
              `INSERT INTO inventory_items (name, category, unit, current_stock, store_stock, counter_stock,
                 min_stock_level, cost_per_unit, is_liquor, barcode,
                 purchase_unit, consumption_unit, conversion_qty)
               VALUES (?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
              [it.name, it.category || 'General', it.consumption_unit || 'units',
               it.min_stock_level, it.purchase_price, it.is_liquor, it.barcode,
               it.purchase_unit, it.consumption_unit, it.conversion_qty]
            );
            inserted++;
          }
        }
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
      saveDb();
      return { success: true, inserted, updated, skipped };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- Recipe/menu preview ----
  ipcMain.handle('import:previewRecipes', (_, filePath) => {
    const db = getDb();
    try {
      const parsed = parseRecipeFile(filePath);
      const items = parsed.items.map((it) => {
        const menuMatch = matchMenuByName(db, it.name);
        const ingredients = it.ingredients.map((ing) => ({
          ...ing,
          match: matchInventoryByName(db, ing.raw_material),
          missing_qty: ing.quantity == null,
        }));
        return {
          ...it,
          menu_match: menuMatch,
          ingredients,
          unmatched_ingredients: ingredients.filter(i => !i.match).length,
          missing_qty: ingredients.filter(i => i.missing_qty).length,
          status: menuMatch ? 'matched' : 'new',
        };
      });
      return {
        success: true,
        total: items.length,
        matched_menu: items.filter(i => i.menu_match).length,
        new_menu: items.filter(i => !i.menu_match).length,
        inactive: items.filter(i => String(i.status).toLowerCase() !== 'active').length,
        unmatched_ingredients: items.reduce((s, i) => s + i.unmatched_ingredients, 0),
        missing_qty: items.reduce((s, i) => s + i.missing_qty, 0),
        items,
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- Recipe/menu commit ----
  // Creates missing menu items (price 0, flagged), upserts recipes +
  // ingredients. Unmatched ingredients are stored with source_name and
  // NULL inventory_item_id — surfaced, not discarded.
  ipcMain.handle('import:commitRecipes', (_, payload) => {
    const db = getDb();
    try {
      let menuCreated = 0, recipesUpserted = 0, ingredientsWritten = 0, unmatchedIngredients = 0;
      db.run('BEGIN');
      try {
        for (const it of payload.items || []) {
          if (it.skip) continue;
          let menuId = it.menu_item_id || it.menu_match?.id || null;
          if (!menuId && it.create_menu_item !== false) {
            db.run(
              `INSERT INTO menu_items (name, price, category_id, is_available, external_id, import_source)
               VALUES (?, 0, NULL, 1, ?, 'recipe_import')`,
              [it.name, it.external_id || null]
            );
            menuId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
            menuCreated++;
          }
          if (!menuId) continue;

          // upsert recipe
          const existing = oneRow(db, 'SELECT id FROM recipes WHERE menu_item_id = ?', [menuId]);
          let recipeId;
          if (existing) {
            recipeId = existing.id;
            db.run("UPDATE recipes SET name=?, source='recipe_import', source_item_id=?, is_active=1, updated_at=datetime('now','localtime') WHERE id=?",
              [it.name, it.external_id || null, recipeId]);
            db.run('DELETE FROM recipe_ingredients WHERE recipe_id = ?', [recipeId]);
          } else {
            db.run('INSERT INTO recipes (menu_item_id, name, source, source_item_id) VALUES (?, ?, ?, ?)',
              [menuId, it.name, 'recipe_import', it.external_id || null]);
            recipeId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
          }
          recipesUpserted++;

          (it.ingredients || []).forEach((ing, i) => {
            const invId = ing.inventory_item_id || ing.match?.id || null;
            if (!invId) unmatchedIngredients++;
            db.run(
              'INSERT INTO recipe_ingredients (recipe_id, inventory_item_id, quantity, unit, source_name, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
              [recipeId, invId, Number(ing.quantity) || 0, ing.unit || '', ing.raw_material || '', i]
            );
            ingredientsWritten++;
          });
        }
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
      saveDb();
      return { success: true, menuCreated, recipesUpserted, ingredientsWritten, unmatchedIngredients };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerImportHandlers };
