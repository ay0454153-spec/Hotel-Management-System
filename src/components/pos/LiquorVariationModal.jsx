import React, { useEffect, useRef, useState } from 'react'
import { Plus, Pencil, Check, EyeOff } from 'lucide-react'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { fmtPrice, getVariationStockLeft } from './posUtils'
import { useAuthStore } from '../../store/authStore'

const SIZE_TOKEN = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/ig

// Brand variation modal — pours grouped by SOURCE BOTTLE (each section
// header shows that bottle's counter stock). Row click adds 1, the per-row
// qty box adds N on Enter, right-click opens the standard item menu
// (change price / quick edit), number keys 1-9 add the row directly.
// Edit mode (pencil / right-click tile) lets staff change a row's ml +
// price, hide a size, or ADD a new peg to a bottle.
export function LiquorVariationModal({ variationModal, onClose, localCart, onAddToCart, onItemRightClick, currency, onDataChanged }) {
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
  const [justAdded, setJustAdded] = useState(null) // row pulse on add
  const [navIdx, setNavIdx] = useState(0)        // arrow-key highlighted row
  const navRowsRef = useRef([])                  // render-order rows for nav
  // Cashier choice — keep the picker open for back-to-back pours, or
  // close after every add like the search bar. Sticky per machine.
  const [stayOpen, setStayOpen] = useState(() => {
    try { return localStorage.getItem('pos.varModalStayOpen') === '1' } catch { return false }
  })
  const toggleStayOpen = () => setStayOpen(v => {
    const n = !v
    try { localStorage.setItem('pos.varModalStayOpen', n ? '1' : '0') } catch {}
    return n
  })

  // Opened by a barcode scan → direct pick: no qty boxes, one click/
  // Enter adds and the popup closes. Tile opens keep the pour workflow.
  const scanMode = !!variationModal?.scan

  // Add to cart — then either close (search-bar flow) or stay open for
  // repeat pours with a pulse confirming the add (stayOpen toggle).
  const addRow = (item, q = 1) => {
    onAddToCart(item, q)
    if (!stayOpen) { onClose(); return }
    setJustAdded(item.id)
    setTimeout(() => setJustAdded(v => (v === item.id ? null : v)), 300)
  }

  // Fresh state every time the modal opens.
  useEffect(() => {
    setEditMode(!!variationModal?.edit && canEdit)
    setDrafts({})
    setAddDrafts({})
    setExtraItems([])
    setHiddenIds(new Set())
    setBrandInv([])
    setJustAdded(null)
    // Default pick = 180ml (the counter's go-to pour) → open, Enter, done.
    // Falls back to the largest pour size when no 180ml row exists.
    {
      const flat = navRowsRef.current
      const i180 = flat.findIndex(i => Number(i.peg_size_ml) === 180)
      if (i180 >= 0) {
        setNavIdx(i180)
      } else {
        let best = 0, bestMl = -1
        flat.forEach((i, idx) => { const ml = Number(i.peg_size_ml) || 0; if (ml > bestMl) { bestMl = ml; best = idx } })
        setNavIdx(best)
      }
    }
    // Defocus whatever had focus (usually the search input that opened
    // us) — arrow/Enter keys must hit the body so the row nav below
    // hears them instead of dying inside the search box. The shared
    // Modal re-focuses the first input ~50ms after open, so blur again
    // after that settles (view mode only — edit mode wants the fields).
    if (variationModal) {
      document.activeElement?.blur?.()
      if (!variationModal?.edit) {
        const t = setTimeout(() => {
          if (!document.activeElement?.closest?.('[data-var-modal] input, [data-var-modal] select')) return
          document.activeElement?.blur?.()
        }, 80)
        return () => clearTimeout(t)
      }
    }
  }, [variationModal]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load the liquor SKU catalog when edit mode opens — needed for the
  // per-row bottle relink and the "peg this bottle too" picker.
  useEffect(() => {
    if (!editMode) return
    window.api.inventory.getAll('liquor')
      .then(r => setBrandInv(Array.isArray(r) ? r : []))
      .catch(() => {})
  }, [editMode])

  // Row keys — 1..9 add the nth row directly, ↑↓/←→ move the highlight,
  // Enter adds the highlighted row (view mode only, ignored inside inputs).
  useEffect(() => {
    if (!variationModal || editMode) return
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      // Qty boxes/edit fields own digits + Enter (their own handlers add
      // the qty), but arrows do nothing useful inside a numeric input —
      // they always drive row navigation, wherever focus sits.
      if ((tag === 'input' || tag === 'textarea' || tag === 'select') && !e.key.startsWith('Arrow')) return
      const flat = navRowsRef.current
      if (!flat.length) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault()
        setNavIdx(i => Math.min(i + 1, flat.length - 1))
        return
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault()
        setNavIdx(i => Math.max(i - 1, 0))
        return
      }
      if (e.key === 'Enter') {
        const item = flat[navIdx]
        if (item && item.price > 0) { e.preventDefault(); addRow(item, 1) }
        return
      }
      const n = parseInt(e.key, 10)
      if (n >= 1 && n <= Math.min(9, flat.length)) {
        const item = flat[n - 1]
        if (item && item.price > 0) { e.preventDefault(); addRow(item, 1) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [variationModal, onAddToCart, editMode, navIdx]) // eslint-disable-line react-hooks/exhaustive-deps

  // Brand-matched bottles from the catalog — same name cleaning as the
  // composer so "Royal Stag" finds "ROYAL STAG 180ML" / "750ML".
  const cleanN = (s) => String(s || '').toLowerCase()
    .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim()
  // Sub-brand SKUs (parent_item_id) are excluded — peg rows link to the
  // brand shell or a standalone SKU, so a sub SKU can never be an add target.
  const brandBottles = brandInv.filter(i => {
    if (i.parent_item_id) return false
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
      const r = await window.api.menu.setPrice(item.id, price)
      if (r && r.success === false) { toast.error(r.error || 'Save failed'); return }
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
      const r = await window.api.menu.updateItem(item.id, {
        category_id: item.category_id, name, description: item.description,
        price, is_available: item.is_available !== false && item.is_available !== 0,
        inventory_item_id: item.inventory_item_id, peg_size_ml: ml, barcode: item.barcode,
      })
      if (r && r.success === false) { toast.error(r.error || 'Save failed'); return }
      item.name = name
      item.peg_size_ml = ml
      item.price = price
    } else {
      const r = await window.api.menu.setPrice(item.id, price)
      if (r && r.success === false) { toast.error(r.error || 'Save failed'); return }
      item.price = price
    }
    onDataChanged?.()
  }

  // Hide a size from the POS (is_available=0) — reversible from Menu Items.
  const hideRow = async (item) => {
    const r = await window.api.menu.toggleAvailable(item.id)
    if (r && r.success === false) { toast.error(r.error || 'Could not hide size'); return }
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
    const r = await window.api.menu.updateItem(item.id, {
      category_id: item.category_id, name: item.name, description: item.description,
      price: item.price, is_available: item.is_available !== false && item.is_available !== 0,
      inventory_item_id: Number(invId), peg_size_ml: item.peg_size_ml || null, barcode: item.barcode,
    })
    if (r && r.success === false) { toast.error(r.error || 'Relink failed'); return }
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
    } else {
      toast.error(r?.error || 'Add failed')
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

  // Same ml poured from two source bottles (Old Monk 90ml under the 180ml
  // bottle AND the 750ml) gets a source tag on the row — the section header
  // alone isn't enough when a cashier is scanning fast.
  const mlSeen = {}
  baseSections.flatMap(b => b.items).forEach(i => {
    if (i.peg_size_ml) mlSeen[i.peg_size_ml] = (mlSeen[i.peg_size_ml] || 0) + 1
  })
  const dupMl = new Set(Object.keys(mlSeen).filter(k => mlSeen[k] > 1).map(Number))

  // Arrow-nav order = render order: sections × rows, hidden filtered.
  const navRows = editMode
    ? []
    : sections.flatMap(b => [...b.items, ...extraItems.filter(e => e.inventory_item_id === b.id)]
        .filter(i => !hiddenIds.has(i.id)))
  navRowsRef.current = navRows

  // Keep the highlighted row visible in the scroll area
  useEffect(() => {
    if (!variationModal) return
    document.querySelector(`[data-var-row="${navIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [navIdx, variationModal])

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
              className={`flex items-center gap-1 text-[11px] font-extrabold px-2 py-1 rounded-lg transition-colors ${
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
      <div className="space-y-3 py-1" data-var-modal>
        {sections.map(b => {
          const rows = [...b.items, ...extraItems.filter(e => e.inventory_item_id === b.id)]
            .filter(i => !hiddenIds.has(i.id))
          return (
            <div key={b.id ?? 'flat'}>
              {/* Source-bottle header — name + live counter stock */}
              {(b.name || b.stock != null) && (
                <div className="flex items-center justify-between px-1 pb-1.5">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-gray-500">
                    {b.name ? `From ${b.name}` : 'Pours'}
                  </span>
                  {b.stock != null && (
                    <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${b.stock <= 0 ? 'bg-red-50 text-red-600' : b.stock <= 5 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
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
                            <span className="text-[11px] font-bold text-gray-400">ml</span>
                          </>
                        ) : (
                          <span className="w-16 text-center text-[11px] font-extrabold text-gray-400 uppercase">Bottle</span>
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
                      {/* Pours-from relink — second line, full bottle names.
                          Always shown in edit mode (even with a single SKU) so
                          staff can SEE where a peg pours from; the row's own
                          linked SKU is added if it didn't name-match the brand. */}
                      {(() => {
                        const linked = item.inventory_item_id
                          ? brandInv.find(i => i.id === item.inventory_item_id)
                          : null
                        const opts = [
                          ...(linked && !brandBottles.some(b => b.id === linked.id) ? [linked] : []),
                          ...brandBottles,
                        ]
                        if (!opts.length && !item.inventory_item_id) return null
                        return (
                          <div className="flex items-center gap-1.5 mt-1">
                            <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wide flex-shrink-0">Pours from</span>
                            <select
                              value={item.inventory_item_id || ''}
                              onChange={e => relink(item, e.target.value)}
                              className={`flex-1 min-w-0 px-1.5 py-0.5 text-[11px] font-bold border rounded bg-white outline-none focus:ring-1 focus:ring-amber-400 ${opts.length <= 1 ? 'border-gray-200 text-gray-500' : 'border-gray-300'}`}
                            >
                              {!item.inventory_item_id && <option value="">— pick bottle —</option>}
                              {opts.map(bi => (
                                <option key={bi.id} value={bi.id}>{bi.name}{bi.bottle_size_ml ? ` · ${bi.bottle_size_ml}ml` : ''}</option>
                              ))}
                            </select>
                          </div>
                        )
                      })()}
                    </div>
                  )
                }

                const navPos = rowIdx - 1 // rowIdx already incremented above
                return (
                  <div
                    key={item.id}
                    data-var-row={navPos}
                    onClick={() => { if (!disabled) addRow(item, 1) }}
                    onMouseEnter={() => { if (navPos !== navIdx) setNavIdx(navPos) }} // ring follows the mouse — never two "selected" rows
                    onContextMenu={(e) => { e.preventDefault(); onItemRightClick?.(item, e.clientX, e.clientY) }}
                    title={disabled ? 'No price set' : scanMode ? 'Click or Enter: add' : 'Click: add 1 · right-click: options · qty box: Enter adds N'}
                    className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl border transition-all duration-150 select-none ${
                      disabled
                        ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                        : navPos === navIdx
                          ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400 shadow-md cursor-pointer'
                          : inOrder
                            ? 'bg-emerald-50 border-emerald-300 hover:bg-emerald-100 hover:shadow-md cursor-pointer'
                            : `bg-white border-gray-100 hover:border-amber-300 hover:bg-amber-50/60 hover:shadow-sm active:scale-[0.99] cursor-pointer`
                    } ${outOfStock && !disabled ? 'border-l-4 border-l-red-400' : ''} ${justAdded === item.id ? 'btn-pulse-active' : ''}`}
                  >
                      <div className="flex items-center gap-2.5 text-left">
                        {shortcut && (
                          <span className={`w-5 h-5 flex-shrink-0 rounded-md text-[10.5px] font-extrabold flex items-center justify-center ${navPos === navIdx ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-500'}`}>
                            {shortcut}
                          </span>
                        )}
                        <div>
                          <div className="text-[15px] font-extrabold text-gray-900 tracking-tight">
                            {item.peg_size_ml ? `${item.peg_size_ml}ml` : 'Bottle'}
                            {dupMl.has(item.peg_size_ml) && (b.sizeMl || b.name) && (
                              <span className="ml-1.5 text-[10px] font-semibold text-gray-400">· from {b.sizeMl ? `${b.sizeMl}ml` : b.name}</span>
                            )}
                          </div>
                          {noPrice ? (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-500">NO PRICE</span>
                          ) : left !== null && (
                            <span className={`inline-block mt-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${outOfStock ? 'bg-red-50 text-red-600' : left <= 5 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
                              {outOfStock ? `NEG ${left} — sells anyway` : `${left} left`}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className={`text-[15px] font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</span>
                        {inOrder && (
                          <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white">
                            {inOrder.quantity}
                          </span>
                        )}
                        {!noPrice && !scanMode && (
                          <input
                            type="text"
                            inputMode="numeric"
                            defaultValue="1"
                            title="Qty — type a number, Enter adds that many"
                            onClick={(e) => { e.stopPropagation(); e.currentTarget.select() }}
                            onContextMenu={(e) => e.stopPropagation()}
                            onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 3) }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault(); e.stopPropagation()
                                const q = Math.max(1, Math.round(Number(e.currentTarget.value) || 1))
                                addRow(item, q)
                              } else if (e.key === 'Escape') {
                                e.stopPropagation(); e.currentTarget.blur()
                              }
                            }}
                            className="w-9 text-center text-[12px] font-bold text-gray-800 bg-gray-50 border border-gray-200 rounded-lg py-1 flex-shrink-0 focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200 outline-none transition-colors"
                          />
                        )}
                        <span className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${inOrder ? 'bg-emerald-500 text-white' : 'bg-amber-100 text-amber-600'}`}>
                          <Plus className="w-4 h-4" />
                        </span>
                      </div>
                    </div>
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
                    <span className="text-[11px] font-bold text-gray-400">ml</span>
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
                      className="h-7 px-2 flex-shrink-0 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-extrabold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> ADD
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        })}
        {!editMode && navRows.length > 0 && (
          <div className="pt-1 flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-[10.5px] font-semibold text-gray-500 cursor-pointer select-none hover:text-gray-700">
              <input type="checkbox" checked={stayOpen} onChange={(e) => { toggleStayOpen(); e.currentTarget.blur() }} className="w-3.5 h-3.5 accent-amber-500" />
              Keep open for repeat pours
            </label>
            <span className="text-[10.5px] font-semibold text-gray-400">
              1–9 quick add · ↑↓ pick · Enter adds
            </span>
          </div>
        )}
      </div>
    </Modal>
  )
}

