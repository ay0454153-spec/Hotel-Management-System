const fs = require('fs')
const file = process.argv[2]
const lines = fs.readFileSync(file, 'utf8').split('\n')
const stack = []
let inStr = null, inTpl = false, inLine = false, inBlock = false
for (let li = 0; li < lines.length; li++) {
  const L = lines[li]
  for (let i = 0; i < L.length; i++) {
    const c = L[i], n = L[i + 1]
    if (inLine) break
    if (inBlock) { if (c === '*' && n === '/') { inBlock = false; i++ } continue }
    if (inStr) { if (c === '\\') i++; else if (c === inStr) inStr = null; continue }
    if (inTpl) {
      if (c === '\\') i++
      else if (c === '`') inTpl = false
      continue
    }
    if (c === '/' && n === '/') { inLine = true; break }
    if (c === '/' && n === '*') { inBlock = true; i++; continue }
    if (c === "'" || c === '"') { inStr = c; continue }
    if (c === '`') { inTpl = true; continue }
    if (c === '(' || c === '{' || c === '[') stack.push({ c, line: li + 1, col: i + 1 })
    else if (c === ')' || c === '}' || c === ']') {
      const t = stack.pop()
      if (!t) console.log('EXTRA', c, 'at line', li + 1)
    }
  }
  inLine = false
}
console.log('UNCLOSED tail:', stack.slice(-10))
console.log('total unclosed:', stack.length)
