import { useState, useCallback, useRef, useEffect } from 'react'

// Shared picker navigation — one arrow/Enter contract everywhere:
// ArrowUp/ArrowDown move a highlighted row, Enter picks the highlighted
// row or the first one when nothing is highlighted. Attach onListKeyDown
// to the search input (or the list container), or register it on window
// in capture phase for whole-modal pickers. Render the highlight with
// i === navIdx.
export function useListNav(count, onPick) {
  const [navIdx, setNavIdx] = useState(-1)
  const resetNav = useCallback(() => setNavIdx(-1), [])

  // Live-value refs keep onListKeyDown STABLE across nav changes —
  // effects that attach it to window must not re-run (and reset nav)
  // on every arrow press.
  const navIdxRef = useRef(navIdx)
  const countRef = useRef(count)
  const onPickRef = useRef(onPick)
  navIdxRef.current = navIdx
  useEffect(() => { countRef.current = count; onPickRef.current = onPick })

  const onListKeyDown = useCallback((e) => {
    const n = countRef.current
    if (!n) return // empty list → Enter/Esc bubble to the modal
    if (e.key === 'ArrowDown') {
      e.preventDefault(); e.stopPropagation()
      setNavIdx(i => Math.min(i + 1, n - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation()
      setNavIdx(i => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation()
      onPickRef.current(navIdxRef.current >= 0 ? navIdxRef.current : 0)
      setNavIdx(-1)
    }
  }, [])
  return { navIdx, setNavIdx, resetNav, onListKeyDown }
}
