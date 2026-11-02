import React from 'react'

// Numbered workflow section header — communicates the operator sequence:
// 1 Purchase Document → 2 Add Stock Item → 3 Added Items → 4 Purchase Summary.
export function SectionHead({ step, title, hint, right }) {
  return (
    <div className="flex items-center gap-2.5 mb-2">
      <span className="w-5 h-5 rounded-md bg-gray-800 text-white text-[11px] font-bold flex items-center justify-center flex-shrink-0">
        {step}
      </span>
      <span className="text-sm font-bold text-gray-800 uppercase tracking-wide">{title}</span>
      {hint && <span className="text-[11px] text-gray-500 font-normal">{hint}</span>}
      {right && <div className="ml-auto">{right}</div>}
    </div>
  )
}
