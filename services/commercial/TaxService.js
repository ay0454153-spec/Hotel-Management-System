// services/commercial/TaxService.js
// Configurable tax profiles: a profile is a named total rate composed of
// itemized components (e.g. GST 5% = CGST 2.5% + SGST 2.5%).
// Categories map to a profile via categories.tax_profile_id. Unmapped
// categories fall back to the flat food_gst_percent / liquor_gst_percent
// settings so existing behaviour is preserved.
const { BaseService } = require('./BaseService');

class TaxService extends BaseService {
  constructor(db) {
    super(db);
  }

  listProfiles() {
    return this._all(
      `SELECT id, name, total_percent, is_active, is_default
       FROM tax_profiles ORDER BY is_default DESC, name`
    );
  }

  getComponents(profileId) {
    return this._all(
      'SELECT id, name, percent, sort_order FROM tax_profile_components WHERE profile_id = ? ORDER BY sort_order, id',
      [profileId]
    );
  }

  getProfile(profileId) {
    const p = this._one(
      'SELECT id, name, total_percent, is_active, is_default FROM tax_profiles WHERE id = ?',
      [profileId]
    );
    if (!p) return null;
    return { ...p, components: this.getComponents(p.id) };
  }

  createProfile({ name, total_percent, components = [], is_default = 0 }) {
    if (!name || !String(name).trim()) throw new Error('Profile name required');
    const total = Number(total_percent);
    if (!Number.isFinite(total) || total < 0) throw new Error('Invalid total_percent');
    this._exec(
      'INSERT INTO tax_profiles (name, total_percent, is_default) VALUES (?, ?, ?)',
      [String(name).trim(), total, is_default ? 1 : 0]
    );
    const pid = this._one('SELECT last_insert_rowid() as id').id;
    const ins = this.db.prepare(
      'INSERT INTO tax_profile_components (profile_id, name, percent, sort_order) VALUES (?, ?, ?, ?)'
    );
    components.forEach((c, i) => {
      ins.run([pid, String(c.name || '').trim() || 'Tax', Number(c.percent) || 0, i]);
    });
    ins.free();
    return this.getProfile(pid);
  }

  updateProfile(profileId, { name, total_percent, is_active, components }) {
    const existing = this.getProfile(profileId);
    if (!existing) throw new Error('Profile not found');
    if (name !== undefined) {
      this._exec('UPDATE tax_profiles SET name = ? WHERE id = ?', [String(name).trim(), profileId]);
    }
    if (total_percent !== undefined) {
      this._exec('UPDATE tax_profiles SET total_percent = ? WHERE id = ?', [Number(total_percent) || 0, profileId]);
    }
    if (is_active !== undefined) {
      this._exec('UPDATE tax_profiles SET is_active = ? WHERE id = ?', [is_active ? 1 : 0, profileId]);
    }
    if (Array.isArray(components)) {
      this._exec('DELETE FROM tax_profile_components WHERE profile_id = ?', [profileId]);
      const ins = this.db.prepare(
        'INSERT INTO tax_profile_components (profile_id, name, percent, sort_order) VALUES (?, ?, ?, ?)'
      );
      components.forEach((c, i) => {
        ins.run([profileId, String(c.name || '').trim() || 'Tax', Number(c.percent) || 0, i]);
      });
      ins.free();
    }
    return this.getProfile(profileId);
  }

  deleteProfile(profileId) {
    // Refuse to delete a profile still mapped to a category.
    const mapped = this._one(
      'SELECT COUNT(*) as c FROM categories WHERE tax_profile_id = ?',
      [profileId]
    );
    if ((mapped?.c || 0) > 0) {
      throw new Error('Profile is assigned to categories — unassign first');
    }
    this._exec('DELETE FROM tax_profile_components WHERE profile_id = ?', [profileId]);
    this._exec('DELETE FROM tax_profiles WHERE id = ?', [profileId]);
    return { success: true };
  }

  setCategoryProfile(categoryId, profileId) {
    this._exec('UPDATE categories SET tax_profile_id = ? WHERE id = ?', [profileId || null, categoryId]);
    return { success: true };
  }

  // Resolve the effective total percent for a category.
  // Returns { percent, profileId, source } — source is 'profile' or 'flat'.
  resolveRate(categoryId, { isLiquor = false, foodPct = 5, liquorPct = 28 } = {}) {
    // Tax profiles are optional: if the table or the category mapping column
    // is absent (older/minimal schema), fall back to the flat rates.
    const profilesAvailable =
      this._hasTable('tax_profiles') && this._hasColumn('categories', 'tax_profile_id');
    if (categoryId && profilesAvailable) {
      const row = this._one(
        `SELECT tp.id, tp.total_percent, tp.is_active
         FROM categories c
         JOIN tax_profiles tp ON c.tax_profile_id = tp.id
         WHERE c.id = ?`,
        [categoryId]
      );
      if (row && row.is_active) {
        return { percent: Number(row.total_percent) || 0, profileId: row.id, source: 'profile' };
      }
    }
    return {
      percent: isLiquor ? Number(liquorPct) || 0 : Number(foodPct) || 0,
      profileId: null,
      source: 'flat',
    };
  }

  // Compute tax for a set of bill items.
  // items: [{ quantity, unit_price, category_id, is_liquor }]
  // Returns { total, breakdown: [{name, percent, amount}], perClass: {food, liquor} }
  compute(items, { discountAmount = 0, foodPct = 5, liquorPct = 28 } = {}) {
    const subtotal = items.reduce((s, i) => s + (Number(i.unit_price) || 0) * (Number(i.quantity) || 0), 0);
    const discountRatio = subtotal > 0 ? Math.max(0, (subtotal - Number(discountAmount || 0)) / subtotal) : 1;

    let total = 0;
    let foodTax = 0;
    let liquorTax = 0;
    const componentTotals = new Map(); // "name|percent" -> amount
    let dominantProfileId = null;
    let dominantTax = 0;

    for (const item of items) {
      const lineBase = (Number(item.unit_price) || 0) * (Number(item.quantity) || 0) * discountRatio;
      const isLiquor = !!item.is_liquor;
      const { percent, profileId } = this.resolveRate(item.category_id, {
        isLiquor, foodPct, liquorPct,
      });
      const lineTax = lineBase * (percent / 100);
      total += lineTax;
      if (isLiquor) liquorTax += lineTax; else foodTax += lineTax;
      if (lineTax > dominantTax) { dominantTax = lineTax; dominantProfileId = profileId; }

      if (profileId) {
        for (const comp of this.getComponents(profileId)) {
          const key = `${comp.name}|${comp.percent}`;
          componentTotals.set(key, (componentTotals.get(key) || 0) + lineBase * (comp.percent / 100));
        }
      }
    }

    const breakdown = [...componentTotals.entries()].map(([key, amount]) => {
      const [name, percent] = key.split('|');
      return { name, percent: Number(percent), amount: Number(amount.toFixed(2)) };
    });

    return {
      total: Number(total.toFixed(2)),
      food: Number(foodTax.toFixed(2)),
      liquor: Number(liquorTax.toFixed(2)),
      breakdown,
      profileId: dominantProfileId,
    };
  }
}

module.exports = { TaxService };
