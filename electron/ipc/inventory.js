// electron/ipc/inventory.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { openingPourCorrection, getStockPools, invalidateStockPools } = require('../../services/excise/ExciseReportService');
const { altVisible, ALT_REASON, hasColumn, visClause } = require('../utils/ledger');
const { requireOwnerPin, requireTxnPin } = require('../utils/pinGuard');
const { actorHasRole, deniedFor, permGate, actorPerm } = require('../utils/guard');
const { writeAudit } = require('../utils/audit');
const { emitChanged } = require('../utils/events');

// Write handlers broadcast service-changed on success — stock/pool edits
// reach every screen and LAN client instantly. Guards return success:false,
// so denied calls never emit. Reads stay on ipcMain.handle.
const handleWrite = (channel, fn) => ipcMain.handle(channel, async (e, ...args) => {
  const r = await fn(e, ...args);
  if (r == null || r.success !== false) emitChanged('service-changed');
  return r;
});

// Owner-only visibility mode (settings.hide_non_tp). Read-only presentation
// filter — never mutates data, never affects excise math.
function nonTpHidden(db) {
  try {
    const stmt = db.prepare("SELECT value FROM settings WHERE key='hide_non_tp'");
    let v = null;
    if (stmt.step()) v = stmt.getAsObject().value;
    stmt.free();
    return v === 'true';
  } catch (_) { return false; }
}
// Movement reasons that would reveal pool/TP mechanics in the history log.
const NTP_REASON_REDACT = new Set(['pool_tp_first', 'pool_ntp_first', 'clear_tp', 'transfer_out', 'transfer_in', 'mark_ntp', 'mark_tp', ALT_REASON]);

function one(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

// Writes the signed opening-pour seed so the excise whole-bottle ledger
// treats fractional stock as a partially-poured open bottle. The correction
// is computed from the authoritative excise dataset (sales + prior seeds),
// so repeated calls are self-consistent — it only writes when the seed
// actually needs to move. Best-effort: never blocks a stock operation.
function seedOpeningPour(db, itemId, createdBy) {
  try {
    const { correction_ml, bottle_size_ml } = openingPourCorrection(db, itemId);
    if (!correction_ml || !bottle_size_ml) return;
    const stmt = db.prepare(`
      INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, notes, created_by, created_at)
      VALUES (?, 'opening_pour', ?, 'opening', ?, ?, datetime('now','localtime'))
    `);
    stmt.run([itemId, correction_ml / bottle_size_ml,
      `Open-bottle seed ${correction_ml > 0 ? '+' : ''}${correction_ml}ml`, createdBy || null]);
    stmt.free();
  } catch (_) { /* seed is best-effort */ }
}

// Parent-brand shell helpers — a shell (is_parent_brand=1) is display-only:
// zero stock, no SCM code, never purchased or consumed. Sub-brands link to
// it via parent_item_id and are ordinary SKUs everywhere else.
function invHasParentCols(db) {
  return !!one(db, "SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='is_parent_brand'");
}

function isShell(db, id) {
  if (!id || !invHasParentCols(db)) return false;
  return !!one(db, 'SELECT 1 FROM inventory_items WHERE id = ? AND is_parent_brand = 1', [id]);
}

// Validates a proposed parent_item_id link: parent must exist, be a shell,
// not be the item itself, and share the same bottle size.
function validateSubBrandLink(db, parentId, bottleSizeMl, selfId) {
  if (!parentId) return null;
  if (selfId && Number(parentId) === Number(selfId)) return 'An item cannot be its own sub-brand';
  const parent = one(db, 'SELECT id, name, is_parent_brand, bottle_size_ml FROM inventory_items WHERE id = ?', [parentId]);
  if (!parent) return 'Parent brand not found';
  if (!Number(parent.is_parent_brand)) return 'Sub-brands can only link to a brand (parent) item';
  const ps = Number(parent.bottle_size_ml);
  const cs = Number(bottleSizeMl);
  if (ps && cs && ps !== cs) return `Bottle size must match the brand (${ps}ml)`;
  return null;
}

function registerInventoryHandlers() {
  ipcMain.handle('inventory:getAll', (_, filter) => {
    const db = getDb();
    // sale_price = price of the linked whole-unit menu item (peg_size_ml IS NULL);
    // mrp_price = its 'mrp' tier in menu_item_prices (source of truth for
    // wholesale pricing; inventory_items.mrp is the mirrored copy).
    // dish_link: non-liquor rows whose menu link is a kitchen-side dish
    // (sellable shadow, not stockable material) — Kitchen Stock hides them;
    // packaged goods linked to bar-side cats keep showing as real stock.
    // Family fallback — the dedupe parks the single sealed brand row on ONE
    // sub SKU; siblings and the shell would otherwise show a blank price.
    // Mirrors menu:calculatePrice's anchor: own link wins, then any family
    // member's sealed row. The family is joined INSIDE each subquery so
    // ii.* is only one scope out — this SQLite build rejects doubly-nested
    // correlated references (ii inside IN (SELECT …) inside the subquery).
    const FAM_JOIN = 'JOIN inventory_items f ON f.id = m.inventory_item_id';
    const FAM_WHERE = `m.peg_size_ml IS NULL AND (
        f.id = ii.id OR f.parent_item_id = ii.id
        OR f.id = ii.parent_item_id
        OR (ii.parent_item_id IS NOT NULL AND f.parent_item_id = ii.parent_item_id)
      )`;
    // Own-link-first would need ii.id in the subquery's ORDER BY — this
    // SQLite build rejects outer refs there. m.id is deterministic and the
    // dedupe leaves one sealed row per family anyway.
    const OWN_FIRST = `ORDER BY m.id LIMIT 1`;
    let query = `SELECT ii.*,
      (SELECT m.id FROM menu_items m ${FAM_JOIN} WHERE ${FAM_WHERE} ${OWN_FIRST}) as menu_item_id,
      (SELECT m.price FROM menu_items m ${FAM_JOIN} WHERE ${FAM_WHERE} ${OWN_FIRST}) as sale_price,
      (SELECT p.price FROM menu_item_prices p
        JOIN menu_items m ON p.menu_item_id = m.id ${FAM_JOIN}
        WHERE ${FAM_WHERE} AND p.tier = 'mrp' ${OWN_FIRST}) as mrp_price,
      (SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id = m.category_id
        WHERE m.inventory_item_id = ii.id AND COALESCE(c.item_type,'kitchen') <> 'bar') as dish_link
      FROM inventory_items ii`;
    const params = [];
    if (filter === 'low') {
      query += ' WHERE ii.current_stock <= ii.min_stock_level';
    } else if (filter === 'liquor') {
      query += ' WHERE ii.is_liquor=1';
    } else if (filter === 'kitchen') {
      query += ' WHERE ii.is_liquor=0';
    } else if (filter) {
      query += ' WHERE ii.category=?';
      params.push(filter);
    }
    // Godown register order first (store_sort — the client's sheet
    // sequence); items without it fall back to counter_sort, then name.
    query += ' ORDER BY (ii.store_sort IS NULL OR ii.store_sort = 0), ii.store_sort, (ii.counter_sort IS NULL OR ii.counter_sort = 0), ii.counter_sort, ii.name';
    const stmt = db.prepare(query);
    stmt.bind(params);
    const items = [];
    while (stmt.step()) {
      items.push(stmt.getAsObject());
    }
    stmt.free();
    return items;
  });

  handleWrite('inventory:add', (_, data) => {
    const deny = deniedFor('inventory:add');
    if (deny) return deny;
    const db = getDb();
    const { name, category, current_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value, store_stock, counter_stock, excise_class, origin, scm_item_code, mrp, counter_par, counter_auto, store_par, display_name, case_size, purchase_unit, consumption_unit, conversion_qty, is_parent_brand, parent_item_id, pour_priority, preferred_supplier_id } = data;
    try {
      const shell = !!is_parent_brand;
      const parentId = shell ? null : (parent_item_id || null);
      // Sub-brand add without an explicit size inherits the parent's — the
      // link requires matching sizes, so defaulting to 750 rejected valid adds.
      let addBottleSize = bottle_size_ml;
      if (parentId && (addBottleSize === undefined || addBottleSize === null || addBottleSize === '')) {
        const p = one(db, 'SELECT bottle_size_ml FROM inventory_items WHERE id = ?', [parentId]);
        if (p && p.bottle_size_ml != null) addBottleSize = p.bottle_size_ml;
      }
      addBottleSize = Number(addBottleSize) || 750;
      const linkErr = validateSubBrandLink(db, parentId, addBottleSize, null);
      if (linkErr) return { success: false, error: linkErr };
      // Shells hold no stock — all stock/scm/cost fields are forced empty.
      const finalStoreStock = shell ? 0 : (store_stock || current_stock || 0);
      const finalCounterStock = shell ? 0 : (counter_stock || 0);
      const finalCurrentStock = finalStoreStock + finalCounterStock;
      const hasParentCols = invHasParentCols(db);
      const parentCols = hasParentCols ? ', is_parent_brand, parent_item_id, pour_priority' : '';
      const parentVals = hasParentCols ? ', ?, ?, ?' : '';

      // preferred_supplier_id exists only after migration 70 — guard like
      // the parent columns so SCHEMA-only test DBs still insert.
      const hasPrefSupCol = !!one(db, "SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='preferred_supplier_id'");
      const supCols = hasPrefSupCol ? ', preferred_supplier_id' : '';
      const supVals = hasPrefSupCol ? ', ?' : '';
      const stmt = db.prepare(`
        INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value, excise_class, origin, scm_item_code, mrp, counter_par, counter_auto, store_par, display_name, case_size, purchase_unit, consumption_unit, conversion_qty${supCols}${parentCols})
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${supVals}${parentVals})
      `);
      const baseParams = [name, category || 'General', finalCurrentStock, finalStoreStock, finalCounterStock, unit || 'units', min_stock_level || 0,
             shell ? 0 : (cost_per_unit || 0), is_liquor ? 1 : 0, addBottleSize, commission_type || 'fixed', commission_value || 0,
             // SCM code persists on the brand too — reference/identity only;
             // shells never sell so excise sales reporting is unaffected.
             excise_class || null, origin || null, scm_item_code || null,
             shell ? null : ((mrp !== undefined && mrp !== '' && mrp !== null) ? Number(mrp) : null),
             shell ? null : (counter_par === '' || counter_par == null ? null : Number(counter_par)),
             shell ? 0 : (counter_auto ? 1 : 0),
             shell ? null : (store_par === '' || store_par == null ? null : Number(store_par)),
             (display_name || '').trim() || null,
             case_size === '' || case_size == null ? null : Number(case_size),
             (purchase_unit || '').trim() || null, (consumption_unit || '').trim() || null,
             conversion_qty === '' || conversion_qty == null ? null : Number(conversion_qty)];
      if (hasPrefSupCol) baseParams.push(shell ? null : (preferred_supplier_id || null));
      stmt.run(hasParentCols
        ? baseParams.concat([shell ? 1 : 0, parentId,
            pour_priority === '' || pour_priority == null ? null : Number(pour_priority)])
        : baseParams);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      if (!shell) seedOpeningPour(db, id, data.created_by);
      saveDb();
      invalidateStockPools();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Batch add — one transaction creates every size SKU of a brand at once.
  // Replaces N×(add → opening adjust → menu row) sequential round-trips; a
  // failure on any row rolls the whole brand back, so nothing half-exists.
  // items[]: { name, bottle_size_ml, case_size?, scm_item_code?, sale_price?,
  //            mrp?, cost_per_unit?, tp_qty?, ntp_qty?, min_stock_level? }
  // Shared: category, excise_class, origin, display_name, unit, purchase_unit,
  // conversion_qty, opening_tp_no (one purchase record for all TP openings),
  // menu: { category_id } — when present each priced row also gets its sealed
  // menu item (+ 'mrp' tier in menu_item_prices), named by its size-stripped
  // base so POS groups all sizes under one brand tile set.
  handleWrite('inventory:addBatch', (_, data = {}) => {
    const deny = deniedFor('inventory:addBatch');
    if (deny) return deny;
    const db = getDb();
    const items = Array.isArray(data.items) ? data.items.filter(i => (i?.name || '').trim()) : [];
    if (!items.length) return { success: false, error: 'No items to add' };
    try {
      const hasParentCols = invHasParentCols(db);
      const catName = data.category || 'General';
      const unit = data.unit || 'Bottles';
      const tpNo = (data.opening_tp_no || '').trim();
      const menuCatId = data.menu?.category_id || null;
      const created = [];
      db.run('BEGIN');
      const insItem = db.prepare(`
        INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit,
          min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value,
          excise_class, origin, scm_item_code, mrp, counter_par, counter_auto, display_name, case_size,
          purchase_unit, consumption_unit, conversion_qty${hasParentCols ? ', is_parent_brand, parent_item_id, pour_priority' : ''})
        VALUES (?, ?, 0, 0, 0, ?, ?, ?, 1, ?, 'fixed', 0, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?, ?${hasParentCols ? ', 0, NULL, NULL' : ''})
      `);
      const insMove = db.prepare(`
        INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, notes, created_by, reason)
        VALUES (?, 'in', ?, ?, ?, ?, ?)
      `);
      const updStock = db.prepare(`
        UPDATE inventory_items SET current_stock = current_stock + ?, store_stock = store_stock + ?,
          updated_at = datetime('now','localtime') WHERE id = ?
      `);
      const insMenu = menuCatId ? db.prepare(`
        INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode, short_code)
        VALUES (?, ?, '', ?, 1, ?, NULL, NULL, NULL)
      `) : null;
      const insTier = db.prepare(`INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?, 'mrp', ?)`);
      const lastId = db.prepare('SELECT last_insert_rowid() AS id');
      let purchaseId = null;
      try {
        for (const it of items) {
          const bml = parseInt(it.bottle_size_ml) || 750;
          insItem.run([
            it.name.trim(), catName, unit, Number(it.min_stock_level) || 0,
            Number(it.cost_per_unit) || 0, bml,
            data.excise_class || null, data.origin || null,
            (it.scm_item_code || '').trim() || null,
            (it.mrp !== undefined && it.mrp !== '' && it.mrp !== null) ? Number(it.mrp) : null,
            (data.display_name || '').trim() || null,
            it.case_size === '' || it.case_size == null ? null : Number(it.case_size),
            (data.purchase_unit || '').trim() || null, (data.consumption_unit || '').trim() || null,
            data.conversion_qty === '' || data.conversion_qty == null ? null : Number(data.conversion_qty),
          ]);
          lastId.step(); const itemId = lastId.getAsObject().id; lastId.reset();
          created.push({ id: itemId, name: it.name.trim() });
          // Pool-tagged opening stock — TP rows share ONE purchase record.
          const tpQ = Number(it.tp_qty) || 0;
          const ntpQ = Number(it.ntp_qty) || 0;
          if (tpQ > 0) {
            insMove.run([itemId, tpQ, 'purchase',
              `Opening stock (TP)${tpNo ? ` · TP ${tpNo}` : ''}`, data.created_by || null, 'manual_tp_in']);
            updStock.run([tpQ, tpQ, itemId]);
            if (tpNo) {
              try {
                if (!purchaseId) {
                  const p = db.prepare(`INSERT INTO purchases (supplier_id, invoice_number, tp_number, invoice_date, status, notes, created_by)
                    VALUES (NULL, '', ?, date('now','localtime'), 'confirmed', 'Batch brand add — Bar Stock', ?)`);
                  p.run([tpNo, data.created_by || null]); p.free();
                  lastId.step(); purchaseId = lastId.getAsObject().id; lastId.reset();
                }
                const pi = db.prepare(`INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, total_amount, tp_no)
                  VALUES (?, ?, ?, ?, ?, 0, 0, ?)`);
                pi.run([purchaseId, itemId, it.name.trim(), tpQ, unit, tpNo]); pi.free();
              } catch (pe) { console.error('batch purchase record failed:', pe.message); }
            }
          }
          if (ntpQ > 0) {
            insMove.run([itemId, ntpQ, null, 'Opening stock (direct)', data.created_by || null, 'manual_ntp_in']);
            updStock.run([ntpQ, ntpQ, itemId]);
          }
          if (tpQ > 0 || ntpQ > 0) seedOpeningPour(db, itemId, data.created_by);
          // Sealed menu row for priced sizes — same naming as the single-add
          // path (size stripped) so POS groups sizes under one brand.
          const price = Number(it.sale_price) || 0;
          if (insMenu && price > 0) {
            const menuName = String(it.name).replace(/\(?\d+(?:\.\d+)?\s*ml\)?/gi, ' ').replace(/\s+/g, ' ').trim() || it.name.trim();
            // Reuse-check is SKU-keyed, not name-keyed: every bottle size of
            // a brand needs its OWN sealed row (each links a different SKU),
            // but a batch re-run must not mint a second row for the same SKU.
            const dup = db.prepare('SELECT id FROM menu_items WHERE inventory_item_id = ? AND category_id = ? AND peg_size_ml IS NULL LIMIT 1');
            dup.bind([itemId, menuCatId]);
            const dupHit = dup.step();
            dup.free();
            if (!dupHit) {
              insMenu.run([menuCatId, menuName, price, itemId]);
              lastId.step(); const menuId = lastId.getAsObject().id; lastId.reset();
              const mrp = Number(it.mrp) || 0;
              if (mrp > 0) insTier.run([menuId, mrp]);
            }
          }
        }
        db.run('COMMIT');
      } catch (inner) {
        db.run('ROLLBACK');
        throw inner;
      } finally {
        insItem.free(); insMove.free(); updStock.free(); insTier.free(); lastId.free();
        if (insMenu) insMenu.free();
      }
      saveDb();
      invalidateStockPools();
      return { success: true, created };
    } catch (e) { return { success: false, error: e.message }; }
  });

  handleWrite('inventory:update', (_, id, data) => {
    const deny = deniedFor('inventory:update');
    if (deny) return deny;
    const db = getDb();
    try {
      // If current_stock is provided it is the TOTAL — counter_stock is
      // preserved (was: silently zeroed on every edit) and store gets the
      // remainder. Explicit store/counter values still win when passed.
      let storeStock = data.store_stock;
      let counterStock = data.counter_stock;
      
      if (data.current_stock !== undefined) {
        if (counterStock === undefined) {
          const cur = one(db, 'SELECT counter_stock FROM inventory_items WHERE id = ?', [id]);
          counterStock = cur ? Number(cur.counter_stock) || 0 : 0;
        }
        storeStock = Math.max(0, (Number(data.current_stock) || 0) - counterStock);
      } else if (storeStock === undefined && counterStock === undefined) {
        // No stock fields at all — keep existing buckets (was: zeroed).
        const cur = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id = ?', [id]);
        storeStock = cur ? Number(cur.store_stock) || 0 : 0;
        counterStock = cur ? Number(cur.counter_stock) || 0 : 0;
      }
      
      // bottle_size_ml — preserve the stored value when the caller didn't
      // send one (was: `|| 750` forced 750 into items whose size was NULL,
      // which then tripped the sub-brand size check below on ANY edit).
      let bottleSize = data.bottle_size_ml;
      if (bottleSize === undefined || bottleSize === null || bottleSize === '') {
        const cur = one(db, 'SELECT bottle_size_ml FROM inventory_items WHERE id = ?', [id]);
        bottleSize = cur && cur.bottle_size_ml != null ? cur.bottle_size_ml : 750;
      }
      bottleSize = Number(bottleSize) || 750;

      // Brand shells / sub-brand links (schema v50). A shell is display-only:
      // forced zero stock, no SCM, never a movement target — its physical
      // stock lives on the linked sub-brand SKUs.
      const hasParentCols = invHasParentCols(db);
      let shell = false, parentId = null, pourPriority = null;
      if (hasParentCols) {
        const curFlags = one(db, 'SELECT is_parent_brand, parent_item_id, pour_priority FROM inventory_items WHERE id = ?', [id]);
        shell = data.is_parent_brand !== undefined ? !!data.is_parent_brand : !!curFlags?.is_parent_brand;
        parentId = data.parent_item_id !== undefined ? (data.parent_item_id || null) : (curFlags ? curFlags.parent_item_id : null);
        if (shell) parentId = null;
        const linkErr = validateSubBrandLink(db, parentId, bottleSize, id);
        if (linkErr) return { success: false, error: linkErr };
        pourPriority = data.pour_priority !== undefined
          ? (data.pour_priority === '' || data.pour_priority == null ? null : Number(data.pour_priority))
          : (curFlags ? curFlags.pour_priority : null);
        if (shell) {
          // Converting a stocked SKU to a shell would orphan its stock
          // (shells may never carry movements) — require zero first.
          if (Number(curFlags?.is_parent_brand) !== 1) {
            const stk = one(db, 'SELECT current_stock FROM inventory_items WHERE id = ?', [id]);
            if (Number(stk?.current_stock) > 0) {
              return { success: false, error: 'Zero this item\'s stock before converting it to a brand' };
            }
          }
          storeStock = 0;
          counterStock = 0;
        }
        // A shell can't be un-flagged while sub-brands still point at it.
        if (!shell && Number(curFlags?.is_parent_brand) === 1) {
          const kids = one(db, 'SELECT COUNT(*) AS c FROM inventory_items WHERE parent_item_id = ?', [id]);
          if (kids && Number(kids.c) > 0) {
            return { success: false, error: 'Unlink its sub-brands before converting this brand back to a normal item' };
          }
        }
      }

      const finalCurrentStock = (storeStock || 0) + (counterStock || 0);

      // counter_par / counter_auto — preserve existing values when the
      // caller didn't send them (edit forms that predate par support).
      let counterPar = data.counter_par;
      let counterAuto = data.counter_auto;
      if (counterPar === undefined || counterAuto === undefined) {
        const cur = one(db, 'SELECT counter_par, counter_auto FROM inventory_items WHERE id = ?', [id]);
        if (counterPar === undefined) counterPar = cur ? cur.counter_par : null;
        if (counterAuto === undefined) counterAuto = cur ? cur.counter_auto : 0;
      }
      counterPar = (counterPar === '' || counterPar === null) ? null : Number(counterPar);
      counterAuto = counterAuto ? 1 : 0;

      // store_par (godown par) — same preserve-when-omitted contract.
      let storePar = data.store_par;
      if (storePar === undefined) {
        const cur = one(db, 'SELECT store_par FROM inventory_items WHERE id = ?', [id]);
        storePar = cur ? cur.store_par : null;
      }
      storePar = (storePar === '' || storePar === null) ? null : Number(storePar);

      // display_name — preserve existing value when the caller didn't send it;
      // empty string clears the override back to the legal name.
      const hasDisplayCol = !!one(db, "SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='display_name'");
      let displayName = data.display_name;
      if (displayName === undefined) {
        const cur = hasDisplayCol ? one(db, 'SELECT display_name FROM inventory_items WHERE id = ?', [id]) : null;
        displayName = cur ? cur.display_name : null;
      }
      displayName = (displayName === '' || displayName == null) ? null : String(displayName).trim() || null;

      // Pack/conversion + case fields — preserve when caller doesn't send
      // them; '' clears text fields, ''/null clears numbers.
      const packKeys = ['case_size', 'purchase_unit', 'consumption_unit', 'conversion_qty'];
      const packVals = {};
      const missing = packKeys.filter(k => data[k] === undefined);
      if (missing.length) {
        const cur = one(db, `SELECT ${missing.join(', ')} FROM inventory_items WHERE id = ?`, [id]);
        missing.forEach(k => { packVals[k] = cur ? cur[k] : null });
      }
      packKeys.forEach(k => {
        if (data[k] !== undefined) {
          if (k === 'case_size' || k === 'conversion_qty') {
            packVals[k] = (data[k] === '' || data[k] == null) ? null : Number(data[k]);
          } else {
            packVals[k] = String(data[k] || '').trim() || null;
          }
        }
      });

      // preferred_supplier_id — pinned godown vendor. Preserve-when-omitted
      // (partial callers like the par editor must not clear it); ''/null
      // explicitly clears the pin.
      const hasPrefSupCol = !!one(db, "SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='preferred_supplier_id'");
      let prefSup = data.preferred_supplier_id;
      if (hasPrefSupCol && prefSup === undefined) {
        const cur = one(db, 'SELECT preferred_supplier_id FROM inventory_items WHERE id = ?', [id]);
        prefSup = cur ? cur.preferred_supplier_id : null;
      }
      prefSup = (prefSup === '' || prefSup == null) ? null : (Number(prefSup) || null);

      // Audit trail for stock changes made through item edit — before this,
      // editing the stock field moved bottles with zero ledger rows, so the
      // movement history (and pool attribution) went blind. Optional
      // data.pool='ntp' marks the set as exempt/direct stock. Skipped for
      // brand shells — they can never carry a stock movement.
      if (data.current_stock !== undefined && !shell) {
        const prev = one(db, 'SELECT current_stock FROM inventory_items WHERE id = ?', [id]);
        const prevTotal = Number(prev?.current_stock) || 0;
        if (Math.abs(finalCurrentStock - prevTotal) > 0.0001) {
          const mv = db.prepare(`
            INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at)
            VALUES (?, 'adjustment', ?, 'adjustment', ?, ?, ?, datetime('now','localtime'))
          `);
          mv.run([id, finalCurrentStock, data.pool === 'ntp' ? 'stock_set_ntp' : 'stock_set',
                  `Stock set ${prevTotal} → ${finalCurrentStock} via item edit`, data.created_by || null]);
          mv.free();
        }
      }

      // Partial callers omitting these fields must not write NULLs — preserve
      // the stored value for each omitted field (same class as bottleSize).
      const keep = one(db, 'SELECT name, category, unit, min_stock_level, cost_per_unit, is_liquor, commission_type, commission_value, excise_class, origin, scm_item_code, mrp FROM inventory_items WHERE id = ?', [id]);
      const updName = (data.name !== undefined && data.name !== '') ? data.name : (keep ? keep.name : null);
      const updCategory = data.category !== undefined ? data.category : (keep ? keep.category : 'General');
      const updUnit = (data.unit !== undefined && data.unit !== '') ? data.unit : (keep ? keep.unit : 'units');
      const updMin = (data.min_stock_level !== undefined && data.min_stock_level !== '' && data.min_stock_level !== null)
        ? data.min_stock_level : (keep ? keep.min_stock_level : 0);
      const updCost = data.cost_per_unit !== undefined ? (data.cost_per_unit || 0) : (keep ? (keep.cost_per_unit || 0) : 0);
      // is_liquor omitted would write 0 — drops the item out of the excise register.
      const updLiquor = data.is_liquor !== undefined ? (data.is_liquor ? 1 : 0) : (keep ? (keep.is_liquor || 0) : 0);
      const updCommType = data.commission_type !== undefined ? (data.commission_type || 'fixed') : (keep ? (keep.commission_type || 'fixed') : 'fixed');
      const updCommVal = data.commission_value !== undefined ? (data.commission_value || 0) : (keep ? (keep.commission_value || 0) : 0);
      const updExcise = data.excise_class !== undefined ? (data.excise_class || null) : (keep ? keep.excise_class : null);
      const updOrigin = data.origin !== undefined ? (data.origin || null) : (keep ? keep.origin : null);
      const updScm = data.scm_item_code !== undefined ? (data.scm_item_code || null) : (keep ? keep.scm_item_code : null);
      const updMrp = data.mrp !== undefined
        ? ((data.mrp !== '' && data.mrp !== null) ? Number(data.mrp) : null)
        : (keep ? keep.mrp : null);

      // Selling-price fields are owner-only — mrp feeds MRP/wholesale billing
      // and commission_* are payout rates. Cost price + stock stay open for
      // the manager's stock-edit flow. Only real changes are denied.
      const mrpChanged = (updMrp != null ? Number(updMrp) : null) !== (keep?.mrp != null ? Number(keep.mrp) : null);
      const commChanged = updCommType !== (keep?.commission_type || 'fixed') || Number(updCommVal) !== Number(keep?.commission_value || 0);
      if (mrpChanged || commChanged) {
        const eff = actorPerm('menu.price');
        if (eff === 0) {
          return { success: false, code: 'FORBIDDEN', error: 'Price change not permitted for this user' };
        }
        if (eff === 2) {
          return { success: false, code: 'PIN_REQUIRED', error: 'Owner approval required for this action' };
        }
      }

      const stmt = db.prepare(`
        UPDATE inventory_items SET name=?, category=?, unit=?, min_stock_level=?,
          cost_per_unit=?, is_liquor=?, bottle_size_ml=?, commission_type=?, commission_value=?,
          excise_class=?, origin=?, scm_item_code=?, mrp=?, counter_par=?, counter_auto=?, store_par=?,
          display_name=?, case_size=?, purchase_unit=?, consumption_unit=?, conversion_qty=?,
          store_stock=?, counter_stock=?, current_stock=?${hasPrefSupCol ? ', preferred_supplier_id=?' : ''}${hasParentCols ? ', is_parent_brand=?, parent_item_id=?, pour_priority=?' : ''},
          updated_at=datetime('now','localtime')
        WHERE id=?
      `);
      stmt.run([updName, updCategory, updUnit, updMin,
             updCost, updLiquor, bottleSize,
             updCommType, updCommVal,
             updExcise, updOrigin, updScm,
             updMrp,
             counterPar, counterAuto, storePar, displayName,
             packVals.case_size, packVals.purchase_unit, packVals.consumption_unit, packVals.conversion_qty,
             storeStock || 0, counterStock || 0, finalCurrentStock]
             .concat(hasPrefSupCol ? [prefSup] : [])
             .concat(hasParentCols ? [shell ? 1 : 0, parentId, pourPriority] : [])
             .concat([id]));
      stmt.free();
      // MRP effective-date trail — VAT resolves MRP as-of the bill date.
      // Number-vs-Number compare; NULL↔0 is a real change for the audit.
      try {
        const oldMrp = keep && keep.mrp != null ? Number(keep.mrp) : null;
        const newMrp = updMrp != null ? Number(updMrp) : null;
        if (oldMrp !== newMrp && hasColumn(db, 'mrp_history', 'mrp')) {
          const h = db.prepare("INSERT INTO mrp_history (inventory_item_id, mrp, recorded_at, source) VALUES (?, ?, datetime('now','localtime'), 'edit')");
          h.run([id, newMrp]);
          h.free();
        }
      } catch (_) { /* audit insert must never fail the update */ }
      // Cost effective-date trail — margin/valuation reports resolve cost
      // as-of the sale date. Same pattern as the MRP trail above.
      try {
        const oldCost = keep && keep.cost_per_unit != null ? Number(keep.cost_per_unit) : null;
        const newCost = updCost != null ? Number(updCost) : null;
        if (oldCost !== newCost && hasColumn(db, 'cost_history', 'cost_per_unit')) {
          const hc = db.prepare("INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source) VALUES (?, ?, datetime('now','localtime'), 'edit')");
          hc.run([id, newCost]);
          hc.free();
        }
      } catch (_) { /* audit insert must never fail the update */ }
      if (data.current_stock !== undefined && !shell) seedOpeningPour(db, id, data.created_by);
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  handleWrite('inventory:delete', (_, id, pin) => {
    const deny = deniedFor('inventory:delete');
    if (deny) return deny;
    const db = getDb();
    try {
      const gate = requireTxnPin(db, pin, 'item_delete');
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      // A brand shell can't be deleted while sub-brands still point at it.
      if (invHasParentCols(db)) {
        const kids = one(db, 'SELECT COUNT(*) AS c FROM inventory_items WHERE parent_item_id = ?', [id]);
        if (kids && Number(kids.c) > 0) {
          return { success: false, error: 'This brand has sub-brands — unlink or delete them first' };
        }
      }
      // No stock may vanish without a movement — excise replay depends on it.
      const it = one(db, 'SELECT name, current_stock FROM inventory_items WHERE id = ?', [id]);
      if (!it) return { success: false, error: 'Item not found' };
      if (Number(it.current_stock) > 0) {
        return { success: false, error: `"${it.name}" still has ${it.current_stock} in stock — zero it before deleting` };
      }
      // Linked menu rows are auto-unlinked so delete works in one click —
      // leaving the FK would orphan the menu row into 'Invalid inventory item ID'
      // errors on its next update. Recipes pointing at the item are dropped too.
      let unlinked = 0;
      const links = one(db, 'SELECT COUNT(*) AS c FROM menu_items WHERE inventory_item_id = ?', [id]);
      if (links && Number(links.c) > 0) {
        const u = db.prepare('UPDATE menu_items SET inventory_item_id = NULL WHERE inventory_item_id = ?');
        u.run([id]); u.free();
        unlinked = Number(links.c);
      }
      const ri = one(db, 'SELECT COUNT(*) AS c FROM recipe_ingredients WHERE inventory_item_id = ?', [id]);
      if (ri && Number(ri.c) > 0) {
        const d = db.prepare('DELETE FROM recipe_ingredients WHERE inventory_item_id = ?');
        d.run([id]); d.free();
      }
      const stmt = db.prepare('DELETE FROM inventory_items WHERE id=?');
      stmt.run([id]);
      stmt.free();
      writeAudit(db, {
        actorId: gate.owner.id, actorName: gate.owner.name,
        action: 'item_delete', entityType: 'inventory_item', entityId: id,
        entityLabel: it.name,
      });
      saveDb();
      invalidateStockPools();
      return { success: true, unlinked };
    } catch (e) { return { success: false, error: e.message }; }
  });

  handleWrite('inventory:adjust', (_, data, pin = null) => {
    const deny = permGate('inventory:adjust', pin);
    if (deny) return deny;
    const db = getDb();
    const { inventory_item_id, movement_type, quantity, notes, created_by, reason } = data;
    try {
      if (isShell(db, inventory_item_id)) {
        return { success: false, error: 'Brand items hold no stock — adjust a sub-brand instead' };
      }
      const qty = Number(quantity);
      if (!['in', 'out', 'adjustment'].includes(movement_type)) {
        return { success: false, error: `Unknown movement type: ${movement_type}` };
      }
      if (!Number.isFinite(qty) || (movement_type !== 'adjustment' && qty <= 0)) {
        return { success: false, error: 'Quantity must be a positive number' };
      }

      // Atomic — movement, stock, purchase record and opening-pour seed
      // commit together or not at all. A movement that does not equal the
      // real stock delta permanently corrupts the excise replay.
      db.run('BEGIN');
      db._inTx = true; // nested _inTransaction callers join this tx
      try {
        // 'out' must not exceed what exists — the movement records the
        // FULL quantity, so clamping stock while logging more would drift
        // the movement ledger from the shelf. Refuse instead.
        if (movement_type === 'out') {
          const chk = db.prepare(
            'SELECT counter_stock, store_stock FROM inventory_items WHERE id = ?'
          );
          chk.bind([inventory_item_id]);
          const hasRow = chk.step();
          const item = hasRow ? chk.getAsObject() : null;
          chk.free();
          if (!item) throw new Error('Item not found');
          const available = Math.max(0, Number(item.counter_stock) || 0)
                          + Math.max(0, Number(item.store_stock) || 0);
          if (qty > available + 1e-9) {
            throw new Error(`Only ${available} in stock — cannot remove ${qty}`);
          }
        }

        const moveStmt = db.prepare(`
          INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, notes, created_by, reason)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        moveStmt.run([inventory_item_id, movement_type, qty, data.reference_type || null, notes || '', created_by, reason || null]);
        moveStmt.free();

        if (movement_type === 'in') {
          const updateStmt = db.prepare(`
            UPDATE inventory_items
            SET current_stock = current_stock + ?,
                store_stock = store_stock + ?,
                updated_at = datetime('now','localtime')
            WHERE id = ?
          `);
          updateStmt.run([qty, qty, inventory_item_id]);
          updateStmt.free();

          // Quick TP add carries an optional TP number — give it a minimal
          // confirmed purchase record so it appears in Purchase History and
          // the TP reference is on file. Stock was already posted above; the
          // purchase row is a receipt record only, never re-posted.
          if (data.tp_no && reason === 'manual_tp_in') {
            try {
              const it = db.prepare('SELECT name, unit FROM inventory_items WHERE id = ?');
              it.bind([inventory_item_id]); it.step();
              const itRow = it.getAsObject(); it.free();
              const p = db.prepare(`
                INSERT INTO purchases (supplier_id, invoice_number, tp_number, invoice_date, status, notes, created_by)
                VALUES (NULL, '', ?, date('now','localtime'), 'confirmed', 'Quick stock add — Bar Stock', ?)
              `);
              p.run([String(data.tp_no).trim(), created_by]); p.free();
              const lid = db.prepare('SELECT last_insert_rowid() AS id'); lid.step();
              const pid = lid.getAsObject().id; lid.free();
              const pi = db.prepare(`
                INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, total_amount, tp_no)
                VALUES (?, ?, ?, ?, ?, 0, 0, ?)
              `);
              pi.run([pid, inventory_item_id, itRow.name || '', qty, itRow.unit || 'bottles', String(data.tp_no).trim()]);
              pi.free();
            } catch (pe) { console.error('quick-add purchase record failed:', pe.message); }
          }
        } else if (movement_type === 'out') {
          const itemStmt = db.prepare(
            'SELECT counter_stock, store_stock FROM inventory_items WHERE id = ?'
          );
          itemStmt.bind([inventory_item_id]);
          itemStmt.step();
          const item = itemStmt.getAsObject();
          itemStmt.free();

          // Coverage was verified above — this split always sums to qty.
          const fromCounter = Math.min(Math.max(0, Number(item.counter_stock) || 0), qty);
          const fromStore = qty - fromCounter;

          const updateStmt = db.prepare(`
            UPDATE inventory_items
            SET current_stock = current_stock - ?,
                counter_stock = counter_stock - ?,
                store_stock = store_stock - ?,
                updated_at = datetime('now','localtime')
            WHERE id = ?
          `);
          updateStmt.run([qty, fromCounter, fromStore, inventory_item_id]);
          updateStmt.free();
        } else if (movement_type === 'adjustment') {
          // adjustment — set absolute values
          // If store_stock and counter_stock are provided separately, use them
          // Otherwise, set both store and counter to the quantity
          const newStore = data.store_stock !== undefined ? data.store_stock : qty;
          const newCounter = data.counter_stock !== undefined ? data.counter_stock : 0;
          const newCurrent = newStore + newCounter;

          const updateStmt = db.prepare(`
            UPDATE inventory_items
            SET current_stock = ?,
                store_stock = ?,
                counter_stock = ?,
                updated_at = datetime('now','localtime')
            WHERE id = ?
          `);
          updateStmt.run([newCurrent, newStore, newCounter, inventory_item_id]);
          updateStmt.free();
        }
        seedOpeningPour(db, inventory_item_id, created_by);
        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Absolute stock set — used by linked-item stock editors (e.g. MenuItems).
  // Entered value is TOTAL stock; counter is preserved, store gets the rest.
  handleWrite('inventory:setStock', (_, data, pin = null) => {
    const deny = permGate('inventory:setStock', pin);
    if (deny) return deny;
    const db = getDb();
    const { inventory_item_id, total_stock, notes, created_by } = data;
    const total = Number(total_stock);
    if (!Number.isFinite(total) || total < 0) {
      return { success: false, error: 'Invalid stock quantity' };
    }
    try {
      db.run('BEGIN');
      const item = one(db, `SELECT counter_stock, store_stock, name${invHasParentCols(db) ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`, [inventory_item_id]);
      if (!item) {
        db.run('ROLLBACK');
        return { success: false, error: 'Item not found' };
      }
      if (invHasParentCols(db) && Number(item.is_parent_brand)) {
        db.run('ROLLBACK');
        return { success: false, error: 'Brand items hold no stock — set stock on a sub-brand instead' };
      }
      const counter = Number(item.counter_stock) || 0;
      const store = Math.max(0, total - counter);
      const updateStmt = db.prepare(`
        UPDATE inventory_items
        SET store_stock = ?, current_stock = ?, updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      updateStmt.run([store, store + counter, inventory_item_id]);
      updateStmt.free();

      // data.pool='ntp' marks the set as exempt/direct stock — the excise
      // pool replay assigns the set quantity to the exempt pool (absolute).
      const poolReason = data.pool === 'ntp' ? 'stock_set_ntp' : 'stock_set';
      const moveStmt = db.prepare(`
        INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at)
        VALUES (?, 'adjustment', ?, 'adjustment', ?, ?, ?, datetime('now','localtime'))
      `);
      moveStmt.run([inventory_item_id, total, poolReason, notes || `Stock set to ${total}`, created_by || null]);
      moveStmt.free();

      seedOpeningPour(db, inventory_item_id, created_by);
      db.run('COMMIT');
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  // Bulk absolute stock set — Opening Stock import. Same semantics as
  // inventory:setStock per row (counter preserved, store gets the rest),
  // one transaction for the whole batch, movements tagged 'opening_stock'
  // so seeding is distinguishable from later 'stock_set' corrections.
  // rows: [{ inventory_item_id, total_stock, name?, place?: 'store'|'counter' }]
  // place:'counter' — the count is the counter's opening stock (bar seed):
  // counter_stock takes the total, store gets 0, and a real issue_to_counter
  // movement carries the delta so the daily register replays it honestly
  // (c_in on seed day, c_open == prior close, no ~est flag). Default 'store'
  // keeps the historic behavior (kitchen rows never place at counter).
  handleWrite('inventory:setStockBulk', (_, rows, userId, pin = null) => {
    const deny = permGate('inventory:setStockBulk', pin);
    if (deny) return deny;
    const db = getDb();
    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false, error: 'No rows' };
    }
    try {
      let applied = 0;
      const errors = [];
      // Schema guard — counter_stock exists on every shipped schema, but the
      // else-branch below keeps a single-bucket path for legacy files.
      const hasCounter = hasColumn(db, 'inventory_items', 'counter_stock');
      db.run('BEGIN');
      const itemStmt = db.prepare(`SELECT counter_stock, name${invHasParentCols(db) ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`);
      const updateStmt = db.prepare(`
        UPDATE inventory_items
        SET counter_stock = ?, store_stock = ?, current_stock = ?, updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      const moveStmt = db.prepare(`
        INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at)
        VALUES (?, 'adjustment', ?, 'opening', ?, ?, ?, datetime('now','localtime'))
      `);
      // Counter-placement pull — same movement_type a real godown→counter
      // issue writes, but tagged 'opening' so the seed is attributable in
      // History. bucketAt replays it backward, so pre-seed days keep the
      // prior counter level and the seed day shows it as →Ctr.
      const xferStmt = db.prepare(`
        INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at)
        VALUES (?, 'issue_to_counter', ?, 'opening', 'opening_stock', ?, ?, datetime('now','localtime'))
      `);
      for (const row of rows) {
        const total = Number(row.total_stock);
        const label = row.name || `#${row.inventory_item_id}`;
        if (!Number.isFinite(total) || total < 0) {
          errors.push({ name: label, error: 'Invalid quantity' });
          continue;
        }
        itemStmt.bind([row.inventory_item_id]);
        const item = itemStmt.step() ? itemStmt.getAsObject() : null;
        itemStmt.reset();
        if (!item) { errors.push({ name: label, error: 'Item not found' }); continue; }
        if (Number(item.is_parent_brand)) { errors.push({ name: label, error: 'Brand item — set stock on a sub-brand' }); continue; }
        const priorCounter = Number(item.counter_stock) || 0;
        const toCounter = hasCounter && row.place === 'counter';
        // Absolute set: counter mode puts the whole count on the counter
        // (store 0); store mode preserves the counter and stores the rest.
        const counter = toCounter ? total : priorCounter;
        const store = toCounter ? 0 : Math.max(0, total - priorCounter);
        if (hasCounter) updateStmt.run([counter, store, store + counter, row.inventory_item_id]);
        else updateStmt.run([store, store + priorCounter, row.inventory_item_id]);
        // Pool split — the physical set is always 'opening_stock' (pool=0 in
        // the excise replay); when part of the row is direct/NTP stock a
        // second marker movement assigns that portion to the exempt pool.
        // The marker MUST come after the set — assignments are absolute, so
        // the last write wins. ntp_qty carries the NTP portion (bottles +
        // open-ml fraction); legacy pool:'ntp' callers map to ntp_qty=total.
        const ntpQty = row.ntp_qty != null
          ? Math.min(total, Math.max(0, Number(row.ntp_qty) || 0))
          : (row.pool === 'ntp' ? total : 0);
        moveStmt.run([row.inventory_item_id, total, 'opening_stock', `Opening stock set to ${total}`, userId || null]);
        if (ntpQty > 0) {
          moveStmt.run([row.inventory_item_id, ntpQty, 'opening_stock_ntp', `NTP portion ${ntpQty} of ${total}`, userId || null]);
        }
        if (toCounter) {
          // Movement carries only the counter DELTA (prior counter stays the
          // baseline) so the register's counter book shows c_open = prior
          // count → c_in = seeded pull → c_close = count. Shrinkage needs
          // no transfer — the absolute adjustment already records it.
          const delta = total - priorCounter;
          if (delta > 0) {
            xferStmt.run([row.inventory_item_id, delta, `Opening placed at counter (+${delta} of ${total})`, userId || null]);
          }
        }
        seedOpeningPour(db, row.inventory_item_id, userId);
        applied++;
      }
      itemStmt.free(); updateStmt.free(); moveStmt.free(); xferStmt.free();
      db.run('COMMIT');
      saveDb();
      invalidateStockPools();
      return { success: true, applied, skipped: rows.length - applied - errors.length, errors };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  // Bulk zero — sets current/store/counter stock to 0 for every item in the
  // scope ('bar' = liquor, 'kitchen' = non-liquor). One adjustment movement
  // per affected item keeps the audit trail; excise treats these as
  // 'adjustment' kind (excluded from opening math — closing derives from
  // live current_stock, so registers stay consistent).
  handleWrite('inventory:zeroAll', (_, scope, userId, pin, target) => {
    const deny = deniedFor('inventory:zeroAll');
    if (deny) return deny;
    const db = getDb();
    const isLiquor = scope === 'bar' ? 1 : 0;
    try {
      const gate = requireTxnPin(db, pin, 'stock_zero');
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };

      // Scoped zero — target selects WHICH items inside the scope.
      //   {kind:'all'}                        → whole scope (default/legacy)
      //   {kind:'category', category:'IMFL'}  → one free-text category
      //   {kind:'items', ids:[...]}           → explicit SKU picks
      const kind = target?.kind || 'all';
      let where = 'is_liquor = ? AND (current_stock <> 0 OR store_stock <> 0 OR counter_stock <> 0)';
      const params = [isLiquor];
      let scopeLabel = scope === 'bar' ? 'Bar stock' : 'Kitchen stock';
      if (kind === 'category') {
        const cat = String(target.category || '').trim();
        if (!cat) return { success: false, error: 'No category selected' };
        where += ' AND category = ?';
        params.push(cat);
        scopeLabel = `${scopeLabel} · ${cat}`;
      } else if (kind === 'items') {
        const ids = (Array.isArray(target.ids) ? target.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0);
        if (!ids.length) return { success: false, error: 'No items selected' };
        where += ` AND id IN (${ids.map(() => '?').join(',')})`;
        params.push(...ids);
        scopeLabel = `${scopeLabel} · ${ids.length} picked`;
      } else if (kind !== 'all') {
        return { success: false, error: 'Bad zero scope' };
      }

      const items = [];
      const stmt = db.prepare(
        `SELECT id, name, store_stock, counter_stock FROM inventory_items WHERE ${where}`
      );
      stmt.bind(params);
      while (stmt.step()) items.push(stmt.getAsObject());
      stmt.free();

      db.run('BEGIN');
      try {
        const moveStmt = db.prepare(
          `INSERT INTO stock_movements (inventory_item_id, movement_type, reference_type, quantity, reason, notes, created_by, created_at)
           VALUES (?, 'adjustment', 'adjustment', ?, 'stock_zero_reset', ?, ?, datetime('now','localtime'))`
        );
        const zeroStmt = db.prepare(
          "UPDATE inventory_items SET current_stock=0, store_stock=0, counter_stock=0, updated_at=datetime('now','localtime') WHERE id=?"
        );
        for (const it of items) {
          const cleared = Math.abs((Number(it.store_stock) || 0) + (Number(it.counter_stock) || 0));
          moveStmt.run([it.id, cleared, `Zero All Stock — was store=${it.store_stock}, counter=${it.counter_stock}`, userId || gate.owner.id]);
          zeroStmt.run([it.id]);
        }
        moveStmt.free();
        zeroStmt.free();
        db.run('COMMIT');
      } catch (inner) {
        try { db.run('ROLLBACK'); } catch (_) {}
        throw inner;
      }
      writeAudit(db, {
        actorId: gate.owner.id, actorName: gate.owner.name,
        action: 'stock_zero', entityType: 'inventory', entityId: null,
        entityLabel: scopeLabel,
        detail: `${items.length} item(s) zeroed`,
      });
      saveDb();
      invalidateStockPools();
      return { success: true, count: items.length, scopeLabel };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inventory:getMovements', (_, itemId, limit, startDate = null, endDate = null) => {
    const db = getDb();
    // itemId=null → recent movements across ALL items (reports use this);
    // a real id → per-item audit log (unchanged behaviour).
    // Optional [startDate, endDate] scopes created_at — reports pass their
    // range so the panel isn't stuck behind the raw row cap.
    const allItems = itemId == null || itemId === '';
    const ranged = Boolean(startDate && endDate);
    const conds = [];
    const params = [];
    if (!allItems) { conds.push('sm.inventory_item_id=?'); params.push(itemId); }
    if (ranged) { conds.push('date(sm.created_at) BETWEEN date(?) AND date(?)'); params.push(startDate, endDate); }
    const stmt = db.prepare(`
      SELECT sm.*, u.name as created_by_name, ii.name as item_name
      FROM stock_movements sm
      LEFT JOIN users u ON sm.created_by=u.id
      LEFT JOIN inventory_items ii ON sm.inventory_item_id=ii.id
      ${conds.length ? 'WHERE ' + conds.join(' AND ') : ''}
      ORDER BY sm.created_at DESC
      LIMIT ?
    `);
    params.push(limit || (allItems ? 500 : 50));
    stmt.bind(params);
    let movements = [];
    while (stmt.step()) {
      movements.push(stmt.getAsObject());
    }
    stmt.free();
    // Alt register hidden: its sale movements vanish from the log entirely.
    // (Filtered post-query — a subquery join on bills keeps it simple.)
    if (!altVisible(db)) {
      movements = movements.filter(m => String(m.reason || '').toLowerCase() !== ALT_REASON);
    }
    // Hidden mode: pool-priority markers read as ordinary adjustments.
    if (nonTpHidden(db)) {
      for (const m of movements) {
        if (m.reason && NTP_REASON_REDACT.has(String(m.reason).toLowerCase())) {
          m.reason = 'stock adjustment';
        }
      }
    }
    return movements;
  });

  // Per-item billed quantity for today, in ml — pegs contribute qty × peg
  // ml, sealed rows qty × bottle ml (same formula the margin report uses),
  // net of line returns. The stock screens divide by bottle_size_ml.
  ipcMain.handle('inventory:soldToday', () => {
    const db = getDb();
    try {
      const today = new Date().toLocaleDateString('en-CA'); // local — UTC reads yesterday pre-05:30 IST
      const hasRet = hasColumn(db, 'bill_items', 'returned_quantity');
      const stmt = db.prepare(`
        SELECT bi.inventory_item_id AS iid,
               SUM((bi.quantity - ${hasRet ? 'COALESCE(bi.returned_quantity,0)' : '0'})
                   * COALESCE(NULLIF(bi.peg_size_ml, 0), ii.bottle_size_ml, 0)) AS ml
        FROM bill_items bi
        JOIN bills b ON b.id = bi.bill_id
        LEFT JOIN inventory_items ii ON ii.id = bi.inventory_item_id
        WHERE bi.inventory_item_id IS NOT NULL
          AND date(b.paid_at) = date(?) AND COALESCE(b.is_voided,0) = 0
          ${visClause(db, 'bills', 'b')}
        GROUP BY bi.inventory_item_id
      `);
      stmt.bind([today]);
      const out = {};
      while (stmt.step()) {
        const r = stmt.getAsObject();
        out[r.iid] = Number(r.ml) || 0;
      }
      stmt.free();
      return out;
    } catch (e) {
      console.error('inventory:soldToday error:', e.message);
      return {};
    }
  });

  ipcMain.handle('inventory:getLowStockCount', () => {
    const db = getDb();
    // Brand shells read 0 <= 0 — excluded so they don't inflate the badge.
    const shellFilter = invHasParentCols(db) ? ' AND is_parent_brand = 0' : '';
    const stmt = db.prepare(`SELECT COUNT(*) as count FROM inventory_items WHERE current_stock <= min_stock_level${shellFilter}`);
    stmt.step();
    const r = stmt.getAsObject();
    stmt.free();
    return r?.count || 0;
  });

  ipcMain.handle('inventory:getCategories', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT DISTINCT category FROM inventory_items ORDER BY category');
    const categories = [];
    while (stmt.step()) {
      categories.push(stmt.getAsObject().category);
    }
    stmt.free();
    return categories;
  });

  handleWrite('inventory:issueToCounter', (_, data, pin = null) => {
    const deny = permGate('inventory:issueToCounter', pin);
    if (deny) return deny;
    const db = getDb();
    const { inventory_item_id, quantity, notes, created_by } = data;

    if (!quantity || quantity <= 0) {
      return { success: false, error: 'Invalid quantity' };
    }

    try {
      db.run('BEGIN');

      // Check store stock is sufficient
      const itemStmt = db.prepare(`SELECT store_stock, name${invHasParentCols(db) ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`);
      itemStmt.bind([inventory_item_id]);
      itemStmt.step();
      const item = itemStmt.getAsObject();
      itemStmt.free();

      if (!item || !item.name) {
        db.run('ROLLBACK');
        return { success: false, error: 'Item not found' };
      }
      if (invHasParentCols(db) && Number(item.is_parent_brand)) {
        db.run('ROLLBACK');
        return { success: false, error: 'Brand items hold no stock — issue to a sub-brand instead' };
      }

      if (item.store_stock < quantity) {
        db.run('ROLLBACK');
        return {
          success: false,
          error: `Insufficient store stock for ${item.name}. ` +
            `Available: ${Number(item.store_stock).toFixed(2)} bottles, ` +
            `Requested: ${quantity} bottles`
        };
      }

      // Move from store to counter
      // Note: current_stock does NOT change — it's store_stock + counter_stock (total)
      const updateStmt = db.prepare(`
        UPDATE inventory_items
        SET store_stock = store_stock - ?,
            counter_stock = counter_stock + ?,
            updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      updateStmt.run([quantity, quantity, inventory_item_id]);
      updateStmt.free();

      // Record movement
      const moveStmt = db.prepare(`
        INSERT INTO stock_movements
          (inventory_item_id, movement_type, quantity,
           reference_type, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      moveStmt.run([inventory_item_id, 'issue_to_counter', quantity, 'manual', notes || 'Issued to bar counter', created_by]);
      moveStmt.free();

      db.run('COMMIT');
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) {
      db.run('ROLLBACK');
      return { success: false, error: e.message };
    }
  });

  handleWrite('inventory:returnToStore', (_, data, pin = null) => {
    const deny = permGate('inventory:returnToStore', pin);
    if (deny) return deny;
    const db = getDb();
    const { inventory_item_id, quantity, notes, created_by } = data;

    if (!quantity || quantity <= 0) {
      return { success: false, error: 'Invalid quantity' };
    }

    try {
      db.run('BEGIN');

      const itemStmt = db.prepare(`SELECT counter_stock, name${invHasParentCols(db) ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`);
      itemStmt.bind([inventory_item_id]);
      itemStmt.step();
      const item = itemStmt.getAsObject();
      itemStmt.free();

      if (!item || !item.name) {
        db.run('ROLLBACK');
        return { success: false, error: 'Item not found' };
      }
      if (invHasParentCols(db) && Number(item.is_parent_brand)) {
        db.run('ROLLBACK');
        return { success: false, error: 'Brand items hold no stock — return on a sub-brand instead' };
      }

      if (item.counter_stock < quantity) {
        db.run('ROLLBACK');
        return {
          success: false,
          error: `Insufficient counter stock for ${item.name}. ` +
            `Available: ${Number(item.counter_stock).toFixed(2)} bottles, ` +
            `Requested: ${quantity} bottles`
        };
      }

      const updateStmt = db.prepare(`
        UPDATE inventory_items
        SET counter_stock = counter_stock - ?,
            store_stock = store_stock + ?,
            updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      updateStmt.run([quantity, quantity, inventory_item_id]);
      updateStmt.free();

      const moveStmt = db.prepare(`
        INSERT INTO stock_movements
          (inventory_item_id, movement_type, quantity,
           reference_type, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      moveStmt.run([inventory_item_id, 'return_to_store', quantity, 'manual', notes || 'Returned to store', created_by]);
      moveStmt.free();

      db.run('COMMIT');
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) {
      db.run('ROLLBACK');
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('inventory:getLowCounterStockCount', () => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT COUNT(*) as count
        FROM inventory_items
        WHERE is_liquor = 1
          AND counter_stock <= min_stock_level
          ${invHasParentCols(db) ? 'AND is_parent_brand = 0' : ''}
      `);
      stmt.step();
      const r = stmt.getAsObject();
      stmt.free();
      return r?.count || 0;
    } catch (e) {
      return 0;
    }
  });

  // Bulk "issue to counter". Two modes:
  //  - payload = number (legacy callers): full-par sweep — every liquor item
  //    whose counter sits below its counter_par gets whole bottles from store
  //    (ceil of the shortfall, capped by floor(store_stock)).
  //  - payload = { items: [{id, qty}], userId }: selection mode — the Load
  //    Counter modal sends ONLY its checked rows at the operator-typed Need,
  //    so unticked rows never move and edited quantities are honored. Each
  //    row is capped at floor(store_stock) the same way.
  // One transaction; store-empty items are skipped and reported.
  handleWrite('inventory:issueAllToPar', (_, payload, pin = null) => {
    const deny = permGate('inventory:issueAllToPar', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      const selection = Array.isArray(payload?.items) ? payload.items : null;
      const userId = selection ? payload.userId : payload;
      const rows = selection
        ? all(db, `
            SELECT id, name, store_stock, counter_stock, counter_par
            FROM inventory_items
            WHERE is_liquor = 1 ${invHasParentCols(db) ? 'AND is_parent_brand = 0' : ''}
          `).filter(r => selection.some(s => Number(s.id) === Number(r.id) && Number(s.qty) > 0))
        : all(db, `
            SELECT id, name, store_stock, counter_stock, counter_par
            FROM inventory_items
            WHERE is_liquor = 1 AND counter_par IS NOT NULL AND counter_par > 0
              AND counter_stock < counter_par
              ${invHasParentCols(db) ? 'AND is_parent_brand = 0' : ''}
            ORDER BY name
          `);
      const qtyFor = selection
        ? (it) => Number(selection.find(s => Number(s.id) === Number(it.id))?.qty) || 0
        : (it) => Math.ceil(Number(it.counter_par) - Number(it.counter_stock));
      const issued = [], skipped = [];
      db.run('BEGIN');
      try {
        for (const it of rows) {
          const need = qtyFor(it);
          const avail = Math.floor(Number(it.store_stock));
          const qty = Math.min(need, avail);
          if (qty <= 0) { skipped.push({ id: it.id, name: it.name, reason: 'store empty' }); continue; }
          db.run(`
            UPDATE inventory_items
            SET store_stock = store_stock - ?, counter_stock = counter_stock + ?,
                current_stock = store_stock + counter_stock, updated_at = datetime('now','localtime')
            WHERE id = ?`, [qty, qty, it.id]);
          const m = db.prepare(`
            INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, notes, created_by, created_at)
            VALUES (?, 'issue_to_counter', ?, 'manual', ?, ?, datetime('now','localtime'))
          `);
          const note = selection ? 'Issued to counter (load list)' : `Issued to par (${it.counter_par})`;
          m.run([it.id, qty, note, userId || null]);
          m.free();
          issued.push({ id: it.id, name: it.name, qty });
        }
        db.run('COMMIT');
        saveDb();
        invalidateStockPools();
        return { success: true, issued, skipped };
      } catch (e) {
        db.run('ROLLBACK');
        return { success: false, error: e.message };
      }
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Lightweight par setter — only counter_par + counter_auto. The issue
  // modal's inline control can't use inventory:update (full payload).
  handleWrite('inventory:setCounterPar', (_, itemId, counterPar, counterAuto, pin = null) => {
    const deny = permGate('inventory:setCounterPar', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      if (isShell(db, itemId)) {
        return { success: false, error: 'Par levels live on sub-brands, not the brand' };
      }
      const par = (counterPar === '' || counterPar === null || counterPar === undefined) ? null : Number(counterPar);
      db.run(
        "UPDATE inventory_items SET counter_par = ?, counter_auto = ?, updated_at = datetime('now','localtime') WHERE id = ?",
        [par, counterAuto ? 1 : 0, itemId]
      );
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inventory:getCounterStatus', () => {
    const db = getDb();
    try {
      return all(db, `
        SELECT id, name, display_name, category,
          store_stock, counter_stock,
          current_stock, min_stock_level,
          bottle_size_ml, unit,
          counter_par, counter_auto
        FROM inventory_items
        WHERE is_liquor = 1
          ${invHasParentCols(db) ? 'AND is_parent_brand = 0' : ''}
        ORDER BY category, name
      `);
    } catch (e) {
      return [];
    }
  });

  // Per-brand TP / non-TP (excise-exempt) stock split — same math as the
  // excise register, so the bar stock screen and the register can never
  // disagree about which pool a bottle sits in.
  ipcMain.handle('inventory:getStockPools', () => {
    const db = getDb();
    try {
      // Pools are returned even in hidden mode — BarStock needs the NTP
      // quantity to subtract it from displayed totals. The hide flag stays
      // a renderer-side presentation gate, not a data boundary.
      return getStockPools(db);
    } catch (e) {
      console.error('inventory:getStockPools error:', e.message);
      return [];
    }
  });

  // Switch which pool sales consume first for a brand. Writes a zero-qty
  // marker movement ('adjustment', reason pool_tp_first/pool_ntp_first) —
  // the excise pool replay reads it in place, so the new order applies to
  // sales from this timestamp on and never rewrites earlier days.
  handleWrite('inventory:setPoolPriority', (_, itemId, mode, userId) => {
    const deny = deniedFor('inventory:setPoolPriority');
    if (deny) return deny;
    const db = getDb();
    if (!['tp', 'ntp'].includes(mode)) {
      return { success: false, error: 'mode must be tp or ntp' };
    }
    try {
      const item = one(db, 'SELECT id, name FROM inventory_items WHERE id = ?', [itemId]);
      if (!item) return { success: false, error: 'Item not found' };
      if (isShell(db, itemId)) {
        return { success: false, error: 'Pool order lives on each sub-brand, not the brand' };
      }
      const reason = mode === 'tp' ? 'pool_tp_first' : 'pool_ntp_first';
      const stmt = db.prepare(`
        INSERT INTO stock_movements
          (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at)
        VALUES (?, 'adjustment', 0, 'adjustment', ?, ?, ?, datetime('now','localtime'))
      `);
      stmt.run([itemId, reason,
        `Sell order: ${mode === 'tp' ? 'TP' : 'non-TP'} stock first`, userId || null]);
      stmt.free();
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Re-tag on-hand stock between pools — 'ntp' moves qty TP→non-TP, 'tp'
  // moves it back. Writes ONE zero-physical adjustment movement
  // (reason mark_ntp/mark_tp); the excise pool replay shifts the exempt
  // balance in place. Physical stock is untouched — the pool is
  // location-neutral, so this is the only honest "issue to NTP" the
  // ledger supports.
  handleWrite('inventory:markPool', (_, data, pin = null) => {
    const deny = permGate('inventory:markPool', pin);
    if (deny) return deny;
    const db = getDb();
    const { inventory_item_id, quantity, direction, notes, created_by } = data || {};
    const dir = String(direction || '').toLowerCase();
    const qty = Number(quantity);
    if (!['ntp', 'tp'].includes(dir)) {
      return { success: false, error: "direction must be 'ntp' or 'tp'" };
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      return { success: false, error: 'Quantity must be a positive number' };
    }
    try {
      if (isShell(db, inventory_item_id)) {
        return { success: false, error: 'Pool marks live on each sub-brand, not the brand' };
      }
      const item = one(db, 'SELECT id, name FROM inventory_items WHERE id = ?', [inventory_item_id]);
      if (!item) return { success: false, error: 'Item not found' };
      // Clamp against the CURRENT pool — marking more TP than exists would
      // inflate the exempt balance past physical stock.
      const pool = (getStockPools(db) || []).find(p => Number(p.inventory_item_id) === Number(inventory_item_id));
      const ntp = Number(pool?.non_tp) || 0;
      const tp = (Number(pool?.physical) || 0) - ntp;
      const avail = dir === 'ntp' ? tp : ntp;
      if (qty > avail + 1e-9) {
        return {
          success: false,
          error: `Only ${Math.max(0, avail).toFixed(2)} bottles can move to ${dir === 'ntp' ? 'non-TP' : 'TP'} for ${item.name}`
        };
      }
      const reason = dir === 'ntp' ? 'mark_ntp' : 'mark_tp';
      const stmt = db.prepare(`
        INSERT INTO stock_movements
          (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at)
        VALUES (?, 'adjustment', ?, 'adjustment', ?, ?, ?, datetime('now','localtime'))
      `);
      stmt.run([inventory_item_id, qty, reason,
        notes || `Marked ${qty} btl as ${dir === 'ntp' ? 'non-TP' : 'TP'}`, created_by || null]);
      stmt.free();
      saveDb();
      invalidateStockPools();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

}

module.exports = { registerInventoryHandlers };

module.exports = { registerInventoryHandlers };
