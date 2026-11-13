// Audit: extract current godown closing + counter NTP, match to sarovar inventory_items.
const XLSX = require('xlsx');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

// ---------- 1. Godown book ----------
const wb = XLSX.readFile('C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx');
const ws = wb.Sheets['ClosingStock'];
const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

// Day blocks start at col 4? Header r0 has dates at cols 4,8,12... r1 has
// sublabels at 2..5 (Opening/Receiving/Sale/Closing) repeating every 4.
// Map: date header col -> {open,recv,sale,close} cols = dateCol-2..dateCol+1
const dateRow = rows[0];
const dayBlocks = [];
for (let c = 0; c < dateRow.length; c++) {
  const v = dateRow[c];
  if (typeof v === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(v.trim())) {
    dayBlocks.push({ date: v.trim(), open: c - 2, recv: c - 1, sale: c, close: c + 1 });
  }
}
console.log('day blocks found:', dayBlocks.length, 'first:', JSON.stringify(dayBlocks[0]), 'last:', JSON.stringify(dayBlocks[dayBlocks.length - 1]));

// For each item row, current godown qty = Closing of the LAST day block that
// has any data (closing non-empty, else fall back to previous closing chain).
const items = [];
for (let i = 2; i < rows.length; i++) {
  const r = rows[i];
  const name = String(r[0] || '').trim();
  if (!name) continue;
  let lastClose = null, lastDate = null, lastBlockIdx = -1;
  dayBlocks.forEach((b, bi) => {
    const c = r[b.close];
    const hasAny = [b.open, b.recv, b.sale, b.close].some((cc) => r[cc] !== '' && r[cc] != null);
    if (hasAny) { lastBlockIdx = bi; lastDate = b.date; lastClose = c === '' || c == null ? null : Number(c); }
  });
  // if last block's Closing empty, take Opening of that block or prev closing
  if (lastClose == null && lastBlockIdx >= 0) {
    const b = dayBlocks[lastBlockIdx];
    lastClose = r[b.open] !== '' && r[b.open] != null ? Number(r[b.open]) : (r[1] !== '' ? null : 0);
  }
  items.push({ row: i, name, qtySize: r[1], godown: lastClose, asOf: lastDate });
}
const withStock = items.filter((it) => it.godown > 0);
console.log('item rows:', items.length, '| with godown>0:', withStock.length);
withStock.slice(0, 50).forEach((it) => console.log(` ${it.name}  [${it.qtySize}]  godown=${it.godown} asOf=${it.asOf}`));
if (withStock.length > 50) console.log(` ... +${withStock.length - 50} more`);

// ---------- 2. Counter NTP ----------
const cwb = XLSX.readFile('C:/Users/sachR/Downloads/counter ntp.xlsx');
const crows = XLSX.utils.sheet_to_json(cwb.Sheets[cwb.SheetNames[0]], { header: 1, defval: '' });
const counterNtp = crows.filter((r) => String(r[0] || '').trim()).map((r) => ({ name: String(r[0]).trim(), qty: Number(r[1] || 0) }));
console.log('\ncounter NTP:', JSON.stringify(counterNtp));

// ---------- 3. Match to DB ----------
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const invRows = db.exec(`SELECT id, name, store_stock, counter_stock, current_stock, bottle_size_ml, scm_item_code
    FROM inventory_items WHERE is_liquor=1`);
  const inv = invRows[0].values.map((v) => ({ id: v[0], name: v[1], store: v[2], counter: v[3], cur: v[4], size: v[5], scm: v[6] }));
  console.log('\nDB liquor SKUs:', inv.length);

  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const invByNorm = new Map();
  inv.forEach((it) => {
    const k = norm(it.name);
    if (!invByNorm.has(k)) invByNorm.set(k, []);
    invByNorm.get(k).push(it);
  });

  const tryMatch = (rawName, size) => {
    const n = norm(rawName);
    if (invByNorm.has(n)) return invByNorm.get(n)[0];
    // token-subset match: all DB-name tokens present in sheet name or vice versa
    const sheetTokens = new Set(n.split(' '));
    let best = null;
    for (const it of inv) {
      const dTokens = new Set(norm(it.name).split(' '));
      const sub = [...dTokens].every((t) => sheetTokens.has(t));
      const sup = [...sheetTokens].every((t) => dTokens.has(t));
      if (sub || sup) { best = it; break; }
    }
    return best;
  };

  console.log('\n=== MATCH REPORT (godown>0 rows) ===');
  let matched = 0, unmatched = [];
  const plan = [];
  for (const it of withStock) {
    const m = tryMatch(it.name);
    if (m) {
      matched++;
      plan.push({ sheet: it.name, invId: m.id, invName: m.name, godown: it.godown, curStore: m.store, curCounter: m.counter });
      if (m.store || m.counter) console.log(` MATCH-WARN ${it.name} -> ${m.name} (id ${m.id}) godown=${it.godown} but DB already store=${m.store} counter=${m.counter}`);
    } else {
      unmatched.push(it);
    }
  }
  console.log(`matched: ${matched}/${withStock.length}`);
  if (unmatched.length) {
    console.log('UNMATCHED:');
    unmatched.forEach((u) => console.log(`  ${u.name} [${u.qtySize}] godown=${u.godown}`));
  }

  console.log('\n=== COUNTER NTP MATCH ===');
  for (const c of counterNtp) {
    const m = tryMatch(c.name);
    console.log(` ${c.name} x${c.qty} -> ${m ? `${m.name} (id ${m.id}) counter=${m.counter}` : 'NO MATCH'}`);
  }

  // current nonzero stock snapshot
  const nz = inv.filter((i) => i.store || i.counter);
  console.log('\nDB items already holding stock:', nz.length);
  nz.slice(0, 30).forEach((i) => console.log(`  ${i.name}: store=${i.store} counter=${i.counter}`));

  fs.writeFileSync(path.join(__dirname, '_godown_plan.json'), JSON.stringify({ withStock, plan, unmatched, counterNtp }, null, 2));
  console.log('\nplan written scripts/_godown_plan.json');
  db.close();
});
