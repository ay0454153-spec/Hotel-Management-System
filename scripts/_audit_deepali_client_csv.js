// READ-ONLY: client main-source CSV audit — categories, brands, columns
const fs = require('fs')
const F = 'C:\\Users\\sachR\\Downloads\\menu1.csv'
const raw = fs.readFileSync(F, 'utf8')
const lines = raw.split(/\r?\n/)
console.log('File:', F, '|', lines.length, 'lines,', raw.length, 'bytes')
console.log('HEAD:', JSON.stringify(lines.slice(0, 3)))

// naive CSV parse good enough for audit (quote-aware)
const parse = line => {
  const out = []; let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur); return out
}
const hdr = parse(lines[0])
console.log('\nCOLUMNS (' + hdr.length + '):', hdr.join(' | '))

const rows = lines.slice(1).filter(l => l.trim()).map(parse)
console.log('rows:', rows.length)

// per-column distinct count + values when <=40 distinct
hdr.forEach((h, i) => {
  const vals = {}
  rows.forEach(r => { const v = (r[i] || '').trim(); if (v !== '') vals[v] = (vals[v] || 0) + 1 })
  const keys = Object.keys(vals)
  console.log(`\n[${i}] ${h} — ${keys.length} distinct` + (keys.length > 40 ? ' (top 25 by count)' : ''))
  keys.sort((a, b) => vals[b] - vals[a]).slice(0, 40).forEach(k => console.log('   ' + String(k).slice(0, 90) + '  (' + vals[k] + ')'))
})
