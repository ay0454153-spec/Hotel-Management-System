import { useState } from 'react'

// useDragReorder — native HTML5 drag-and-drop reorder for a small list.
// Live-reorders as the pointer crosses rows (no drop bookkeeping needed),
// so the list settles exactly where the drag ends.
//
// Usage:
//   const drag = useDragReorder(setItems)
//   <div onDragEnter={drag.enter(i)} onDragOver={e => e.preventDefault()}
//        onDragEnd={drag.end} className={drag.dragIdx === i ? 'opacity-40' : ''}>
//     <GripHandle {...drag.grip(i)} />   // the only draggable element
//
// Works for nested lists too — pass a functional updater that writes the
// child array (e.g. areaDraft[i].tables) instead of a plain setList.
export function useDragReorder(setList) {
  const [dragIdx, setDragIdx] = useState(null)

  // Props for the drag HANDLE — only the handle is draggable, so text
  // selection and inputs inside the row still work normally.
  const grip = (i) => ({
    draggable: true,
    onDragStart: (e) => {
      setDragIdx(i)
      e.dataTransfer.effectAllowed = 'move'
      // Firefox requires some data payload or the drag never starts.
      e.dataTransfer.setData('text/plain', String(i))
    },
    onDragEnd: () => setDragIdx(null),
  })

  // Props for each ROW — dragEnter moves the dragged item to this index.
  const enter = (i) => () => {
    setDragIdx(prev => {
      if (prev === null || prev === i) return prev
      setList(list => {
        if (prev >= list.length || i >= list.length) return list
        const next = [...list]
        const [it] = next.splice(prev, 1)
        next.splice(i, 0, it)
        return next
      })
      return i
    })
  }

  return { dragIdx, grip, enter, end: () => setDragIdx(null) }
}
