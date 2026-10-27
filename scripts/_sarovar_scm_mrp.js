// scripts/_sarovar_scm_mrp.js — enrich sarovar inventory_items from client files.
//
//   SCMItemCodes.xlsx  → inventory_items.scm_item_code  (Item Type / Item Name / UOM / Local Item Code)
//   IMFL MRP.xlsx      → inventory_items.mrp            (stockbrnd sheet, '[B] Excise Rate' = per-unit MRP)
//   BEER MRP.xlsx      → same, for beer
//
// Matching: normalized brand tokens ↔ item name tokens (prefix-stem aware),
// bottle_size_ml filter, then ALIAS fixes for client shorthand spellings.
// --write applies; default is a dry-run report (matched / ambiguous / unmatched).

const fs = require('fs');
const path = require('path');
const init = require('sql.js');
const XLSX = require('xlsx');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const DL = 'C:\\Users\\sachR\\Downloads';
const WRITE = process.argv.includes('--write');

// words carrying no brand identity. Note: premium/deluxe/super/strong etc are
// KEPT — they differentiate SKUs ('Signature' vs 'Signature Premium'). Verbose
// SCM names still match via the item⊆brand direction.
const STOP = new Set(('ml ltr l pet btl bottle case the of and a s xxx ' +
  'spirit spirits liquor yrs yr year y no').split(' '));
// weak tokens — real brand words but poor discriminators when a richer token exists
const WEAK = new Set('premium deluxe delux super strong select reserve rare original superior collection double cask white gold blue green black dark red smooth ice classic ultra king'.split(' '));

const clean = (s) => String(s || '')
  .toLowerCase()
  .replace(/\bno\.?\s*1\b/g, 'no1')
  .replace(/[^a-z0-9]+/g, ' ');
const tok = (s) => clean(s).split(' ')
  .filter(w => w && !STOP.has(w) && (w.length > 1 || /^\d$/.test(w)));
const tokRaw = (s) => clean(s).split(' ').filter(w => w && !STOP.has(w)); // keeps 1-char (J&B)
const squash = (s) => clean(s).replace(/\s/g, ''); // raw concat incl 1-char (J&B → 'jb')

// token ~ match: exact, or one is a prefix of the other (len>=3 so 'res'~'reserve')
const tEq = (a, b) => a === b || (a.length >= 3 && b.startsWith(a)) || (b.length >= 3 && a.startsWith(b));
const subSet = (a, b) => a.every(w => b.some(v => tEq(w, v)));

// client shorthand → normalized inventory-name prefix
const ALIAS = {
  '100 piper': '100 pipers delux', '100 piper 12': '100 pipers 12y', '100 piper 8': '100 pipers 8y',
  'antiquty blue': 'antiquity blue', 'ballentine': 'ballantine',
  'blackdog cen': 'black dog centenary', 'blackdog gold': 'black dog triple',
  'breezer blubarry': 'breezer blueberry', 'breezer cranbarry': 'breezer tangy cranberry',
  'dewars white lable': 'dewars white label',
  'gm bluebarry': 'grand master blue berry', 'gm melon': 'grand master melon',
  'gm mango': 'grand master mango', 'gm green apple': 'grand master green apple',
  'gm orange': 'grand master orange', 'gm coffee': 'grand master coffee',
  'gm watermolen': 'grand master watermelon', 'gm ginjer': 'grand master',
  'mm ginjer': 'mm lemongrass ginger', 'mm vodka': 'mm plain',
  'no 1': 'no1 mcdowells', 'no1': 'no1 mcdowells',
  'rockfors classic': 'rockford', 'rs barel': 'rs barrel',
  'singltone': 'singleton',
  'sm aaple': 'smirnoff green apple', 'sm orenge': 'smirnoff orange',
  'sm jamun': 'smirnoff jamun', 'sm mango': 'smirnoff mango', 'sm lime': 'smirnoff lime',
  'sm vodka': 'smirnoff', 'smirnoff vodka': 'smirnoff',
  'teachers hyl': 'teachers', 'william lowsons': 'william lawson',
  'j w blond': 'jw blond', 'b magnum': 'budweiser magnum',
  'hywards': 'haywards', 'madera red wine': 'sula madera',
  'port wine': 'sula port', 'sula vineyards': 'sula cabermet',
  'iconiq white': 'iconiq', 'aberlour': 'aberlour highland',
  'old monk': 'omr old monk', 'amstel': 'amstel grande',
  'mcdowell s no 1': 'mcr no1 mcdowells', 'mcdowells no 1': 'mcr no1 mcdowells',
  'mcr no 1': 'mcr no1 mcdowells',
  'royal stag barrel': 'rs barrel', 'royal stag': 'rs',
  'royal ranthambore': 'ranthambore', 'royal green': 'royal green sup',
  'signature pre': 'signature premium', 'signature rare': 'signature',
  'officer s choice': 'oc', 'carlsberg': 'carlsberg smooth',
  'old monk gold': 'omr old monk gold reserve', 'old monk legend': 'omr old monk legend',
  'old monk lemon': 'omr old monk lemon', 'old monk white': 'omr old monk white',
  'old monk supreme': 'omr old monk supreme', 'old monk coffee': 'old monk coffee',
  'old monk amber': 'old monk amber mellow',
  'bacardi lomon': 'bacardi limon', 'j b': 'jb',
  'mm apple': 'mm green apple', 'mm vivid pink': 'mm pink',
  'magic moments jamun': 'mm jamun', 'magic moments chocolate': 'mm chocolate',
  'magic moments lemongrass': 'mm lemongrass ginger', 'magic moments green apple': 'mm green apple',
  'magic moments orange': 'mm orange', 'magic moments vivid pink': 'mm pink',
  'magic moments': 'mm plain',
  'm2 magic moments jamun': 'mm jamun', 'm2 magic moments remix smooth flavoured vodka chocolate': 'mm chocolate',
  'm2 magic moments remix smooth flavoured vodka green apple': 'mm green apple',
  'm2 magic moments remix smooth flavoured vodka lemon grass': 'mm lemongrass ginger',
  'm2 magic moments remix smooth flavoured vodka orange': 'mm orange',
  'glenfiddich': 'glenfiddich 12yrs', 'kf strong': 'kf kingfisher strong premium',
  'signature premium': 'signature premium',
  'glenwalk': 'glenwalk 700', 'the glenwalk': 'glenwalk 700',
};

const mlOf = (s) => { const m = String(s || '').match(/(\d+)\s*ml/i); return m ? Number(m[1]) : null; };

async function main() {
  const SQL = await init();
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

  const inv = all('SELECT id,name,bottle_size_ml,mrp,scm_item_code,is_liquor FROM inventory_items');
  const invIdx = inv.map(i => {
    const size = Number(i.bottle_size_ml) || 0;
    return {
      ...i, size,
      t: tok(i.name).filter(w => w !== String(size)),       // size isn't a name token
      cn: squash(i.name), nn: tok(i.name).join(' '),
    };
  });

  function candidates(brandText) {
    const bt = tok(brandText);
    const bc = bt.join('');
    if (!bt.length) return [];
    return invIdx.filter(i =>
      (i.t.length && (subSet(bt, i.t) || subSet(i.t, bt))) ||
      (bc.length >= 5 && i.cn.includes(bc)) || (i.cn.length >= 5 && bc.includes(i.cn))
    );
  }

  function match(brandText, sizeMl, relax = true) {
    let cands = candidates(brandText);

    // alias: longest key that prefix-matches the normalized brand wins;
    // prefer items whose normalized name IS the alias value, else startswith
    const normB = tokRaw(brandText).join(' ');
    const aKey = Object.keys(ALIAS).filter(k => normB === k || normB.startsWith(k + ' ')).sort((a, b) => b.length - a.length)[0];
    if (aKey) {
      const v = ALIAS[aKey], v2 = v.replace(/\s/g, '');
      const exact = invIdx.filter(i => i.nn === v || i.cn === v2);
      const pref = invIdx.filter(i => i.nn === v || i.cn === v2 || i.nn.startsWith(v + ' ') || i.cn.startsWith(v2));
      const ac = exact.length ? exact : pref;
      if (ac.length) cands = ac;
    }

    const bt = tok(brandText);
    const strong = (t) => bt.filter(w => !WEAK.has(w) && t.some(v => tEq(w, v))).length;
    const weak = (t) => bt.filter(w => WEAK.has(w) && t.some(v => tEq(w, v))).length;
    const scoreOf = (c) => (subSet(bt, c.t) && subSet(c.t, bt) ? 8 : 0)
      + (c.nn.startsWith(normB) ? 4 : 0)
      + strong(c.t) * 3 + weak(c.t) * 1 - c.t.length * 0.05;

    // size is part of SKU identity — only exact-size candidates; the best
    // nearest size within 20ml (or 60ml when the brand is a single SKU, e.g.
    // 750-label→700ml bottle) covers pet-bottle relabels. relax=false for SCM
    // codes — a wrong-size code on a TP is worse than a missing one.
    let pool = cands, relaxed = false;
    if (sizeMl) {
      pool = cands.filter(c => c.size === sizeMl);
      if (!pool.length && relax && cands.length) {
        const d = cands.map(c => ({ c, d: Math.abs((c.size || 0) - sizeMl), s: scoreOf(c) }));
        const dMin = Math.min(...d.map(x => x.d));
        const lim = cands.length === 1 ? 60 : 20;
        if (dMin <= lim) {
          const best = d.filter(x => x.d === dMin).sort((a, b) => b.s - a.s);
          if (best.length === 1 || best[0].s > best[1].s) { pool = [best[0].c]; relaxed = true; }
        }
      }
    }
    if (!pool.length) return { kind: 'none' };

    const scored = pool.map(c => ({ c, s: scoreOf(c) }));
    scored.sort((a, b) => b.s - a.s);
    if (scored.length === 1 || scored[0].s > scored[1].s)
      return { kind: 'ok', item: scored[0].c, soft: relaxed || !!aKey };
    return { kind: 'amb', cands: pool.map(c => `${c.name}(${c.size})`) };
  }

  // ---------- SCM codes ----------
  const scm = [];
  {
    const wb = XLSX.readFile(path.join(DL, 'SCMItemCodes.xlsx'));
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    for (const r of rows.slice(1)) {
      const [type, name, uom, code] = r.map(x => String(x || '').trim());
      if (!name || !code) continue;
      scm.push({ name, size: mlOf(uom), code, hit: null });
    }
  }
  let scmOk = 0, scmAmb = 0, scmMiss = 0, scmSkip = 0;
  const scmMissSample = [], scmAmbList = [];
  for (const r of scm) {
    const m = match(r.name, r.size, false); // SCM codes are size-specific
    if (m.kind === 'ok') {
      if (m.item.scm_item_code) { scmSkip++; continue; }
      r.hit = m.item; scmOk++;
    } else if (m.kind === 'amb') { scmAmb++; if (scmAmbList.length < 20) scmAmbList.push(`${r.name} [${r.size}] -> ${m.cands.join(' / ')}`); }
    else { scmMiss++; if (scmMissSample.length < 30) scmMissSample.push(`${r.name} [${r.size || '?'}]`); }
  }
  console.log(`SCM: ${scm.length} codes | match ${scmOk} | amb ${scmAmb} | miss ${scmMiss} | already-set ${scmSkip}`);
  if (scmAmbList.length) console.log(' amb:', scmAmbList.join('\n  '));
  if (scmMissSample.length) console.log(' miss:', scmMissSample.join('\n  '));

  // ---------- MRP (excise stockbrnd: '[B] Excise Rate' rows = per-unit MRP) ----------
  const mrps = [];
  for (const f of ['IMFL MRP.xlsx', 'BEER MRP.xlsx']) {
    const wb = XLSX.readFile(path.join(DL, f));
    const sh = wb.Sheets['stockbrnd'];
    if (!sh) { console.log(`!! ${f} has no stockbrnd sheet`); continue; }
    const rows = XLSX.utils.sheet_to_json(sh, { header: 1, defval: '' });
    for (const r of rows.slice(1)) {
      if (String(r[3] || '').trim() !== '[B] Excise Rate') continue;
      const size = Number(r[1]) || null, rate = Number(r[2]) || 0, brand = String(r[4] || '').trim();
      if (brand && rate > 0) mrps.push({ src: f, brand, size, rate, hit: null });
    }
  }
  let mOk = 0, mAmb = 0, mMiss = 0, mSame = 0;
  const mAmbList = [], mMissList = [];
  for (const r of mrps) {
    const m = match(r.brand, r.size);
    if (m.kind === 'ok') {
      if (Number(m.item.mrp) === r.rate) { mSame++; continue; }
      r.hit = m.item; mOk++;
    } else if (m.kind === 'amb') { mAmb++; mAmbList.push(`${r.brand} [${r.size}] -> ${m.cands.join(' / ')}`); }
    else { mMiss++; mMissList.push(`${r.brand} [${r.size || '?'}] = ${r.rate}`); }
  }
  console.log(`\nMRP: ${mrps.length} rates | match ${mOk} | same ${mSame} | amb ${mAmb} | miss ${mMiss}`);
  if (mAmbList.length) console.log(' amb:', mAmbList.join('\n  '));
  if (mMissList.length) console.log(' miss:', mMissList.join('\n  '));

  if (!WRITE) { console.log('\n--dry-run (pass --write to apply)'); return; }

  const bak = DB.replace(/\.db$/, `-pre-scm-mrp-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
  fs.copyFileSync(DB, bak);
  console.log('backup:', bak);

  db.exec('BEGIN');
  try {
    const up = db.prepare("UPDATE inventory_items SET scm_item_code=?, updated_at=datetime('now','localtime') WHERE id=? AND (scm_item_code IS NULL OR scm_item_code='')");
    let n = 0;
    for (const r of scm) if (r.hit) { up.run([r.code, r.hit.id]); n += db.getRowsModified(); }
    up.free();
    console.log(`scm_item_code set: ${n}`);

    const um = db.prepare("UPDATE inventory_items SET mrp=?, updated_at=datetime('now','localtime') WHERE id=?");
    n = 0;
    for (const r of mrps) if (r.hit) { um.run([r.rate, r.hit.id]); n += db.getRowsModified(); }
    um.free();
    console.log(`mrp set: ${n}`);

    // Floor -> price tier for POS billing. Parcel is picked by order_type
    // (takeaway/delivery), not by floor.
    db.run("INSERT OR REPLACE INTO settings (key,value) VALUES ('area_price_map', ?)",
      [JSON.stringify({ AC: 'ac', Hut: 'hut', Counter: 'counter', Lobby: '', Restaurant: 'restaurant', _parcel: 'parcel' })]);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  fs.writeFileSync(DB, Buffer.from(db.export()));
  console.log('DB saved');
}

main().catch(e => { console.error('FAILED:', e); process.exit(1); });
