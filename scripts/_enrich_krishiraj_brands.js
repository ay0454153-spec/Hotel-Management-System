// Enrich hotel-krishiraj's new liquor SKUs from other client DBs:
// find the same brand elsewhere → copy scm_item_code, excise_class, origin,
// case_size, abv_percent, mrp, purchase/consumption units. Also lists POS names.
// Reads every clients/*/samindra.db except krishiraj; WRITES krishiraj only.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const APPLY = process.argv.includes('--apply');

const KRIS = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
const CLIENTS = path.join(process.env.APPDATA, 'samindra', 'clients');
const FIELDS = ['scm_item_code', 'excise_class', 'origin', 'case_size', 'abv_percent', 'mrp', 'category', 'purchase_unit', 'consumption_unit', 'conversion_qty'];
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const stem = (s) => String(s || '').toLowerCase().replace(/\b\d+\s*ml\b|\b\d+ml\b|\blarge\b|\bsmall\b|\bpint\b|\bbottle\b/g, ' ').replace(/[^a-z]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['whisky', 'vodka', 'rum', 'brandy', 'beer', 'gin', 'scotch', 'strong', 'spirit', 'of', 'the', 'and', 'blue', 'no1']);
const tokens = (s) => stem(s).split(' ').filter(t => t && !STOP.has(t));

async function open(p) {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s, a = []) => { try { const st = db.prepare(s); st.bind(a); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; } catch (e) { return null; } };
  return { db, q };
}

(async () => {
  const k = await open(KRIS);
  const kInv = k.q('SELECT * FROM inventory_items ORDER BY id');
  console.log(`krishiraj SKUs: ${kInv.length}`);

  // harvest every other client's inventory rows
  const donors = [];
  for (const d of fs.readdirSync(CLIENTS)) {
    const p = path.join(CLIENTS, d, 'samindra.db');
    if (d === 'hotel-krishiraj' || !fs.existsSync(p)) continue;
    const { db, q } = await open(p);
    const rows = q('SELECT id,name,scm_item_code,excise_class,origin,case_size,abv_percent,mrp,category,purchase_unit,consumption_unit,conversion_qty,bottle_size_ml FROM inventory_items WHERE COALESCE(is_liquor,0)=1') || [];
    console.log(`  donor ${d}: ${rows.length} liquor rows`);
    rows.forEach(r => donors.push({ ...r, _db: d }));
    db.close();
  }

  // match by exact stem, else by full token-set containment
  const enriched = [], unmatched = [];
  const invCols = k.q('PRAGMA table_info(inventory_items)').map(c => c.name);
  for (const r of kInv) {
    const st = stem(r.name);
    const tk = tokens(r.name);
    let exact = donors.find(d => norm(stem(d.name)) === norm(st));
    let hit = exact;
    if (!hit) {
      const cands = donors.filter(d => { const dt = tokens(d.name); return tk.length && tk.every(t => dt.includes(t)); });
      hit = cands.find(d => d.bottle_size_ml === r.bottle_size_ml) || cands.find(d => d.scm_item_code || d.excise_class) || cands[0];
    }
    if (!hit) { unmatched.push(r.name); continue; }
    const isExact = !!exact;
    // Fuzzy match (variant/foreign product): only generic class/origin is safe.
    // SCM codes, MRP, ABV, case size belong to the donor SKU — never copy.
    const allow = isExact ? FIELDS : ['excise_class', 'origin'];
    const fills = {};
    for (const f of allow) {
      if (!invCols.includes(f)) continue;
      const cur = r[f];
      const has = cur !== null && cur !== '' && !(f === 'mrp' && !cur) && !(f === 'case_size' && !cur) && !(f === 'abv_percent' && !cur);
      const src = hit[f];
      if (!has && src !== null && src !== '' && src !== 0) fills[f] = src;
    }
    // 'DR' matched a fortified wine — the card itself flags the brand as
    // unknown ("? - ask client"), so even class/origin is unreliable.
    if (!isExact && /^DR \d/.test(r.name)) { unmatched.push(`${r.name} (matched '${hit.name}' — wrong product, skipped)`); continue; }
    enriched.push({ name: r.name, id: r.id, via: `${hit.name} @${hit._db}${isExact ? '' : ' [fuzzy: class/origin only]'}`, fills });
  }

  console.log('\n--- MATCHED / FIELDS FOUND ---');
  enriched.forEach(e => {
    const f = Object.keys(e.fills);
    console.log(`${e.name}  ⇐ ${e.via}`);
    if (f.length) console.log(`    + ${f.map(k => `${k}=${JSON.stringify(e.fills[k])}`).join(', ')}`);
    else console.log('    (matched, nothing to fill)');
  });
  console.log(`\n--- UNMATCHED (${unmatched.length}) ---`); unmatched.forEach(n => console.log('  ?', n));

  if (APPLY) {
    const bak = `${KRIS}.pre-enrich-${Date.now()}`;
    fs.copyFileSync(KRIS, bak);
    let n = 0;
    for (const e of enriched) {
      const f = Object.keys(e.fills);
      if (!f.length) continue;
      k.db.run(`UPDATE inventory_items SET ${f.map(x => `${x}=?`).join(',')}, updated_at=datetime('now','localtime') WHERE id=?`, [...f.map(x => e.fills[x]), e.id]);
      n++;
    }
    fs.writeFileSync(KRIS, Buffer.from(k.db.export()));
    console.log(`\nAPPLIED: ${n} SKUs enriched · backup ${bak}`);
  } else console.log('\n(dry run — re-run with --apply to write)');

  // POS names eyeball — menu list vs short_code
  console.log('\n--- POS NAMES (menu name | short_code) ---');
  k.q('SELECT name, short_code FROM menu_items ORDER BY id').forEach(m => console.log(`  ${m.name}  [${m.short_code}]`));
  k.db.close();
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
