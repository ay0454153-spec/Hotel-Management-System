// Sweep src/ for two bug classes that bundlers do NOT catch:
//  1) an exported helper name is USED in a file but never imported nor declared locally
//  2) a relative import path points at a file that does not exist
// Run: node scripts/_undef_sweep.js
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, '..', 'src')
const files = []
;(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.(jsx?|tsx?)$/.test(e.name)) files.push(p)
  }
})(SRC)

const read = (p) => fs.readFileSync(p, 'utf8')

// ---- 1. index every named export ----
const exportsMap = new Map() // name -> [sourceFile]
const importRe = /import\s+(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*(?:\*\s*as\s+([\w$]+))?\s*from\s*['"]([^'"]+)['"]/g

for (const f of files) {
  const c = read(f)
  for (const m of c.matchAll(/export\s+(?:const|function|class|let|var)\s+([\w$]+)/g)) {
    if (!exportsMap.has(m[1])) exportsMap.set(m[1], [])
    exportsMap.get(m[1]).push(f)
  }
  for (const m of c.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (let n of m[1].split(',')) {
      n = n.trim().split(/\s+as\s+/).pop().trim()
      if (n) {
        if (!exportsMap.has(n)) exportsMap.set(n, [])
        exportsMap.get(n).push(f)
      }
    }
  }
  for (const m of c.matchAll(/export\s+default\s+(?:function|class)?\s*([\w$]*)/g)) {
    // default exports referenced by whatever local name importer picks — skip name match
  }
}

// strip comments + strings so 'matches' in prose doesn't count
function stripNoise(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
}

// ---- 2. per-file checks ----
const missingImports = []
const brokenPaths = []

for (const f of files) {
  const raw = read(f)
  const c = stripNoise(raw)
  const rel = path.relative(SRC, f)

  // collect imported identifiers
  const imported = new Set()
  const importFroms = []
  for (const m of raw.matchAll(importRe)) {
    if (m[1]) imported.add(m[1])
    if (m[3]) imported.add(m[3])
    if (m[2]) for (let n of m[2].split(',')) {
      n = n.trim().split(/\s+as\s+/).pop().trim()
      if (n) imported.add(n)
    }
    importFroms.push(m[4])
  }

  // check every relative import resolves
  for (const spec of importFroms) {
    if (!spec.startsWith('.')) continue
    const base = path.resolve(path.dirname(f), spec)
    const ok = ['', '.js', '.jsx', '.ts', '.tsx'].some(ext => fs.existsSync(base + ext))
      || ['index.js', 'index.jsx'].some(idx => fs.existsSync(path.join(base, idx)))
    if (!ok) brokenPaths.push(`${rel}: cannot resolve '${spec}'`)
  }

  // flag ONLY bare calls name( where name isn't imported or locally declared
  for (const [name] of exportsMap) {
    if (name.length < 3) continue
    if (imported.has(name)) continue
    const bareCall = new RegExp(`(?<![.\\w$])${name}\\s*\\(`).test(c)
    if (!bareCall) continue
    const realDecl =
      new RegExp(`(?:const|let|var|function|class)\\s+${name}\\b`).test(c) ||
      new RegExp(`\\b${name}\\s*=>`).test(c) ||                                // arrow param x =>
      new RegExp(`\\([^)]*\\b${name}\\b[^)]*\\)\\s*=>`).test(c) ||             // (x) =>
      new RegExp(`function\\s*\\([^)]*\\b${name}\\b`).test(c) ||               // function(x)
      new RegExp(`[,({]\\s*${name}\\s*[,)}=:]`).test(c)                        // destructure/param
    if (realDecl) continue
    missingImports.push(`${rel}: bare-calls '${name}()' but never imports it (exported by ${exportsMap.get(name).map(x => path.relative(SRC, x)).join(', ')})`)
  }
}

console.log('=== BARE CALLS TO UNIMPORTED EXPORTS ===')
console.log(missingImports.length ? missingImports.join('\n') : '(none)')
console.log('\n=== BROKEN IMPORT PATHS ===')
console.log(brokenPaths.length ? brokenPaths.join('\n') : '(none)')

// ================= CommonJS pass: electron/ + services/ =================
const ROOTS = ['electron', 'services'].map(r => path.join(__dirname, '..', r))
const cjsFiles = []
for (const root of ROOTS) {
  if (!fs.existsSync(root)) continue
  ;(function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory() && e.name !== 'node_modules') walk(p)
      else if (e.isFile() && e.name.endsWith('.js')) cjsFiles.push(p)
    }
  })(root)
}
const PROJ = path.join(__dirname, '..')

// index module.exports names
const cjsExports = new Map() // name -> [files]
for (const f of cjsFiles) {
  const c = read(f)
  for (const m of c.matchAll(/module\.exports\s*=\s*\{([^}]+)\}/g)) {
    for (let n of m[1].split(',')) {
      n = n.trim().split(/[:=]/)[0].trim()
      if (/^[\w$]+$/.test(n)) {
        if (!cjsExports.has(n)) cjsExports.set(n, [])
        cjsExports.get(n).push(path.relative(PROJ, f))
      }
    }
  }
  for (const m of c.matchAll(/(?:module\.exports|exports)\.([\w$]+)\s*=/g)) {
    if (!cjsExports.has(m[1])) cjsExports.set(m[1], [])
    cjsExports.get(m[1]).push(path.relative(PROJ, f))
  }
}

const cjsHits = []
const cjsBroken = []
for (const f of cjsFiles) {
  const raw = read(f)
  const c = stripNoise(raw)
  const rel = path.relative(PROJ, f)

  const bound = new Set()
  // const { a, b: x } = require('...')  /  const x = require('...')
  for (const m of raw.matchAll(/(?:const|let|var)\s+(?:\{([^}]*)\}|([\w$]+))\s*=\s*require\s*\(\s*['"]([^'"]+)['"]/g)) {
    if (m[1]) for (let n of m[1].split(',')) {
      n = n.trim().split(':').pop().trim()
      if (/^[\w$]+$/.test(n)) bound.add(n)
    }
    if (m[2]) bound.add(m[2])
    const spec = m[3]
    if (spec.startsWith('.')) {
      const base = path.resolve(path.dirname(f), spec)
      const ok = ['', '.js', '.json'].some(ext => fs.existsSync(base + ext))
        || fs.existsSync(path.join(base, 'index.js'))
      if (!ok) cjsBroken.push(`${rel}: cannot resolve require '${spec}'`)
    }
  }
  // ESM-style imports in CJS land too (mixed files)
  for (const m of raw.matchAll(importRe)) {
    if (m[1]) bound.add(m[1])
    if (m[3]) bound.add(m[3])
    if (m[2]) for (let n of m[2].split(',')) {
      n = n.trim().split(/\s+as\s+/).pop().trim()
      if (n) bound.add(n)
    }
  }

  for (const [name, froms] of cjsExports) {
    if (name.length < 3 || bound.has(name)) continue
    if (!new RegExp(`(?<![.\\w$])${name}\\s*\\(`).test(c)) continue
    const decl =
      new RegExp(`(?:const|let|var|function|class)\\s+${name}\\b`).test(c) ||
      new RegExp(`\\b${name}\\s*=>`).test(c) ||
      new RegExp(`\\([^)]*\\b${name}\\b[^)]*\\)\\s*=>`).test(c) ||
      new RegExp(`function\\s*\\([^)]*\\b${name}\\b`).test(c) ||
      new RegExp(`[,({]\\s*${name}\\s*[,)}=:]`).test(c)
    if (decl) continue
    cjsHits.push(`${rel}: bare-calls '${name}()' but never requires it (exported by ${froms.join(', ')})`)
  }
}

console.log('\n=== CJS: BARE CALLS TO UNREQUIRED EXPORTS (electron/ + services/) ===')
console.log(cjsHits.length ? cjsHits.join('\n') : '(none)')
console.log('\n=== CJS: BROKEN require PATHS ===')
console.log(cjsBroken.length ? cjsBroken.join('\n') : '(none)')
