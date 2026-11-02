import React, { useState, useEffect, useCallback, useRef } from 'react'
import { UtensilsCrossed, Plus, Edit2, Trash2, ArrowUpDown, RefreshCw, AlertTriangle, Search, ClipboardPaste } from 'lucide-react'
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
import { StockCellEdit } from '../components/stock/StockCellEdit'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

function healthText(item) {
  if (item.current_stock <= 0) return 'Out of Stock'
  if (item.current_stock <= item.min_stock_level) return 'Critical'
  if (item.current_stock <= item.min_stock_level * 1.5) return 'Low Stock'
  return 'In Stock'
}

function HealthBadge({ item }) {
  if (item.current_stock <= 0) return <Badge variant="red">Out of Stock</Badge>
  if (item.current_stock <= item.min_stock_level) return <Badge variant="red">Critical</Badge>
  if (item.current_stock <= item.min_stock_level * 1.5) return <Badge variant="orange">Low Stock</Badge>
  return <Badge variant="green">In Stock</Badge>
}

export function KitchenStock() {
  const toast = useToast()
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
  const [showZeroConfirm, setShowZeroConfirm] = useState(false)
  const [showOpening, setShowOpening] = useState(false)
  const [zeroing, setZeroing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [pinErr, setPinErr] = useState('')
  const [adjustForm, setAdjustForm] = useState({ movement_type: 'in', quantity: '', notes: '' })
  const [form, setForm] = useState({ name: '', display_name: '', category: 'Vegetables', current_stock: '', unit: 'Kg', min_stock_level: '', cost_per_unit: '', is_liquor: false, purchase_unit: '', conversion_qty: '' })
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
      // Pills derived from the kitchen items themselves — the shared
      // getCategories IPC has no scope filter and leaks liquor categories in.
      const cats = [...new Set(inv.map(i => i.category || 'General'))].filter(c => c !== 'General').sort()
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
  const svcTimer = useRef(null)
  useEffect(() => {
    const off = window.api.service?.onChanged?.(() => {
      clearTimeout(svcTimer.current)
      svcTimer.current = setTimeout(() => load(), 400)
    })
    return () => { if (typeof off === 'function') off(); clearTimeout(svcTimer.current) }
  }, [load])

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error('Item name is required'); return }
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
    setForm({ name: '', category: 'Vegetables', current_stock: '', unit: 'Kg', min_stock_level: '', cost_per_unit: '', is_liquor: false, purchase_unit: '', conversion_qty: '' })
    load()
  }

  const handleDelete = async (pin) => {
    setDeleting(true)
    const r = await window.api.inventory.delete(deleteTarget.id, pin)
    setDeleting(false)
    if (!r.success) { setPinErr(r.error); return }
    setPinErr('')
    toast.success('Item deleted'); setDeleteTarget(null); load()
  }

  const handleZeroAll = async (pin) => {
    setZeroing(true)
    const r = await window.api.inventory.zeroAll('kitchen', user?.id, pin)
    setZeroing(false)
    if (!r.success) { setPinErr(r.error); return }
    setPinErr('')
    toast.success(`Stock zeroed for ${r.count} item${r.count !== 1 ? 's' : ''}`)
    setShowZeroConfirm(false)
    load()
  }

  const handleAdjust = async () => {
    if (!adjustForm.quantity) { toast.error('Quantity is required'); return }
    const r = await window.api.inventory.adjust({
      inventory_item_id: showAdjust.id,
      movement_type: adjustForm.movement_type,
      quantity: parseFloat(adjustForm.quantity),
      notes: adjustForm.notes,
      created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success('Stock adjusted'); setShowAdjust(null)
    setAdjustForm({ movement_type: 'in', quantity: '', notes: '' }); load()
  }

  // Click the stock number → quick set/add popover (no modal). Kitchen items
  // aren't excise-tracked so there's no pool pick — Set writes an absolute
  // adjustment (counter column preserved), Add writes an 'in' delta.
  const [cellEdit, setCellEdit] = useState(null)
  // Fold the stat cards into a one-line strip once the table scrolls.
  const [compactHead, setCompactHead] = useState(false)
  const openCellEdit = (item, e) => {
    const r = e.currentTarget.getBoundingClientRect()
    // anchorEl lets the popover follow the row on scroll (was snapshot mode:
    // any scroll closed it mid-entry) and 'top' enables flip-above placement.
    setCellEdit({ item, anchor: { left: r.left, bottom: r.bottom, top: r.top }, anchorEl: e.currentTarget })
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
    toast.success('Stock updated'); setCellEdit(null); load()
  }

  const openEdit = (item) => { 
    setEditItem(item); 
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
      conversion_qty: item.conversion_qty ?? ''
    }); 
    setShowAdd(true) 
  }

  const totalItems = items.length
  const totalValue = items.reduce((sum, i) => sum + ((i.current_stock || 0) * (i.cost_per_unit || 0)), 0)
  const lowStockCount = items.filter(i => i.current_stock <= i.min_stock_level).length

  // Filtered list — shared by the table render and arrow-key nav
  const filteredItems = items.filter(i => {
    const q = search.trim().toLowerCase()
    if (q && !(`${i.name} ${i.display_name || ''} ${i.category}`.toLowerCase().includes(q))) return false
    return filter === 'all' || (filter === 'low' ? i.current_stock <= i.min_stock_level : i.category === filter)
  })

  // Unified export doc — mirrors the on-screen filtered table exactly.
  const filterLabel = filter === 'all' ? 'All Kitchen' : filter === 'low' ? 'Low Stock' : filter
  const stockDoc = reportDoc({
    title: 'Kitchen Stock',
    subtitle: 'Raw materials and kitchen ingredients',
    meta: [
      ['Filter', filterLabel],
      ...(search.trim() ? [['Search', search.trim()]] : []),
      ['Items', filteredItems.length],
      ['Stock Value', `${currency}${totalValue.toFixed(2)}`],
    ],
    head: [
      { label: 'Item' }, { label: 'Category' }, { label: 'Stock', right: true },
      { label: 'Min', right: true },
      { label: 'Cost/Unit', right: true }, { label: 'Sell Price', right: true }, { label: 'Health' },
    ],
    rows: filteredItems.map(i => [
      dn(i), i.category, fmtQty(i.current_stock, i.unit), fmtQty(i.min_stock_level, i.unit),
      i.cost_per_unit > 0 ? `${currency}${Number(i.cost_per_unit).toFixed(2)}` : '—',
      i.sale_price > 0 ? `${currency}${Number(i.sale_price).toFixed(2)}` : '—',
      healthText(i),
    ]),
    foot: [[
      'Total', '',
      filteredItems.reduce((s, i) => s + (Number(i.current_stock) || 0), 0),
      '', '',
      `${currency}${filteredItems.reduce((s, i) => s + (i.current_stock || 0) * (i.cost_per_unit || 0), 0).toFixed(2)}`,
      '', '',
    ]],
  })

  // Arrow-key nav — ↑/↓ move the highlighted row, Enter opens edit.
  // The window listener covers non-input focus; the search input carries its
  // own onKeyDown so arrows work while typing too. Modals block both.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, filter])
  const modalOpen = showAdd || editItem || showAdjust || deleteTarget || showZeroConfirm || showOpening || cellEdit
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
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Kitchen Stock"
        subtitle="Raw materials and kitchen ingredients"
        actions={
          <div className="flex items-center gap-2">
            <ExportMenu doc={stockDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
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

      {/* Summary Cards — fold into a one-line strip once the table scrolls */}
      {compactHead ? (
        <div className="px-6 py-1.5 bg-white border-b border-gray-200 flex items-center gap-4 text-[11px] font-bold text-gray-600 overflow-x-auto whitespace-nowrap">
          <span className="text-emerald-700">{totalItems} items</span>
          <span className="text-amber-700">{currency}{totalValue.toFixed(2)}</span>
          <button onClick={() => setFilter('low')} title="Show low-stock items"
            className={`${lowStockCount > 0 ? 'text-red-600' : 'text-gray-400'} hover:underline`}>{lowStockCount} low stock</button>
        </div>
      ) : (
      <div className="px-6 py-3 bg-white border-b border-gray-200 grid grid-cols-3 gap-4">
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
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2 flex-wrap">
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
        {categories.filter(c=>c!=='all').map(c => (
          <button key={c} onClick={() => setFilter(c)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter===c ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
          >{c}</button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto" onScroll={(e) => setCompactHead(e.currentTarget.scrollTop > 80)}>
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : items.length === 0 ? (
          <div className="p-6">
            <EmptyState icon={UtensilsCrossed} title="No kitchen items" description="Add your first kitchen ingredient to start tracking stock" action={() => setShowAdd(true)} actionLabel="Add Item" actionIcon={Plus} />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                {['Item Name','Category','Current Stock','Min Stock Level','Cost per Unit','Sell Price','Health','Actions'].map(h => (
                  <th key={h} className="text-left px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filteredItems.map((item, idx) => (
                <tr key={item.id} data-row-idx={idx} className={`transition-colors group ${idx === highlightedIdx ? 'ring-2 ring-inset ring-emerald-400 bg-emerald-50/60' : 'hover:bg-gray-50'}`}>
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
                      <div className="text-[10px] font-bold text-gray-400 mt-0.5">1 {item.purchase_unit} = {item.conversion_qty} {item.unit}</div>
                    )}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{fmtQty(item.min_stock_level, item.unit)}</td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.cost_per_unit > 0 ? `${currency}${Number(item.cost_per_unit).toFixed(2)}` : '—'}</td>
                  <td className="px-5 py-3.5 text-sm font-semibold text-gray-900">{item.sale_price > 0 ? `${currency}${Number(item.sale_price).toFixed(2)}` : '—'}</td>
                  <td className="px-5 py-3.5"><HealthBadge item={item} /></td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-1">
                      <IconButton icon={ArrowUpDown} tone="blue" onClick={() => setShowAdjust(item)} title="Adjust Stock" />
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

      {/* Add/Edit modal */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditItem(null) }} title={editItem ? 'Edit Kitchen Item' : 'Add Kitchen Item'} size="lg" onEnter={handleSave}
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null) }}>Cancel</Button><Button onClick={handleSave}>{editItem ? 'Save' : 'Add Item'}</Button></>}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2"><Input label="Item Name *" placeholder="e.g., Tomatoes" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
          <div className="col-span-2"><Input label="Short Name — shown on screens" placeholder="Optional · leave blank to use the item name" value={form.display_name || ''} onChange={e => setForm(f=>({...f,display_name:e.target.value}))} /></div>
          <Input label="Category" placeholder="e.g., Vegetables" value={form.category} onChange={e => setForm(f=>({...f,category:e.target.value}))} />
          <div>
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
            <p className="text-[10px] text-gray-400 mt-1">Recipes and purchases can then use the pack name — stock still counts in {form.unit}.</p>
          </div>
          <Input label="Opening Stock" type="number" min="0" placeholder="0" value={form.current_stock} onChange={e => setForm(f=>({...f,current_stock:e.target.value}))} />
          <Input label="Min Stock Level" type="number" min="0" placeholder="0" value={form.min_stock_level} onChange={e => setForm(f=>({...f,min_stock_level:e.target.value}))} />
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

      {/* Adjust Stock modal */}
      <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Adjust Stock — ${dn(showAdjust)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowAdjust(null)}>Cancel</Button><Button onClick={handleAdjust}>Apply Adjustment</Button></>}
      >
        <div className="space-y-4">
          <div className="bg-gray-50 rounded-xl p-3 text-sm">
            Current Stock: <span className="font-bold">{fmtQty(showAdjust?.current_stock || 0, showAdjust?.unit)}</span>
          </div>
          <Select label="Movement Type" value={adjustForm.movement_type} onChange={e => setAdjustForm(f=>({...f,movement_type:e.target.value}))}>
            <option value="in">Stock In</option>
            <option value="out">Stock Out</option>
            <option value="adjustment">Set Exact Count</option>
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

      <OpeningStockImport isOpen={showOpening} onClose={() => setShowOpening(false)} scope="kitchen" items={items} onApplied={() => load()} />
      <PinConfirmModal isOpen={showZeroConfirm} onClose={() => { setShowZeroConfirm(false); setPinErr('') }} onSubmit={handleZeroAll} busy={zeroing} error={pinErr}
        title="Zero All Kitchen Stock" message="Set stock to 0 for EVERY kitchen item? Sales history is kept — only stock levels reset. This cannot be undone. Owner PIN required." confirmLabel="Zero Stock"
      />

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
