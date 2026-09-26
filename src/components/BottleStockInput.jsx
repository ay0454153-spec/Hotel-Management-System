import React from 'react'
import { Input } from './shared/Input'

// Full bottles + open-bottle ml entry — the operator thinks in "9 bottles
// and a half", not 9.5. Emits the split via onChange({ full, openMl });
// callers combine into a bottle fraction: full + openMl / bottleSizeMl.
export function BottleStockInput({ bottleSizeMl, full, openMl, onChange, label = 'Stock', compact = false }) {
  const size = Number(bottleSizeMl) || 750
  const fullN = Math.max(0, parseInt(full) || 0)
  const openN = Math.min(size, Math.max(0, parseFloat(openMl) || 0))
  const total = fullN + openN / size
  // Quick chips — common pour sizes that fit inside this bottle.
  const chips = [30, 60, 90, 120, 150].filter(m => m < size)
  return (
    <div className={compact ? '' : 'col-span-2'}>
      <label className="block text-xs font-semibold text-gray-700 mb-1.5">{label}</label>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <Input
            type="number" min="0" step="1" placeholder="0"
            value={full}
            onChange={e => onChange({ full: e.target.value, openMl })}
          />
          <div className="text-[10px] text-gray-400 mt-1">Full bottles</div>
        </div>
        <div className="text-gray-300 font-bold pt-2">+</div>
        <div className="flex-1">
          <Input
            type="number" min="0" max={size} step="1" placeholder="0"
            value={openMl}
            onChange={e => onChange({ full, openMl: e.target.value })}
          />
          <div className="text-[10px] text-gray-400 mt-1">Open bottle — ml left of {size}ml</div>
        </div>
        <div className="px-3 py-2 mt-0.5 bg-amber-50 border border-amber-200 rounded-lg text-sm font-bold text-amber-800 whitespace-nowrap tabular-nums">
          = {total.toFixed(2)} btl
        </div>
      </div>
      {chips.length > 0 && (
        <div className="flex gap-1.5 mt-2 flex-wrap">
          <button
            type="button"
            onClick={() => onChange({ full, openMl: '' })}
            className={`px-2 py-1 text-[10px] font-bold rounded-md border transition-all ${!openN ? 'bg-gray-700 text-white border-gray-700' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}
          >
            No open bottle
          </button>
          {chips.map(m => (
            <button
              key={m}
              type="button"
              onClick={() => onChange({ full, openMl: String(m) })}
              className={`px-2 py-1 text-[10px] font-bold rounded-md border transition-all ${openN === m ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-300'}`}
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
