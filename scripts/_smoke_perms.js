// scripts/_smoke_perms.js — permissions system smoke test.
// Stubs electron, loads real permKeys + operations map, asserts:
//  1. every OPS `perm` key exists in PERM_DEFS
//  2. resolveUserPerm: preset, override, stored-preset-baseline, owner
//  3. resolvePermsMap shape
//  4. deniedFor: NOT_AUTHENTICATED / FORBIDDEN / pass (with stub session)
//  5. permGate: PIN_REQUIRED on perm=2 (requireOwnerPin stubbed)
const path = require('path');
const root = path.join(__dirname, '..');

// --- stub electron in require.cache BEFORE requiring anything that needs it
const electronStub = { ipcMain: { handle: () => {}, on: () => {} } };
require.cache[require.resolve('electron')] = {
  id: 'electron', filename: 'electron', loaded: true, exports: electronStub,
};

// stub session actor — swapped per test via this holder
const actorHolder = { actor: null };
const sessionPath = require.resolve(path.join(root, 'electron/utils/session.js'));
require.cache[sessionPath] = {
  id: sessionPath, filename: sessionPath, loaded: true,
  exports: {
    getActor: () => actorHolder.actor,
    setActor: (a) => { actorHolder.actor = a },
    clearActor: () => { actorHolder.actor = null },
  },
};

// stub db — guard.js calls getDb() for the perm row lookup
const dbHolder = { row: null };
const dbPath = require.resolve(path.join(root, 'database/db.js'));
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: {
    getDb: () => ({
      prepare: () => ({
        bind: () => {},
        step: () => !!dbHolder.row,
        getAsObject: () => dbHolder.row,
        free: () => {},
      }),
    }),
    saveDb: () => {},
    flushDbNow: () => {},
    getDbFilePath: () => 'x.db',
  },
};

// stub pinGuard — permGate PIN verify
const pinPath = require.resolve(path.join(root, 'electron/utils/pinGuard.js'));
let pinOk = false;
require.cache[pinPath] = {
  id: pinPath, filename: pinPath, loaded: true,
  exports: {
    requireOwnerPin: () => (pinOk ? { ok: true } : { ok: false, error: 'Incorrect owner PIN' }),
    pinThrottleCheck: () => 0,
    pinThrottleFail: () => {},
    pinThrottleReset: () => {},
    findOwnerByPin: () => null,
  },
};

const { PERM_LIST, PERM_DEFS, ROLE_ORDER, resolveUserPerm, resolvePermsMap, isValidPreset, isValidOverride } =
  require(path.join(root, 'electron/utils/permKeys.js'));
const { OPS } = require(path.join(root, 'electron/ipc/operations.js'));
const { deniedFor, permGate } = require(path.join(root, 'electron/utils/guard.js'));

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL:', msg); } };

// ── 1. catalog ↔ ops map consistency ─────────────────────────────────────────
const badKeys = Object.entries(OPS).filter(([, p]) => p.perm && !PERM_DEFS[p.perm]).map(([ch, p]) => `${ch}→${p.perm}`);
ok(badKeys.length === 0, `OPS perm keys missing from catalog: ${badKeys.join(', ')}`);

// every catalog key must be unique
const seen = new Set(); const dups = [];
for (const d of PERM_LIST) { if (seen.has(d.key)) dups.push(d.key); seen.add(d.key); }
ok(dups.length === 0, `duplicate catalog keys: ${dups.join(',')}`);

// every perms array covers all 6 roles
for (const d of PERM_LIST) ok(d.perms.length === 6, `${d.key} perms len=${d.perms.length}`);

// ── 2. resolution ────────────────────────────────────────────────────────────
const cashier = { role: 'cashier', permissions: null };
ok(resolveUserPerm(cashier, 'screen.dashboard') === 1, 'cashier dashboard preset=1');
ok(resolveUserPerm(cashier, 'stock.adjust') === 0, 'cashier stock.adjust preset=0');
ok(resolveUserPerm(cashier, 'unknown.key') === 0, 'unknown key denies');
ok(resolveUserPerm({ role: 'owner' }, 'stock.zero') === 1, 'owner always 1');

// deny override
const denied = { role: 'cashier', permissions: JSON.stringify({ preset: 'cashier', overrides: { 'screen.dashboard': 0 } }) };
ok(resolveUserPerm(denied, 'screen.dashboard') === 0, 'override 0 denies preset');

// grant override (widen)
const widened = { role: 'cashier', permissions: JSON.stringify({ preset: 'cashier', overrides: { 'stock.adjust': 1 } }) };
ok(resolveUserPerm(widened, 'stock.adjust') === 1, 'override 1 grants past preset');

// pin-flag override
const pinned = { role: 'cashier', permissions: JSON.stringify({ preset: 'cashier', overrides: { 'stock.adjust': 2 } }) };
ok(resolveUserPerm(pinned, 'stock.adjust') === 2, 'override 2 = PIN');

// stored-preset baseline: cashier role + manager preset gets manager perms
const mp = { role: 'cashier', permissions: JSON.stringify({ preset: 'manager', overrides: {} }) };
ok(resolveUserPerm(mp, 'stock.adjust') === 1, 'stored preset=manager baselines stock.adjust=1');
ok(resolveUserPerm(mp, 'settings.sensitive') === 0, 'stored preset=manager still denies settings.sensitive');

// garbage preset falls back to role
const gp = { role: 'cashier', permissions: JSON.stringify({ preset: 'hacker', overrides: {} }) };
ok(resolveUserPerm(gp, 'stock.adjust') === 0, 'invalid preset falls back to role');
// 'owner' preset is not a valid preset — falls back to cashier, not owner
const op = { role: 'cashier', permissions: JSON.stringify({ preset: 'owner', overrides: {} }) };
ok(resolveUserPerm(op, 'settings.sensitive') === 0, 'owner preset rejected — falls back to cashier');

// malformed JSON = role preset
ok(resolveUserPerm({ role: 'cashier', permissions: '{bad json' }, 'screen.dashboard') === 1, 'malformed JSON = preset');

const map = resolvePermsMap(cashier);
ok(Object.keys(map).length === PERM_LIST.length, 'resolvePermsMap covers every key');
ok(map['screen.pos'] === 1 && map['menu.price'] === 0, 'map values spot-check');

ok(isValidPreset('manager') && !isValidPreset('owner') && !isValidPreset('root'), 'isValidPreset');
ok(isValidOverride(0) && isValidOverride(2) && !isValidOverride(3), 'isValidOverride');

// ── 3. deniedFor / permGate ──────────────────────────────────────────────────
// no actor → NOT_AUTHENTICATED on a perm-gated channel
actorHolder.actor = null;
ok(deniedFor('inventory:adjust')?.code === 'NOT_AUTHENTICATED', 'no actor → NOT_AUTHENTICATED');
// ungated channel passes with no actor
ok(deniedFor('orders:getById') === null, 'ungated channel passes');

// denied user → FORBIDDEN
actorHolder.actor = { id: 7, role: 'cashier' };
dbHolder.row = { role: 'cashier', permissions: null };
ok(deniedFor('inventory:adjust')?.code === 'FORBIDDEN', 'cashier denied stock.adjust');

// override=1 on a cashier still FORBIDDEN — the OM role ceiling can't be
// bypassed by a perm grant (roles AND perm must both pass).
dbHolder.row = { role: 'cashier', permissions: JSON.stringify({ overrides: { 'stock.adjust': 1 } }) };
ok(deniedFor('inventory:adjust')?.code === 'FORBIDDEN', 'cashier override cannot bypass role ceiling');

// role in ceiling + override grant → pass (manager has stock.adjust preset=1 anyway,
// so use a deny-override then a grant roundtrip to prove both directions)
actorHolder.actor = { id: 8, role: 'manager' };
dbHolder.row = { role: 'manager', permissions: JSON.stringify({ overrides: { 'stock.adjust': 0 } }) };
ok(deniedFor('inventory:adjust')?.code === 'FORBIDDEN', 'manager deny-override blocks despite role ceiling');
dbHolder.row = { role: 'manager', permissions: JSON.stringify({ overrides: { 'stock.adjust': 1 } }) };
ok(deniedFor('inventory:adjust') === null, 'manager within ceiling + grant passes');

// perm=2 → permGate asks for PIN
actorHolder.actor = { id: 9, role: 'manager' };
dbHolder.row = { role: 'manager', permissions: JSON.stringify({ overrides: { 'stock.adjust': 2 } }) };
const g1 = permGate('inventory:adjust', null);
ok(g1?.code === 'PIN_REQUIRED', 'perm=2 without pin → PIN_REQUIRED');
pinOk = true;
ok(permGate('inventory:adjust', '1234') === null, 'perm=2 + valid pin → pass');
pinOk = false;
const g2 = permGate('inventory:adjust', '0000');
ok(g2 && g2.success === false, 'perm=2 + bad pin → fail');

// alwaysPin key → PIN_REQUIRED even at perm=1
dbHolder.row = { role: 'owner', permissions: null };
actorHolder.actor = { id: 1, role: 'owner' };
ok(permGate('inventory:zeroAll', null)?.code === 'PIN_REQUIRED', 'alwaysPin still demands PIN');

// non-existent channel → no policy → pass through (registry unchanged)
ok(deniedFor('no:such:channel') === null, 'unknown channel passes');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
