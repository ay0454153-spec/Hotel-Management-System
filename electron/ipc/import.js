// electron/ipc/import.js — staged imports from client files.
// Flow: pick file -> parse -> preview (match/flag) -> commit (transaction).
// Nothing is written during preview; unmatched rows are surfaced, never
// silently discarded.
const { ipcMain, dialog } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { parseTpFile, groupIntoPurchases } = require('../utils/tpParser');
const { enrichTpPreview } = require('../utils/tpPreview');
const { commitTpPurchases } = require('../utils/tpCommit');
const { parseRawMaterialFile, parseRecipeFile } = require('../utils/clientImportParser');
const XLSX = require('xlsx');

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Generic opening-stock sheet reader — auto-detects a header row and the
// Name / Qty / Open-ml columns, falls back to positional columns
// (name, qty, open_ml) when no header is present. Read-only: matching and
// the bulk commit happen in the renderer.
function parseOpeningStockFile(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true })
    .filter(r => Array.isArray(r) && r.some(c => c != null && String(c).trim() !== ''));
  if (!raw.length) return { rows: [] };

  const qtyRe = /qty|quantity|closing|stock|bottles?|count|nos|units/i;
  const openRe = /open|opening|\bml\b/i;
  const nameRe = /name|item|brand|product|particular/i;

  let headerIdx = -1, nameCol = 0, qtyCol = -1, openCol = -1;
  for (let i = 0; i < Math.min(raw.length, 10); i++) {
    const cells = raw[i].map(c => String(c || '').toLowerCase());
    const ni = cells.findIndex(c => nameRe.test(c));
    if (ni < 0) continue;
    headerIdx = i; nameCol = ni;
    qtyCol = cells.findIndex((c, j) => j !== ni && qtyRe.test(c) && !openRe.test(c));
    openCol = cells.findIndex((c, j) => j !== ni && j !== qtyCol && openRe.test(c));
    if (qtyCol < 0) {
      const probe = raw[i + 1] || [];
      qtyCol = probe.findIndex((c, j) => j !== nameCol && c != null && Number.isFinite(Number(c)));
    }
    if (qtyCol < 0) qtyCol = nameCol === 0 ? 1 : 0;
    break;
  }

  const data = headerIdx >= 0 ? raw.slice(headerIdx + 1) : raw;
  if (qtyCol < 0) qtyCol = 1;
  if (openCol < 0 && headerIdx < 0) openCol = 2; // positional fallback

  const rows = data.map(r => ({
    name: String(r[nameCol] ?? '').trim(),
    qty: r[qtyCol] != null && r[qtyCol] !== '' ? Number(r[qtyCol]) : null,
    open_ml: openCol >= 0 && r[openCol] != null && r[openCol] !== '' ? Number(r[openCol]) : null,
  })).filter(r => r.name);
  return { rows };
}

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
      : [{ name: 'Spreadsheet', extensions: ['xls', 'xlsx', 'csv'] }];
    const win = require('electron').BrowserWindow.fromWebContents(event.sender);
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters,
    });
    if (r.canceled || !r.filePaths[0]) return { success: false, canceled: true };
    return { success: true, filePath: r.filePaths[0] };
  });

  // ---- Opening stock preview — returns raw rows for the renderer modal ----
  ipcMain.handle('import:previewOpeningStock', (_, filePath) => {
    try {
      const parsed = parseOpeningStockFile(filePath);
      return { success: true, rows: parsed.rows };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- TP preview ----
  // Read-only: parse -> group -> enrich (match, classify, dup pre-check,
  // estimates). Nothing is written; unresolved rows are surfaced for the
  // fix-pending workflow in the review UI.
  ipcMain.handle('import:previewTP', (_, filePath) => {
    const db = getDb();
    try {
      const parsed = parseTpFile(filePath);
      const grouped = groupIntoPurchases(parsed);
      const suppliers = allRows(db, 'SELECT id, name, scm_party_code, district FROM suppliers');
      const items = allRows(db, 'SELECT id, name, scm_item_code, bottle_size_ml, case_size, mrp, category, is_liquor, store_stock, counter_stock FROM inventory_items');
      const existingPurchases = allRows(db,
        `SELECT p.id, p.status, p.tp_number, p.tp_date, p.supplier_id, p.total_amount, p.notes,
                s.name AS supplier_name, s.scm_party_code AS supplier_scm
         FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id`);
      const enriched = enrichTpPreview({ purchases: grouped.purchases, suppliers, items, existingPurchases });
      return { success: true, licensee: grouped.licensee, ...enriched };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- TP commit: create draft purchase(s) ----
  // payload: { purchases: [{...preview purchase, skip?, supplier_id,
  //   create_supplier, lines:[{..., skip?, inventory_item_id, create_new}]}] }
  // Transaction body lives in utils/tpCommit.js (testable without Electron).
  ipcMain.handle('import:commitTP', (_, payload) => {
    const db = getDb();
    try {
      const result = commitTpPurchases(db, payload);
      saveDb();
      return { success: true, ...result };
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

  // ---- Opening stock file parse (preview only — no writes) ----
  // Generic sheet reader for the stock-screen import: finds the header row
  // by fuzzy column names, falls back to positional columns
  // (name | qty | open_ml). Returns normalized rows; the renderer matches
  // names against its own item list.
  ipcMain.handle('import:previewOpeningStock', (_, filePath) => {
    try {
      const wb = XLSX.readFile(filePath, { cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true })
        .filter(r => r && r.some(c => c != null && String(c).trim() !== ''));

      const NAME_RE = /^(item|name|brand|product|particulars|material)/;
      const QTY_RE = /qty|quantity|stock|closing|balance|bottle|full|count|units|nos/;
      const OPEN_RE = /open|left|remain|partial|ml$/;
      let nameIdx = 0, qtyIdx = 1, openIdx = 2, start = 0;
      for (let i = 0; i < Math.min(rows.length, 15); i++) {
        const cells = rows[i].map(c => String(c ?? '').trim().toLowerCase());
        const nIdx = cells.findIndex(c => NAME_RE.test(c));
        const qIdx = cells.findIndex(c => QTY_RE.test(c));
        if (nIdx !== -1 && qIdx !== -1 && qIdx !== nIdx) {
          nameIdx = nIdx; qtyIdx = qIdx;
          openIdx = cells.findIndex((c, j) => j !== nIdx && j !== qIdx && OPEN_RE.test(c));
          start = i + 1;
          break;
        }
      }

      const out = [];
      for (let i = start; i < rows.length; i++) {
        const r = rows[i];
        const name = String(r[nameIdx] ?? '').trim();
        if (!name) continue;
        const qty = r[qtyIdx] != null && r[qtyIdx] !== '' ? Number(r[qtyIdx]) : null;
        const openMl = openIdx >= 0 && r[openIdx] != null && r[openIdx] !== '' ? Number(r[openIdx]) : null;
        out.push({ name, qty: Number.isFinite(qty) ? qty : null, open_ml: Number.isFinite(openMl) ? openMl : null });
      }
      return { success: true, rows: out, total: out.length };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerImportHandlers };
