const p = require('@babel/parser')
const fs = require('fs')
const file = process.argv[2] || 'src/screens/BarStock.jsx'
const src = fs.readFileSync(file, 'utf8')
const lines = src.split('\n')

// Bisect: try replacing each contiguous block region with a stub and parse.
// First: parse whole file to confirm failure.
try { p.parse(src, { sourceType: 'module', plugins: ['jsx'] }); console.log('FULL PARSE OK') }
catch (e) { console.log('full fails:', e.message.slice(0, 120)) }

// Helper: parse with lines [a,b) replaced by `;`
const tryParse = (a, b) => {
  const t = [...lines.slice(0, a), ';', ...lines.slice(b)].join('\n')
  try { p.parse(t, { sourceType: 'module', plugins: ['jsx'] }); return true }
  catch (e) { return e.message.slice(0, 80) }
}

// Find candidate ranges: lines between markers
const markers = []
lines.forEach((l, i) => {
  if (/showTransfer|openTransfer|saveTransfer|updateTrfRow|saveReceiver|transferRows|trfTotal/.test(l)) markers.push(i + 1)
})
console.log('transfer refs at lines:', markers[0], '...', markers[markers.length - 1])

// Stub the handler block (openTransfer .. saveTransfer end) — find its boundaries
const hStart = lines.findIndex(l => l.includes('--- Inter-hotel transfer'))
const hEnd = lines.findIndex((l, i) => i > hStart && l.includes('Hidden-mode display math'))
console.log('handler block:', hStart + 1, '-', hEnd + 1, '→', tryParse(hStart, hEnd + 1))

// Stub the modal JSX block
const mStart = lines.findIndex(l => l.includes('Transfer Out — internal sale order'))
const mEnd = lines.findIndex((l, i) => i > mStart && l.includes('<ConfirmDialog isOpen={!!deleteTarget}'))
console.log('modal block:', mStart + 1, '-', mEnd + 1, '→', tryParse(mStart, mEnd + 1))
