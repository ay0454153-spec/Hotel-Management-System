import React, { useEffect, useState } from 'react'
import { Plus, Pencil, Check, EyeOff } from 'lucide-react'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { fmtPrice, getVariationStockLeft } from './posUtils'
import { useAuthStore } from '../../store/authStore'

const SIZE_TOKEN = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/ig

// Brand variation modal — pours grouped by SOURCE BOTTLE (each section
// header shows that bottle's counter stock). Number keys 1-9 add the
// row directly. Edit mode (pencil / right-click tile) lets staff change
// a row's ml + price, hide a size, or ADD a new peg to a bottle.
export function LiquorVariationModal({ variationModal, onClose, localCart, onAddToCart, currency, onDataChanged }) {
  const { user } = useAuthStore()
  // Menu structure edits (peg ml, bottle links, add peg) are manager+
  // territory — counter staff get view + price-override only.
  const canEdit = ['owner', 'manager', 'admin'].includes(user?.role)
  const toast = useToast()
  const [editMode, setEditMode] = useState(false)
  const [drafts, setDrafts] = useState({})       // itemId -> { ml, price }
  const [addDrafts, setAddDrafts] = useState({}) // bottleId -> { ml, price }
  const [extraItems, setExtraItems] = useState([]) // pegs added this session
  const [hiddenIds, setHiddenIds] = useState(new Set())
  const [brandInv, setBrandInv] = useState([])   // liquor SKUs — edit mode only

  // Fresh state every time the modal opens.
  useEffect(() => {
    setEditMode(!!variationModal?.edit && canEdit)
    setDrafts({})
    setAddDrafts({})
    setExtraItems([])
    setHiddenIds(new Set())
    setBrandInv([])
  }, [variationModal]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load the liquor SKU catalog when edit mode opens — needed for the
  // per-row bottle relink and the "peg this bottle too" picker.
  useEffect(() => {
    if (!editMode) return
    window.api.inventory.getAll('liquor')
      .then(r => setBrandInv(Array.isArray(r) ? r : []))
      .catch(() => {})
  }, [editMode])

  // Number-key shortcuts — 1..9 add the nth row (view mode only).
  useEffect(() => {
    if (!variationModal || editMode) return
    const flat = (variationModal.bottles?.length
      ? variationModal.bottles.flatMap(b => b.items)
      : variationModal.items) || []
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      const n = parseInt(e.key, 10)
      if (n >= 1 && n <= Math.min(9, flat.length)) {
        const item = flat[n - 1]
        if (item && item.price > 0) { e.preventDefault(); onAddToCart(item) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [variationModal, onAddToCart, editMode])

  // Brand-matched bottles from the catalog — same name cleaning as the
  // composer so "Royal Stag" finds "ROYAL STAG 180ML" / "750ML".
  const cleanN = (s) => String(s || '').toLowerCase()
    .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim()
  const brandBottles = brandInv.filter(i => {
    const n = cleanN(i.name)
    const b = cleanN(variationModal?.brandName)
    return b && n && (n === b || n.startsWith(b) || b.startsWith(n) || n.includes(b))
  })

  const draftFor = (item) => drafts[item.id] || { ml: item.peg_size_ml ?? '', price: item.price ?? '' }
  const setDraft = (item, patch) =>
    setDrafts(prev => ({ ...prev, [item.id]: { ...draftFor(item), ...prev[item.id], ...patch } }))

  // Save one row: peg change → full updateItem (name re-tokened to match);
  // price-only → lightweight setPrice. Item object mutated so the open
  // modal + tiles stay consistent until the menu reload lands.
  const saveRow = async (item) => {
    const d = drafts[item.id]
    if (!d) return
    const price = parseFloat(d.price)
    if (!Number.isFinite(price) || price < 0) return
    // Sealed-bottle rows carry no peg_size_ml — price-only save.
    if (!item.peg_size_ml) {
      if (price === Number(item.price)) return
      await window.api.menu.setPrice(item.id, price)
      item.price = price
      onDataChanged?.()
      return
    }
    const ml = parseInt(d.ml, 10)
    if (!Number.isFinite(ml) || ml <= 0) return
    const pegChanged = ml !== Number(item.peg_size_ml)
    const priceChanged = price !== Number(item.price)
    if (!pegChanged && !priceChanged) return
    if (pegChanged) {
      const base = String(item.name || '').replace(SIZE_TOKEN, ' ').replace(/\s+/g, ' ').trim()
      const name = `${base} ${ml}ml`
      await window.api.menu.updateItem(item.id, {
        category_id: item.category_id, name, description: item.description,
        price, is_available: item.is_available !== false && item.is_available !== 0,
        inventory_item_id: item.inventory_item_id, peg_size_ml: ml, barcode: item.barcode,
      })
      item.name = name
      item.peg_size_ml = ml
      item.price = price
    } else {
      await window.api.menu.setPrice(item.id, price)
      item.price = price
    }
    onDataChanged?.()
  }

  // Hide a size from the POS (is_available=0) — reversible from Menu Items.
  const hideRow = async (item) => {
    await window.api.menu.toggleAvailable(item.id)
    setHiddenIds(prev => new Set([...prev, item.id]))
    onDataChanged?.()
  }

  // Auto-suggest the new peg's price from the bottle's cost (menu:calculatePrice).
  const suggestPrice = async (b, ml) => {
    if (!b.id || !ml) return
    const r = await window.api.menu.calculatePrice({ inventory_item_id: b.id, peg_size_ml: ml })
    if (r?.success && r.price > 0) {
      setAddDrafts(prev => ({ ...prev, [b.id]: { ml: String(ml), price: String(Math.round(r.price)) } }))
    }
  }

  // Relink a row to a different source bottle (e.g. pour 750 not 180).
  const relink = async (item, invId) => {
    if (!invId || Number(invId) === Number(item.inventory_item_id)) return
    await window.api.menu.updateItem(item.id, {
      category_id: item.category_id, name: item.name, description: item.description,
      price: item.price, is_available: item.is_available !== false && item.is_available !== 0,
      inventory_item_id: Number(invId), peg_size_ml: item.peg_size_ml || null, barcode: item.barcode,
    })
    item.inventory_item_id = Number(invId)
    onDataChanged?.()
  }

  // Add a brand-new peg row onto this bottle.
  const addPeg = async (b) => {
    const d = addDrafts[b.id] || {}
    const ml = parseInt(d.ml, 10)
    const price = parseFloat(d.price)
    if (!Number.isFinite(ml) || ml <= 0 || !Number.isFinite(price) || price <= 0) return
    const sibling = b.items[0] || extraItems.find(e => e.inventory_item_id === b.id)
    // Fresh bottle sections (edit mode, items: []) have no sibling —
    // the peg still belongs to THIS brand, so any brand row's category
    // is the right one. ?? null keeps undefined out of sql.js binds.
    const categoryId = sibling?.category_id
      ?? variationModal?.items?.[0]?.category_id
      ?? variationModal?.bottles?.flatMap(x => x.items)[0]?.category_id
      ?? null
    if (categoryId == null) { toast.error('No category to attach this peg to'); return }
    const name = `${variationModal.brandName} ${ml}ml`
    const r = await window.api.menu.addItem({
      category_id: categoryId, name, price, is_available: 1,
      inventory_item_id: b.id, peg_size_ml: ml,
    })
    if (r?.success) {
      setExtraItems(prev => [...prev, {
        id: r.id, name, price, peg_size_ml: ml, inventory_item_id: b.id,
        category_id: categoryId, is_available: 1,
        bottle_name: b.name, bottle_size_ml: b.sizeMl, counter_stock: b.stock,
      }])
      setAddDrafts(prev => ({ ...prev, [b.id]: { ml: '', price: '' } }))
      onDataChanged?.()
    }
  }

  const baseSections = variationModal?.bottles?.length
    ? variationModal.bottles
    : [{ id: 'flat', name: '', sizeMl: 0, stock: null, items: variationModal?.items || [] }]
  // Edit mode: brand bottles that have NO menu rows yet get a section so
  // staff can peg a 750ml even if only the 180ml is on the menu today.
  const linkedIds = new Set(baseSections.map(b => b.id).filter(x => typeof x === 'number'))
  const sections = editMode
    ? [...baseSections, ...brandBottles.filter(i => !linkedIds.has(i.id))
        .map(i => ({ id: i.id, name: i.name, sizeMl: Number(i.bottle_size_ml) || 0, stock: Number(i.current_stock) || 0, items: [] }))]
    : baseSections

  let rowIdx = 0
  return (
    <Modal
      isOpen={!!variationModal}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2.5">
          <span>{editMode ? 'Edit' : 'Select Size'} — {variationModal?.brandName || ''}</span>
          {canEdit && (
            <button
              onClick={() => setEditMode(v => !v)}
              className={`flex items-center gap-1 text-[10px] font-extrabold px-2 py-1 rounded-lg transition-colors ${
                editMode ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Pencil className="w-3 h-3" /> {editMode ? 'DONE' : 'EDIT'}
            </button>
          )}
        </span>
      }
      size="sm"
    >
      <div className="space-y-3 py-1">
        {sections.map(b => {
          const rows = [...b.items, ...extraItems.filter(e => e.inventory_item_id === b.id)]
            .filter(i => !hiddenIds.has(i.id))
          return (
            <div key={b.id ?? 'flat'}>
              {/* Source-bottle header — name + live counter stock */}
              {(b.name || b.stock != null) && (
                <div className="flex items-center justify-between px-1 pb-1">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-gray-500">
                    {b.name ? `From ${b.name}` : 'Pours'}
                  </span>
                  {b.stock != null && (
                    <span className={`text-[10px] font-extrabold ${b.stock <= 0 ? 'text-red-600' : b.stock <= 5 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {Number(b.stock).toFixed(Number.isInteger(Number(b.stock)) ? 0 : 2)} in stock
                    </span>
                  )}
                </div>
              )}
              <div className="space-y-1.5">
                {rows.map(item => {
                  rowIdx += 1
                  const shortcut = rowIdx <= 9 ? rowIdx : null
                  const inOrder = localCart.find(i => i.menu_item_id === item.id)
                  const left = getVariationStockLeft(item)
                  const outOfStock = left !== null && left <= 0
                  const noPrice = !item.price || Number(item.price) <= 0
                  const disabled = noPrice

                if (editMode) {
                  const d = draftFor(item)
                  return (
                    <div key={item.id} className="px-2 py-1.5 rounded-lg border border-amber-200 bg-amber-50/50">
                      <div className="flex items-center gap-1.5">
                        {item.peg_size_ml ? (
                          <>
                            <input
                              type="number" min="1" value={d.ml}
                              onChange={e => setDraft(item, { ml: e.target.value })}
                              className="w-16 px-1.5 py-1 text-xs font-bold border border-gray-300 rounded text-center focus:outline-none focus:ring-1 focus:ring-amber-400"
                              placeholder="ml"
                            />
                            <span className="text-[10px] font-bold text-gray-400">ml</span>
                          </>
                        ) : (
                          <span className="w-16 text-center text-[10px] font-extrabold text-gray-400 uppercase">Bottle</span>
                        )}
                        <input
                          type="number" min="0" step="0.01" value={d.price}
                          onChange={e => setDraft(item, { price: e.target.value })}
                          onKeyDown={e => { if (e.key === 'Enter') saveRow(item) }}
                          className="flex-1 min-w-0 px-1.5 py-1 text-xs font-bold border border-gray-300 rounded text-right focus:outline-none focus:ring-1 focus:ring-amber-400"
                          placeholder="price"
                        />
                        <button
                          onClick={() => saveRow(item)}
                          title="Save size + price"
                          className="w-7 h-7 flex-shrink-0 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => hideRow(item)}
                          title="Hide this size"
                          className="w-7 h-7 flex-shrink-0 rounded-lg bg-gray-100 hover:bg-red-100 text-gray-500 hover:text-red-600 flex items-center justify-center"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {/* Pours-from relink — second line, full bottle names */}
                      {brandBottles.length > 1 && (
                        <div className="flex items-center gap-1.5 mt-1">
                          <span className="text-[9px] font-extrabold text-gray-400 uppercase tracking-wide flex-shrink-0">Pours from</span>
                          <select
                            value={item.inventory_item_id || ''}
                            onChange={e => relink(item, e.target.value)}
                            className="flex-1 min-w-0 px-1.5 py-0.5 text-[10px] font-bold border border-gray-300 rounded bg-white outline-none focus:ring-1 focus:ring-amber-400"
                          >
                            {!item.inventory_item_id && <option value="">— pick bottle —</option>}
                            {brandBottles.map(bi => (
                              <option key={bi.id} value={bi.id}>{bi.name}{bi.bottle_size_ml ? ` · ${bi.bottle_size_ml}ml` : ''}</option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )
                }

                return (
                  <button
                    key={item.id}
                    disabled={disabled}
                      onClick={() => onAddToCart(item)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg border transition-all ${
                        disabled
                          ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                          : inOrder
                            ? 'bg-emerald-50 border-emerald-400 hover:bg-emerald-100'
                            : `bg-white border-gray-200 hover:border-amber-300 hover:bg-amber-50 ${outOfStock ? 'opacity-60' : ''}`
                      }`}
                    >
                      <div className="flex items-center gap-2 text-left">
                        {shortcut && (
                          <span className="w-4 h-4 flex-shrink-0 rounded bg-gray-100 text-gray-500 text-[9px] font-extrabold flex items-center justify-center">
                            {shortcut}
                          </span>
                        )}
                        <div>
                          <div className="text-sm font-bold text-gray-900">
                            {item.peg_size_ml ? `${item.peg_size_ml}ml` : 'Bottle'}
                          </div>
                          {noPrice ? (
                            <div className="text-[10px] font-bold mt-0.5 text-gray-500">NO PRICE</div>
                          ) : left !== null && (
                            <div className={`text-[10px] font-bold mt-0.5 ${outOfStock ? 'text-red-600' : left <= 5 ? 'text-amber-600' : 'text-emerald-600'}`}>
                              {outOfStock ? 'OUT OF STOCK' : `${left} LEFT`}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-sm font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</span>
                        {inOrder && (
                          <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[10px] font-bold text-white">
                            {inOrder.quantity}
                          </span>
                        )}
                        <Plus className="w-4 h-4 text-gray-400" />
                      </div>
                    </button>
                  )
                })}

                {/* Add-a-peg row — edit mode only, real bottles only */}
                {editMode && b.id && b.id !== 'flat' && (
                  <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-dashed border-amber-300 bg-white">
                    <input
                      type="number" min="1"
                      value={addDrafts[b.id]?.ml || ''}
                      onChange={e => setAddDrafts(prev => ({ ...prev, [b.id]: { ...prev[b.id], ml: e.target.value } }))}
                      onBlur={e => { const ml = parseInt(e.target.value, 10); if (ml > 0 && !(addDrafts[b.id]?.price)) suggestPrice(b, ml) }}
                      className="w-16 px-1.5 py-1 text-xs font-bold border border-gray-300 rounded text-center focus:outline-none focus:ring-1 focus:ring-amber-400"
                      placeholder="ml"
                    />
                    <span className="text-[10px] font-bold text-gray-400">ml</span>
                    <input
                      type="number" min="0" step="0.01"
                      value={addDrafts[b.id]?.price || ''}
                      onChange={e => setAddDrafts(prev => ({ ...prev, [b.id]: { ...prev[b.id], price: e.target.value } }))}
                      onKeyDown={e => { if (e.key === 'Enter') addPeg(b) }}
                      className="flex-1 min-w-0 px-1.5 py-1 text-xs font-bold border border-gray-300 rounded text-right focus:outline-none focus:ring-1 focus:ring-amber-400"
                      placeholder="price"
                    />
                    <button
                      onClick={() => addPeg(b)}
                      title="Add this size"
                      className="h-7 px-2 flex-shrink-0 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-extrabold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> ADD
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}

