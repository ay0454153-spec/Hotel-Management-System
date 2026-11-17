// LAN reachability audit: which renderer calls hit lan:false channels?
// 1) preload: map apiPath (billing.printBill) -> channel ('billing:printBill')
// 2) src: find window.api.<path> usages
// 3) operations.js: lan flag per channel
const fs = require('fs');
const pre = fs.readFileSync('electron/preload.js', 'utf8');
const ops = fs.readFileSync('electron/ipc/operations.js', 'utf8');

// channels flagged lan:true in OPS
const lanTrue = new Set();
for (const m of ops.matchAll(/'([\w:]+)'\s*:\s*\{\s*lan:\s*true/g)) lanTrue.add(m[1]);
const lanFalse = new Set();
for (const m of ops.matchAll(/'([\w:]+)'\s*:\s*\{\s*lan:\s*false/g)) lanFalse.add(m[1]);

// preload api shape:  ns: { fn: (...args) => invoke('channel', ...) }
const apiMap = new Map(); // 'billing.printBill' -> 'billing:printBill'
let curNs = null;
for (const line of pre.split('\n')) {
  const ns = line.match(/^\s{2}([a-zA-Z_]\w*)\s*:\s*\{/);
  if (ns) curNs = ns[1];
  const fn = line.match(/^\s{4}([a-zA-Z_]\w*)\s*:\s*(?:async\s*)?\([^)]*\)\s*=>\s*invoke\('([\w:]+)'/);
  if (fn && curNs) apiMap.set(`${curNs}.${fn[1]}`, fn[2]);
}

// scan src for window.api.<ns>.<fn>(
const glob = require('child_process').execSync(
  'findstr /s /n /c:"window.api." src\\*.jsx src\\*.js src\\components\\*.jsx src\\components\\pos\\*.jsx src\\components\\reports\\*.jsx src\\components\\khata\\*.jsx src\\components\\menu\\*.jsx src\\components\\stock\\*.jsx src\\screens\\*.jsx src\\store\\*.js src\\hooks\\*.js src\\components\\stock\\*.jsx'
).toString();
const hits = new Map(); // apiPath -> Set(files)
for (const m of glob.matchAll(/window\.api\.([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)\s*\(/g)) {
  const p = `${m[1]}.${m[2]}`;
  if (!hits.has(p)) hits.set(p, new Set());
}
const lines = glob.split('\n');
for (const l of lines) {
  const lm = l.match(/^(src[^:]*):(\d+):.*window\.api\.([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)\s*\(/);
  if (lm) hits.get(`${lm[3]}.${lm[4]}`)?.add(`${lm[1]}:${lm[2]}`);
}

const BAD = [], UNREG = [];
for (const [api, files] of hits) {
  const ch = apiMap.get(api);
  if (!ch) { UNREG.push([api, 'not in preload invoke map', files]); continue; }
  if (lanFalse.has(ch) || (!lanTrue.has(ch) && !['auth:isSetupComplete','auth:getActiveUsers','auth:hasPin','auth:login','auth:loginWithPin','license:getStatus','license:getMachineId'].includes(ch))) {
    BAD.push([api, ch, lanFalse.has(ch) ? 'lan:false' : 'UNREGISTERED→denied', files]);
  }
}
console.log(`=== ${BAD.length} renderer calls reach LAN-DENIED channels ===`);
for (const [api, ch, why, files] of BAD.sort()) {
  console.log(`\n  ${api} -> ${ch} [${why}]`);
  for (const f of [...files].sort()) console.log(`      ${f}`);
}
