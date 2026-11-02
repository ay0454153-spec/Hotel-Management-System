import React, { useState } from 'react'
import { Wine, ToggleLeft, ToggleRight, Plus, Check } from 'lucide-react'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { useSettingsStore } from '../../store/settingsStore'

const SIZE_TOKEN = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/ig
const cleanN = (s) => String(s || '').toLowerCase()
  .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ').trim()

// Peg/ML version sheet for one brand — bottle-sectioned exactly like the
// POS variation modal's edit mode: one "From <bottle>" section per source
// SKU (live counter stock + excise name), that bottle's rows under it
// (edit ml / price, hide, relink), and an add-a-size row. Brand-matched
// bottles with no rows yet still get a section so a peg can be created on
// them "if needed" — the parked 180ml SKUs surface here automatically.
export function BrandPegsModal({ label, rows, inventoryItems, onClose, onToggle, onSaved }) {
  const toast = useToast()
  const currency = useSettingsStore(s => s.currency())
  const [editingId, setEditingId] = useState(null)  // price edit
  const [editVal, setEditVal] = useState('')
  const [drafts, setDrafts] = useState({})          // itemId -> { ml }
  const [addDrafts, setAddDrafts] = useState({})    // invId -> { ml, price }
  const [extraItems, setExtraItems] = useState([])  // pegs added this session

  const invById = (id) => (inventoryItems || []).find(i => Number(i.id) === Number(id))
  const invName = (inv) => (inv?.display_name || '').trim() || inv?.name

  // Brand-matched liquor SKUs — same clean-name matching the POS modal
  // uses. Sub-brand SKUs are excluded from relink/add targets: peg rows
  // link to the parent shell or a standalone SKU (backend menuLinkError
  // enforces the same).
  const brand = cleanN(label)
  const brandBottles = (inventoryItems || [])
    .filter(i => i.is_liquor && !i.parent_item_id)
    .filter(i => {
      const n = cleanN(i.name), d = cleanN(i.display_name)
      if (!brand) return false
      return (n && (n === brand || n.startsWith(brand) || brand.startsWith(n) || n.includes(brand)))
        || (d && (d === brand || d.startsWith(brand)))
    })

  // Bottle sections — rows grouped by the SKU they actually drain.
  const byInv = new Map()
  const unlinked = []
  ;(rows || []).forEach(r => {
    const inv = r.inventory_item_id ? invById(r.inventory_item_id) : null
    if (inv) {
      if (!byInv.has(inv.id)) byInv.set(inv.id, { inv, items: [] })
      byInv.get(inv.id).items.push(r)
    } else unlinked.push(r)
  })
  const linkedSections = [...byInv.values()]
    .sort((a, b) => (a.inv.bottle_size_ml || 99999) - (b.inv.bottle_size_ml || 99999))
  const linkedIds = new Set(linkedSections.map(s => s.inv.id))
  const allSections = [...linkedSections,
    ...brandBottles.filter(i => !linkedIds.has(i.id)).map(inv => ({ inv, items: [] }))]

  // Shell sub-brands in drain order — pegResolve pours the first stocked sub.
  const childrenOf = (id) => (inventoryItems || [])
    .filter(i => Number(i.parent_item_id) === Number(id))
    .sort((a, b) => (Number(a.pour_priority) || 999999) - (Number(b.pour_priority) || 999999) || a.id - b.id)
  const drainingId = (inv) => childrenOf(inv.id).find(s => Number(s.counter_stock) > 0)?.id ?? null

  // Relink targets — brand bottles, plus the row's current bottle when the
  // name match missed it so the select always shows the real state.
  const relinkOptions = (item) => {
    const cur = item.inventory_item_id ? invById(item.inventory_item_id) : null
    const opts = brandBottles.slice()
    if (cur && !opts.some(o => Number(o.id) === Number(cur.id))) opts.push(cur)
    return opts.sort((a, b) => (a.bottle_size_ml || 99999) - (b.bottle_size_ml || 99999))
  }

  const savePrice = async (item) => {
    const p = parseFloat(editVal)
    setEditingId(null)
    if (isNaN(p) || p < 0) { toast.error('Invalid price'); return }
    if (p === Number(item.price)) return
    const r = await window.api.menu.setPrice(item.id, p)
    if (r && r.success === false) { toast.error(r.error || 'Failed to save price'); return }
    toast.success(`${item.name} → ${currency}${p.toFixed(2)}`)
    onSaved()
  }

  // Size change re-tokens the row name ("8PM 90ml" → "8PM 60ml") — the
  // same updateItem call the POS edit mode makes.
  const saveMl = async (item) => {
    const d = drafts[item.id]
    if (!d) return
    const ml = parseInt(d.ml, 10)
    if (!Number.isFinite(ml) || ml <= 0) { toast.error('Invalid ml'); return }
    if (ml === Number(item.peg_size_ml)) {
      setDrafts(p => { const c = { ...p }; delete c[item.id]; return c })
      return
    }
    const base = String(item.name || '').replace(SIZE_TOKEN, ' ').replace(/\s+/g, ' ').trim()
    const r = await window.api.menu.updateItem(item.id, {
      category_id: item.category_id, name: `${base} ${ml}ml`,
      description: item.description, price: item.price,
      is_available: item.is_available !== false && item.is_available !== 0,
      inventory_item_id: item.inventory_item_id, peg_size_ml: ml,
      barcode: item.barcode, short_code: item.short_code,
    })
    if (r && r.success === false) { toast.error(r.error || 'Save failed'); return }
    toast.success(`${item.name} → ${ml}ml`)
    setDrafts(p => { const c = { ...p }; delete c[item.id]; return c })
    onSaved()
  }

  // Relink a size to another source bottle — e.g. pegs off the 750 onto
  // the 180 SKU. Backend blocks links to sub-brand SKUs (menuLinkError).
  const relink = async (item, invId) => {
    if (!invId || Number(invId) === Number(item.inventory_item_id)) return
    const r = await window.api.menu.updateItem(item.id, {
      category_id: item.category_id, name: item.name, description: item.description,
      price: item.price, is_available: item.is_available !== false && item.is_available !== 0,
      inventory_item_id: Number(invId), peg_size_ml: item.peg_size_ml || null,
      barcode: item.barcode, short_code: item.short_code,
    })
    if (r && r.success === false) { toast.error(r.error || 'Relink failed'); return }
    toast.success(`${item.name} → ${invName(invById(invId))}`)
    onSaved()
  }

  // Suggest a new size's price off the bottle's rate (menu:calculatePrice).
  const suggestPrice = async (inv, ml) => {
    const r = await window.api.menu.calculatePrice({ inventory_item_id: inv.id, peg_size_ml: ml })
    if (r?.success && r.price > 0) {
      setAddDrafts(prev => ({ ...prev, [inv.id]: { ml: String(ml), price: String(Math.round(r.price)) } }))
    }
  }

  // New peg row onto this bottle — lands on POS & Bar Stock via menu-changed.
  const addPeg = async (inv) => {
    const d = addDrafts[inv.id] || {}
    const ml = parseInt(d.ml, 10)
    const price = parseFloat(d.price)
    if (!Number.isFinite(ml) || ml <= 0 || !Number.isFinite(price) || price <= 0) {
      toast.error('Enter ml + price'); return
    }
    const categoryId = rows?.[0]?.category_id ?? null
    if (categoryId == null) { toast.error('No category to attach this peg to'); return }
    const name = `${label} ${ml}ml`
    const r = await window.api.menu.addItem({
      category_id: categoryId, name, price, is_available: 1,
      inventory_item_id: inv.id, peg_size_ml: ml,
    })
    if (r?.success) {
      setExtraItems(prev => [...prev, {
        id: r.id, name, price, peg_size_ml: ml, inventory_item_id: inv.id,
        category_id: categoryId, is_available: 1,
      }])
      setAddDrafts(prev => ({ ...prev, [inv.id]: { ml: '', price: '' } }))
      toast.success(`${name} added`)
      onSaved()
    } else {
      toast.error(r?.error || 'Add failed')
    }
  }

  // One peg/bottle row — ml field (✓ saves), name, click-edit price,
  // hide toggle, and a "Pours from" relink select for peg rows.
  const renderRow = (item) => {
    const isPeg = !!item.peg_size_ml
    const d = drafts[item.id]
    const relinks = isPeg ? relinkOptions(item) : []
    const on = item.is_available !== 0
    return (
      <div key={item.id} className={`px-3 py-2 ${on ? '' : 'bg-gray-50/70'}`}>
        <div className="flex items-center gap-2">
          {isPeg ? (
            <span className="inline-flex items-center flex-shrink-0">
              <input
                type="number" min="1"
                value={d?.ml ?? item.peg_size_ml}
                onChange={e => setDrafts(p => ({ ...p, [item.id]: { ml: e.target.value } }))}
                onKeyDown={e => { if (e.key === 'Enter') saveMl(item) }}
                title="Peg size — type a new ml, then ✓ / Enter saves"
                className="w-16 px-1.5 py-1 text-xs font-extrabold text-violet-800 bg-violet-50 border border-violet-100 rounded-lg text-center focus:outline-none focus:ring-1 focus:ring-violet-400"
              />
              <span className="ml-1 text-[11px] font-bold text-violet-400">ml</span>
            </span>
          ) : (
            <span className="w-16 text-center px-1 py-1 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-extrabold uppercase flex-shrink-0">Bottle</span>
          )}
          {isPeg && d && Number(d.ml) !== Number(item.peg_size_ml) && (
            <button onClick={() => saveMl(item)} title="Save new size"
              className="w-6 h-6 flex-shrink-0 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center">
              <Check className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="text-sm font-semibold text-gray-900 truncate min-w-0 flex-1" title={item.name}>{item.name}</span>
          {editingId === item.id ? (
            <input
              autoFocus
              type="number" min="0" step="0.01"
              value={editVal}
              onChange={e => setEditVal(e.target.value)}
              onBlur={() => savePrice(item)}
              onKeyDown={e => {
                e.stopPropagation()
                if (e.key === 'Enter') savePrice(item)
                if (e.key === 'Escape') setEditingId(null)
              }}
              className="w-20 px-2 py-1 text-sm font-bold border border-amber-400 rounded-lg text-right focus:outline-none focus:ring-2 focus:ring-amber-400 flex-shrink-0"
            />
          ) : (
            <button
              onClick={() => { setEditingId(item.id); setEditVal(String(item.price)) }}
              title="Click to edit price"
              className="text-sm font-extrabold text-amber-600 hover:bg-amber-50 px-2 py-0.5 rounded-lg transition-colors cursor-text flex-shrink-0"
            >{currency}{Number(item.price).toFixed(2)}</button>
          )}
          <button
            onClick={() => { onToggle?.(item); item.is_available = on ? 0 : 1 }}
            title={on ? 'Mark unavailable' : 'Mark available'}
            className={`inline-flex items-center gap-1 text-[11px] font-bold rounded-lg px-2 py-1 border transition-colors flex-shrink-0 ${
              on
                ? 'text-emerald-700 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                : 'text-gray-500 bg-gray-50 border-gray-200 hover:bg-gray-100'
            }`}
          >
            {on ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
            {on ? 'On' : 'Hidden'}
          </button>
        </div>
        {isPeg && (item.inventory_item_id ? relinks.length > 1 : relinks.length > 0) && (
          <div className="flex items-center gap-1.5 mt-1.5">
            <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wide flex-shrink-0">Pours from</span>
            <select
              value={item.inventory_item_id || ''}
              onChange={e => relink(item, e.target.value)}
              className="flex-1 min-w-0 px-1.5 py-0.5 text-[11px] font-bold border border-gray-200 rounded-lg bg-white outline-none focus:ring-1 focus:ring-violet-400"
            >
              {!item.inventory_item_id && <option value="">— pick bottle —</option>}
              {relinks.map(bi => (
                <option key={bi.id} value={bi.id}>
                  {bi.name}{bi.bottle_size_ml ? ` · ${bi.bottle_size_ml}ml` : ''}{Number(bi.counter_stock) > 0 ? ` · ${Number(bi.counter_stock).toFixed(1)} btl` : ' · empty'}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    )
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      title={
        <span className="inline-flex items-center gap-2">
          <Wine className="w-4 h-4 text-violet-600" />
          {label} — peg / ml versions
        </span>
      }
    >
      <div className="space-y-3 py-1">
        {/* Unlinked rows — red flag, they deduct zero stock */}
        {unlinked.length > 0 && (
          <div className="bg-red-50 border border-red-100 rounded-xl overflow-hidden">
            <div className="px-3 py-2 text-[11px] font-bold text-red-700 border-b border-red-100">
              No bottle linked — these rows deduct zero stock.
            </div>
            <div className="divide-y divide-red-100/60">{unlinked.map(item => renderRow(item))}</div>
          </div>
        )}

        {/* Bottle sections — same "From <bottle>" model as the POS modal */}
        {allSections.map(({ inv, items: secRows }) => {
          const stock = Number(inv.counter_stock)
          const subs = inv.is_parent_brand ? childrenOf(inv.id) : []
          const next = subs.length ? drainingId(inv) : null
          const rowsHere = [
            ...secRows,
            ...extraItems.filter(e => Number(e.inventory_item_id) === Number(inv.id) && !secRows.some(r => r.id === e.id)),
          ].sort((a, b) => (Number(a.peg_size_ml) || 99999) - (Number(b.peg_size_ml) || 99999))
          return (
            <div key={inv.id} className="border border-violet-100 rounded-xl overflow-hidden bg-white">
              {/* Source bottle — POS name + excise name + live counter stock */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-violet-50/70 border-b border-violet-100">
                <div className="min-w-0 flex items-baseline gap-1.5 flex-wrap">
                  <span className="text-[11px] font-black uppercase tracking-wider text-violet-600">
                    From {invName(inv)}
                  </span>
                  {inv.name !== invName(inv) && (
                    <span className="text-[11px] font-bold text-violet-400/80" title="Excise / legal name">({inv.name})</span>
                  )}
                  {inv.bottle_size_ml ? (
                    <span className="text-[11px] font-bold text-violet-400">· {inv.bottle_size_ml}ml</span>
                  ) : null}
                </div>
                <span className={`text-[11px] font-extrabold flex-shrink-0 ${stock <= 0 ? 'text-red-600' : stock <= 5 ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {Number.isInteger(stock) ? stock : stock.toFixed(2)} in stock
                </span>
              </div>

              {/* Shell sub-brands — drain order, first stocked marked 'next' */}
              {subs.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-3 pt-2 pb-1">
                  {subs.map(s => {
                    const draining = next === s.id
                    const empty = !(Number(s.counter_stock) > 0)
                    return (
                      <span
                        key={s.id}
                        title={`${invName(s)} · counter ${(Number(s.counter_stock) || 0).toFixed(2)} btl${s.pour_priority ? ` · pour #${s.pour_priority}` : ''}`}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border ${
                          draining
                            ? 'bg-amber-100 text-amber-800 border-amber-300'
                            : empty
                              ? 'bg-gray-50 text-gray-400 border-gray-200 border-dashed'
                              : 'bg-white text-gray-700 border-gray-200'
                        }`}
                      >
                        {invName(s)}
                        <span className="tabular-nums font-semibold opacity-80">{(Number(s.counter_stock) || 0).toFixed(1)}btl</span>
                        {draining && <span className="text-[9px] font-black uppercase text-amber-600">next</span>}
                      </span>
                    )
                  })}
                </div>
              )}

              {/* Rows draining this bottle */}
              <div className="divide-y divide-gray-50">
                {rowsHere.map(item => renderRow(item))}
                {rowsHere.length === 0 && (
                  <div className="px-3 py-2 text-[11px] font-semibold text-gray-400">No sizes on this bottle yet — add one below.</div>
                )}
              </div>

              {/* Add a size to this bottle — price suggests off its rate */}
              <div className="flex items-center gap-1.5 px-3 py-2 border-t border-dashed border-violet-200 bg-violet-50/30">
                <input
                  type="number" min="1"
                  value={addDrafts[inv.id]?.ml || ''}
                  onChange={e => setAddDrafts(prev => ({ ...prev, [inv.id]: { ...prev[inv.id], ml: e.target.value } }))}
                  onBlur={e => { const ml = parseInt(e.target.value, 10); if (ml > 0 && !(addDrafts[inv.id]?.price)) suggestPrice(inv, ml) }}
                  className="w-16 px-1.5 py-1 text-xs font-bold border border-gray-300 rounded-lg text-center focus:outline-none focus:ring-1 focus:ring-violet-400"
                  placeholder="ml"
                />
                <span className="text-[11px] font-bold text-gray-400">ml</span>
                <input
                  type="number" min="0" step="0.01"
                  value={addDrafts[inv.id]?.price || ''}
                  onChange={e => setAddDrafts(prev => ({ ...prev, [inv.id]: { ...prev[inv.id], price: e.target.value } }))}
                  onKeyDown={e => { if (e.key === 'Enter') addPeg(inv) }}
                  className="flex-1 min-w-0 px-1.5 py-1 text-xs font-bold border border-gray-300 rounded-lg text-right focus:outline-none focus:ring-1 focus:ring-violet-400"
                  placeholder="price"
                />
                <button
                  onClick={() => addPeg(inv)}
                  title="Add this size to this bottle"
                  className="h-7 px-2.5 flex-shrink-0 rounded-lg bg-violet-500 hover:bg-violet-600 text-white text-[11px] font-extrabold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> ADD
                </button>
              </div>
            </div>
          )
        })}

        {(rows || []).length === 0 && allSections.length === 0 && (
          <div className="px-3 py-6 text-center text-sm text-gray-400">No peg/ml rows for this brand.</div>
        )}
        <p className="text-[11px] font-semibold text-gray-400">
          Every size drains the bottle in its section header — the same bottles POS shows. Edit ml or price inline, 'Pours from' relinks a size to another bottle, and the bottom row adds a new size. Changes land on POS &amp; Bar Stock immediately.
        </p>
      </div>
    </Modal>
  )
}
