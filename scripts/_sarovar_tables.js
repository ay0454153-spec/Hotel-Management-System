// scripts/_sarovar_tables.js — import Sarovar's real table layout into the
// active client DB (%APPDATA%/samindra/clients/sarovar/samindra.db).
// Source: client's Restaurant_Table.csv — 5 sections, 56 tables:
//   AC1-6 (AC Charges) · Hut 1-8 (Hut Charges) · Counter 1-5 (Base rate)
//   L1-28 Lobby (Base rate) · R1-9 Restaurant (Base rate)
// The 10 seeded T-0x defaults are removed when no orders reference them,
// otherwise flipped to 'inactive' — never hard-deleted under open work.
// Also stores settings.area_price_map (section -> areawise CSV column) for
// the deferred per-area pricing feature.
//
// Run:  node scripts/_sarovar_tables.js            (live write, makes backup)
//       node scripts/_sarovar_tables.js --dry-run  (print plan, no writes)

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const CSV = 'C:\\Users\\sachR\\Downloads\\Restaurant_Table.csv';
const DRY = process.argv.includes('--dry-run');

// Section header -> floor_name + charge column in Item_AreawisePrice CSV.
// "Base rate" sections charge ItemBasePrice; AC/HUT carry their own columns.
const SECTION = {
  'AC Section':        { floor: 'AC',         charge: 'ac' },
  'Hut Section':       { floor: 'Hut',        charge: 'hut' },
  'Counter Section':   { floor: 'Counter',    charge: 'base' },
  'Lobby Section':     { floor: 'Lobby',      charge: 'base' },
  'Restaurant Section':{ floor: 'Restaurant', charge: 'base' },
};

async function main() {
  const SQL = await initSqlJs();

  // ---- parse CSV ----
  const rows = fs.readFileSync(CSV, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const tables = [];
  let section = null;
  for (const line of rows.slice(1)) {
    const [name, status] = line.split(',').map(s => s.trim());
    if (SECTION[name]) { section = SECTION[name]; continue; }
    if (!section || status !== 'Active') continue;
    tables.push({ table_number: name, floor: section.floor });
  }
  console.log(`parsed ${tables.length} tables:`, tables.reduce((m, t) => ((m[t.floor] = (m[t.floor] || 0) + 1), m), {}));

  // ---- open DB + backup ----
  const buf = fs.readFileSync(DB);
  const db = new SQL.Database(buf);
  if (!DRY) {
    const bak = DB.replace(/\.db$/, `-pre-tables-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
    fs.copyFileSync(DB, bak);
    console.log('backup:', bak);
  }

  // ---- existing tables / references ----
  const q = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const existing = q('SELECT id, table_number, floor_name FROM tables ORDER BY id');
  console.log(`existing ${existing.length}:`, existing.map(t => t.table_number).join(', '));

  const seedIds = existing.filter(t => /^T-\d+$/.test(t.table_number)).map(t => t.id);
  const ref = seedIds.length
    ? q(`SELECT COUNT(*) c FROM orders WHERE table_id IN (${seedIds.join(',')})`)[0].c
    : 0;
  console.log(`seed defaults: ${seedIds.length}, orders referencing them: ${ref}`);

  if (DRY) { console.log('--dry-run: no writes'); return; }

  db.exec('BEGIN');
  try {
    // Remove seed defaults — hard delete only if no order history touches
    // them; otherwise flip inactive so old bills still resolve a table name.
    if (seedIds.length) {
      if (ref === 0) {
        db.run(`DELETE FROM tables WHERE id IN (${seedIds.join(',')})`);
        console.log(`deleted ${seedIds.length} seed tables`);
      } else {
        db.run(`UPDATE tables SET status='inactive' WHERE id IN (${seedIds.join(',')})`);
        console.log(`marked ${seedIds.length} seed tables inactive (referenced by orders)`);
      }
    }

    const ins = db.prepare(
      `INSERT OR IGNORE INTO tables (table_number, capacity, status, floor_name, ledger, created_at)
       VALUES (?, 4, 'available', ?, 0, datetime('now','localtime'))`
    );
    let added = 0;
    for (const t of tables) { ins.run([t.table_number, t.floor]); added += db.getRowsModified(); }
    ins.free();

    // Section -> areawise price column, for the deferred per-area pricing.
    const map = {};
    for (const [sec, cfg] of Object.entries(SECTION)) map[cfg.floor] = cfg.charge;
    db.run(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('area_price_map', ?, datetime('now','localtime'))`,
      [JSON.stringify(map)]);

    db.exec('COMMIT');
    console.log(`inserted ${added} tables`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  fs.writeFileSync(DB, Buffer.from(db.export()));
  console.log('DB saved');

  const check = q('SELECT floor_name, COUNT(*) c FROM tables WHERE status != \'inactive\' GROUP BY floor_name ORDER BY floor_name');
  console.log('now live:', check.map(r => `${r.floor_name}=${r.c}`).join('  '));
}

main().catch(e => { console.error('FAILED:', e); process.exit(1); });
