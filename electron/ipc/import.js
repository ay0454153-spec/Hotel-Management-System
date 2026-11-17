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
const { deniedFor } = require('../utils/guard');
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Bottle-size token → ml. Covers FLR register headers (750/375/180/90/60,
// beer 650/500/330, litre sizes 2L/1L) plus F/P/Q/N shorthand legends.
const SIZE_TOKENS = {
  '2l': 2000, '1.5l': 1500, '1l': 1000,
  f: 750, full: 750, p: 375, half: 375, pauwa: 375,
  q: 180, quarter: 180, n: 90, nip: 90, nips: 90,
};
function sizeTokenMl(cell) {
  const s = String(cell ?? '').trim().toLowerCase();
  if (!s) return null;
  if (SIZE_TOKENS[s] != null) return SIZE_TOKENS[s];
  const m = s.match(/^(\d{2,4})\s*ml$/);
  if (m && Number(m[1]) >= 60 && Number(m[1]) <= 2000) return Number(m[1]);
  const l = s.match(/^(\d+(?:\.\d+)?)\s*l$/);
  if (l) return Math.round(Number(l[1]) * 1000);
  const bare = s.match(/^\d{2,4}$/);
  if (bare && Number(s) >= 60 && Number(s) <= 2000) return Number(s);
  return null;
}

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

  // FLR register matrix: a header row with ≥2 bottle-size columns expands
  // each brand row into one row per size. Size columns stop at the first
  // RECEIPT/SALES/CLOSING section header on the same row.
  for (let i = 0; i < Math.min(raw.length, 10); i++) {
    const cells = raw[i].map(c => String(c ?? '').trim());
    const sizeCols = cells.map((c, j) => ({ j, ml: sizeTokenMl(c) })).filter(x => x.ml);
    if (sizeCols.length < 2) continue;
    const stop = cells.findIndex((c, j) => j > 0 && !sizeTokenMl(c) && /receipt|sales|closing|issue|total/i.test(c));
    const active = sizeCols.filter(x => stop < 0 || x.j < stop);
    if (!active.length) break;
    const rows = [];
    for (const r of raw.slice(i + 1)) {
      // Brand cell = first non-empty, non-numeric, non-size cell before col 1 of sizes
      const nameCell = r.findIndex((c, j) => {
        const s = String(c ?? '').trim();
        return j <= active[0].j && s && !Number.isFinite(Number(s)) && !sizeTokenMl(s);
      });
      const name = nameCell >= 0 ? String(r[nameCell]).trim() : '';
      if (!name || /^total/i.test(name)) continue;
      for (const { j, ml } of active) {
        const v = r[j];
        const qty = v != null && v !== '' ? Number(v) : null;
        if (qty === null || !Number.isFinite(qty) || qty < 0) continue;
        rows.push({ name, qty, open_ml: null, size_ml: ml });
      }
    }
    if (rows.length) return { rows };
    break;
  }

  // Self-detect — a HotelBarDost Bar Stock export round-tripping back in.
  // Its header is "Brand | Category | Size | Store | Counter | Total | …":
  // qty maps to STORE (opening stock lands in godown; counter is preserved
  // by SET semantics anyway) and the "750ml" Size cell resolves the variant.
  for (let i = 0; i < Math.min(raw.length, 15); i++) {
    const cells = raw[i].map(c => String(c ?? '').trim().toLowerCase());
    const brandIdx = cells.indexOf('brand');
    const storeIdx = cells.indexOf('store');
    const totalIdx = cells.indexOf('total');
    if (brandIdx < 0 || storeIdx < 0 || totalIdx < 0) continue;
    const sizeIdx = cells.indexOf('size');
    const rows = [];
    for (const r of raw.slice(i + 1)) {
      const name = String(r[brandIdx] ?? '').trim();
      if (!name || /^total/i.test(name)) continue;
      const qty = r[storeIdx] != null && r[storeIdx] !== '' ? Number(r[storeIdx]) : null;
      if (qty === null || !Number.isFinite(qty) || qty < 0) continue;
      const sizeMl = sizeIdx >= 0
        ? (() => { const m = String(r[sizeIdx] ?? '').match(/(\d{2,4})/); return m ? Number(m[1]) : null })()
        : null;
      // Decimal bottles → whole bottles + open ml (needs the size to convert).
      const whole = Math.floor(qty);
      const openMl = sizeMl ? Math.round((qty - whole) * sizeMl) || null : null;
      rows.push({ name, qty: sizeMl ? whole : qty, open_ml: openMl, size_ml: sizeMl });
    }
    if (rows.length) return { rows };
    break;
  }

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

// Brand shells (schema v50) are display-only — never a match target.
// The filter is conditional so pre-v50 schemas keep working.
function noShell(db) {
  const st = db.prepare("SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='is_parent_brand'");
  const found = st.step();
  st.free();
  return found ? ' AND is_parent_brand = 0' : '';
}

function matchInventoryByCodeOrName(db, { scm_item_code, item_name }) {
  if (scm_item_code) {
    const r = oneRow(db, 'SELECT id, name FROM inventory_items WHERE scm_item_code = ?', [scm_item_code]);
    if (r) return { id: r.id, name: r.name, by: 'scm_item_code' };
  }
  if (item_name) {
    const r = oneRow(db, `SELECT id, name FROM inventory_items WHERE lower(name) = ?${noShell(db)}`, [norm(item_name)]);
    if (r) return { id: r.id, name: r.name, by: 'name' };
  }
  return null;
}

function matchInventoryByName(db, name) {
  if (!name) return null;
  const r = oneRow(db, `SELECT id, name FROM inventory_items WHERE lower(name) = ?${noShell(db)}`, [norm(name)]);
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
      : kind === 'photo'
        ? [{ name: 'Photo', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] }]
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
    const deny = deniedFor('import:previewOpeningStock');
    if (deny) return deny;
    try {
      const parsed = parseOpeningStockFile(filePath);
      return { success: true, rows: parsed.rows };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- Register photo → OCR (offline tesseract.js, bundled eng data) ----
  ipcMain.handle('import:ocrImage', async (_, filePath) => {
    try {
      const { app } = require('electron');
      const { createWorker } = require('tesseract.js');
      // In packaged builds these dirs live in app.asar.unpacked — worker
      // threads cannot spawn from inside asar.
      const un = (p) => (app.isPackaged ? p.replace('app.asar', 'app.asar.unpacked') : p);
      const nm = (...p) => un(path.join(__dirname, '..', '..', 'node_modules', ...p));
      const ext = (filePath.split('.').pop() || 'png').toLowerCase();
      const dataUrl = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fs.readFileSync(filePath).toString('base64')}`;
      const worker = await createWorker('eng', undefined, {
        workerPath: nm('tesseract.js', 'src', 'worker-script', 'node', 'index.js'),
        corePath: nm('tesseract.js-core'),
        langPath: nm('@tesseract.js-data', 'eng', '4.0.0'),
        gzip: true,
        cacheMethod: 'none',
      });
      try {
        const { data } = await worker.recognize(filePath);
        return { success: true, text: data.text || '', dataUrl };
      } finally {
        await worker.terminate();
      }
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ---- TP preview ----
  // Read-only: parse -> group -> enrich (match, classify, dup pre-check,
  // estimates). Nothing is written; unresolved rows are surfaced for the
  // fix-pending workflow in the review UI.
  ipcMain.handle('import:previewTP', (_, filePath) => {
    const deny = deniedFor('import:previewTP');
    if (deny) return deny;
    const db = getDb();
    try {
      const parsed = parseTpFile(filePath);
      const grouped = groupIntoPurchases(parsed);
      const suppliers = allRows(db, 'SELECT id, name, scm_party_code, district FROM suppliers');
      const items = allRows(db, `SELECT id, name, scm_item_code, bottle_size_ml, case_size, mrp, category, is_liquor, store_stock, counter_stock${noShell(db) ? ', is_parent_brand' : ', 0 AS is_parent_brand'} FROM inventory_items`);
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
    const deny = deniedFor('import:commitTP');
    if (deny) return deny;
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
    const deny = deniedFor('import:previewRawMaterials');
    if (deny) return deny;
    const db = getDb();
    try {
      const parsed = parseRawMaterialFile(filePath);
      if (!parsed.items?.length) {
        return { success: false, error: 'No raw-material rows found — is this the right file? Expected the client RawMaterial report.' };
      }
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
    const deny = deniedFor('import:commitRawMaterials');
    if (deny) return deny;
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
    const deny = deniedFor('import:previewRecipes');
    if (deny) return deny;
    const db = getDb();
    try {
      const parsed = parseRecipeFile(filePath);
      if (!parsed.items?.length) {
        return { success: false, error: 'No menu/recipe rows found — is this the right file? Expected the client Recipe report.' };
      }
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
    const deny = deniedFor('import:commitRecipes');
    if (deny) return deny;
    const db = getDb();
    try {
      let menuCreated = 0, recipesUpserted = 0, ingredientsWritten = 0, unmatchedIngredients = 0;
      db.run('BEGIN');
      try {
        for (const it of payload.items || []) {
          if (it.skip) continue;
          let menuId = it.menu_item_id || it.menu_match?.id || null;
          // Same-name reuse — re-importing a recipe against an existing item
          // must not mint a NULL-cat ₹0 duplicate.
          if (!menuId && it.name) {
            const twin = oneRow(db, 'SELECT id FROM menu_items WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1', [it.name]);
            if (twin) menuId = twin.id;
          }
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
