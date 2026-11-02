import React, { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { TABLE_STATUS_COLORS, TABLE_STATUS_TEXT } from './posUtils'
import { hasActiveForTable } from '../../store/posCartRegistry'

// Slide-down table switcher — mounts inside the cart column and overlays
// the bill workspace. Compact number tiles only: tap = instant bill swap,
// the cashier never leaves the POS screen. Switching is pure navigation —
// PosScreen's route effect restores the target table's cart from
// cartsByTable, so the current draft is preserved.
export function ContextSwitcher({
  open,
  onClose,
  tables = [],
  selectedTable,
  activeCartTables,     // Set<table_id> — drafts open in PosScreen
  onSwitch,             // (path) => void — parent navigates
}) {
  // Floor ordering mirrors the Tables screen — persisted user-defined
  // order lives in the 'floor_order' setting; unknown floors append last.
  const [floorOrder, setFloorOrder] = useState([])
  useEffect(() => {
    if (!open) return
    let dead = false
    window.api.settings.get('floor_order')
      .then(raw => {
        if (dead) return
        try {
          const parsed = Array.isArray(raw) ? raw : (raw ? JSON.parse(raw) : [])
          setFloorOrder(Array.isArray(parsed) ? parsed : [])
        } catch { setFloorOrder([]) }
      })
      .catch(() => { if (!dead) setFloorOrder([]) })
    return () => { dead = true }
  }, [open])

  // Esc/F3 close via the capture-phase keyboard layer below (a bubble
  // listener here would never see the key — it's eaten first).

  // Floor → sorted non-merged tables. Merged members ride on the host tile
  // (count badge) — opening the host restores the merged group anyway.
  const floors = useMemo(() => {
    const groups = {}
    for (const t of tables) {
      if (t.merged_into) continue
      const f = t.floor_name || 'Tables'
      ;(groups[f] ||= []).push(t)
    }
    for (const list of Object.values(groups)) {
      list.sort((a, b) => String(a.table_number).localeCompare(String(b.table_number), undefined, { numeric: true }))
    }
    return Object.entries(groups).sort((a, b) => {
      const ia = floorOrder.indexOf(a[0])
      const ib = floorOrder.indexOf(b[0])
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
      return a[0].localeCompare(b[0])
    })
  }, [tables, floorOrder])

  const mergedCount = useMemo(() => {
    const m = {}
    for (const t of tables) if (t.merged_into) m[t.merged_into] = (m[t.merged_into] || 0) + 1
    return m
  }, [tables])

  // Flattened tile order for keyboard nav — floors in render order,
  // tables within each floor in their sorted order.
  const flatTables = useMemo(() => floors.flatMap(([, list]) => list), [floors])

  const [navIdx, setNavIdx] = useState(-1)
  const navIdxRef = useRef(-1)
  useEffect(() => { navIdxRef.current = navIdx }, [navIdx])
  const digitBufRef = useRef('')
  const digitTimerRef = useRef(null)
  const rootRef = useRef(null)

  const go = (path) => { onClose(); onSwitch(path) }

  // Fresh highlight each open — kept OUT of the listener effect so a nav
  // change can't reset itself mid-press.
  useEffect(() => {
    if (!open) return
    setNavIdx(-1)
    digitBufRef.current = ''
  }, [open])

  // Keyboard layer — capture phase so the POS grid handler never sees
  // drawer keys. F3/Esc close · arrows move · digits type-ahead ·
  // Enter switches to highlighted (or exact digit match). navIdx is read
  // through a ref so this listener survives arrow presses without
  // re-registering.
  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'F3') {
        e.preventDefault(); e.stopImmediatePropagation(); onClose(); return
      }
      const tag = (e.target?.tagName || '').toLowerCase()
      // Only an input INSIDE the drawer counts as typing — the POS search
      // box keeps focus when F3 opens, and it must not gate drawer keys.
      const typing = (tag === 'input' || tag === 'textarea' || tag === 'select')
        && !!rootRef.current?.contains(e.target)
      const n = flatTables.length
      if (!n) return
      const eat = () => { e.preventDefault(); e.stopImmediatePropagation() }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        eat()
        setNavIdx(i => {
          const start = i < 0 ? (e.key === 'ArrowRight' ? -1 : n) : i
          const next = start + (e.key === 'ArrowRight' ? 1 : -1)
          return Math.min(Math.max(next, 0), n - 1)
        })
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        eat()
        setNavIdx(i => {
          // Jump across floor groups — U/D hops to the previous/next
          // group's first tile rather than guessing column counts.
          if (i < 0) return e.key === 'ArrowDown' ? 0 : n - 1
          const cur = flatTables[i]
          const fIdx = floors.findIndex(([, l]) => l.includes(cur))
          const next = fIdx + (e.key === 'ArrowDown' ? 1 : -1)
          if (next < 0 || next >= floors.length) return i
          return flatTables.indexOf(floors[next][1][0])
        })
      } else if (!typing && /^\d$/.test(e.key)) {
        eat()
        // 800ms decay — '1' '3' quickly = T-13; pause resets.
        clearTimeout(digitTimerRef.current)
        digitBufRef.current = (digitBufRef.current + e.key).slice(-4)
        const needle = digitBufRef.current
        digitTimerRef.current = setTimeout(() => { digitBufRef.current = '' }, 800)
        const hits = flatTables
          .map((t, i) => ({ t, i }))
          .filter(({ t }) => String(t.table_number).toLowerCase().startsWith(needle.toLowerCase()))
        if (hits.length) setNavIdx(hits[0].i)
      } else if (e.key === 'Enter' && !typing) {
        // useListNav contract — Enter picks the highlighted tile, or the
        // first one when nothing is highlighted yet.
        const target = navIdxRef.current >= 0 ? flatTables[navIdxRef.current] : flatTables[0]
        if (target) { eat(); go(`/pos/table/${target.id}`) }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      clearTimeout(digitTimerRef.current)
    }
  }, [open, flatTables, floors])

  // Keep the highlighted tile visible + pulse it.
  useEffect(() => {
    if (navIdx < 0 || !rootRef.current) return
    rootRef.current.querySelector(`[data-tile-idx="${navIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [navIdx])

  // Status derivation mirrors TableGrid's getTableDisplay so the drawer
  // is a shrunken clone of the floor plan — same truth, same colors:
  //   billed order / 'billing' status → billing (red = bill ready)
  //   open order / occupied flag / running local draft → occupied (green)
  //   reserved / inactive pass through → blue / dashed gray
  const statusOf = (t) => {
    if (t.order_status === 'billed' || t.status === 'billing') return 'billing'
    if (t.order_status || t.status === 'occupied' || (activeCartTables && hasActiveForTable(activeCartTables, t.id))) return 'occupied'
    return t.status || 'available'
  }

  const tileStyle = (t, idx) => {
    const s = statusOf(t)
    const isCurrent = selectedTable?.id === t.id
    const isNav = idx === navIdx
    const base = 'relative flex items-center justify-center w-[40px] h-[40px] rounded-lg transition-all hover:scale-110 active:scale-95'
    const color = TABLE_STATUS_COLORS[s] || TABLE_STATUS_COLORS.available
    // Nav highlight = indigo ring; current table = the dark double-ring
    // the Tables screen uses for selection. Nav wins when both apply.
    return `${base} ${color} ${isNav ? 'ring-2 ring-indigo-500 ring-offset-1' : isCurrent ? 'shadow-[0_0_0_2px_#fff,0_0_0_4px_#111827]' : ''}`
  }

  const textColor = (t) => (TABLE_STATUS_TEXT[statusOf(t)] || TABLE_STATUS_TEXT.available).color

  return (
    <div
      ref={rootRef}
      className={`absolute inset-x-0 top-0 z-30 transition-transform duration-200 ease-out ${
        open ? 'translate-y-0' : '-translate-y-full pointer-events-none'
      }`}
    >
      <div className="bg-white border-b-2 border-gray-300 shadow-xl rounded-b-2xl max-h-[72%] overflow-y-auto">
        {/* Drawer header */}
        <div className="sticky top-0 bg-white flex items-center justify-between px-3 py-2 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <div className="text-[11px] font-black uppercase tracking-wider text-gray-500">
              Tables
            </div>
            {open && (
              <div className="text-[10px] font-bold text-gray-400">
                type number · Enter switch · arrows move · Esc
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-3 py-2.5 space-y-3">
          {/* Tables — grouped by floor, small tiles with status color */}
          {floors.map(([floor, list]) => (
            <div key={floor}>
              <div className="text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1">{floor}</div>
              <div className="flex flex-wrap gap-1">
                {list.map((t) => {
                  const idx = flatTables.indexOf(t)
                  return (
                    <button
                      key={t.id}
                      data-tile-idx={idx}
                      onClick={() => go(`/pos/table/${t.id}`)}
                      className={tileStyle(t, idx)}
                      title={`${t.table_number} · ${statusOf(t)}`}
                    >
                      <span className="text-[12px] font-extrabold leading-none" style={{ color: textColor(t) }}>{t.table_number}</span>
                      {mergedCount[t.id] > 0 && (
                        <span className="absolute -top-1 -right-1 text-[9px] font-black bg-indigo-600 text-white rounded-full min-w-[14px] h-[14px] px-0.5 flex items-center justify-center">
                          +{mergedCount[t.id]}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
