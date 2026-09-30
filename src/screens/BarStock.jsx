import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Wine, Plus, Edit2, Trash2, ArrowUpDown, RefreshCw, AlertTriangle, ArrowRight, ArrowLeft, ArrowUp, History, Search, Store, IndianRupee, ClipboardPaste } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { BottleStockInput, splitBottleStock, joinBottleStock } from '../components/BottleStockInput'
import { caseSizeFor } from '../utils/units'
import { OpeningStockImport } from '../components/stock/OpeningStockImport'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

function healthText(item) {
  if (item.store_stock < 0 || item.counter_stock < 0) return 'Negative'
  if (item.current_stock <= 0) return 'Out of Stock'
  if (item.current_stock <= item.min_stock_level) return 'Critical'
  if (item.current_stock <= item.min_stock_level * 1.5) return 'Low Stock'
  return 'In Stock'
}

function HealthBadge({ item }) {
  const base = 'inline-block text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wide border'
  if (item.store_stock < 0 || item.counter_stock < 0) return <span className={`${base} bg-red-100 text-red-700 border-red-300`}>Negative</span>
  if (item.current_stock <= 0) return <span className={`${base} bg-red-600 text-white border-red-600`}>Out of Stock</span>
  if (item.current_stock <= item.min_stock_level) return <span className={`${base} bg-red-100 text-red-700 border-red-300`}>Critical</span>
  if (item.current_stock <= item.min_stock_level * 1.5) return <span className={`${base} bg-amber-100 text-amber-800 border-amber-300`}>Low Stock</span>
  return <span className={`${base} bg-emerald-100 text-emerald-700 border-emerald-300`}>In Stock</span>
}

export function BarStock() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  // Owner-only visibility mode — when on, no TP/NTP split UI is rendered
  // and the pools IPC is skipped entirely (it returns [] anyway).
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const refreshInFlightRef = useRef(false)
  const [items, setItems] = useState([])
  const [counterStatus, setCounterStatus] = useState([])
  const [categories, setCategories] = useState([])
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [showAdjust, setShowAdjust] = useState(null)
  const [showZeroConfirm, setShowZeroConfirm] = useState(false)
  const [showOpening, setShowOpening] = useState(false)
  const [zeroing, setZeroing] = useState(false)
  const [showParConfirm, setShowParConfirm] = useState(false)
  const [parIssuing, setParIssuing] = useState(false)
  const [showIssueModal, setShowIssueModal] = useState(null)
  const [issueQty, setIssueQty] = useState('')
  const [issueNotes, setIssueNotes] = useState('')
  const [parDraft, setParDraft] = useState('')
  const [parAutoDraft, setParAutoDraft] = useState(false)
  const [showReturnModal, setShowReturnModal] = useState(null)
  const [returnQty, setReturnQty] = useState('')
  const [returnNotes, setReturnNotes] = useState('')
  const [showMovements, setShowMovements] = useState(null)
  const [movements, setMovements] = useState([])
  const [movementsLoading, setMovementsLoading] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [pools, setPools] = useState({})
  // Peg sizes each bottle pours (reverse of menu_items.inventory_item_id).
  const [pours, setPours] = useState({})
  const [adjustForm, setAdjustForm] = useState({ movement_type: 'in', stock_full: '', stock_open_ml: '', notes: '', supplier: '', invoice: '' })
  const emptyForm = { name: '', display_name: '', category: 'Whisky', stock_full: '', stock_open_ml: '', unit: 'Bottles', min_stock_level: '', cost_per_unit: '', is_liquor: true, bottle_size_ml: '750', case_size: '', commission_type: 'fixed', commission_value: '', excise_class: '', origin: '', scm_item_code: '', counter_par: '', counter_auto: false }
  const [form, setForm] = useState(emptyForm)
  // Operator-facing name — display_name wins, falls back to the legal name.
  const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')

  // Category -> suggested excise classification (mirrors backfill mapping).
  // Applied on category change; user can still override via the selects.
  const EXCISE_SUGGEST = {
    'Whisky': { excise_class: 'spirits', origin: 'im' }, 'Vodka': { excise_class: 'spirits', origin: 'im' },
    'Rum': { excise_class: 'spirits', origin: 'im' }, 'Gin': { excise_class: 'spirits', origin: 'im' },
    'Brandy': { excise_class: 'spirits', origin: 'im' }, 'Scotch': { excise_class: 'spirits', origin: 'imp' },
    'Breezer': { excise_class: 'mild', origin: 'im' }, 'Liquor': { excise_class: 'spirits', origin: 'imp' },
    'Wines': { excise_class: 'wine', origin: 'im' }, 'Wine': { excise_class: 'wine', origin: 'im' },
    'Strong Beer': { excise_class: 'fermented', origin: 'im' }, 'Beer': { excise_class: 'fermented', origin: 'im' },
    'Mild Beer': { excise_class: 'mild', origin: 'im' },
  }
  const onCategoryChange = (v) => setForm(f => ({ ...f, category: v, ...(EXCISE_SUGGEST[v] || {}) }))
  const [lastUpdated, setLastUpdated] = useState(Date.now())

  const load = useCallback(async ({ showSpinner = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true

    if (showSpinner) setLoading(true)

    try {
      const [inv, cats, counter, poolList, menuRows] = await Promise.all([
        window.api.inventory.getAll('liquor'),
        window.api.inventory.getCategories(),
        window.api.inventory.getCounterStatus(),
        hideNonTp ? Promise.resolve([]) : (window.api.inventory.getStockPools ? window.api.inventory.getStockPools() : Promise.resolve([])),
        window.api.menu?.getItems ? window.api.menu.getItems() : Promise.resolve([]),
      ])
      setItems(inv)
      setCounterStatus(Array.isArray(counter) ? counter : [])
      const poolMap = {}
      ;(Array.isArray(poolList) ? poolList : []).forEach(p => { poolMap[p.inventory_item_id] = p })
      setPools(poolMap)
      // Pour map: bottle → peg ml sizes that drain it (sorted).
      const pourMap = {}
      ;(Array.isArray(menuRows) ? menuRows : []).forEach(m => {
        if (!m.inventory_item_id) return
        (pourMap[m.inventory_item_id] = pourMap[m.inventory_item_id] || { pegs: [], sealed: 0 })
        if (m.peg_size_ml) pourMap[m.inventory_item_id].pegs.push(Number(m.peg_size_ml))
        else pourMap[m.inventory_item_id].sealed++
      })
      Object.values(pourMap).forEach(p => p.pegs.sort((a, b) => a - b))
      setPours(pourMap)
      setCategories(['all', ...cats.filter(c => c !== 'General')])
      setLastUpdated(Date.now())
    } finally {
      if (showSpinner) setLoading(false)
      refreshInFlightRef.current = false
    }
  }, [hideNonTp])

  useEffect(() => { load({ showSpinner: true }) }, [load])

  // Auto-refresh every 30 seconds
  useEffect(() => {
    const interval = setInterval(() => load(), 15000)
    return () => {
      clearInterval(interval)
    }
  }, [load])

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error('Brand name is required'); return }
    const data = {
      ...form,
      current_stock: joinBottleStock(form.stock_full, form.stock_open_ml, form.bottle_size_ml),
      min_stock_level: parseFloat(form.min_stock_level) || 0, 
      cost_per_unit: parseFloat(form.cost_per_unit) || 0, 
      bottle_size_ml: parseInt(form.bottle_size_ml) || 750,
      case_size: form.case_size === '' || form.case_size == null ? null : parseInt(form.case_size) || null,
      commission_type: form.commission_type || 'fixed',
      commission_value: parseFloat(form.commission_value) || 0,
      is_liquor: true 
    }
    if (editItem) {
      const r = await window.api.inventory.update(editItem.id, data)
      if (!r.success) { toast.error(r.error); return }
      toast.success('Item updated')
    } else {
      const r = await window.api.inventory.add(data)
      if (!r.success) { toast.error(r.error); return }
      toast.success('Item added')
    }
    setShowAdd(false); setEditItem(null)
    setForm(emptyForm)
    load()
  }

  const handleDelete = async () => {
    setDeleting(true)
    const r = await window.api.inventory.delete(deleteTarget.id)
    setDeleting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Item deleted'); setDeleteTarget(null); load()
  }

  const handleZeroAll = async () => {
    setZeroing(true)
    const r = await window.api.inventory.zeroAll('bar', user?.id)
    setZeroing(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(`Stock zeroed for ${r.count} item${r.count !== 1 ? 's' : ''}`)
    setShowZeroConfirm(false)
    load()
  }

  const handleAdjust = async () => {
    if (!adjustForm.stock_full && !adjustForm.stock_open_ml) { toast.error('Quantity is required'); return }
    let notes = adjustForm.notes || ''
    if (adjustForm.movement_type === 'in' && (adjustForm.supplier || adjustForm.invoice)) {
      const parts = []
      if (adjustForm.supplier) parts.push(`Supplier: ${adjustForm.supplier}`)
      if (adjustForm.invoice) parts.push(`Invoice: ${adjustForm.invoice}`)
      if (parts.length > 0) notes = notes ? `${notes} | ${parts.join(', ')}` : parts.join(', ')
    }
    const r = await window.api.inventory.adjust({
      inventory_item_id: showAdjust.id,
      movement_type: adjustForm.movement_type,
      quantity: joinBottleStock(adjustForm.stock_full, adjustForm.stock_open_ml, showAdjust.bottle_size_ml),
      notes,
      created_by: user?.id,
      reason: adjustForm.reason || null,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success('Stock adjusted'); setShowAdjust(null)
    setAdjustForm({ movement_type: 'in', stock_full: '', stock_open_ml: '', notes: '', supplier: '', invoice: '', reason: '' }); load()
  }

  const openEdit = (item) => {
    setEditItem(item);
    const split = splitBottleStock(item.current_stock, item.bottle_size_ml)
    setForm({
      name: item.name,
      category: item.category,
      stock_full: split.full,
      stock_open_ml: split.openMl,
      unit: item.unit,
      min_stock_level: String(item.min_stock_level),
      cost_per_unit: String(item.cost_per_unit || ''),
      is_liquor: true,
      bottle_size_ml: String(item.bottle_size_ml || 750),
      case_size: item.case_size ?? '',
      commission_type: item.commission_type || 'fixed',
      commission_value: String(item.commission_value || ''),
      excise_class: item.excise_class || '',
      origin: item.origin || '',
      scm_item_code: item.scm_item_code || '',
      display_name: item.display_name || '',
      counter_par: item.counter_par ?? '',
      counter_auto: !!item.counter_auto
    });
    setShowAdd(true)
  }

  const handleIssueToCounter = async () => {
    const qty = parseFloat(issueQty)
    if (!qty || qty <= 0) {
      toast.error('Enter a valid quantity')
      return
    }
    if (qty > showIssueModal.store_stock) {
      toast.error(
        `Cannot issue more than ${showIssueModal.store_stock.toFixed(2)} bottles from store`
      )
      return
    }

    const r = await window.api.inventory.issueToCounter({
      inventory_item_id: showIssueModal.id,
      quantity: qty,
      notes: issueNotes || 'Issued to bar counter',
      created_by: user?.id,
    })

    if (!r.success) {
      toast.error(r.error)
      return
    }

    toast.success(
      `${qty} bottle(s) of ${dn(showIssueModal)} issued to counter`
    )
    setShowIssueModal(null)
    setIssueQty('')
    setIssueNotes('')
    load()
  }

  // Return unsold counter stock back to store (end-of-day reconciliation)
  const handleReturnToStore = async () => {
    const qty = parseFloat(returnQty)
    if (!qty || qty <= 0) { toast.error('Enter a valid quantity'); return }
    if (qty > showReturnModal.counter_stock) {
      toast.error(`Cannot return more than ${showReturnModal.counter_stock.toFixed(2)} bottles from counter`)
      return
    }
    const r = await window.api.inventory.returnToStore({
      inventory_item_id: showReturnModal.id,
      quantity: qty,
      notes: returnNotes || 'Returned to store',
      created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${qty} bottle(s) of ${dn(showReturnModal)} returned to store`)
    setShowReturnModal(null); setReturnQty(''); setReturnNotes(''); load()
  }

  // Issue modal — prefills "to par" when the item has a counter_par and
  // sits below it, so the common case is open -> press Issue.
  const openIssueModal = (item) => {
    setShowIssueModal(item)
    const par = Number(item.counter_par) || 0
    const shortfall = par > 0 ? Math.ceil(par - (Number(item.counter_stock) || 0)) : 0
    setIssueQty(shortfall > 0 ? String(shortfall) : '')
    setIssueNotes('')
    setParDraft(item.counter_par ?? '')
    setParAutoDraft(!!item.counter_auto)
  }

  // Inline par setter inside the issue modal — writes only the two par
  // columns, then updates the open modal + list so the "to par" math
  // reflects the new value immediately.
  const saveCounterPar = async () => {
    const par = parDraft === '' ? null : Number(parDraft)
    const r = await window.api.inventory.setCounterPar(showIssueModal.id, par, parAutoDraft ? 1 : 0)
    if (!r.success) { toast.error(r.error); return }
    toast.success(par > 0 ? `Counter par set to ${par} btl${parAutoDraft ? ' + auto-replenish' : ''}` : 'Counter par cleared')
    setShowIssueModal(m => m ? { ...m, counter_par: par, counter_auto: parAutoDraft ? 1 : 0 } : m)
    load()
  }

  // One-click "up to par" on a row — same whole-bottle store cap as the
  // bulk path, skips the modal entirely.
  const issueToPar = async (item) => {
    const qty = Math.min(
      Math.ceil((Number(item.counter_par) || 0) - (Number(item.counter_stock) || 0)),
      Math.floor(Number(item.store_stock) || 0)
    )
    if (qty <= 0) { toast.error('Store has no stock to issue'); return }
    const r = await window.api.inventory.issueToCounter({
      inventory_item_id: item.id, quantity: qty,
      notes: `Issued to par (${item.counter_par})`, created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${qty} bottle(s) of ${dn(item)} issued to counter`)
    load()
  }

  // Bulk: top every below-par brand up to its counter_par in one shot.
  const handleIssueAllToPar = async () => {
    setParIssuing(true)
    const r = await window.api.inventory.issueAllToPar(user?.id)
    setParIssuing(false)
    if (!r.success) { toast.error(r.error); return }
    const bottles = (r.issued || []).reduce((s, i) => s + i.qty, 0)
    toast.success(`Issued ${bottles} bottle(s) to par across ${(r.issued || []).length} brand(s)` + (r.skipped?.length ? ` · ${r.skipped.length} skipped (store empty)` : ''))
    setShowParConfirm(false)
    load()
  }

  // Sell-order switch — which pool sales drain first for a brand. Writes
  // a dated marker movement, so earlier days keep their own order.
  const togglePoolPriority = async (item) => {
    const cur = pools[item.id]?.priority || 'ntp'
    const next = cur === 'tp' ? 'ntp' : 'tp'
    const r = await window.api.inventory.setPoolPriority(item.id, next, user?.id)
    if (!r?.success) { toast.error(r?.error || 'Failed to change sell order'); return }
    toast.success(`${dn(item)}: sales will use ${next === 'tp' ? 'TP' : 'non-TP'} stock first`)
    load()
  }

  const bulkSetPoolPriority = async (mode) => {
    let changed = 0
    for (const item of items) {
      if ((pools[item.id]?.priority || 'ntp') === mode) continue
      const r = await window.api.inventory.setPoolPriority(item.id, mode, user?.id)
      if (r?.success) changed++
    }
    toast.success(`Sell order set to ${mode === 'tp' ? 'TP' : 'non-TP'} first for ${changed} brand${changed !== 1 ? 's' : ''}`)
    load()
  }

  const allTpFirst = items.length > 0 && items.every(i => (pools[i.id]?.priority || 'ntp') === 'tp')
  const allNtpFirst = items.length > 0 && items.every(i => (pools[i.id]?.priority || 'ntp') === 'ntp')

  // Per-item stock movement audit log
  const openMovements = async (item) => {
    setShowMovements(item); setMovementsLoading(true); setMovements([])
    try {
      const res = await window.api.inventory.getMovements(item.id, 100)
      setMovements(Array.isArray(res) ? res : [])
    } catch { setMovements([]) }
    setMovementsLoading(false)
  }

  const totalBottles = items.reduce((sum, i) => sum + (i.current_stock || 0), 0)
  const totalValue = items.reduce((sum, i) => sum + ((i.current_stock || 0) * (i.cost_per_unit || 0)), 0)
  const lowStockCount = items.filter(i => i.current_stock <= i.min_stock_level).length
  const counterEmptyCount = items.filter(i => i.counter_stock <= 0).length
  // Below par: items with a counter_par whose counter stock sits under it
  // — the replenish queue (replaces the old min_stock_level proxy, which
  // measured the wrong thing).
  const belowParCount = counterStatus.filter(i => (Number(i.counter_par) || 0) > 0 && Number(i.counter_stock) < Number(i.counter_par)).length

  // Filtered list — shared by the table render and arrow-key nav
  const filteredItems = items.filter(i => {
    const q = search.trim().toLowerCase()
    if (q && !(`${i.name} ${i.display_name || ''} ${i.category} ${i.brand || ''}`.toLowerCase().includes(q))) return false
    return filter === 'all' || (filter === 'low' ? i.current_stock <= i.min_stock_level : filter === 'counterLow' ? ((Number(i.counter_par) || 0) > 0 && i.counter_stock < i.counter_par) : i.category === filter)
  })

  // Unified export doc — mirrors the on-screen filtered table exactly.
  const filterLabel = filter === 'all' ? 'All Liquor' : filter === 'low' ? 'Low Stock' : filter === 'counterLow' ? 'Below Par' : filter
  const stockDoc = reportDoc({
    title: 'Bar Stock',
    subtitle: 'Liquor store & counter stock',
    meta: [
      ['Filter', filterLabel],
      ...(search.trim() ? [['Search', search.trim()]] : []),
      ['Items', filteredItems.length],
      ['Est. Value', `${currency}${totalValue.toFixed(2)}`],
    ],
    head: [
      { label: 'Brand' }, { label: 'Category' }, { label: 'Size', right: true },
      { label: 'Store', right: true }, { label: 'Counter', right: true },
      { label: 'Total', right: true }, { label: 'Min', right: true }, { label: 'Health' },
    ],
    rows: filteredItems.map(i => [
      dn(i), i.category, `${i.bottle_size_ml}ml`,
      Number(i.store_stock).toFixed(2), Number(i.counter_stock).toFixed(2) + (Number(i.counter_par) > 0 ? ` / ${i.counter_par}` : ''),
      Number(i.current_stock).toFixed(2), i.min_stock_level, healthText(i),
    ]),
    foot: [[
      'Total', '', '',
      filteredItems.reduce((s, i) => s + (i.store_stock || 0), 0).toFixed(2),
      filteredItems.reduce((s, i) => s + (i.counter_stock || 0), 0).toFixed(2),
      filteredItems.reduce((s, i) => s + (i.current_stock || 0), 0).toFixed(2),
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
      { label: 'Type' }, { label: 'Qty', right: true }, { label: 'Notes' },
      { label: 'Date' }, { label: 'By' },
    ],
    rows: movements.map(m => [
      (m.movement_type || m.type || '').replace(/_/g, ' '),
      `${['in', 'return_to_store', 'purchase'].includes(m.movement_type) ? '+' : '-'}${Math.abs(Number(m.quantity) || 0)}`,
      m.notes || '—',
      m.created_at ? String(m.created_at).slice(0, 16) : '—',
      m.created_by_name || '—',
    ]),
  }) : null

  // Arrow-key nav — ↑/↓ move the highlighted row, Enter opens edit.
  // The window listener covers non-input focus; the search input carries its
  // own onKeyDown so arrows work while typing too. Modals block both.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, filter])
  const modalOpen = showAdd || editItem || showAdjust || showIssueModal || showReturnModal || showMovements || deleteTarget || showZeroConfirm || showOpening
  const navSearchKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredItems.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (filteredItems[idx]) { e.preventDefault(); openEdit(filteredItems[idx]) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (modalOpen) return
      if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredItems.length - 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
      else if (e.key === 'Enter' && highlightedIdx >= 0 && filteredItems[highlightedIdx]) { e.preventDefault(); openEdit(filteredItems[highlightedIdx]) }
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
    <div className="flex flex-col h-full overflow-hidden bg-slate-100">
      <TopBar
        title="Bar Stock"
        subtitle="Liquor and drink inventory"
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 mr-2">
              <div className={`w-2 h-2 rounded-full ${Date.now() - lastUpdated < 60000 ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span className="text-xs font-semibold text-gray-600">
                Updated {format(lastUpdated, 'h:mm:ss a')}
              </span>
            </div>
            <ExportMenu doc={stockDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            {!hideNonTp && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wide">Sell first</span>
              <div className="flex rounded-lg border border-gray-300 overflow-hidden bg-white shadow-sm">
                <button
                  onClick={() => bulkSetPoolPriority('ntp')}
                  title="All brands: sales consume non-TP (direct purchase) stock first"
                  className={`px-3 py-1.5 text-[11px] font-extrabold transition-colors ${allNtpFirst ? 'bg-rose-600 text-white' : 'text-rose-700 hover:bg-rose-50'}`}
                >NTP first</button>
                <button
                  onClick={() => bulkSetPoolPriority('tp')}
                  title="All brands: sales consume TP (excise-tracked) stock first"
                  className={`px-3 py-1.5 text-[11px] font-extrabold border-l border-gray-300 transition-colors ${allTpFirst ? 'bg-indigo-600 text-white' : 'text-indigo-700 hover:bg-indigo-50'}`}
                >TP first</button>
              </div>
            </div>
            )}
            {belowParCount > 0 && (
              <Button size="sm" icon={ArrowUp} onClick={() => setShowParConfirm(true)}
                title="Top every below-par brand up to its counter level — whole bottles from store">
                Issue to par · {belowParCount}
              </Button>
            )}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load()}>Refresh</Button>
            <button onClick={() => setShowOpening(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm shadow-violet-200 transition-colors">
              <ClipboardPaste className="w-3.5 h-3.5" /> Opening Stock
            </button>
            <Button variant="danger" size="sm" icon={AlertTriangle} onClick={() => setShowZeroConfirm(true)}>Zero Stock</Button>
            <Button size="sm" icon={Plus} onClick={() => { setEditItem(null); setShowAdd(true) }}>Add Item</Button>
          </div>
        }
      />

      {/* Summary stat cards */}
      <div className="px-6 pt-4 pb-3 grid grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex items-center gap-3">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${totalBottles < 0 ? 'bg-red-100' : 'bg-indigo-100'}`}>
            <Wine className={`w-5 h-5 ${totalBottles < 0 ? 'text-red-600' : 'text-indigo-600'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Total Bottles</div>
            <div className={`text-2xl font-extrabold tabular-nums leading-tight ${totalBottles < 0 ? 'text-red-600' : 'text-gray-900'}`}>{totalBottles.toFixed(2)}</div>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex items-center gap-3">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${totalValue < 0 ? 'bg-red-100' : 'bg-amber-100'}`}>
            <IndianRupee className={`w-5 h-5 ${totalValue < 0 ? 'text-red-600' : 'text-amber-600'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Estimated Value</div>
            <div className={`text-2xl font-extrabold tabular-nums leading-tight ${totalValue < 0 ? 'text-red-600' : 'text-gray-900'}`}>{currency}{totalValue.toFixed(2)}</div>
          </div>
        </div>
        <button
          onClick={() => setFilter('low')}
          title="Show low-stock items"
          className={`bg-white rounded-2xl border shadow-sm p-4 flex items-center gap-3 text-left transition-all ${filter==='low' ? 'border-red-400 ring-2 ring-red-200' : 'border-gray-200 hover:border-red-300'}`}
        >
          <div className="w-11 h-11 rounded-xl bg-red-100 flex items-center justify-center flex-shrink-0">
            <AlertTriangle className="w-5 h-5 text-red-600" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Below Minimum</div>
            <div className="text-2xl font-extrabold text-red-600 leading-tight">{lowStockCount} <span className="text-sm font-bold text-gray-500">items</span></div>
          </div>
        </button>
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex items-center gap-3">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${counterEmptyCount > 0 ? 'bg-red-100' : 'bg-emerald-100'}`}>
            <Store className={`w-5 h-5 ${counterEmptyCount > 0 ? 'text-red-600' : 'text-emerald-600'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Counter Empty</div>
            <div className={`text-2xl font-extrabold leading-tight ${counterEmptyCount > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{counterEmptyCount} <span className="text-sm font-bold text-gray-500">items</span></div>
          </div>
        </div>
      </div>

      {/* Filters card */}
      <div className="px-6 pb-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={navSearchKey}
                placeholder="Search brand or category… (↑↓ Enter)"
                className="pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 w-64"
              />
            </div>
            <button
              onClick={() => setFilter('all')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter==='all' ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
            >All Liquor <span className="opacity-60">· {items.length}</span></button>
            <button
              onClick={() => setFilter('low')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter==='low' ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
            >Low Stock</button>
            <button
              onClick={() => setFilter('counterLow')}
              title="Items below their counter par level"
              className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter==='counterLow' ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
            >Below Par{belowParCount > 0 ? ` · ${belowParCount}` : ''}</button>
            {categories.filter(c=>c!=='all').map(c => (
              <button key={c} onClick={() => setFilter(c)}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter===c ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
              >{c} <span className="opacity-60">· {items.filter(i => i.category === c).length}</span></button>
            ))}
          </div>
          {!hideNonTp && (
          <div className="mt-2.5 pt-2 border-t border-gray-100 text-[11px] text-gray-500 flex items-center gap-1.5">
            <span className="font-extrabold text-indigo-700">TP</span> excise-tracked stock
            <span className="text-gray-300">·</span>
            <span className="font-extrabold text-rose-700">NTP</span> direct purchase — never in excise
            <span className="text-gray-300">·</span>
            <span className="font-bold text-gray-700">Sell order</span> = which pool drains first on sale
          </div>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto px-6 pb-6">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm">
            <EmptyState icon={Wine} title="No liquor items" description="Add your first liquor item to start tracking bar stock" action={() => setShowAdd(true)} actionLabel="Add Item" actionIcon={Plus} />
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <table className="w-full min-w-[1100px]">
            <thead>
              <tr className="bg-slate-50 border-b border-gray-200">
                {['Brand Name','Category','Bottle Size','Store Stock','Counter Stock','Total','Min Stock Level','Health','Actions'].map(h => (
                  <th key={h} className="text-left px-5 py-3 text-[11px] font-extrabold text-gray-600 uppercase tracking-wider sticky top-0 bg-slate-50 z-10">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredItems.map((item, idx) => (
                <tr key={item.id} data-row-idx={idx} className={`transition-colors group ${
                  idx === highlightedIdx ? 'ring-2 ring-inset ring-amber-400 bg-amber-50/60' :
                  item.store_stock < 0 || item.counter_stock < 0
                    ? 'bg-red-50/70 hover:bg-red-50'
                    : item.current_stock <= 0
                    ? 'bg-slate-50/60 hover:bg-slate-50 opacity-70'
                    : 'hover:bg-slate-50'
                }`}>
                  <td className={`px-5 py-3.5 border-l-4 ${
                    item.store_stock < 0 || item.counter_stock < 0 || item.current_stock <= 0
                      ? 'border-red-500'
                      : item.current_stock <= item.min_stock_level
                      ? 'border-red-400'
                      : item.current_stock <= item.min_stock_level * 1.5
                      ? 'border-amber-400'
                      : 'border-emerald-500'
                  }`}>
                    <div className="text-[15px] font-bold text-gray-900" title={item.display_name && item.display_name !== item.name ? `Excise: ${item.name}` : undefined}>{dn(item)}</div>
                    {pours[item.id] && (pours[item.id].pegs.length > 0 || pours[item.id].sealed > 0) && (
                      <div className="text-[9px] font-bold text-violet-500 mt-0.5 tracking-wide">
                        {pours[item.id].pegs.length > 0 && `Pours: ${pours[item.id].pegs.join('·')}ml`}
                        {pours[item.id].pegs.length > 0 && pours[item.id].sealed > 0 && ' + '}
                        {pours[item.id].sealed > 0 && 'sealed bottle'}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-sm font-medium text-gray-700">{item.category}</td>
                  <td className="px-5 py-3.5 text-sm font-medium text-gray-700">
                    {item.bottle_size_ml}ml
                    {item.case_size ? <span className="text-[10px] font-bold text-gray-400"> · cs {item.case_size}</span> : null}
                  </td>
                  <td className="px-5 py-3.5">
                    <div style={{
                      display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                      background: item.store_stock < 0 ? '#fef2f2' : item.store_stock === 0 ? '#f9fafb' : '#f0f9ff',
                      border: `1.5px solid ${item.store_stock < 0 ? '#fecaca' : item.store_stock === 0 ? '#e5e7eb' : '#bae6fd'}`,
                      borderRadius: '8px', padding: '4px 10px', minWidth: '64px', textAlign: 'center',
                    }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: '800', fontSize: '16px', color: item.store_stock < 0 ? '#dc2626' : item.store_stock === 0 ? '#6b7280' : '#0369a1', lineHeight: 1.2 }}>
                        {item.store_stock.toFixed(2)}
                      </span>
                      <span style={{ fontSize: '10px', fontWeight: '700', color: item.store_stock < 0 ? '#dc2626' : '#4b5563', marginTop: '1px' }}>
                        {item.store_stock < 0 ? 'NEGATIVE' : 'btl'}
                      </span>
                      {item.store_stock > 0 && (() => { const s = splitBottleStock(item.store_stock, item.bottle_size_ml); return s.openMl > 0 ? <span style={{ fontSize: '9px', fontWeight: '700', color: '#0369a1' }}>+{s.openMl}ml open</span> : null })()}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    {(() => {
                      const par = Number(item.counter_par) || 0
                      const belowPar = par > 0 && Number(item.counter_stock) < par
                      const warn = item.counter_stock > 0 && (par > 0 ? belowPar : item.counter_stock <= item.min_stock_level)
                      const tone = item.counter_stock < 0 ? 'neg' : item.counter_stock === 0 || warn ? 'warn' : 'ok'
                      return (
                        <div>
                          <div style={{
                            display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                            background: tone === 'neg' ? '#fef2f2' : tone === 'warn' ? '#fffbeb' : '#f0fdf4',
                            border: `1.5px solid ${tone === 'neg' ? '#fecaca' : tone === 'warn' ? '#fde68a' : '#bbf7d0'}`,
                            borderRadius: '8px', padding: '4px 10px', minWidth: '64px', textAlign: 'center',
                          }}>
                            <span style={{ fontFamily: 'monospace', fontWeight: '800', fontSize: '16px', color: tone === 'neg' ? '#dc2626' : tone === 'warn' ? '#b45309' : '#15803d', lineHeight: 1.2 }}>
                              {item.counter_stock.toFixed(2)}
                            </span>
                            <span style={{ fontSize: '10px', fontWeight: '700', color: tone === 'neg' ? '#dc2626' : tone === 'warn' ? '#b45309' : '#4b5563', marginTop: '1px' }}>
                              {item.counter_stock < 0 ? 'NEGATIVE' : item.counter_stock === 0 ? 'EMPTY' : 'btl'}{par > 0 ? ` / par ${par}` : ''}
                            </span>
                            {item.counter_stock > 0 && (() => { const s = splitBottleStock(item.counter_stock, item.bottle_size_ml); return s.openMl > 0 ? <span style={{ fontSize: '9px', fontWeight: '700', color: '#15803d' }}>+{s.openMl}ml open</span> : null })()}
                          </div>
                          {par > 0 && (
                            <div className="mt-1 h-1 w-16 rounded-full bg-gray-200 overflow-hidden"
                              title={`Counter par ${par} btl${item.counter_auto ? ' · auto-replenish ON' : ''}`}>
                              <div className={`h-full rounded-full ${tone === 'neg' ? 'bg-red-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                style={{ width: `${Math.min(100, Math.max(0, (Number(item.counter_stock) / par) * 100))}%` }} />
                            </div>
                          )}
                        </div>
                      )
                    })()}
                  </td>
                  <td className="px-5 py-3.5">
                    <div style={{
                      display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                      background: item.current_stock < 0 ? '#fef2f2' : '#f9fafb',
                      border: `1.5px solid ${item.current_stock < 0 ? '#fecaca' : '#e5e7eb'}`,
                      borderRadius: '8px', padding: '4px 10px', minWidth: '52px', textAlign: 'center',
                    }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: '800', fontSize: '16px', color: item.current_stock < 0 ? '#dc2626' : item.current_stock === 0 ? '#6b7280' : '#1f2937', lineHeight: 1.2 }}>
                        {item.current_stock.toFixed(2)}
                      </span>
                      <span style={{ fontSize: '10px', fontWeight: '700', color: '#4b5563', marginTop: '1px' }}>btl</span>
                      {item.current_stock > 0 && (() => { const s = splitBottleStock(item.current_stock, item.bottle_size_ml); return s.openMl > 0 ? <span style={{ fontSize: '9px', fontWeight: '700', color: '#4b5563' }}>+{s.openMl}ml open</span> : null })()}
                    </div>
                    {!hideNonTp && pools[item.id] && item.current_stock > 0 && (() => {
                      const tpQ = Number(pools[item.id].tp) || 0
                      const ntpQ = Number(pools[item.id].non_tp) || 0
                      const tot = tpQ + ntpQ
                      const tpPct = tot > 0 ? (tpQ / tot) * 100 : 100
                      const isTp = pools[item.id].priority === 'tp'
                      return (
                        <div className="mt-2 w-36">
                          {/* Proportional TP/NTP split bar */}
                          <div className="flex h-5 rounded-md overflow-hidden border border-gray-300 text-[9px] font-extrabold" title={`TP ${tpQ.toFixed(2)} · NTP ${ntpQ.toFixed(2)}`}>
                            {tpQ > 0.0005 && (
                              <div className="bg-indigo-200 text-indigo-900 flex items-center justify-center px-1 truncate" style={{ width: `${tpPct}%` }}>TP {tpQ.toFixed(1)}</div>
                            )}
                            {ntpQ > 0.0005 && (
                              <div className="bg-rose-200 text-rose-900 flex items-center justify-center px-1 truncate" style={{ width: `${100 - tpPct}%` }}>NTP {ntpQ.toFixed(1)}</div>
                            )}
                          </div>
                          {/* Segmented sell-order switch */}
                          <div className="mt-1 flex rounded-md overflow-hidden border border-gray-300 text-[10px] font-extrabold">
                            <button
                              onClick={() => !isTp || togglePoolPriority(item)}
                              title={!isTp ? 'Active — sales drain non-TP (direct) stock first' : 'Switch: sales drain non-TP stock first'}
                              className={`flex-1 py-1 transition-colors ${!isTp ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 hover:bg-rose-100'}`}
                            >NTP first</button>
                            <button
                              onClick={() => isTp || togglePoolPriority(item)}
                              title={isTp ? 'Active — sales drain TP (excise) stock first' : 'Switch: sales drain TP stock first'}
                              className={`flex-1 py-1 border-l border-gray-300 transition-colors ${isTp ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
                            >TP first</button>
                          </div>
                        </div>
                      )
                    })()}
                  </td>
                  <td className="px-5 py-3.5 text-sm font-semibold text-gray-800">{item.min_stock_level}</td>
                  <td className="px-5 py-3.5"><HealthBadge item={item} /></td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-1.5">
                      {(Number(item.counter_par) || 0) > 0 && Number(item.counter_stock) < Number(item.counter_par) && (
                        <button
                          onClick={() => issueToPar(item)}
                          disabled={item.store_stock <= 0}
                          title={`Top up to par (${item.counter_par} btl) — one click, no modal`}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-extrabold flex items-center gap-0.5 transition-colors bg-amber-500 text-white hover:bg-amber-600 shadow-sm disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none disabled:cursor-not-allowed"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />{item.counter_par}
                        </button>
                      )}
                      <button
                        onClick={() => item.store_stock > 0 && openIssueModal(item)}
                        disabled={item.store_stock <= 0}
                        title={item.store_stock <= 0 ? 'No store stock available to issue' : 'Issue to Counter'}
                        className="px-3 py-1.5 rounded-lg text-[12px] font-bold flex items-center gap-1 transition-colors bg-blue-600 text-white hover:bg-blue-700 shadow-sm disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none disabled:cursor-not-allowed"
                      >
                        <ArrowRight className="w-3.5 h-3.5" /> Issue
                      </button>
                      <button
                        onClick={() => item.counter_stock > 0 && setShowReturnModal(item)}
                        disabled={item.counter_stock <= 0}
                        title={item.counter_stock <= 0 ? 'No counter stock to return' : 'Return to Store'}
                        className="px-3 py-1.5 rounded-lg text-[12px] font-bold flex items-center gap-1 transition-colors bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none disabled:cursor-not-allowed"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" /> Return
                      </button>
                      <div className="flex items-center gap-1">
                        <button onClick={() => openMovements(item)} title="Stock History"
                          className="w-7 h-7 rounded-lg flex items-center justify-center bg-indigo-100 text-indigo-700 hover:bg-indigo-600 hover:text-white transition-colors">
                          <History className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => setShowAdjust(item)} title="Adjust Stock"
                          className="w-7 h-7 rounded-lg flex items-center justify-center bg-sky-100 text-sky-700 hover:bg-sky-600 hover:text-white transition-colors">
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => openEdit(item)} title="Edit"
                          className="w-7 h-7 rounded-lg flex items-center justify-center bg-amber-100 text-amber-700 hover:bg-amber-500 hover:text-white transition-colors">
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => setDeleteTarget(item)} title="Delete"
                          className="w-7 h-7 rounded-lg flex items-center justify-center bg-red-100 text-red-600 hover:bg-red-600 hover:text-white transition-colors">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>

      {/* Add/Edit modal */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditItem(null) }} title={editItem ? 'Edit Liquor Item' : 'Add Liquor Item'} size="3xl" onEnter={handleSave}
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null) }}>Cancel</Button><Button onClick={handleSave}>{editItem ? 'Save' : 'Add Item'}</Button></>}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2"><Input label="Brand Name (excise / SCM) *" placeholder="e.g., Johnnie Walker Black Label" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
          <div className="col-span-2"><Input label="Short Name — shown on screens" placeholder="Optional · leave blank to use the brand name" value={form.display_name || ''} onChange={e => setForm(f=>({...f,display_name:e.target.value}))} /></div>
          <Input label="Category" placeholder="e.g., Whisky" value={form.category} onChange={e => onCategoryChange(e.target.value)} />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Bottle Size (ml) *</label>
            <div className="flex gap-2 mb-2 flex-wrap">
              {[60, 90, 180, 275, 330, 375, 500, 650, 750, 1000, 2000].map(size => (
                <button key={size} onClick={() => setForm(f => { const cs = caseSizeFor(size, { name: f.name, origin: f.origin }); return { ...f, bottle_size_ml: String(size), ...(f.case_size === '' || f.case_size == null ? { case_size: cs ? String(cs) : '' } : {}) } })} 
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${form.bottle_size_ml === String(size) ? 'bg-indigo-500 text-white border-indigo-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                  {size}ml
                </button>
              ))}
            </div>
            <Input type="number" placeholder="Or enter custom size" value={form.bottle_size_ml} onChange={e => setForm(f => { const cs = caseSizeFor(e.target.value, { name: f.name, origin: f.origin }); return { ...f, bottle_size_ml: e.target.value, ...(f.case_size === '' || f.case_size == null ? { case_size: cs ? String(cs) : '' } : {}) } })} />
          </div>
          <Input label="Case size — bottles per case" type="number" min="1" step="1" placeholder="auto from bottle size (750ml → 12)" value={form.case_size} onChange={e => setForm(f=>({...f,case_size:e.target.value}))} />
          <BottleStockInput
            label="Opening Stock"
            bottleSizeMl={form.bottle_size_ml}
            caseSize={Number(form.case_size) || caseSizeFor(form.bottle_size_ml, { name: form.name, origin: form.origin }) || editItem?.case_size}
            full={form.stock_full}
            openMl={form.stock_open_ml}
            onChange={v => setForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
          />
          <Input label="Min Stock Level (Bottles)" type="number" min="0" step="0.01" placeholder="0.00" value={form.min_stock_level} onChange={e => setForm(f=>({...f,min_stock_level:e.target.value}))} />
          <div>
            <Input label="Counter Par — bottles kept at counter" type="number" min="0" step="1" placeholder="e.g. 2 — blank = no rule" value={form.counter_par} onChange={e => setForm(f=>({...f,counter_par:e.target.value}))} />
            <label className="flex items-center gap-2 mt-1.5 cursor-pointer">
              <input type="checkbox" checked={!!form.counter_auto} disabled={!(Number(form.counter_par) > 0)}
                onChange={e => setForm(f=>({...f,counter_auto:e.target.checked}))} className="w-4 h-4 accent-amber-500" />
              <span className="text-xs font-semibold text-gray-600">Auto-replenish counter to par on sales{!(Number(form.counter_par) > 0) ? ' — set a par first' : ''}</span>
            </label>
          </div>
          <Input label="Cost Price per Bottle (₹)" type="number" min="0" step="0.01" placeholder="0.00" value={form.cost_per_unit} onChange={e => setForm(f=>({...f,cost_per_unit:e.target.value}))} />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Commission Type</label>
            <div className="flex gap-2">
              <button 
                onClick={() => setForm(f=>({...f,commission_type:'fixed'}))} 
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg border transition-all ${form.commission_type === 'fixed' ? 'bg-indigo-500 text-white border-indigo-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
              >
                Fixed ₹
              </button>
              <button 
                onClick={() => setForm(f=>({...f,commission_type:'percent'}))} 
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg border transition-all ${form.commission_type === 'percent' ? 'bg-indigo-500 text-white border-indigo-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
              >
                Percentage %
              </button>
            </div>
          </div>
          <Input 
            label={form.commission_type === 'fixed' ? 'Commission per Bottle (₹)' : 'Commission (%)'} 
            type="number" 
            min="0" 
            step="0.01" 
            placeholder="0.00" 
            value={form.commission_value} 
            onChange={e => setForm(f=>({...f,commission_value:e.target.value}))} 
          />
          {form.cost_per_unit && form.bottle_size_ml && form.commission_value && (
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-3">
              <div className="text-xs font-semibold text-purple-700 mb-2">Preview selling prices:</div>
              {[30, 60, 90, 180].map(peg => {
                const costPerMl = parseFloat(form.cost_per_unit) / parseInt(form.bottle_size_ml)
                const pegCost = costPerMl * peg
                let sellingPrice
                if (form.commission_type === 'percent') {
                  sellingPrice = pegCost * (1 + parseFloat(form.commission_value) / 100)
                } else {
                  const commissionPerMl = parseFloat(form.commission_value) / parseInt(form.bottle_size_ml)
                  const pegCommission = commissionPerMl * peg
                  sellingPrice = pegCost + pegCommission
                }
                return (
                  <div key={peg} className="flex justify-between text-xs py-1">
                    <span className="text-purple-600">{peg}ml:</span>
                    <span className="font-bold text-purple-900">₹{Math.round(sellingPrice)}</span>
                  </div>
                )
              })}
            </div>
          )}
          <Select label="Excise Class (FLR-4)" value={form.excise_class || ''} onChange={e => setForm(f=>({...f,excise_class:e.target.value}))}>
            <option value="">— Select (auto-fills from category) —</option>
            <option value="spirits">Spirits</option>
            <option value="wine">Wine</option>
            <option value="fermented">Fermented (Beer)</option>
            <option value="mild">Mild</option>
            <option value="bitters">Bitters</option>
          </Select>
          <Select label="Origin" value={form.origin || ''} onChange={e => setForm(f=>({...f,origin:e.target.value}))}>
            <option value="">— Default (IM) —</option>
            <option value="im">Indian Made (IM)</option>
            <option value="imp">Imported (Imp)</option>
          </Select>
          <Input label="SCM Item Code" placeholder="e.g., SCMLS0019503" value={form.scm_item_code || ''} onChange={e => setForm(f=>({...f,scm_item_code:e.target.value}))} />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-700">Liquor Item</label>
            <label className="flex items-center gap-2 cursor-pointer mt-1">
              <input type="checkbox" checked={form.is_liquor} disabled className="w-4 h-4 accent-purple-500" />
              <span className="text-sm text-gray-700">This is a liquor item (locked)</span>
            </label>
          </div>
        </div>
      </Modal>

      {/* Adjust Stock modal */}
      <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Adjust Stock — ${dn(showAdjust)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowAdjust(null)}>Cancel</Button><Button onClick={handleAdjust}>Apply Adjustment</Button></>}
      >
        <div className="space-y-4">
          <div className="bg-gray-50 rounded-xl p-3 text-sm">
            Current Stock: <span className="font-bold">{showAdjust?.current_stock?.toFixed(2) || 0} bottles</span>
          </div>
          <Select label="Movement Type" value={adjustForm.movement_type} onChange={e => setAdjustForm(f=>({...f,movement_type:e.target.value}))}>
            <option value="in">Stock In (bottles received)</option>
            <option value="out">Stock Out (manual removal)</option>
            <option value="adjustment">Set Exact Count</option>
          </Select>
          <BottleStockInput
            label={adjustForm.movement_type === 'adjustment' ? 'Exact Count' : 'Quantity'}
            bottleSizeMl={showAdjust?.bottle_size_ml}
            caseSize={showAdjust?.case_size}
            full={adjustForm.stock_full}
            openMl={adjustForm.stock_open_ml}
            onChange={v => setAdjustForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
            compact
          />
          {adjustForm.movement_type === 'in' && (
            <>
              <Input label="Supplier (optional)" placeholder="Supplier name" value={adjustForm.supplier} onChange={e => setAdjustForm(f=>({...f,supplier:e.target.value}))} />
              <Input label="Invoice Number (optional)" placeholder="Invoice #" value={adjustForm.invoice} onChange={e => setAdjustForm(f=>({...f,invoice:e.target.value}))} />
            </>
          )}
          {(adjustForm.movement_type === 'out' || adjustForm.movement_type === 'adjustment') && (
            <Select label="Reason (excise)" value={adjustForm.reason || ''} onChange={e => setAdjustForm(f=>({...f,reason:e.target.value}))}>
              <option value="">— General —</option>
              <option value="breakage">Breakage</option>
              <option value="uttage">Uttage / Wastage</option>
              <option value="correction">Stock Correction</option>
            </Select>
          )}
          <Input label="Notes" placeholder="Reason for adjustment" value={adjustForm.notes} onChange={e => setAdjustForm(f=>({...f,notes:e.target.value}))} />
        </div>
      </Modal>

      {/* Issue to Counter modal */}
      {showIssueModal && (() => {
        const parN = Number(showIssueModal.counter_par) || 0
        const toPar = Math.min(
          Math.max(0, Math.ceil(parN - (Number(showIssueModal.counter_stock) || 0))),
          Math.floor(Number(showIssueModal.store_stock) || 0)
        )
        return (
        <Modal
          isOpen={!!showIssueModal}
          onClose={() => {
            setShowIssueModal(null)
            setIssueQty('')
            setIssueNotes('')
          }}
          title={`Issue to Counter — ${dn(showIssueModal)}`}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowIssueModal(null)}>Cancel</Button>
              <Button onClick={handleIssueToCounter}>Issue to Counter</Button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{
              background: '#eff6ff',
              border: '1.5px solid #2563eb',
              borderRadius: '8px',
              padding: '10px 12px',
              fontSize: '12px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <span style={{ color: '#6b7280' }}>Store stock:</span>
                <span style={{ fontWeight: '700', color: '#111827' }}>
                  {showIssueModal.store_stock.toFixed(2)} bottles
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#6b7280' }}>Counter stock:</span>
                <span style={{ fontWeight: '700', color: '#111827' }}>
                  {showIssueModal.counter_stock.toFixed(2)} bottles
                </span>
              </div>
              {parN > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px' }}>
                  <span style={{ color: '#6b7280' }}>Counter par:</span>
                  <span style={{ fontWeight: '700', color: toPar > 0 ? '#b45309' : '#15803d' }}>
                    {parN} bottles{toPar > 0 ? ` — issue ${toPar}` : ' · at par'}
                  </span>
                </div>
              )}
            </div>

            {/* Par setter — always visible so the rule is discoverable right
                where stock gets issued; blank = manual only. */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '7px 10px' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#92400e', whiteSpace: 'nowrap' }}>Counter par</span>
              <input
                type="number" min="0" step="1" value={parDraft} placeholder="—"
                onChange={e => setParDraft(e.target.value)}
                style={{ width: '54px', padding: '3px 6px', fontSize: '12px', fontWeight: 700, border: '1px solid #e5e7eb', borderRadius: '6px', textAlign: 'center', outline: 'none' }}
              />
              <span style={{ fontSize: '10px', color: '#6b7280' }}>btl</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 600, color: '#78350f', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={parAutoDraft} disabled={!(Number(parDraft) > 0)}
                  onChange={e => setParAutoDraft(e.target.checked)} style={{ accentColor: '#f59e0b' }} />
                auto-reload
              </label>
              <button type="button" onClick={saveCounterPar}
                style={{ marginLeft: 'auto', padding: '4px 12px', fontSize: '11px', fontWeight: 800, borderRadius: '6px', border: 'none', background: '#f59e0b', color: '#fff', cursor: 'pointer' }}>
                Set
              </button>
            </div>

            <div>
              <label style={{
                display: 'block', fontSize: '12px',
                fontWeight: '600', color: '#374151', marginBottom: '6px'
              }}>
                Bottles to issue to counter *
              </label>
              <input
                type="number"
                min="0.5"
                step="0.5"
                max={showIssueModal.store_stock}
                placeholder="e.g. 6"
                value={issueQty}
                onChange={e => setIssueQty(e.target.value)}
                style={{
                  width: '100%', padding: '9px 12px',
                  border: '1.5px solid #e5e7eb', borderRadius: '8px',
                  fontSize: '14px', fontFamily: 'inherit', outline: 'none',
                }}
                autoFocus
              />
              {parseFloat(issueQty) > showIssueModal.store_stock && (
                <p style={{ fontSize: '11px', color: '#dc2626', marginTop: '4px' }}>
                  ⚠️ Cannot exceed store stock of{' '}
                  {showIssueModal.store_stock.toFixed(2)} bottles
                </p>
              )}
              <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                {[1, 2, 4].map(n => (
                  <button key={n} type="button" onClick={() => setIssueQty(String(n))}
                    style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 700, borderRadius: '999px', border: '1px solid #e5e7eb', background: issueQty === String(n) ? '#f59e0b' : '#fff', color: issueQty === String(n) ? '#fff' : '#374151' }}>{n}</button>
                ))}
                {toPar > 0 && (
                  <button type="button" onClick={() => setIssueQty(String(toPar))}
                    style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 800, borderRadius: '999px', border: '1px solid #f59e0b', background: '#fef3c7', color: '#b45309' }}>To par · {toPar}</button>
                )}
              </div>
            </div>

            <div>
              <label style={{
                display: 'block', fontSize: '12px',
                fontWeight: '600', color: '#374151', marginBottom: '6px'
              }}>
                Notes (optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Evening shift issue"
                value={issueNotes}
                onChange={e => setIssueNotes(e.target.value)}
                style={{
                  width: '100%', padding: '9px 12px',
                  border: '1.5px solid #e5e7eb', borderRadius: '8px',
                  fontSize: '13px', fontFamily: 'inherit', outline: 'none',
                }}
              />
            </div>
          </div>
        </Modal>
        )
      })()}

      {/* Return to Store modal — counter → store */}
      {showReturnModal && (
        <Modal
          isOpen={!!showReturnModal}
          onClose={() => { setShowReturnModal(null); setReturnQty(''); setReturnNotes('') }}
          title={`Return to Store — ${dn(showReturnModal)}`}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowReturnModal(null)}>Cancel</Button>
              <Button onClick={handleReturnToStore}>Return to Store</Button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ background: '#ecfdf5', border: '1.5px solid #059669', borderRadius: '8px', padding: '10px 12px', fontSize: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <span style={{ color: '#6b7280' }}>Counter stock:</span>
                <span style={{ fontWeight: '700', color: '#111827' }}>{showReturnModal.counter_stock.toFixed(2)} bottles</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#6b7280' }}>Store stock:</span>
                <span style={{ fontWeight: '700', color: '#111827' }}>{showReturnModal.store_stock.toFixed(2)} bottles</span>
              </div>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                Bottles to return to store *
              </label>
              <input
                type="number" min="0.5" step="0.5" max={showReturnModal.counter_stock}
                placeholder="e.g. 3" value={returnQty} onChange={e => setReturnQty(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '14px', fontFamily: 'inherit', outline: 'none' }}
                autoFocus
              />
              {parseFloat(returnQty) > showReturnModal.counter_stock && (
                <p style={{ fontSize: '11px', color: '#dc2626', marginTop: '4px' }}>
                  ⚠️ Cannot exceed counter stock of {showReturnModal.counter_stock.toFixed(2)} bottles
                </p>
              )}
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                Notes (optional)
              </label>
              <input
                type="text" placeholder="e.g. End of day return" value={returnNotes} onChange={e => setReturnNotes(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', fontFamily: 'inherit', outline: 'none' }}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Stock movement history modal */}
      {showMovements && (
        <Modal
          isOpen={!!showMovements}
          onClose={() => setShowMovements(null)}
          title={`Stock History — ${dn(showMovements)}`}
          size="md"
        >
          {movementsLoading ? (
            <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
          ) : movements.length === 0 ? (
            <div className="text-center text-gray-400 text-sm py-8">No stock movements recorded</div>
          ) : (
            <>
            <div className="flex justify-end mb-2">
              <ExportMenu doc={movementsDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            </div>
            <div className="max-h-96 overflow-y-auto divide-y divide-gray-100">
              {movements.map((m, i) => (
                <div key={m.id || i} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-bold text-gray-800 capitalize">{(m.movement_type || m.type || '').replace(/_/g, ' ')}</span>
                    {m.reference_type === 'auto' && <span className="ml-1 text-[9px] font-extrabold text-amber-700 bg-amber-100 border border-amber-200 rounded px-1 py-0.5">AUTO</span>}
                    {m.notes && <span className="text-gray-400 ml-2">{m.notes}</span>}
                    <div className="text-[10px] text-gray-400">{m.created_at ? String(m.created_at).slice(0, 16) : ''}{m.created_by_name ? ` · ${m.created_by_name}` : ''}</div>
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

      <ConfirmDialog isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} loading={deleting}
        title="Delete Liquor Item" message={`Are you sure you want to delete "${dn(deleteTarget)}"? This action cannot be undone.`}
      />

      <ConfirmDialog isOpen={showParConfirm} onClose={() => setShowParConfirm(false)} onConfirm={handleIssueAllToPar} loading={parIssuing}
        title="Issue All to Par" message={`Top up all ${belowParCount} brand(s) below their counter par? Whole bottles issue from store, capped by what's available.`}
      />

      <OpeningStockImport isOpen={showOpening} onClose={() => setShowOpening(false)} scope="bar" items={items} onApplied={() => load()} />
      <ConfirmDialog isOpen={showZeroConfirm} onClose={() => setShowZeroConfirm(false)} onConfirm={handleZeroAll} loading={zeroing}
        title="Zero All Bar Stock" message="Set store, counter and current stock to 0 for EVERY liquor item? Sales history is kept — only stock levels reset. This cannot be undone."
      />
    </div>
  )
}
