// electron/utils/permKeys.js
// Permission key catalog — single source of truth for per-user screen/feature
// access. Dependency-free: consumed by guard.js (enforcement), users.js
// (catalog IPC), auth.js (session perms) and the LAN policy.
//
// Effective value per user per key:
//   0 = denied  |  1 = allowed  |  2 = allowed but owner PIN required at use
// users.permissions JSON: { "preset": "<role>", "overrides": { "<key>": 0|1|2 } }
// Missing key in overrides => role preset default. Owner is always all-1.
//
// dangerous: renders with a warning badge.
// alwaysPin: owner PIN required regardless of grants (existing PIN flows).
// pinCapable: owner may set override=2 to force owner PIN at use.

const ROLE_ORDER = ['owner', 'manager', 'cashier', 'kitchen', 'bar', 'waiter'];
const O = 0, M = 1, C = 2, K = 3, B = 4, W = 5; // column indices into ROLE_ORDER

// perms array order = ROLE_ORDER
const PERM_LIST = [
  // ---- Operations ----------------------------------------------------------
  { key: 'screen.dashboard',    group: 'operations', label: 'Dashboard',                    perms: [1,1,1,0,0,0] },
  { key: 'screen.tables',       group: 'operations', label: 'Tables (grid + quick bill)',   perms: [1,1,1,0,0,1] },
  { key: 'screen.pos',          group: 'operations', label: 'POS (table orders + quick)',   perms: [1,1,1,0,0,1] },
  { key: 'pos.order',           group: 'operations', label: 'Create/edit order items',      perms: [1,1,1,1,1,1] },
  { key: 'pos.kot_bot',         group: 'operations', label: 'Send / reprint KOT + BOT',     perms: [1,1,1,1,1,1] },
  { key: 'pos.hold_transfer',   group: 'operations', label: 'Hold / transfer / move lines', perms: [1,1,1,1,1,1] },
  { key: 'pos.cancel_order',    group: 'operations', label: 'Cancel unpaid order',          perms: [1,1,1,1,1,1] },
  { key: 'pos.discount',        group: 'operations', label: 'Bill discount',                perms: [1,1,1,0,0,0] },
  { key: 'pos.custom_line',     group: 'operations', label: 'Add custom priced line',       perms: [1,1,1,0,0,0] },
  { key: 'pos.price_override',  group: 'operations', label: 'Override item price',          dangerous: true, perms: [1,0,0,0,0,0] },
  { key: 'pos.pay',             group: 'operations', label: 'Take payment / generate bill', perms: [1,1,1,0,0,0] },
  { key: 'pos.khata',           group: 'operations', label: 'Bill to khata / collect',      perms: [1,1,1,0,0,0] },
  { key: 'pos.shift',           group: 'operations', label: 'Open / close shift',           perms: [1,1,1,0,0,0] },
  { key: 'screen.tasks',        group: 'operations', label: 'Waiter Tasks screen',          perms: [1,1,0,0,0,0] },
  { key: 'tasks.manage',        group: 'operations', label: 'Assign waiter tasks',          perms: [1,1,0,0,0,0] },
  { key: 'screen.service',      group: 'operations', label: 'Service Board (K/B/History)',  perms: [1,1,1,1,1,0] },
  { key: 'service.status',      group: 'operations', label: 'Update ticket status',         perms: [1,1,0,1,1,0] },
  { key: 'tables.admin',        group: 'operations', label: 'Table admin (edit/merge/reset)',perms: [1,1,0,0,0,0] },
  { key: 'screen.expenses',     group: 'operations', label: 'Expenses register',            perms: [1,1,1,0,0,0] },
  { key: 'expenses.edit',       group: 'operations', label: 'Edit / pay / void expense',    dangerous: true, pinCapable: true, perms: [1,1,1,0,0,0] },
  { key: 'screen.khata',        group: 'operations', label: 'Khata ledger',                 perms: [1,1,1,0,0,0] },

  // ---- Menu ----------------------------------------------------------------
  { key: 'screen.menu',         group: 'menu', label: 'Menu Items screen',                 perms: [1,1,0,0,0,0] },
  { key: 'menu.edit',           group: 'menu', label: 'Add/edit item (non-price fields)',  perms: [1,1,1,1,1,0] },
  { key: 'menu.categories',     group: 'menu', label: 'Manage categories & routing',       perms: [1,1,0,0,0,0] },
  { key: 'menu.price',          group: 'menu', label: 'Set price / tiers / MRP',           dangerous: true, pinCapable: true, perms: [1,0,0,0,0,0] },
  { key: 'menu.delete',         group: 'menu', label: 'Delete menu item',                  dangerous: true, pinCapable: true, perms: [1,0,0,0,0,0] },
  { key: 'menu.relink',         group: 'menu', label: 'Change peg pour-source',            perms: [1,0,0,0,0,0] },
  { key: 'menu.import',         group: 'menu', label: 'Menu CSV import (bulk prices)',     dangerous: true, pinCapable: true, perms: [1,0,0,0,0,0] },
  { key: 'screen.recipes',      group: 'menu', label: 'Item Recipes screen',               perms: [1,1,0,0,0,0] },
  { key: 'recipes.edit',        group: 'menu', label: 'Create/edit/delete recipes',        perms: [1,1,0,0,0,0] },

  // ---- Inventory ------------------------------------------------------------
  { key: 'screen.bar_stock',    group: 'inventory', label: 'Bar Stock screen',                    perms: [1,1,0,0,0,0] },
  { key: 'screen.ntp',          group: 'inventory', label: 'NTP Stock screen',                    perms: [1,1,0,0,0,0] },
  { key: 'screen.tp',           group: 'inventory', label: 'TP Stock screen',                     perms: [1,1,0,0,0,0] },
  { key: 'screen.kitchen_stock',group: 'inventory', label: 'Kitchen Stock screen',                perms: [1,1,0,0,0,0] },
  { key: 'stock.edit',          group: 'inventory', label: 'Add SKU / edit fields / pars',        perms: [1,1,1,1,1,0] },
  { key: 'stock.create',        group: 'inventory', label: 'Create new SKU / batch',              perms: [1,1,0,0,0,0] },
  { key: 'stock.adjust',        group: 'inventory', label: 'Stock in/out adjustments',            pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'stock.set',           group: 'inventory', label: 'Set exact stock (count)',             pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'stock.issue',         group: 'inventory', label: 'Issue to counter / return / par',     pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'stock.pool',          group: 'inventory', label: 'TP-first / NTP-first sell order',     perms: [1,1,0,0,0,0] },
  { key: 'stock.zero',          group: 'inventory', label: 'Zero all stock',                      dangerous: true, alwaysPin: true, perms: [1,1,0,0,0,0] },
  { key: 'stock.delete',        group: 'inventory', label: 'Delete SKU',                          dangerous: true, alwaysPin: true, perms: [1,1,0,0,0,0] },
  { key: 'screen.daily_register',group:'inventory', label: 'Daily Bar Register screen',           perms: [1,1,1,0,1,0] },
  { key: 'register.count',      group: 'inventory', label: 'Enter counts / apply corrections',    perms: [1,1,1,0,1,0] },
  { key: 'register.stock_ops',  group: 'inventory', label: 'Quick receive / record out',          perms: [1,1,1,0,1,0] },
  { key: 'register.close',      group: 'inventory', label: 'Verify / close day',                  perms: [1,1,1,0,1,0] },
  { key: 'register.reopen',     group: 'inventory', label: 'Reopen closed day',                   dangerous: true, pinCapable: true, perms: [1,1,1,0,1,0] },
  { key: 'register.catalog',    group: 'inventory', label: 'Configure register catalogue',        perms: [1,1,1,0,1,0] },
  { key: 'screen.purchases',    group: 'inventory', label: 'Purchases entry screen',              perms: [1,1,0,0,0,0] },
  { key: 'screen.purchase_history',group:'inventory', label: 'Purchase History screen',           perms: [1,1,0,0,0,0] },
  { key: 'screen.suppliers',    group: 'inventory', label: 'Suppliers screen (dues/payments)',    perms: [1,1,0,0,0,0] },
  { key: 'purchases.confirm',   group: 'inventory', label: 'Confirm draft (posts stock)',         pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'purchases.pay',       group: 'inventory', label: 'Record payment / mark paid',          pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'purchases.edit_tp',   group: 'inventory', label: 'Edit TP / cancel / delete bill',      dangerous: true, pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'screen.import',       group: 'inventory', label: 'Import screen (RM/recipes/TP)',       perms: [1,1,0,0,0,0] },
  { key: 'transfers.manage',    group: 'inventory', label: 'Stock transfers (send/receive)',      perms: [1,1,0,0,0,0] },

  // ---- Finance ---------------------------------------------------------------
  { key: 'screen.reports',      group: 'finance', label: 'Reports hub',                        perms: [1,1,1,0,0,0] },
  { key: 'reports.financial',   group: 'finance', label: 'Margin / value / rate panels',         perms: [1,1,0,0,0,0] },
  { key: 'screen.excise',       group: 'finance', label: 'Excise Register',                      perms: [1,1,0,0,0,0] },
  { key: 'billing.method_edit', group: 'finance', label: 'Change paid bill payment method',      dangerous: true, pinCapable: true, perms: [1,1,1,0,0,0] },
  { key: 'bill.void',           group: 'finance', label: 'Void / unvoid bill',                   dangerous: true, alwaysPin: true, perms: [1,0,0,0,0,0] },
  { key: 'bill.return',         group: 'finance', label: 'Sales return',                         dangerous: true, alwaysPin: true, perms: [1,0,0,0,0,0] },
  { key: 'order.cancel_billed', group: 'finance', label: 'Cancel billed order / bill',           dangerous: true, alwaysPin: true, perms: [1,1,1,0,0,0] },
  { key: 'excise.settings',     group: 'finance', label: 'HP excise quota/settings writes',      pinCapable: true, perms: [1,1,0,0,0,0] },
  { key: 'excise.finalize',     group: 'finance', label: 'HP excise finalize month',             dangerous: true, pinCapable: true, perms: [1,1,0,0,0,0] },

  // ---- Admin -----------------------------------------------------------------
  { key: 'screen.users',        group: 'admin', label: 'Users screen (view)',                 perms: [1,1,0,0,0,0] },
  { key: 'users.admin',         group: 'admin', label: 'Manage users + access control',       perms: [1,0,0,0,0,0] },
  { key: 'screen.settings',     group: 'admin', label: 'Settings screen',                     perms: [1,0,0,0,0,0] },
  { key: 'settings.sensitive',  group: 'admin', label: 'UPI / identity / excise keys',        dangerous: true, perms: [1,0,0,0,0,0] },
  { key: 'screen.backup',       group: 'admin', label: 'Backup screen',                       perms: [1,0,0,0,0,0] },
  { key: 'backup.create',       group: 'admin', label: 'Create backup',                       perms: [1,0,0,0,0,0] },
  { key: 'backup.export',       group: 'admin', label: 'Export DB file',                      dangerous: true, pinCapable: true, perms: [1,0,0,0,0,0] },
  { key: 'backup.restore',      group: 'admin', label: 'Restore backup (replaces data)',      dangerous: true, alwaysPin: true, perms: [1,0,0,0,0,0] },
  { key: 'screen.diagnostics',  group: 'admin', label: 'Diagnostics',                         perms: [1,1,0,0,0,0] },
  { key: 'view.non_tp',         group: 'admin', label: 'Toggle non-TP visibility',            dangerous: true, alwaysPin: true, perms: [1,1,0,0,0,0] },
  { key: 'view.alt_ledger',     group: 'admin', label: 'Alt-ledger visibility toggle',        dangerous: true, alwaysPin: true, perms: [1,1,0,0,0,0] },
  { key: 'device.manage',       group: 'admin', label: 'LAN devices / maintenance',           perms: [1,1,0,0,0,0] },
  { key: 'data.reset',          group: 'admin', label: 'Data reset / price reconciliation',   dangerous: true, alwaysPin: true, perms: [1,0,0,0,0,0] },
];

const PERM_DEFS = Object.fromEntries(PERM_LIST.map(d => [d.key, d]));

// Resolve one user's effective value for a key.
// row: { role, permissions } — permissions = JSON string or null.
// Returns 0 (denied), 1 (allowed), 2 (allowed + owner PIN).
function resolveUserPerm(row, key) {
  const def = PERM_DEFS[key];
  if (!def) return 0;
  const role = String(row?.role || '');
  if (role === 'owner') return 1; // owner never locked out
  let stored = null;
  let presetRole = role;
  if (row?.permissions) {
    try {
      const p = typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions;
      if (p && p.overrides && p.overrides[key] !== undefined) stored = p.overrides[key];
      // The stored preset is the baseline the owner picked — independent of
      // the login role, so a cashier can be started from the manager preset.
      if (p && isValidPreset(p.preset)) presetRole = p.preset;
    } catch (_) { /* malformed JSON = row.role preset */ }
  }
  if (stored === 0 || stored === 1 || stored === 2) return stored;
  const preset = def.perms[ROLE_ORDER.indexOf(presetRole)];
  return preset === 1 ? 1 : 0;
}

// Whole-map resolution — used at login to ship the effective set to the
// renderer so UI gating needs no async lookups.
function resolvePermsMap(row) {
  const out = {};
  for (const d of PERM_LIST) out[d.key] = resolveUserPerm(row, d.key);
  return out;
}

function isValidPreset(name) { return ROLE_ORDER.includes(name) && name !== 'owner'; }
function isValidOverride(v) { return v === 0 || v === 1 || v === 2; }

module.exports = { PERM_LIST, PERM_DEFS, ROLE_ORDER, resolveUserPerm, resolvePermsMap, isValidPreset, isValidOverride };
module.exports = { PERM_LIST, PERM_DEFS, ROLE_ORDER, resolveUserPerm, resolvePermsMap, isValidPreset, isValidOverride };
