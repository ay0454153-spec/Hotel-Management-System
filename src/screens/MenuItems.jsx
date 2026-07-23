import React, { useState, useEffect, useCallback } from 'react'
import { UtensilsCrossed, Plus, Edit2, Trash2, ToggleLeft, ToggleRight, RefreshCw, Search } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select, Textarea } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'

export function MenuItems() {
  const toast = useToast()
  const t = useT()
  const currency = useSettingsStore(s => s.currency())
  const [items, setItems] = useState([])
  const [categories, setCategories] = useState([])
  const [activeCat, setActiveCat] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [form, setForm] = useState({ category_id: '', name: '', description: '', price: '', is_available: true, inventory_item_id: '', peg_size_ml: '', barcode: '' })
  const [inventoryItems, setInventoryItems] = useState([])
  const [calculatedPrice, setCalculatedPrice] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    const [cats, its, inv] = await Promise.all([
      window.api.menu.getCategories(),
      window.api.menu.getItems(activeCat === 'all' ? undefined : activeCat),
      window.api.inventory.getAll('liquor'),
    ])
    setCategories(cats)
    setItems(its)
    setInventoryItems(inv)
    setLoading(false)
  }, [activeCat])

  useEffect(() => { load() }, [load])

  const filtered = items.filter(i =>
    !search || i.name.toLowerCase().includes(search.toLowerCase())
  )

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

    const data = {
      ...form,
      category_id: form.category_id ? parseInt(form.category_id) : null,
      price: parseFloat(form.price),
      is_available: form.is_available,
      inventory_item_id: form.inventory_item_id ? parseInt(form.inventory_item_id) : null,
      peg_size_ml: form.peg_size_ml ? parseInt(form.peg_size_ml) : null,
      barcode: form.barcode || null,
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
    setForm({ category_id: '', name: '', description: '', price: '', is_available: true, inventory_item_id: '', peg_size_ml: '', barcode: '' })
    setCalculatedPrice(null)
    load()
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

  const handleToggle = async (item) => {
    const r = await window.api.menu.toggleAvailable(item.id)
    if (!r.success) { toast.error(r.error); return }
    toast.success(item.is_available ? t('menu.markedUnavailable') : t('menu.markedAvailable'))
    load()
  }

  const openEdit = (item) => {
    setEditItem(item)
    setForm({
      category_id: item.category_id ? String(item.category_id) : '',
      name: item.name,
      description: item.description || '',
      price: String(item.price),
      is_available: !!item.is_available,
      inventory_item_id: item.inventory_item_id ? String(item.inventory_item_id) : '',
      peg_size_ml: item.peg_size_ml ? String(item.peg_size_ml) : '',
      barcode: item.barcode || '',
    })
    setCalculatedPrice(null)
    setShowAdd(true)
  }

  const openAdd = () => {
    setEditItem(null)
    setForm({
      category_id: activeCat !== 'all' ? String(activeCat) : '',
      name: '', description: '', price: '', is_available: true,
      inventory_item_id: '', peg_size_ml: '', barcode: '',
    })
    setCalculatedPrice(null)
    setShowAdd(true)
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title={t('menu.title')}
        subtitle={`${items.length} items across ${categories.length} categories`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>
            <Button size="sm" icon={Plus} onClick={openAdd}>{t('menu.addItem')}</Button>
          </div>
        }
      />

      <div className="flex flex-1 overflow-hidden">
        {/* Category sidebar */}
        <div className="w-48 bg-white border-r border-gray-200 flex flex-col overflow-hidden flex-shrink-0">
          <div className="p-3 border-b border-gray-100 text-xs font-bold text-gray-500 uppercase tracking-wider">{t('menu.categories')}</div>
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
                <button
                  key={cat.id}
                  onClick={() => setActiveCat(cat.id)}
                  className={`w-full text-left flex items-center justify-between px-3 py-2 rounded-lg mb-1 text-sm font-medium transition-all border ${
                    activeCat === cat.id ? 'bg-amber-50 text-amber-700 border-amber-200' : 'text-gray-600 hover:bg-gray-100 border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex-shrink-0">{cat.icon}</span>
                    <span className="truncate">{cat.name}</span>
                  </div>
                  <span className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-full flex-shrink-0 ml-1">{count}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Items table */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Search bar */}
          <div className="p-3 bg-white border-b border-gray-200 flex items-center gap-3">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                className="w-full pl-8 pr-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
                placeholder={t('menu.searchItems')}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <div className="text-xs text-gray-500 ml-auto">
              {filtered.length} {filtered.length !== 1 ? t('menu.items') : t('menu.item')}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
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
              <table className="w-full">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 sticky top-0">
                    {[t('menu.itemName'),t('menu.category'),t('menu.description'),t('menu.price'),'Size',t('menu.status'),t('common.actions')].map(h => (
                      <th key={h} className="text-left px-5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filtered.map(item => (
                    <tr key={item.id} className="hover:bg-gray-50 transition-colors group">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="text-base">{item.category_icon || '🍽️'}</span>
                          <span className="text-sm font-semibold text-gray-900">{item.name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-xs font-medium text-gray-600 bg-gray-100 px-2 py-1 rounded-lg">
                          {item.category_name || t('common.dash')}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-xs text-gray-500 line-clamp-1 max-w-xs">{item.description || t('common.dash')}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-sm font-extrabold text-amber-600">{currency}{Number(item.price).toFixed(2)}</span>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-xs font-semibold text-gray-500">
                          {item.peg_size_ml ? `${item.peg_size_ml}ml` : '—'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {item.is_available
                          ? <Badge variant="green">{t('menu.available')}</Badge>
                          : <Badge variant="gray">{t('menu.unavailable')}</Badge>
                        }
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => handleToggle(item)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                            title={item.is_available ? t('menu.markUnavailable') : t('menu.markAvailable')}
                          >
                            {item.is_available
                              ? <ToggleRight className="w-4 h-4 text-emerald-500" />
                              : <ToggleLeft className="w-4 h-4" />
                            }
                          </button>
                          <button
                            onClick={() => openEdit(item)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                            title="Edit"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setDeleteTarget(item)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Add / Edit Modal */}
      <Modal
        isOpen={showAdd}
        onClose={() => { setShowAdd(false); setEditItem(null) }}
        title={editItem ? `${t('menu.edit')} — ${editItem.name}` : t('menu.addMenuItem')}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null) }}>{t('common.cancel')}</Button>
            <Button onClick={handleSave}>{editItem ? t('common.save') : t('menu.addItem')}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label={t('menu.category')}
            value={form.category_id}
            onChange={e => setForm(f => ({ ...f, category_id: e.target.value }))}
          >
            <option value="">{t('menu.noCategory')}</option>
            {categories.map(c => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
          </Select>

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
            label={`${t('menu.price')} *`}
            type="number"
            min="0"
            step="0.01"
            placeholder={t('menu.pricePlaceholder')}
            value={form.price}
            onChange={e => setForm(f => ({ ...f, price: e.target.value }))}
          />

          <Input
            label="Barcode / SKU (optional)"
            placeholder="Scan barcode or type manually"
            value={form.barcode}
            onChange={e => setForm(f => ({ ...f, barcode: e.target.value }))}
          />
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
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Link to Inventory (Liquor)</label>
              <select
                value={form.inventory_item_id}
                onChange={e => setForm(f => ({ ...f, inventory_item_id: e.target.value }))}
                className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
              >
                <option value="">None (Food item)</option>
                {inventoryItems.map(item => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </div>
            {form.inventory_item_id && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Peg Size (ml)</label>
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

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title={t('menu.deleteMenuItem')}
        message={`${t('menu.deleteMenuItemConfirm')} "${deleteTarget?.name}"? ${t('menu.deleteMenuItemWarning')}`}
      />
    </div>
  )
}
