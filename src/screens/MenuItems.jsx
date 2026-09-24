import React, { useState, useEffect, useCallback } from 'react'
import { UtensilsCrossed, Plus, Edit2, Trash2, ToggleLeft, ToggleRight, RefreshCw, Search } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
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
  const [typeFilter, setTypeFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [form, setForm] = useState({ item_type: 'kitchen', category_id: '', name: '', description: '', price: '', is_available: true, inventory_item_id: '', peg_size_ml: '', barcode: '' })
  const [inventoryItems, setInventoryItems] = useState([])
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
      toast.success(`Saved ${saved} price(s)`)
      setShowPricing(false)
      load()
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
    const [cats, its, inv] = await Promise.all([
      window.api.menu.getCategories(),
      window.api.menu.getItems(activeCat === 'all' ? undefined : activeCat),
      window.api.inventory.getAll(),
    ])
    setCategories(cats)
    setItems(its)
    setInventoryItems(inv)
    setLoading(false)
  }, [activeCat])

  useEffect(() => { load() }, [load])

  // Stock lists for the link dropdown — split exactly like the Bar Stock
  // and Kitchen Stock screens split inventory.
  const barInv = inventoryItems.filter(i => i.is_liquor)
  const kitchenInv = inventoryItems.filter(i => !i.is_liquor)
  const isBar = form.item_type === 'bar'

  const filtered = items.filter(i =>
    (typeFilter === 'all' || (typeFilter === 'bar' ? !!i.is_liquor : !i.is_liquor)) &&
    (!search || i.name.toLowerCase().includes(search.toLowerCase()))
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
    setForm({ item_type: 'kitchen', category_id: '', name: '', description: '', price: '', is_available: true, inventory_item_id: '', peg_size_ml: '', barcode: '' })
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
      item_type: item.is_liquor ? 'bar' : 'kitchen',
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
      item_type: 'kitchen',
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
            <Button variant="secondary" size="sm" icon={UtensilsCrossed} onClick={openPricing}>Pricing Required</Button>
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
            {/* Bar / Kitchen filter — same split as the stock screens. */}
            <div className="flex items-center gap-1">
              {[['all', 'All'], ['bar', '🍺 Bar'], ['kitchen', '🍳 Kitchen']].map(([k, l]) => (
                <button key={k} onClick={() => setTypeFilter(k)}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors ${typeFilter === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'}`}>
                  {l}
                </button>
              ))}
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
                          {item.is_liquor
                            ? <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">BAR</span>
                            : <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">KITCHEN</span>}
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
                        {editingPriceId === item.id ? (
                          <input
                            autoFocus
                            type="number" min="0" step="0.01"
                            value={editingPriceValue}
                            onChange={e => setEditingPriceValue(e.target.value)}
                            onBlur={() => saveInlinePrice(item)}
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
                          <IconButton
                            icon={item.is_available ? ToggleRight : ToggleLeft}
                            iconClassName={`w-4 h-4 ${item.is_available ? 'text-emerald-500' : ''}`}
                            tone="amber"
                            onClick={() => handleToggle(item)}
                            title={item.is_available ? t('menu.markUnavailable') : t('menu.markAvailable')}
                          />
                          <IconButton icon={UtensilsCrossed} tone="emerald" onClick={() => openRecipe(item)} title="Recipe" />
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
        </div>
      </div>

      {/* Add / Edit Modal */}
      <Modal
        isOpen={showAdd}
        onClose={() => { setShowAdd(false); setEditItem(null) }}
        onEnter={handleSave}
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
          {/* Item type — mirrors the Bar Stock / Kitchen Stock split. It
              chooses which stock list the link dropdown shows and whether
              the ml size picker appears. Not stored on the item — the
              badge derives from the linked item's is_liquor. */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Item Type *</label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button"
                onClick={() => setForm(f => ({ ...f, item_type: 'bar', inventory_item_id: '', peg_size_ml: '' }))}
                className={`px-3 py-2.5 text-sm font-bold rounded-xl border transition-all ${isBar ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'}`}>
                🍺 Bar — liquor / drinks
              </button>
              <button type="button"
                onClick={() => setForm(f => ({ ...f, item_type: 'kitchen', inventory_item_id: '', peg_size_ml: '' }))}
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
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">{isBar ? 'Link to Bar Stock' : 'Link to Kitchen Stock'}</label>
              <select
                value={form.inventory_item_id}
                onChange={e => setForm(f => ({ ...f, inventory_item_id: e.target.value }))}
                className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
              >
                <option value="">{isBar ? 'None — no stock deduction' : 'None — recipe-based dish'}</option>
                {(isBar ? barInv : kitchenInv).map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name}{isBar && item.bottle_size_ml ? ` · ${item.bottle_size_ml}ml` : ''}{!isBar && item.unit ? ` (${item.unit})` : ''}
                  </option>
                ))}
              </select>
            </div>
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
                {unpriced.filter(i => !priceSearch || i.name.toLowerCase().includes(priceSearch.toLowerCase())).map(i => (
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

      {/* 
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
                  <option key={inv.id} value={inv.id}>{inv.name}{inv.consumption_unit ? ` (${inv.consumption_unit})` : ''}</option>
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
    </div>
  )
}
