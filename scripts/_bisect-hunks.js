const p = require('@babel/parser')
const fs = require('fs')
const { execSync } = require('child_process')

const file = 'src/screens/BarStock.jsx'
const cur = fs.readFileSync(file, 'utf8').split('\n')
const head = execSync(`git show HEAD:${file}`, { encoding: 'utf8' }).split('\n')

const parse = (lines, tag) => {
  try { p.parse(lines.join('\n'), { sourceType: 'module', plugins: ['jsx'] }); console.log(tag, 'OK'); return true }
  catch (e) { console.log(tag, 'FAIL:', e.message.slice(0, 100)); return false }
}

parse(head, 'HEAD')
parse(cur, 'CUR')

// Get unified diff hunks, reapply each hunk to HEAD one at a time (cumulatively).
const diff = execSync(`git diff --unified=0 HEAD -- ${file}`, { encoding: 'utf8' })
const hunks = []
const re = /@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@([\s\S]*?)(?=\n@@|$)/g
let m
while ((m = re.exec(diff))) {
  hunks.push({
    oldStart: +m[1], oldLen: +(m[2] || '1'),
    body: m[5].split('\n').filter(l => /^[+-]/.test(l)),
  })
}
console.log('hunks:', hunks.length)

// Apply hunks cumulatively to HEAD lines, parse after each.
let work = [...head]
let offset = 0
hunks.forEach((h, i) => {
  const start = h.oldStart - 1 + offset
  const added = h.body.filter(l => l[0] === '+').map(l => l.slice(1))
  const removed = h.body.filter(l => l[0] === '-').length
  work.splice(start, removed, ...added)
  offset += added.length - removed
  parse(work, `after hunk ${i + 1} (HEAD lines ${h.oldStart}..${h.oldStart + h.oldLen - 1})`)
})
