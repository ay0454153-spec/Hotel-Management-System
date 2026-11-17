// scripts/_patch_users_role_preset.js — inserts preset re-baseline logic into
// users:update (role change re-baselines stored preset to the new role).
const fs = require('fs');
const f = 'electron/ipc/users.js';
let s = fs.readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const anchor = "      const role = data.role !== undefined ? data.role : keep.role;";
const idx = s.indexOf(anchor);
if (idx < 0) { console.log('ANCHOR NOT FOUND'); process.exit(1); }
const lines = [
  "      const role = data.role !== undefined ? data.role : keep.role;",
  "      // Role change re-baselines the stored preset to the new role — the",
  "      // owner's overrides survive, the stale preset doesn't.",
  "      if (role !== keep.role && role !== 'owner' && keep.role !== 'owner') {",
  "        try {",
  "          const pStmt = db.prepare('SELECT permissions FROM users WHERE id=?');",
  "          pStmt.bind([id]);",
  "          const prow = pStmt.step() ? pStmt.getAsObject() : null;",
  "          pStmt.free();",
  "          if (prow?.permissions) {",
  "            const p = JSON.parse(prow.permissions);",
  "            p.preset = role;",
  "            db.run('UPDATE users SET permissions=? WHERE id=?', [JSON.stringify(p), id]);",
  "          }",
  "        } catch (_) { /* malformed permissions — leave as-is */ }",
  "      }",
];
s = s.slice(0, idx) + lines.join(eol) + s.slice(idx + anchor.length);
fs.writeFileSync(f, s);
console.log('PATCHED');
