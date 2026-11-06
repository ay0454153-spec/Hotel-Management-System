import React from 'react'

// Group filter pills — "All" plus one pill per active group with member count.
// Subtle accent styling; the active pill is visually obvious without a huge
// colored block.
export function KhataGroupFilters({ groups, selected, onSelect, totalCount }) {
  const pill = (active) =>
    `px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap ` +
    (active
      ? 'bg-amber-500 border-amber-500 text-white'
      : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300 hover:text-amber-700')

  return (
    <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="flex items-center gap-2 overflow-x-auto pb-1">
      <button className={pill(selected === 'all')} onClick={() => onSelect('all')}>
        All <span className="opacity-70">{totalCount}</span>
      </button>
      {groups.map(g => (
        <button key={g.id} className={pill(selected === g.id)} onClick={() => onSelect(g.id)}>
          {g.name} <span className="opacity-70">{g.customer_count ?? 0}</span>
        </button>
      ))}
    </div>
  )
}
