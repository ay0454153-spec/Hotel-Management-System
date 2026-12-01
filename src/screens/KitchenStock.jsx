import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { UtensilsCrossed, Plus, Edit2, Trash2, ArrowUpDown, RefreshCw, AlertTriangle, Search, ClipboardPaste, ShoppingBasket, X, History, ListChecks, BookOpen, IndianRupee, Package } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { PinConfirmModal } from '../components/PinConfirmModal'
import { Input, Select } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { fmtQty } from '../utils/units'
import { OpeningStockImport } from '../components/stock/OpeningStockImport'
import { ZeroStockModal } from '../components/stock/ZeroStockModal'
import { StockCellEdit } from '../components/stock/StockCellEdit'
import { PriceRewriteModal } from '../components/stock/PriceRewriteModal'
import { KitchenOrderModal } from '../components/stock/KitchenOrderModal'
import { ROW_BAND } from '../utils/rowNav'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

function healthText(item, t) {
  if (item.current_stock <= 0) return t ? t('kstock.outOfStock') : 'Out of Stock'
  if (item.current_stock <= item.min_stock_level) return t ? t('kstock.critical') : 'Critical'
  if (item.current_stock <= item.min_stock_level * 1.5) return t ? t('kstock.lowStock') : 'Low Stock'
  return t ? t('kstock.inStock') : 'In Stock'
}

function HealthBadge({ item, t }) {
  if (item.current_stock <= 0) return <Badge variant="red">{t ? t('kstock.outOfStock') : 'Out of Stock'}</Badge>
  if (item.current_stock <= item.min_stock_level) return <Badge variant="red">{t ? t('kstock.critical') : 'Critical'}</Badge>
  if (item.current_stock <= item.min_stock_level * 1.5) return <Badge variant="orange">{t ? t('kstock.lowStock') : 'Low Stock'}</Badge>
  return <Badge variant="green">{t ? t('kstock.inStock') : 'In Stock'}</Badge>
}

export function KitchenStock() {
  const toast = useToast()
  const navigate = useNavigate()
  const t = useT()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const refreshInFlightRef = useRef(false)
  const [items, setItems] = useState([])
  const [categories, setCategories] = useState([])
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [showAdjust, setShowAdjust] = useState(null)
  const [showZeroScope, setShowZeroScope] = useState(false)
  const [showZeroConfirm, setShowZeroConfirm] = useState(false)
  const [zeroSel, setZeroSel] = useState(null) // {target, scopeText, count}
  const [showOpening, setShowOpening] = useState(false)
  // Vendor list for the supplier picker on Add Item — same source as bar stock.
  const [suppliers, setSuppliers] = useState([])
  const [supScopes, setSupScopes] = useState({}) // sid → {kitchen,bar,signal} — vendor scope for Daily Buy
  useEffect(() => {
    window.api.purchases?.getSuppliers?.().then(s => setSuppliers(Array.isArray(s) ? s : [])).catch(() => {})
    window.api.purchases?.supplierScopes?.().then(sc => setSupScopes(sc && typeof sc === 'object' && !Array.isArray(sc) ? sc : {})).catch(() => {})
  }, [])
  const [zeroing, setZeroing] = useState(false)
  // Per-item movement audit log (same shape as Bar Stock's history modal).
  const [showMovements, setShowMovements] = useState(null)
  const [movements, setMovements] = useState([])
  const [movementsLoading, setMovementsLoading] = useState(false)
  // Recipe coverage — menu dishes with no BOM leak stock silently.
  const [coverage, setCoverage] = useState([])
  const [showCoverage, setShowCoverage] = useState(false)
  // Rebuy list — below-min items, prefills Daily Buy lines.
  const [showRebuy, setShowRebuy] = useState(false)
  // Kitchen Order — vendor-wise indent wizard → draft PO (godown parity).
  const [orderOpen, setOrderOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [saving, setSaving] = useState(false)
  // Menu-price rewrite — items linked to a sellable menu row (packaged
  // goods / sell-as shadows) get their price pushed straight to menu_items.
  const [priceEdit, setPriceEdit] = useState(null) // { item, rows }
  const [priceBusy, setPriceBusy] = useState(false)
  const [pinErr, setPinErr] = useState('')
  // Menu-linked dish shadows (food sold, never stocked) stay hidden unless
  // the operator asks for them — raw materials + countable goods are the list.
  const [showLinked, setShowLinked] = useState(false)
  // Daily kitchen buy — one action: stock in + expense booked.
  const [buyOpen, setBuyOpen] = useState(false)
  const [buyBusy, setBuyBusy] = useState(false)
  const [expCats, setExpCats] = useState([])
  // Quick-add — minimal new-material popup inside the buy flow (name, unit,
  // rate). The full Add Kitchen Item form stays for catalogue editing.
  const [newMatOpen, setNewMatOpen] = useState(false)
  const [newMatBusy, setNewMatBusy] = useState(false)
  const [newMat, setNewMat] = useState({ name: '', unit: 'Kg', rate: '', category: '' })
  const [newMatCatNew, setNewMatCatNew] = useState(false)
  const localTodayStr = () => new Date().toLocaleDateString('en-CA')
  const [buyForm, setBuyForm] = useState({ payee: 'Bazaar', payment_method: 'cash', category_id: '', date: '', supplier_id: '' })
  const emptyBuyLine = () => ({ inventory_item_id: '', quantity: '', amount: '' })
  const [buyLines, setBuyLines] = useState([emptyBuyLine()])
  const [adjustForm, setAdjustForm] = useState({ movement_type: 'in', quantity: '', notes: '' })
  const [form, setForm] = useState({ name: '', display_name: '', category: '', current_stock: '', unit: 'Kg', min_stock_level: '', cost_per_unit: '', is_liquor: false, purchase_unit: '', conversion_qty: '', preferred_supplier_id: '' })
  // Category field: dropdown of existing categories; '+ New category' flips
  // back to free text for a genuinely new one (same pattern as Bar Stock).
  const [catNewMode, setCatNewMode] = useState(false)
  const catOptions = [...new Set([...categories.filter(c => c !== 'all'), form.category].filter(Boolean))]
  const defaultCat = () => categories.find(c => c !== 'all') || ''
  const emptyItemForm = () => ({ name: '', display_name: '', category: defaultCat(), current_stock: '', unit: 'Kg', min_stock_level: '', cost_per_unit: '', is_liquor: false, purchase_unit: '', conversion_qty: '', preferred_supplier_id: '' })
  const openAddItem = () => { setEditItem(null); setForm(emptyItemForm()); setCatNewMode(false); setShowAdd(true) }
  // Operator-facing name — display_name wins, falls back to the legal name.
  const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')

  const load = useCallback(async ({ showSpinner = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true

    if (showSpinner) setLoading(true)

    try {
      const [inv] = await Promise.all([
        window.api.inventory.getAll('kitchen'),
      ])
      setItems(inv)
      // Recipe coverage rides the same load — one query, non-fatal.
      try {
        const cov = await window.api.recipes.listAll('kitchen')
        setCoverage(Array.isArray(cov?.items) ? cov.items : [])
      } catch (_) { setCoverage([]) }
      // Pills derived from the kitchen items themselves — the shared
      // getCategories IPC has no scope filter and leaks liquor categories in.
      // Menu-linked dish shadows are excluded so 'Food' never wins the row.
      const cats = [...new Set(inv.filter(i => !(i.dish_link > 0)).map(i => i.category || 'General'))].filter(c => c !== 'General').sort()
      setCategories(['all', ...cats])
    } finally {
      if (showSpinner) setLoading(false)
      refreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => { load({ showSpinner: true }) }, [load])

  // KOT pours consume kitchen stock but only emit 'service-changed' — without
  // this the counts stayed stale until manual refresh or remount. Debounced
  // so a burst of kitchen advances lands one fetch.
  useServiceChanged(load)

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error(t('kstock.itemNameRequired')); return }
    if (saving) return
    setSaving(true)
    try {
      const data = {
        ...form,
        current_stock: parseFloat(form.current_stock) || 0,
        min_stock_level: parseFloat(form.min_stock_level) || 0,
        cost_per_unit: parseFloat(form.cost_per_unit) || 0,
        is_liquor: false,
        // Pack bridge: stock stays in the base unit; purchase_unit +
        // conversion_qty let recipes/purchases expressed per-pack resolve
        // (1 Packet = 500 gm), same pattern as bottel→ML on liquor items.
        purchase_unit: (form.purchase_unit || '').trim() || null,
        consumption_unit: (form.purchase_unit || '').trim() && parseFloat(form.conversion_qty) > 0 ? form.unit : null,
        conversion_qty: (form.purchase_unit || '').trim() ? (parseFloat(form.conversion_qty) || null) : null,
        preferred_supplier_id: form.preferred_supplier_id === '' ? null : Number(form.preferred_supplier_id),
      }
      if (editItem) {
        const r = await window.api.inventory.update(editItem.id, data)
        if (!r.success) { toast.error(r.error); return }
        toast.success(t('kstock.itemUpdated'))
      } else {
        const r = await window.api.inventory.add(data)
        if (!r.success) { toast.error(r.error); return }
        toast.success(t('kstock.itemAdded'))
        // Inside Daily Buy: land the new material straight into the open line.
        if (buyOpen && r.id) pickItemIntoBuyLine(r.id)
      }
      setShowAdd(false); setEditItem(null)
      setForm(emptyItemForm()); setCatNewMode(false)
      await load()
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  // Rewrite menu price — Pricing-Required style table of the item's REAL
  // linked menu rows (menu_items.name — never the stock row's name), typed
  // cells write via menu.setPrice. Most kitchen items have one row; family
  // links (pack SKUs) can list more.
  const openPriceEdit = async (item) => {
    const rows = await window.api.menu.getLinked(item.id).catch(() => [])
    const list = (Array.isArray(rows) ? rows : []).map(m => ({
      id: m.id, name: m.name,
      sub: m.peg_size_ml ? `${m.peg_size_ml}ml pour` : (m.category_name || '—'),
      price: m.price, suggested: 0,
    }))
    if (!list.length) { toast.error('No menu row linked to this item'); return }
    setPriceEdit({ item, rows: list })
  }
  // Whole-sheet rewrite — every menu row linked to kitchen stock in ONE
  // Pricing-Required table (same pattern as Menu Items' pricing button).
  const openAllPrices = async () => {
    const rows = await window.api.menu.getItems().catch(() => [])
    const kIds = new Set((stockItems || []).map(i => i.id))
    const list = (Array.isArray(rows) ? rows : [])
      .filter(m => m.inventory_item_id && kIds.has(m.inventory_item_id) && !(Number(m.price) > 0))
      .map(m => ({ id: m.id, name: m.name, sub: m.category_name || '—', price: m.price, suggested: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name))
    if (!list.length) { toast.info('All linked menu rows are priced'); return }
    setPriceEdit({ item: null, rows: list })
  }
  const applyPriceEdit = async (edits) => {
    setPriceBusy(true)
    try {
      let saved = 0
      for (const [id, val] of Object.entries(edits)) {
        const p = Number(val)
        if (val === '' || !Number.isFinite(p) || p <= 0) continue
        const r = await window.api.menu.setPrice(Number(id), p)
        if (r?.success) saved++
      }
      if (!saved) { toast.info('No prices to save — type at least one'); return }
      toast.success(`Saved ${saved} menu price${saved !== 1 ? 's' : ''}`)
      setPriceEdit(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setPriceBusy(false) }
  }

  const handleDelete = async (pin) => {
    setDeleting(true)
    const r = await window.api.inventory.delete(deleteTarget.id, pin)
    setDeleting(false)
    if (!r.success) { setPinErr(r.error); return }
    setPinErr('')
    toast.success(t('kstock.itemDeleted')); setDeleteTarget(null); load()
  }

  const handleZeroAll = async (pin) => {
    setZeroing(true)
    const r = await window.api.inventory.zeroAll('kitchen', user?.id, pin, zeroSel?.target)
    setZeroing(false)
    if (!r.success) { setPinErr(r.error); return }
    setPinErr('')
    toast.success(`${t('kstock.stockZeroedFor')} ${r.count} ${t('kstock.itemsWord')}`)
    setShowZeroConfirm(false)
    setZeroSel(null)
    load()
  }

  // Per-item stock movement audit log
  const openMovements = async (item) => {
    setShowMovements(item); setMovementsLoading(true); setMovements([])
    try {
      const res = await window.api.inventory.getMovements(item.id, 100)
      setMovements(Array.isArray(res) ? res : [])
    } catch { setMovements([]) }
    setMovementsLoading(false)
  }

  const handleAdjust = async () => {
    if (!adjustForm.quantity) { toast.error(t('kstock.qtyRequired')); return }
    const r = await window.api.inventory.adjust({
      inventory_item_id: showAdjust.id,
      movement_type: adjustForm.movement_type,
      quantity: parseFloat(adjustForm.quantity),
      notes: adjustForm.notes,
      created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('kstock.stockAdjusted')); setShowAdjust(null)
    setAdjustForm({ movement_type: 'in', quantity: '', notes: '' }); load()
  }

  // ---- Daily kitchen buy ----
  const openBuy = async () => {
    setBuyLines([emptyBuyLine()])
    setBuyForm({ payee: 'Bazaar', payment_method: 'cash', category_id: '', date: localTodayStr(), supplier_id: '' })
    setBuyOpen(true)
    if (expCats.length === 0) {
      try {
        const cats = await window.api.expenses.getCategories()
        setExpCats(Array.isArray(cats) ? cats : [])
      } catch (_) { setExpCats([]) }
    }
  }

  const setBuyLine = (i, patch) => setBuyLines(list => {
    const l = [...list]; l[i] = { ...l[i], ...patch }; return l
  })

  // Pick an item: prefill Paid from the last known rate (qty×cost) when the
  // operator hasn't typed an amount yet, and auto-append a fresh line when
  // the LAST line gets its item — multi-item buys flow without "+ Add line".
  // Stored rate is per purchase unit (pack) when pack fields exist —
  // buy-line qty is in stock units, so the suggestion converts first.
  const perStockRate = (it) => {
    const cpu = Number(it?.cost_per_unit) || 0
    const conv = Number(it?.conversion_qty) || 0
    return it?.purchase_unit && conv > 0 ? cpu / conv : cpu
  }
  const pickBuyItem = (i, id) => setBuyLines(list => {
    const l = [...list]
    const it = stockItems.find(x => x.id === Number(id))
    const suggest = it && Number(l[i].quantity) > 0 && it.cost_per_unit > 0
      ? (perStockRate(it) * Number(l[i].quantity)).toFixed(0) : ''
    l[i] = { ...l[i], inventory_item_id: id, amount: l[i].amount || suggest }
    if (id && i === l.length - 1) l.push(emptyBuyLine())
    return l
  })

  // Qty entry: fill the line total from the item's last rate when the amount
  // is still empty — a suggestion, the operator can always overwrite.
  const setBuyQty = (i, v) => setBuyLines(list => {
    const l = [...list]
    const it = stockItems.find(x => x.id === Number(l[i].inventory_item_id))
    const suggest = !l[i].amount && it?.cost_per_unit > 0 && Number(v) > 0
      ? (perStockRate(it) * Number(v)).toFixed(0) : l[i].amount
    l[i] = { ...l[i], quantity: v, amount: suggest }
    return l
  })

  // Land a freshly created item into the last open line (or a new one).
  const pickItemIntoBuyLine = (id) => setBuyLines(list => {
    const l = [...list]
    const nid = String(id)
    const last = l.length - 1
    if (l[last] && !l[last].inventory_item_id) l[last] = { ...l[last], inventory_item_id: nid }
    else l.push({ ...emptyBuyLine(), inventory_item_id: nid })
    return l
  })

  // Quick-add — creates the raw material with just enough to buy it
  // (name, unit, rate). Anything deeper (packs, min level, recipe) is edited
  // later from the main Add/Edit form.
  const openNewMat = () => {
    setNewMat({ name: '', unit: 'Kg', rate: '', category: defaultCat() })
    setNewMatCatNew(false)
    setNewMatOpen(true)
  }
  const saveNewMat = async () => {
    const name = newMat.name.trim()
    if (!name) { toast.error(t('kstock.itemNameRequired')); return }
    setNewMatBusy(true)
    const r = await window.api.inventory.add({
      name,
      category: newMat.category.trim() || 'General',
      unit: newMat.unit || 'Piece',
      cost_per_unit: parseFloat(newMat.rate) || 0,
      current_stock: 0,
      min_stock_level: 0,
      is_liquor: false,
    })
    setNewMatBusy(false)
    if (!r?.success) { toast.error(r?.error || t('kstock.couldNotAddItem')); return }
    setNewMatOpen(false)
    toast.success(`${name} ${t('kstock.addedFillQty')}`)
    pickItemIntoBuyLine(r.id)
    await load()
  }

  const validBuyLines = buyLines.filter(l => l.inventory_item_id && Number(l.quantity) > 0 && Number(l.amount) > 0)
  const buyTotal = buyLines.reduce((s, l) => s + (Number(l.amount) || 0), 0)

  const handleBuyCommit = async () => {
    if (validBuyLines.length === 0) { toast.error(t('kstock.addOneItem')); return }
    if (!buyForm.payee.trim()) { toast.error(t('kstock.paidToRequired')); return }
    setBuyBusy(true)
    const r = await window.api.purchases.kitchenBuy({
      payee: buyForm.payee.trim(),
      supplier_id: buyForm.supplier_id || null,
      payment_method: buyForm.payment_method,
      category_id: buyForm.category_id || null,
      expense_date: buyForm.date || localTodayStr(),
      created_by: user?.id,
      lines: validBuyLines.map(l => ({
        inventory_item_id: Number(l.inventory_item_id),
        item_name: dn(stockItems.find(i => i.id === Number(l.inventory_item_id))) || '',
        quantity: Number(l.quantity),
        amount: Number(l.amount),
      })),
    })
    setBuyBusy(false)
    if (!r?.success) { toast.error(r?.error || t('kstock.buyFailed')); return }
    toast.success(`${t('kstock.stockInPrefix')} · ${r.expense_number} ${t('kstock.bookedWord')} ${currency}${Number(r.total).toFixed(0)}`)
    setBuyOpen(false)
    load()
  }

  // Click the stock number → quick set/add popover (no modal). Kitchen items
  // aren't excise-tracked so there's no pool pick — Set writes an absolute
  // adjustment (counter column preserved), Add writes an 'in' delta.
  const [cellEdit, setCellEdit] = useState(null)
  // Fold the stat cards into a one-line strip once the table scrolls.
  const [compactHead, setCompactHead] = useState(false)
  const openCellEdit = (item, e) => openCellEditAt(item, e.currentTarget)
  const openCellEditAt = (item, el) => {
    const r = el.getBoundingClientRect()
    // anchorEl lets the popover follow the row on scroll (was snapshot mode:
    // any scroll closed it mid-entry) and 'top' enables flip-above placement.
    setCellEdit({ item, anchor: { left: r.left, bottom: r.bottom, top: r.top }, anchorEl: el })
  }
  // Enter on a highlighted row = the counting action — open the stock editor
  // anchored to that row's stock cell (td index 2: Name, Category, Stock).
  const openStockFor = (idx) => {
    const item = filteredItems[idx]
    if (!item) return
    const cell = document.querySelector(`[data-row-idx="${idx}"]`)?.querySelectorAll('td')[2]
    if (cell) openCellEditAt(item, cell)
    else openEdit(item)
  }
  const applyCellEdit = async (mode, qty) => {
    const item = cellEdit.item
    const payload = mode === 'set'
      ? {
          inventory_item_id: item.id, movement_type: 'adjustment', quantity: qty,
          store_stock: qty, counter_stock: Number(item.counter_stock) || 0,
          reason: 'manual_set', notes: `Stock set to ${qty} ${item.unit || ''}`.trim(),
          created_by: user?.id,
        }
      : {
          inventory_item_id: item.id, movement_type: 'in', quantity: qty,
          reason: 'manual_in', notes: `Quick add ${qty} ${item.unit || ''}`.trim(),
          created_by: user?.id,
        }
    const r = await window.api.inventory.adjust(payload)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('kstock.stockUpdated')); setCellEdit(null); load()
  }

  const openEdit = (item) => {
    setEditItem(item)
    setCatNewMode(false)
    setForm({ 
      name: item.name, 
      display_name: item.display_name || '',
      category: item.category, 
      current_stock: String(item.current_stock), 
      unit: item.unit, 
      min_stock_level: String(item.min_stock_level), 
      cost_per_unit: String(item.cost_per_unit || ''), 
      is_liquor: false,
      purchase_unit: item.purchase_unit || '',
      conversion_qty: item.conversion_qty ?? '',
      preferred_supplier_id: item.preferred_supplier_id ?? ''
    }); 
    setShowAdd(true) 
  }

  // Stock list = raw materials + countable goods. dish_link rows are menu
  // dishes (sellable shadows) — hidden by default, toggle to inspect.
  const stockItems = items.filter(i => !(i.dish_link > 0))
  const hiddenCount = items.length - stockItems.length
  const visibleItems = showLinked ? items : stockItems

  const totalItems = visibleItems.length
  const totalValue = visibleItems.reduce((sum, i) => sum + ((i.current_stock || 0) * (i.cost_per_unit || 0)), 0)
  const lowStockCount = visibleItems.filter(i => i.current_stock <= i.min_stock_level).length

  // Filtered list — shared by the table render and arrow-key nav
  const filteredItems = visibleItems.filter(i => {
    const q = search.trim().toLowerCase()
    if (q && !(`${i.name} ${i.display_name || ''} ${i.category}`.toLowerCase().includes(q))) return false
    if (filter === 'neg') return (Number(i.current_stock) || 0) < 0
    return filter === 'all' || (filter === 'low' ? i.current_stock <= i.min_stock_level : i.category === filter)
  })

  // Negative + low + coverage counts — the leak surfaces the plan demands.
  const negCount = visibleItems.filter(i => (Number(i.current_stock) || 0) < 0).length
  const unmappedDishes = coverage.filter(m => m.kind === 'none' && Number(m.is_available) && !m.shadow_link)
  // Category counts for the pills — mirrors the bar's `IMFL · 71` style.
  const catCounts = new Map()
  for (const i of stockItems) catCounts.set(i.category || 'General', (catCounts.get(i.category || 'General') || 0) + 1)
  // Rebuy candidates — out of stock OR at/below min. cur <= min keeps the
  // count aligned with the Low Stock card and the order modal's flags
  // (empties with no min set still surface for ordering).
  const rebuyItems = stockItems.filter(i => (Number(i.current_stock) || 0) <= (Number(i.min_stock_level) || 0))

  // Kitchen-scope vendors for the Daily Buy picker — same rule the Kitchen
  // Order modal uses: server-side pin/bill scopes + local item pins.
  // Liquor-only vendors hide; no-signal vendors stay visible.
  const kitchenVendors = useMemo(() => {
    const kit = new Set(), signal = new Set()
    for (const s of suppliers) {
      const sc = supScopes[Number(s.id)]
      if (!sc || !sc.signal) continue
      signal.add(Number(s.id))
      if (sc.kitchen) kit.add(Number(s.id))
    }
    for (const i of stockItems) {
      const sid = Number(i.preferred_supplier_id)
      if (sid) { kit.add(sid); signal.add(sid) }
    }
    return suppliers.filter(s => !signal.has(Number(s.id)) || kit.has(Number(s.id)))
  }, [suppliers, stockItems, supScopes])

  // Unified export doc — mirrors the on-screen filtered table exactly.
  const filterLabel = filter === 'all' ? t('kstock.allKitchen') : filter === 'low' ? t('kstock.lowStock') : filter
  const stockDoc = reportDoc({
    title: 'Kitchen Stock',
    subtitle: 'Raw materials and kitchen ingredients',
    meta: [
      ['Filter', filterLabel],
      ...(search.trim() ? [['Search', search.trim()]] : []),
      ['Items', filteredItems.length],
      ['Stock Value', `${currency}${totalValue.toFixed(2)}`],
    ],
    landscape: true,
    head: [
      { label: 'Item' }, { label: 'Category' }, { label: 'Stock', right: true },
      { label: 'Min', right: true },
      { label: 'Cost/Unit', right: true }, { label: 'Sell Price', right: true }, { label: 'Health' },
    ],
    rows: filteredItems.map(i => [
      dn(i), i.category, fmtQty(i.current_stock, i.unit), fmtQty(i.min_stock_level, i.unit),
      i.cost_per_unit > 0 ? `${currency}${Number(i.cost_per_unit).toFixed(2)}` : '—',
      i.sale_price > 0 ? `${currency}${Number(i.sale_price).toFixed(2)}` : '—',
      healthText(i, t),
    ]),
    foot: [[
      'Total', '',
      filteredItems.reduce((s, i) => s + (Number(i.current_stock) || 0), 0),
      '', '',
      `${currency}${filteredItems.reduce((s, i) => s + (i.current_stock || 0) * (i.cost_per_unit || 0), 0).toFixed(2)}`,
      '', '',
    ]],
  })

  // Per-item movement audit doc — built only while the modal is open.
  const movementsDoc = showMovements ? reportDoc({
    title: `Stock Movement — ${dn(showMovements)}`,
    subtitle: 'Per-item stock audit log',
    meta: [
      ['Item', dn(showMovements)],
      ['Category', showMovements.category || '—'],
      ['Entries', movements.length],
    ],
    head: [
      { label: 'Type' }, { label: 'Reason' }, { label: 'Qty', right: true },
      { label: 'Ref' }, { label: 'When' }, { label: 'By' },
    ],
    rows: movements.map(m => [
      (m.movement_type || m.type || '').replace(/_/g, ' '),
      m.reason || '—',
      ['in', 'return_to_store', 'purchase'].includes(m.movement_type) ? `+${Math.abs(Number(m.quantity) || 0)}` : `−${Math.abs(Number(m.quantity) || 0)}`,
      m.reference_type || '—',
      m.created_at ? String(m.created_at).slice(0, 16) : '—',
      m.created_by_name || '—',
    ]),
  }) : null

  // Arrow-key nav — ↑/↓ move the highlighted row, Enter opens edit.
  // The window listener covers non-input focus; the search input carries its
  // own onKeyDown so arrows work while typing too. Modals block both.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, filter])
  const modalOpen = showAdd || editItem || showAdjust || deleteTarget || showZeroScope || showZeroConfirm || showOpening || cellEdit || buyOpen || newMatOpen || showMovements || showCoverage || showRebuy || orderOpen
  const navSearchKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredItems.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (filteredItems[idx]) { e.preventDefault(); openStockFor(idx) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (modalOpen) return
      if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredItems.length - 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
      else if (e.key === 'Enter' && highlightedIdx >= 0 && filteredItems[highlightedIdx]) { e.preventDefault(); openStockFor(highlightedIdx) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filteredItems, highlightedIdx, modalOpen])

  // Keep the highlighted row on screen
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title={t('kstock.title')}
        subtitle={t('kstock.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <button onClick={openAllPrices}
              title="Every linked menu row in one sheet — same table as Menu Items' Pricing Required"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm shadow-violet-200 transition-colors">
              <IndianRupee className="w-3.5 h-3.5" /> Menu Prices
            </button>
            <ExportMenu doc={stockDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load()}>Refresh</Button>
            <button onClick={() => setShowOpening(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm shadow-violet-200 transition-colors">
              <ClipboardPaste className="w-3.5 h-3.5" /> Opening Stock
            </button>
            <Button variant="danger" size="sm" icon={AlertTriangle} onClick={() => setShowZeroScope(true)}>Zero Stock</Button>
            <button onClick={openBuy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm shadow-emerald-200 transition-colors">
              <ShoppingBasket className="w-3.5 h-3.5" /> Daily Buy
            </button>
            <Button variant="blue" size="sm" icon={Package} onClick={() => setOrderOpen(true)}
              title="Vendor-wise kitchen indent — pick a supplier, tick what you need, draft PO lands in Purchase History">
              Kitchen Order{rebuyItems.length > 0 ? ` · ${rebuyItems.length}` : ''}
            </Button>
            <Button size="sm" icon={Plus} onClick={openAddItem}>Add Item</Button>
          </div>
        }
      />

      {/* Summary Cards — fold into a one-line strip once the table scrolls */}
      {compactHead ? (
        <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="px-3 sm:px-6 py-1.5 bg-white border-b border-gray-200 flex items-center gap-4 text-[11px] font-bold text-gray-600 overflow-x-auto whitespace-nowrap">
          <span className="text-emerald-700">{totalItems} items</span>
          <span className="text-amber-700">{currency}{totalValue.toFixed(2)}</span>
          <button onClick={() => setFilter('low')} title="Show low-stock items"
            className={`${lowStockCount > 0 ? 'text-red-600' : 'text-gray-400'} hover:underline`}>{lowStockCount} low stock</button>
        </div>
      ) : (
      <div className="px-3 sm:px-6 py-3 bg-white border-b border-gray-200 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
          <div className="text-xs text-emerald-600 font-medium">Total Items</div>
          <div className="text-lg font-bold text-emerald-900 tabular-nums">{totalItems}</div>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
          <div className="text-xs text-amber-600 font-medium">Stock Value</div>
          <div className="text-lg font-bold text-amber-900 tabular-nums">{currency}{totalValue.toFixed(2)}</div>
        </div>
        <button
          onClick={() => setFilter('low')}
          title="Show low-stock items"
          className={`text-left rounded-xl p-3 border transition-all ${filter==='low' ? 'bg-red-100 border-red-400 ring-1 ring-red-300' : 'bg-red-50 border-red-200 hover:border-red-300'}`}
        >
          <div className="text-xs text-red-600 font-medium">Low Stock</div>
          <div className="text-lg font-bold text-red-900">{lowStockCount} items</div>
        </button>
      </div>
      )}

      {/* Filters */}
      <div className="px-3 sm:px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2 flex-wrap">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={navSearchKey}
            placeholder="Search item or category… (↑↓ Enter)"
            className="pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400 w-52"
          />
        </div>
        <button 
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter==='all' ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >All Kitchen</button>
        <button 
          onClick={() => setFilter('low')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter==='low' ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >Low Stock</button>
        <button
          onClick={() => setFilter('neg')}
          title="Items whose stock went below zero — recipe consumption ran ahead of buying"
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter==='neg' ? 'bg-red-600 text-white border-red-600' : 'bg-white text-red-600 border-red-200 hover:border-red-400'}`}
        >Negative{negCount > 0 ? ` · ${negCount}` : ''}</button>
        {categories.filter(c=>c!=='all').map(c => (
          <button key={c} onClick={() => setFilter(c)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter===c ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
          >{c} <span className="opacity-60">· {catCounts.get(c) || 0}</span></button>
        ))}
        {rebuyItems.length > 0 && (
          <button onClick={() => setShowRebuy(true)}
            title="Below-min items with suggested buy quantities — feeds Daily Buy"
            className="px-3 py-1.5 text-xs font-bold rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-all inline-flex items-center gap-1">
            <ListChecks className="w-3.5 h-3.5" /> Rebuy · {rebuyItems.length}
          </button>
        )}
        {unmappedDishes.length > 0 && (
          <button onClick={() => setShowCoverage(true)}
            title="Menu dishes with no recipe — they sell but consume no stock"
            className="px-3 py-1.5 text-xs font-bold rounded-lg border border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-100 transition-all inline-flex items-center gap-1">
            <BookOpen className="w-3.5 h-3.5" /> Unmapped · {unmappedDishes.length}
          </button>
        )}
        {hiddenCount > 0 && (
          <label className="ml-auto flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 cursor-pointer select-none"
            title="Dishes linked to the menu — they're sold, never stocked">
            <input type="checkbox" checked={showLinked} onChange={e => setShowLinked(e.target.checked)} className="w-3.5 h-3.5 accent-emerald-500" />
            Show menu items ({hiddenCount})
          </label>
        )}
      </div>

      <div className="flex-1 overflow-y-auto" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }} onScroll={(e) => setCompactHead(e.currentTarget.scrollTop > 80)}>
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : stockItems.length === 0 ? (
          <div className="p-6">
            <EmptyState icon={UtensilsCrossed} title="No raw materials yet" description="Add ingredients (chicken, oil, masala…) or use Daily Buy to stock in and book the expense in one step" action={openAddItem} actionLabel="Add Item" actionIcon={Plus} />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                {[t('kstock.itemName'),t('kstock.category'),t('kstock.currentStock'),t('kstock.minStockLevel'),t('kstock.costPerUnit'),t('kstock.sellPrice'),t('kstock.health'),t('kstock.actions')].map((h, idx, arr) => (
                  <th key={h} className={`text-left px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 ${idx === arr.length - 1 ? 'right-0 z-30 shadow-[-8px_0_12px_-8px_rgba(0,0,0,0.12)]' : 'z-10'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filteredItems.map((item, idx) => (
                <tr key={item.id} data-row-idx={idx} onClick={() => setHighlightedIdx(idx)} className={`transition-colors group cursor-pointer ${idx === highlightedIdx ? ROW_BAND : 'hover:bg-gray-50'}`}>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${item.current_stock <= item.min_stock_level ? 'bg-red-500' : item.current_stock <= item.min_stock_level * 1.5 ? 'bg-orange-400' : 'bg-emerald-500'}`} />
                      <div className="text-sm font-semibold text-gray-900" title={item.display_name && item.display_name !== item.name ? `Excise: ${item.name}` : undefined}>{dn(item)}</div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.category}</td>
                  <td className="px-5 py-3.5">
                    <div onClick={(e) => openCellEdit(item, e)} title="Click to set or add stock"
                      className="cursor-pointer rounded-md -m-1 p-1 w-fit hover:bg-amber-50 hover:ring-1 hover:ring-amber-300 transition-colors">
                    <span className={`text-sm font-bold font-mono ${item.current_stock <= item.min_stock_level ? 'text-red-600' : item.current_stock <= item.min_stock_level * 1.5 ? 'text-orange-600' : 'text-gray-900'}`}>
                      {fmtQty(item.current_stock, item.unit)}
                    </span>
                    {item.purchase_unit && item.conversion_qty > 0 && (
                      <div className="text-[11px] font-bold text-gray-400 mt-0.5">1 {item.purchase_unit} = {item.conversion_qty} {item.unit}</div>
                    )}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{fmtQty(item.min_stock_level, item.unit)}</td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.cost_per_unit > 0 ? `${currency}${Number(item.cost_per_unit).toFixed(2)}` : '—'}</td>
                  <td className="px-5 py-3.5 text-sm font-semibold text-gray-900">{item.sale_price > 0 ? `${currency}${Number(item.sale_price).toFixed(2)}` : '—'}</td>
                  <td className="px-5 py-3.5"><HealthBadge item={item} t={t} /></td>
                  <td className={`px-5 py-3.5 sticky right-0 z-10 shadow-[-8px_0_12px_-8px_rgba(0,0,0,0.12)] ${idx === highlightedIdx ? 'bg-amber-200' : 'bg-white group-hover:bg-gray-50'}`}>
                    <div className="flex items-center gap-1">
                      <IconButton icon={History} tone="blue" onClick={() => openMovements(item)} title="Stock History" />
                      <IconButton icon={ArrowUpDown} tone="blue" onClick={() => setShowAdjust(item)} title="Adjust Stock" />
                      {item.menu_item_id && (
                        <IconButton icon={IndianRupee} tone="emerald" onClick={() => openPriceEdit(item)} title="Set menu price" />
                      )}
                      <IconButton icon={Edit2} tone="amber" onClick={() => openEdit(item)} title="Edit" />
                      <IconButton icon={Trash2} tone="red" onClick={() => setDeleteTarget(item)} title="Delete" />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Adjust Stock modal */}
      <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Adjust Stock — ${dn(showAdjust)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowAdjust(null)}>{t('kstock.cancel')}</Button><Button onClick={handleAdjust} disabled={saving}>{saving ? t('kstock.saving') : t('kstock.applyAdjustment')}</Button></>}
      >
        <div className="space-y-4">
          <div className="bg-gray-50 rounded-xl p-3 text-sm">
            {t('kstock.currentStock')}: <span className="font-bold">{fmtQty(showAdjust?.current_stock || 0, showAdjust?.unit)}</span>
          </div>
          <Select label="Movement Type" value={adjustForm.movement_type} onChange={e => setAdjustForm(f=>({...f,movement_type:e.target.value}))}>
            <option value="in">{t('kstock.stockIn')}</option>
            <option value="out">{t('kstock.stockOut')}</option>
            <option value="adjustment">{t('kstock.setExactCount')}</option>
          </Select>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Quantity ({showAdjust?.unit || 'units'})</label>
            <Input type="number" min="0" step="0.01" placeholder="0" value={adjustForm.quantity} onChange={e => setAdjustForm(f=>({...f,quantity:e.target.value}))} />
          </div>
          <Input label="Notes" placeholder="Reason for adjustment" value={adjustForm.notes} onChange={e => setAdjustForm(f=>({...f,notes:e.target.value}))} />
        </div>
      </Modal>

      <PinConfirmModal isOpen={!!deleteTarget} onClose={() => { setDeleteTarget(null); setPinErr('') }} onSubmit={handleDelete} busy={deleting} error={pinErr}
        title="Delete Kitchen Item" message={`Permanently delete "${dn(deleteTarget)}"? Owner PIN required.`} confirmLabel="Delete"
      />

      {/* Daily kitchen buy — stock in + expense out, one atomic step */}
      <Modal isOpen={buyOpen} onClose={() => setBuyOpen(false)} title={t('kstock.dailyKitchenBuy')} size="lg"
        footer={<>
          <Button variant="secondary" onClick={() => setBuyOpen(false)}>Cancel</Button>
          <Button onClick={handleBuyCommit} disabled={buyBusy || buyTotal <= 0}>
            {buyBusy ? t('kstock.saving') : `${t('kstock.buyBook')} ${buyTotal > 0 ? `${currency}${buyTotal.toFixed(0)}` : ''}`}
          </Button>
        </>}
      >
        <div className="space-y-4">
          <p className="text-xs text-gray-500">
            Market purchases — stocks the items in <b>and</b> books the expense in one step.
            Cash buys count against today's cash drawer automatically.
          </p>

          <div className="space-y-2">
            {buyLines.map((l, i) => {
              const it = stockItems.find(x => x.id === Number(l.inventory_item_id))
              const rate = it && Number(l.amount) > 0 && Number(l.quantity) > 0 ? Number(l.amount) / Number(l.quantity) : null
              const suggestAmt = it?.cost_per_unit > 0 && Number(l.quantity) > 0 ? (it.cost_per_unit * Number(l.quantity)).toFixed(0) : null
              return (
                <div key={i} className="grid grid-cols-[1fr_110px_120px_30px] gap-2 items-start">
                  <div>
                    <select
                      value={l.inventory_item_id}
                      onChange={e => pickBuyItem(i, e.target.value)}
                      className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg bg-white outline-none focus:border-emerald-500"
                    >
                      <option value="">— pick item —</option>
                      {stockItems.map(x => (
                        <option key={x.id} value={x.id}>{dn(x)} · {fmtQty(x.current_stock || 0, x.unit)} left</option>
                      ))}
                    </select>
                    {it && it.cost_per_unit > 0 && (
                      <div className="text-[10px] text-gray-400 pl-1 mt-0.5">last {currency}{Number(it.cost_per_unit).toFixed(2)}/{it.purchase_unit || it.unit || 'unit'}</div>
                    )}
                  </div>
                  <input
                    type="number" min="0" step="0.01"
                    placeholder={it ? `Qty ${it.unit || ''}` : 'Qty'}
                    value={l.quantity}
                    onChange={e => setBuyQty(i, e.target.value)}
                    className="px-2.5 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-emerald-500"
                  />
                  <div>
                    <input
                      type="number" min="0" step="0.01"
                      placeholder={suggestAmt ? `≈ ${currency}${suggestAmt}` : `Paid ${currency}`}
                      value={l.amount}
                      onChange={e => setBuyLine(i, { amount: e.target.value })}
                      className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-emerald-500"
                    />
                    {rate != null && (
                      <div className="text-[10px] text-gray-400 pl-1 mt-0.5">= {currency}{rate.toFixed(2)}/{it.unit || 'unit'}</div>
                    )}
                  </div>
                  <button
                    onClick={() => setBuyLines(list => list.length > 1 ? list.filter((_, j) => j !== i) : list)}
                    title="Remove line"
                    className={`mt-2 p-1 rounded-md ${buyLines.length > 1 ? 'text-gray-400 hover:text-red-500 hover:bg-red-50' : 'text-gray-200'}`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )
            })}
            <div className="flex items-center gap-4 pt-0.5">
              <button onClick={() => setBuyLines(list => [...list, emptyBuyLine()])}
                className="text-xs font-bold text-emerald-600 hover:text-emerald-700">+ Add line</button>
              <button onClick={openNewMat}
                className="text-xs font-bold text-gray-500 hover:text-gray-700"
                title="Create a new raw material — it lands straight in this buy">
                + New item
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Select label="Vendor (kitchen)" value={buyForm.supplier_id}
              onChange={e => {
                const sid = e.target.value
                setBuyForm(f => {
                  const s = suppliers.find(x => Number(x.id) === Number(sid))
                  // Vendor pick names the payee unless the operator already
                  // typed something other than the placeholder default.
                  const payee = s && (!f.payee.trim() || f.payee === 'Bazaar') ? s.name : f.payee
                  return { ...f, supplier_id: sid, payee }
                })
              }}>
              <option value="">— none (market buy) —</option>
              {kitchenVendors.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Input label="Paid to" placeholder="e.g. Bazaar / vendor name" value={buyForm.payee}
              onChange={e => setBuyForm(f => ({ ...f, payee: e.target.value }))} />
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Paid via</label>
              <div className="flex gap-1.5">
                {[['cash', 'Cash'], ['upi', 'UPI'], ['credit', 'Credit — pay later']].map(([k, l]) => (
                  <button key={k} onClick={() => setBuyForm(f => ({ ...f, payment_method: k }))}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-all ${buyForm.payment_method === k ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <Select label="Expense category" value={buyForm.category_id}
              onChange={e => setBuyForm(f => ({ ...f, category_id: e.target.value }))}>
              <option value="">Kitchen Provisions (default)</option>
              {expCats.filter(c => c.grp === 'kitchen').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              {expCats.some(c => c.grp !== 'kitchen') && (
                <optgroup label="Other">
                  {expCats.filter(c => c.grp !== 'kitchen').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </optgroup>
              )}
            </Select>
            <Input label="Date" type="date" value={buyForm.date}
              onChange={e => setBuyForm(f => ({ ...f, date: e.target.value }))} />
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between">
            <div className="text-xs font-semibold text-emerald-700">
              {validBuyLines.length} item{validBuyLines.length !== 1 ? 's' : ''} → stock in · expense {buyForm.payment_method === 'credit' ? 'pending' : 'paid'}
            </div>
            <div className="text-lg font-bold text-emerald-900 tabular-nums">{currency}{buyTotal.toFixed(2)}</div>
          </div>
        </div>
      </Modal>

      {/* Quick-add — compact new-material popup over the buy modal.
          Rendered after it in the DOM so it stacks on top. */}
      <Modal isOpen={newMatOpen} onClose={() => setNewMatOpen(false)} title="New raw material" size="sm" onEnter={saveNewMat}
        footer={<>
          <Button variant="secondary" onClick={() => setNewMatOpen(false)}>Cancel</Button>
          <Button onClick={saveNewMat} disabled={newMatBusy}>{newMatBusy ? 'Adding…' : 'Add & Pick'}</Button>
        </>}
      >
        <div className="space-y-3">
          <Input label="Item name *" placeholder="e.g., Chicken, Mustard oil" value={newMat.name}
            onChange={e => setNewMat(f => ({ ...f, name: e.target.value }))} />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Unit</label>
            <div className="flex gap-1.5 flex-wrap">
              {['Kg', 'Grams', 'Liters', 'Pieces', 'Packets', 'Boxes'].map(u => (
                <button key={u} onClick={() => setNewMat(f => ({ ...f, unit: u }))}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${newMat.unit === u ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                  {u}
                </button>
              ))}
            </div>
          </div>
          <Input label={`Rate — ₹ per ${newMat.unit || 'unit'} (optional)`} type="number" min="0" step="0.01" placeholder="Last/expected price — pre-fills Paid"
            value={newMat.rate} onChange={e => setNewMat(f => ({ ...f, rate: e.target.value }))} />
          {!newMatCatNew ? (
            <Select label="Category" value={catOptions.includes(newMat.category) ? newMat.category : ''}
              onChange={e => {
                if (e.target.value === '__new__') { setNewMatCatNew(true); setNewMat(f => ({ ...f, category: '' })); return }
                setNewMat(f => ({ ...f, category: e.target.value }))
              }}>
              <option value="">— Select category —</option>
              {categories.filter(c => c !== 'all').map(c => <option key={c} value={c}>{c}</option>)}
              <option value="__new__">+ New category…</option>
            </Select>
          ) : (
            <div>
              <Input label="Category — new" placeholder="Type the new category name" value={newMat.category}
                onChange={e => setNewMat(f => ({ ...f, category: e.target.value }))} />
              <button type="button" onClick={() => setNewMatCatNew(false)}
                className="mt-1 text-[11px] font-semibold text-amber-600 hover:text-amber-700">← pick from existing</button>
            </div>
          )}
          <p className="text-[11px] text-gray-400">Lands straight into your buy line — add packs, min level etc. later from Edit.</p>
        </div>
      </Modal>

      {/* Add/Edit modal — rendered AFTER the Daily Buy modal so "+ New item"
          inside the buy flow stacks on top of it (same z-index, DOM order wins). */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditItem(null) }} title={editItem ? t('kstock.editKitchenItem') : t('kstock.addKitchenItem')} size="lg" onEnter={handleSave}
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null) }}>{t('kstock.cancel')}</Button><Button onClick={handleSave} loading={saving}>{editItem ? t('kstock.save') : t('kstock.addItem')}</Button></>}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2"><Input label="Item Name *" placeholder="e.g., Tomatoes" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
          <div className="col-span-2"><Input label="Short Name — shown on screens" placeholder="Optional · leave blank to use the item name" value={form.display_name || ''} onChange={e => setForm(f=>({...f,display_name:e.target.value}))} /></div>
          <div>
            {!catNewMode ? (
              <Select label="Category" value={catOptions.includes(form.category) ? form.category : ''}
                onChange={e => {
                  if (e.target.value === '__new__') { setCatNewMode(true); setForm(f => ({ ...f, category: '' })); return }
                  setForm(f => ({ ...f, category: e.target.value }))
                }}>
                <option value="">— Select category —</option>
                {catOptions.map(c => <option key={c} value={c}>{c}</option>)}
                <option value="__new__">+ New category…</option>
              </Select>
            ) : (
              <div>
                <Input label="Category — new" placeholder="Type the new category name" value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} />
                <button type="button" onClick={() => setCatNewMode(false)}
                  className="mt-1 text-[11px] font-semibold text-amber-600 hover:text-amber-700">← pick from existing</button>
              </div>
            )}
          </div>
          {/* Pinned vendor — same preferred_supplier_id the bar stock form
              writes; the Daily Buy / purchase list groups by it. */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Supplier — usual vendor</label>
            <select value={form.preferred_supplier_id ?? ''}
              onChange={e => setForm(f => ({ ...f, preferred_supplier_id: e.target.value === '' ? '' : Number(e.target.value) }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 bg-white">
              <option value="">— none (uses last purchase) —</option>
              {kitchenVendors.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              {form.preferred_supplier_id !== '' && form.preferred_supplier_id != null
                && !kitchenVendors.some(s => Number(s.id) === Number(form.preferred_supplier_id)) && (
                <option value={form.preferred_supplier_id}>
                  {suppliers.find(s => Number(s.id) === Number(form.preferred_supplier_id))?.name || `Supplier #${form.preferred_supplier_id}`}
                </option>
              )}
            </select>
          </div>
          <div>
            <Input label="Opening Stock" type="number" min="0" placeholder="0" value={form.current_stock} onChange={e => setForm(f=>({...f,current_stock:e.target.value}))} />
            {!editItem && (
              <button type="button" onClick={() => { setShowAdd(false); setShowOpening(true) }}
                className="mt-1 text-[11px] font-semibold text-violet-600 hover:text-violet-800">
                <ClipboardPaste className="w-3 h-3 inline mr-0.5 -mt-0.5" />Load items — bulk paste from your stock list
              </button>
            )}
          </div>
          <Input label="Min Stock Level" type="number" min="0" placeholder="0" value={form.min_stock_level} onChange={e => setForm(f=>({...f,min_stock_level:e.target.value}))} />
          <div className="col-span-2">
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Unit *</label>
            <div className="flex gap-2 mb-2 flex-wrap">
              {['Kg','Grams','Liters','Pieces','gm','ml','pcs','Packets','Boxes'].map(unit => (
                <button key={unit} onClick={() => setForm(f=>({...f,unit}))} 
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${form.unit === unit ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                  {unit}
                </button>
              ))}
            </div>
            <Input placeholder="Or enter custom unit" value={form.unit} onChange={e => setForm(f=>({...f,unit:e.target.value}))} />
          </div>
          <div className="col-span-2">
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Comes in packs? — optional</label>
            <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <input type="text" placeholder="Pack name (Packet / Box / Crate)" value={form.purchase_unit} onChange={e => setForm(f=>({...f,purchase_unit:e.target.value}))} className="flex-1 min-w-0 bg-transparent text-sm outline-none" />
              <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">1 {form.purchase_unit || 'pack'} =</span>
              <input type="number" min="0" step="0.01" placeholder="qty" value={form.conversion_qty} onChange={e => setForm(f=>({...f,conversion_qty:e.target.value}))} className="w-20 bg-white border border-gray-200 rounded-md px-2 py-1 text-sm outline-none" />
              <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">{form.unit}</span>
            </div>
            <p className="text-[11px] text-gray-400 mt-1">Recipes and purchases can then use the pack name — stock still counts in {form.unit}.</p>
          </div>
          <Input label="Cost per Unit" type="number" min="0" step="0.01" placeholder="0.00" value={form.cost_per_unit} onChange={e => setForm(f=>({...f,cost_per_unit:e.target.value}))} />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-700">Liquor Item</label>
            <label className="flex items-center gap-2 cursor-pointer mt-1">
              <input type="checkbox" checked={form.is_liquor} disabled className="w-4 h-4 accent-emerald-500" />
              <span className="text-sm text-gray-700">This is a kitchen item (locked)</span>
            </label>
          </div>
        </div>
      </Modal>

      <OpeningStockImport isOpen={showOpening} onClose={() => setShowOpening(false)} scope="kitchen" items={stockItems} onApplied={() => load()} />
      <KitchenOrderModal isOpen={orderOpen} onClose={() => setOrderOpen(false)} items={stockItems} dn={dn} user={user} onChanged={() => load()} />
      <ZeroStockModal
        isOpen={showZeroScope}
        onClose={() => setShowZeroScope(false)}
        items={stockItems}
        catList={categories.filter(c => c !== 'all')}
        scopeLabel="kitchen"
        onConfirm={(target, scopeText, count) => {
          setZeroSel({ target, scopeText, count })
          setShowZeroScope(false)
          setShowZeroConfirm(true)
        }}
      />
      {/* Menu price — rewrite the item's real linked menu rows so stock,
          menu and POS always read the same number. */}
      <PriceRewriteModal
        isOpen={!!priceEdit}
        onClose={() => setPriceEdit(null)}
        title={priceEdit?.item ? `Menu Price — ${dn(priceEdit.item)}` : 'Menu Prices — Kitchen'}
        rows={priceEdit?.rows || []}
        priced={priceEdit?.priced}
        busy={priceBusy}
        onSave={applyPriceEdit}
      />

      <PinConfirmModal isOpen={showZeroConfirm} onClose={() => { setShowZeroConfirm(false); setZeroSel(null); setPinErr('') }} onSubmit={handleZeroAll} busy={zeroing} error={pinErr}
        title={`Zero ${zeroSel?.scopeText || 'Kitchen Stock'}`} message={`Set stock to 0 for ${zeroSel?.scopeText || 'every kitchen item'} (${zeroSel?.count ?? 0} item${(zeroSel?.count ?? 0) !== 1 ? 's' : ''})? Sales history is kept — only stock levels reset. This cannot be undone. Owner PIN required.`} confirmLabel="Zero Stock"
      />

      {/* Stock movement history modal — same audit view as Bar Stock */}
      {showMovements && (
        <Modal
          isOpen={!!showMovements}
          onClose={() => setShowMovements(null)}
          title={`Stock History — ${dn(showMovements)}`}
          size="xl"
        >
          {movementsLoading ? (
            <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" /></div>
          ) : movements.length === 0 ? (
            <div className="text-center text-gray-400 text-sm py-8">No stock movements recorded</div>
          ) : (
            <>
            <div className="flex justify-end mb-2">
              <ExportMenu doc={movementsDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            </div>
            <div className="max-h-[7] overflow-y-auto divide-y divide-gray-100">
              {movements.map((m, i) => (
                <div key={m.id || i} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-bold text-gray-800 capitalize">{(m.movement_type || m.type || '').replace(/_/g, ' ')}</span>
                    {m.reason && <span className="ml-1 text-[10px] font-extrabold border rounded px-1 py-0.5 bg-gray-100 text-gray-600 border-gray-200">{String(m.reason).replace(/_/g, ' ')}</span>}
                    {m.notes && <span className="text-gray-400 ml-2">{m.notes}</span>}
                    <div className="text-[11px] text-gray-400">{m.created_at ? String(m.created_at).slice(0, 16) : ''}{m.created_by_name ? ` · ${m.created_by_name}` : ''}</div>
                  </div>
                  <span className={`font-bold ${['in','return_to_store','purchase'].includes(m.movement_type) ? 'text-emerald-600' : 'text-red-500'}`}>
                    {['in','return_to_store','purchase'].includes(m.movement_type) ? '+' : '−'}{Math.abs(Number(m.quantity) || 0)}
                  </span>
                </div>
              ))}
            </div>
            </>
          )}
        </Modal>
      )}

      {/* Recipe coverage — dishes with no BOM sell free of stock. */}
      <Modal isOpen={showCoverage} onClose={() => setShowCoverage(false)} title={`Dishes with no recipe — ${unmappedDishes.length}`} size="lg">
        <p className="text-xs text-gray-500 mb-3">
          These menu items sell but consume <b>no stock</b> — the silent leak that
          pushes ingredient counts wrong. Map a recipe on the Recipes screen.
        </p>
        <div className="max-h-[6] overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg">
          {unmappedDishes.map(m => (
            <div key={m.id} className="flex items-center justify-between px-3 py-2 text-xs">
              <div>
                <span className="font-bold text-gray-800">{m.name}</span>
                <span className="ml-2 text-gray-400">{m.category || '—'}</span>
              </div>
              <span className="font-extrabold text-amber-600">{currency}{Number(m.price || 0).toFixed(0)}</span>
            </div>
          ))}
          {!unmappedDishes.length && <div className="px-3 py-6 text-center text-xs text-gray-400">Every available dish has a recipe — nothing leaks.</div>}
        </div>
        <div className="flex justify-end mt-3">
          <Button variant="secondary" onClick={() => { setShowCoverage(false); navigate('/recipes') }}>Open Recipes</Button>
        </div>
      </Modal>

      {/* Rebuy list — below-min items, prefilled into Daily Buy. */}
      <Modal isOpen={showRebuy} onClose={() => setShowRebuy(false)} title={`Rebuy list — ${rebuyItems.length} below min`} size="lg"
        footer={<>
          <Button variant="secondary" onClick={() => setShowRebuy(false)}>Cancel</Button>
          <Button onClick={() => {
            const lines = rebuyItems.map(i => {
              const gap = Math.max(1, Number(i.min_stock_level) - (Number(i.current_stock) || 0))
              return {
                inventory_item_id: String(i.id),
                quantity: String(Math.ceil(gap * 100) / 100),
                amount: i.cost_per_unit > 0 ? String(Math.round(gap * perStockRate(i) * 100) / 100) : '',
              }
            }).concat([emptyBuyLine()])
            setShowRebuy(false)
            openBuy()           // resets buyLines internally — prefill after it
            setBuyLines(lines)
          }}>Send to Daily Buy</Button>
        </>}
      >
        <p className="text-xs text-gray-500 mb-3">Suggested qty = gap to min level. Sending fills the Daily Buy lines — adjust amounts before booking.</p>
        <div className="max-h-[6] overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg">
          {rebuyItems.map(i => {
            const gap = Math.max(0, (Number(i.min_stock_level) || 0) - (Number(i.current_stock) || 0))
            return (
              <div key={i.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                <span className="font-bold text-gray-800 flex-1 truncate">{dn(i)}</span>
                <span className={`font-bold ${i.current_stock < 0 ? 'text-red-600' : 'text-orange-600'}`}>{fmtQty(i.current_stock, i.unit)}</span>
                <span className="text-gray-400">min {fmtQty(i.min_stock_level, i.unit)}</span>
                <span className="font-extrabold text-emerald-700">+{fmtQty(gap, i.unit)}</span>
              </div>
            )
          })}
          {!rebuyItems.length && <div className="px-3 py-6 text-center text-xs text-gray-400">Nothing below min level.</div>}
        </div>
      </Modal>

      {/* Inline cell editor — click the Stock number */}
      {cellEdit && (
        <StockCellEdit
          anchor={cellEdit.anchor}
          anchorEl={cellEdit.anchorEl}
          title={dn(cellEdit.item)}
          fieldLabel="Stock"
          currentText={fmtQty(cellEdit.item.current_stock || 0, cellEdit.item.unit)}
          initialQty={Number(cellEdit.item.current_stock) || 0}
          unit={cellEdit.item.unit}
          poolEnabled={false}
          onApply={applyCellEdit}
          onClose={() => setCellEdit(null)}
        />
      )}
    </div>
  )
}
