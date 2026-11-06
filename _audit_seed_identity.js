// Seed identity audit — which client's data is baked into resources/seed + the installer
const fs = require('fs'), os = require('os'), path = require('path');
(async () => {
  const SQL = await require('sql.js')();
  const probe = (label, p) => {
    if (!fs.existsSync(p)) { console.log(`${label}: MISSING ${p}`); return; }
    try {
      const db = new SQL.Database(fs.readFileSync(p));
      const q1 = (q) => { try { const st = db.prepare(q); let v; if (st.step()) v = Object.values(st.getAsObject())[0]; st.free(); return v; } catch { return 'n/a'; } };
      const name = q1(`SELECT value FROM settings WHERE key='restaurant_name'`);
      const menu = q1(`SELECT COUNT(*) FROM menu_items`);
      const inv = q1(`SELECT COUNT(*) FROM inventory_items`);
      const bills = q1(`SELECT COUNT(*) FROM bills`);
      const ver = q1(`SELECT MAX(version) FROM schema_version`);
      const dist = q1(`SELECT value FROM settings WHERE key='excise_district'`);
      const upi = q1(`SELECT value FROM settings WHERE key='upi_id'`);
      const peg = q1(`SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL`);
      const ext = q1(`SELECT COUNT(external_id) FROM menu_items`);
      const sample = (() => { try { const st = db.prepare(`SELECT name FROM menu_items WHERE name LIKE '%Glenwalk%' OR name LIKE '%Pipers%' LIMIT 4`); const o = []; while (st.step()) o.push(st.getAsObject().name); st.free(); return o.join(', '); } catch { return 'n/a'; } })();
      console.log(`${label}\n  name=${name} | district=${dist} | upi=${upi}\n  menu=${menu} inv=${inv} bills=${bills} pegs=${peg} ext_id=${ext} schema=v${ver}\n  sample: ${sample}`);
      db.close();
    } catch (e) { console.log(`${label}: ERR ${e.message}`); }
  };
  const appdata = path.join(os.homedir(), 'AppData/Roaming/samindra/clients');
  probe('== resources/seed (repo) ==', 'resources/seed/samindra.db');
  probe('== dist-electron/win-unpacked seed (IN INSTALLER) ==', 'dist-electron/win-unpacked/resources/seed/samindra.db');
  probe('== clients/sarovar (live) ==', path.join(appdata, 'sarovar/samindra.db'));
  probe('== clients/deepali ==', path.join(appdata, 'deepali/samindra.db'));
  probe('== clients/prince ==', path.join(appdata, 'prince/samindra.db'));
  // also check client.json active key
  try { console.log('== client.json ==', fs.readFileSync(path.join(os.homedir(), 'AppData/Roaming/samindra/client.json'), 'utf8')); } catch (e) { console.log('client.json:', e.message); }
})();
