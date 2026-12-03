import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { useSettingsStore } from '../../store/settingsStore'

// Bulk cost worksheet — closes the margin data gap in ONE sitting instead of
// hunting +Cost buttons brand by brand. Every liquor SKU in a grid; type the
// bottle cost once, Save writes each changed row through inventory:update —
// which itself records the cost_history audit row, so margins price as-of
// correctly from this moment on. Rows prefill with any cost already known.
export function CostWorksheetModal({ isOpen, onClose, onSaved }) {
  const toast = useToast()
  const currency = useSettingsStore(s => s.currency())
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [onlyMissing, setOnlyMissing] = useState(true)
  // inputs[invId] = string being edited; absent key = untouched (no write).
  const [inputs, setInputs] = useState({})
  const firstMissingRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return
    setInputs({})
    setSearch('')
    setLoading(true)
    ;(async () => {
      try {
        const all = await window.api.inventory.getAll()
        const liquor = (Array.isArray(all) ? all : [])
          .filter(i => Number(i.is_liquor) === 1 && !Number(i.is_parent_brand))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)))
        setItems(liquor)
      } catch (e) {
        toast.error(e.message || 'Failed to load inventory')
      } finally {
        setLoading(false)
      }
    })()
  }, [isOpen])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(i => {
      if (onlyMissing && Number(i.cost_per_unit) > 0) return false
      if (q && !String(i.name).toLowerCase().includes(q)) return false
      return true
    })
  }, [items, search, onlyMissing])

  const missingCount = useMemo(() => items.filter(i => !(Number(i.cost_per_unit) > 0)).length, [items])
  // Dirty rows = input differs from the item's current cost.
  const dirty = useMemo(() => items.filter(i => {
    const v = inputs[i.id]
    if (v == null) return false
    return (parseFloat(v) || 0) !== (Number(i.cost_per_unit) || 0)
  }), [items, inputs])

  // Suggestion ladder for an empty cost: nothing invented — just surface what
  // the master already carries so the operator can confirm with one click.
  const fillSuggested = (it) => {
    const cur = Number(it.cost_per_unit) || 0
    if (cur > 0) setInputs(s => ({ ...s, [it.id]: String(cur) }))
  }

  const save = async () => {
    if (!dirty.length) { toast.success('Nothing to save'); return }
    setSaving(true)
    let done = 0, failed = 0
    try {
      for (const it of dirty) {
        const v = parseFloat(inputs[it.id])
        if (!(v >= 0)) { failed++; continue }
        try {
          const r = await window.api.inventory.update(it.id, { cost_per_unit: v })
          if (r?.success) {
            done++
            // Reflect the saved cost locally so the row leaves the missing set.
            it.cost_per_unit = v
          } else failed++
        } catch (_) { failed++ }
      }
      if (failed) toast.error(`${done} saved, ${failed} failed`)
      else toast.success(`${done} cost${done === 1 ? '' : 's'} saved — margins update from this sale onward`)
      setInputs({})
      if (done && onSaved) onSaved()
    } finally {
      setSaving(false)
    }
  }

  const inp = 'w-24 px-2 py-1 text-right border border-gray-200 rounded-md text-[12px] font-bold outline-none focus:border-amber-400'

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Cost Worksheet — liquor purchase rates" size="xl">
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search brand…"
            className="px-2.5 py-1.5 border border-gray-200 rounded-lg text-[12px] w-52 outline-none focus:border-amber-400" />
          <button type="button" onClick={() => setOnlyMissing(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${onlyMissing ? 'bg-rose-50 border-rose-200 text-rose-700' : 'border-gray-200 text-gray-500'}`}>
            {onlyMissing ? `Missing only (${missingCount})` : 'Showing all'}
          </button>
          <div className="flex-1" />
          <span className="text-[11px] text-gray-400">{dirty.length ? `${dirty.length} changed` : 'type costs inline'}</span>
          <button type="button" onClick={save} disabled={saving || !dirty.length}
            className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-[12px] font-extrabold hover:bg-emerald-700 disabled:opacity-40">
            {saving ? 'Saving…' : `Save ${dirty.length || ''}`}
          </button>
        </div>
        <div className="text-[11px] text-gray-400 -mt-1">
          Cost is per <b>bottle</b> (the stock unit). Saves write the audit trail — past sales keep their historical cost.
        </div>
        <div className="max-h-[60vh] overflow-y-auto border border-gray-100 rounded-lg">
          {loading ? (
            <div className="py-10 text-center text-gray-400 text-sm">Loading inventory…</div>
          ) : rows.length === 0 ? (
            <div className="py-10 text-center text-gray-400 text-sm">
              {onlyMissing ? 'No missing costs — every liquor SKU is priced' : 'No liquor items match'}
            </div>
          ) : (
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-gray-50 z-10">
                <tr className="text-left text-[10px] uppercase tracking-wider text-gray-400">
                  <th className="px-3 py-2">Brand</th>
                  <th className="px-2 py-2 text-right">Size</th>
                  <th className="px-2 py-2 text-right">MRP</th>
                  <th className="px-2 py-2 text-right">Current cost</th>
                  <th className="px-2 py-2 text-right">Cost/btl</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((it, idx) => {
                  const cur = Number(it.cost_per_unit) || 0
                  const val = inputs[it.id]
                  const missing = !(cur > 0)
                  const edited = val != null && (parseFloat(val) || 0) !== cur
                  return (
                    <tr key={it.id} className={`border-t border-gray-100 ${missing ? 'bg-rose-50/40' : ''}`}>
                      <td className="px-3 py-1.5 font-medium">
                        {it.name}
                        {missing && <span className="ml-1.5 px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-bold uppercase">no cost</span>}
                      </td>
                      <td className="px-2 py-1.5 text-right text-gray-500">{it.bottle_size_ml ? `${it.bottle_size_ml}ml` : '—'}</td>
                      <td className="px-2 py-1.5 text-right text-gray-500">{Number(it.mrp) > 0 ? fmtINR(it.mrp, currency) : '—'}</td>
                      <td className="px-2 py-1.5 text-right text-gray-400">{cur > 0 ? fmtINR(cur, currency) : '—'}</td>
                      <td className="px-2 py-1.5 text-right">
                        <input ref={idx === 0 ? firstMissingRef : null} type="number" min="0" step="0.01"
                          value={val != null ? val : (cur > 0 ? String(cur) : '')}
                          onChange={e => setInputs(s => ({ ...s, [it.id]: e.target.value }))}
                          onFocus={() => { if (val == null) fillSuggested(it) }}
                          placeholder="0.00"
                          className={`${inp} ${edited ? 'border-amber-400 bg-amber-50' : ''}`} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  )
}

// Tiny local formatter — the panels' fmtC is not exported; rates here are
// small integers/decimals, so grouping + 0-2dp is enough.
function fmtINR(v, currency = '₹') {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return `${currency}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}
