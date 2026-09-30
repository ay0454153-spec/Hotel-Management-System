import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Search, RefreshCw, Edit2, Trash2, Plus, Wine, UtensilsCrossed, ChevronDown, ChevronRight, Link2, Check, Package, AlertTriangle, X } from 'lucide-react'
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

// ---- Unit conversion (client mirror of services/stock/RecipeService.js) ----
const UNIT_BASE = {
  gm: { base: 'gm', f: 1 }, g: { base: 'gm', f: 1 },
  gms: { base: 'gm', f: 1 }, gr: { base: 'gm', f: 1 },
  kg: { base: 'gm', f: 1000 }, kilo: { base: 'gm', f: 1000 }, kilos: { base: 'gm', f: 1000 },
  ml: { base: 'ml', f: 1 },
  l: { base: 'ml', f: 1000 }, ltr: { base: 'ml', f: 1000 }, litre: { base: 'ml', f: 1000 }, liter: { base: 'ml', f: 1000 },
  litres: { base: 'ml', f: 1000 }, liters: { base: 'ml', f: 1000 }, lts: { base: 'ml', f: 1000 },
  piece: { base: 'piece', f: 1 }, pieces: { base: 'piece', f: 1 },
  pc: { base: 'piece', f: 1 }, pcs: { base: 'piece', f: 1 }, nos: { base: 'piece', f: 1 },
  pic: { base: 'piece', f: 1 }, nag: { base: 'piece', f: 1 }, nags: { base: 'piece', f: 1 },
  dozen: { base: 'piece', f: 12 }, dz: { base: 'piece', f: 12 },
}
const UNIT_CANON = { bottel: 'BOTTLE', bottal: 'BOTTLE', bottle: 'BOTTLE', btl: 'BOTTLE' }
const canonU = (u) => UNIT_CANON[String(u || '').trim().toLowerCase()] || String(u || '').trim()
const convU = (qty, from, to) => {
  const q = Number(qty)
  if (!Number.isFinite(q)) return null
  const f = UNIT_BASE[String(from || '').trim().toLowerCase()]
  const t = UNIT_BASE[String(to || '').trim().toLowerCase()]
  if (!f || !t) return String(from || '').trim().toLowerCase() === String(to || '').trim().toLowerCase() ? q : null
  if (f.base !== t.base) return null
  return q * f.f / t.f
}

// Why a recipe row shows "Needs review" — surfaced inline so the operator
// sees the cause instead of guessing.
function reviewReasons(item) {
  const r = []
  if (item.unmatched > 0) r.push(`${item.unmatched} unmatched`)
  if (item.ingredients.some(i => i.unit_mismatch)) r.push('unit mismatch')
  if (item.cost_incomplete) r.push('cost missing')
  return r
}
const isReview = (item) => item.kind !== 'none' && reviewReasons(item).length > 0

function StatusChip({ item }) {
  if (item.kind === 'exempt')
    return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-500 border border-slate-200"><Package className="w-3 h-3" />No tracking</span>
  if (item.kind === 'none')
    return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-500">No recipe</span>
  if (isReview(item)) {
    const reasons = reviewReasons(item).join(' · ')
    return <span title={reasons} className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200 cursor-help">Needs review · {reasons}</span>
  }
  return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Ready</span>
}

// ---- Autocomplete combobox -------------------------------------------------
// The field IS the search input — type and matching options drop down live,
// grouped by category with stock context on the right. ↑↓ move, Enter picks
// the highlighted (or first) match, Esc closes the list only, Tab moves on,
// ✕ clears the pick. Click-outside safe.
function SearchSelect({ options, value, onChange, placeholder = 'Search…', autoFocus = false }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(-1)
  const boxRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const selected = options.find(o => String(o.id) === String(value)) || null

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return options
    return options.filter(o =>
      `${o.label} ${o.sub || ''} ${o.group || ''}`.toLowerCase().includes(s))
  }, [options, q])

  // Render list with sticky group headers (group order preserved as given).
  const rows = []
  let lastGroup = Symbol()
  for (const o of filtered) {
    const g = o.group || 'Other'
    if (g !== lastGroup) { rows.push({ head: g }); lastGroup = g }
    rows.push(o)
  }

  const pick = (o) => {
    onChange(o.id)
    setOpen(false); setQ(''); setHi(-1)
    inputRef.current?.blur()
  }

  const onKey = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      e.preventDefault(); e.stopPropagation(); setOpen(true); return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const t = filtered[hi >= 0 ? hi : 0]; if (t) pick(t) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); setQ('') }
    else if (e.key === 'Tab') setOpen(false)
  }

  useEffect(() => {
    if (hi < 0) return
    boxRef.current?.querySelector(`[data-opt="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [hi])

  // While the list is open the input shows the typed query; closed it shows
  // the picked option. Placeholder doubles as the current pick when open.
  const display = open ? q : (selected ? `${selected.label}${selected.sub ? ` · ${selected.sub}` : ''}` : '')

  return (
    <div ref={boxRef} className="relative flex-1 min-w-0">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={display}
          onFocus={() => { setOpen(true); setQ(''); setHi(-1) }}
          onChange={e => { setQ(e.target.value); setOpen(true); setHi(-1) }}
          onKeyDown={onKey}
          placeholder={open && selected ? selected.label : placeholder}
          className={`w-full pl-8 pr-7 py-2 text-sm border rounded-lg bg-white outline-none transition-colors focus:border-amber-500 ${selected && !open ? 'border-gray-200 font-medium text-gray-900' : 'border-gray-200'}`}
        />
        {selected && !open ? (
          <button
            type="button"
            title="Clear selection"
            onMouseDown={e => { e.preventDefault(); onChange(''); setQ(''); inputRef.current?.focus() }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-300 hover:text-red-500"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <ChevronDown className="w-4 h-4 text-gray-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden">
          <div className="max-h-56 overflow-y-auto">
            {rows.length === 0 && (
              <div className="px-3 py-4 text-xs text-gray-400 text-center">No matches — check the name or add it in Kitchen Stock first</div>
            )}
            {rows.map((r, i) => r.head ? (
              <div key={`h-${r.head}-${i}`} className="px-3 pt-2 pb-0.5 text-[10px] font-bold uppercase tracking-wide text-gray-400 sticky top-0 bg-white">{r.head}</div>
            ) : (
              <button
                type="button"
                key={r.id}
                data-opt={filtered.indexOf(r)}
                onMouseDown={e => { e.preventDefault(); pick(r) }}
                onMouseEnter={() => setHi(filtered.indexOf(r))}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-sm text-left transition-colors ${filtered.indexOf(r) === hi ? 'bg-amber-50' : ''} ${String(r.id) === String(value) ? 'text-amber-700 font-semibold' : 'text-gray-700'}`}
              >
                <span className="truncate">
                  {r.label}
                  {r.sub ? <span className="text-gray-400 text-xs"> · {r.sub}</span> : null}
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {r.right ? <span className="text-[10px] text-gray-400 font-medium">{r.right}</span> : null}
                  {String(r.id) === String(value) && <Check className="w-3.5 h-3.5 text-amber-600" />}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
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
  const [rowErrs, setRowErrs] = useState({})   // {rowIndex: message}
  const [exempt, setExempt] = useState(false)
  const [saving, setSaving] = useState(false)
  // Bar bottle-link editor
  const [barEdit, setBarEdit] = useState(null)
  const [barForm, setBarForm] = useState({ inventory_item_id: '', peg_size_ml: '' })
  const [barSaving, setBarSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  // Create-menu-item quick modal (Recipes was view-only before)
  const [newOpen, setNewOpen] = useState(false)
  const [newForm, setNewForm] = useState({ name: '', category_id: '', price: '' })
  const [cats, setCats] = useState([])
  const [creating, setCreating] = useState(false)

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
  const invById = useMemo(() => new Map(inventory.map(i => [Number(i.id), i])), [inventory])

  // Grouped, sorted picker options — kitchen items show stock context, bar
  // items show bottle size + store stock so pouring math is visible inline.
  const kitchenOpts = useMemo(() =>
    [...kitchenInv]
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name))
      .map(inv => ({
        id: inv.id,
        label: (inv.display_name || '').trim() || inv.name,
        group: inv.category || 'Other',
        sub: inv.consumption_unit || inv.unit || '',
        right: `have ${fmtQty(inv.store_stock)} ${inv.consumption_unit || inv.unit || ''}`.trim(),
        inv,
      })), [kitchenInv])

  const barOpts = useMemo(() =>
    [...barInv]
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name))
      .map(inv => ({
        id: inv.id,
        label: (inv.display_name || '').trim() || inv.name,
        group: inv.category || 'Other',
        sub: inv.bottle_size_ml ? `${inv.bottle_size_ml} ml` : '',
        right: `${fmtQty(inv.store_stock)} btl`,
        inv,
      })), [barInv])

  const stats = useMemo(() => ({
    total: items.length,
    covered: items.filter(i => i.kind === 'recipe' || i.kind === 'bottle').length,
    uncovered: items.filter(i => i.kind === 'none').length,
    exempt: items.filter(i => i.kind === 'exempt').length,
    review: items.filter(i => isReview(i)).length,
  }), [items])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(m => {
      if (side !== 'all' && m.item_type !== side) return false
      if (status === 'none' && m.kind !== 'none') return false
      if (status === 'exempt' && m.kind !== 'exempt') return false
      if (status === 'ready' && !(m.kind !== 'none' && m.kind !== 'exempt' && !isReview(m))) return false
      if (status === 'review' && !isReview(m)) return false
      if (!q) return true
      if (m.name.toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q)) return true
      return m.ingredients.some(i => (i.name || '').toLowerCase().includes(q))
    })
  }, [items, side, status, search])

  // Arrow-key nav — ↑/↓ highlight a row, Enter opens the recipe editor.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, side, status])
  const modalOpen = editItem || barEdit || deleteTarget || newOpen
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

  // ---- Quick create menu item (so any food item can get ingredients here) ----
  const openNew = async () => {
    setNewForm({ name: '', category_id: '', price: '' })
    setNewOpen(true)
    try {
      const c = await window.api.menu.getCategories()
      const list = Array.isArray(c) ? c : (c?.categories || c?.items || [])
      setCats(list.filter(x => (x.item_type || 'kitchen') === 'kitchen'))
    } catch { setCats([]) }
  }

  const saveNew = async () => {
    const name = newForm.name.trim()
    if (!name) { toast.error('Item name is required'); return }
    const price = Number(newForm.price)
    if (!(price > 0)) { toast.error('Enter a valid price'); return }
    setCreating(true)
    try {
      const r = await window.api.menu.addItem({
        category_id: newForm.category_id || null, name,
        description: '', price, is_available: true,
      })
      if (!r?.success) { toast.error(r?.error || 'Create failed'); return }
      setNewOpen(false)
      await load()
      toast.success(`"${name}" added — add its ingredients now`)
      // Jump straight into the recipe editor for the new item.
      openEdit({ id: r.id, name, price, category: '', item_type: 'kitchen', kind: 'none', ingredients: [], recipe_id: null, recipe_exempt: 0 })
    } catch (e) { toast.error(e.message) } finally { setCreating(false) }
  }

  // ---- Kitchen recipe editor ----
  const openEdit = (item) => {
    setEditItem(item)
    setRowErrs({})
    setExempt(!!item.recipe_exempt && item.kind !== 'recipe')
    setIngredients(item.ingredients.map(g => ({
      inventory_item_id: g.inventory_item_id || '', quantity: g.qty, unit: g.unit || '',
      source_name: g.inventory_item_id ? '' : g.name,
    })))
  }

  // Units an ingredient row is allowed to use — the item's own
  // consumption/purchase/base units only. Prevents unit_mismatch at the source.
  const unitOptsFor = (invId) => {
    const inv = invById.get(Number(invId))
    if (!inv) return []
    return [...new Set([inv.consumption_unit, inv.unit, inv.purchase_unit].filter(Boolean))]
  }

  // Live per-row math for the modal — mirrors RecipeService exactly.
  const rowCalc = (ing) => {
    const inv = ing.inventory_item_id ? invById.get(Number(ing.inventory_item_id)) : null
    if (!inv) return { inv: null, required: null, mismatch: false, lineCost: null, canMake: null }
    const stockUnit = inv.consumption_unit || inv.unit || 'piece'
    const qty = Number(ing.quantity) || 0
    const required = (canonU(ing.unit) === canonU(inv.purchase_unit) && Number(inv.conversion_qty) > 0)
      ? qty * Number(inv.conversion_qty)
      : convU(qty, ing.unit, stockUnit)
    let lineCost = null
    const conv = Number(inv.conversion_qty) || 0
    const cpp = Number(inv.cost_per_unit) || 0
    if (conv > 0 && cpp > 0) {
      const cq = convU(qty, ing.unit, inv.consumption_unit || ing.unit)
      if (cq !== null) lineCost = cq * cpp / conv
    }
    const canMake = required > 0 ? Math.floor((Number(inv.store_stock) || 0) / required) : null
    return { inv, required, mismatch: required === null, lineCost, canMake, stockUnit }
  }

  const saveRecipe = async () => {
    if (!editItem) return

    // Exempt path — "no stock tracking" toggle.
    if (exempt) {
      setSaving(true)
      try {
        const r = await window.api.recipes.setExempt(editItem.id, true)
        if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
        toast.success(`${editItem.name} — stock tracking off`)
        setEditItem(null)
        load()
      } catch (e) { toast.error(e.message) } finally { setSaving(false) }
      return
    }

    // Unchecking exempt with no ingredients = re-enable tracking only.
    const filled = ingredients.filter(i => i.inventory_item_id || i.source_name)
    if (filled.length === 0) {
      setSaving(true)
      try {
        if (editItem.recipe_exempt) await window.api.recipes.setExempt(editItem.id, false)
        if (editItem.recipe_id) await window.api.recipes.delete(editItem.recipe_id)
        toast.success(editItem.recipe_id ? 'Recipe cleared — item now untracked' : 'Tracking enabled')
        setEditItem(null)
        load()
      } catch (e) { toast.error(e.message) } finally { setSaving(false) }
      return
    }

    // Validate rows — highlight problems instead of silently saving junk.
    const errs = {}
    const seen = new Map()
    ingredients.forEach((ing, i) => {
      if (!ing.inventory_item_id) return                    // unmatched source_name rows pass through
      if (seen.has(Number(ing.inventory_item_id))) {
        errs[i] = `duplicate of row ${seen.get(Number(ing.inventory_item_id)) + 1}`
      } else seen.set(Number(ing.inventory_item_id), i)
      const q = Number(ing.quantity)
      if (!(q > 0)) errs[i] = 'qty must be > 0'
      if (!String(ing.unit || '').trim()) errs[i] = 'pick a unit'
      if (rowCalc(ing).mismatch) errs[i] = 'unit doesn\'t match the material'
    })
    if (Object.keys(errs).length) {
      setRowErrs(errs)
      toast.error(`${Object.keys(errs).length} ingredient row${Object.keys(errs).length > 1 ? 's' : ''} need fixing`)
      return
    }
    setRowErrs({})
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
    setExempt(!!item.recipe_exempt)
    setBarForm({
      inventory_item_id: item.inventory_item_id || '',
      peg_size_ml: item.peg_size_ml != null ? String(item.peg_size_ml) : '',
    })
  }

  const saveBarLink = async () => {
    if (!barEdit) return
    // Guard: a peg pour can never exceed the bottle it's drawn from.
    const bottle = barForm.inventory_item_id ? invById.get(Number(barForm.inventory_item_id)) : null
    const peg = Number(barForm.peg_size_ml) || 0
    if (bottle?.bottle_size_ml && peg > Number(bottle.bottle_size_ml)) {
      toast.error(`Peg ${peg}ml is larger than the ${bottle.bottle_size_ml}ml bottle`)
      return
    }
    setBarSaving(true)
    try {
      // Was flagged exempt → saving a real link turns tracking back on.
      if (barEdit.recipe_exempt) await window.api.recipes.setExempt(barEdit.id, false)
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
      m.kind === 'exempt' ? 'No tracking' : m.kind === 'none' ? 'No recipe' : isReview(m) ? 'Needs review' : 'Ready',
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
            <Button size="sm" icon={Plus} onClick={openNew}>New Item</Button>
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
          {[['all', 'Any'], ['ready', 'Ready'], ['review', 'Needs review'], ['none', 'No recipe'], ['exempt', 'No tracking']].map(([k, l]) => (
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
                      {m.kind === 'exempt' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-400 italic"><Package className="w-3 h-3" />stock not tracked for this item</span>
                      ) : m.ingredient_count === 0 ? (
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
                    <td className="px-4 py-2.5 text-right font-mono font-semibold">
                      {m.preparable == null ? '—' : m.preparable <= 0 ? (
                        <span className="inline-flex items-center gap-1 text-red-600"><AlertTriangle className="w-3.5 h-3.5" />Out</span>
                      ) : (
                        <span className="text-gray-800">{m.preparable}</span>
                      )}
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
            <div className="flex-1 text-left text-xs text-gray-500">
              {editItem && !exempt && (() => {
                const priced = ingredients.map(rowCalc)
                const cost = priced.reduce((s, r) => s + (r.lineCost ?? 0), 0)
                const inc = priced.some(r => r.inv && r.lineCost === null)
                const makes = ingredients.length ? Math.min(...ingredients.map(ing => rowCalc(ing).canMake ?? Infinity)) : null
                return (
                  <span>
                    Recipe cost ≈ <b className="text-gray-800">{fmt(cost)}{inc ? ' (incomplete)' : ''}</b>
                    {editItem.price > 0 && <span> · margin <b className={cost > editItem.price ? 'text-red-600' : 'text-emerald-700'}>{(100 - cost / editItem.price * 100).toFixed(0)}%</b></span>}
                    {makes != null && makes !== Infinity && <span> · can make <b className={makes <= 0 ? 'text-red-600' : 'text-gray-800'}>{makes}</b></span>}
                  </span>
                )
              })()}
            </div>
            <Button variant="secondary" onClick={() => setEditItem(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveRecipe} disabled={saving}>{saving ? 'Saving…' : exempt ? 'Turn Off Tracking' : 'Save Recipe'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          {/* "No stock tracking" exempt toggle — packaged goods, ready-serve. */}
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={exempt}
              onChange={e => setExempt(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-slate-600"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-700">No stock tracking</span>
              <span className="block text-[11px] text-slate-500">Packaged / ready-serve item — sells without deducting kitchen stock. Hides it from the "No recipe" gap list.</span>
            </span>
          </label>

          {!exempt && (
            <>
              <p className="text-xs text-gray-500">Ingredients consumed per serving. Quantities are in each raw material's consumption unit (GM/ML/Piece) — unit picks itself, adjust if needed.</p>
              {kitchenOpts.length === 0 && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  No kitchen raw materials yet — add them in Purchases / Kitchen Stock first.
                </div>
              )}
              {ingredients.map((ing, i) => {
                const calc = rowCalc(ing)
                const err = rowErrs[i]
                const uOpts = unitOptsFor(ing.inventory_item_id)
                return (
                  <div key={i} className="space-y-1">
                    <div className={`flex items-center gap-2 ${err ? 'has-error' : ''}`}>
                      {ing.source_name && !ing.inventory_item_id ? (
                        <div className="flex-1 px-3 py-2 text-sm border border-amber-300 bg-amber-50 rounded-lg text-amber-800 flex items-center justify-between gap-2">
                          <span className="truncate"><AlertTriangle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />{ing.source_name} <span className="text-amber-500 text-xs">— pick the matching material →</span></span>
                          <SearchSelect
                            options={kitchenOpts}
                            value=""
                            onChange={v => setIngredients(list => { const l = [...list]; const inv = invById.get(Number(v)); l[i] = { inventory_item_id: Number(v), quantity: ing.quantity, unit: (inv?.consumption_unit || inv?.unit || ''), source_name: '' }; return l })}
                            placeholder="match…"
                          />
                        </div>
                      ) : (
                        <SearchSelect
                          options={kitchenOpts}
                          value={ing.inventory_item_id}
                          onChange={v => setIngredients(list => { const l = [...list]; const inv = invById.get(Number(v)); l[i] = { ...l[i], inventory_item_id: Number(v), unit: inv?.consumption_unit || inv?.unit || l[i].unit }; return l })}
                          placeholder="— search raw material —"
                          autoFocus={i === ingredients.length - 1 && !ing.inventory_item_id}
                        />
                      )}
                      <input
                        type="number" min="0" step="0.01" placeholder="Qty"
                        className={`w-24 px-3 py-2 text-sm border rounded-lg ${err ? 'border-red-300 bg-red-50' : 'border-gray-200'}`}
                        value={ing.quantity}
                        onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], quantity: e.target.value }; return l })}
                      />
                      {uOpts.length > 1 ? (
                        <select
                          className="w-24 px-2 py-2 text-sm border border-gray-200 rounded-lg"
                          value={ing.unit}
                          onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: e.target.value }; return l })}
                        >
                          {uOpts.map(u => <option key={u} value={u}>{u}</option>)}
                          {ing.unit && !uOpts.includes(ing.unit) && <option value={ing.unit}>{ing.unit}</option>}
                        </select>
                      ) : (
                        <span className="w-24 px-2 py-2 text-sm text-center text-gray-600 bg-gray-50 border border-gray-200 rounded-lg font-medium">{ing.unit || uOpts[0] || 'unit'}</span>
                      )}
                      <button onClick={() => setIngredients(list => list.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-600 shrink-0"><Trash2 className="w-4 h-4" /></button>
                    </div>
                    {/* Live context line — stock, consumption, line cost */}
                    {calc.inv && !err && (
                      <div className="pl-1 text-[11px] text-gray-400 flex items-center gap-3">
                        <span>in stock: <b className="text-gray-600">{fmtQty(calc.inv.store_stock)} {calc.stockUnit}</b></span>
                        {calc.required != null && <span>uses <b className="text-gray-600">{fmtQty(calc.required)} {calc.stockUnit}</b>/serving</span>}
                        {calc.mismatch && <span className="text-amber-600 font-bold">⚠ unit can't convert — pick another unit</span>}
                        {calc.lineCost != null && <span>line cost <b className="text-gray-600">{fmt(calc.lineCost)}</b></span>}
                        {calc.canMake != null && <span className={calc.canMake <= 0 ? 'text-red-600 font-bold' : ''}>≈ {calc.canMake} servings in stock</span>}
                      </div>
                    )}
                    {err && <div className="pl-1 text-[11px] font-bold text-red-600">⚠ {err}</div>}
                  </div>
                )
              })}
              <button
                onClick={() => setIngredients(list => [...list, { inventory_item_id: '', quantity: '', unit: '', source_name: '' }])}
                className="flex items-center gap-1.5 text-sm font-bold text-amber-600 hover:text-amber-700"
              >
                <Plus className="w-4 h-4" /> Add Ingredient
              </button>
              {ingredients.length === 0 && <div className="text-xs text-gray-400 py-2">No ingredients — this item won't deduct kitchen stock.</div>}
            </>
          )}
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
            <Button onClick={saveBarLink} disabled={barSaving}>{barSaving ? 'Saving…' : exempt ? 'Turn Off Tracking' : 'Save'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          {/* Same "no stock tracking" toggle as kitchen — pour-from-nothing items. */}
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={exempt}
              onChange={e => setExempt(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-slate-600"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-700">No stock tracking</span>
              <span className="block text-[11px] text-slate-500">Sells without deducting bottle stock — for items you don't want the register to count.</span>
            </span>
          </label>

          {!exempt && (
            <>
              <p className="text-xs text-gray-500">Bar items deduct stock directly from the linked bottle — the peg size is the "recipe". Change the bottle or pour size here.</p>
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Bottle / Inventory item</label>
                <SearchSelect
                  options={barOpts}
                  value={barForm.inventory_item_id}
                  onChange={v => setBarForm(f => ({ ...f, inventory_item_id: v ? Number(v) : '' }))}
                  placeholder="— search bottle —"
                />
              </div>
              {/* Selected bottle context + peg sanity warning */}
              {barForm.inventory_item_id && (() => {
                const b = invById.get(Number(barForm.inventory_item_id))
                if (!b) return null
                const peg = Number(barForm.peg_size_ml) || 0
                const bsz = Number(b.bottle_size_ml) || 0
                const stockMl = Math.round((Number(b.store_stock) || 0) * bsz)
                return (
                  <div className="text-[11px] text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>store stock: <b className="text-gray-700">{fmtQty(b.store_stock)} btl</b>{bsz ? ` (${stockMl} ml)` : ''}</span>
                    {bsz > 0 && <span>bottle size: <b className="text-gray-700">{bsz} ml</b></span>}
                    {peg > 0 && bsz > 0 && peg <= bsz && <span className="text-emerald-700 font-bold">≈ {Math.floor(stockMl / peg)} pours in stock</span>}
                    {peg > 0 && bsz > 0 && peg > bsz && <span className="text-red-600 font-bold"><AlertTriangle className="w-3 h-3 inline -mt-0.5 mr-0.5" />peg {peg}ml exceeds the {bsz}ml bottle — can't save</span>}
                  </div>
                )
              })()}
              <Input
                label="Peg / pour size (ml)"
                type="number" min="0" placeholder="e.g. 30, 60, 90"
                value={barForm.peg_size_ml}
                onChange={e => setBarForm(f => ({ ...f, peg_size_ml: e.target.value }))}
              />
            </>
          )}
        </div>
      </Modal>

      {/* Quick-create menu item → straight into the recipe editor */}
      <Modal
        isOpen={newOpen}
        onClose={() => setNewOpen(false)}
        title="New Menu Item"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNewOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={saveNew} disabled={creating}>{creating ? 'Creating…' : 'Create & Add Ingredients'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-500">Creates a kitchen menu item, then opens the recipe editor so you can add its ingredients immediately.</p>
          <Input
            label="Item name" placeholder="e.g. Chicken Masala"
            value={newForm.name} autoFocus
            onChange={e => setNewForm(f => ({ ...f, name: e.target.value }))}
          />
          <div>
            <label className="block text-xs font-bold text-gray-600 mb-1">Category</label>
            <select
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:border-amber-500 outline-none"
              value={newForm.category_id}
              onChange={e => setNewForm(f => ({ ...f, category_id: e.target.value ? Number(e.target.value) : '' }))}
            >
              <option value="">— pick a category —</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <Input
            label="Selling price (₹)" type="number" min="0" step="0.5" placeholder="e.g. 180"
            value={newForm.price}
            onChange={e => setNewForm(f => ({ ...f, price: e.target.value }))}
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
