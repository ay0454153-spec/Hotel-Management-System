// Heuristic undeclared-identifier sweep — catches the `showZeroScope` bug class:
// state vars/setters used but never declared. Not a full linter; only flags
// identifiers that look like state (setXxx / camelCase) with zero declarations.
const fs = require('fs');
const files = process.argv.slice(2);
let anyFail = false;

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');

  // ---- declared names ----
  const declared = new Set();
  // imports
  for (const m of src.matchAll(/import\s+(?:([A-Za-z_$][\w$]*)|\{([^}]+)\}|\*\s+as\s+([A-Za-z_$][\w$]*))/g)) {
    if (m[1]) declared.add(m[1]);
    if (m[3]) declared.add(m[3]);
    if (m[2]) m[2].split(',').forEach(p => { const n = p.trim().split(/\s+as\s+/).pop().trim(); if (n) declared.add(n); });
  }
  // const/let/var — incl destructured [a,b] = useState(...) and {a,b} = obj
  for (const m of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  for (const m of src.matchAll(/(?:const|let|var)\s*\[\s*([^\]]+)\]/g))
    m[1].split(',').forEach(p => { const n = p.trim().split(/[=:]/)[0].trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); });
  for (const m of src.matchAll(/(?:const|let|var)\s*\{\s*([^}]+)\}/g))
    m[1].split(',').forEach(p => { const n = p.trim().split(/[=:]/).pop().trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); });
  // function declarations + arrow const params (single ident or destructured)
  for (const m of src.matchAll(/function\s+([A-Za-z_$][\w$]*)?/g)) if (m[1]) declared.add(m[1]);
  for (const m of src.matchAll(/\(\s*\{\s*([^}]+)\}\s*\)\s*=>/g))
    m[1].split(',').forEach(p => { const n = p.trim().split(/[=:]/).pop().trim(); if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n); });
  for (const m of src.matchAll(/=>/g)) {} // noop
  // catch-clause + generic params
  for (const m of src.matchAll(/\(([A-Za-z_$][\w$]*)\s*[,)]\s*=>|\(([A-Za-z_$][\w$]*)[,)]/g)) { if (m[1]) declared.add(m[1]); if (m[2]) declared.add(m[2]); }
  for (const m of src.matchAll(/catch\s*\(\s*([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  // globals / react / builtins
  ['React','useState','useEffect','useCallback','useRef','useMemo','useLayoutEffect','useNavigate','window','document','console','localStorage','JSON','Math','Number','String','Boolean','Array','Object','Set','Map','Date','parseInt','parseFloat','isNaN','clearTimeout','setTimeout','setInterval','clearInterval','alert','format','require','process','module','e','err','t','dn','i','idx','f','x','y','s','v','m','n','q','c','k','id','it','r','res'].forEach(d => declared.add(d));

  const problems = new Map();
  // setters used: setXxx( — the canonical missed-decl pattern
  for (const m of src.matchAll(/\b(set[A-Z][\w$]*)\s*\(/g)) {
    if (!declared.has(m[1])) problems.set(m[1], `setter used at ~line ${src.slice(0, m.index).split('\n').length} but never declared`);
  }
  // companion state reads: for each declared setter setFoo, fine; also flag
  // camelCase identifiers used in JSX {name. / {name?. that aren't declared.
  for (const m of src.matchAll(/\{([a-z][\w$]*)\s*(?:[?]?\.\s*[A-Za-z_]|\.length\b|\s*&&)/g)) {
    if (!declared.has(m[1])) problems.set(m[1], `JSX read at ~line ${src.slice(0, m.index).split('\n').length} but never declared`);
  }

  if (problems.size) {
    anyFail = true;
    console.log(`\n${f}:`);
    for (const [n, w] of problems) console.log(`  ${n} — ${w}`);
  } else console.log(`CLEAN ${f}`);
}
process.exit(anyFail ? 1 : 0);
