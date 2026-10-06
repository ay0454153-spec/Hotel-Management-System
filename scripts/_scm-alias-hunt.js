// Shorthand hunter — for every unlinked item, loose-match against the SCM
// catalog using alias expansion + any-token overlap, sized-filtered.
// Output: our name -> ranked catalog candidates (for manual pick).
const fs = require('fs')
const path = require('path')
const os = require('os')
const X = require('xlsx')
const initSqlJs = require('sql.js')

// Known shorthand -> brand words, built from the hotel's local names
const ALIAS = {
  'DSP': ['DIRECTOR', 'SPECIAL'], '8PM': ['8', 'PM'], 'MCDOWELLS': ['MCDOWELL'],
  'CASBERG': ['CARLSBERG'], 'BALLANTIAN': ['BALLANTINE'], 'OC': ['OFFICER', 'CHOICE'],
  'RSB': ['ROYAL', 'STAG'], 'PERNOD': ['PERNOD'], 'X5': ['X5'], 'XCL': ['XCL'],
  'SIMRNOFF': ['SMIRNOFF'], 'SIMRNOFF': ['SMIRNOFF'], 'GM': ['MAGIC', 'MOMENTS'],
  'KJ': ['KINGFISHER', 'STRONG'], 'KF': ['KINGFISHER'], 'LP': ['LONDON', 'PILSNER'],
  'BIRABOOM': ['BIRA', '91'], 'IB': ['IMPERIAL', 'BLUE'], 'MC': ['MCDOWELL'],
  'GIN': ['GIN'], 'RUM': ['RUM'], 'BEER': ['BEER'], 'VODKA': ['VODKA'],
  'JW': ['JOHNNIE', 'WALKER'], 'VAT69': ['VAT', '69'], 'B7': ['B7'], 'B10': ['B10'],
  'OBG': ['OAKEN', 'GLOW'], 'RC': ['ROYAL', 'CHALLENGE'], 'RS': ['ROYAL', 'STAG'],
  'BD': ['BLACK', 'DOG'], 'BW': ['BLACK', 'WHITE'], 'CHIVAS': ['CHIVAS'],
  'TEACHERS50': ['TEACHERS', '50'], 'TEACHERS': ['TEACHER'],
}

const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const toks = s => norm(s).split(' ').filter(t => t.length > 1 && !/^\d+$/.test(t))
const sizeMl = s => { const m = String(s || '').match(/(\d{3,4})\s*ML/i); return m ? +m[1] : 0 }

async function main() {
  const wb = X.readFile('C:/Users/sachR/Downloads/datatype.xlsx')
  const cat = X.utils.sheet_to_json(wb.Sheets['Sheet1'])
    .map(r => ({ code: String(r['Local Item Code'] || '').trim(), brand: String(r['Brand Name'] || '').trim(),
                drug: String(r['drugname'] || '').trim(), size: sizeMl(r['Size']) }))
    .filter(r => r.code)
  cat.forEach(c => { c.tok = new Set(toks(c.brand + ' ' + c.drug)) })

  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) })
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const review = JSON.parse(fs.readFileSync(path.join(__dirname, 'scm-review.json'), 'utf8'))
  const noCand = review.filter(r => r.options.length === 0)
  db.close()

  for (const r of noCand) {
    const ours = toks(r.name)
    // expand shorthand tokens into brand words via alias map
    const expanded = ours.flatMap(t => ALIAS[t.replace(/[^A-Z0-9]/g, '')] || [t])
    const scored = cat.map(c => {
      let s = 0
      for (const t of expanded) if (c.tok.has(t)) s += 1
      // abbreviation bonus: single token whose letters prefix a catalog token
      for (const t of ours) if (t.length >= 2 && t.length <= 5 && [...c.tok].some(ct => ct.startsWith(t))) s += 0.3
      if (r.ml && c.size === r.ml) s += 0.5
      return { ...c, s }
    }).filter(c => c.s >= 1.3)
      .sort((a, b) => b.s - a.s)
      .slice(0, 4)
    console.log(`[${r.id}] ${r.name} ${r.ml}ml`)
    if (!scored.length) console.log('    — nothing plausible in catalog')
    scored.forEach(c => console.log(`    ${c.code}  "${(c.brand || c.drug).trim()}" ${c.size}ml  (${c.s.toFixed(1)})${c.drug ? '  via:' + c.drug.trim() : ''}`))
  }
}
main().catch(e => { console.error(e); process.exit(1) })
