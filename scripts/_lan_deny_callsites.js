// Print 8 lines of context after every window.api.<denied>( call so we can
// eyeball how the result is consumed. Denied set = lan:false + unregistered.
const fs = require('fs');
const cp = require('child_process');

const ops = fs.readFileSync('electron/ipc/operations.js', 'utf8');
const lanTrue = new Set();
for (const m of ops.matchAll(/'([\w:]+)'\s*:\s*\{\s*lan:\s*true/g)) lanTrue.add(m[1]);
const PUBLIC = new Set(['auth:isSetupComplete','auth:getActiveUsers','auth:hasPin','auth:login','auth:loginWithPin','license:getStatus','license:getMachineId']);

const pre = fs.readFileSync('electron/preload.js', 'utf8');
const apiMap = new Map();
let curNs = null;
for (const line of pre.split('\n')) {
  const ns = line.match(/^\s{2}([a-zA-Z_]\w*)\s*:\s*\{/);
  if (ns) curNs = ns[1];
  const fn = line.match(/^\s{4}([a-zA-Z_]\w*)\s*:\s*(?:async\s*)?\([^)]*\)\s*=>\s*invoke\('([\w:]+)'/);
  if (fn && curNs) apiMap.set(`${curNs}.${fn[1]}`, fn[2]);
}

const files = cp.execSync('findstr /s /n /c:"window.api." src\\*.jsx src\\*.js src\\components\\*.jsx src\\components\\pos\\*.jsx src\\components\\reports\\*.jsx src\\components\\khata\\*.jsx src\\components\\menu\\*.jsx src\\components\\stock\\*.jsx src\\screens\\*.jsx').toString().split('\n');
const sites = {};
for (const l of files) {
  const m = l.match(/^(src[^:]*):(\d+):.*window\.api\.([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)\s*\(/);
  if (!m) continue;
  const api = `${m[3]}.${m[4]}`;
  const ch = apiMap.get(api);
  if (!ch) continue;
  if (lanTrue.has(ch) || PUBLIC.has(ch)) continue;
  (sites[m[1]] = sites[m[1]] || []).push({ line: +m[2], api, ch });
}
for (const [f, calls] of Object.entries(sites)) {
  const src = fs.readFileSync(f, 'utf8').split('\n');
  for (const c of calls) {
    console.log(`\n### ${f}:${c.line}  ${c.api} -> ${c.ch}`);
    for (let i = c.line - 1; i < Math.min(c.line + 8, src.length); i++) console.log(`   ${i + 1}  ${src[i].slice(0, 140)}`);
  }
}
