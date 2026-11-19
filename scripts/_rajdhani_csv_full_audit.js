// Row-by-row audit: every CSV row -> resolved SKU -> stock now in ready DB.
// Reports coverage, unmatched rows, and stock mismatches. Audit only.
const fs = require('fs');
const initSqlJs = require('sql.js');
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const CSV_PATH = 'C:/Users/sachR/Downloads/Hotel_Rajdhani_Stock_Sales_01-15Apr2026.csv';

const ALIAS = {
  'ib': 'imperialbluewhisky', 'mc': 'mcdowellsno1whisky', 'mdr': 'mcdowellsno1rum',
  'omr': 'oldmonkrum', 'rs': 'royalstagwhisky', 'rsb': 'royalstagbarrelselectwhisky',
  'rc': 'royalchallengewhisky', 'rcb': 'royalchallengebeer', 'rg': 'royalgreenwhisky',
  'blp': 'blenderspridewhisky', 'bp': 'bagpiperwhisky', 'dsp': 'dspblackwhisky',
  'sign': 'signaturewhisky', 'anti': 'antiquitybluewhisky', 'bdblack': 'blackdogblackwhisky',
  'bdgold': 'blackdoggoldwhisky', 'blackwhite': 'blackwhitewhisky',
  'blacklabel': 'johnniewalkerblacklabel', 'redlabel': 'johnniewalkerredlabel',
  'jwblonde': 'jwblondewhisky', 'chivas': 'chivasregalwhisky', 'americanpride': 'americanpridewhisky',
  'oaksmith': 'oaksmithwhisky', 'oaksmithgold': 'oaksmithgoldwhisky', 'oakenglow': 'oakenglowwhisky',
  'singleton': 'singletonwhisky', 'glenwalk': 'theglenwalkscotchwhisky', 'vat': 'vat69whisky',
  'masterdelight': 'mastersdelightwhisky', 'classicgold': 'classicgoldwhisky',
  'vulcanblue': 'vulcanbluewhisky', 'derbyspecial': 'derbyspecialdeluxewhisky',
  'iconicwhite': 'iconiqwhitewhisky', 'royalsign': 'royalsignwhisky', 'brownman': 'brownmanwhisky',
  'edition': 'editionwhisky', 'sidus': 'siduswhisky', 'papa': 'papawhisky',
  'drbrandy': 'doctorsbrandy', 'drygin': 'drygin', 'gm': 'grandmaster',
  'goldmedalrum': 'goldmedalrum', 'goldmedalvodka': 'goldmedalvodka', 'goldmedalwhisky': 'goldmedalwhisky',
  'rockfordc': 'rockfordclassicwhisky', 'rockfordr': 'rockfordreservewhisky', 'xclamation': 'xclamation',
  'alfabullrum': 'alfabullrum', 'darkrum': 'darkrum', 'puredelight': 'puredelightvodka',
  'sealinkvodka': 'sealinkvodka', 'smiranoff': 'smirnoffvodka', 'abcitron': 'absolutcitronvodka',
  'mmvodka': 'magicmomentsvodka', 'wm': 'whitemischiefvodka', 'rv': 'romanovvodka', 'vodka': 'vodka',
  'amstel': 'amstelbeer', 'bud': 'budweiserbeer', 'budm': 'budweisermagnumbeer',
  'canon': 'cannon10000beer', 'highvoltagebeer': 'highvoltagesuperstrongbeer',
  'kf': 'kingfisherbeer', 'lp': 'londonpilsnerbeer', 'tuborg': 'tuborgstrongbeer',
  '100piper': '100pipersscotchwhisky', 'barrel24': 'barrel24premiumwhisky',
  'cd250ml': '__direct__', 'cd600ml': '__direct__', 'soda250ml': '__direct__', 'soda750ml': '__direct__',
  'water1ltr': '__direct__', 'water500ml': '__direct__', 'snx': '__direct__', 'gf20': '__direct__',
};
const DIRECT = { 'cd250ml': 109, 'cd600ml': 225, 'soda250ml': 110, 'soda750ml': 226, 'water1ltr': 227, 'water500ml': 108, 'snx': 111, 'gf20': 112 };
const CREATED = { // csvName norm -> new inv id (from build run)
  'maderawine': 385, 'sulawines': 386, 'omrcoffee': 387, 'monstercd': 388,
  'kingfisherultra': 389, 'redbull': 390, 'smiranoff180mlall': 391,
};

function splitItem(name) {
  const m = String(name).replace(/\s+/g, ' ').trim();
  const sizeM = m.match(/(\d+)\s*(ML|LTR)?\s*$/i);
  if (sizeM) {
    let size = +sizeM[1];
    if (/LTR/i.test(sizeM[2] || '') && size < 100) size *= 1000;
    return { stem: norm(m.slice(0, sizeM.index)), size };
  }
  return { stem: norm(m), size: null };
}

(async () => {
  const S = await initSqlJs();
  const d = new S.Database(fs.readFileSync('C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db'));
  const q = s => { const r = d.exec(s); return r.length ? r[0].values : []; };

  const inv = q('SELECT id, name, bottle_size_ml, current_stock, (SELECT price FROM menu_items m WHERE m.inventory_item_id=i.id AND m.peg_size_ml IS NULL LIMIT 1) FROM inventory_items i');
  const invById = new Map(inv.map(r => [r[0], r]));
  const invByStemSize = new Map();
  for (const r of inv) {
    const st = norm(String(r[1]).replace(/\s*\d+\s*(ml|ltr)\s*$/i, ''));
    if (!invByStemSize.has(st)) invByStemSize.set(st, []);
    invByStemSize.get(st).push(r);
  }

  const lines = fs.readFileSync(CSV_PATH, 'utf8').split(/\r?\n/);
  let header = null;
  let matched = 0, unmatched = 0, created = 0, csvClosing = 0, dbStock = 0, csvSales = 0, csvAmount = 0;
  const bad = [];

  console.log('SR | CSV ITEM | O | R | T | S | C | RATE | AMT  ->  DB item / stock now');
  console.log('-'.repeat(120));
  for (const line of lines) {
    if (!line.trim()) continue;
    const c = line.split(',');
    if (/^SR_NO/i.test(c[0])) { header = c.join(','); console.log('HEADER:', header); console.log('-'.repeat(120)); continue; }
    if (/,TOTAL,/i.test(line)) { console.log(line); continue; }
    if (c.length < 8) continue;
    const [sr, item, open, recv, tot, sold, close, rate, amt] = c;
    csvClosing += +close || 0; csvSales += +sold || 0; csvAmount += +amt || 0;

    let invId = DIRECT[norm(item)] || CREATED[norm(item)];
    if (!invId) {
      const { stem, size } = splitItem(item);
      const aliasStem = ALIAS[stem] || stem;
      const cands = aliasStem === '__direct__' ? [] : (invByStemSize.get(aliasStem) || []);
      const hit = cands.find(x => x[2] === size) || (size == null && cands.length === 1 ? cands[0] : null);
      if (hit) invId = hit[0];
    }
    const row = `${String(sr).padStart(3)} | ${item.padEnd(28)} | ${open.padStart(3)} | ${recv.padStart(3)} | ${tot.padStart(3)} | ${sold.padStart(4)} | ${String(close).padStart(5)} | ${String(rate).padStart(4)} | ${String(amt).padStart(6)}`;
    if (!invId) {
      unmatched++;
      console.log(row + '  ->  ✗ NO SKU');
      if (norm(item) && !/unnamed/i.test(item)) bad.push(`${item} (close ${close})`);
      continue;
    }
    const dr = invById.get(invId);
    if (!dr) { unmatched++; console.log(row + `  ->  ✗ resolved id ${invId} not in inventory`); continue; }
    const ok = Math.abs((dr[3] || 0) - (+close || 0)) < 0.001;
    if (!ok) bad.push(`${item}: CSV close ${close} != DB ${dr[3]}`);
    if (ok) matched++; else unmatched++;
    dbStock += dr[3] || 0;
    console.log(row + `  ->  ${ok ? '✓' : '✗'} ${dr[1]} stock=${dr[3]} price=₹${dr[4] ?? '-'}`);
  }
  console.log('='.repeat(120));
  console.log(`rows matched-exact: ${matched} | not-exact/unmatched: ${unmatched} | items created: ${created}`);
  console.log(`CSV closing total: ${csvClosing} | DB stock on matched rows: ${dbStock}`);
  console.log(`CSV sales total: ${csvSales} | CSV sales amount: ₹${csvAmount}`);
  if (bad.length) { console.log('MISMATCHES:'); bad.forEach(b => console.log(' ', b)); } else console.log('zero mismatches');
  d.close();
})();
