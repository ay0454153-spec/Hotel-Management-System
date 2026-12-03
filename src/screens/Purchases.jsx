import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useLocation, useNavigate } from 'react-router-dom'
import { ShoppingCart, Plus, CheckCircle, Eye, Upload, FileUp, Search, History, Truck } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input } from '../components/shared/Input'
import { StatusBadge } from '../components/shared/Badge'
import { PurchaseHeader } from '../components/purchases/PurchaseHeader'
import { OpeningStockImport } from '../components/stock/OpeningStockImport'
import { PurchaseItemEntry } from '../components/purchases/PurchaseItemEntry'
import { PurchaseItemsGrid } from '../components/purchases/PurchaseItemsGrid'
import { PurchaseSummary } from '../components/purchases/PurchaseSummary'
import { PurchaseActionBar } from '../components/purchases/PurchaseActionBar'
import { PasteBillLines } from '../components/purchases/PasteBillLines'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { format } from 'date-fns'

// PURCHASE ENTRY WORKSTATION — single-screen, keyboard-first bill entry.
// Frontend redesign only: every action below calls the SAME preload/IPC
// surface as before (purchases.*, importData.*, inventory.getAll,
// menu.getItems). Stock posting still happens exclusively through
// purchases:create(status='confirmed') / purchases:updateStatus →
// PurchaseService.confirmPurchase → StockService.addToStore.
export function Purchases() {
  const toast = useToast()
  const t = useT()
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const [purchases, setPurchases] = useState([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [lastRates, setLastRates] = useState({})
  const [suppliers, setSuppliers] = useState([])
  const [inventoryItems, setInventoryItems] = useState([])
  const [menuItems, setMenuItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [showBills, setShowBills] = useState(false)
  const [showSupplier, setShowSupplier] = useState(false)
  const [editSupplier, setEditSupplier] = useState(null)
  const [showTpConfirm, setShowTpConfirm] = useState(false)
  const [supplierForm, setSupplierForm] = useState({ name: '', phone: '', email: '', address: '', gstin: '' })
  const today = format(new Date(), 'yyyy-MM-dd')
  const emptyForm = { supplier_id: '', invoice_number: '', tp_number: '', tp_date: today, invoice_date: today, notes: '', status: 'draft',
    excise_exempt: false,
    manual_tp_no: '', received_date: '', inward_no: '', inward_date: '',
    paid_amount: '', discount_amount: '', tcs_percent: '', extra_charges: '', round_off: '',
    transporter_name: '', transporter_address: '', transporter_route: '', vehicle_no: '',
    driver_name: '', driver_mobile: '', driver_license: '', transporter_city: '' }
  const [form, setForm] = useState(emptyForm)
  const [tpConfirmForm, setTpConfirmForm] = useState({ purchase_id: null, tp_number: '', tp_date: today })
  const [tpEditForm, setTpEditForm] = useState(null) // { purchase_id, tp_number, tp_date }
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [actionLoading, setActionLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [posting, setPosting] = useState(false)
  // Committed purchase lines — added via the item composer, edited via the grid.
  const [lines, setLines] = useState([])
  // Item composer state — Type (Liquor/Kitchen) → product typeahead → qty/price.
  const emptyEntry = { inventory_item_id: '', item_name: '', quantity: '1', unit: '', qty_unit: 'btl', rate: '', total_price: '', tax_percent: '0', tp_no: '', qty_cases: '', case_size: '', batch_no: '', mfg_month: '', mrp: '', menu_price: '' }
  const [entry, setEntry] = useState(emptyEntry)
  const [entryType, setEntryType] = useState('bar')
  const [showOpening, setShowOpening] = useState(false)
  const [headerLocked, setHeaderLocked] = useState(false)
  const [dupPending, setDupPending] = useState(false)
  const [fromSuppliers, setFromSuppliers] = useState(false) // deep-linked from /suppliers → show ← Back
  // View mode — an existing purchase loaded read-only into the workstation.
  const [viewing, setViewing] = useState(null)
  // Generic "unsaved items" guard for New Bill / Close / open-existing.
  const [confirmNav, setConfirmNav] = useState(null) // { message, run }
  // Soft warning — entered TP suffix-matches an existing purchase's TP for
  // the same supplier (partial TP entry). Confirm to save anyway.
  const [tpWarn, setTpWarn] = useState(null) // { message, run }
  // Paper-invoice total for the cross-check in Summary — display-only, never
  // sent to the backend (no column exists for it).
  const [invoiceTotal, setInvoiceTotal] = useState('')
  // Edit mode — a draft loaded from Purchase History for full editing.
  // Saves via purchases:update instead of purchases:create.
  const [editingId, setEditingId] = useState(null)
  // Paste Lines modal — bulk line entry from Excel paste.
  const [showPaste, setShowPaste] = useState(false)

  const headerRef = useRef(null)
  const entryRef = useRef(null)

  // TP import — staged preview -> reconcile -> commit as draft purchase(s).
  const [tpPreview, setTpPreview] = useState(null)
  const [tpLoading, setTpLoading] = useState(false)
  const [tpCommitting, setTpCommitting] = useState(false)
  const [tpDuplicates, setTpDuplicates] = useState([])
  // Import-result handoff — what commitTP just created, enriched with
  // supplier/lines from the still-in-memory preview so drafts can be
  // reviewed & posted straight from here (the old flow ended at a toast).
  const [tpResult, setTpResult] = useState(null)
  // Match dialog: { type: 'item'|'supplier', pi, li? } — li null for supplier.
  const [tpMatchDialog, setTpMatchDialog] = useState(null)
  const [tpMatchSearch, setTpMatchSearch] = useState('')

  // Per-line effective resolution from preview status + operator decisions.
  // null = unresolved (blocks commit).
  const tpLineResolution = (l) => {
    if (l._skip) return 'skip'
    // qty<=0 can never become a confirmable purchase line — skip-only.
    if (!(Number(l.quantity) > 0)) return null
    if (l._match) return 'match'
    if (l._decision === 'accept') return 'match'
    if (l._decision === 'create') return 'create'
    if (l.status === 'matched') return 'match'
    if (l.status === 'new') return 'create'
    return null // missing_data | ambiguous | size_mismatch
  }

  const tpUnresolved = tpPreview
    ? tpPreview.purchases.reduce((s, p) => s + (p._skip || p.duplicate ? 0 : p.lines.filter(l => !tpLineResolution(l)).length), 0)
    : 0

  const tpSkippedLines = tpPreview
    ? tpPreview.purchases.reduce((s, p) => s + p.lines.filter(l => l._skip).length, 0)
    : 0

  const updateTpLine = (pi, li, patch) => setTpPreview(prev => ({
    ...prev,
    purchases: prev.purchases.map((p, i) => i !== pi ? p : {
      ...p, lines: p.lines.map((l, j) => j !== li ? l : { ...l, ...patch }),
    }),
  }))

  const updateTpPurchase = (pi, patch) => setTpPreview(prev => ({
    ...prev,
    purchases: prev.purchases.map((p, i) => i !== pi ? p : { ...p, ...patch }),
  }))

  const handleImportTP = async () => {
    const pick = await window.api.importData.pickFile('tp')
    if (!pick.success) return
    setTpLoading(true)
    try {
      const res = await window.api.importData.previewTP(pick.filePath)
      if (!res.success) { toast.error(res.error || 'TP parse failed'); return }
      setTpPreview(res)
    } catch (e) { toast.error(e.message) } finally { setTpLoading(false) }
  }

  const handleCommitTP = async () => {
    if (!tpPreview || tpUnresolved > 0) return
    setTpCommitting(true)
    try {
      const res = await window.api.importData.commitTP({
        purchases: tpPreview.purchases.map(p => ({
          ...p,
          skip: p._skip || p.duplicate ? true : undefined,
          supplier_id: p._supplier?.id || p.supplier_match?.id || null,
          create_supplier: !p._supplier && !p.supplier_match && !p._skip && !p.duplicate,
          created_by: user?.id || null,
          lines: p.lines.map(l => {
            const res2 = tpLineResolution(l)
            return {
              ...l,
              skip: res2 === 'skip' || undefined,
              inventory_item_id: res2 === 'match' ? (l._match?.id || l.match?.id || null) : null,
              create_new: res2 === 'create',
              // Explicit: a create resolution carries no stale preview match.
              // (Backend ignores match when create_new regardless — defense in depth.)
              match: res2 === 'create' ? null : l.match,
            }
          }),
        })),
      })
      if (!res.success) { toast.error(res.error || 'TP import failed'); return }
      if (res.duplicates && res.duplicates.length > 0) {
        setTpDuplicates(res.duplicates)
      }
      // Handoff: enrich created ids ({purchase_id, auto_tp_no, lines}) with
      // the preview rows still in state — supplier name + est value at MRP.
      const byTp = new Map((tpPreview.purchases || []).map(p => [String(p.auto_tp_no || ''), p]))
      const createdRows = (res.created || []).map(c => {
        const src = byTp.get(String(c.auto_tp_no || ''))
        return {
          ...c,
          supplier_name: src?._supplier?.name || src?.supplier_match?.name || src?.party_name || '',
          est_value: (src?.lines || []).reduce((s, l) => l._skip ? s : s + (Number(l.mrp) || 0) * (Number(l.quantity) || 0), 0),
        }
      })
      setTpPreview(null)
      if (createdRows.length === 1) {
        // Single draft — skip the picker, land it open in the workstation
        // for immediate review. await load() so items/suppliers are fresh.
        await load()
        toast.success(`Draft ${createdRows[0].auto_tp_no || ''} imported — review & confirm`)
        await openDraftById(createdRows[0].purchase_id)
      } else {
        // Multi-TP file or all-skipped — the result modal lists each outcome.
        setTpResult({ created: createdRows, skipped: res.skipped || [] })
        load()
      }
    } catch (e) { toast.error(e.message) } finally { setTpCommitting(false) }
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [p, s, inv, lr, mi] = await Promise.all([
        window.api.purchases.getAll(),
        window.api.purchases.getSuppliers(),
        window.api.inventory.getAll(),
        window.api.purchases.lastRates(),
        window.api.menu.getItems(),
      ])
      // Gated reads return { success:false, ... } on deny — never store them
      // as data; filter/map would crash on a non-array envelope.
      const denied = [p, s, inv, lr, mi].find(r => r && r.success === false)
      if (denied) toast.error(denied.error || 'Insufficient permission for this action')
      setPurchases(Array.isArray(p) ? p : [])
      setSuppliers(Array.isArray(s) ? s : [])
      setInventoryItems((Array.isArray(inv) ? inv : []).filter(i => !i.is_parent_brand))
      setLastRates(lr && lr.success !== false ? lr : {})
      setMenuItems(Array.isArray(mi) ? mi : [])
    } catch (e) {
      // Surface the failure — never leave the spinner stuck or present
      // stale state as a fresh load.
      toast.error(e?.message || 'Failed to load purchases')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [])

  // Purchase/stock writes broadcast service-changed — a chalan posted on
  // another screen/PC lands here instantly instead of waiting for a remount.
  useServiceChanged(load)

  // Deep-links — Purchase History: editId loads a draft for full editing,
  // viewId opens read-only view mode. Suppliers: supplierId pre-picks the
  // vendor on a fresh bill, from=/suppliers shows a Back button.
  useEffect(() => {
    const { editId, viewId, supplierId, from } = location.state || {}
    if (!editId && !viewId && !supplierId && !from) return
    navigate(location.pathname, { replace: true, state: {} })
    if (from === '/suppliers') setFromSuppliers(true)
    if (editId) loadForEdit(editId)
    else if (viewId) window.api.purchases.getById(viewId).then(full => full && setViewing(full))
    // Suppliers screen: "New Purchase" lands here with the vendor pre-picked.
    if (supplierId) { setForm(f => ({ ...f, supplier_id: supplierId })); setHeaderLocked(true) }
  }, [location.state])

  // Menu price lookup — menu_items.price by inventory_item_id, with a
  // case-insensitive NAME fallback for menu items that exist but were never
  // linked to a stock item (created in the Menu screen / imported). Without
  // the fallback the grid showed "+ ADD" for items that already had a price.
  // The maps carry the menu item's id so edits save straight back.
  const { menuByInv, menuByName } = useMemo(() => {
    const byInv = {}, byName = {}
    for (const mi of menuItems) {
      if (mi.inventory_item_id != null && byInv[mi.inventory_item_id] == null) byInv[mi.inventory_item_id] = { id: mi.id, price: mi.price }
      const k = (mi.name || '').trim().toLowerCase()
      if (k && byName[k] == null) byName[k] = { id: mi.id, price: mi.price }
    }
    return { menuByInv: byInv, menuByName: byName }
  }, [menuItems])
  const menuLinkFor = useCallback((invId, name) =>
    menuByInv[invId] ?? menuByName[(name || '').trim().toLowerCase()] ?? null, [menuByInv, menuByName])
  const menuPriceFor = useCallback((item) => menuLinkFor(item?.id, item?.name)?.price ?? null, [menuLinkFor])

  // Items for the composer derive from inventory_items.is_liquor — never names.
  const typeFilteredItems = inventoryItems.filter(i => entryType === 'bar' ? !!i.is_liquor : !i.is_liquor)

  // Recent-items quick-pick — items with purchase history (lastRates keys),
  // resolved against the current type filter. Shown as one-click chips when
  // the product search is empty.
  const recentItems = Object.keys(lastRates)
    .map(id => typeFilteredItems.find(i => String(i.id) === id))
    .filter(Boolean)
    .slice(0, 8)

  const onEntryChange = (key, val) => {
    setDupPending(false)
    setEntry(prev => ({ ...prev, [key]: val }))
  }

  const onTypeChange = (type) => {
    setEntryType(type)
    setDupPending(false)
    setEntry({ ...emptyEntry, unit: type === 'bar' ? t('inventory.unitBottles') : 'units' })
  }

  const addLine = () => {
    const item = inventoryItems.find(i => i.id === parseInt(entry.inventory_item_id))
    if (!item && !entry.item_name.trim()) { toast.error('Select an item or type a custom item name'); return }
    if (!(parseFloat(entry.quantity) > 0)) { toast.error('Enter a valid quantity'); return }
    if (entry.rate === '' || !(parseFloat(entry.rate) >= 0)) { toast.error('Enter a valid total price or rate'); return }
    // Duplicate guard — same inventory item already on the bill: warn once,
    // require a deliberate second Enter/click. Lines are never merged.
    if (item && !dupPending && lines.some(l => String(l.inventory_item_id) === String(item.id))) {
      setDupPending(true)
      return
    }
    // Case-mode conversion — when the operator entered in CASES, the Qty box
    // counted cases and Rate was per case. Stock posts in stock units, so:
    //   quantity_stock = qty_cases × case_size
    //   rate_stock     = rate_case ÷ case_size
    // Line total q·r is invariant under the conversion. qty_cases/case_size
    // are committed on the line so the grid + history keep the case view.
    const cs = parseFloat(entry.case_size) || 0
    const caseMode = entry.qty_unit === 'case' && cs > 0 && item
    const qIn = parseFloat(entry.quantity) || 0
    const rIn = parseFloat(entry.rate) || 0
    const tx = parseFloat(entry.tax_percent) || 0
    const q = caseMode ? qIn * cs : qIn
    const r = caseMode ? rIn / cs : rIn
    // _custom is composer UI state — never belongs on a committed line.
    const { _custom, ...lineEntry } = entry
    setLines(prev => [...prev, {
      ...lineEntry,
      quantity: String(q),
      rate: String(Math.round(r * 100) / 100),
      total_price: q > 0 ? (q * r).toFixed(2) : lineEntry.total_price,
      qty_cases: caseMode ? String(qIn) : (lineEntry.qty_cases || ''),
      // TP auto-fill: a blank line TP inherits the bill-header TP so the
      // operator doesn't retype it on every liquor line. Still editable.
      tp_no: entry.tp_no || form.tp_number || '',
      // Full inventory name on purchase lines — the short POS display_name
      // alias hides brand+size the operator verifies against the invoice.
      item_name: item ? ((item.name || '').trim() || item.display_name) : entry.item_name.trim(),
      // Linked lines always carry the item's stock unit — quantity posts
      // raw into store_stock, so the label must match the stored qty basis.
      unit: item ? (item.unit || 'units') : (lineEntry.unit || 'units'),
      stock_type: entryType,
      category: item ? (item.category || 'General') : '—',
      size_label: item?.is_liquor && item?.bottle_size_ml ? `${item.bottle_size_ml} ml` : '',
      scm_item_code: item?.scm_item_code || '',
      menu_price: item ? (menuLinkFor(item.id, item.name)?.price ?? item.mrp ?? '') : (entry.menu_price || ''),
      total_amount: q * r * (1 + tx / 100),
    }])
    // Keep Type + case size for fast repeat entry; clear the rest, refocus search.
    setEntry({ ...emptyEntry, unit: entryType === 'bar' ? t('inventory.unitBottles') : 'units', case_size: entry.case_size, qty_unit: entry.qty_unit || 'btl' })
    setDupPending(false)
    setTimeout(() => entryRef.current?.focusSearch(), 0)
  }

  // Duplicate a committed line — inserts a copy right after it so repeat items
  // (e.g. another case of the same whisky) need only a qty edit.
  const duplicateLine = (i) => setLines(prev => [
    ...prev.slice(0, i + 1),
    { ...prev[i] },
    ...prev.slice(i + 1),
  ])
  // Inline line update (Qty / rate / TP from the grid). Recomputes the
  // tax-inclusive total_amount exactly as addLine does - no logic change.
  const updateLine = (i, patch) => setLines(prev => prev.map((l, j) => {
    if (j !== i) return l
    const merged = { ...l, ...patch }
    const q = parseFloat(merged.quantity) || 0
    const r = parseFloat(merged.rate) || 0
    const tx = parseFloat(merged.tax_percent) || 0
    return { ...merged, total_amount: q * r * (1 + tx / 100) }
  }))

  const clearAllLines = () => {
    if (lines.length === 0) return
    setConfirmNav({
      message: `Clear all ${lines.length} item${lines.length !== 1 ? 's' : ''} from this bill?`,
      run: () => setLines([]),
    })
  }
  const removeLine = (i) => setLines(prev => prev.filter((_, j) => j !== i))

  // Paste Lines — modal emits normalized rows; each becomes a committed line
  // with the same enrichment addLine does (stock_type from the item's own
  // is_liquor, TP inherits the bill header, total_amount = qty·rate·(1+tax)).
  const applyPastedLines = (pasted) => {
    setLines(prev => [...prev, ...pasted.map(p => {
      const item = p.item
      const q = Number(p.quantity) || 0
      const r = Number(p.rate) || 0
      const tx = Number(p.tax_percent) || 0
      return {
        ...emptyEntry,
        inventory_item_id: item ? String(item.id) : '',
        item_name: p.item_name,
        quantity: String(q),
        ordered_qty: p.ordered_qty ?? q,
        unit: item?.unit || 'units',
        rate: String(r),
        total_price: (q * r).toFixed(2),
        tax_percent: String(tx),
        tp_no: p.tp_no || form.tp_number || '',
        case_size: item?.case_size || item?.conversion_qty || '',
        mrp: p.mrp != null ? String(p.mrp) : '',
        stock_type: item?.is_liquor ? 'bar' : 'kitchen',
        category: item ? (item.category || 'General') : '—',
        size_label: item?.is_liquor && item?.bottle_size_ml ? `${item.bottle_size_ml} ml` : '',
        scm_item_code: item?.scm_item_code || '',
        menu_price: item ? (menuLinkFor(item.id, item.name)?.price ?? item.mrp ?? '') : '',
        total_amount: q * r * (1 + tx / 100),
      }
    })])
    toast.success(`${pasted.length} line${pasted.length !== 1 ? 's' : ''} added — review the grid, then Save/Post`)
    setTimeout(() => entryRef.current?.focusSearch(), 0)
  }

  // Menu price edit from the grid — writes to the ITEM, not the bill line.
  // Linked menu item → menu:setPrice; none → menu:addItem creates a sellable
  // menu item bound to this stock item. Saves immediately, draft-independent.
  const handleMenuPriceSave = async (idx, value) => {
    const line = lines[idx]
    if (!line?.inventory_item_id) return
    const price = parseFloat(value)
    if (!Number.isFinite(price) || price < 0) { toast.error('Enter a valid menu price'); return }
    const link = menuLinkFor(line.inventory_item_id, line.item_name)
    if (link?.id) {
      const res = await window.api.menu.setPrice(link.id, price)
      if (!res?.success) { toast.error(res?.error || 'Could not save menu price'); return }
      setMenuItems(mi => mi.map(m => m.id === link.id ? { ...m, price } : m))
      toast.success(`Menu price → ${currency}${price} · updates the item, not this bill`)
    } else {
      const res = await window.api.menu.addItem({ name: line.item_name, price, inventory_item_id: line.inventory_item_id, is_available: true })
      if (!res?.success) { toast.error(res?.error || 'Could not create menu item'); return }
      setMenuItems(mi => [...mi, { id: res.id, name: line.item_name, price, inventory_item_id: line.inventory_item_id, is_available: 1 }])
      toast.success(`Menu item created — ${currency}${price} · updates the item, not this bill`)
    }
    updateLine(idx, { menu_price: price })
  }

  // TP is required only when at least one committed line resolves to a liquor
  // inventory item (is_liquor=1). Custom/unlinked lines are never liquor.
  const hasLiquorLines = lines.some(l => {
    const it = inventoryItems.find(i => i.id === parseInt(l.inventory_item_id))
    return !!it?.is_liquor
  })

  const subtotal = lines.reduce((s, l) => s + (l.total_amount || 0), 0)
  const taxAmount = lines.reduce((s, l) => s + (parseFloat(l.quantity) || 0) * (parseFloat(l.rate) || 0) * (parseFloat(l.tax_percent) || 0) / 100, 0)

  // Source detection — TP-imported drafts carry notes='TP import <tp>' written
  // by import:commitTP; direct purchases carry excise_exempt. No new column.
  const purchaseSource = (p) => {
    if (p.excise_exempt) return 'direct'
    if (String(p.notes || '').startsWith('TP import')) return 'tp'
    return 'manual'
  }

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase()
    return purchases.filter(p => {
      if (q && !`${p.invoice_number || ''} ${p.tp_number || ''} ${p.supplier_name || ''}`.toLowerCase().includes(q)) return false
      if (statusFilter !== 'all' && p.status !== statusFilter) return false
      if (supplierFilter && String(p.supplier_id) !== supplierFilter) return false
      if (dateFrom && (p.invoice_date || '') < dateFrom) return false
      if (dateTo && (p.invoice_date || '') > dateTo) return false
      return true
    })
  }, [purchases, search, statusFilter, supplierFilter, dateFrom, dateTo])

  const resetEntryState = () => {
    setLines([])
    setEntry({ ...emptyEntry, unit: t('inventory.unitBottles') })
    setEntryType('bar')
    setDupPending(false)
    setHeaderLocked(false)
    setInvoiceTotal('')
    setEditingId(null)
  }

  // Load a DRAFT purchase back into the workstation for full editing — header
  // fields + every line. Saving then goes through purchases:update.
  const loadForEdit = async (id) => {
    const full = await window.api.purchases.getById(id)
    if (!full) { toast.error('Purchase not found'); return }
    if (full.status !== 'draft') { toast.error('Only draft purchases can be edited'); return }
    resetEntryState()
    setForm({
      ...emptyForm,
      supplier_id: full.supplier_id || '',
      invoice_number: full.invoice_number || '',
      tp_number: full.tp_number || '',
      tp_date: full.tp_date || today,
      invoice_date: full.invoice_date || today,
      notes: full.notes || '',
      excise_exempt: !!full.excise_exempt,
      manual_tp_no: full.manual_tp_no || '',
      received_date: full.received_date || '',
      inward_no: full.inward_no || '',
      inward_date: full.inward_date || '',
      paid_amount: full.paid_amount || '',
      discount_amount: full.discount_amount || '',
      tcs_percent: full.tcs_percent || '',
      extra_charges: full.extra_charges || '',
      round_off: full.round_off || '',
      transporter_name: full.transporter_name || '',
      transporter_address: full.transporter_address || '',
      transporter_route: full.transporter_route || '',
      vehicle_no: full.vehicle_no || '',
      driver_name: full.driver_name || '',
      driver_mobile: full.driver_mobile || '',
      driver_license: full.driver_license || '',
      transporter_city: full.transporter_city || '',
    })
    setLines((full.items || []).map(it => {
      // Item truth comes from the getById JOIN (is_liquor, inv_category,
      // bottle_size_ml, item_case_size, inv_scm_item_code) — NOT the
      // inventoryItems map, which may be stale right after an import commit.
      // inv only remains as fallback for menu_price display.
      const inv = inventoryItems.find(i => i.id === it.inventory_item_id)
      const isLiquor = !!(it.is_liquor ?? inv?.is_liquor)
      const sizeMl = it.bottle_size_ml ?? inv?.bottle_size_ml
      return {
        inventory_item_id: it.inventory_item_id || '',
        item_name: it.item_name,
        quantity: String(it.quantity),
        unit: it.unit || 'units',
        rate: String(it.rate),
        total_price: '',
        tax_percent: String(it.tax_percent || 0),
        tp_no: it.tp_no || '',
        qty_cases: it.qty_cases ?? '',
        // Stored line factor wins; else the item's bridge — case_size
        // (bar) or conversion_qty (kitchen pack).
        case_size: it.case_size ?? it.item_case_size ?? inv?.case_size ?? it.item_conversion_qty ?? inv?.conversion_qty ?? '',
        batch_no: it.batch_no || '',
        mfg_month: it.mfg_month || '',
        mrp: it.mrp ?? '',
        menu_price: inv ? (menuPriceFor(inv) ?? inv.mrp ?? '') : '',
        stock_type: isLiquor ? 'bar' : 'kitchen',
        category: it.inv_category || inv?.category || 'General',
        size_label: isLiquor && sizeMl ? `${sizeMl} ml` : '',
        scm_item_code: it.inv_scm_item_code || inv?.scm_item_code || '',
        total_amount: Number(it.total_amount) || 0,
      }
    }))
    setEditingId(id)
    setViewing(null)
    setHeaderLocked(true)
  }

  const startNewBill = () => {
    const keepSupplier = form.supplier_id // back-to-back bills are usually same supplier
    resetEntryState()
    setForm({ ...emptyForm, tp_date: today, invoice_date: today, supplier_id: keepSupplier })
    setViewing(null)
    setTimeout(() => headerRef.current?.focusSupplier(), 0)
  }

  // New Bill — guarded when the current draft has unsaved lines.
  const handleNewBill = () => {
    if (viewing) { startNewBill(); return }
    if (lines.length > 0) {
      setConfirmNav({
        message: `Start a new purchase? You have ${lines.length} unsaved item${lines.length !== 1 ? 's' : ''} on this bill.`,
        run: startNewBill,
      })
      return
    }
    startNewBill()
  }

  // Open an existing purchase into the workstation (read-only view mode).
  const openPurchase = async (p) => {
    if (!viewing && lines.length > 0) {
      setConfirmNav({
        message: `Open an existing purchase? You have ${lines.length} unsaved item${lines.length !== 1 ? 's' : ''} on this bill.`,
        run: async () => { const full = await window.api.purchases.getById(p.id); setViewing(full); setShowBills(false) },
      })
      return
    }
    const full = await window.api.purchases.getById(p.id)
    setViewing(full)
    setShowBills(false)
  }

  // Drafts inbox — unposted purchases awaiting review. Drafts are the only
  // editable bills and post no stock until confirmed.
  const drafts = useMemo(() => purchases.filter(p => p.status === 'draft'), [purchases])

  // Open a draft into the workstation for review — same unsaved-lines
  // guard as openPurchase; closes whatever overlay we came from.
  const openDraftById = async (id) => {
    if (!viewing && lines.length > 0) {
      setTpResult(null)
      setShowBills(false)
      setConfirmNav({
        message: `Open this draft? You have ${lines.length} unsaved item${lines.length !== 1 ? 's' : ''} on this bill.`,
        run: async () => { await loadForEdit(id) },
      })
      return
    }
    setTpResult(null)
    setShowBills(false)
    await loadForEdit(id)
  }

  // Prev/Next navigate the filtered purchase list (newest first).
  // Prev = older bill, Next = newer bill. In entry mode Prev opens the latest.
  const viewIdx = viewing ? filteredPurchases.findIndex(p => p.id === viewing.id) : -1
  const canPrev = viewing ? viewIdx >= 0 && viewIdx < filteredPurchases.length - 1 : filteredPurchases.length > 0
  const canNext = viewing ? viewIdx > 0 : false
  const goPrev = () => {
    const idx = viewing ? viewIdx + 1 : 0
    if (idx >= 0 && idx < filteredPurchases.length) openPurchase(filteredPurchases[idx])
  }
  const goNext = () => {
    if (viewing && viewIdx > 0) openPurchase(filteredPurchases[viewIdx - 1])
  }

  // Close Bill — leave view mode, or clear a clean/dirty draft (guarded).
  const handleClose = () => {
    if (viewing) { setViewing(null); return }
    if (lines.length > 0) {
      setConfirmNav({
        message: `Close this bill? You have ${lines.length} unsaved item${lines.length !== 1 ? 's' : ''} — they will be discarded.`,
        run: startNewBill,
      })
      return
    }
    startNewBill()
  }

  const handleSave = async (status, tpAcked = false) => {
    if (!form.supplier_id) { toast.error(t('purchases.selectSupplier')); return }
    if (lines.length === 0) { toast.error('Add at least one item to the purchase'); return }
    // Duplicate bill guard — same supplier + same invoice number already saved
    // (and not cancelled) means this bill was likely entered twice.
    const billNo = (form.invoice_number || '').trim()
    if (billNo && purchases.some(p =>
      p.id !== editingId &&
      String(p.supplier_id) === String(form.supplier_id) &&
      (p.invoice_number || '').trim() === billNo &&
      p.status !== 'cancelled'
    )) {
      toast.error(`Bill No ${billNo} already exists for this supplier — check Purchase Bills before saving again`)
      return
    }
    // Conditional TP gate (approved semantics): TP required only when at least
    // one committed line resolves to a liquor inventory item — unless this is a
    // direct (no-TP) purchase, which is excluded from the excise register.
    if (status === 'confirmed' && hasLiquorLines && !form.tp_number.trim() && !form.excise_exempt) {
      toast.error('TP No is required for liquor purchase'); return
    }
    // Similar-TP warning — partial TP entry is allowed, but if the entered
    // digits are a suffix of an existing TP (or vice versa) for the same
    // supplier, confirm once before saving. Min 4 digits to avoid noise.
    if (!tpAcked) {
      const tpDigits = (form.tp_number || '').replace(/\D/g, '')
      if (tpDigits.length >= 4) {
        const similar = purchases.find(p =>
          p.id !== editingId &&
          p.status !== 'cancelled' &&
          String(p.supplier_id) === String(form.supplier_id) &&
          (() => { const d = (p.tp_number || '').replace(/\D/g, ''); return d.length >= 4 && d !== tpDigits && (d.endsWith(tpDigits) || tpDigits.endsWith(d)) })()
        )
        if (similar) {
          setTpWarn({
            message: `TP ${form.tp_number} is similar to TP ${similar.tp_number} on purchase #${similar.id} (${similar.invoice_date || similar.tp_date || 'no date'}, ${similar.status}) for this supplier. Save anyway?`,
            run: () => handleSave(status, true),
          })
          return
        }
      }
    }
    status === 'confirmed' ? setPosting(true) : setSaving(true)
    try {
      const payload = {
        ...form,
        supplier_id: parseInt(form.supplier_id),
        items: lines.map(l => ({
          inventory_item_id: l.inventory_item_id || null,
          item_name: l.item_name,
          quantity: parseFloat(l.quantity),
          ordered_qty: l.ordered_qty != null && l.ordered_qty !== '' ? parseFloat(l.ordered_qty) : undefined,
          unit: l.unit,
          rate: parseFloat(l.rate),
          tax_percent: parseFloat(l.tax_percent || 0),
          total_amount: l.total_amount,
          tp_no: l.tp_no || '',
          qty_cases: l.qty_cases === '' || l.qty_cases == null ? null : parseFloat(l.qty_cases),
          case_size: l.case_size === '' || l.case_size == null ? null : parseFloat(l.case_size),
          batch_no: l.batch_no || '',
          mfg_month: l.mfg_month || '',
          mrp: l.mrp === '' || l.mrp == null ? null : parseFloat(l.mrp),
        })),
        status,
        created_by: user?.id,
      }
      let r
      if (editingId) {
        // Edit mode — update the draft in place (header + items replaced
        // atomically), then confirm separately if the operator is posting.
        r = await window.api.purchases.update(editingId, payload)
        if (r.success && status === 'confirmed') {
          r = await window.api.purchases.updateStatus(editingId, 'confirmed', user?.id)
        }
      } else {
        r = await window.api.purchases.create(payload)
      }
      if (!r.success) { toast.error(r.error); return }
      toast.success(status === 'confirmed' ? 'Purchase confirmed & inventory updated!' : editingId ? 'Draft updated' : 'Purchase saved as draft')
      startNewBill()
      load()
    } finally {
      setSaving(false); setPosting(false)
    }
  }

  // Global shortcuts — Ctrl+S saves a draft, Ctrl+Enter posts. Entry mode
  // only, and never while a modal/drawer/view is open so dialog keys are
  // never hijacked. Re-registered each render so it always sees fresh state.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return
      const busy = viewing || showBills || showSupplier || showTpConfirm ||
        tpEditForm || deleteTarget || cancelTarget || confirmNav || tpWarn ||
        tpPreview || tpMatchDialog || tpDuplicates.length > 0
      if (busy) return
      if (e.key === 's' || e.key === 'S') { e.preventDefault(); handleSave('draft') }
      else if (e.key === 'Enter') { e.preventDefault(); handleSave('confirmed') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const confirmPurchase = async (id) => {
    setActionLoading(true)
    const r = await window.api.purchases.updateStatus(id, 'confirmed', user?.id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Purchase confirmed & stock updated!')
    if (viewing?.id === id) {
      const full = await window.api.purchases.getById(id)
      setViewing(full)
    }
    load()
  }

  const openConfirmPurchase = async (purchase) => {
    // Direct (no-TP) purchases never need the TP prompt.
    if (purchase.excise_exempt) {
      confirmPurchase(purchase.id)
      return
    }
    if ((purchase.tp_number || '').trim()) {
      confirmPurchase(purchase.id)
      return
    }
    // TP required only if the draft contains liquor lines — resolve each line's
    // inventory_item_id against inventory_items.is_liquor (never item names).
    const full = await window.api.purchases.getById(purchase.id)
    const hasLiquor = (full?.items || []).some(it => {
      const inv = inventoryItems.find(i => i.id === it.inventory_item_id)
      return !!inv?.is_liquor
    })
    if (!hasLiquor) {
      confirmPurchase(purchase.id)
      return
    }
    setTpConfirmForm({ purchase_id: purchase.id, tp_number: '', tp_date: today })
    setShowTpConfirm(true)
  }

  const confirmWithTp = async () => {
    if (!tpConfirmForm.tp_number.trim()) {
      toast.error('TP No is required to confirm purchase')
      return
    }
    const tpRes = await window.api.purchases.updateTp(
      tpConfirmForm.purchase_id,
      tpConfirmForm.tp_number.trim(),
      tpConfirmForm.tp_date || ''
    )
    if (!tpRes.success) {
      toast.error(tpRes.error || 'Failed to save TP details')
      return
    }
    await confirmPurchase(tpConfirmForm.purchase_id)
    setShowTpConfirm(false)
    setTpConfirmForm({ purchase_id: null, tp_number: '', tp_date: today })
  }

  const openTpEdit = (p) => {
    setTpEditForm({ purchase_id: p.id, tp_number: p.tp_number || '', tp_date: p.tp_date || today })
  }

  const saveTpEdit = async () => {
    setActionLoading(true)
    const r = await window.api.purchases.updateTp(tpEditForm.purchase_id, tpEditForm.tp_number.trim(), tpEditForm.tp_date || '')
    setActionLoading(false)
    if (!r.success) { toast.error(r.error || 'Failed to save TP details'); return }
    toast.success('TP details updated')
    setTpEditForm(null)
    if (viewing?.id === tpEditForm.purchase_id) {
      const full = await window.api.purchases.getById(tpEditForm.purchase_id)
      setViewing(full)
    }
    load()
  }

  const markPaid = async (p) => {
    setActionLoading(true)
    const r = await window.api.purchases.updateStatus(p.id, 'paid', user?.id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Purchase marked as paid')
    if (viewing?.id === p.id) {
      const full = await window.api.purchases.getById(p.id)
      setViewing(full)
    }
    load()
  }

  const handleDeletePurchase = async () => {
    setActionLoading(true)
    const r = await window.api.purchases.delete(deleteTarget.id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Draft purchase deleted')
    if (viewing?.id === deleteTarget.id) setViewing(null)
    setDeleteTarget(null)
    load()
  }

  const handleCancelPurchase = async () => {
    setActionLoading(true)
    const r = await window.api.purchases.updateStatus(cancelTarget.id, 'cancelled', user?.id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Purchase cancelled — stock inward reversed')
    // Refresh the open detail view so it shows the cancelled state.
    if (viewing?.id === cancelTarget.id) {
      const full = await window.api.purchases.getById(cancelTarget.id)
      setViewing(full)
    }
    setCancelTarget(null)
    load()
  }

  const emptySupplierForm = { name: '', phone: '', email: '', address: '', gstin: '', scm_party_code: '', district: '', bank_account: '', ifsc: '', upi_id: '' }
  const openNewSupplier = () => { setEditSupplier(null); setSupplierForm(emptySupplierForm); setShowSupplier(true) }
  const openEditSupplier = (s) => {
    setEditSupplier(s)
    setSupplierForm({ name: s.name || '', phone: s.phone || '', email: s.email || '', address: s.address || '', gstin: s.gstin || '', scm_party_code: s.scm_party_code || '', district: s.district || '', bank_account: s.bank_account || '', ifsc: s.ifsc || '', upi_id: s.upi_id || '' })
    setShowSupplier(true)
  }

  const handleSaveSupplier = async () => {
    if (!supplierForm.name) { toast.error(t('toast.required')); return }
    const r = editSupplier
      ? await window.api.purchases.updateSupplier(editSupplier.id, supplierForm)
      : await window.api.purchases.addSupplier(supplierForm)
    if (!r.success) { toast.error(r.error); return }
    toast.success(editSupplier ? 'Supplier updated' : 'Supplier added')
    setShowSupplier(false); setEditSupplier(null)
    setSupplierForm(emptySupplierForm); load()
  }

  const onFormChange = (k, v) => {
    setForm(f => ({ ...f, [k]: v }))
    // Header lock is pure frontend UX — selecting a supplier locks the header.
    if (k === 'supplier_id' && v) setHeaderLocked(true)
  }

  const mode = viewing ? 'view' : 'entry'

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-100">
      <TopBar title="Purchase Entry" subtitle="keyboard-first bill workstation"
        actions={
          <div className="flex items-center gap-2">
            {fromSuppliers && (
              <Button size="sm" variant="secondary" onClick={() => navigate('/suppliers')}>← Back</Button>
            )}
            <button onClick={() => navigate('/suppliers')} title="Suppliers — vendors, dues & payments"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-gray-200 hover:border-teal-300 hover:bg-teal-50 text-xs font-bold text-gray-700 shadow-sm transition-colors">
              <Truck className="w-3.5 h-3.5" /> Suppliers
            </button>
            <div className="relative">
              <Button size="sm" variant="blue" icon={History} onClick={() => navigate('/purchase-history')}>
                Bills
              </Button>
              {drafts.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[11px] font-extrabold flex items-center justify-center shadow-sm"
                  title={`${drafts.length} draft purchase(s) awaiting review`}>
                  {drafts.length}
                </span>
              )}
            </div>
            <Button size="sm" variant="secondary" icon={Upload} onClick={handleImportTP} disabled={tpLoading}>
              {tpLoading ? 'Parsing…' : 'Import TP'}
            </Button>
            <button onClick={() => setShowOpening(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm shadow-violet-200 transition-colors">
              <FileUp className="w-3.5 h-3.5" /> Opening Stock
            </button>
            <Button size="sm" icon={Plus} onClick={handleNewBill}>New Bill</Button>
          </div>
        }
      />

      {/* ============ WORKSTATION BODY ============ */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
      ) : mode === 'view' && viewing ? (
        /* ---------- VIEW MODE — existing purchase, read-only ---------- */
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-6xl mx-auto p-4 space-y-4">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex items-center gap-3 mb-3 flex-wrap">
                <span className="text-[11px] font-extrabold text-gray-800 uppercase tracking-wider">
                  {viewing.invoice_number || `PO-${String(viewing.id).padStart(4, '0')}`}
                </span>
                <StatusBadge status={viewing.status} />
                {purchaseSource(viewing) === 'tp' && <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">TP IMPORT</span>}
                {viewing.excise_exempt ? <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">DIRECT — no excise</span> : null}
                <span className="flex-1" />
                <span className="text-[11px] text-gray-400 font-semibold">viewing saved purchase — read only</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div><span className="text-[11px] font-bold text-gray-400 uppercase">{t('purchases.supplier')}</span><div className="font-bold">{viewing.supplier_name}</div></div>
                <div><span className="text-[11px] font-bold text-gray-400 uppercase">TP No</span><div className="font-bold font-mono">{viewing.tp_number || '—'}</div></div>
                <div><span className="text-[11px] font-bold text-gray-400 uppercase">TP Date</span><div className="font-bold">{viewing.tp_date || '—'}</div></div>
                <div><span className="text-[11px] font-bold text-gray-400 uppercase">Bill Date</span><div className="font-bold">{viewing.invoice_date || '—'}</div></div>
                {viewing.manual_tp_no && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Manual TP</span><div className="font-bold font-mono">{viewing.manual_tp_no}</div></div>}
                {viewing.inward_no && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Inward</span><div className="font-bold">{viewing.inward_no}{viewing.inward_date ? ` · ${viewing.inward_date}` : ''}</div></div>}
                {viewing.transporter_name && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Transporter</span><div className="font-bold">{viewing.transporter_name}{viewing.vehicle_no ? ` · ${viewing.vehicle_no}` : ''}</div></div>}
                {viewing.notes && <div className="col-span-2"><span className="text-[11px] font-bold text-gray-400 uppercase">Remark</span><div className="font-semibold text-gray-700">{viewing.notes}</div></div>}
              </div>
            </div>

            {/* Stock effect — purchases only ever move store_stock. */}
            {viewing.status === 'confirmed' || viewing.status === 'paid' ? (
              <div className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                POSTED — stock added to store stock on confirmation, one IN movement per item.
              </div>
            ) : viewing.status === 'cancelled' ? (
              <div className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                Cancelled — stock was reversed via reversal movements (originals preserved).
              </div>
            ) : (
              <div className="text-[11px] font-semibold text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                Draft — no stock movement yet. Confirming will add quantities to store stock.
              </div>
            )}

            <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                    <th className="px-3 py-2 text-left w-8">#</th>
                    <th className="px-3 py-2 text-left">{t('purchases.item')}</th>
                    <th className="px-3 py-2 text-right w-16">{t('purchases.qty')}</th>
                    <th className="px-3 py-2 text-right w-24">{t('purchases.rate')}</th>
                    <th className="px-3 py-2 text-right w-16">TP</th>
                    <th className="px-3 py-2 text-right w-24">{t('purchases.total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {viewing.items?.map((item, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 text-gray-400 font-mono">{i + 1}</td>
                      <td className="px-3 py-2 font-semibold text-gray-900">{item.item_name}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{item.quantity} <span className="text-[11px] font-normal text-gray-400">{item.unit}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{currency}{Number(item.rate).toFixed(2)}</td>
                      <td className="px-3 py-2 text-right font-mono text-[11px]">{item.tp_no || '—'}</td>
                      <td className="px-3 py-2 text-right font-extrabold tabular-nums">{currency}{Number(item.total_amount).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 bg-gray-50/60">
                    <td colSpan="5" className="px-3 py-2 font-bold text-right text-gray-900">{t('purchases.grandTotal')}</td>
                    <td className="px-3 py-2 font-extrabold text-right text-amber-600 tabular-nums">{currency}{Number(viewing.total_amount).toFixed(2)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* ---------- ENTRY MODE — the workstation ---------- */
        <div className="flex-1 min-h-0 flex flex-col p-3 gap-3">
            {editingId && (
              <div className="flex items-center gap-2 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2">
                <span className="text-[11px] font-extrabold text-sky-800 uppercase tracking-wider">Editing draft bill {form.invoice_number || `PO-${String(editingId).padStart(4, '0')}`}</span>
                <span className="text-[11px] font-semibold text-sky-600">— {String(form.notes || '').includes('TP import') ? 'TP import — review items, then Confirm & Post. ' : ''}changes save to the same bill, not a new one</span>
                <span className="flex-1" />
                <button onClick={handleNewBill} className="text-[11px] font-bold text-sky-700 hover:text-sky-900 underline">Discard &amp; new bill</button>
              </div>
            )}
            <PurchaseHeader
              ref={headerRef}
              form={form}
              onChange={onFormChange}
              suppliers={suppliers}
              onNewSupplier={openNewSupplier}
              onEditSupplier={openEditSupplier}
              tpRelevant={hasLiquorLines || entryType === 'bar'}
              locked={headerLocked}
              onToggleLock={() => setHeaderLocked(l => !l)}
              status="draft"
              onEnterDone={() => entryRef.current?.focusSearch()}
              t={t}
            />

            {/* Left column = the items grid with the entry strip pinned inside
                it (Tally/Marg style — the grid IS the editor); right rail =
                summary + save actions. The page never scrolls — only the
                items grid scrolls. */}
            <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-3 overflow-y-auto">
              <div className="flex-1 min-w-0 flex flex-col">
                <PurchaseItemsGrid
                  lines={lines}
                  onUpdateLine={updateLine}
                  onRemove={removeLine}
                  onDuplicate={duplicateLine}
                  onClearAll={clearAllLines}
                  exciseExempt={!!form.excise_exempt}
                  hasHeaderTp={!!form.tp_number.trim()}
                  currency={currency}
                  t={t}
                  posted={false}
                  onMenuPrice={handleMenuPriceSave}
                  entryType={entryType}
                  onTypeChange={onTypeChange}
                  onPasteLines={() => setShowPaste(true)}
                  showTp={entryType === 'bar' || lines.some(l => l.stock_type === 'bar')}
                  entryRow={
                    <PurchaseItemEntry
                      ref={entryRef}
                      entryType={entryType}
                      items={typeFilteredItems}
                      entry={entry}
                      onChange={onEntryChange}
                      onAdd={addLine}
                      lastRates={lastRates}
                      menuPriceFor={menuPriceFor}
                      currency={currency}
                      t={t}
                      dupPending={dupPending}
                      defaultTp={form.tp_number}
                      recentItems={recentItems}
                    />
                  }
                />
              </div>

              {/* Right rail — summary, charges, save actions. Stacks below the grid on phones. */}
              <div className="w-full md:w-80 flex-shrink-0">
                <PurchaseSummary
                  lines={lines}
                  subtotal={subtotal}
                  taxAmount={taxAmount}
                  form={form}
                  onChange={onFormChange}
                  currency={currency}
                  exciseExempt={!!form.excise_exempt}
                  invoiceTotal={invoiceTotal}
                  onInvoiceTotalChange={setInvoiceTotal}
                  onSaveDraft={() => handleSave('draft')}
                  onPost={() => handleSave('confirmed')}
                  saving={saving}
                  posting={posting}
                />
              </div>
            </div>
          </div>
        )}

      {/* ============ STICKY ACTION BAR ============ */}
      <PurchaseActionBar
        mode={mode}
        viewStatus={viewing?.status}
        canPrev={canPrev} canNext={canNext}
        onPrev={goPrev} onNext={goNext}
        onNewBill={handleNewBill}
        onClose={handleClose}
        onConfirm={() => viewing && openConfirmPurchase(viewing)}
        onMarkPaid={() => viewing && markPaid(viewing)}
        onCancel={() => viewing && setCancelTarget(viewing)}
        onDelete={() => viewing && setDeleteTarget(viewing)}
        onEditTp={() => viewing && openTpEdit(viewing)}
        saving={saving} posting={posting} actionLoading={actionLoading}
        currency={currency}
        total={viewing ? viewing.total_amount : subtotal}
        itemCount={viewing ? (viewing.items?.length || 0) : lines.length}
        totalQty={viewing ? (viewing.items || []).reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0) : lines.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0)}
      />

      {/* ============ BILLS DRAWER — purchase history ---------- */}
      {showBills && (
        <div className="fixed inset-0 z-40" onClick={() => setShowBills(false)}>
          <div className="absolute inset-0 bg-black/25" />
          <div className="absolute inset-y-0 right-0 w-[620px] max-w-full bg-white border-l border-gray-200 shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
              <span className="text-sm font-extrabold text-gray-900">Purchase Bills</span>
              <span className="text-[11px] font-bold text-gray-400 bg-gray-100 rounded-full px-2 py-0.5">{filteredPurchases.length}</span>
              <span className="flex-1" />
              <button onClick={() => setShowBills(false)} className="text-gray-400 hover:text-gray-600 text-lg leading-none px-1">✕</button>
            </div>
            {/* Filters */}
            <div className="px-4 py-2.5 border-b border-gray-100 flex flex-wrap items-center gap-2">
              <div className="relative w-44">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Invoice, TP or supplier…"
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
              <div className="flex items-center gap-1">
                {['all', 'draft', 'confirmed', 'paid', 'cancelled'].map(s => (
                  <button
                    key={s}
                    onClick={() => setStatusFilter(s)}
                    className={`px-2 py-1 rounded-full text-[11px] font-bold transition-colors ${
                      statusFilter === s ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                    }`}
                  >
                    {s === 'all' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>
              <select
                value={supplierFilter}
                onChange={e => setSupplierFilter(e.target.value)}
                className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 max-w-[140px]"
              >
                <option value="">All suppliers</option>
                {suppliers.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </select>
              <div className="flex items-center gap-1 text-xs text-gray-500">
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                  className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
                <span>–</span>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                  className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
                {(dateFrom || dateTo || supplierFilter || statusFilter !== 'all' || search) && (
                  <button onClick={() => { setDateFrom(''); setDateTo(''); setSupplierFilter(''); setStatusFilter('all'); setSearch('') }}
                    className="ml-1 text-[11px] font-semibold text-amber-600 hover:text-amber-700">Clear</button>
                )}
              </div>
            </div>
            {/* List */}
            <div className="flex-1 overflow-auto">
              {filteredPurchases.length === 0 ? (
                <div className="p-6">
                  {suppliers.length === 0 ? (
                    <EmptyState icon={ShoppingCart} title="No suppliers found" description="Start by adding a supplier to record purchases." action={openNewSupplier} actionLabel="Add Supplier" actionIcon={Plus} />
                  ) : (
                    <EmptyState icon={ShoppingCart} title={t('purchases.noPurchases')} description={t('purchases.noPurchasesDesc')} action={handleNewBill} actionLabel={t('purchases.recordFirstPurchase')} actionIcon={Plus} />
                  )}
                </div>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200">
                      {[t('purchases.invoiceNo'), 'TP No', t('purchases.supplier'), t('purchases.date'), t('purchases.total'), t('purchases.status')].map(h => (
                        <th key={h} className={`px-4 py-2.5 text-[11px] font-bold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10 ${h === t('purchases.total') ? 'text-right' : 'text-left'}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {filteredPurchases.map(p => (
                      <tr key={p.id}
                        onClick={() => openPurchase(p)}
                        className={`hover:bg-amber-50/50 cursor-pointer ${viewing?.id === p.id ? 'bg-amber-50' : ''}`}>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-gray-900 font-mono">{p.invoice_number || `PO-${String(p.id).padStart(4, '0')}`}</span>
                            {purchaseSource(p) === 'tp' && <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">TP</span>}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {p.excise_exempt
                            ? <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">DIRECT</span>
                            : <span className="text-sm font-semibold text-gray-700 font-mono">{p.tp_number || '—'}</span>}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-700">{p.supplier_name}</td>
                        <td className="px-4 py-3 text-sm text-gray-500">{p.invoice_date}</td>
                        <td className="px-4 py-3 text-sm font-bold text-gray-900 text-right tabular-nums">{currency}{Number(p.total_amount).toFixed(2)}</td>
                        <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Paste Lines — bulk bill-line entry from Excel */}
      <PasteBillLines
        isOpen={showPaste}
        onClose={() => setShowPaste(false)}
        items={inventoryItems}
        currency={currency}
        onApply={applyPastedLines}
      />

      {/* Add / Edit Supplier */}
      <Modal isOpen={showSupplier} onClose={() => { setShowSupplier(false); setEditSupplier(null) }} onEnter={handleSaveSupplier} title={editSupplier ? 'Edit Supplier' : t('purchases.addSupplier')} size="sm"
        footer={<><Button variant="secondary" onClick={() => { setShowSupplier(false); setEditSupplier(null) }}>{t('common.cancel')}</Button><Button onClick={handleSaveSupplier}>{editSupplier ? t('common.save') : t('purchases.addSupplier')}</Button></>}
      >
        <div className="space-y-3">
          <Input label={`${t('purchases.supplierName')} *`} value={supplierForm.name} onChange={e => setSupplierForm(f => ({ ...f, name: e.target.value }))} />
          <Input label={t('purchases.phone')} value={supplierForm.phone} onChange={e => setSupplierForm(f => ({ ...f, phone: e.target.value }))} />
          <Input label={t('purchases.email')} type="email" value={supplierForm.email} onChange={e => setSupplierForm(f => ({ ...f, email: e.target.value }))} />
          <Input label={t('purchases.address')} value={supplierForm.address} onChange={e => setSupplierForm(f => ({ ...f, address: e.target.value }))} />
          <Input label={t('purchases.gstin')} value={supplierForm.gstin} onChange={e => setSupplierForm(f => ({ ...f, gstin: e.target.value }))} />
          <Input label="SCM Party Code" value={supplierForm.scm_party_code || ''} onChange={e => setSupplierForm(f => ({ ...f, scm_party_code: e.target.value }))} />
          <Input label="District" value={supplierForm.district || ''} onChange={e => setSupplierForm(f => ({ ...f, district: e.target.value }))} />
          <div className="border-t border-gray-100 pt-2">
            <div className="text-[11px] font-bold text-gray-400 uppercase mb-2">Payee details — prefill when paying bills</div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Bank A/c No." value={supplierForm.bank_account || ''} onChange={e => setSupplierForm(f => ({ ...f, bank_account: e.target.value }))} />
              <Input label="IFSC" value={supplierForm.ifsc || ''} maxLength={11} onChange={e => setSupplierForm(f => ({ ...f, ifsc: e.target.value.toUpperCase() }))} />
            </div>
            <div className="mt-3">
              <Input label="UPI ID" value={supplierForm.upi_id || ''} onChange={e => setSupplierForm(f => ({ ...f, upi_id: e.target.value }))} placeholder="supplier@bank" />
            </div>
          </div>
        </div>
      </Modal>

      {/* TP confirmation modal for legacy drafts */}
      <Modal
        isOpen={showTpConfirm}
        onClose={() => setShowTpConfirm(false)}
        title="Confirm Purchase with TP"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowTpConfirm(false)}>{t('common.cancel')}</Button>
            <Button onClick={confirmWithTp}>{t('purchases.confirm')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="TP Number *"
            placeholder="Enter TP No"
            value={tpConfirmForm.tp_number}
            onChange={e => setTpConfirmForm(f => ({ ...f, tp_number: e.target.value }))}
          />
          <Input
            label="TP Date"
            type="date"
            value={tpConfirmForm.tp_date}
            onChange={e => setTpConfirmForm(f => ({ ...f, tp_date: e.target.value }))}
          />
        </div>
      </Modal>

      <OpeningStockImport
        isOpen={showOpening}
        onClose={() => setShowOpening(false)}
        scope={entryType}
        items={inventoryItems}
        onApplied={() => load()}
        allowScopeSwitch
      />

      {/* TP Import preview — reconciliation modal */}
      <Modal isOpen={!!tpPreview} onClose={() => setTpPreview(null)} title="Import TP — Reconcile" size="5xl"
        footer={
          <div className="flex items-center justify-between w-full">
            <div className="text-xs">
              {tpUnresolved > 0
                ? <span className="text-amber-600 font-bold">{tpUnresolved} row(s) need a decision before import</span>
                : <span className="text-emerald-600 font-bold">Ready — all rows resolved</span>}
              {tpSkippedLines > 0 && <span className="ml-3 text-gray-400 font-semibold">{tpSkippedLines} line(s) skipped</span>}
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setTpPreview(null)}>Cancel</Button>
              <Button icon={CheckCircle} onClick={handleCommitTP} disabled={tpCommitting || tpUnresolved > 0}
                title={tpUnresolved > 0 ? 'Resolve or skip every pending row first' : ''}>
                {tpCommitting ? 'Importing…' : `Create ${(tpPreview?.purchases || []).filter(p => !p._skip && !p.duplicate).length} Draft Purchase(s)`}
              </Button>
            </div>
          </div>
        }
      >
        {tpPreview && (
          <div className="space-y-4">
            {/* Summary chips */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-500 mr-1">Licensee: <span className="font-semibold text-gray-800">{tpPreview.licensee || '—'}</span></span>
              <TpChip label={`${tpPreview.total_purchases} TP`} tone="gray" />
              <TpChip label={`${tpPreview.total_lines} rows`} tone="gray" />
              <TpChip label={`${tpPreview.matched_lines} matched`} tone="green" />
              {tpPreview.new_lines > 0 && <TpChip label={`${tpPreview.new_lines} new item`} tone="blue" />}
              {tpPreview.unmatched_suppliers > 0 && <TpChip label={`${tpPreview.unmatched_suppliers} new supplier`} tone="blue" />}
              {tpPreview.size_mismatch_lines > 0 && <TpChip label={`${tpPreview.size_mismatch_lines} size mismatch`} tone="amber" />}
              {tpPreview.ambiguous_lines > 0 && <TpChip label={`${tpPreview.ambiguous_lines} ambiguous`} tone="amber" />}
              {tpPreview.missing_data_lines > 0 && <TpChip label={`${tpPreview.missing_data_lines} missing data`} tone="red" />}
              {tpPreview.duplicate_purchases > 0 && <TpChip label={`${tpPreview.duplicate_purchases} duplicate TP`} tone="red" />}
              <span className="flex-1" />
              <TpChip label={`≈ ${tpPreview.est_bottles} bottles`} tone="gray" />
              <TpChip label={`≈ ${currency}${Number(tpPreview.est_value || 0).toFixed(0)} at MRP`} tone="gray" title="Estimate uses file MRP — the TP file carries no purchase rate" />
            </div>

            {(tpPreview.purchases || []).map((p, pi) => {
              const supplierResolved = p._supplier || p.supplier_match
              const isDup = !!p.duplicate
              return (
                <div key={pi} className={`border rounded-lg overflow-hidden ${p._skip ? 'opacity-50' : ''} ${isDup ? 'border-red-300' : 'border-gray-200'}`}>
                  {/* TP header — supplier resolution */}
                  <div className={`px-3 py-2 flex items-center justify-between gap-2 ${isDup ? 'bg-red-50' : 'bg-gray-50'}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-gray-900 font-mono">{p.auto_tp_no || '(no TP no)'}</span>
                      <span className="text-[11px] text-gray-500">{p.tp_date}</span>
                      {isDup && (
                        <span className="text-[11px] font-extrabold text-red-700 bg-red-100 border border-red-200 px-1.5 py-0.5 rounded">
                          DUPLICATE — already imported as purchase #{p.duplicate.purchase_id} ({p.duplicate.status})
                        </span>
                      )}
                      {!isDup && p.tp_warning && (
                        <span className="text-[11px] font-extrabold text-amber-700 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded"
                          title="TP digits partially match an existing purchase — verify this is not the same TP entered in short form">
                          SIMILAR TP — matches purchase #{p.tp_warning.purchase_id} (TP {p.tp_warning.tp_number}, {p.tp_warning.status})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-600 truncate max-w-[220px]">{p.party_name}</span>
                      {supplierResolved
                        ? <span className="text-[11px] font-bold text-green-700 bg-green-100 px-1.5 py-0.5 rounded whitespace-nowrap">✓ {(p._supplier || p.supplier_match).name} · {(p._supplier ? 'manual' : p.supplier_match.by)}</span>
                        : <span className="text-[11px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded whitespace-nowrap">NEW SUPPLIER{p.scm_party_code ? ` · ${p.scm_party_code}` : ''}</span>}
                      {supplierResolved && p.scm_party_code && !suppliers.find(s => s.id === supplierResolved.id)?.scm_party_code && (
                        <span className="text-[11px] font-bold text-indigo-700 bg-indigo-100 px-1.5 py-0.5 rounded whitespace-nowrap" title={`SCM party code ${p.scm_party_code} will be saved to this supplier`}>+SCM</span>
                      )}
                      {!isDup && !p._skip && (
                        <button onClick={() => { setTpMatchDialog({ type: 'supplier', pi }); setTpMatchSearch('') }}
                          className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 px-1.5 py-0.5 rounded hover:bg-indigo-50">
                          {supplierResolved ? 'Change' : 'Select'}
                        </button>
                      )}
                      {!isDup && (
                        <button onClick={() => updateTpPurchase(pi, { _skip: !p._skip })}
                          className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${p._skip ? 'text-gray-600 hover:bg-gray-100' : 'text-gray-400 hover:text-red-600 hover:bg-red-50'}`}>
                          {p._skip ? 'Restore' : 'Skip TP'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Lines */}
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-white border-b border-gray-100">
                        {['Item', 'Size', 'Qty', 'MRP', 'Stock → After', 'Status', ''].map(h => (
                          <th key={h} className="text-left px-3 py-1.5 font-semibold text-gray-500">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {p.lines.map((l, li) => {
                        const res = tpLineResolution(l)
                        const effMatch = l._match || l.match
                        const store = effMatch?.store_stock
                        const qtyOk = Number(l.quantity) > 0
                        // TP carries an SCM code the resolved item lacks — commit backfills it.
                        const effItemScm = effMatch ? (effMatch.scm_item_code ?? inventoryItems.find(i => i.id === effMatch.id)?.scm_item_code) : null
                        const lineGetsScm = res === 'match' && !!l.scm_item_code && !!effMatch && !effItemScm
                        const after = store != null && res === 'match' ? store + (Number(l.quantity) || 0) : null
                        return (
                          <tr key={li} className={`border-t border-gray-50 ${l._skip ? 'opacity-40' : ''}`}>
                            <td className="px-3 py-1.5">
                              <div className="font-medium text-gray-900">{l.item_name || <span className="text-red-500 italic">missing</span>}</div>
                              {l.scm_item_code && (
                                <div className="text-[11px] text-gray-400 font-mono flex items-center gap-1">
                                  {l.scm_item_code}
                                  {lineGetsScm && <span className="font-extrabold text-indigo-700 bg-indigo-100 px-1 py-px rounded" title="SCM code will be saved to the matched item">+SAVE</span>}
                                </div>
                              )}
                              {res === 'match' && effMatch && <div className="text-[11px] text-emerald-600">→ {effMatch.name}</div>}
                              {!qtyOk && <div className="text-[11px] text-red-500 font-semibold">Quantity must be greater than zero — skip this row or correct the source data</div>}
                            </td>
                            <td className="px-3 py-1.5 text-gray-600">{l.size || '—'}</td>
                            <td className="px-3 py-1.5 text-gray-900 font-semibold">{l.quantity}</td>
                            <td className="px-3 py-1.5 text-gray-900">₹{l.mrp ?? '—'}</td>
                            <td className="px-3 py-1.5 text-gray-600 whitespace-nowrap">
                              {res === 'match' && store != null
                                ? <span>{store} → <span className="font-bold text-emerald-700">{after}</span></span>
                                : res === 'create'
                                  ? <span className="text-blue-600">0 → <span className="font-bold">{l.quantity}</span> (new)</span>
                                  : '—'}
                            </td>
                            <td className="px-3 py-1.5">
                              <TpStatusPill status={l._skip ? 'skipped' : (res === 'match' ? 'matched' : res === 'create' ? 'new' : l.status)} reason={l._skip ? 'Skipped by operator' : l.reason} />
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              {!p._skip && !isDup && (
                                <div className="flex items-center gap-1">
                                  {qtyOk && (l.status === 'ambiguous' || l.status === 'size_mismatch' || l.status === 'new' || l.status === 'matched') && !l._skip && (
                                    <button onClick={() => { setTpMatchDialog({ type: 'item', pi, li }); setTpMatchSearch('') }}
                                      className="text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 px-1.5 py-0.5 rounded" title="Match to an existing item">
                                      {l.status === 'new' ? 'Match' : 'Rematch'}
                                    </button>
                                  )}
                                  {qtyOk && (l.status === 'size_mismatch' || l.status === 'ambiguous') && !l._skip && (
                                    <button onClick={() => updateTpLine(pi, li, { _decision: 'accept' })}
                                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${l._decision === 'accept' ? 'text-emerald-700 bg-emerald-100' : 'text-emerald-600 hover:bg-emerald-50'}`}
                                      title={`Use ${l.match?.name} anyway`}>
                                      Use match
                                    </button>
                                  )}
                                  {qtyOk && (l.status === 'size_mismatch' || l.status === 'ambiguous' || l.status === 'missing_data') && !l._skip && String(l.item_name || '').trim() && (
                                    <button onClick={() => updateTpLine(pi, li, { _decision: 'create', _match: null })}
                                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${l._decision === 'create' ? 'text-blue-700 bg-blue-100' : 'text-blue-600 hover:bg-blue-50'}`}>
                                      Create new
                                    </button>
                                  )}
                                  {!l._skip
                                    ? <button onClick={() => updateTpLine(pi, li, { _skip: true })} className="text-[11px] font-bold text-gray-400 hover:text-red-600 hover:bg-red-50 px-1.5 py-0.5 rounded">Skip</button>
                                    : <button onClick={() => updateTpLine(pi, li, { _skip: false })} className="text-[11px] font-bold text-gray-600 hover:bg-gray-100 px-1.5 py-0.5 rounded">Restore</button>}
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )
            })}
          </div>
        )}
      </Modal>

      {/* TP import result — the handoff into review. Drafts were created;
          each row opens straight into the edit workstation. Skipped TPs
          listed dimmed for the record; duplicates surface via the existing
          tpDuplicates dialog. */}
      <Modal isOpen={!!tpResult} onClose={() => setTpResult(null)} title="TP Import — Drafts Created" size="lg"
        footer={
          <div className="flex items-center justify-between w-full gap-3">
            <span className="text-[11px] text-gray-500 font-semibold">
              Nothing posts stock yet — drafts wait in Purchase History until confirmed.
            </span>
            <div className="flex gap-2 flex-shrink-0">
              <Button variant="secondary" onClick={() => setTpResult(null)}>Done</Button>
              {tpResult?.created?.length > 0 && (
                <Button icon={CheckCircle} onClick={() => openDraftById(tpResult.created[0].purchase_id)}>
                  Review first draft
                </Button>
              )}
            </div>
          </div>
        }
      >
        {tpResult && (
          <div className="space-y-2">
            {tpResult.created.map(c => (
              <div key={c.purchase_id} className="flex items-center gap-3 border border-gray-200 rounded-lg px-3 py-2">
                <span className="font-mono text-sm font-bold text-gray-900">{c.auto_tp_no || `PO-${c.purchase_id}`}</span>
                <span className="text-xs text-gray-600 truncate flex-1">{c.supplier_name || '—'}</span>
                <span className="text-[11px] font-bold text-gray-500 bg-gray-100 rounded-full px-2 py-0.5 whitespace-nowrap">{c.lines} lines</span>
                {c.est_value > 0 && <span className="text-[11px] font-bold text-gray-400 whitespace-nowrap">≈ {currency}{c.est_value.toFixed(0)} MRP</span>}
                <button onClick={() => openDraftById(c.purchase_id)}
                  className="text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 hover:bg-amber-100 transition-colors whitespace-nowrap">
                  Review &amp; Post
                </button>
              </div>
            ))}
            {tpResult.created.length === 0 && (
              <div className="text-xs text-gray-500 text-center py-3">No drafts created — every TP was skipped or a duplicate.</div>
            )}
            {(tpResult.skipped || []).map((s, i) => (
              <div key={`sk-${i}`} className="flex items-center gap-3 border border-gray-100 rounded-lg px-3 py-1.5 opacity-60">
                <span className="font-mono text-[12px] font-semibold text-gray-500">{s.auto_tp_no || '—'}</span>
                <span className="text-[11px] text-gray-500 truncate flex-1">{s.party_name || ''}</span>
                <span className="text-[11px] font-bold text-gray-500">skipped</span>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* TP match dialog — pick an existing item or supplier */}
      <Modal isOpen={!!tpMatchDialog} onClose={() => setTpMatchDialog(null)}
        title={tpMatchDialog?.type === 'supplier' ? 'Match Supplier' : 'Match Item'} size="md"
        footer={<Button variant="secondary" onClick={() => setTpMatchDialog(null)}>Cancel</Button>}
      >
        {tpMatchDialog && (
          <div className="space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input
                autoFocus
                value={tpMatchSearch}
                onChange={e => setTpMatchSearch(e.target.value)}
                placeholder={tpMatchDialog.type === 'supplier' ? 'Search supplier name or SCM code…' : 'Search item name, SCM code or size…'}
                className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-gray-50 border border-gray-100 rounded-lg">
              {tpMatchDialog.type === 'supplier' ? (
                suppliers
                  .filter(s => {
                    const q = tpMatchSearch.trim().toLowerCase()
                    return !q || `${s.name} ${s.scm_party_code || ''}`.toLowerCase().includes(q)
                  })
                  .map(s => (
                    <button key={s.id} onClick={() => { updateTpPurchase(tpMatchDialog.pi, { _supplier: { id: s.id, name: s.name } }); setTpMatchDialog(null) }}
                      className="w-full text-left px-3 py-2 hover:bg-amber-50 flex items-center justify-between">
                      <span className="text-sm font-medium text-gray-900">{s.name}</span>
                      <span className="text-[11px] text-gray-400 font-mono">{s.scm_party_code || ''}</span>
                    </button>
                  ))
              ) : (
                inventoryItems
                  .filter(i => i.is_liquor)
                  .filter(i => {
                    const q = tpMatchSearch.trim().toLowerCase()
                    return !q || `${i.name} ${i.scm_item_code || ''} ${i.bottle_size_ml || ''}`.toLowerCase().includes(q)
                  })
                  .slice(0, 60)
                  .map(i => (
                    <button key={i.id} onClick={() => { updateTpLine(tpMatchDialog.pi, tpMatchDialog.li, { _match: { id: i.id, name: i.name, bottle_size_ml: i.bottle_size_ml, store_stock: i.store_stock, counter_stock: i.counter_stock, by: 'manual' }, _decision: null }); setTpMatchDialog(null) }}
                      className="w-full text-left px-3 py-2 hover:bg-amber-50 flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-gray-900 truncate">{i.name}</span>
                      <span className="text-[11px] text-gray-400 whitespace-nowrap">
                        {i.bottle_size_ml ? `${i.bottle_size_ml}ml` : ''}{i.scm_item_code ? ` · ${i.scm_item_code}` : ''} · store {i.store_stock ?? 0}
                      </span>
                    </button>
                  ))
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Edit TP modal — works on any status; supplying a TP on a direct purchase clears excise-exempt */}
      <Modal isOpen={!!tpEditForm} onClose={() => setTpEditForm(null)} title="Edit TP Details" size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setTpEditForm(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveTpEdit} disabled={actionLoading}>Save TP</Button>
          </div>
        }
      >
        {tpEditForm && (
          <div className="space-y-4 py-2">
            <Input label="TP Number" value={tpEditForm.tp_number} onChange={e => setTpEditForm(f => ({ ...f, tp_number: e.target.value }))} placeholder="FL119755-040726/11097" />
            <Input label="TP Date" type="date" value={tpEditForm.tp_date} onChange={e => setTpEditForm(f => ({ ...f, tp_date: e.target.value }))} />
          </div>
        )}
      </Modal>

      <ConfirmDialog isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDeletePurchase} loading={actionLoading}
        title="Delete Draft Purchase" confirmLabel="Delete Draft"
        message={deleteTarget
          ? `Supplier: ${deleteTarget.supplier_name || '—'} · Invoice: ${deleteTarget.invoice_number || '—'} · TP: ${deleteTarget.tp_number || '—'} · Date: ${deleteTarget.invoice_date || deleteTarget.tp_date || '—'} · Items: ${deleteTarget.items?.length ?? '—'} · Total: ${currency}${Number(deleteTarget.total_amount || 0).toFixed(2)}. This permanently removes the draft and its lines — no stock is affected. This cannot be undone.`
          : ''}
      />
      <ConfirmDialog isOpen={!!cancelTarget} onClose={() => setCancelTarget(null)} onConfirm={handleCancelPurchase} loading={actionLoading}
        title="Cancel Purchase" confirmLabel="Cancel Purchase"
        message={cancelTarget
          ? `Supplier: ${cancelTarget.supplier_name || '—'} · Invoice: ${cancelTarget.invoice_number || '—'} · TP: ${cancelTarget.tp_number || '—'} · Date: ${cancelTarget.invoice_date || cancelTarget.tp_date || '—'} · Items: ${cancelTarget.items?.length ?? '—'} · Total: ${currency}${Number(cancelTarget.total_amount || 0).toFixed(2)}. Cancelling reverses all stock received from this purchase — store stock is reduced by the received quantities via reversal movements. The purchase record is kept as Cancelled.`
          : ''}
      />

      {/* Unsaved-items guard for New Bill / Close / open-existing */}
      <ConfirmDialog isOpen={!!confirmNav} onClose={() => setConfirmNav(null)}
        onConfirm={() => { const run = confirmNav?.run; setConfirmNav(null); run?.() }}
        title="Unsaved Items" confirmLabel="Continue" confirmVariant="primary"
        message={confirmNav?.message || ''}
      />

      {/* Similar-TP warning — partial TP entry may duplicate an existing bill */}
      <ConfirmDialog isOpen={!!tpWarn} onClose={() => setTpWarn(null)}
        onConfirm={() => { const run = tpWarn?.run; setTpWarn(null); run?.() }}
        title="Similar TP Number" confirmLabel="Save Anyway" confirmVariant="primary"
        message={tpWarn?.message || ''}
      />

      {/* TP duplicate notice modal */}
      <Modal isOpen={tpDuplicates.length > 0} onClose={() => setTpDuplicates([])} title="Duplicate TP Detected" size="md"
        footer={<Button variant="secondary" onClick={() => setTpDuplicates([])}>Close</Button>}
      >
        <div className="space-y-3 py-2">
          <p className="text-sm text-gray-700">This TP appears to have already been imported. No duplicate draft was created.</p>
          {tpDuplicates.map((d, i) => (
            <div key={i} className="border border-amber-200 bg-amber-50 rounded-lg p-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-gray-900 font-mono">{d.auto_tp_no || '(no TP no)'}</div>
                <div className="text-xs text-gray-600">{d.party_name} · {d.tp_date}</div>
                <div className="text-[11px] text-gray-500">Existing purchase #{d.existing_purchase_id} — status: <span className="font-semibold">{d.existing_status}</span></div>
              </div>
              <Button size="sm" variant="secondary" icon={Eye} onClick={async () => {
                const full = await window.api.purchases.getById(d.existing_purchase_id)
                setViewing(full)
                setTpDuplicates([])
              }}>View Existing</Button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  )
}

// ---------- TP preview presentational helpers ----------
const TP_CHIP_TONES = {
  gray: 'bg-gray-100 text-gray-600 border-gray-200',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  red: 'bg-red-50 text-red-700 border-red-200',
}

function TpChip({ label, tone = 'gray', title }) {
  return (
    <span title={title || ''} className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${TP_CHIP_TONES[tone]}`}>
      {label}
    </span>
  )
}

const TP_STATUS_STYLE = {
  matched: 'bg-emerald-100 text-emerald-700',
  new: 'bg-blue-100 text-blue-700',
  size_mismatch: 'bg-amber-100 text-amber-700',
  ambiguous: 'bg-amber-100 text-amber-700',
  missing_data: 'bg-red-100 text-red-700',
  skipped: 'bg-gray-100 text-gray-500',
}

const TP_STATUS_LABEL = {
  matched: 'MATCHED',
  new: 'NEW ITEM',
  size_mismatch: 'SIZE MISMATCH',
  ambiguous: 'AMBIGUOUS',
  missing_data: 'MISSING DATA',
  skipped: 'SKIPPED',
}

function TpStatusPill({ status, reason }) {
  return (
    <span title={reason || ''} className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold whitespace-nowrap ${TP_STATUS_STYLE[status] || TP_STATUS_STYLE.missing_data}`}>
      {TP_STATUS_LABEL[status] || status}
    </span>
  )
}
