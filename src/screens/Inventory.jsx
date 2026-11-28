import React, { useState, useEffect, useCallback } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { Package, Plus, Edit2, Trash2, ArrowUpDown, RefreshCw, TrendingDown, AlertTriangle } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useT } from '../hooks/useT'

function HealthBadge({ item }) {
  if (item.current_stock <= 0) return <Badge variant="red">Out of Stock</Badge>
  if (item.current_stock <= item.min_stock_level) return <Badge variant="red">Critical</Badge>
  if (item.current_stock <= item.min_stock_level * 1.5) return <Badge variant="orange">Low Stock</Badge>
  return <Badge variant="green">In Stock</Badge>
}

export function Inventory() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const [items, setItems] = useState([])
  const [categories, setCategories] = useState([])
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [showAdjust, setShowAdjust] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [adjustForm, setAdjustForm] = useState({ movement_type: 'in', quantity: '', notes: '' })
  const [form, setForm] = useState({ name: '', category: 'General', current_stock: '', unit: 'units', min_stock_level: '', cost_per_unit: '', is_liquor: false, bottle_size_ml: '750' })

  const load = useCallback(async () => {
    setLoading(true)
    const [inv, cats] = await Promise.all([
      window.api.inventory.getAll(filter === 'all' ? null : filter),
      window.api.inventory.getCategories(),
    ])
    setItems(inv)
    setCategories(['all', ...cats])
    setLoading(false)
  }, [filter])

  useEffect(() => { load() }, [load])

  // Sales/purchases/bar ops mutate stock and all broadcast service-changed —
  // keep the grid live. (Direct inventory:* edits emit no channel yet —
  // own-screen ops already reload after save.)
  useServiceChanged(load)

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error(t('toast.required')); return }
    const data = { ...form, current_stock: parseFloat(form.current_stock) || 0, min_stock_level: parseFloat(form.min_stock_level) || 0, cost_per_unit: parseFloat(form.cost_per_unit) || 0, bottle_size_ml: parseInt(form.bottle_size_ml) || 750 }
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
    setForm({ name: '', category: 'General', current_stock: '', unit: 'units', min_stock_level: '', cost_per_unit: '', is_liquor: false, bottle_size_ml: '750' })
    load()
  }

  const handleDelete = async () => {
    setDeleting(true)
    const r = await window.api.inventory.delete(deleteTarget.id)
    setDeleting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Item deleted'); setDeleteTarget(null); load()
  }

  const handleAdjust = async () => {
    if (!adjustForm.quantity) { toast.error(t('toast.required')); return }
    if (adjusting) return // double-fire guard — two clicks must not post two movements
    setAdjusting(true)
    const r = await window.api.inventory.adjust({
      inventory_item_id: showAdjust.id,
      movement_type: adjustForm.movement_type,
      quantity: parseFloat(adjustForm.quantity),
      notes: adjustForm.notes,
      created_by: user?.id,
    })
    setAdjusting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Stock adjusted'); setShowAdjust(null)
    setAdjustForm({ movement_type: 'in', quantity: '', notes: '' }); load()
  }

  const openEdit = (item) => { setEditItem(item); setForm({ name: item.name, category: item.category, current_stock: String(item.current_stock), unit: item.unit, min_stock_level: String(item.min_stock_level), cost_per_unit: String(item.cost_per_unit || ''), is_liquor: !!item.is_liquor, bottle_size_ml: String(item.bottle_size_ml || 750) }); setShowAdd(true) }

  const filterButtons = [['all','All'], ['low','Low Stock'], ['liquor','Liquor'], ...categories.filter(c=>c!=='all').map(c=>[c,c])]

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title={t('inventory.title')} subtitle={`${items.length} items`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>
            <Button size="sm" icon={Plus} onClick={() => { setEditItem(null); setShowAdd(true) }}>{t('inventory.addItem')}</Button>
          </div>
        }
      />

      {/* Filters */}
      <div className="px-3 sm:px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2 flex-wrap">
        {[['all',t('inventory.allItems')], ['low',t('inventory.lowStock')], ['liquor',t('inventory.liquorOnly')]].map(([f,l]) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter===f ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
          >{l}</button>
        ))}
        {categories.filter(c=>c!=='all').map(c => (
          <button key={c} onClick={() => setFilter(c)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${filter===c ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
          >{c}</button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : items.length === 0 ? (
          <div className="p-6">
            <EmptyState icon={Package} title={t('inventory.noItems')} description={t('inventory.noItemsDesc')} action={() => setShowAdd(true)} actionLabel={t('inventory.addItem')} actionIcon={Plus} />
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                {[t('inventory.itemName'),t('inventory.category'),t('inventory.stock'),t('inventory.unit'),t('inventory.minLevel'),t('inventory.health'),t('inventory.costPerUnit'),t('common.actions')].map(h => (
                  <th key={h} className="text-left px-5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50 transition-colors group">
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${item.current_stock <= item.min_stock_level ? 'bg-red-500' : item.current_stock <= item.min_stock_level * 1.5 ? 'bg-orange-400' : 'bg-emerald-500'}`} />
                      <div>
                        <div className="text-sm font-semibold text-gray-900">{item.name}</div>
                        {item.is_liquor && <div className="text-xs text-purple-600">🍶 {item.bottle_size_ml}ml/bottle</div>}
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.category}</td>
                  <td className="px-5 py-3.5">
                    <span className={`text-sm font-bold font-mono ${item.current_stock <= item.min_stock_level ? 'text-red-600' : item.current_stock <= item.min_stock_level * 1.5 ? 'text-orange-600' : 'text-gray-900'}`}>
                      {item.current_stock}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.unit}</td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.min_stock_level}</td>
                  <td className="px-5 py-3.5"><HealthBadge item={item} /></td>
                  <td className="px-5 py-3.5 text-sm text-gray-600">{item.cost_per_unit > 0 ? `₹${Number(item.cost_per_unit).toFixed(2)}` : '—'}</td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-1">
                      <button onClick={() => setShowAdjust(item)} className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors" title={t('users.tooltipAdjustStock')}><ArrowUpDown className="w-3.5 h-3.5" /></button>
                      <button onClick={() => openEdit(item)} className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors" title={t('users.tooltipEdit')}><Edit2 className="w-3.5 h-3.5" /></button>
                      <button onClick={() => setDeleteTarget(item)} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title={t('users.tooltipDelete')}><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Add/Edit modal */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditItem(null) }} title={editItem ? t('inventory.editItem') : t('inventory.addItem')} size="lg"
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null) }}>{t('common.cancel')}</Button><Button onClick={handleSave}>{editItem ? t('common.save') : t('inventory.addItem')}</Button></>}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2"><Input label={`${t('inventory.itemName')} *`} placeholder={t('inventory.itemNamePlaceholder')} value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
          <Input label={t('inventory.category')} placeholder={t('inventory.categoryPlaceholder')} value={form.category} onChange={e => setForm(f=>({...f,category:e.target.value}))} />
          <Select label={t('inventory.unit')} value={form.unit} onChange={e => setForm(f=>({...f,unit:e.target.value}))}>
            {[{key:'Bottles',t:t('inventory.unitBottles')},{key:'Kg',t:t('inventory.unitKg')},{key:'Liters',t:t('inventory.unitLiters')},{key:'Cans',t:t('inventory.unitCans')},{key:'Packets',t:t('inventory.unitPackets')},{key:'Pieces',t:t('inventory.unitPieces')},{key:'Boxes',t:t('inventory.unitBoxes')},{key:'Units',t:t('inventory.unitUnits')}].map(u => <option key={u.key} value={u.key}>{u.t}</option>)}
          </Select>
          <Input label={t('inventory.openingStock')} type="number" min="0" placeholder={t('inventory.openingStockPlaceholder')} value={form.current_stock} onChange={e => setForm(f=>({...f,current_stock:e.target.value}))} />
          <Input label={t('inventory.minStockLevel')} type="number" min="0" placeholder={t('inventory.minStockLevelPlaceholder')} value={form.min_stock_level} onChange={e => setForm(f=>({...f,min_stock_level:e.target.value}))} />
          <Input label={t('inventory.costPerUnit')} type="number" min="0" placeholder={t('inventory.costPerUnitPlaceholder')} value={form.cost_per_unit} onChange={e => setForm(f=>({...f,cost_per_unit:e.target.value}))} />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-700">{t('inventory.isLiquor')}</label>
            <label className="flex items-center gap-2 cursor-pointer mt-1">
              <input type="checkbox" checked={form.is_liquor} onChange={e => setForm(f=>({...f,is_liquor:e.target.checked}))} className="w-4 h-4 accent-amber-500" />
              <span className="text-sm text-gray-700">{t('inventory.enableLiquorTracking')}</span>
            </label>
          </div>
          {form.is_liquor && <Input label={t('inventory.bottleSize')} type="number" placeholder={t('inventory.bottleSizePlaceholder')} value={form.bottle_size_ml} onChange={e => setForm(f=>({...f,bottle_size_ml:e.target.value}))} />}
        </div>
      </Modal>
 disabled={adjusting}adjusting ? t('common.loading') : 
      {/* Adjust Stock modal */}
      <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`${t('inventory.adjustStock')} — ${showAdjust?.name}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowAdjust(null)}>{t('common.cancel')}</Button><Button onClick={handleAdjust}>{t('inventory.applyAdjustment')}</Button></>}
      >
        <div className="space-y-4">
          <div className="bg-gray-50 rounded-xl p-3 text-sm">
            {t('inventory.currentStock')} <span className="font-bold">{showAdjust?.current_stock} {showAdjust?.unit}</span>
          </div>
          <Select label={t('inventory.movementType')} value={adjustForm.movement_type} onChange={e => setAdjustForm(f=>({...f,movement_type:e.target.value}))}>
            <option value="in">{t('inventory.movementTypeStockIn')}</option>
            <option value="out">{t('inventory.movementTypeStockOut')}</option>
            <option value="adjustment">{t('inventory.movementTypeAdjustment')}</option>
          </Select>
          <Input label={t('inventory.quantity')} type="number" min="0" placeholder={t('inventory.quantityPlaceholder')} value={adjustForm.quantity} onChange={e => setAdjustForm(f=>({...f,quantity:e.target.value}))} />
          <Input label={t('inventory.notes')} placeholder={t('inventory.notesPlaceholder')} value={adjustForm.notes} onChange={e => setAdjustForm(f=>({...f,notes:e.target.value}))} />
        </div>
      </Modal>

      <ConfirmDialog isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} loading={deleting}
        title={t('inventory.deleteItem')} message={t('inventory.deleteConfirm').replace('{itemName}', deleteTarget?.name)}
      />
    </div>
  )
}
