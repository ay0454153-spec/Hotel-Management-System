// tests/issue-to-counter.test.js
// Regression for the Load Counter selection fix: issueAllToPar must honor an
// explicit {items:[{id,qty}]} selection (checked rows + typed Need from the
// StockPullModal) while the legacy number payload still does a full-par sweep.

const Module = require('module');
const fs = require('fs');
const path = require('path');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

let SQL;
let migratedData;

const handlers = {};
let currentDb = null;

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      app: { getPath: () => require('os').tmpdir(), isPackaged: false },
      BrowserWindow: class {},
      dialog: {},
    };
  }
  if (id === '../../database/db') {
    return { getDb: () => currentDb, saveDb: () => {}, flushDbNow: () => {} };
  }
  return originalRequire.apply(this, arguments);
};

require('../electron/ipc/inventory').registerInventoryHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('inventory:issueAllToPar — selection vs legacy mode', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    require('./_fixturePatch').patchFixtureSchema(db);
    migratedData = db.export();
    db.close();
  });

  function freshDb() {
    const db = new SQL.Database(migratedData);
    currentDb = db;
    return db;
  }
  function seedItem(db, { name, store, counter, par }) {
    db.run(
      `INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, counter_par)
       VALUES (?, 'Whisky', ?, ?, ?, 'Bottles', 1, ?)`,
      [name, store + counter, store, counter, par]
    );
    return one(db, 'SELECT last_insert_rowid() as id').id;
  }
  const pools = (db, id) => one(db, 'SELECT store_stock s, counter_stock c FROM inventory_items WHERE id=?', [id]);

  it('selection mode: only the passed items move, at the passed qty', () => {
    const db = freshDb();
    const a = seedItem(db, { name: 'A Whisky', store: 10, counter: 1, par: 6 });
    const b = seedItem(db, { name: 'B Whisky', store: 10, counter: 2, par: 6 });
    const r = invoke('inventory:issueAllToPar', { userId: 1, items: [{ id: a, qty: 3 }] });
    expect(r.success).toBe(true);
    expect(r.issued.length).toBe(1);
    expect(r.issued[0].qty).toBe(3);
    // A moved exactly 3 (typed Need), B untouched — unticked row never moves.
    const pa = pools(db, a), pb = pools(db, b);
    expect(pa.s).toBe(7); expect(pa.c).toBe(4);
    expect(pb.s).toBe(10); expect(pb.c).toBe(2);
    db.close();
  });

  it('selection mode: qty capped at floor(store_stock), empty store skipped', () => {
    const db = freshDb();
    const a = seedItem(db, { name: 'A Whisky', store: 2, counter: 0, par: 6 });
    const b = seedItem(db, { name: 'B Whisky', store: 0, counter: 0, par: 6 });
    const r = invoke('inventory:issueAllToPar', { userId: 1, items: [{ id: a, qty: 9 }, { id: b, qty: 4 }] });
    expect(r.success).toBe(true);
    expect(r.issued[0].qty).toBe(2);                 // capped to whole bottles in store
    expect(r.skipped[0].id).toBe(b);                  // store empty → skipped
    const pa = pools(db, a);
    expect(pa.s).toBe(0); expect(pa.c).toBe(2);
    db.close();
  });

  it('legacy number payload still tops every below-par item (backward compat)', () => {
    const db = freshDb();
    const a = seedItem(db, { name: 'A Whisky', store: 10, counter: 1, par: 6 });
    const b = seedItem(db, { name: 'B Whisky', store: 10, counter: 8, par: 6 }); // at par → no move
    const r = invoke('inventory:issueAllToPar', 1);
    expect(r.success).toBe(true);
    expect(r.issued.length).toBe(1);
    expect(r.issued[0].qty).toBe(5);                  // ceil(6-1), not an edited qty
    const pa = pools(db, a);
    expect(pa.c).toBe(6);
    db.close();
  });

  it('selection mode writes issue_to_counter movements per issued row', () => {
    const db = freshDb();
    const a = seedItem(db, { name: 'A Whisky', store: 10, counter: 0, par: 6 });
    invoke('inventory:issueAllToPar', { userId: 7, items: [{ id: a, qty: 2 }] });
    const mov = one(db, "SELECT movement_type t, quantity q, created_by u FROM stock_movements WHERE inventory_item_id=?", [a]);
    expect(mov.t).toBe('issue_to_counter');
    expect(mov.q).toBe(2);
    expect(mov.u).toBe(7);
    db.close();
  });
});
