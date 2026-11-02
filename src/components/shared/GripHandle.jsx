import React from 'react'
import { GripVertical } from 'lucide-react'

// GripHandle — the draggable affordance for useDragReorder rows.
// 28×32px target, subtle until hover. Spread useDragReorder's grip(i)
// props onto it.
export function GripHandle(props) {
  return (
    <span
      {...props}
      title="Drag to reorder"
      className="inline-flex items-center justify-center w-7 h-8 rounded-md text-gray-300 hover:text-gray-500 hover:bg-gray-100 cursor-grab active:cursor-grabbing touch-none select-none flex-shrink-0 transition-colors"
    >
      <GripVertical className="w-4 h-4" />
    </span>
  )
}
