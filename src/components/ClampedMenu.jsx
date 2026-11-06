import React, { useRef, useState, useLayoutEffect } from 'react'

// Cursor-anchored popup that can never leave the viewport.
// Measures itself before paint, then clamps into view — flipping above the
// anchor when it would overflow the bottom edge and pulling left when it
// would overflow the right. Menus taller than the window get hard-capped to
// the viewport and scroll internally. Replaces the "guess an offset" style
// (Math.min(y, innerHeight - 220)) that clipped menu buttons at edges.
export function ClampedMenu({ x, y, margin = 8, className = '', style, children, ...rest }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    let left = x
    let top = y
    if (left + r.width > vw - margin) left = vw - r.width - margin
    if (left < margin) left = margin
    if (top + r.height > vh - margin) {
      // More room above the anchor → flip up; otherwise pin to bottom edge.
      top = (y - r.height - 4 >= margin) ? y - r.height - 4 : vh - r.height - margin
    }
    if (top < margin) top = margin
    // Menu taller than the window — cap it and let it scroll.
    if (r.height > vh - margin * 2) {
      el.style.maxHeight = `${vh - margin * 2}px`
      el.style.overflowY = 'auto'
    }
    setPos(p => (p.left === left && p.top === top ? p : { left, top }))
  }, [x, y, margin])

  return (
    <div
      ref={ref}
      className={`fixed z-50 ${className}`}
      style={{ left: pos.left, top: pos.top, ...style }}
      {...rest}
    >
      {children}
    </div>
  )
}
