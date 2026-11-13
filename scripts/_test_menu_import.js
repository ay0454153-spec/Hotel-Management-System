// End-to-end test of the real menu:importPreview / menu:commitImport handlers
// against a THROWAWAY COPY of the sarovar DB. Stubs electron + the db module
// via require.cache so menu.js registers its real handlers against the copy.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const SRC = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const COPY = path.join(__dirname, '_menu_import_test.db');
fs.copyFileSync(SRC, COPY);

// --- Stub 'electron' (ipcMain registry) BEFORE menu.js is required ---
const handlers = {};
const electronPath = require.resolve('electron');
require.cache[electronPath] = { exports: { ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } } } };

// --- Stub '../../database/db' + '../utils/events' as menu.js sees them ---
const dbModulePath = require.resolve('../database/db');
const eventsPath = require.resolve('../electron/utils/events');
let DB = null; // filled after sql.js loads
require.cache[dbModulePath] = {
  exports: {
    getDb: () => DB,
    saveDb: () => {},
    flushDbNow: () => { fs.writeFileSync(COPY, Buffer.from(DB.export())); },
    getDbPath: () => COPY,
  },
};
require.cache[eventsPath] = { exports: { emitChanged: () => {} } };

const { registerMenuHandlers } = require('../electron/ipc/menu.js');

initSqlJs().then(async (SQL) => {
  DB = new SQL.Database(fs.readFileSync(COPY));
  registerMenuHandlers();
  const q = (s, p) => { const st = DB.prepare(s); st.bind(p || []); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };

  // Real rows from the copy to build a realistic CSV.
  const [a, b] = q('SELECT mi.id, mi.name, mi.price, c.name cat FROM menu_items mi LEFT JOIN categories c ON c.id=mi.category_id ORDER BY mi.id LIMIT 2');
  const inv = q("SELECT name FROM inventory_items WHERE is_liquor=1 AND parent_item_id IS NULL LIMIT 1")[0];
  console.log('sample items:', a.id, a.name, a.price, '|', b.id, b.name, '| bottle:', inv.name);

  // Export-shape CSV: title line, meta line, blank, header, data, footer.
  const csv = [
    'Menu Items — Full List',
    'Items,1149',
    '',
    'ID,Item,Type,Category,Price,MRP,Other Tiers,Short Code,Barcode,Size,Linked Bottle,SCM Code,Excise,Stock (btl),Status,Source,Description',
    `${a.id},"${a.name}",Bar,"${a.cat || '—'}",₹999.00,₹250.00,"w=₹500",SC01,,,"${inv.name}",,fermented,10.00,Available,,updated desc`,
    `${b.id},"Renamed ${b.name}",Bar,"${b.cat || '—'}",₹${b.price},—,—,—,—,—,—,—,—,—,Unavailable,—,""`,
    `,New CSV Item,Kitchen,"${a.cat || '—'}",₹120.00,—,—,NEW1,,,—,—,—,—,Available,csv,brand new`,
    `999999,Ghost ID,Kitchen,—,₹50,—,—,—,—,—,—,—,—,—,Available,—,`,
    `${a.id},"BadPrice Row",Bar,—,not-a-price,—,—,—,—,—,—,—,—,—,—,—,`,
    `Total items: 5,,,,,,,,,,,,,,,,`,
  ].join('\n');
  const csvPath = path.join(__dirname, '_menu_import_test.csv');
  fs.writeFileSync(csvPath, csv, 'utf8');

  const prev = await handlers['menu:importPreview'](null, csvPath);
  console.log('\n=== PREVIEW ===');
  console.log('success:', prev.success, '| total:', prev.total, '| updates:', prev.updates, '| creates:', prev.creates, '| skips:', prev.skips, '| errors:', prev.errors);
  for (const it of prev.items) {
    console.log(`  row ${it.row}: ${it.action} — ${it.name} | changes: ${JSON.stringify(it.changes.map(c => c.field))} | err: ${JSON.stringify(it.errors)} | warn: ${JSON.stringify(it.warnings)}`);
  }

  const com = await handlers['menu:commitImport'](null, { items: prev.items });
  console.log('\n=== COMMIT ===');
  console.log(JSON.stringify(com));

  console.log('\n=== VERIFY DB ===');
  const ra = q('SELECT id, name, price, short_code, description, inventory_item_id FROM menu_items WHERE id=?', [a.id])[0];
  console.log('item a:', JSON.stringify(ra));
  console.log('a tiers:', JSON.stringify(q('SELECT tier, price FROM menu_item_prices WHERE menu_item_id=?', [a.id])));
  console.log('a inv mrp:', JSON.stringify(q('SELECT id, mrp FROM inventory_items WHERE id=?', [ra.inventory_item_id])));
  const rb = q('SELECT id, name, is_available FROM menu_items WHERE id=?', [b.id])[0];
  console.log('item b:', JSON.stringify(rb));
  const rn = q("SELECT id, name, price, short_code FROM menu_items WHERE name='New CSV Item'");
  console.log('new item:', JSON.stringify(rn));
  console.log('backup files:', fs.readdirSync(__dirname).filter(f => f.includes('pre-menu-import')));

  fs.writeFileSync(COPY, Buffer.from(DB.export()));
  DB.close();
  console.log('\nexpected: a→price 999, mrp tier 250, w tier 500, short SC01, linked, desc; b→renamed+unavailable; new created; ghost+bad rows skipped');
});
