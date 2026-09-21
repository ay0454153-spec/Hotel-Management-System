import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Wine, Plus, Edit2, Trash2, ArrowUpDown, RefreshCw, AlertTriangle, ArrowRight, ArrowLeft, History, Search } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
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
  if (item.store_stock < 0 || item.counter_stock < 0) return <Badge variant="red">Negative</Badge>
  if (item.current_stock <= 0) return <Badge variant="red">Out of Stock</Badge>
  if (item.current_stock <= item.min_stock_level) return <Badge variant="red">Critical</Badge>
  if (item.current_stock <= item.min_stock_level * 1.5) return <Badge variant="orange">Low Stock</Badge>
  return <Badge variant="green">In Stock</Badge>
}

export function BarStock() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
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
  const [zeroing, setZeroing] = useState(false)
  const [showIssueModal, setShowIssueModal] = useState(null)
  const [issueQty, setIssueQty] = useState('')
  const [issueNotes, setIssueNotes] = useState('')
  const [showReturnModal, setShowReturnModal] = useState(null)
  const [returnQty, setReturnQty] = useState('')
  const [returnNotes, setReturnNotes] = useState('')
  const [showMovements, setShowMovements] = useState(null)
  const [movements, setMovements] = useState([])
  const [movementsLoading, setMovementsLoading] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [adjustForm, setAdjustForm] = useState({ movement_type: 'in', quantity: '', notes: '', supplier: '', invoice: '' })
  const emptyForm = { name: '', category: 'Whisky', current_stock: '', unit: 'Bottles', min_stock_level: '', cost_per_unit: '', is_liquor: true, bottle_size_ml: '750', commission_type: 'fixed', commission_value: '', excise_class: '', origin: '', scm_item_code: '' }
  const [form, setForm] = useState(emptyForm)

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
      const [inv, cats, counter] = await Promise.all([
        window.api.inventory.getAll('liquor'),
        window.api.inventory.getCategories(),
        window.api.inventory.getCounterStatus(),
      ])
      setItems(inv)
      setCounterStatus(Array.isArray(counter) ? counter : [])
      setCategories(['all', ...cats.filter(c => c !== 'General')])
      setLastUpdated(Date.now())
    } finally {
      if (showSpinner) setLoading(false)
      refreshInFlightRef.current = false
    }
  }, [])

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
      current_stock: parseFloat(form.current_stock) || 0, 
      min_stock_level: parseFloat(form.min_stock_level) || 0, 
      cost_per_unit: parseFloat(form.cost_per_unit) || 0, 
      bottle_size_ml: parseInt(form.bottle_size_ml) || 750,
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
    if (!adjustForm.quantity) { toast.error('Quantity is required'); return }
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
      quantity: parseFloat(adjustForm.quantity),
      notes,
      created_by: user?.id,
      reason: adjustForm.reason || null,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success('Stock adjusted'); setShowAdjust(null)
    setAdjustForm({ movement_type: 'in', quantity: '', notes: '', supplier: '', invoice: '', reason: '' }); load()
  }

  const openEdit = (item) => {
    setEditItem(item);
    setForm({
      name: item.name,
      category: item.category,
      current_stock: String(item.current_stock),
      unit: item.unit,
      min_stock_level: String(item.min_stock_level),
      cost_per_unit: String(item.cost_per_unit || ''),
      is_liquor: true,
      bottle_size_ml: String(item.bottle_size_ml || 750),
      commission_type: item.commission_type || 'fixed',
      commission_value: String(item.commission_value || ''),
      excise_class: item.excise_class || '',
      origin: item.origin || '',
      scm_item_code: item.scm_item_code || ''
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
      `${qty} bottle(s) of ${showIssueModal.name} issued to counter`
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
    toast.success(`${qty} bottle(s) of ${showReturnModal.name} returned to store`)
    setShowReturnModal(null); setReturnQty(''); setReturnNotes(''); load()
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

  const totalBottles = items.reduce((sum, i) => sum + (i.current_stock || 0), 0)
  const totalValue = items.reduce((sum, i) => sum + ((i.current_stock || 0) * (i.cost_per_unit || 0)), 0)
  const lowStockCount = items.filter(i => i.current_stock <= i.min_stock_level).length
  const counterEmptyCount = items.filter(i => i.counter_stock <= 0).length
  // Low at counter: counter stock at/below min but not necessarily empty — needs issueToCounter
  const lowAtCounterCount = counterStatus.filter(i => i.counter_stock <= i.min_stock_level).length

  // Filtered list — shared by the table render and arrow-key nav
  const filteredItems = items.filter(i => {
    const q = search.trim().toLowerCase()
    if (q && !(`${i.name} ${i.category} ${i.brand || ''}`.toLowerCase().includes(q))) return false
    return filter === 'all' || (filter === 'low' ? i.current_stock <= i.min_stock_level : filter === 'counterLow' ? i.counter_stock <= i.min_stock_level : i.category === filter)
  })

  // Unified export doc — mirrors the on-screen filtered table exactly.
  const filterLabel = filter === 'all' ? 'All Liquor' : filter === 'low' ? 'Low Stock' : filter === 'counterLow' ? 'Low at Counter' : filter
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
      i.name, i.category, `${i.bottle_size_ml}ml`,
      Number(i.store_stock).toFixed(2), Number(i.counter_stock).toFixed(2),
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
    title: `Stock Movement — ${showMovements.name}`,
    subtitle: 'Per-item stock audit log',
    meta: [
      ['Item', showMovements.name],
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
  // Skipped while typing in a field or when a modal is open.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, filter])
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (showAdd || editItem || showAdjust || showIssueModal || showReturnModal || showMovements || deleteTarget || showZeroConfirm) return
      if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredItems.length - 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
      else if (e.key === 'Enter' && highlightedIdx >= 0 && filteredItems[highlightedIdx]) { e.preventDefault(); openEdit(filteredItems[highlightedIdx]) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filteredItems, highlightedIdx, showAdd, editItem, showAdjust, showIssueModal, showReturnModal, showMovements, deleteTarget, showZeroConfirm])

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Bar Stock"
        subtitle="Liquor and drink inventory"
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 mr-2">
              <div className={`w-2 h-2 rounded-full ${Date.now() - lastUpdated < 60000 ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span className="text-xs text-gray-500">
                {Math.floor((Date.now() - lastUpdated) / 1000)}s ago
              </span>
            </div>
            <ExportMenu doc={stockDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load()}>Refresh</Button>
            <Button variant="danger" size="sm" icon={AlertTriangle} onClick={() => setShowZeroConfirm(true)}>Zero Stock</Button>
            <Button size="sm" icon={Plus} onClick={() => { setEditItem(null); setShowAdd(true) }}>Add Item</Button>
          </div>
        }
      />

      {/* Summary Cards */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 grid grid-cols-4 gap-4">
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3">
          <div className="text-xs text-indigo-600 font-medium">Total Bottles</div>
          <div className="text-lg font-bold text-indigo-900 tabular-nums">{totalBottles.toFixed(2)}</div>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
          <div className="text-xs text-amber-600 font-medium">Estimated Value</div>
          <div className="text-lg font-bold text-amber-900 tabular-nums">{currency}{totalValue.toFixed(2)}</div>
        </div>
        <button
          onClick={() => setFilter('low')}
          title="Show low-stock items"
          className={`text-left rounded-xl p-3 border transition-all ${filter==='low' ? 'bg-red-100 border-red-400 ring-1 ring-red-300' : 'bg-red-50 border-red-200 hover:border-red-300'}`}
        >
          <div className="text-xs text-red-600 font-medium">Below Minimum</div>
          <div className="text-lg font-bold text-red-900">{lowStockCount} items</div>
        </button>
        <div className={counterEmptyCount > 0 ? "bg-red-50 border border-red-200 rounded-xl p-3" : "bg-green-50 border border-green-200 rounded-xl p-3"}>
          <div className={counterEmptyCount > 0 ? "text-xs text-red-600 font-medium" : "text-xs text-green-600 font-medium"}>Counter Empty</div>
          <div className={counterEmptyCount > 0 ? "text-lg font-bold text-red-900" : "text-lg font-bold text-green-900"}>{counterEmptyCount} items</div>
        </div>
      </div>

      {/* Filters */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2 flex-wrap">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search brand or category…"
            className="pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 w-52"
          />
        </div>
        <button 
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter==='all' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >All Liquor</button>
        <button 
          onClick={() => setFilter('low')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter==='low' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >Low Stock</button>
        <button 
          onClick={() => setFilter('counterLow')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter==='counterLow' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >Low at Counter{lowAtCounterCount > 0 ? ` (${lowAtCounterCount})` : ''}</button>
        {categories.filter(c=>c!=='all').map(c => (
          <button key={c} onClick={() => setFilter(c)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter===c ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
          >{c}</button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : items.length === 0 ? (
          <div className="p-6">
            <EmptyState icon={Wine} title="No liquor items" description="Add your first liquor item to start tracking bar stock" action={() => setShowAdd(true)} actionLabel="Add Item" actionIcon={Plus} />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                {['Brand Name','Category','Bottle Size','Store Stock','Counter Stock','Total','Min Stock Level','Health','Actions'].map(h => (
                  <th key={h} className="text-left px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filteredItems.map((item, idx) => (
                <tr key={item.id} className={`transition-colors group ${
                  idx === highlightedIdx ? 'ring-2 ring-inset ring-amber-400 bg-amber-50/60' :
                  item.store_stock < 0 || item.counter_stock < 0
                    ? 'bg-red-50 hover:bg-red-100'
                    : item.current_stock <= 0
                    ? 'bg-gray-50/60 hover:bg-gray-100/60 opacity-70'
                    : 'hover:bg-gray-50'
                }`}>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${
                        item.store_stock < 0 || item.counter_stock < 0
                          ? 'bg-red-600 animate-pulse'
                          : item.current_stock <= item.min_stock_level
                          ? 'bg-red-500'
                          : item.current_stock <= item.min_stock_level * 1.5
                          ? 'bg-orange-400'
                          : 'bg-emerald-500'
                      }`} />
                      <div className="text-sm font-semibold text-gray-900">{item.name}</div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.category}</td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.bottle_size_ml}ml</td>
                  <td className="px-5 py-3.5">
                    <div style={{
                      display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                      background: item.store_stock < 0 ? '#fef2f2' : item.store_stock === 0 ? '#f9fafb' : '#f0f9ff',
                      border: `1.5px solid ${item.store_stock < 0 ? '#fecaca' : item.store_stock === 0 ? '#e5e7eb' : '#bae6fd'}`,
                      borderRadius: '8px', padding: '4px 10px', minWidth: '64px', textAlign: 'center',
                    }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: '800', fontSize: '15px', color: item.store_stock < 0 ? '#dc2626' : item.store_stock === 0 ? '#9ca3af' : '#0369a1', lineHeight: 1.2 }}>
                        {item.store_stock.toFixed(2)}
                      </span>
                      <span style={{ fontSize: '9px', fontWeight: '600', color: item.store_stock < 0 ? '#dc2626' : '#6b7280', marginTop: '1px' }}>
                        {item.store_stock < 0 ? 'NEGATIVE' : 'btl'}
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div style={{
                      display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                      background: item.counter_stock < 0 ? '#fef2f2' : item.counter_stock === 0 ? '#fffbeb' : item.counter_stock <= item.min_stock_level ? '#fffbeb' : '#f0fdf4',
                      border: `1.5px solid ${item.counter_stock < 0 ? '#fecaca' : item.counter_stock === 0 ? '#fde68a' : item.counter_stock <= item.min_stock_level ? '#fde68a' : '#bbf7d0'}`,
                      borderRadius: '8px', padding: '4px 10px', minWidth: '64px', textAlign: 'center',
                    }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: '800', fontSize: '15px', color: item.counter_stock < 0 ? '#dc2626' : item.counter_stock === 0 ? '#d97706' : item.counter_stock <= item.min_stock_level ? '#d97706' : '#15803d', lineHeight: 1.2 }}>
                        {item.counter_stock.toFixed(2)}
                      </span>
                      <span style={{ fontSize: '9px', fontWeight: '600', color: item.counter_stock < 0 ? '#dc2626' : item.counter_stock === 0 ? '#d97706' : '#6b7280', marginTop: '1px' }}>
                        {item.counter_stock < 0 ? 'NEGATIVE' : item.counter_stock === 0 ? 'EMPTY' : 'btl'}
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div style={{
                      display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
                      background: item.current_stock < 0 ? '#fef2f2' : '#f9fafb',
                      border: `1.5px solid ${item.current_stock < 0 ? '#fecaca' : '#e5e7eb'}`,
                      borderRadius: '8px', padding: '4px 10px', minWidth: '52px', textAlign: 'center',
                    }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: '700', fontSize: '14px', color: item.current_stock < 0 ? '#dc2626' : item.current_stock === 0 ? '#9ca3af' : '#374151', lineHeight: 1.2 }}>
                        {item.current_stock.toFixed(2)}
                      </span>
                      <span style={{ fontSize: '9px', color: '#9ca3af', marginTop: '1px' }}>total</span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.min_stock_level}</td>
                  <td className="px-5 py-3.5"><HealthBadge item={item} /></td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => item.store_stock > 0 && setShowIssueModal(item)}
                        disabled={item.store_stock <= 0}
                        title={item.store_stock <= 0 ? 'No store stock available to issue' : 'Issue to Counter'}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors bg-blue-600 text-white hover:bg-blue-700 disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed"
                      >
                        <ArrowRight className="w-3.5 h-3.5" /> Issue
                      </button>
                      <button
                        onClick={() => item.counter_stock > 0 && setShowReturnModal(item)}
                        disabled={item.counter_stock <= 0}
                        title={item.counter_stock <= 0 ? 'No counter stock to return' : 'Return to Store'}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" /> Return
                      </button>
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <IconButton icon={History} tone="indigo" onClick={() => openMovements(item)} title="Stock History" />
                        <IconButton icon={ArrowUpDown} tone="blue" onClick={() => setShowAdjust(item)} title="Adjust Stock" />
                        <IconButton icon={Edit2} tone="amber" onClick={() => openEdit(item)} title="Edit" />
                        <IconButton icon={Trash2} tone="red" onClick={() => setDeleteTarget(item)} title="Delete" />
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Add/Edit modal */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditItem(null) }} title={editItem ? 'Edit Liquor Item' : 'Add Liquor Item'} size="3xl" onEnter={handleSave}
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null) }}>Cancel</Button><Button onClick={handleSave}>{editItem ? 'Save' : 'Add Item'}</Button></>}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2"><Input label="Brand Name *" placeholder="e.g., Johnnie Walker Black Label" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
          <Input label="Category" placeholder="e.g., Whisky" value={form.category} onChange={e => onCategoryChange(e.target.value)} />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Bottle Size (ml) *</label>
            <div className="flex gap-2 mb-2 flex-wrap">
              {[60, 90, 180, 275, 330, 375, 500, 650, 750, 1000, 2000].map(size => (
                <button key={size} onClick={() => setForm(f=>({...f,bottle_size_ml:String(size)}))} 
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${form.bottle_size_ml === String(size) ? 'bg-indigo-500 text-white border-indigo-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                  {size}ml
                </button>
              ))}
            </div>
            <Input type="number" placeholder="Or enter custom size" value={form.bottle_size_ml} onChange={e => setForm(f=>({...f,bottle_size_ml:e.target.value}))} />
          </div>
          <Input label="Opening Stock (Bottles)" type="number" min="0" step="0.01" placeholder="0.00" value={form.current_stock} onChange={e => setForm(f=>({...f,current_stock:e.target.value}))} />
          <Input label="Min Stock Level (Bottles)" type="number" min="0" step="0.01" placeholder="0.00" value={form.min_stock_level} onChange={e => setForm(f=>({...f,min_stock_level:e.target.value}))} />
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
      <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Adjust Stock — ${showAdjust?.name}`} size="sm"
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
          <Input label="Quantity (Bottles)" type="number" min="0" step="0.01" placeholder="0.00" value={adjustForm.quantity} onChange={e => setAdjustForm(f=>({...f,quantity:e.target.value}))} />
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
      {showIssueModal && (
        <Modal
          isOpen={!!showIssueModal}
          onClose={() => {
            setShowIssueModal(null)
            setIssueQty('')
            setIssueNotes('')
          }}
          title={`Issue to Counter — ${showIssueModal.name}`}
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
      )}

      {/* Return to Store modal — counter → store */}
      {showReturnModal && (
        <Modal
          isOpen={!!showReturnModal}
          onClose={() => { setShowReturnModal(null); setReturnQty(''); setReturnNotes('') }}
          title={`Return to Store — ${showReturnModal.name}`}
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
          title={`Stock History — ${showMovements.name}`}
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
        title="Delete Liquor Item" message={`Are you sure you want to delete "${deleteTarget?.name}"? This action cannot be undone.`}
      />

      <ConfirmDialog isOpen={showZeroConfirm} onClose={() => setShowZeroConfirm(false)} onConfirm={handleZeroAll} loading={zeroing}
        title="Zero All Bar Stock" message="Set store, counter and current stock to 0 for EVERY liquor item? Sales history is kept — only stock levels reset. This cannot be undone."
      />
    </div>
  )
}
