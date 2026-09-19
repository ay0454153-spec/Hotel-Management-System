import React from 'react'

// Shared pill-chip filter row — one style for all filter bars.
// Replaces the inline-style chip copies in KitchenOrders / BarOrders /
// ServiceBoard. Active = solid amber (matches KhataGroupFilters +
// TablesScreen area tabs).
//
// options: array of strings or { value, label } objects.
export function FilterChips({ options, value, onChange, className = '' }) {
  return (
    <div className={`flex items-center gap-1.5 flex-wrap ${className}`}>
      {options.map(opt => {
        const o = typeof opt === 'string'
          ? { value: opt, label: opt === 'all' ? 'All' : opt.toUpperCase() }
          : opt
        const active = value === o.value
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
              active
                ? 'bg-amber-500 border-amber-500 text-white'
                : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300 hover:text-amber-700'
            }`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
