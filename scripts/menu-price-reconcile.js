// scripts/menu-price-reconcile.js — READ-ONLY identity reconciliation.
// Compares three datasets and NEVER writes to the DB:
//   A = Restaurant_Menu.xlsx        (173 client pricing rows)
//   B = live DB menu_items          (377)
//   C = Recipe_Report_*.xls         (279 imported client menu/recipe items)
// Usage: node scripts/menu-price-reconcile.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const XLSX = require('xlsx');
const { parseRecipeFile } = require('../electron/utils/clientImportParser');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const MENU_XLSX = 'C:/Users/sachR/Downloads/Restaurant_Menu.xlsx';
const RECIPE_XLS = 'C:/Users/sachR/Downloads/Recipe_Report_2026_09_16_04_28_17.xls';

// ---- normalization (comparison only; originals preserved) ----
const norm = (s) => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
// aggressive form for CANDIDATE detection only — never an auto-match
const squash = (s) => norm(s).replace(/[^a-z0-9]/g, '');

// Deterministic abbreviation / spelling alias map. This is a FIXED token
// substitution (documented, auditable) — NOT probabilistic fuzzy matching.
// Portion tokens (half/full/qtr) are intentionally NOT aliased so that
// "Chicken Biryani" never equals "Chicken Biryani Full".
const ALIAS = {
  chi: 'chicken', chicken: 'chicken',
  gav: 'gavran', gavran: 'gavran', kombda: 'chicken',
  veg: 'veg', 'veg.': 'veg',
  matar: 'mutter', mutter: 'mutter', matter: 'mutter',
  soyabin: 'soyabean', soya: 'soyabean',
  baingan: 'baigan', baigon: 'baigan', baigan: 'baigan', brinjal: 'baigan',
  nagali: 'nagli', nagli: 'nagli', nachni: 'nagli',
  allu: 'aloo', aloo: 'aloo', alu: 'aloo', potato: 'aloo',
  chilly: 'chilli', chilli: 'chilli', chili: 'chilli',
  cofee: 'coffee', coffee: 'coffee',
  simla: 'shimla', shimla: 'shimla', capsicum: 'shimla',
  omlet: 'omelette', omelette: 'omelette', omelet: 'omelette',
  burge: 'burger', burger: 'burger',
  manchaun: 'manchow', manchow: 'manchow',
  haidrabadi: 'hyderabadi', hyderabadi: 'hyderabadi',
  shezwan: 'schezwan', schezwan: 'schezwan', schezuan: 'schezwan', sezwan: 'schezwan',
  tripal: 'triple', triple: 'triple',
  pakoda: 'pakora', pakora: 'pakora',
  bhaji: 'bhaji', bhaji2: 'bhaji', bhurgi: 'bhurji', bhurji: 'bhurji',
  bhunna: 'bhuna', bhuna: 'bhuna',
  papad: 'papad', papadum: 'papad',
  lollypop: 'lollipop', lollipop: 'lollipop', lolipop: 'lollipop',
  tanduri: 'tandoori', tandoori: 'tandoori',
  kabab: 'kebab', kebab: 'kebab',
  kari: 'curry', curry: 'curry',
  kofta: 'kofta',
  pithla: 'pithla', pithle: 'pithla',
  shengdana: 'peanut', peanut: 'peanut',
  chana: 'chana', channa: 'chana', chhole: 'chana', chole: 'chana',
  kanda: 'onion', onion: 'onion',
  finger: 'finger', chips: 'chips', fries: 'chips',
  bhendi: 'bhindi', bhindi: 'bhindi', okra: 'bhindi',
  palak: 'spinach', spinach: 'spinach',
  gobi: 'cauliflower', cauliflower: 'cauliflower',
  mushroom: 'mushroom', khumb: 'mushroom',
  kaju: 'cashew', cashew: 'cashew',
  dal: 'dal', daal: 'dal',
  tadka: 'tadka', fry: 'fry', fried: 'fry',
  masala: 'masala', roast: 'roast', roasted: 'roast',
  dry: 'dry', gravy: 'gravy', curry2: 'curry',
  plate: 'plate', 'per': 'per',
  boil: 'boiled', boiled: 'boiled',
  egg: 'egg', eggs: 'egg', anda: 'egg', andakari: 'egg curry',
  mutton: 'mutton', fish: 'fish', bombil: 'bombil', bombay: 'bombil',
  paneer: 'paneer', cottage: 'paneer',
  noodle: 'noodle', noodles: 'noodle',
  rice: 'rice', biryani: 'biryani', pulav: 'pulao', pulao: 'pulao',
  roti: 'roti', naan: 'naan', tandoor: 'tandoor',
  thali: 'thali', staff: 'staff',
  tea: 'tea', black: 'black', mineral: 'mineral', water: 'water',
  poha: 'poha', pohe: 'poha',
  wafers: 'wafers', snacks: 'snacks', glass: 'glass',
  crispy: 'crispy', crispi: 'crispy',
  charge: 'charge', kadhai: 'kadai', kadai: 'kadai', handi: 'handi',
  kolhapuri: 'kolhapuri', maratha: 'maratha', lasuni: 'lasooni', lasooni: 'lasooni',
  koli: 'koli', wada: 'wada', vada: 'wada',
  green: 'green', peas: 'peas', pic: 'peas', matki: 'matki', moth: 'matki',
  hot: 'hot', tawa: 'tawa', darbar: 'darbar', special: 'special',
  mix: 'mix', mixed: 'mix', plain: 'plain', steam: 'steamed', steamed: 'steamed',
  jeera: 'jeera', butter: 'butter', garlic: 'garlic', lehsun: 'garlic',
  hong: 'hong', kong: 'kong', sanghai: 'shanghai', shanghai: 'shanghai',
  singapuri: 'singapore', singapore: 'singapore', manchurian: 'manchurian',
  manchuria: 'manchurian', dum: 'dum', oil: 'oil', tava: 'tawa',
};
// singularize a token lightly (drop trailing 's' for >3 chars) then alias
function aliasToken(tok) {
  let t = tok;
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  return ALIAS[t] || t;
}
// canonical comparison key: tokenize, alias each token, sort multiset.
// Deterministic — identical result iff the two names are the same item under
// documented abbreviation/spelling/word-order variation.
function canon(s) {
  return norm(s)
    .replace(/[().,\/\-]/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(aliasToken)
    .sort()
    .join(' ');
}

function allRows(db, sql, params = []) {
  const st = db.prepare(sql); st.bind(params); const o = [];
  while (st.step()) o.push(st.getAsObject()); st.free(); return o;
}

// ---------- load A: pricing file ----------
function loadPricing(file) {
  const wb = XLSX.readFile(file, { cellDates: true });
  const ws = wb.Sheets['Menu'] || wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  // find header row containing Category/Item/Price
  let hi = rows.findIndex(r => r && r.some(c => /item/i.test(String(c || ''))) && r.some(c => /price/i.test(String(c || ''))));
  if (hi < 0) hi = 0;
  const head = rows[hi].map(c => norm(c));
  const ci = head.findIndex(h => /categor/.test(h));
  const ii = head.findIndex(h => /item/.test(h));
  const pi = head.findIndex(h => /price|rate|amt|amount/.test(h));
  const out = [];
  for (let r = hi + 1; r < rows.length; r++) {
    const row = rows[r]; if (!row) continue;
    const item = row[ii]; if (item == null || String(item).trim() === '') continue;
    out.push({
      category: row[ci] != null ? String(row[ci]).trim() : '',
      item: String(item).trim(),
      price: row[pi] != null ? Number(row[pi]) : null,
    });
  }
  return out;
}

// ---------- load B: DB menu items ----------
function loadDb(db) {
  return allRows(db, `
    SELECT m.id, m.name, m.price, m.category_id, m.category AS cat_text,
           c.name AS cat_name
    FROM menu_items m LEFT JOIN categories c ON m.category_id = c.id`);
}

// ---------- load C: recipe/menu source ----------
function loadRecipes(file) {
  const p = parseRecipeFile(file);
  return p.items.map(i => ({
    external_id: i.external_id, name: i.name, item_type: i.item_type,
    status: i.status, ing_count: i.ingredients.length,
    ingredients: i.ingredients,
  }));
}

// levenshtein for REVIEW candidates (display only)
function lev(a, b) {
  a = squash(a); b = squash(b);
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB_PATH));

  const A = loadPricing(MENU_XLSX);
  const B = loadDb(db);
  const C = loadRecipes(RECIPE_XLS);

  // integrity snapshot (read-only counts)
  const integrity = {};
  for (const t of ['menu_items', 'categories', 'inventory_items', 'bills', 'order_items', 'purchase_items', 'purchases', 'stock_movements', 'orders', 'bar_orders']) {
    try { integrity[t] = allRows(db, `SELECT COUNT(*) c FROM ${t}`)[0].c; } catch (e) { integrity[t] = 'n/a'; }
  }
  for (const t of ['recipes', 'recipe_ingredients', 'bill_items', 'customers']) {
    try { integrity[t] = allRows(db, `SELECT COUNT(*) c FROM ${t}`)[0].c; } catch (e) { integrity[t] = 'MISSING_TABLE'; }
  }

  // index B by normalized name AND by canonical (alias) key
  const bByName = new Map(), bByCanon = new Map();
  for (const m of B) {
    const k = norm(m.name);
    if (!bByName.has(k)) bByName.set(k, []);
    bByName.get(k).push(m);
    const ck = canon(m.name);
    if (!bByCanon.has(ck)) bByCanon.set(ck, []);
    bByCanon.get(ck).push(m);
  }
  // index C by normalized name AND by canonical key
  const cByName = new Map(), cByCanon = new Map();
  for (const r of C) {
    const k = norm(r.name);
    if (!cByName.has(k)) cByName.set(k, []);
    cByName.get(k).push(r);
    const ck = canon(r.name);
    if (!cByCanon.has(ck)) cByCanon.set(ck, []);
    cByCanon.get(ck).push(r);
  }

  const results = A.map(a => {
    const nA = norm(a.item);
    const cA = canon(a.item);
    const dbSame = bByName.get(nA) || [];          // exact normalized name
    const recSame = cByName.get(nA) || [];
    const dbAlias = bByCanon.get(cA) || [];         // deterministic alias match
    const recAlias = cByCanon.get(cA) || [];

    // category match within dbSame (use resolved category name = cat_name || cat_text)
    const catOf = (m) => norm(m.cat_name || m.cat_text || '');
    const dbCatMatch = dbSame.filter(m => catOf(m) === norm(a.category));

    // fuzzy candidate — REVIEW only, never auto-match
    let cand = null;
    if (dbSame.length === 0 && recSame.length === 0 && dbAlias.length === 0 && recAlias.length === 0) {
      let best = null, bestD = 1e9;
      for (const m of B) { const d = lev(a.item, m.name); if (d < bestD) { bestD = d; best = { name: m.name, _src: 'db' }; } }
      for (const r of C) { const d = lev(a.item, r.name); if (d < bestD) { bestD = d; best = { name: r.name, _src: 'recipe' }; } }
      if (best && bestD > 0 && bestD <= Math.max(2, Math.floor(squash(a.item).length * 0.25))) cand = { name: best.name, dist: bestD, src: best._src };
    }

    // ---- classification ----
    // Priority: exact DB > alias DB > exact recipe > alias recipe > fuzzy > none
    let cls, matchType, dbItem = null, recItem = null;
    const dbCand = dbSame.length ? dbSame : dbAlias;
    const recCand = recSame.length ? recSame : recAlias;
    const dbViaAlias = dbSame.length === 0 && dbAlias.length > 0;
    const recViaAlias = recSame.length === 0 && recAlias.length > 0;

    // recipe presence is reported independently of the primary classification
    if (recCand.length >= 1) recItem = recCand[0];

    if (dbCand.length > 1) { cls = 'AMBIGUOUS'; matchType = 'MULTI_DB'; dbItem = dbCand[0]; }
    else if (dbCand.length === 1) {
      dbItem = dbCand[0];
      if (dbCatMatch.length === 1) { cls = 'SAFE_EXISTING'; matchType = dbViaAlias ? 'ALIAS_ITEM_CAT' : 'EXACT_ITEM_CAT'; }
      else { cls = 'CATEGORY_DIFF'; matchType = dbViaAlias ? 'ALIAS_ITEM' : 'ITEM_ONLY'; }
    }
    else if (recCand.length > 1) { cls = 'AMBIGUOUS'; matchType = 'MULTI_RECIPE'; }
    else if (recCand.length === 1) {
      cls = 'SAFE_RECIPE_NOT_DB';
      matchType = recViaAlias ? 'ALIAS_RECIPE' : 'RECIPE_ONLY';
    }
    else if (cand) { cls = 'REVIEW'; matchType = 'FUZZY_CANDIDATE'; }
    else { cls = 'NO_MATCH'; matchType = 'NONE'; }

    return {
      client_cat: a.category, client_item: a.item, client_price: a.price,
      db_id: dbItem ? dbItem.id : null,
      db_item: dbItem ? dbItem.name : null,
      db_cat: dbItem ? (dbItem.cat_name || dbItem.cat_text) : null,
      db_price: dbItem ? dbItem.price : null,
      rec_name: recItem ? recItem.name : null,
      rec_ext: recItem ? recItem.external_id : null,
      rec_ing: recItem ? recItem.ing_count : null,
      cand,
      cls, matchType,
      price_action: dbItem == null ? null :
        (dbItem.price == null || dbItem.price === 0) ? 'CURRENTLY_UNPRICED' :
        (Number(dbItem.price) === Number(a.price) ? 'SAME' : 'PRICE_CHANGE'),
    };
  });

  const tally = {};
  for (const r of results) tally[r.cls] = (tally[r.cls] || 0) + 1;

  // ---- reverse: for each recipe item, does it have a DB menu_item and/or a pricing row? ----
  const aByCanon = new Map();
  for (const a of A) { const k = canon(a.item); if (!aByCanon.has(k)) aByCanon.set(k, []); aByCanon.get(k).push(a); }
  const recipeMap = C.map(r => {
    const ck = canon(r.name);
    const dbM = bByCanon.get(ck) || [];
    const prM = aByCanon.get(ck) || [];
    return {
      name: r.name, ext: r.external_id, ing: r.ing_count,
      in_db: dbM.length, db_id: dbM[0] ? dbM[0].id : null, db_cat: dbM[0] ? (dbM[0].cat_name || dbM[0].cat_text) : null,
      in_pricing: prM.length, pricing_item: prM[0] ? prM[0].item : null, pricing_price: prM[0] ? prM[0].price : null,
    };
  });
  const recInDb = recipeMap.filter(r => r.in_db > 0).length;
  const recInPricing = recipeMap.filter(r => r.in_pricing > 0).length;
  const recNeither = recipeMap.filter(r => r.in_db === 0 && r.in_pricing === 0);

  const out = { counts: { A: A.length, B: B.length, C: C.length }, integrity, tally,
    recipeCoverage: { total: C.length, in_db: recInDb, in_pricing: recInPricing, neither: recNeither.length },
    results, recipeMap, recipeUncovered: recNeither };
  fs.writeFileSync(path.join(__dirname, 'reconcile-output.json'), JSON.stringify(out, null, 2));

  // ---- console summary ----
  console.log('A pricing rows:', A.length, '| B db items:', B.length, '| C recipe items:', C.length);
  console.log('INTEGRITY:', JSON.stringify(integrity));
  console.log('TALLY:', JSON.stringify(tally));
  console.log('RECIPE COVERAGE (of', C.length, '): in_db=' + recInDb, '| in_pricing=' + recInPricing, '| neither=' + recNeither.length);
  console.log('\n--- SAFE_EXISTING (exact item+cat) ---');
  results.filter(r => r.cls === 'SAFE_EXISTING').forEach(r => console.log(`  ${r.client_cat} | ${r.client_item} | ${r.client_price} -> [${r.db_id}] ${r.db_item} (${r.db_cat}) ${r.price_action}`));
  console.log('\n--- CATEGORY_DIFF (item match, cat differs) ---');
  results.filter(r => r.cls === 'CATEGORY_DIFF').forEach(r => console.log(`  ${r.client_cat} | ${r.client_item} | ${r.client_price} -> [${r.db_id}] ${r.db_item} (DB:${r.db_cat}) ${r.price_action}`));
  console.log('\n--- SAFE_RECIPE_NOT_DB ---');
  results.filter(r => r.cls === 'SAFE_RECIPE_NOT_DB').forEach(r => console.log(`  ${r.client_cat} | ${r.client_item} | ${r.client_price} -> recipe "${r.rec_name}" ing=${r.rec_ing}`));
  console.log('\n--- REVIEW (fuzzy candidate) ---');
  results.filter(r => r.cls === 'REVIEW').forEach(r => console.log(`  ${r.client_cat} | ${r.client_item} | ${r.client_price} ~ ${r.cand.name} (${r.cand.src},d=${r.cand.dist})`));
  console.log('\n--- AMBIGUOUS ---');
  results.filter(r => r.cls === 'AMBIGUOUS').forEach(r => console.log(`  ${r.client_cat} | ${r.client_item} | ${r.client_price}`));
  console.log('\n--- NO_MATCH count:', results.filter(r => r.cls === 'NO_MATCH').length);
  db.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
