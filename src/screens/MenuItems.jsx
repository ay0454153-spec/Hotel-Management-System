import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { UtensilsCrossed, Plus, Edit2, Trash2, ToggleLeft, ToggleRight, RefreshCw, Search, Zap, Upload, MoreHorizontal } from 'lucide-react'
import { BrandComposer } from '../components/menu/BrandComposer'
import { QuickEditMenu } from '../components/menu/QuickEditMenu'
import { BrandPegsModal } from '../components/menu/BrandPegsModal'
import { pegBrandKey } from '../components/pos/posUtils'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { matches } from '../utils/search'
import { Input, Select, Textarea } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useAuthStore } from '../store/authStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { MenuImportModal } from '../components/menu/MenuImportModal'
import { reportDoc } from '../utils/reportDoc'
import { BottleStockInput, splitBottleStock, joinBottleStock } from '../components/BottleStockInput'
import { PoolChips } from '../components/stock/PoolChips'
import { ROW_BAND } from '../utils/rowNav'

// Compact stock editor for the inventory item a bar menu item is linked to —
// lets the operator fix full bottles + open-bottle ml without leaving the
// menu form. Saves through inventory.setStock (absolute set + excise seed).
function LinkedStockEditor({ item, onSaved }) {
  const toast = useToast()
  const [stk, setStk] = useState(() => splitBottleStock(item.current_stock, item.bottle_size_ml))
  const [saving, setSaving] = useState(false)
  const total = joinBottleStock(stk.full, stk.openMl, item.bottle_size_ml)
  const dirty = Math.abs(total - (Number(item.current_stock) || 0)) > 0.0001
  const save = async () => {
    setSaving(true)
    const r = await window.api.inventory.setStock({
      inventory_item_id: item.id,
      total_stock: total,
      notes: 'Stock set from menu item editor',
    })
    setSaving(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${(item.display_name || '').trim() || item.name} stock set to ${total.toFixed(2)} btl`)
    onSaved()
  }
  return (
    <div className="col-span-2 bg-gray-50 border border-gray-200 rounded-xl p-3">
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-bold text-gray-600">Linked stock — {(item.display_name || '').trim() || item.name}</div>
        <div className="text-xs text-gray-500 tabular-nums">current: {Number(item.current_stock).toFixed(2)} btl</div>
      </div>
      <BottleStockInput
        compact
        label="Set stock"
        bottleSizeMl={item.bottle_size_ml}
        caseSize={item.case_size}
        full={stk.full}
        openMl={stk.openMl}
        onChange={v => setStk(v)}
      />
      {dirty && (
        <div className="flex justify-end mt-2">
          <Button size="sm" onClick={save} loading={saving}>Update Stock</Button>
        </div>
      )}
    </div>
  )
}

export function MenuItems() {
  const toast = useToast()
  const t = useT()
  const currency = useSettingsStore(s => s.currency())
  // Price writes are owner-only (enforced server-side too) — hide the
  // entry points a manager can't use instead of letting them hit a deny.
  const isOwner = useAuthStore(s => s.user?.role === 'owner')
  const [items, setItems] = useState([])
  const [allItems, setAllItems] = useState([]) // unscoped — export always covers the entire menu
  const [tiers, setTiers] = useState({}) // menu_item_id -> {tier: price} (mrp/plus5/plus10/...)
  const [categories, setCategories] = useState([])
  const [activeCat, setActiveCat] = useState('all')
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [availFilter, setAvailFilter] = useState('all') // all | available | unavailable
  const [dupesOnly, setDupesOnly] = useState(false)
  const [noPriceOnly, setNoPriceOnly] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  // Quick Edit — fast popup for the daily-touch fields (codes, MRP,
  // display name, TP/NTP adds) without opening the full editor.
  const [quickEdit, setQuickEdit] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [rowMenu, setRowMenu] = useState(null) // {id, up} — ⋯ overflow menu on the sticky ACTIONS cell
  const [deleting, setDeleting] = useState(false)
  const [saving, setSaving] = useState(false)
  // Category management — same CRUD as Settings, surfaced here so the
  // operator doesn't have to leave the menu screen.
  const [showCatModal, setShowCatModal] = useState(false)
  const [editCat, setEditCat] = useState(null)
  const [catForm, setCatForm] = useState({ name: '', icon: '🍽️', sort_order: '0', item_type: 'kitchen', print_kot: true, print_bar: false })
  const [deleteCat, setDeleteCat] = useState(null)
  const [catDeleting, setCatDeleting] = useState(false)
  const [form, setForm] = useState({ item_type: 'kitchen', category_id: '', name: '', description: '', price: '', is_available: true, inventory_item_id: '', peg_size_ml: '', barcode: '', short_code: '' })
  const [inventoryItems, setInventoryItems] = useState([])
  // TP/NTP pools keyed by inventory_item_id — chips on linked bar rows only.
  const [pools, setPools] = useState({})
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const [calculatedPrice, setCalculatedPrice] = useState(null)
  // Recipe editor
  const [recipeItem, setRecipeItem] = useState(null)
  const [recipeIngredients, setRecipeIngredients] = useState([])
  const [allInventory, setAllInventory] = useState([])
  const [recipeSaving, setRecipeSaving] = useState(false)
  const [servings, setServings] = useState(1)
  const [theoretical, setTheoretical] = useState(null)
  // Menu pricing workflow — items imported at ₹0 need a selling price.
  const [showPricing, setShowPricing] = useState(false)
  const [unpriced, setUnpriced] = useState([])
  const [priceEdits, setPriceEdits] = useState({})
  const [priceSearch, setPriceSearch] = useState('')
  const [editingPriceId, setEditingPriceId] = useState(null)
  const [editingPriceValue, setEditingPriceValue] = useState('')
  const [pricingSaving, setPricingSaving] = useState(false)
  // Brand composer — bulk peg/sealed rows per brand from stock bottles.
  const [showComposer, setShowComposer] = useState(false)
  // Brand peg sheet — all ml versions of a brand + the live pour chain.
  const [pegBrand, setPegBrand] = useState(null) // { key, label }
  // CSV import — lives in the Export menu's extra slot (round-trip pair).
  const [showImport, setShowImport] = useState(false)

  const openPricing = async () => {
    const list = await window.api.menu.getUnpriced()
    setUnpriced(Array.isArray(list) ? list : [])
    setPriceEdits({})
    setPriceSearch('')
    setShowPricing(true)
  }

  const savePricing = async () => {
    setPricingSaving(true)
    try {
      let saved = 0
      for (const [id, val] of Object.entries(priceEdits)) {
        const p = Number(val)
        if (val === '' || !Number.isFinite(p) || p < 0) continue
        const r = await window.api.menu.setPrice(Number(id), p)
        if (r.success) saved++
      }
      if (saved > 0) toast.success(`Saved ${saved} price(s)`)
      else toast.info('No prices to save — enter at least one')
      setShowPricing(false)
      if (saved > 0) load()
    } catch (e) { toast.error(e.message) } finally { setPricingSaving(false) }
  }

  const openRecipe = async (item) => {
    setRecipeItem(item)
    const [recipe, inv] = await Promise.all([
      window.api.recipes.getForMenuItem(item.id),
      window.api.inventory.getAll(),
    ])
    setAllInventory(Array.isArray(inv) ? inv : [])
    setRecipeIngredients(
      recipe && recipe.ingredients
        ? recipe.ingredients.map(i => ({ inventory_item_id: i.inventory_item_id || '', quantity: i.quantity, unit: i.unit || '', source_name: i.source_name || '' }))
        : []
    )
  }

  // Servings calculator — how much of each ingredient N servings need
  const calcTheoretical = async (n) => {
    const s = Math.max(1, parseInt(n) || 1)
    setServings(s)
    try {
      const res = await window.api.recipes.theoretical(recipeItem.id, s)
      setTheoretical(res && !res.error ? res : null)
    } catch { setTheoretical(null) }
  }

  const saveRecipe = async () => {
    setRecipeSaving(true)
    try {
      const r = await window.api.recipes.upsert(recipeItem.id, {
        name: recipeItem.name,
        ingredients: recipeIngredients.filter(i => i.inventory_item_id || i.source_name),
      })
      if (!r.success) { toast.error(r.error); return }
      toast.success('Recipe saved')
      setRecipeItem(null)
    } catch (e) { toast.error(e.message) } finally { setRecipeSaving(false) }
  }

  const load = useCallback(async () => {
    setLoading(true)
    const [cats, its, all, inv, poolList, tierMap] = await Promise.all([
      window.api.menu.getCategories(),
      window.api.menu.getItems(activeCat === 'all' ? undefined : activeCat),
      window.api.menu.getItems(),
      window.api.inventory.getAll(),
      window.api.inventory.getStockPools().catch(() => []),
      window.api.menu.getAllTiers().catch(() => ({})),
    ])
    setCategories(cats)
    setItems(its)
    setAllItems(Array.isArray(all) ? all : [])
    setTiers(tierMap && typeof tierMap === 'object' ? tierMap : {})
    setInventoryItems(inv)
    const pm = {}
    ;(Array.isArray(poolList) ? poolList : []).forEach(p => { pm[p.inventory_item_id] = p })
    setPools(pm)
    setLoading(false)
  }, [activeCat])

  useEffect(() => { load() }, [load])

  // Bar Stock add/edit dispatches 'menu-changed' — new peg/bottle rows
  // created there appear here without a remount.
  useEffect(() => {
    const onMenuChanged = () => load()
    window.addEventListener('menu-changed', onMenuChanged)
    return () => window.removeEventListener('menu-changed', onMenuChanged)
  }, [load])

  // Host main-process ping + LAN SSE variant of the same event.
  useEffect(() => {
    const off = window.api.menu?.onChanged?.(load)
    return () => { if (typeof off === 'function') off() }
  }, [load])

  // Stock lists for the link dropdown — split exactly like the Bar Stock
  // and Kitchen Stock screens split inventory.
  const barInv = inventoryItems.filter(i => i.is_liquor)
  const kitchenInv = inventoryItems.filter(i => !i.is_liquor)
  const isBar = form.item_type === 'bar'
  const linkedItem = isBar && form.inventory_item_id
    ? barInv.find(i => String(i.id) === String(form.inventory_item_id))
    : null

  // Bar item = liquor-linked OR sitting in a bar-type category (orphans
  // have no inventory link, so is_liquor is NULL for them).
  const barCatIds = useMemo(
    () => new Set(categories.filter(c => c.item_type === 'bar').map(c => c.id)),
    [categories]
  )
  const isBarItem = (i) => !!i.is_liquor || barCatIds.has(i.category_id)
  // Orphan = bar item that deducts nothing — no bottle linked.
  const isOrphan = (i) => isBarItem(i) && !i.inventory_item_id

  // Full-detail menu export — every row, every field that matters for
  // audit/re-import: price, MRP + extra tiers, short code, barcode, size,
  // linked bottle SKU + SCM code + excise class, live stock, status.
  const invById = useMemo(() => {
    const m = new Map()
    for (const inv of inventoryItems) m.set(inv.id, inv)
    return m
  }, [inventoryItems])

  const menuDoc = useMemo(() => {
    if (!allItems.length) return null
    const fmt = v => `₹${Number(v || 0).toFixed(2)}`
    const head = [
      { label: 'ID' }, { label: 'Item' }, { label: 'Type' }, { label: 'Category' },
      { label: 'Price', right: true }, { label: 'MRP', right: true },
      { label: 'Short Code' }, { label: 'Barcode' }, { label: 'Size' },
      { label: 'Linked Bottle' }, { label: 'SCM Code' }, { label: 'Excise' },
      { label: 'Stock (btl)', right: true }, { label: 'Status' }, { label: 'Source' }, { label: 'Description' },
    ]
    const rows = allItems.map(i => {
      const inv = i.inventory_item_id ? invById.get(i.inventory_item_id) : null
      const tm = tiers[i.id] || {}
      const size = i.peg_size_ml ? `${i.peg_size_ml}ml peg`
        : (i.bottle_size_ml || inv?.bottle_size_ml) ? `${i.bottle_size_ml || inv.bottle_size_ml}ml` : '—'
      const stock = inv ? (Number(inv.store_stock || 0) + Number(inv.counter_stock || 0)) : null
      return [
        String(i.id), i.name, isBarItem(i) ? 'Bar' : 'Kitchen', i.category_name || '—',
        fmt(i.price), tm.mrp ? fmt(tm.mrp) : (inv?.mrp ? fmt(inv.mrp) : '—'),
        i.short_code || '—', i.barcode || '—', size,
        i.bottle_display_name || i.bottle_name || '—', inv?.scm_item_code || '—',
        i.excise_class || inv?.excise_class || '—',
        stock != null ? stock.toFixed(2) : '—',
        i.is_available ? 'Available' : 'Unavailable',
        i.import_source || '—', i.description || '',
      ]
    })
    return reportDoc({
      title: 'Menu Items — Full List',
      subtitle: 'All menu items with prices, codes and linked bottle details',
      meta: [['Items', String(allItems.length)], ['Generated', new Date().toLocaleDateString('en-IN')]],
      landscape: true,
      head,
      rows,
      foot: [[`Total items: ${allItems.length}`, ...Array(head.length - 1).fill('')]],
    })
  }, [allItems, tiers, invById, categories])

  // Normalized-name duplicate map — kind-aware like the write guards.
  // kind: peg rows by size, sealed rows by SKU, unlinked rows 'flat'.
  // A flat row collides with ANY same-named row (legacy shadow); two
  // sealed rows for DIFFERENT SKUs (multi-size brand) are not dupes.
  // Digits stay in the name so 'X 90ml' vs 'X 180ml' never collide.
  const dupKeys = useMemo(() => {
    const norm = n => (n || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const kind = i => i.peg_size_ml ? `peg:${i.peg_size_ml}`
      : i.inventory_item_id ? `sku:${i.inventory_item_id}` : 'flat'
    const byNorm = new Map()
    items.forEach(i => {
      const k = norm(i.name)
      if (k) (byNorm.get(k) ?? byNorm.set(k, []).get(k)).push(i)
    })
    const flagged = new Set()
    for (const [k, list] of byNorm) {
      if (list.length < 2) continue
      outer:
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          const ka = kind(list[a]), kb = kind(list[b])
          if (ka === kb || ka === 'flat' || kb === 'flat') { flagged.add(k); break outer }
        }
      }
    }
    return flagged
  }, [items])
  const normName = n => (n || '').toLowerCase().replace(/[^a-z0-9]/g, '')

  const filtered = items.filter(i =>
    (typeFilter === 'all' || (typeFilter === 'bar' ? isBarItem(i) : !isBarItem(i))) &&
    (availFilter === 'all' || (availFilter === 'available' ? !!i.is_available : !i.is_available)) &&
    (!dupesOnly || dupKeys.has(normName(i.name))) &&
    (!noPriceOnly || !i.price || Number(i.price) <= 0) &&
    (!search.trim() || matches(search, i.name, i.short_code))
  )

  // Peg/ml rows of a brand — one popup surface for pricing + availability
  // and which sub-brand bottle each pour actually drains.
  const openPegBrand = (key) => {
    const rows = items.filter(i => i.peg_size_ml && (pegBrandKey(i) || `item-${i.id}`) === key)
    const label = String(rows.find(i => i.bottle_display_name)?.bottle_display_name
      || rows.find(i => i.bottle_name)?.bottle_name
      || rows[0]?.name || key)
      .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/gi, '').replace(/\s+/g, ' ').trim() || key
    setPegBrand({ key, label })
  }
  const pegBrandRows = useMemo(() =>
    pegBrand
      ? items.filter(i => i.peg_size_ml && (pegBrandKey(i) || `item-${i.id}`) === pegBrand.key)
            .sort((a, b) => (a.peg_size_ml ?? 0) - (b.peg_size_ml ?? 0))
      : [], [items, pegBrand])

  // Brand groups collapse to just the bottle-name header — tap opens
  // that brand's peg-ml rows. openBrands = expanded keys (empty = all
  // collapsed). Bar view with no search only; flat lists stay flat.
  const [openBrands, setOpenBrands] = useState(new Set())
  const toggleBrand = (key) => setOpenBrands(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })

  // Flat row list for the table. Bar view (no search) → brand-header
  // marker rows interleaved; pegs sort ascending, sealed bottles last.
  // A collapsed group emits the header row only.
  const displayRows = useMemo(() => {
    if (typeFilter !== 'bar' || search.trim()) return filtered.map(i => ({ item: i }))
    const map = new Map()
    for (const i of filtered) {
      const k = pegBrandKey(i) || `item-${i.id}`
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(i)
    }
    return [...map.entries()]
      .map(([key, list]) => ({
        key,
        label: String(list.find(i => i.bottle_name)?.bottle_name || list[0].name)
          .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/gi, '').replace(/\s+/g, ' ').trim() || key,
        items: [...list].sort((a, b) =>
          (a.peg_size_ml ?? 99999) - (b.peg_size_ml ?? 99999) ||
          (Number(b.bottle_size_ml) || 0) - (Number(a.bottle_size_ml) || 0)),
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
      .flatMap(g => openBrands.has(g.key)
        ? [
            { header: true, key: g.key, label: g.label, count: g.items.length },
            ...g.items.map(i => ({ item: i })),
          ]
        : [{ header: true, key: g.key, label: g.label, count: g.items.length }])
  }, [filtered, typeFilter, search, openBrands])

  // Arrow-key nav — ↑/↓ move the highlighted item row (headers skipped),
  // Enter opens edit. Works both while typing in search (input onKeyDown)
  // and after focus leaves it (window listener). Modals block both.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, typeFilter, activeCat, availFilter, dupesOnly, noPriceOnly])

  // ⋯ row menu — closes on outside click and on scroll (it's anchored to
  // the cell; a scrolled anchor would leave it floating mid-table).
  useEffect(() => {
    if (!rowMenu) return
    const close = (e) => { if (!e.target.closest?.('[data-itemmenu]')) setRowMenu(null) }
    const onScroll = () => setRowMenu(null)
    document.addEventListener('mousedown', close)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [rowMenu])
  const navItems = useMemo(() => displayRows.filter(r => r.item).map(r => r.item), [displayRows])
  const navIdxById = useMemo(() => {
    const m = new Map()
    navItems.forEach((it, i) => m.set(it.id, i))
    return m
  }, [navItems])
  const modalOpen = showAdd || editItem || deleteTarget || showCatModal || editCat || quickEdit || pegBrand || showComposer || showPricing || recipeItem || showImport
  const navKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, navItems.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (navItems[idx]) { e.preventDefault(); openEdit(navItems[idx]) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (modalOpen) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') navKey(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navItems, highlightedIdx, modalOpen])

  // Keep the highlighted row on screen
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  const handleRecalculate = async () => {
    if (!form.inventory_item_id || !form.peg_size_ml) {
      toast.error('Please select an inventory item and peg size first')
      return
    }
    const r = await window.api.menu.calculatePrice({
      inventory_item_id: parseInt(form.inventory_item_id),
      peg_size_ml: parseInt(form.peg_size_ml)
    })
    if (!r.success) {
      toast.error(r.error)
      return
    }
    setForm(f => ({ ...f, price: String(r.price) }))
    setCalculatedPrice(r.price)
    toast.success('Price recalculated from cost + commission')
  }

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error(t('menu.itemNameRequired')); return }
    if (!form.price || isNaN(parseFloat(form.price))) { toast.error(t('menu.validPriceRequired')); return }
    if (saving) return
    setSaving(true)
    try {
      const data = {
        ...form,
        category_id: form.category_id ? parseInt(form.category_id) : null,
        price: parseFloat(form.price),
        is_available: form.is_available,
        inventory_item_id: form.inventory_item_id ? parseInt(form.inventory_item_id) : null,
        peg_size_ml: form.peg_size_ml ? parseInt(form.peg_size_ml) : null,
        barcode: form.barcode || null,
        short_code: form.short_code || null,
      }

      if (editItem) {
        const r = await window.api.menu.updateItem(editItem.id, data)
        if (!r.success) { toast.error(r.error); return }
        toast.success(t('menu.itemUpdated'))
      } else {
        const r = await window.api.menu.addItem(data)
        if (!r.success) { toast.error(r.error); return }
        toast.success(t('menu.itemAdded'))
      }

      setShowAdd(false)
      setEditItem(null)
      setForm({ item_type: 'kitchen', category_id: '', name: '', description: '', price: '', is_available: true, inventory_item_id: '', peg_size_ml: '', barcode: '', short_code: '' })
      setCalculatedPrice(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  const handleDelete = async () => {
    setDeleting(true)
    const r = await window.api.menu.deleteItem(deleteTarget.id)
    setDeleting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('menu.itemDeleted'))
    setDeleteTarget(null)
    load()
  }

  // Per-item in-flight guard — a rapid second click on the same row used to
  // fire a second toggle that could race the first and land back on the
  // original state.
  const togglingRef = useRef(new Set())

  const handleToggle = async (item) => {
    if (togglingRef.current.has(item.id)) return
    togglingRef.current.add(item.id)
    const r = await window.api.menu.toggleAvailable(item.id)
      .finally(() => togglingRef.current.delete(item.id))
    if (!r.success) { toast.error(r.error); return }
    toast.success(item.is_available ? t('menu.markedUnavailable') : t('menu.markedAvailable'))
    // Broadcast — this screen's own listener reloads it; POS & Bar Stock
    // listeners pick the flip up too.
    window.dispatchEvent(new Event('menu-changed'))
  }

  // Inline price edit — click a price in the table to edit it in place
  const saveInlinePrice = async (item) => {
    const p = parseFloat(editingPriceValue)
    setEditingPriceId(null)
    if (isNaN(p) || p < 0) { toast.error('Invalid price'); return }
    if (p === Number(item.price)) return
    const r = await window.api.menu.setPrice(item.id, p)
    if (r && r.success === false) { toast.error(r.error || 'Failed to save price'); return }
    toast.success(`${item.name} → ${currency}${p.toFixed(2)}`)
    load()
  }

  const openEdit = (item) => {
    setEditItem(item)
    setForm({
      // Orphan bar rows have no inventory link (is_liquor NULL) — classify
      // by category too so editing one doesn't silently flip it to kitchen.
      item_type: isBarItem(item) ? 'bar' : 'kitchen',
      category_id: item.category_id ? String(item.category_id) : '',
      name: item.name,
      description: item.description || '',
      price: String(item.price),
      is_available: !!item.is_available,
      inventory_item_id: item.inventory_item_id ? String(item.inventory_item_id) : '',
      peg_size_ml: item.peg_size_ml ? String(item.peg_size_ml) : '',
      barcode: item.barcode || '',
      short_code: item.short_code || '',
    })
    setCalculatedPrice(null)
    setShowAdd(true)
  }

  const openAdd = () => {
    setEditItem(null)
    // Adding while a bar category is selected → bar item form, so the
    // category dropdown never shows a bar cat under the kitchen type.
    const activeType = categories.find(c => String(c.id) === String(activeCat))?.item_type === 'bar' ? 'bar' : 'kitchen'
    setForm({
      item_type: activeType,
      category_id: activeCat !== 'all' ? String(activeCat) : '',
      name: '', description: '', price: '', is_available: true,
      inventory_item_id: '', peg_size_ml: '', barcode: '', short_code: '',
    })
    setCalculatedPrice(null)
    setShowAdd(true)
  }

  const openNewCat = () => { setEditCat(null); setCatForm({ name: '', icon: '🍽️', sort_order: '0', item_type: 'kitchen', print_kot: true, print_bar: false }); setShowCatModal(true) }
  const openEditCat = (cat) => { setEditCat(cat); setCatForm({ name: cat.name, icon: cat.icon, sort_order: String(cat.sort_order), item_type: cat.item_type || 'kitchen', print_kot: cat.print_kot != null ? !!cat.print_kot : cat.item_type !== 'bar', print_bar: cat.print_bar != null ? !!cat.print_bar : cat.item_type === 'bar' }); setShowCatModal(true) }

  const handleSaveCat = async () => {
    if (!catForm.name.trim()) { toast.error(t('toast.required')); return }
    const payload = { ...catForm, sort_order: parseInt(catForm.sort_order) || 0 }
    const r = editCat
      ? await window.api.menu.updateCategory(editCat.id, payload)
      : await window.api.menu.addCategory(payload)
    if (!r.success) { toast.error(r.error); return }
    toast.success(editCat ? t('settings.categoryUpdated') : t('settings.categoryAdded'))
    setShowCatModal(false); setEditCat(null); setCatForm({ name: '', icon: '🍽️', sort_order: '0', item_type: 'kitchen', print_kot: true, print_bar: false }); load()
  }

  const handleDeleteCat = async () => {
    setCatDeleting(true)
    const r = await window.api.menu.deleteCategory(deleteCat.id)
    setCatDeleting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('settings.categoryDeleted'))
    if (activeCat === deleteCat.id) setActiveCat('all')
    setDeleteCat(null); load()
  }

  const onQuickSaved = () => {
    setQuickEdit(null)
    window.dispatchEvent(new Event('menu-changed'))
    load()
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title={t('menu.title')}
        subtitle={`${items.length} items across ${categories.length} categories`}
        actions={
          <div className="flex items-center gap-2">
            <ExportMenu doc={menuDoc} dateTag={new Date().toISOString().slice(0, 10)} disabled={loading || !menuDoc}
              extra={isOwner ? [{ key: 'import', icon: Upload, label: 'Import CSV', onClick: () => setShowImport(true) }] : []} />
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>
            {isOwner && <Button variant="secondary" size="sm" icon={UtensilsCrossed} onClick={openPricing}>Pricing Required</Button>}
            <button onClick={() => setShowComposer(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm shadow-violet-200 transition-colors">
              <Plus className="w-3.5 h-3.5" /> New Brand
            </button>
            <Button size="sm" icon={Plus} onClick={openAdd}>{t('menu.addItem')}</Button>
          </div>
        }
      />

      <div className="flex flex-1 overflow-hidden">
        {/* Category sidebar — hidden on phones, replaced by the chip strip below */}
        <div className="w-48 bg-white border-r border-gray-200 hidden md:flex flex-col overflow-hidden flex-shrink-0">
          <div className="p-3 border-b border-gray-100 flex items-center justify-between">
            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t('menu.categories')}</span>
            <button
              onClick={openNewCat}
              className="w-6 h-6 flex items-center justify-center rounded-md text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
              title={t('settings.addCategory')}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            <button
              onClick={() => setActiveCat('all')}
              className={`w-full text-left flex items-center justify-between px-3 py-2 rounded-lg mb-1 text-sm font-medium transition-all border ${
                activeCat === 'all' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'text-gray-600 hover:bg-gray-100 border-transparent'
              }`}
            >
              <span>{t('menu.allItems')}</span>
              <span className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-full">{items.length}</span>
            </button>
            {categories.map(cat => {
              const count = items.filter(i => i.category_id === cat.id).length
              return (
                <div
                  key={cat.id}
                  onClick={() => setActiveCat(cat.id)}
                  className={`w-full text-left flex items-center justify-between px-3 py-2 rounded-lg mb-1 text-sm font-medium transition-all border cursor-pointer ${
                    activeCat === cat.id ? 'bg-amber-50 text-amber-700 border-amber-200' : 'text-gray-600 hover:bg-gray-100 border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex-shrink-0">{cat.icon}</span>
                    <span className="truncate">{cat.name}</span>
                  </div>
                  <div className="flex items-center gap-0.5 flex-shrink-0 ml-1">
                    <span className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-full">{count}</span>
                    <button
                      onClick={(e) => { e.stopPropagation(); openEditCat(cat) }}
                      className="p-1 rounded text-gray-400 hover:text-amber-600 hover:bg-amber-100 transition-colors"
                      title="Edit category"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setDeleteCat(cat) }}
                      className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                      title="Delete category"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Items table */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Mobile category strip — replaces the hidden sidebar on phones */}
          <div className="md:hidden bg-white border-b border-gray-200 flex items-center gap-1.5 px-3 py-2 overflow-x-auto whitespace-nowrap">
            <button onClick={() => setActiveCat('all')}
              className={`px-3 py-1.5 text-xs font-bold rounded-full border flex-shrink-0 transition-colors ${activeCat === 'all' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200'}`}>
              {t('menu.allItems')} · {items.length}
            </button>
            {categories.map(cat => (
              <button key={cat.id} onClick={() => setActiveCat(cat.id)}
                className={`px-3 py-1.5 text-xs font-bold rounded-full border flex-shrink-0 transition-colors ${activeCat === cat.id ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200'}`}>
                {cat.icon} {cat.name}
              </button>
            ))}
          </div>
          {/* Search bar */}
          <div className="p-3 bg-white border-b border-gray-200 flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                className="w-full pl-8 pr-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
                placeholder={t('menu.searchItems') + ' (↑↓ Enter)'}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={navKey}
              />
            </div>
            {/* Bar / Kitchen filter — same split as the stock screens. */}
            <div className="flex items-center gap-1">
              {[['all', 'All'], ['bar', '🍺 Bar'], ['kitchen', '🍳 Kitchen']].map(([k, l]) => (
                <button key={k} onClick={() => setTypeFilter(k)}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${typeFilter === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'}`}>
                  {l}
                </button>
              ))}
            </div>
            {/* Availability tri-state — POS only shows available rows;
                unavailable rows sit behind this chip for audit/cleanup. */}
            <div className="flex items-center gap-1">
              {[['all', 'All'], ['available', '✅ Available'], ['unavailable', '🚫 Unavailable']].map(([k, l]) => (
                <button key={k} onClick={() => setAvailFilter(k)}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${availFilter === k ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'}`}>
                  {l}
                </button>
              ))}
            </div>
            {/* Data-quality chips — normalized-name double entries and rows
                that would sit sellable at ₹0 on the POS grid. */}
            <div className="flex items-center gap-1">
              <button onClick={() => setDupesOnly(v => !v)}
                className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${dupesOnly ? 'bg-red-600 text-white border-red-600' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'}`}>
                👯 Duplicates
              </button>
              <button onClick={() => setNoPriceOnly(v => !v)}
                className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${noPriceOnly ? 'bg-red-600 text-white border-red-600' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'}`}>
                ₹0 No price
              </button>
            </div>
            <div className="text-xs text-gray-500 ml-auto">
              {filtered.length} {filtered.length !== 1 ? t('menu.items') : t('menu.item')}
            </div>
          </div>

          <div className="flex-1 overflow-auto" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }}>
            {loading ? (
              <div className="flex items-center justify-center h-48">
                <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
              </div>
            ) : categories.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={UtensilsCrossed}
                  title={t('menu.noCategories')}
                  description={t('menu.noCategoriesDesc')}
                />
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={UtensilsCrossed}
                  title={t('menu.noMenuItems')}
                  description={search ? t('menu.noMatch').replace('{search}', search) : t('menu.noMenuItemsDesc')}
                  action={openAdd}
                  actionLabel={t('menu.addFirstItem')}
                  actionIcon={Plus}
                />
              </div>
            ) : (
              <table className="w-full table-fixed">
                {/* Column budget: name fixed roomy, data columns compact.
                    ACTIONS is the only unstated column so it eats the leftover
                    width — its buttons stay left-aligned, sitting immediately
                    next to STATUS with the empty space AFTER them. */}
                <colgroup>
                  <col className="w-[340px]" />
                  <col className="w-[110px]" />
                  <col className="w-[110px]" />
                  <col className="w-[80px]" />
                  <col className="w-[120px]" />
                  <col />
                </colgroup>
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200">
                    {[
                      [t('menu.itemName'), ''],
                      [t('menu.category'), ''],
                      [t('menu.price'), ''],
                      ['Size', ''],
                      [t('menu.status'), ''],
                      [t('common.actions'), ''],
                    ].map(([h, cls], i) => (
                      <th key={i} className={`text-left px-5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10 ${cls}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {displayRows.map(row => {
                    if (row.header) {
                      const open = openBrands.has(row.key)
                      return (
                        <tr key={`brand-${row.key}`} onClick={() => toggleBrand(row.key)}
                          className="bg-violet-50/70 border-y border-violet-100 cursor-pointer hover:bg-violet-100/70"
                          title="Tap to see the peg/size rows">
                          <td colSpan={6} className="px-5 py-2 text-[11px] font-extrabold text-violet-800 uppercase tracking-wide">
                            <span className="mr-1 text-[9px] text-violet-400">{open ? '▼' : '▶'}</span>
                            {row.label}
                            <span className="ml-2 font-semibold text-violet-400 normal-case">{row.count} item{row.count !== 1 ? 's' : ''}</span>
                            {items.some(i => i.peg_size_ml && (pegBrandKey(i) || `item-${i.id}`) === row.key) && (
                              <button
                                onClick={(e) => { e.stopPropagation(); openPegBrand(row.key) }}
                                title="Peg/ml versions — price + which bottle it pours from"
                                className="ml-2 px-1.5 py-0.5 rounded-md bg-violet-100 text-violet-700 hover:bg-violet-200 border border-violet-200 text-[10px] normal-case transition-colors"
                              >peg/ml</button>
                            )}
                          </td>
                        </tr>
                      )
                    }
                    const item = row.item
                    const nIdx = navIdxById.get(item.id)
                    return (
                    <tr key={item.id} data-row-idx={nIdx} className={`transition-colors group ${nIdx === highlightedIdx ? ROW_BAND : 'hover:bg-gray-50'}`}>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="text-base">{item.category_icon || '🍽️'}</span>
                          <span
                            className={`text-sm font-semibold truncate max-w-[260px] ${item.peg_size_ml ? 'text-gray-900 cursor-pointer hover:text-violet-700 hover:underline decoration-violet-300 underline-offset-2' : 'text-gray-900'}`}
                            title={item.peg_size_ml ? `${item.name} — all peg/ml versions of this brand — prices, availability & where they pour from` : item.name}
                            onClick={item.peg_size_ml ? () => openPegBrand(pegBrandKey(item) || `item-${item.id}`) : undefined}
                          >{item.name}</span>
                          {isBarItem(item)
                            ? <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">BAR</span>
                            : <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">KITCHEN</span>}
                          {isOrphan(item) && (
                            <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-red-100 text-red-700"
                              title="No bottle linked — selling this deducts zero stock">
                              NO LINK
                            </span>
                          )}
                        </div>
                        {item.inventory_item_id && item.bottle_name && item.bottle_name !== item.name ? (
                          <div className="text-[10px] font-semibold text-gray-400 mt-0.5 truncate max-w-xs" title="Linked stock item (excise name) — the bottle this row actually drains">
                            Stock: <span className="text-gray-500">{item.bottle_name}</span>
                          </div>
                        ) : null}
                        {item.inventory_item_id && pools[item.inventory_item_id] && (
                          <div className="mt-0.5">
                            <PoolChips tp={pools[item.inventory_item_id].tp} ntp={pools[item.inventory_item_id].non_tp}
                              priority={pools[item.inventory_item_id].priority} hideNtp={hideNonTp}
                              sizeMl={pools[item.inventory_item_id].bottle_size_ml} />
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-xs font-medium text-gray-600 bg-gray-100 px-2 py-1 rounded-lg">
                          {item.category_name || t('common.dash')}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {editingPriceId === item.id ? (
                          <input
                            autoFocus
                            type="number" min="0" step="0.01"
                            value={editingPriceValue}
                            onChange={e => setEditingPriceValue(e.target.value)}
                            onBlur={() => { if (editingPriceId === item.id) saveInlinePrice(item) }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') saveInlinePrice(item)
                              if (e.key === 'Escape') setEditingPriceId(null)
                            }}
                            className="w-24 px-2 py-1 text-sm font-bold border border-amber-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
                          />
                        ) : (
                          <button
                            onClick={() => { setEditingPriceId(item.id); setEditingPriceValue(String(item.price)) }}
                            title="Click to edit price"
                            className="text-sm font-extrabold text-amber-600 hover:bg-amber-50 px-2 py-0.5 rounded-lg transition-colors cursor-text"
                          >{currency}{Number(item.price).toFixed(2)}</button>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-xs font-semibold text-gray-500">
                          {item.peg_size_ml
                            ? <button
                                onClick={() => openPegBrand(pegBrandKey(item) || `item-${item.id}`)}
                                title="Brand peg/ml versions + pour chain"
                                className="px-1.5 py-0.5 rounded-md bg-violet-50 text-violet-700 hover:bg-violet-100 border border-violet-200 transition-colors font-bold"
                              >{item.peg_size_ml}ml</button>
                            : '—'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {item.is_available
                          ? <Badge variant="green">{t('menu.available')}</Badge>
                          : <Badge variant="gray">{t('menu.unavailable')}</Badge>
                        }
                      </td>
                      <td className={`px-3 py-3.5 whitespace-nowrap ${nIdx === highlightedIdx ? 'bg-amber-200' : 'bg-white group-hover:bg-gray-50'}`}>
                        <div className="flex items-center gap-1">
                          <IconButton
                            icon={item.is_available ? ToggleRight : ToggleLeft}
                            iconClassName={`w-4 h-4 ${item.is_available ? 'text-emerald-500' : ''}`}
                            tone="amber"
                            onClick={() => handleToggle(item)}
                            title={item.is_available ? t('menu.markUnavailable') : t('menu.markAvailable')}
                          />
                          <IconButton icon={Edit2} tone="amber" onClick={() => openEdit(item)} title="Edit" />
                          <span className="relative inline-block" data-itemmenu>
                            <button
                              type="button"
                              title="More actions"
                              onClick={(e) => {
                                e.stopPropagation()
                                if (rowMenu?.id === item.id) return setRowMenu(null)
                                const rect = e.currentTarget.getBoundingClientRect()
                                setRowMenu({ id: item.id, up: rect.bottom > window.innerHeight - 200 })
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>
                            {rowMenu?.id === item.id && (
                              <div className={`absolute right-0 ${rowMenu.up ? 'bottom-full mb-1' : 'top-full mt-1'} z-40 w-44 bg-white border border-slate-200 rounded-lg shadow-xl py-1`}>
                                {[
                                  [Zap, 'text-sky-600', 'Quick edit', () => setQuickEdit(item)],
                                  [UtensilsCrossed, 'text-emerald-600', 'Recipe', () => openRecipe(item)],
                                  [Trash2, 'text-red-500', 'Delete', () => setDeleteTarget(item)],
                                ].map(([Icon, cls, label, fn], i) => (
                                  <button key={i} type="button"
                                    onClick={() => { setRowMenu(null); fn() }}
                                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 text-left">
                                    <Icon className={`w-3.5 h-3.5 ${cls}`} /> {label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </span>
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {pegBrand && (
        <BrandPegsModal
          label={pegBrand.label}
          rows={pegBrandRows}
          inventoryItems={inventoryItems}
          onClose={() => setPegBrand(null)}
          onToggle={handleToggle}
          // Menu-changed, not load(): reloads this screen via its own
          // listener AND broadcasts add-peg/relink/price edits to POS.
          onSaved={() => window.dispatchEvent(new Event('menu-changed'))}
        />
      )}

      {quickEdit && (
        <QuickEditMenu
          item={quickEdit}
          categories={categories}
          inventoryItems={inventoryItems}
          onClose={() => setQuickEdit(null)}
          onSaved={onQuickSaved}
        />
      )}

      {/* Add / Edit Modal */}
      <Modal
        isOpen={showAdd}
        onClose={() => { setShowAdd(false); setEditItem(null) }}
        onEnter={handleSave}
        title={editItem ? `${t('menu.edit')} — ${editItem.name}` : t('menu.addMenuItem')}
        size="md"
        footer={
          <>
            <Button variant="secondary"  loading={saving}onClick={() => { setShowAdd(false); setEditItem(null) }}>{t('common.cancel')}</Button>
            <Button onClick={handleSave}>{editItem ? t('common.save') : t('menu.addItem')}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {/* Item type — mirrors the Bar Stock / Kitchen Stock split. It
              chooses which stock list the link dropdown shows and whether
              the ml size picker appears. Not stored on the item — the
              badge derives from the linked item's is_liquor. */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Item Type *</label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button"
                onClick={() => setForm(f => ({ ...f, item_type: 'bar', inventory_item_id: '', peg_size_ml: '', category_id: categories.find(c => String(c.id) === String(f.category_id))?.item_type === 'kitchen' ? '' : f.category_id }))}
                className={`px-3 py-2.5 text-sm font-bold rounded-xl border transition-all ${isBar ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'}`}>
                🍺 Bar — liquor / drinks
              </button>
              <button type="button"
                onClick={() => setForm(f => ({ ...f, item_type: 'kitchen', inventory_item_id: '', peg_size_ml: '', category_id: categories.find(c => String(c.id) === String(f.category_id))?.item_type === 'bar' ? '' : f.category_id }))}
                className={`px-3 py-2.5 text-sm font-bold rounded-xl border transition-all ${!isBar ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm' : 'bg-white text-gray-600 border-gray-200 hover:border-emerald-300'}`}>
                🍳 Kitchen — food / recipe
              </button>
            </div>
          </div>

          <Select
            label={t('menu.category')}
            value={form.category_id}
            onChange={e => setForm(f => ({ ...f, category_id: e.target.value }))}
          >
            <option value="">{t('menu.noCategory')}</option>
            {categories
              .filter(c => c.item_type === form.item_type || String(c.id) === String(form.category_id))
              .map(c => (
                <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
              ))}
          </Select>

          {/* Type-specific block — stock link (+ ml size for bar) sits right
              under category so Bar vs Kitchen is visibly different. */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">{isBar ? 'Link to Bar Stock' : 'Link to Kitchen Stock'}</label>
              <select
                value={form.inventory_item_id}
                onChange={e => setForm(f => ({ ...f, inventory_item_id: e.target.value }))}
                className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
              >
                <option value="">{isBar ? 'None — no stock deduction' : 'None — recipe-based dish'}</option>
                {(isBar ? barInv : kitchenInv).map(item => (
                  <option key={item.id} value={item.id}>
                    {(item.display_name || '').trim() || item.name}{isBar && item.bottle_size_ml ? ` · ${item.bottle_size_ml}ml` : ''}{!isBar && item.unit ? ` (${item.unit})` : ''}
                  </option>
                ))}
              </select>
            </div>
            {linkedItem && (
              <LinkedStockEditor key={linkedItem.id} item={linkedItem} onSaved={load} />
            )}
            {isBar && form.inventory_item_id && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Size (ml)</label>
                <div className="flex gap-2 mb-2 flex-wrap">
                  {[60, 90, 180, 275, 330, 375, 500, 650, 750, 1000, 2000].map(size => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setForm(f => ({ ...f, peg_size_ml: String(size) }))}
                      className={`px-2 py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                        form.peg_size_ml === String(size)
                          ? 'bg-amber-500 text-white border-amber-500'
                          : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      {size}ml
                    </button>
                  ))}
                </div>
                <Input
                  type="number"
                  placeholder="Custom size"
                  value={form.peg_size_ml}
                  onChange={e => setForm(f => ({ ...f, peg_size_ml: e.target.value }))}
                />
              </div>
            )}
          </div>
          {form.inventory_item_id && form.peg_size_ml && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-semibold text-amber-700">
                  {calculatedPrice !== null && calculatedPrice === parseFloat(form.price)
                    ? 'Auto-calculated from cost + commission'
                    : 'Auto-calculated price available (click Recalculate)'
                  }
                </div>
                <button
                  type="button"
                  onClick={handleRecalculate}
                  className="text-xs font-semibold text-amber-600 hover:text-amber-800 underline"
                >
                  Recalculate
                </button>
              </div>
              {calculatedPrice !== null && (
                <div className="text-xs text-amber-600">
                  Calculated price: <span className="font-bold">₹{calculatedPrice}</span>
                </div>
              )}
            </div>
          )}

          <Input
            label={`${t('menu.itemName')} *`}
            placeholder={t('menu.itemNamePlaceholder')}
            value={form.name}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
          />

          <Textarea
            label={t('menu.description')}
            placeholder={t('menu.descriptionPlaceholder')}
            rows={2}
            value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
          />

          <Input
            label={`${t('menu.price')} *${!isOwner && editItem ? ' (owner only)' : ''}`}
            type="number"
            min="0"
            step="0.01"
            placeholder={t('menu.pricePlaceholder')}
            value={form.price}
            onChange={e => setForm(f => ({ ...f, price: e.target.value }))}
            disabled={!isOwner && !!editItem}
          />

          <Input
            label="Barcode / SKU (optional)"
            placeholder="Scan barcode or type manually"
            value={form.barcode}
            onChange={e => setForm(f => ({ ...f, barcode: e.target.value }))}
          />

          <Input
            label="Short code (optional)"
            placeholder="e.g. 12, CK — searchable in POS"
            value={form.short_code}
            onChange={e => setForm(f => ({ ...f, short_code: e.target.value }))}
          />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-700">{t('menu.availability')}</label>
            <label className="flex items-center gap-2.5 cursor-pointer p-3 bg-gray-50 rounded-xl border border-gray-200 hover:border-amber-200 transition-colors">
              <input
                type="checkbox"
                checked={form.is_available}
                onChange={e => setForm(f => ({ ...f, is_available: e.target.checked }))}
                className="w-4 h-4 accent-amber-500"
              />
              <div>
                <div className="text-sm font-semibold text-gray-900">{t('menu.availableForOrdering')}</div>
                <div className="text-xs text-gray-500">{t('menu.availableForOrderingDesc')}</div>
              </div>
            </label>
          </div>
        </div>
      </Modal>

      {/* Brand composer — bulk peg/sealed rows per brand */}
      <BrandComposer
        isOpen={showComposer}
        onClose={() => setShowComposer(false)}
        categories={categories}
        liquorInv={barInv}
        menuItems={items}
        onDone={load}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title={t('menu.deleteMenuItem')}
        message={`${t('menu.deleteMenuItemConfirm')} "${deleteTarget?.name}"? ${t('menu.deleteMenuItemWarning')}`}
      />

      {/* Menu pricing modal */}
      <Modal
        isOpen={showPricing}
        onClose={() => setShowPricing(false)}
        title="Menu Pricing"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowPricing(false)}>{t('common.cancel')}</Button>
            <Button onClick={savePricing} disabled={pricingSaving}>{pricingSaving ? 'Saving…' : 'Save Changes'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <div className="flex items-center justify-between">
            <p className="text-xs text-gray-500">
              {unpriced.length} item(s) need pricing · {Object.values(priceEdits).filter(v => v !== '' && Number(v) > 0).length} priced
            </p>
            <input
              type="text" placeholder="Search items…"
              className="w-48 px-3 py-1.5 text-sm border border-gray-200 rounded-lg"
              value={priceSearch}
              onChange={e => setPriceSearch(e.target.value)}
            />
          </div>
          <div className="border border-gray-200 rounded-lg overflow-hidden max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-gray-600">Item</th>
                  <th className="text-left px-3 py-2 font-semibold text-gray-600">Category</th>
                  <th className="text-right px-3 py-2 font-semibold text-gray-600 w-32">Price (₹)</th>
                </tr>
              </thead>
              <tbody>
                {unpriced.filter(i => !priceSearch.trim() || matches(priceSearch, i.name)).map(i => (
                  <tr key={i.id} className="border-t border-gray-100">
                    <td className="px-3 py-2 font-medium text-gray-900">{i.name}</td>
                    <td className="px-3 py-2 text-gray-500 text-xs">{i.category_name || '—'}</td>
                    <td className="px-3 py-2">
                      <input
                        type="number" min="0" step="0.01" placeholder="0.00"
                        className="w-full px-2 py-1 text-sm text-right border border-gray-200 rounded-lg"
                        value={priceEdits[i.id] ?? ''}
                        onChange={e => setPriceEdits(ed => ({ ...ed, [i.id]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
                {unpriced.length === 0 && (
                  <tr><td colSpan={3} className="px-3 py-6 text-center text-sm text-gray-400">All items are priced.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>

      {/* Recipe editor modal */}
      <Modal
        isOpen={!!recipeItem}
        onClose={() => setRecipeItem(null)}
        title={recipeItem ? `Recipe — ${recipeItem.name}` : 'Recipe'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRecipeItem(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveRecipe} disabled={recipeSaving}>{recipeSaving ? 'Saving…' : 'Save Recipe'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-500">Ingredients consumed per serving. Quantities are in each raw material's consumption unit (GM/ML/Piece).</p>
          {recipeIngredients.map((ing, i) => (
            <div key={i} className="flex items-center gap-2">
              <select
                className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                value={ing.inventory_item_id}
                onChange={e => setRecipeIngredients(list => { const l = [...list]; l[i] = { ...l[i], inventory_item_id: e.target.value ? Number(e.target.value) : '', source_name: '' }; return l })}
              >
                <option value="">{ing.source_name ? `⚠ ${ing.source_name} (unmatched)` : '— select raw material —'}</option>
                {allInventory.map(inv => (
                  <option key={inv.id} value={inv.id}>{(inv.display_name || '').trim() || inv.name}{inv.consumption_unit ? ` (${inv.consumption_unit})` : ''}</option>
                ))}
              </select>
              <input
                type="number" min="0" step="0.01" placeholder="Qty"
                className="w-24 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                value={ing.quantity}
                onChange={e => setRecipeIngredients(list => { const l = [...list]; l[i] = { ...l[i], quantity: e.target.value }; return l })}
              />
              <input
                type="text" placeholder="Unit"
                className="w-20 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                value={ing.unit}
                onChange={e => setRecipeIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: e.target.value }; return l })}
              />
              <button onClick={() => setRecipeIngredients(list => list.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <button
            onClick={() => setRecipeIngredients(list => [...list, { inventory_item_id: '', quantity: '', unit: '', source_name: '' }])}
            className="flex items-center gap-1.5 text-sm font-bold text-amber-600 hover:text-amber-700"
          >
            <Plus className="w-4 h-4" /> Add Ingredient
          </button>
          {recipeIngredients.length === 0 && <div className="text-xs text-gray-400 py-2">No ingredients — this item won't deduct kitchen stock.</div>}

          {/* Servings calculator — theoretical consumption for N servings */}
          {recipeIngredients.length > 0 && (
            <div className="mt-4 pt-4 border-t border-gray-200">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-bold text-gray-600">Prep calculator — ingredients for</span>
                <input
                  type="number" min="1" step="1" value={servings}
                  onChange={e => calcTheoretical(e.target.value)}
                  className="w-16 px-2 py-1 text-sm border border-gray-200 rounded-lg text-center"
                />
                <span className="text-xs font-bold text-gray-600">servings</span>
              </div>
              {theoretical?.ingredients?.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg divide-y divide-amber-100">
                  {theoretical.ingredients.map((ing, i) => (
                    <div key={i} className="flex items-center justify-between px-3 py-1.5 text-xs">
                      <span className="text-gray-700 font-medium">{ing.name || ing.source_name || 'Ingredient'}</span>
                      <span className={`font-bold ${ing.available != null && ing.required_qty > ing.available ? 'text-red-600' : 'text-amber-700'}`}>
                        {Number(ing.required_qty || 0).toFixed(2)} {ing.unit || ''}
                        {ing.available != null && ing.required_qty > ing.available && ' ⚠ short'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Category add/edit modal */}
      <Modal
        isOpen={showCatModal}
        onClose={() => { setShowCatModal(false); setEditCat(null) }}
        title={editCat ? t('settings.editCategory') : t('settings.addCategory')}
        size="sm"
        onEnter={handleSaveCat}
        footer={<><Button variant="secondary" onClick={() => { setShowCatModal(false); setEditCat(null) }}>{t('common.cancel')}</Button><Button onClick={handleSaveCat}>{editCat ? t('common.save') : t('common.add')}</Button></>}
      >
        <div className="space-y-4">
          <Input label={`${t('settings.categoryName')} *`} placeholder={t('settings.categoryNamePlaceholder')} value={catForm.name} onChange={e => setCatForm(f => ({ ...f, name: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('settings.iconEmoji')} value={catForm.icon} onChange={e => setCatForm(f => ({ ...f, icon: e.target.value }))} />
            <Input label="Sort order" type="number" min="0" value={catForm.sort_order} onChange={e => setCatForm(f => ({ ...f, sort_order: e.target.value }))} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Type</label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button"
                onClick={() => setCatForm(f => ({ ...f, item_type: 'bar', print_kot: false, print_bar: true }))}
                className={`px-3 py-2 text-sm font-bold rounded-xl border transition-all ${catForm.item_type === 'bar' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'}`}>
                🍺 Bar
              </button>
              <button type="button"
                onClick={() => setCatForm(f => ({ ...f, item_type: 'kitchen', print_kot: true, print_bar: false }))}
                className={`px-3 py-2 text-sm font-bold rounded-xl border transition-all ${catForm.item_type !== 'bar' ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-emerald-300'}`}>
                🍳 Kitchen
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Station tickets</label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer hover:border-emerald-300">
                <input type="checkbox" checked={!!catForm.print_kot} onChange={e => setCatForm(f => ({ ...f, print_kot: e.target.checked }))} className="w-4 h-4 accent-emerald-500" />
                <span className="text-sm font-bold text-gray-700">🍳 KOT</span>
              </label>
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer hover:border-amber-300">
                <input type="checkbox" checked={!!catForm.print_bar} onChange={e => setCatForm(f => ({ ...f, print_bar: e.target.checked }))} className="w-4 h-4 accent-amber-500" />
                <span className="text-sm font-bold text-gray-700">🍺 BOT</span>
              </label>
            </div>
            <p className="text-[11px] text-gray-400 mt-1">Both = item fires KOT and BOT. Neither = billed only, no station ticket.</p>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteCat}
        onClose={() => setDeleteCat(null)}
        onConfirm={handleDeleteCat}
        loading={catDeleting}
        title={t('settings.deleteCategory')}
        message={t('settings.deleteCategoryConfirm').replace('{categoryName}', deleteCat?.name)}
      />

      <MenuImportModal
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        onImported={load}
      />
    </div>
  )
}
