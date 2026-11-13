import React from 'react'
import { fmtBtlMl } from '../../utils/stockFmt'

// src/components/stock/PoolChips.jsx
// Shared TP/NTP pool chips — blue = TP (excise-tracked), rose = NTP (direct).
// `pool` shape: { tp, non_tp, priority } — from inventory:getStockPools or
// register rows ({ tp_pool, ntp_pool, sell_priority } normalized upstream).
// hideNtp = owner's hide_non_tp gate: NTP figures must never render then.
// sizeMl (bottle_size_ml) → "6 + 60ml" layout; without it decimals fall back.
const EPS = 0.0005

export function PoolChips({ tp = 0, ntp = 0, priority = 'ntp', hideNtp = false, sizeMl = 0, className = '' }) {
  const fmt = (n) => Number(sizeMl) > 0
    ? fmtBtlMl(sizeMl, n)
    : (() => { const v = Number(n) || 0; return Math.abs(v) >= 10 ? v.toFixed(v % 1 ? 1 : 0) : v.toFixed(v % 1 ? 2 : 0) })()
  const hasTp = Number(tp) > EPS
  const hasNtp = !hideNtp && Math.abs(Number(ntp) || 0) > EPS
  if (!hasTp && !hasNtp) return null
  return (
    <span className={`inline-flex items-center gap-1 align-middle ${className}`}>
      {hasTp && (
        <span title="TP stock — excise-tracked (came in on a transport permit)"
          className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">
          TP {fmt(tp)}
        </span>
      )}
      {hasNtp && (
        <span title="Non-TP stock — direct purchase, never in excise"
          className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">
          NTP {fmt(ntp)}
        </span>
      )}
      {!hideNtp && (hasTp || hasNtp) && (
        <span title={`Sales drain ${priority === 'tp' ? 'TP (excise)' : 'non-TP (direct)'} stock first`}
          className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide border ${
            priority === 'tp' ? 'bg-indigo-50/50 text-indigo-500 border-indigo-100' : 'bg-rose-50/50 text-rose-500 border-rose-100'}`}>
          {priority === 'tp' ? 'TP 1st' : 'NTP 1st'}
        </span>
      )}
    </span>
  )
}

export default PoolChips
