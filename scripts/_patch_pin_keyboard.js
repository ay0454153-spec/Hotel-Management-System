// Patch PinScreen.jsx (worktree): physical-keyboard support for the PIN pad.
const fs = require('fs')
const F = 'C:\\Projects\\Hotel bar dost\\hotelbardost-app-deepali-app\\src\\screens\\PinScreen.jsx'
let s = fs.readFileSync(F, 'utf8')
const crlf = t => t.replace(/\n/g, '\r\n')
const anchor = `  useEffect(() => {
    if (pin.length === 4 && selectedUser) {
      submitPin()
    }
  }, [pin, selectedUser])`
const insert = anchor + `

  // Physical keyboard — same keys as the on-screen pad: digits append,
  // Backspace pops, Esc/Delete clears. Enter is redundant (auto-submits at
  // 4 digits). Inert while forgot-PIN / password-login views or any real
  // input holds focus so keystrokes there don't double-fire the pad.
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (forgotMode || showPasswordLogin) return
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (/^[0-9]$/.test(e.key)) handlePinDigit(e.key)
      else if (e.key === 'Backspace') handleBackspace()
      else if (e.key === 'Escape' || e.key === 'Delete') handleClear()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pin, lockedUntil, selectedUser, forgotMode, showPasswordLogin])`
const a = crlf(anchor)
if (s.split(a).length - 1 !== 1) { console.log('FAIL anchor count', s.split(a).length - 1); process.exit(1) }
s = s.replace(a, crlf(insert))
fs.writeFileSync(F, s)
console.log('patched PinScreen.jsx')
