import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { ChefHat, Search, RefreshCw, Edit2, Trash2, Plus, Wine, UtensilsCrossed, ChevronDown, ChevronRight, Link2 } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input } from '../components/shared/Input'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

const fmt = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : `₹${Number(n).toFixed(2)}`)
const fmtQty = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : String(Math.round(Number(n) * 100) / 100))

function StatusChip({ item }) {
  if (item.kind === 'none')
    return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-500">No recipe</span>
  if (item.unmatched > 0 || item.cost_incomplete || item.ingredients.some(i => i.unit_mismatch))
    return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Needs review</span>
  return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Ready</span>
}

export function Recipes() {
  const toast = useToast()
  const t = useT()
  const [items, setItems] = useState([])
  const [inventory, setInventory] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [side, setSide] = useState('all')       // all | kitchen | bar
  const [status, setStatus] = useState('all')   // all | none | review | ready
  const [expanded, setExpanded] = useState({})

  // Kitchen recipe editor
  const [editItem, setEditItem] = useState(null)
  const [ingredients, setIngredients] = useState([])
  const [saving, setSaving] = useState(false)
  // Bar bottle-link editor
  const [barEdit, setBarEdit] = useState(null)
  const [barForm, setBarForm] = useState({ inventory_item_id: '', peg_size_ml: '' })
  const [barSaving, setBarSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [res, inv] = await Promise.all([window.api.recipes.listAll(), window.api.inventory.getAll()])
      if (res?.success) setItems(res.items || [])
      else toast.error(res?.error || 'Failed to load recipes')
      setInventory(Array.isArray(inv) ? inv : (inv?.items || []))
    } catch (e) { toast.error(e.message) } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const kitchenInv = useMemo(() => inventory.filter(i => !i.is_liquor), [inventory])
  const barInv = useMemo(() => inventory.filter(i => i.is_liquor), [inventory])

  const stats = useMemo(() => ({
    total: items.length,
    covered: items.filter(i => i.kind !== 'none').length,
    uncovered: items.filter(i => i.kind === 'none').length,
    review: items.filter(i => i.kind !== 'none' && (i.unmatched > 0 || i.cost_incomplete || i.ingredients.some(g => g.unit_mismatch))).length,
  }), [items])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(m => {
      if (side !== 'all' && m.item_type !== side) return false
      if (status === 'none' && m.kind !== 'none') return false
      if (status === 'ready' && !(m.kind !== 'none' && !m.unmatched && !m.cost_incomplete && !m.ingredients.some(g => g.unit_mismatch))) return false
      if (status === 'review' && !(m.kind !== 'none' && (m.unmatched > 0 || m.cost_incomplete || m.ingredients.some(g => g.unit_mismatch)))) return false
      if (!q) return true
      if (m.name.toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q)) return true
      return m.ingredients.some(i => (i.name || '').toLowerCase().includes(q))
    })
  }, [items, side, status, search])

  // Arrow-key nav — ↑/↓ highlight a row, Enter opens the recipe editor.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, side, status])
  const modalOpen = editItem || barEdit || deleteTarget
  const navKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (filtered[idx]) { e.preventDefault(); openEdit(filtered[idx]) }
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
  }, [filtered, highlightedIdx, modalOpen])
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  // ---- Kitchen recipe editor ----
  const openEdit = (item) => {
    setEditItem(item)
    setIngredients(item.ingredients.map(g => ({
      inventory_item_id: g.inventory_item_id || '', quantity: g.qty, unit: g.unit || '',
      source_name: g.inventory_item_id ? '' : g.name,
    })))
  }

  const saveRecipe = async () => {
    if (!editItem) return
    setSaving(true)
    try {
      const r = await window.api.recipes.upsert(editItem.id, {
        name: editItem.name,
        ingredients: ingredients.filter(i => i.inventory_item_id || i.source_name),
      })
      if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
      toast.success('Recipe saved')
      setEditItem(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  // ---- Bar bottle-link editor ----
  const openBarEdit = (item) => {
    setBarEdit(item)
    setBarForm({
      inventory_item_id: item.inventory_item_id || '',
      peg_size_ml: item.peg_size_ml != null ? String(item.peg_size_ml) : '',
    })
  }

  const saveBarLink = async () => {
    if (!barEdit) return
    setBarSaving(true)
    try {
      const r = await window.api.menu.updateItem(barEdit.id, {
        category_id: barEdit.category_id, name: barEdit.name, description: barEdit.description || '',
        price: barEdit.price, is_available: barEdit.is_available,
        inventory_item_id: barForm.inventory_item_id || null,
        peg_size_ml: barForm.peg_size_ml ? Number(barForm.peg_size_ml) : null,
        barcode: barEdit.barcode || null, short_code: barEdit.short_code || null,
      })
      if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
      toast.success('Bottle link saved')
      setBarEdit(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setBarSaving(false) }
  }

  const handleDelete = async () => {
    if (!deleteTarget?.recipe_id) return
    setDeleting(true)
    try {
      const r = await window.api.recipes.delete(deleteTarget.recipe_id)
      if (!r?.success) { toast.error(r?.error || 'Delete failed'); return }
      toast.success('Recipe deleted')
      setDeleteTarget(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setDeleting(false) }
  }

  const sideLabel = (m) => m.item_type === 'bar'
    ? <span className="inline-flex items-center gap-1 text-[11px] font-bold text-violet-700 bg-violet-50 border border-violet-200 px-2 py-0.5 rounded-full"><Wine className="w-3 h-3" />Bar</span>
    : <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full"><UtensilsCrossed className="w-3 h-3" />Kitchen</span>

  const recipeDoc = reportDoc({
    title: 'Item Recipes',
    subtitle: 'Recipe & bottle mapping for every menu item',
    meta: [['Filter', `${side} · ${status}`], ['Rows', String(filtered.length)]],
    head: [
      { label: 'Item' }, { label: 'Category' }, { label: 'Side' }, { label: 'Price' },
      { label: 'Ingredients' }, { label: 'Cost' }, { label: 'Can Make' }, { label: 'Status' },
    ],
    rows: filtered.map(m => [
      m.name, m.category, m.item_type, m.price ?? '',
      m.ingredients.map(g => `${g.name} ${fmtQty(g.qty)} ${g.unit}`).join('; ') || '—',
      m.cost != null ? m.cost.toFixed(2) : '', m.preparable ?? '',
      m.kind === 'none' ? 'No recipe' : (m.unmatched || m.cost_incomplete) ? 'Needs review' : 'Ready',
    ]),
  })

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Item Recipes"
        subtitle="Recipe & bottle mapping for every menu item"
        actions={
          <div className="flex items-center gap-2">
            <ExportMenu doc={recipeDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          </div>
        }
      />

      {/* Stat cards */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 grid grid-cols-4 gap-4">
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3">
          <div className="text-xs text-indigo-600 font-medium">Menu Items</div>
          <div className="text-2xl font-bold text-indigo-800">{stats.total}</div>
        </div>
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
          <div className="text-xs text-emerald-600 font-medium">Mapped</div>
          <div className="text-2xl font-bold text-emerald-800">{stats.covered}</div>
        </div>
        <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
          <div className="text-xs text-gray-500 font-medium">No Recipe</div>
          <div className="text-2xl font-bold text-gray-700">{stats.uncovered}</div>
        </div>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
          <div className="text-xs text-amber-600 font-medium">Needs Review</div>
          <div className="text-2xl font-bold text-amber-800">{stats.review}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-56 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            onKeyDown={navKey}
            placeholder="Search item, category or raw material… (↑↓ Enter)"
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
          />
        </div>
        <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
          {[['all', 'All'], ['kitchen', 'Kitchen'], ['bar', 'Bar']].map(([k, l]) => (
            <button key={k} onClick={() => setSide(k)}
              className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${side === k ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{l}</button>
          ))}
        </div>
        <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
          {[['all', 'Any'], ['ready', 'Ready'], ['review', 'Needs review'], ['none', 'No recipe']].map(([k, l]) => (
            <button key={k} onClick={() => setStatus(k)}
              className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${status === k ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{l}</button>
          ))}
        </div>
        <span className="text-xs text-gray-400 font-medium ml-auto">{filtered.length} of {items.length}</span>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto px-6 py-4">
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200 sticky top-0 z-10">
              <tr>
                <th className="text-left px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Item</th>
                <th className="text-left px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Category</th>
                <th className="text-right px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Price</th>
                <th className="text-left px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide w-[36%]">Ingredients</th>
                <th className="text-right px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Cost</th>
                <th className="text-right px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Can Make</th>
                <th className="text-left px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Status</th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-400">Loading…</td></tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-400">
                  {items.length === 0 ? 'No menu items' : 'Nothing matches the current filters'}
                </td></tr>
              )}
              {!loading && filtered.map((m, nIdx) => {
                const open = !!expanded[m.id]
                const shown = open ? m.ingredients : m.ingredients.slice(0, 3)
                return (
                  <tr key={m.id} data-row-idx={nIdx} className={`transition-colors ${nIdx === highlightedIdx ? 'ring-2 ring-inset ring-amber-400 bg-amber-50/60' : 'hover:bg-gray-50'} ${m.is_available === 0 ? 'opacity-50' : ''}`}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-gray-900">{m.name}</div>
                      {m.short_code && <div className="text-[10px] text-gray-400 font-mono">{m.short_code}</div>}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="text-xs text-gray-600">{m.category}</div>
                      <div className="mt-0.5">{sideLabel(m)}</div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-gray-700">{fmt(m.price)}</td>
                    <td className="px-4 py-2.5">
                      {m.ingredient_count === 0 ? (
                        <span className="text-xs text-gray-400 italic">no ingredients</span>
                      ) : (
                        <div>
                          {shown.map((g, i) => (
                            <div key={i} className={`text-xs flex items-center gap-1.5 py-0.5 ${g.unit_mismatch || !g.inventory_item_id ? 'text-amber-700' : 'text-gray-700'}`}>
                              {!g.inventory_item_id && <span className="text-[10px] font-bold text-amber-600">⚠</span>}
                              <span className="font-medium">{g.name}</span>
                              <span className="text-gray-400">·</span>
                              <span>{fmtQty(g.qty)} {g.unit}</span>
                              {open && <span className="text-gray-400">· have {fmtQty(g.available)} {g.stock_unit}</span>}
                            </div>
                          ))}
                          {m.ingredient_count > 3 && (
                            <button onClick={() => setExpanded(x => ({ ...x, [m.id]: !open }))}
                              className="flex items-center gap-0.5 text-[11px] font-bold text-amber-600 hover:text-amber-700 mt-0.5">
                              {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                              {open ? 'Show less' : `+${m.ingredient_count - 3} more`}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-gray-700">
                      {m.cost != null ? fmt(m.cost) : '—'}{m.cost_incomplete && <span className="text-amber-500">~</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-gray-800">
                      {m.preparable ?? '—'}
                    </td>
                    <td className="px-4 py-2.5"><StatusChip item={m} /></td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {m.item_type === 'bar' ? (
                          <IconButton icon={Link2} tone="indigo" onClick={() => openBarEdit(m)} title="Edit bottle link" />
                        ) : (
                          <IconButton icon={m.kind === 'none' ? Plus : Edit2} tone="emerald" onClick={() => openEdit(m)} title={m.kind === 'none' ? 'Create recipe' : 'Edit recipe'} />
                        )}
                        {m.recipe_id && (
                          <IconButton icon={Trash2} tone="red" onClick={() => setDeleteTarget(m)} title="Delete recipe" />
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Kitchen recipe editor modal */}
      <Modal
        isOpen={!!editItem}
        onClose={() => setEditItem(null)}
        title={editItem ? `${editItem.kind === 'none' ? 'Create' : 'Edit'} Recipe — ${editItem.name}` : 'Recipe'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditItem(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveRecipe} disabled={saving}>{saving ? 'Saving…' : 'Save Recipe'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-500">Ingredients consumed per serving. Quantities are in each raw material's consumption unit (GM/ML/Piece).</p>
          {ingredients.map((ing, i) => (
            <div key={i} className="flex items-center gap-2">
              <select
                className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                value={ing.inventory_item_id}
                onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], inventory_item_id: e.target.value ? Number(e.target.value) : '', source_name: '' }; return l })}
              >
                <option value="">{ing.source_name ? `⚠ ${ing.source_name} (unmatched)` : '— select raw material —'}</option>
                {kitchenInv.map(inv => (
                  <option key={inv.id} value={inv.id}>{(inv.display_name || '').trim() || inv.name}{inv.unit ? ` (${inv.unit})` : ''}</option>
                ))}
              </select>
              <input
                type="number" min="0" step="0.01" placeholder="Qty"
                className="w-24 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                value={ing.quantity}
                onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], quantity: e.target.value }; return l })}
              />
              <input
                type="text" placeholder="Unit"
                className="w-20 px-3 py-2 text-sm border border-gray-200 rounded-lg"
                value={ing.unit}
                onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: e.target.value }; return l })}
              />
              <button onClick={() => setIngredients(list => list.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <button
            onClick={() => setIngredients(list => [...list, { inventory_item_id: '', quantity: '', unit: '', source_name: '' }])}
            className="flex items-center gap-1.5 text-sm font-bold text-amber-600 hover:text-amber-700"
          >
            <Plus className="w-4 h-4" /> Add Ingredient
          </button>
          {ingredients.length === 0 && <div className="text-xs text-gray-400 py-2">No ingredients — this item won't deduct kitchen stock.</div>}
        </div>
      </Modal>

      {/* Bar bottle-link editor modal */}
      <Modal
        isOpen={!!barEdit}
        onClose={() => setBarEdit(null)}
        title={barEdit ? `Bottle Link — ${barEdit.name}` : 'Bottle Link'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBarEdit(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveBarLink} disabled={barSaving}>{barSaving ? 'Saving…' : 'Save'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-500">Bar items deduct stock directly from the linked bottle — the peg size is the "recipe". Change the bottle or pour size here.</p>
          <div>
            <label className="block text-xs font-bold text-gray-600 mb-1">Bottle / Inventory item</label>
            <select
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg"
              value={barForm.inventory_item_id}
              onChange={e => setBarForm(f => ({ ...f, inventory_item_id: e.target.value ? Number(e.target.value) : '' }))}
            >
              <option value="">— none —</option>
              {barInv.map(inv => (
                <option key={inv.id} value={inv.id}>{(inv.display_name || '').trim() || inv.name}{inv.bottle_size_ml ? ` · ${inv.bottle_size_ml}ml` : ''}</option>
              ))}
            </select>
          </div>
          <Input
            label="Peg / pour size (ml)"
            type="number" min="0" placeholder="e.g. 30, 60, 90"
            value={barForm.peg_size_ml}
            onChange={e => setBarForm(f => ({ ...f, peg_size_ml: e.target.value }))}
          />
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Delete Recipe"
        message={`Delete the recipe for "${deleteTarget?.name}"? The menu item stays — only its ingredient mapping is removed.`}
      />
    </div>
  )
}
