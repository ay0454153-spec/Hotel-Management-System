import React, { useMemo, useState } from 'react'
import { AlertTriangle, Search, CheckSquare, Square, Layers, ListChecks, X } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'

// Zero-stock scope picker. The operator chooses WHAT dies before the PIN
// gate — all of the scope, one category, or hand-picked SKUs. The parent
// gets the chosen target and shows the PIN modal with a scoped message.
export function ZeroStockModal({ isOpen, onClose, onConfirm, items = [], catList = [], scopeLabel = 'bar' }) {
  const [mode, setMode] = useState('all')       // all | category | items
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(new Set())

  const scopeItems = useMemo(() => items.filter(i => !Number(i.is_parent_brand)), [items])

  const catCounts = useMemo(() => {
    const m = new Map()
    for (const i of scopeItems) m.set(i.category || 'Uncategorized', (m.get(i.category || 'Uncategorized') || 0) + 1)
    return m
  }, [scopeItems])

  const withStock = (list) => list.filter(i => (Number(i.current_stock) || 0) !== 0 || (Number(i.store_stock) || 0) !== 0 || (Number(i.counter_stock) || 0) !== 0)

  const searchHits = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return []
    return scopeItems
      .filter(i => `${i.name} ${i.display_name || ''} ${i.category || ''} ${i.bottle_size_ml || ''}ml`.toLowerCase().includes(t))
      .slice(0, 30)
  }, [q, scopeItems])

  const pickedItems = scopeItems.filter(i => picked.has(i.id))

  const targetItems = mode === 'all' ? scopeItems
    : mode === 'category' ? scopeItems.filter(i => (i.category || 'Uncategorized') === cat)
    : pickedItems
  const willZero = withStock(targetItems)

  const canConfirm = mode === 'all' || (mode === 'category' && !!cat) || (mode === 'items' && picked.size > 0)

  const target = mode === 'all' ? { kind: 'all' }
    : mode === 'category' ? { kind: 'category', category: cat }
    : { kind: 'items', ids: [...picked] }

  const scopeText = mode === 'all' ? `ALL ${scopeLabel} stock`
    : mode === 'category' ? `${cat} only`
    : `${picked.size} picked item(s)`

  const toggle = (id) => setPicked(s => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n
  })

  const dn = (i) => (i.display_name || '').trim() || i.name

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Zero Stock — choose what to reset" size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" icon={AlertTriangle} disabled={!canConfirm}
            onClick={() => onConfirm(target, scopeText, willZero.length)}>
            Continue — {willZero.length} item{willZero.length !== 1 ? 's' : ''} will reset
          </Button>
        </>
      }>
      <div className="space-y-4">
        <div className="flex items-start gap-2 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          Zeroes store + counter + both pools on the chosen items. Sales history stays. Owner PIN needed on the next step.
        </div>

        <div className="space-y-2">
          {/* ALL */}
          <label className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${mode === 'all' ? 'border-red-400 bg-red-50/50' : 'border-gray-200 hover:border-gray-300'}`}>
            <input type="radio" name="zscope" checked={mode === 'all'} onChange={() => setMode('all')} className="accent-red-600" />
            <Layers className="w-4 h-4 text-red-500" />
            <span className="text-sm font-bold text-gray-800">All {scopeLabel} stock</span>
            <span className="ml-auto text-xs font-bold text-gray-400">{withStock(scopeItems).length} with stock</span>
          </label>

          {/* CATEGORY */}
          <label className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${mode === 'category' ? 'border-red-400 bg-red-50/50' : 'border-gray-200 hover:border-gray-300'}`}>
            <input type="radio" name="zscope" checked={mode === 'category'} onChange={() => setMode('category')} className="accent-red-600" />
            <ListChecks className="w-4 h-4 text-red-500" />
            <span className="text-sm font-bold text-gray-800">One category</span>
            <select
              value={cat}
              onClick={e => { e.stopPropagation(); setMode('category') }}
              onChange={e => { setCat(e.target.value); setMode('category') }}
              className="ml-auto text-xs font-bold border border-gray-300 rounded-lg px-2 py-1.5 bg-white">
              <option value="">— pick —</option>
              {catList.map(c => (
                <option key={c} value={c}>{c} · {catCounts.get(c) || 0}</option>
              ))}
            </select>
          </label>

          {/* ITEMS */}
          <label className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${mode === 'items' ? 'border-red-400 bg-red-50/50' : 'border-gray-200 hover:border-gray-300'}`}>
            <input type="radio" name="zscope" checked={mode === 'items'} onChange={() => setMode('items')} className="accent-red-600" />
            <CheckSquare className="w-4 h-4 text-red-500" />
            <span className="text-sm font-bold text-gray-800">Specific items</span>
            <span className="ml-auto text-xs font-bold text-gray-400">{picked.size} picked</span>
          </label>

          {mode === 'items' && (
            <div className="border border-gray-200 rounded-xl p-2 space-y-1">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search brand / size…"
                  className="w-full pl-8 pr-7 py-1.5 text-xs border border-gray-200 rounded-lg outline-none focus:border-red-400" />
                {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400"><X className="w-3.5 h-3.5" /></button>}
              </div>
              {pickedItems.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {pickedItems.map(i => (
                    <span key={i.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[11px] font-bold">
                      {dn(i)} <button onClick={() => toggle(i.id)} className="hover:text-red-900"><X className="w-3 h-3" /></button>
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-44 overflow-y-auto">
                {!q.trim() && <div className="px-2 py-3 text-center text-[11px] text-gray-400">Type to search items…</div>}
                {searchHits.map(i => {
                  const on = picked.has(i.id)
                  return (
                    <button key={i.id} onClick={() => toggle(i.id)}
                      className={`w-full flex items-center gap-2 px-2 py-1.5 text-left text-xs rounded-lg transition-colors ${on ? 'bg-red-50' : 'hover:bg-gray-50'}`}>
                      {on ? <CheckSquare className="w-3.5 h-3.5 text-red-600" /> : <Square className="w-3.5 h-3.5 text-gray-300" />}
                      <span className="font-semibold text-gray-800 truncate">{dn(i)}</span>
                      <span className="ml-auto text-[10px] text-gray-400 whitespace-nowrap">
                        {i.category} · {(Number(i.current_stock) || 0).toFixed(1)} {i.unit || 'btl'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
