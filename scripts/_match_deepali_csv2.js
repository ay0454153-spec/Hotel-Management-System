// scripts/_match_deepali_csv2.js — map physical-count CSV rows → inventory_items. READ-ONLY.
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const DB_PATH = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794905287062.db';
const CSV_PATH = 'C:\\Users\\sachR\\Downloads\\HotelBarDost_Bar-Stock-2026-11-16.csv';
const OUT = path.join(__dirname, '_match_deepali_csv2_out.json');

const mlOf = (s) => { const m = String(s || '').toLowerCase().match(/(\d{2,4})\s*ml/); return m ? +m[1] : null; };

// tokens: light normalization — keep SKU discriminators (pet/can/red/blue/gold/strong/mild...)
const toks = (s) => String(s || '')
  .toLowerCase().replace(/[`'´]/g, "'")
  .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
  .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  .split(' ')
  .filter(t => t && t !== 'ml' && !/^\d+$/.test(t) && !/^\d+ml$/.test(t) && !['the', 'a', 'of', 'and', "'s", 's'].includes(t));

const keyOf = (s) => toks(s).sort().join(' ');

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const g = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };

  const inv = g(`SELECT id,name,bottle_size_ml,category,excise_class,origin,mrp,scm_item_code
    FROM inventory_items WHERE is_liquor=1`)
    .map(r => ({ id: r[0], name: r[1], size: r[2], cat: r[3], cls: r[4], origin: r[5], mrp: r[6], scm: r[7] }));
  const invById = new Map(inv.map(i => [i.id, i]));

  const sealed = g(`SELECT mi.id, mi.name, mi.peg_size_ml, mi.inventory_item_id, i.bottle_size_ml
    FROM menu_items mi JOIN inventory_items i ON i.id = mi.inventory_item_id
    WHERE i.is_liquor = 1 AND (mi.peg_size_ml IS NULL OR mi.peg_size_ml = i.bottle_size_ml)`)
    .map(r => ({ mid: r[0], name: r[1], peg: r[2], invId: r[3], bsize: r[4] }));

  const sealedKey = new Map();
  sealed.forEach(m => {
    const k = keyOf(m.name) + '|' + (m.bsize || '?');
    if (!sealedKey.has(k)) sealedKey.set(k, []);
    sealedKey.get(k).push(m);
  });
  const invKey = new Map();
  inv.forEach(i => {
    const k = keyOf(i.name) + '|' + (i.size || '?');
    if (!invKey.has(k)) invKey.set(k, []);
    invKey.get(k).push(i);
  });

  const subset = (csvToks, csvSize) => {
    const out = [];
    for (const i of inv) {
      if (i.size !== csvSize) continue;
      const it = new Set(toks(i.name));
      const ct = new Set(csvToks);
      if (ct.size && [...ct].every(t => it.has(t))) out.push({ id: i.id, extra: it.size - ct.size });
    }
    out.sort((a, b) => a.extra - b.extra);
    return out;
  };
  const overlap = (csvToks, csvSize) => {
    const out = [];
    const ct = new Set(csvToks);
    for (const i of inv) {
      if (i.size !== csvSize) continue;
      const it = new Set(toks(i.name));
      const common = [...ct].filter(t => it.has(t)).length;
      if (common) out.push({ id: i.id, score: common / ct.size, common });
    }
    out.sort((a, b) => b.score - a.score || a.common - b.common);
    return out;
  };

  const lines = fs.readFileSync(CSV_PATH, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const rows = lines.slice(1).map(ln => {
    const c = ln.split(',');
    const num = v => { const n = parseFloat(String(v || '').trim()); return isNaN(n) ? 0 : n; };
    return {
      brand: c[0].trim(), category: (c[1] || '').trim(), size: (c[2] || '').trim(),
      sizeMl: mlOf(c[2]) || mlOf(c[0]),
      tpC: num(c[3]), tpG: num(c[4]), ntpC: num(c[5]), ntpG: num(c[6]), adj: num(c[7]),
    };
  }).filter(r => r.brand);

  const res = [];
  for (const r of rows) {
    const ct = toks(r.brand);
    const k = keyOf(r.brand) + '|' + (r.sizeMl || '?');
    let invIds = [], how = '', note = '';
    let hits = sealedKey.get(k) || [];
    if (hits.length) { how = 'sealed'; invIds = [...new Set(hits.map(h => h.invId))]; }
    if (!invIds.length) { hits = invKey.get(k) || []; if (hits.length) { how = 'inv'; invIds = hits.map(h => h.id); } }
    if (!invIds.length) {
      const sub = subset(ct, r.sizeMl);
      if (sub.length && (sub.length === 1 || sub[0].extra < sub[1].extra)) { how = 'subset'; invIds = [sub[0].id]; }
      else if (sub.length > 1) { how = 'subset-multi'; invIds = sub.map(s => s.id); note = 'tie:' + sub.map(s => `${s.id}(${s.extra})`).join(','); }
    }
    if (!invIds.length) {
      const ov = overlap(ct, r.sizeMl);
      if (ov.length && ov[0].score >= 0.6 && (ov.length === 1 || ov[0].score > ov[1].score)) { how = 'fuzzy'; invIds = [ov[0].id]; note = `score=${ov[0].score.toFixed(2)}`; }
      else if (ov.length) { how = 'fuzzy-multi'; invIds = ov.slice(0, 4).map(o => o.id); note = ov.slice(0, 4).map(o => `${o.id}@${o.score.toFixed(2)}`).join(','); }
    }
    res.push({ ...r, how, invIds, items: invIds.map(id => { const i = invById.get(id); return i ? `${i.id}:${i.name}` : null; }), note });
  }

  const byInv = new Map();
  res.forEach((r, i) => { if (r.invIds.length === 1) { const id = r.invIds[0]; if (!byInv.has(id)) byInv.set(id, []); byInv.get(id).push(i); } });
  const shared = [...byInv.entries()].filter(([, v]) => v.length > 1);

  const unmatched = res.filter(r => !r.invIds.length);
  const multi = res.filter(r => r.invIds.length > 1);
  const out = { total: res.length, matched1: res.filter(r => r.invIds.length === 1).length, unmatched, multi, shared, rows: res };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

  console.log(`rows=${res.length} single-match=${out.matched1} multi=${multi.length} unmatched=${unmatched.length} shared-inv=${shared.length}`);
  const fmt = (r, i) => `${String(i).padStart(3)} | ${r.brand} [${r.category}/${r.sizeMl}ml] tpC=${r.tpC} tpG=${r.tpG} ntpC=${r.ntpC} ntpG=${r.ntpG} adj=${r.adj} => ${r.how} ${r.invIds.join(',') || '-'} ${r.items.filter(Boolean).join(' || ')} ${r.note}`;
  console.log('\n--- MULTI ---'); multi.forEach(r => console.log(fmt(r, res.indexOf(r))));
  console.log('\n--- UNMATCHED ---'); unmatched.forEach(r => console.log(fmt(r, res.indexOf(r))));
  console.log('\n--- SHARED INV ---');
  shared.forEach(([id, idxs]) => console.log(`  inv ${id} ${invById.get(id).name} <= rows ${idxs.join(', ')} (${idxs.map(x => res[x].brand).join(' + ')})`));
  console.log('\nWrote', OUT);
});
