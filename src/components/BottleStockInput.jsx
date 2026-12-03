import React, { useRef, useState } from 'react'
import { Input } from './shared/Input'

// Full bottles + open-bottle ml entry — the operator thinks in "9 bottles
// and a half", not 9.5. Emits the split via onChange({ full, openMl });
// callers combine into a bottle fraction: full + openMl / bottleSizeMl.
export function BottleStockInput({ bottleSizeMl, caseSize, full, openMl, onChange, label = 'Stock', compact = false }) {
  const size = Number(bottleSizeMl) || 750
  const fullN = Math.max(0, parseInt(full) || 0)
  const openN = Math.min(size, Math.max(0, parseFloat(openMl) || 0))
  const total = fullN + openN / size
  const caseN = Math.max(0, parseInt(caseSize) || 0)
  // Bottle chips ADD to the full-bottle count — the common gesture is
  // "received 1 case + 2 loose". A known case_size earns a "case" label.
  const bottleChips = [1, 6, 12]
  if (caseN > 0 && !bottleChips.includes(caseN)) bottleChips.push(caseN)
  // ml chips — the leftover in ONE opened bottle only.
  const mlChips = [30, 60, 90, 120, 150].filter(m => m < size)
  const addBottles = (n) => onChange({ full: String(fullN + n), openMl })
  // Unit dropdown — btl counts single bottles, cs counts whole cases and
  // converts × case_size on every keystroke. Parent state always stays in
  // bottles; only the input's meaning changes. Inverse display is bottles ÷
  // case size (2dp) — exact for whole cases, approximate for loose counts,
  // which is fine because the open-ml box carries the remainder.
  const [qtyUnit, setQtyUnit] = useState('btl')
  const caseMode = qtyUnit === 'cs' && caseN > 0
  const caseDisplay = caseN > 0 ? String(Math.round((fullN / caseN) * 100) / 100).replace(/\.0+$/, '') : ''
  const onFullTyped = (v) => {
    if (!caseMode) { onChange({ full: v, openMl }); return }
    const c = parseFloat(v)
    onChange({ full: c > 0 ? String(Math.round(c * caseN)) : '', openMl })
  }
  const rowRef = useRef(null)
  const lbl = 'block text-[11px] font-extrabold uppercase tracking-wide text-gray-600 mb-1'
  return (
    <div className={compact ? '' : 'col-span-2'}>
      <label className="block text-xs font-semibold text-gray-700 mb-1.5">{label}</label>
      <div className="flex items-start gap-2" ref={rowRef}>
        <div className="flex-1">
          <div className={`${lbl} flex items-center justify-between gap-1`}>
            <span>{caseMode ? 'Full cases' : 'Full bottles'}</span>
            {caseN > 0 && (
              <select
                value={qtyUnit}
                onChange={e => setQtyUnit(e.target.value)}
                title="Count in bottles or whole cases — cases convert × case size automatically"
                className="text-[11px] font-bold normal-case tracking-normal bg-white border border-gray-200 rounded px-1 py-0.5 outline-none focus:border-amber-400"
              >
                <option value="btl">btl</option>
                <option value="cs">cs ×{caseN}</option>
              </select>
            )}
          </div>
          <Input
            type="number" min="0" step={caseMode ? 'any' : '1'} placeholder="0"
            value={caseMode ? (full === '' ? '' : caseDisplay) : full}
            onChange={e => onFullTyped(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault(); e.stopPropagation()
                rowRef.current?.querySelectorAll('input')[1]?.focus()
              }
            }}
          />
        </div>
        <div className="text-gray-300 font-bold pt-7">+</div>
        <div className="flex-1">
          <div className={lbl}>Open bottle · ml left of {size}ml</div>
          <Input
            type="number" min="0" max={size} step="1" placeholder="0"
            value={openMl}
            onChange={e => onChange({ full, openMl: e.target.value })}
          />
        </div>
        <div className="px-3 py-2 mt-6 bg-amber-50 border border-amber-200 rounded-lg text-sm font-bold text-amber-800 whitespace-nowrap tabular-nums">
          = {total.toFixed(2)} btl
        </div>
      </div>
      {/* Bottle chips — additive ("received 1 case + 2 loose" = +case, +1, +1) */}
      <div className="flex gap-1.5 mt-2 flex-wrap items-center">
        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">Add:</span>
        {bottleChips.map(n => (
          <button
            key={n}
            type="button"
            onClick={() => addBottles(n)}
            title={n === caseN ? `One full case — ${n} bottles` : `Add ${n} bottle(s)`}
            className="px-2.5 py-1 text-[11px] font-extrabold rounded-md border transition-all bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100 hover:border-sky-400"
          >
            {n === caseN ? `+case (${n})` : `+${n} btl`}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onChange({ full: '', openMl })}
          className="px-2 py-1 text-[11px] font-bold rounded-md border bg-white text-gray-400 border-gray-200 hover:border-gray-400 hover:text-gray-600"
        >clear</button>
      </div>
      {mlChips.length > 0 && (
        <div className="flex gap-1.5 mt-1.5 flex-wrap items-center">
          <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">Open:</span>
          <button
            type="button"
            onClick={() => onChange({ full, openMl: '' })}
            className={`px-2 py-1 text-[11px] font-bold rounded-md border transition-all ${!openN ? 'bg-gray-700 text-white border-gray-700' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}
          >
            No open bottle
          </button>
          {mlChips.map(m => (
            <button
              key={m}
              type="button"
              onClick={() => onChange({ full, openMl: String(m) })}
              className={`px-2 py-1 text-[11px] font-bold rounded-md border transition-all ${openN === m ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-300'}`}
            >
              {m}ml left
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Split a bottle-fraction total into { full, openMl } for the editor.
export function splitBottleStock(totalStock, bottleSizeMl) {
  const size = Number(bottleSizeMl) || 750
  const total = Number(totalStock) || 0
  const full = Math.floor(total + 0.00001)
  const openMl = Math.round((total - full) * size)
  return { full: String(full), openMl: openMl > 0 ? String(openMl) : '' }
}

// Combine the editor split back into a bottle fraction.
export function joinBottleStock(full, openMl, bottleSizeMl) {
  const size = Number(bottleSizeMl) || 750
  return (parseInt(full) || 0) + (parseFloat(openMl) || 0) / size
}
