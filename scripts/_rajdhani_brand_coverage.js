// Check ready DB coverage vs client backup brands (screenshot items) — audit only.
const fs = require('fs');
const initSqlJs = require('sql.js');
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

(async () => {
  const S = await initSqlJs();
  const ready = new S.Database(fs.readFileSync('C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db'));
  const cli = new S.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db'));
  const q = (d, s) => { const r = d.exec(s); return r.length ? r[0].values : []; };

  const readyInv = q(ready, 'SELECT id, name, bottle_size_ml FROM inventory_items');
  const readyMenu = q(ready, 'SELECT id, name, price FROM menu_items');
  const readyInvN = new Set(readyInv.map(r => norm(r[1])));
  const readyMenuN = new Set(readyMenu.map(r => norm(r[1])));

  // stem of each ready inv item (name minus size) for fuzzy brand check
  const readyStems = new Set(readyInv.map(r => norm(String(r[1]).replace(/\s*\d+\s*(ml|ltr)\s*$/i, ''))));

  console.log('=== brands on his screen — present in ready DB? ===');
  const probes = ['bacardi', 'mumbaimalt', 'teacher', 'jameson', 'ocpet', 'kingsteven', 'dewar', 'ballantine', 'absolut', 'magicmoments', 'allseason', 'royalgreen', 'classicgold', 'derby', 'iconiq', 'mcdowell'];
  for (const p of probes) {
    const hits = readyInv.filter(r => norm(r[1]).includes(p)).map(r => r[1]);
    console.log(` ${p.padEnd(14)}: ${hits.length ? hits.slice(0, 4).join(' ; ') : 'MISSING'}`);
  }

  console.log('\n=== client backup inventory NOT in ready DB (by stem) ===');
  const cliInv = q(cli, 'SELECT name FROM inventory_items');
  const miss = [];
  for (const [n] of cliInv) {
    const stem = norm(String(n).replace(/\s*\d+\s*(ml|ltr)?\s*$/i, ''));
    if (!readyInvN.has(norm(n)) && ![...readyStems].some(s => s === stem || (stem.length > 4 && s.includes(stem)) || (s.length > 4 && stem.includes(s)))) miss.push(n);
  }
  console.log(miss.length, 'items');
  miss.forEach(m => console.log('  ', m));

  console.log('\n=== client menu items NOT in ready DB ===');
  const cliMenu = q(cli, 'SELECT name, price FROM menu_items');
  const missM = [];
  for (const [n, pr] of cliMenu) {
    const stem = norm(String(n).replace(/\s*\d+\s*(ml|ltr)?\s*$/i, ''));
    if (!readyMenuN.has(norm(n)) && ![...readyStems].some(s => s === stem || (stem.length > 4 && s.includes(stem)) || (s.length > 4 && stem.includes(s)))) missM.push(`${n} ₹${pr}`);
  }
  console.log(missM.length, 'items');
  missM.forEach(m => console.log('  ', m));
  ready.close(); cli.close();
})();
