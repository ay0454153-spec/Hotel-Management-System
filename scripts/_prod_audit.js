// Prod-readiness audit for the nashik port — read-only.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const issues = [];

// 1. Every .js file that CALLS deniedFor(/permGate( must import it from guard.
const scanDirs = ['electron/ipc', 'electron/utils', 'electron/lan',
  'services/commercial', 'services/excise', 'services/register', 'services/cloud'];
for (const d of scanDirs) {
  const dir = path.join(root, d);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const p = path.join(dir, f);
    const c = fs.readFileSync(p, 'utf8');
    for (const fn of ['deniedFor', 'permGate']) {
      const uses = (c.match(new RegExp('\\b' + fn + '\\s*\\(', 'g')) || []).length;
      if (!uses) continue;
      const guardLines = (c.match(/require\([^)]*guard[^)]*\)/g) || []).join(' ');
      const decl = (c.match(/const\s*\{([^}]*)\}\s*=\s*require\([^)]*guard[^)]*\)/g) || []).join(' ');
      if (!new RegExp('\\b' + fn + '\\b').test(decl + guardLines)) {
        issues.push(`CALLER-NO-IMPORT ${d}/${f} uses ${fn} x${uses} but doesn't import it`);
      }
    }
  }
}

// 2. Every ipcMain.handle('X:Y') on nashik must have an OPS policy row (sar rules).
const opsSrc = fs.readFileSync(path.join(root, 'electron/ipc/operations.js'), 'utf8');
const opsKeys = new Set([...opsSrc.matchAll(/'([a-zA-Z]+:[a-zA-Z0-9_]+)'\s*:/g)].map(m => m[1]));
const ipcKeys = new Set();
const ipcDir = path.join(root, 'electron/ipc');
for (const f of fs.readdirSync(ipcDir)) {
  if (!f.endsWith('.js')) continue;
  const c = fs.readFileSync(path.join(ipcDir, f), 'utf8');
  for (const m of c.matchAll(/ipcMain\.handle\('([^']+)'/g)) ipcKeys.add(m[1]);
}
const noPolicy = [...ipcKeys].filter(k => !opsKeys.has(k)).sort();
if (noPolicy.length) issues.push(`IPC-NO-POLICY (${noPolicy.length}): ${noPolicy.join(', ')}`);
const deadPolicy = [...opsKeys].filter(k => !ipcKeys.has(k) && !k.includes(':')).length;

// 3. Every window.api.X.Y used by renderer must exist in preload.
const pre = fs.readFileSync(path.join(root, 'electron/preload.js'), 'utf8');
const preloadApi = new Set();
// crude: capture "namespace: {" blocks and "key:" entries inside
const nsRe = /^\s{2}([a-zA-Z_]+):\s*\{/gm;
let nsM;
while ((nsM = nsRe.exec(pre))) {
  const ns = nsM[1];
  // find block end by brace balance from position
  let depth = 0, i = pre.indexOf('{', nsM.index);
  for (; i < pre.length; i++) { if (pre[i] === '{') depth++; else if (pre[i] === '}') { depth--; if (!depth) break; } }
  const block = pre.slice(nsM.index, i);
  for (const km of block.matchAll(/^\s{4}([a-zA-Z_$][a-zA-Z0-9_$]*)\s*[:=]/gm)) preloadApi.add(`${ns}.${km[1]}`);
}
const apiUses = new Set();
const srcDir = path.join(root, 'src');
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!['node_modules','dist'].includes(e.name)) walk(p); continue; }
    if (!/\.(jsx?|tsx?)$/.test(e.name)) continue;
    const c = fs.readFileSync(p, 'utf8');
    for (const m of c.matchAll(/window\.api\.([a-zA-Z_]+)\.([a-zA-Z_$][a-zA-Z0-9_$]*)/g)) apiUses.add(`${m[1]}.${m[2]}`);
  }
})(srcDir);
const missingApi = [...apiUses].filter(k => !preloadApi.has(k)).sort();
if (missingApi.length) issues.push(`API-NOT-IN-PRELOAD (${missingApi.length}): ${missingApi.slice(0,20).join(', ')}${missingApi.length>20?' …':''}`);

// 4. Reverse: preload calls invoke('X:Y') for handlers that exist.
const invokeKeys = new Set([...pre.matchAll(/invoke\('([^']+)'/g)].map(m => m[1]));
const noHandler = [...invokeKeys].filter(k => !ipcKeys.has(k)).sort();
if (noHandler.length) issues.push(`PRELOAD-NO-HANDLER (${noHandler.length}): ${noHandler.join(', ')}`);

// 5. src imports of new port files resolve.
for (const [file, imports] of Object.entries({
  'src/components/PinGateHost.jsx': [],
  'src/utils/installPermPin.js': [],
  'src/utils/permPin.js': [],
})) for (const f of [file]) if (!fs.existsSync(path.join(root, f))) issues.push(`MISSING ${f}`);

console.log(issues.length ? issues.join('\n') : 'PROD-AUDIT CLEAN');
console.log(`counts: ipc=${ipcKeys.size} ops=${opsKeys.size} preloadApi=${preloadApi.size} apiUses=${apiUses.size}`);
