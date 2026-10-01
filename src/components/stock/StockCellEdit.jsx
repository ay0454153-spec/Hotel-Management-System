import React, { useState, useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { BottleStockInput, splitBottleStock } from '../BottleStockInput'
import { Input } from '../shared/Input'

// Click-to-edit popover for stock table cells — the fast lane around the
// full Adjust modal. Set = absolute write, +Add = delta. Pool pick (TP/NTP)
// is bar-total-cell only; the caller decides via poolEnabled and interprets
// the returned (mode, qty, pool) into the right movement semantics.
export function StockCellEdit({
  anchor, title, fieldLabel, currentText,
  bottleSizeMl, caseSize, unit,
  initialQty,
  poolEnabled = false,
  onApply, onClose,
}) {
  const isBottle = Boolean(bottleSizeMl)
  const [full, setFull] = useState('')
  const [openMl, setOpenMl] = useState('')
  const [qty, setQty] = useState('')
  const [pool, setPool] = useState('ntp')
  const rootRef = useRef(null)

  // Prefill the cell's current value — Set is usually a small correction.
  useEffect(() => {
    if (isBottle) {
      const s = splitBottleStock(initialQty, bottleSizeMl)
      setFull(s.full); setOpenMl(s.openMl)
    } else {
      setQty(String(Number(initialQty) || ''))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const value = isBottle
    ? (parseInt(full) || 0) + (parseFloat(openMl) || 0) / (Number(bottleSizeMl) || 750)
    : parseFloat(qty)
  const valid = Number.isFinite(value) && value >= 0

  // Esc + click-away + scroll → close. NO overlay div — it swallowed wheel
  // events and froze table scroll while the popover was open. Document
  // mousedown in capture phase fires before target handlers and doesn't
  // block anything. Scroll closes because the anchor rect goes stale anyway.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) onClose() }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown, true)
    window.addEventListener('scroll', onClose, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('scroll', onClose, true)
    }
  }, [onClose])

  // Anchor under the clicked cell, clamped inside the viewport.
  const W = 320
  const left = Math.max(8, Math.min((anchor?.left || 40), window.innerWidth - W - 8))
  const topGuess = (anchor?.bottom || 40) + 6
  const top = Math.min(topGuess, window.innerHeight - 360)

  const apply = (mode) => { if (valid) onApply(mode, value, pool) }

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
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">
              {fieldLabel} · now {currentText}
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-600">
            <X className="w-4 h-4" />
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
              value={qty} onChange={e => setQty(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') apply('set') }}
            />
          </div>
        )}

        {poolEnabled && (
          <div className="mt-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-extrabold text-gray-500 uppercase tracking-wide">Count as</span>
              <div className="flex flex-1 rounded-lg border border-gray-300 overflow-hidden text-[11px] font-extrabold">
                <button
                  type="button"
                  onClick={() => setPool('tp')}
                  title="TP — excise-tracked stock (Add lands as a tracked receipt; Set declares all TP)"
                  className={`flex-1 py-1.5 transition-colors ${pool === 'tp' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
                >TP</button>
                <button
                  type="button"
                  onClick={() => setPool('ntp')}
                  title="NTP — direct stock, never in excise"
                  className={`flex-1 py-1.5 border-l border-gray-300 transition-colors ${pool === 'ntp' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 hover:bg-rose-100'}`}
                >NTP</button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={!valid}
            onClick={() => apply('set')}
            className="flex-1 py-2 rounded-lg bg-slate-700 text-white text-[12px] font-extrabold hover:bg-slate-800 disabled:bg-gray-100 disabled:text-gray-400 transition-colors"
          >
            Set to {valid ? value.toFixed(2) : '—'}{isBottle ? ' btl' : ''}
          </button>
          <button
            type="button"
            disabled={!valid || value <= 0}
            onClick={() => apply('add')}
            title="Add on top of current stock"
            className="flex-1 py-2 rounded-lg bg-emerald-600 text-white text-[12px] font-extrabold hover:bg-emerald-700 disabled:bg-gray-100 disabled:text-gray-400 transition-colors"
          >
            +Add {valid && value > 0 ? value.toFixed(2) : ''}{isBottle ? ' btl' : ''}
          </button>
        </div>
      </div>
    </>
  )
}

