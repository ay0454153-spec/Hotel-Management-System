import React, { useState, useRef, useEffect, useImperativeHandle, forwardRef } from 'react'
import { Search, Plus, Lock, Pencil } from 'lucide-react'

// SupplierPicker — keyboard-first dealer typeahead for the purchase header.
// Enter picks the highlighted/first match; ArrowUp/Down move the highlight;
// Escape closes the list without disturbing the screen. Pure frontend — it
// reads the existing suppliers array; no backend or IPC change.
export const SupplierPicker = forwardRef(function SupplierPicker(
  { suppliers, value, onSelect, onNewSupplier, onEditSupplier, disabled, autoFocus }, ref
) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const boxRef = useRef(null)
  const inputRef = useRef(null)

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
  }))

  // Close the dropdown on outside click.
  useEffect(() => {
    const close = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // Arrowed highlight must stay inside the dropdown viewport.
  useEffect(() => {
    if (!open) return
    boxRef.current?.querySelector(`[data-opt="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [hi, open])

  const selected = suppliers.find(s => s.id === parseInt(value))

  const q = query.trim().toLowerCase()
  const results = (q
    ? suppliers.filter(s =>
        `${s.name} ${s.scm_party_code || ''} ${s.phone || ''} ${s.district || ''}`.toLowerCase().includes(q))
    : suppliers
  ).slice(0, 30)

  const pick = (s) => {
    onSelect(s)
    setQuery('')
    setOpen(false)
    setHi(0)
  }

  const clear = () => {
    onSelect(null)
    setQuery('')
    setTimeout(() => inputRef.current?.focus(), 0)
  }

  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setHi(h => Math.min(h + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHi(h => Math.max(h - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      if (open && results.length > 0) pick(results[Math.min(hi, results.length - 1)])
      else setOpen(true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      setQuery('')
    }
  }

  const inputCls = 'w-full pl-8 pr-8 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:border-amber-500 focus:ring-1 focus:ring-amber-200 outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-500'

  // Locked / selected state — compact chip, click ✕ (when editable) to change.
  if (selected && !open) {
    return (
      <div className="relative" ref={boxRef}>
        <div className={`${inputCls} flex items-center justify-between gap-2 font-semibold text-gray-900`}>
          <span className="truncate">{selected.name}</span>
          {disabled
            ? <Lock className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
            : <span className="flex items-center gap-1.5 flex-shrink-0">
                {onEditSupplier && (
                  <button type="button" onClick={() => onEditSupplier(selected)} title="Edit supplier details"
                    className="text-gray-400 hover:text-amber-600 transition-colors"><Pencil className="w-3 h-3" /></button>
                )}
                <button type="button" onClick={clear} title="Change supplier"
                  className="text-[11px] font-bold text-gray-400 hover:text-red-500">✕</button>
              </span>}
        </div>
      </div>
    )
  }

  return (
    <div className="relative" ref={boxRef}>
      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        disabled={disabled}
        className={inputCls}
        placeholder="Search supplier / dealer…"
        value={query}
        onChange={e => { setQuery(e.target.value); setOpen(true); setHi(0) }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
      />
      {open && !disabled && (
        <div className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg divide-y divide-gray-50">
          {onNewSupplier && (
            <button type="button" onClick={() => { setOpen(false); onNewSupplier() }}
              className="w-full text-left px-3 py-2 text-xs font-semibold text-amber-700 hover:bg-amber-50 flex items-center gap-1.5">
              <Plus className="w-3 h-3" /> New supplier…
            </button>
          )}
          {results.map((s, i) => (
            <button type="button" key={s.id} data-opt={i}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(s)}
              className={`w-full text-left px-3 py-1.5 flex items-center justify-between gap-2 ${i === hi ? 'bg-amber-50' : ''}`}>
              <span className="text-xs font-medium text-gray-900 truncate">{s.name}</span>
              <span className="text-[11px] text-gray-400 whitespace-nowrap font-mono">
                {s.scm_party_code || ''}{s.district ? ` · ${s.district}` : ''}
              </span>
            </button>
          ))}
          {results.length === 0 && <div className="px-3 py-2 text-xs text-gray-400">No suppliers match</div>}
        </div>
      )}
    </div>
  )
})
