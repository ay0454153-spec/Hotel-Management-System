import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { BottleStockInput, splitBottleStock } from '../BottleStockInput'
import { Input } from '../shared/Input'

// Click-to-edit popover for stock table cells — the fast lane around the
// full Adjust modal. TWO explicit modes: Add stock (empty input — receiving
// is the common intent, so it can never double the count by accident) and
// Set count (prefilled — a recount is a small correction). Set shares the
// input with Add only in shape, never in state. Pool pick (TP/NTP) labels
// receipts on Add and pool declarations on Set (total cell only); the caller
// interprets the returned (mode, qty, pool) into movement semantics.
export function StockCellEdit({
  anchor, anchorEl, title, fieldLabel, currentText,
  bottleSizeMl, caseSize, unit,
  initialQty,
  poolEnabled = false,
  poolSetEnabled = false,
  tpNoEnabled = false,
  onApply, onClose,
}) {
  const isBottle = Boolean(bottleSizeMl)
  const [mode, setMode] = useState('add') // 'add' | 'set'
  const [full, setFull] = useState('')
  const [openMl, setOpenMl] = useState('')
  const [qty, setQty] = useState('')
  const [pool, setPool] = useState('ntp')
  const [tpNo, setTpNo] = useState('')
  const rootRef = useRef(null)
  // Live anchor rect — starts from the click snapshot, re-read every scroll/
  // resize while an anchor element is provided so the popover follows its cell.
  const [rect, setRect] = useState(anchor)
  // MEASURED popover size — the TP-no field appearing on pool pick grows the
  // box ~60px mid-use; a ResizeObserver re-measures so the action buttons can
  // never slide below the viewport (was: hardcoded 360px estimate → clipped).
  const [popSize, setPopSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      const w = Math.round(r.width), h = Math.round(r.height)
      setPopSize(s => (s.w === w && s.h === h) ? s : { w, h })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Mode switch — Add clears to an empty receipt line; Set prefills the
  // current count so a recount is a small edit, not a retype.
  const switchMode = (m) => {
    if (m === mode) return
    setMode(m)
    if (m === 'set') {
      if (isBottle) {
        const s = splitBottleStock(initialQty, bottleSizeMl)
        setFull(s.full); setOpenMl(s.openMl)
      } else {
        setQty(String(Number(initialQty) || ''))
      }
    } else {
      setFull(''); setOpenMl(''); setQty('')
    }
  }

  const value = isBottle
    ? (parseInt(full) || 0) + (parseFloat(openMl) || 0) / (Number(bottleSizeMl) || 750)
    : parseFloat(qty)
  const valid = Number.isFinite(value) && value >= 0

  // Esc + click-away → close. Scroll does NOT close when anchorEl is given —
  // the popover re-reads the cell's rect and follows it; it only closes once
  // the row scrolls fully out of view or unmounts. Snapshot callers (no
  // anchorEl) keep the old close-on-scroll behaviour.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) onClose() }
    const onScroll = () => {
      if (!anchorEl) { onClose(); return }
      if (!anchorEl.isConnected) { onClose(); return }
      const r = anchorEl.getBoundingClientRect()
      if (r.bottom < -40 || r.top > window.innerHeight + 40) { onClose(); return }
      setRect({ left: r.left, bottom: r.bottom, top: r.top })
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [onClose, anchorEl])

  // Anchor under the clicked cell — flip ABOVE it when the measured popover
  // won't fit below, else clamp inside the viewport (never off-screen).
  const W = 320
  const MARGIN = 8
  const H = popSize.h || 320 // pre-measure fallback; observer corrects pre-paint
  const left = Math.max(MARGIN, Math.min((rect?.left || 40), window.innerWidth - W - MARGIN))
  const belowTop = (rect?.bottom ?? 40) + 6
  const cellTop = rect?.top ?? belowTop - 40
  const aboveTop = cellTop - H - 6
  const top = (belowTop + H + MARGIN > window.innerHeight && aboveTop >= MARGIN)
    ? aboveTop // flip above the cell
    : Math.max(MARGIN, Math.min(belowTop, window.innerHeight - H - MARGIN))

  const apply = (m) => { if (canApply) onApply(m, value, pool, tpNo.trim() || undefined) }
  // Receipt fields live on Add only. The pool pick also stays on Set for the
  // total cell (poolSetEnabled) — there it means "declare this count as pool
  // X" (stock_set semantics), a real recount feature, not a receipt.
  const showPool = poolEnabled && (mode === 'add' || poolSetEnabled)
  const showTpNo = tpNoEnabled && mode === 'add' && (!showPool || pool === 'tp')
  const current = Number(initialQty) || 0
  const result = mode === 'add' ? current + value : value
  const noChange = mode === 'set' && valid && Math.abs(value - current) < 1e-9
  const canApply = valid && (mode === 'add' ? value > 0 : !noChange)
  const unitSuffix = isBottle ? ' btl' : (unit ? ` ${unit}` : '')

  return (
    <>
      <div
        ref={rootRef}
        className="fixed z-[95] bg-white border border-gray-300 rounded-xl shadow-2xl p-3"
        style={{ left, top, width: W }}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="min-w-0">
            <div className="text-[13px] font-extrabold text-gray-900 truncate">{title}</div>
            <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">
              {fieldLabel} · now {currentText}
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-600">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Intent first — Add receives new stock (empty line), Set corrects
            the count (prefilled). No shared input, no accidental doubles. */}
        <div className="flex rounded-lg border border-gray-300 overflow-hidden mb-2.5 text-[11px] font-extrabold">
          <button type="button" onClick={() => switchMode('add')}
            className={`flex-1 py-1.5 transition-colors ${mode === 'add' ? 'bg-emerald-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
            + Add stock
          </button>
          <button type="button" onClick={() => switchMode('set')}
            className={`flex-1 py-1.5 border-l border-gray-300 transition-colors ${mode === 'set' ? 'bg-slate-700 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
            Set count
          </button>
        </div>

        {isBottle ? (
          <BottleStockInput
            compact
            label={fieldLabel}
            bottleSizeMl={bottleSizeMl}
            caseSize={caseSize}
            full={full} openMl={openMl}
            onChange={({ full: f, openMl: m }) => { setFull(f); setOpenMl(m) }}
          />
        ) : (
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              {fieldLabel}{unit ? ` (${unit})` : ''}
            </label>
            <Input
              type="number" min="0" step="any" autoFocus
              placeholder={mode === 'add' ? 'e.g. 24' : undefined}
              value={qty} onChange={e => setQty(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') apply(mode) }}
            />
          </div>
        )}

        {showTpNo && (
          <div className="mt-2.5">
            <label className="block text-[11px] font-extrabold text-gray-500 uppercase tracking-wide mb-1">
              TP no <span className="font-normal normal-case text-gray-400">(optional — recorded in purchase history)</span>
            </label>
            <Input
              value={tpNo} onChange={e => setTpNo(e.target.value)}
              placeholder="e.g. TP-12345"
              onKeyDown={e => { if (e.key === 'Enter') apply(mode) }}
            />
          </div>
        )}

        {showPool && (
          <div className="mt-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wide">Count as</span>
              <div className="flex flex-1 rounded-lg border border-gray-300 overflow-hidden text-[11px] font-extrabold">
                <button
                  type="button"
                  onClick={() => setPool('tp')}
                  title={mode === 'add' ? 'TP — excise-tracked receipt' : 'TP — declare this count excise-tracked'}
                  className={`flex-1 py-1.5 transition-colors ${pool === 'tp' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
                >TP</button>
                <button
                  type="button"
                  onClick={() => setPool('ntp')}
                  title={mode === 'add' ? 'NTP — direct stock, never in excise' : 'NTP — declare this count direct'}
                  className={`flex-1 py-1.5 border-l border-gray-300 transition-colors ${pool === 'ntp' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 hover:bg-rose-100'}`}
                >NTP</button>
              </div>
            </div>
          </div>
        )}

        {/* Outcome before commitment — the operator sees where the count
            lands, not just what they typed. */}
        <div className="mt-3 mb-1.5 text-center text-[11px] font-bold text-gray-500">
          {valid && !noChange ? (
            <>{current.toFixed(2)} <span className="text-gray-300">→</span>{' '}
              <span className={result < 0 ? 'text-red-600' : 'text-emerald-700'}>{result.toFixed(2)}{unitSuffix}</span>
            </>
          ) : noChange ? 'same as current — nothing to write' : <span className="text-gray-300">enter a quantity</span>}
        </div>
        <button
          type="button"
          disabled={!canApply}
          onClick={() => apply(mode)}
          className={`w-full py-2 rounded-lg text-white text-[12px] font-extrabold disabled:bg-gray-100 disabled:text-gray-400 transition-colors ${
            mode === 'add' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-700 hover:bg-slate-800'
          }`}
        >
          {mode === 'add'
            ? `+Add ${valid && value > 0 ? value.toFixed(2) : '—'}${unitSuffix}`
            : `Set to ${valid ? value.toFixed(2) : '—'}${unitSuffix}`}
        </button>
      </div>
    </>
  )
}

