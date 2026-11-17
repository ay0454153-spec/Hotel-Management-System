// electron/ipc/tax.js — configurable tax profiles
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { deniedFor } = require('../utils/guard');
const { TaxService } = require('../../services/commercial/TaxService');

function registerTaxHandlers() {
  ipcMain.handle('tax:listProfiles', () => {
    const deny = deniedFor('tax:listProfiles');
    if (deny) return deny;
    const db = getDb();
    try {
      const svc = new TaxService(db);
      return svc.listProfiles().map(p => ({ ...p, components: svc.getComponents(p.id) }));
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('tax:createProfile', (_, data) => {
    const deny = deniedFor('tax:createProfile');
    if (deny) return deny;
    const db = getDb();
    try {
      const profile = new TaxService(db).createProfile(data || {});
      saveDb();
      return { success: true, profile };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('tax:updateProfile', (_, id, data) => {
    const deny = deniedFor('tax:updateProfile');
    if (deny) return deny;
    const db = getDb();
    try {
      const profile = new TaxService(db).updateProfile(id, data || {});
      saveDb();
      return { success: true, profile };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('tax:deleteProfile', (_, id) => {
    const deny = deniedFor('tax:deleteProfile');
    if (deny) return deny;
    const db = getDb();
    try {
      const r = new TaxService(db).deleteProfile(id);
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('tax:setCategoryProfile', (_, categoryId, profileId) => {
    const deny = deniedFor('tax:setCategoryProfile');
    if (deny) return deny;
    const db = getDb();
    try {
      const r = new TaxService(db).setCategoryProfile(categoryId, profileId);
      saveDb();
      return r;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Resolve the effective rate for a category (used by POS for live display).
  ipcMain.handle('tax:resolveRate', (_, categoryId, isLiquor) => {
    const db = getDb();
    try {
      const s = (key, dflt) => {
        const r = db.prepare('SELECT value FROM settings WHERE key = ?');
        r.bind([key]); r.step();
        const v = r.getAsObject()?.value; r.free();
        return v !== undefined && v !== null && v !== '' ? Number(v) : dflt;
      };
      return new TaxService(db).resolveRate(categoryId, {
        isLiquor: !!isLiquor,
        foodPct: s('food_gst_percent', 5),
        liquorPct: s('liquor_gst_percent', 28),
      });
    } catch (e) {
      return { percent: 0, profileId: null, source: 'flat', error: e.message };
    }
  });

  // Server-side tax computation for a bill's items — single source of truth
  // for the stored breakdown. items: [{quantity, unit_price, category_id, is_liquor}]
  ipcMain.handle('tax:compute', (_, items, opts) => {
    const db = getDb();
    try {
      const s = (key, dflt) => {
        const r = db.prepare('SELECT value FROM settings WHERE key = ?');
        r.bind([key]); r.step();
        const v = r.getAsObject()?.value; r.free();
        return v !== undefined && v !== null && v !== '' ? Number(v) : dflt;
      };
      return new TaxService(db).compute(items || [], {
        discountAmount: opts?.discountAmount || 0,
        foodPct: s('food_gst_percent', 5),
        liquorPct: s('liquor_gst_percent', 28),
      });
    } catch (e) {
      return { total: 0, food: 0, liquor: 0, breakdown: [], profileId: null, error: e.message };
    }
  });
}

module.exports = { registerTaxHandlers };
