// Corruption scan: (1) esbuild syntax-parse every source file, (2) flag
// suspicious byte patterns associated with the stale-buffer corruption seen
// in Expenses.jsx (postedop&n), BarStock tail regrowth, mobile app.js.
// Read-only. Usage: node scripts/_audit_corruption_scan.js
const fs = require('fs')
const path = require('path')
const esbuild = require('esbuild')

const ROOT = path.join(__dirname, '..')
const DIRS = ['src', 'electron', 'services', 'database', 'public/mobile', 'tests']
const EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.cjs', '.mjs'])

function* walk(dir) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      yield* walk(p)
    } else if (EXT.has(path.extname(e.name))) {
      yield p
    }
  }
}

// Patterns tied to observed corruption:
//  - merge conflict markers
//  - mojibake sequences (UTF-8 decoded as cp1252): Γ, â€, Â, ┬
//  - glued identifiers like "foo op&n (" — identifier immediately followed
//    by &x (single & in JS is legal but `word&x (` inside JSX expr is a red flag)
//  - stray control chars
const PATTS = [
  { name: 'conflict-marker', re: /^(<{7}|>{7}|={7})\s*$/ },
  { name: 'mojibake', re: /Γ|â€|Â|┬/ },
  { name: 'glued-amp', re: /[A-Za-z_$][A-Za-z0-9_$]*&[a-z]\s*\(/ },
  { name: 'ctrl-char', re: /[\x00-\x08\x0b\x0c\x0e-\x1f]/ },
  { name: 'double-semi-in-expr', re: /&&\s*&|&\s*&&/ },
]

const syntaxFails = []
const patHits = []
let scanned = 0

for (const dir of DIRS) {
  for (const file of walk(path.join(ROOT, dir))) {
    scanned++
    const rel = path.relative(ROOT, file)
    const code = fs.readFileSync(file, 'utf8')
    const loader = file.endsWith('.jsx') ? 'jsx' : file.endsWith('.ts') ? 'ts' : file.endsWith('.tsx') ? 'tsx' : 'js'
    try {
      esbuild.transformSync(code, { loader })
    } catch (err) {
      syntaxFails.push({ file: rel, error: String(err.message || err).split('\n')[0] })
      continue
    }
    const lines = code.split('\n')
    lines.forEach((line, i) => {
      for (const p of PATTS) {
        if (p.re.test(line)) {
          patHits.push({ file: rel, line: i + 1, pat: p.name, text: line.trim().slice(0, 140) })
        }
      }
    })
  }
}

console.log(`SCANNED ${scanned} files\n`)
console.log('=== SYNTAX FAILURES ===')
if (!syntaxFails.length) console.log('(none)')
for (const f of syntaxFails) console.log(`${f.file}\n   ${f.error}`)
console.log('\n=== PATTERN HITS ===')
if (!patHits.length) console.log('(none)')
for (const h of patHits) console.log(`${h.file}:${h.line}  [${h.pat}]  ${h.text}`)
