import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Search, RefreshCw, Edit2, Trash2, Plus, Wine, UtensilsCrossed, ChevronDown, ChevronRight, Link2, Check, Package, AlertTriangle, X, Upload, Copy } from 'lucide-react'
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
// Units that always convert cleanly within their family — safe to offer on any
// ingredient even when the material's own unit list is thin. Anything outside
// this set is a custom unit: allowed, but flagged (won't auto-deduct).
const SAFE_UNITS = ['GM', 'KG', 'ML', 'LTR', 'PIECE', 'DOZEN']
// Accepts fractions the operator naturally types — "1/2" -> 0.5, "1 1/2" -> 1.5.
const parseQty = (v) => {
  const s = String(v || '').trim()
  const m = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/)
  if (m && Number(m[2]) !== 0) return Number(m[1]) / Number(m[2])
  const w = s.match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/)
  if (w && Number(w[3]) !== 0) return Number(w[1]) + Number(w[2]) / Number(w[3])
  return v
}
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
function SearchSelect({ options, value, onChange, placeholder = 'Search…', autoFocus = false, onPicked, onCreate, createLabel }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(-1)
  const [pos, setPos] = useState(null)          // {left,width,top,bottom,maxH,up}
  const boxRef = useRef(null)
  const listRef = useRef(null)                  // portal dropdown — outside boxRef
  const inputRef = useRef(null)

  // The dropdown is PORTALED to document.body and fixed-positioned — modal
  // bodies and the ingredient scroll region all clip absolutely-positioned
  // children, which made the list invisible. Compute geometry from the input
  // rect: flip up when space below is tight, size to the viewport dynamically.
  const updatePos = useCallback(() => {
    const el = inputRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    const width = Math.min(Math.max(r.width, 380), vw - 24)
    let left = r.left
    if (left + width > vw - 12) left = Math.max(12, vw - 12 - width)
    const below = vh - r.bottom - 8
    const above = r.top - 8
    const up = below < 220 && above > below
    const maxH = Math.max(140, Math.min(up ? above : below, 380))
    setPos({ left, width, top: up ? undefined : r.bottom + 4, bottom: up ? vh - r.top + 4 : undefined, maxH, up })
  }, [])

  useEffect(() => {
    if (!open) return
    updatePos()
    const onDown = (e) => {
      if (boxRef.current?.contains(e.target)) return
      if (listRef.current?.contains(e.target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', updatePos, true)   // any ancestor scroll → re-anchor
    window.addEventListener('resize', updatePos)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', updatePos, true)
      window.removeEventListener('resize', updatePos)
    }
  }, [open, updatePos])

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
    onPicked?.()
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
    listRef.current?.querySelector(`[data-opt="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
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

      {open && pos && createPortal(
        <div ref={listRef}
          style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, zIndex: 9999 }}
          className="bg-white border border-gray-200 rounded-lg shadow-2xl overflow-hidden flex flex-col">
          <div className="overflow-y-auto" style={{ maxHeight: pos.maxH }}>
            {rows.length === 0 && (
              <div className="px-3 py-4 text-xs text-gray-400 text-center">
                {options.length === 0
                  ? (onCreate ? 'No materials in stock yet — type a name and use + Add below' : 'No materials yet — add them in Kitchen Stock first')
                  : (onCreate ? 'No matches — use + Add below to create it' : 'No matches — check the name or add it in Kitchen Stock first')}
              </div>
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
          {onCreate && q.trim() && !filtered.some(o => String(o.label).trim().toLowerCase() === q.trim().toLowerCase()) && (
            <button type="button"
              onMouseDown={e => { e.preventDefault(); const name = q.trim(); setOpen(false); setQ(''); setHi(-1); onCreate(name) }}
              className="w-full px-3 py-2.5 text-left text-xs font-bold text-amber-700 bg-amber-50 border-t border-amber-100 hover:bg-amber-100 flex items-center gap-1.5 shrink-0">
              <Plus className="w-3.5 h-3.5" /> {createLabel || 'Add'} "{q.trim()}"
            </button>
          )}
        </div>,
        document.body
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
  const [status, setStatus] = useState('all')   // all | ready | review | none | exempt
  const [cat, setCat] = useState('')            // '' = all categories
  const [availOnly, setAvailOnly] = useState(true) // dead items hidden by default
  const [sort, setSort] = useState('name')      // name | price | canmake
  const [expanded, setExpanded] = useState({})
  const searchRef = useRef(null)
  const pendingHi = useRef(null)                 // item id to re-highlight after reload
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [cap, setCap] = useState(200)          // P7 — render cap on huge menus
  // Inline "add new raw material" — opened from any SearchSelect's onCreate.
  const [matModal, setMatModal] = useState(null)   // {rowIdx:number|'bar', name, liquor:bool}
  const [matForm, setMatForm] = useState({ name: '', category: '', unit: 'GM', store_stock: '', cost_per_unit: '' })
  const [matBusy, setMatBusy] = useState(false)
  const [copyFrom, setCopyFrom] = useState(null)   // pending copy-recipe source id (confirm strip)
  const [yieldSv, setYieldSv] = useState(1)        // batch yield — P6
  const [impData, setImpData] = useState(null)     // recipe xlsx preview result
  const [impBusy, setImpBusy] = useState(false)

  // Kitchen recipe editor
  const [editItem, setEditItem] = useState(null)
  const [ingredients, setIngredients] = useState([])
  const [rowErrs, setRowErrs] = useState({})   // {rowIndex: message}
  const [customUnit, setCustomUnit] = useState({}) // {rowIndex: true} → free-text unit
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
    kitchen: items.filter(i => i.item_type !== 'bar').length,
    bar: items.filter(i => i.item_type === 'bar').length,
    ready: items.filter(i => i.kind !== 'none' && i.kind !== 'exempt' && !isReview(i)).length,
    uncovered: items.filter(i => i.kind === 'none').length,
    exempt: items.filter(i => i.kind === 'exempt').length,
    review: items.filter(i => isReview(i)).length,
  }), [items])

  // Category list follows the active side so Kitchen never offers liquor cats.
  const catOpts = useMemo(() => {
    const set = new Set()
    for (const m of items) {
      if (side !== 'all' && m.item_type !== side) continue
      if (m.category) set.add(m.category)
    }
    return [...set].sort()
  }, [items, side])

  // (price − cost)/price — the number a manager actually watches. null when
  // cost is unknown so 'margin' sort can sink those rows to the bottom.
  const marginOf = (m) => (m.price > 0 && m.cost != null) ? (m.price - m.cost) / m.price * 100 : null

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = items.filter(m => {
      if (side !== 'all' && m.item_type !== side) return false
      if (availOnly && m.is_available === 0) return false
      if (cat && m.category !== cat) return false
      if (status === 'none' && m.kind !== 'none') return false
      if (status === 'exempt' && m.kind !== 'exempt') return false
      if (status === 'ready' && !(m.kind !== 'none' && m.kind !== 'exempt' && !isReview(m))) return false
      if (status === 'review' && !isReview(m)) return false
      if (!q) return true
      if (m.name.toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q)) return true
      return m.ingredients.some(i => (i.name || '').toLowerCase().includes(q))
    })
    list.sort((a, b) => {
      if (sort === 'price') return (b.price || 0) - (a.price || 0)
      if (sort === 'canmake') return (a.preparable ?? 1e9) - (b.preparable ?? 1e9)
      if (sort === 'margin') return (marginOf(a) ?? 1e9) - (marginOf(b) ?? 1e9)
      return a.name.localeCompare(b.name)
    })
    return list
  }, [items, side, status, cat, availOnly, sort, search])

  const hasFilters = search.trim() !== '' || side !== 'all' || status !== 'all' || cat !== '' || !availOnly
  const clearFilters = () => { setSearch(''); setSide('all'); setStatus('all'); setCat(''); setAvailOnly(true); setSort('name') }

  // Arrow-key nav — ↑/↓ highlight a row, Enter opens the recipe editor.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1); setCap(200) }, [search, side, status, cat, availOnly, sort])

  // After save → load() reorders/reshapes the list; bring the highlight back to
  // the item that was just saved instead of dumping the operator at the top.
  useEffect(() => {
    if (pendingHi.current == null) return
    const idx = filtered.findIndex(m => m.id === pendingHi.current)
    if (idx >= 0) setHighlightedIdx(idx)
    pendingHi.current = null
  }, [filtered])

  const modalOpen = editItem || barEdit || deleteTarget || newOpen || bulkOpen || matModal || impData
  const navKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      if (highlightedIdx < 0) return
      if (filtered[highlightedIdx]) { e.preventDefault(); openRow(filtered[highlightedIdx]) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      if (modalOpen) return
      const tag = (e.target?.tagName || '').toLowerCase()
      const inField = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable
      // '/' focuses search from anywhere (matches BarStock). Escape clears
      // search while typing, otherwise resets all filters.
      if (e.key === '/' && !inField) { e.preventDefault(); searchRef.current?.focus(); return }
      if (e.key === 'Escape') {
        if (inField) { if (e.target === searchRef.current && search) setSearch('') }
        else if (hasFilters) clearFilters()
        return
      }
      if (inField) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') navKey(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filtered, highlightedIdx, modalOpen, search, hasFilters])
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  // Row → correct editor for its side. Single source so click AND Enter agree.
  const openRow = (m) => { if (m.item_type === 'bar') openBarEdit(m); else openEdit(m) }

  // Item right after `id` in the CURRENT filtered list — Save & Next target.
  const nextAfter = (id) => {
    const idx = filtered.findIndex(m => m.id === id)
    return idx >= 0 ? filtered[idx + 1] || null : null
  }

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
    setCustomUnit({})
    setExempt(!!item.recipe_exempt && item.kind !== 'recipe')
    setIngredients(item.ingredients.map(g => ({
      inventory_item_id: g.inventory_item_id || '', quantity: g.qty, unit: g.unit || '',
      source_name: g.inventory_item_id ? '' : g.name,
    })))
    setYieldSv(Number(item.yield_servings) > 0 ? Number(item.yield_servings) : 1)
    setCopyFrom(null)
  }

  // Units an ingredient row is allowed to use — the item's own
  // consumption/purchase/base units only. Prevents unit_mismatch at the source.
  const unitOptsFor = (invId) => {
    const inv = invById.get(Number(invId))
    if (!inv) return []
    return [...new Set([inv.consumption_unit, inv.unit, inv.purchase_unit].filter(Boolean))]
  }

  // Live per-row math for the modal — mirrors RecipeService exactly.
  // Batch yield: stored qty is per BATCH, consumption divides by yieldSv.
  const yieldN = Number(yieldSv) > 0 ? Number(yieldSv) : 1
  const rowCalc = (ing) => {
    const inv = ing.inventory_item_id ? invById.get(Number(ing.inventory_item_id)) : null
    if (!inv) return { inv: null, required: null, mismatch: false, lineCost: null, canMake: null }
    const stockUnit = inv.consumption_unit || inv.unit || 'piece'
    const qty = (Number(ing.quantity) || 0) / yieldN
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

  // After any successful save: Save&Next opens the next filtered row in the
  // editor; plain Save just closes and re-highlights the saved row.
  const finishSave = (savedId, saveNext, kind) => {
    const nxt = saveNext ? nextAfter(savedId) : null
    if (nxt) {
      if (kind === 'bar') openBarEdit(nxt); else openEdit(nxt)
    } else {
      if (kind === 'bar') setBarEdit(null); else setEditItem(null)
      if (saveNext) toast.success('End of the filtered list — all done')
      else pendingHi.current = savedId
    }
    load()
  }

  const saveRecipe = async (saveNext = false) => {
    if (!editItem) return
    const savedId = editItem.id

    // Exempt path — "no stock tracking" toggle.
    if (exempt) {
      setSaving(true)
      try {
        const r = await window.api.recipes.setExempt(savedId, true)
        if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
        toast.success(`${editItem.name} — stock tracking off`)
        finishSave(savedId, saveNext, 'kitchen')
      } catch (e) { toast.error(e.message) } finally { setSaving(false) }
      return
    }

    // Unchecking exempt with no ingredients = re-enable tracking only.
    const filled = ingredients.filter(i => i.inventory_item_id || i.source_name)
    if (filled.length === 0) {
      setSaving(true)
      try {
        if (editItem.recipe_exempt) {
          const e = await window.api.recipes.setExempt(savedId, false)
          if (!e?.success) { toast.error(e?.error || 'Could not re-enable tracking'); return }
        }
        if (editItem.recipe_id) {
          const d = await window.api.recipes.delete(editItem.recipe_id)
          if (!d?.success) { toast.error(d?.error || 'Could not delete recipe'); return }
        }
        toast.success(editItem.recipe_id ? 'Recipe cleared — item now untracked' : 'Tracking enabled')
        finishSave(savedId, saveNext, 'kitchen')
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
      // Unconvertible units are ALLOWED to save — the row shows an amber
      // warning and the item lands in "Needs review" for later fix-up.
    })
    if (Object.keys(errs).length) {
      setRowErrs(errs)
      toast.error(`${Object.keys(errs).length} ingredient row${Object.keys(errs).length > 1 ? 's' : ''} need fixing`)
      return
    }
    setRowErrs({})
    setSaving(true)
    try {
      const r = await window.api.recipes.upsert(savedId, {
        name: editItem.name,
        yield_servings: yieldN,
        ingredients: ingredients.filter(i => i.inventory_item_id || i.source_name),
      })
      if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
      toast.success('Recipe saved')
      finishSave(savedId, saveNext, 'kitchen')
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

  const saveBarLink = async (saveNext = false) => {
    if (!barEdit) return
    const savedId = barEdit.id
    // Guard: a peg pour can never exceed the bottle it's drawn from.
    const bottle = barForm.inventory_item_id ? invById.get(Number(barForm.inventory_item_id)) : null
    const peg = Number(barForm.peg_size_ml) || 0
    if (bottle?.bottle_size_ml && peg > Number(bottle.bottle_size_ml)) {
      toast.error(`Peg ${peg}ml is larger than the ${bottle.bottle_size_ml}ml bottle`)
      return
    }
    setBarSaving(true)
    try {
      // Was flagged exempt → saving a real link turns tracking back on. If
      // this fails the item would stay exempt and pours never deduct stock —
      // abort rather than save an inconsistent state.
      if (barEdit.recipe_exempt) {
        const e = await window.api.recipes.setExempt(savedId, false)
        if (!e?.success) { toast.error(e?.error || 'Could not re-enable tracking'); return }
      }
      const r = await window.api.menu.updateItem(savedId, {
        category_id: barEdit.category_id, name: barEdit.name, description: barEdit.description || '',
        price: barEdit.price, is_available: barEdit.is_available,
        inventory_item_id: barForm.inventory_item_id || null,
        peg_size_ml: barForm.peg_size_ml ? Number(barForm.peg_size_ml) : null,
        barcode: barEdit.barcode || null, short_code: barEdit.short_code || null,
      })
      if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
      toast.success('Bottle link saved')
      finishSave(savedId, saveNext, 'bar')
    } catch (e) { toast.error(e.message) } finally { setBarSaving(false) }
  }

  // Bulk "no tracking" — for whole categories of packaged/ready-serve items
  // that will never have a recipe (cigarettes, bottled water, snacks…).
  const bulkTargets = filtered.filter(m => m.kind === 'none')
  const runBulkExempt = async () => {
    setBulkBusy(true)
    try {
      let done = 0, failed = 0
      for (const m of bulkTargets) {
        const r = await window.api.recipes.setExempt(m.id, true)
        if (r?.success) done++; else failed++
      }
      toast.success(failed ? `${done} marked, ${failed} failed` : `${done} items marked no-tracking`)
      setBulkOpen(false)
      load()
    } catch (e) { toast.error(e.message) } finally { setBulkBusy(false) }
  }

  // ---- Inline "add new raw material" (fired from a SearchSelect's + Add row) ----
  const openMatModal = (rowIdx, name, liquor) => {
    setMatModal({ rowIdx, liquor })
    setMatForm({
      name, category: '', unit: liquor ? 'BOTTLE' : 'GM',
      store_stock: '', cost_per_unit: '',
    })
  }
  const createMaterial = async () => {
    const name = matForm.name.trim()
    if (!name) { toast.error('Name is required'); return }
    if (!matForm.unit) { toast.error('Pick a unit'); return }
    setMatBusy(true)
    try {
      // purchase_unit = unit + conversion_qty = 1 so the material costs and
      // deducts immediately without needing pack fields.
      const r = await window.api.inventory.add({
        name,
        category: matForm.category || (matModal.liquor ? 'Liquor' : 'Raw Material'),
        unit: matForm.unit, consumption_unit: matForm.unit,
        purchase_unit: matForm.unit, conversion_qty: 1,
        store_stock: Number(matForm.store_stock) || 0,
        cost_per_unit: Number(matForm.cost_per_unit) || 0,
        is_liquor: matModal.liquor ? 1 : 0,
      })
      if (!r?.success) { toast.error(r?.error || 'Create failed'); return }
      await load()                                   // refresh inventory + items
      if (matModal.rowIdx === 'bar') {
        setBarForm(f => ({ ...f, inventory_item_id: r.id }))
      } else {
        setIngredients(list => {
          const l = [...list]
          l[matModal.rowIdx] = { ...l[matModal.rowIdx], inventory_item_id: r.id, unit: matForm.unit, source_name: '' }
          return l
        })
        setTimeout(() => document.querySelector(`[data-qty="${matModal.rowIdx}"]`)?.focus(), 60)
      }
      toast.success(`"${name}" added to stock`)
      setMatModal(null)
    } catch (e) { toast.error(e.message) } finally { setMatBusy(false) }
  }

  // ---- Copy recipe from another item ----
  const copyOpts = useMemo(() =>
    items.filter(m => m.id !== editItem?.id && m.ingredient_count > 0)
      .map(m => ({ id: m.id, label: m.name, group: m.category, sub: `${m.ingredient_count} ingredients` })),
    [items, editItem])
  const applyCopy = (srcId, mode) => {
    const src = items.find(m => m.id === Number(srcId))
    if (!src) { setCopyFrom(null); return }
    const rows = src.ingredients.map(g => ({
      inventory_item_id: g.inventory_item_id || '',
      quantity: g.qty, unit: g.unit || '',
      source_name: g.inventory_item_id ? '' : (g.name || ''),
    }))
    setIngredients(list => mode === 'merge' ? [...list, ...rows] : rows)
    setRowErrs({}); setCustomUnit({})
    setCopyFrom(null)
    toast.success(`Copied ${rows.length} ingredient${rows.length === 1 ? '' : 's'} from "${src.name}"`)
  }

  // ---- Recipe xlsx import (backend pipeline already exists) ----
  const openImport = async () => {
    setImpBusy(true)
    try {
      const p = await window.api.importData.pickFile('spreadsheet')
      if (!p?.success || !p.filePath) return
      const r = await window.api.importData.previewRecipes(p.filePath)
      if (!r?.success) { toast.error(r?.error || 'Could not read that file'); return }
      setImpData(r)
    } catch (e) { toast.error(e.message) } finally { setImpBusy(false) }
  }
  const commitImport = async () => {
    setImpBusy(true)
    try {
      const r = await window.api.importData.commitRecipes({ items: impData.items })
      if (!r?.success) { toast.error(r?.error || 'Import failed'); return }
      setImpData(null)
      await load()
      toast.success(`Imported ${r.recipesUpserted} recipes · ${r.ingredientsWritten} ingredients` +
        (r.menuCreated ? ` · ${r.menuCreated} new items` : '') +
        (r.unmatchedIngredients ? ` · ${r.unmatchedIngredients} unmatched to match` : ''))
    } catch (e) { toast.error(e.message) } finally { setImpBusy(false) }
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
      { label: 'Ingredients' }, { label: 'Cost' }, { label: 'Margin %' }, { label: 'Can Make' }, { label: 'Status' },
    ],
    rows: filtered.map(m => [
      m.name, m.category, m.item_type, m.price ?? '',
      m.ingredients.map(g => `${g.name} ${fmtQty(g.qty)} ${g.unit}`).join('; ') || '—',
      m.cost != null ? m.cost.toFixed(2) : '',
      marginOf(m) != null ? `${Math.round(marginOf(m))}%` : '',
      m.preparable ?? '',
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
            <Button variant="secondary" size="sm" icon={Upload} onClick={openImport} disabled={impBusy}>{impBusy ? 'Reading…' : 'Import'}</Button>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={openNew}>New Item</Button>
          </div>
        }
      />

      {/* Stat cards — each one IS the status filter. Click to drill in, click
          again (or Esc) to come back. The gap list is one click from anywhere. */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 grid grid-cols-5 gap-4">
        {[
          { k: 'all', label: 'Menu Items', n: stats.total, cls: 'bg-indigo-50 border-indigo-200 text-indigo-800', lbl: 'text-indigo-600' },
          { k: 'ready', label: 'Ready', n: stats.ready, cls: 'bg-emerald-50 border-emerald-200 text-emerald-800', lbl: 'text-emerald-600' },
          { k: 'review', label: 'Needs Review', n: stats.review, cls: 'bg-amber-50 border-amber-200 text-amber-800', lbl: 'text-amber-600' },
          { k: 'none', label: 'No Recipe', n: stats.uncovered, cls: 'bg-gray-50 border-gray-200 text-gray-700', lbl: 'text-gray-500' },
          { k: 'exempt', label: 'No Tracking', n: stats.exempt, cls: 'bg-slate-50 border-slate-200 text-slate-700', lbl: 'text-slate-500' },
        ].map(c => (
          <button key={c.k} type="button" onClick={() => setStatus(s => s === c.k ? 'all' : c.k)}
            className={`rounded-xl border p-3 text-left transition-all ${c.cls} ${status === c.k ? 'ring-2 ring-amber-400 shadow-sm' : 'hover:shadow-sm'}`}>
            <div className={`text-xs font-medium ${c.lbl}`}>{c.label}</div>
            <div className="text-2xl font-bold">{c.n}</div>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-56 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchRef}
            value={search} onChange={e => setSearch(e.target.value)}
            onKeyDown={navKey}
            placeholder="Search item, category or raw material…  ( / focus · ↑↓ pick · Enter open · Esc reset )"
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
          />
        </div>
        <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
          {[['all', `All ${stats.total}`], ['kitchen', `Kitchen ${stats.kitchen}`], ['bar', `Bar ${stats.bar}`]].map(([k, l]) => (
            <button key={k} onClick={() => { setSide(k); setCat('') }}
              className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${side === k ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>{l}</button>
          ))}
        </div>
        <select value={cat} onChange={e => setCat(e.target.value)}
          className="text-xs border border-gray-200 rounded-lg px-2 py-2 bg-white focus:border-amber-500 outline-none max-w-[180px] font-semibold text-gray-700">
          <option value="">All categories</option>
          {catOpts.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={sort} onChange={e => setSort(e.target.value)}
          className="text-xs border border-gray-200 rounded-lg px-2 py-2 bg-white focus:border-amber-500 outline-none font-semibold text-gray-700">
          <option value="name">Sort: Name</option>
          <option value="price">Sort: Price</option>
          <option value="canmake">Sort: Can make (low first)</option>
          <option value="margin">Sort: Margin (low first)</option>
        </select>
        <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={availOnly} onChange={e => setAvailOnly(e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" />
          Sellable only
        </label>
        {hasFilters && (
          <button onClick={clearFilters} className="text-[11px] font-bold text-amber-600 hover:text-amber-700">Clear</button>
        )}
        <span className="flex-1" />
        {/* Bulk no-tracking — only when a category + 'No recipe' is filtered so
            the blast radius is exactly what the operator is looking at. */}
        {status === 'none' && cat && bulkTargets.length > 0 && (
          <button onClick={() => setBulkOpen(true)}
            className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-700 text-white hover:bg-slate-800 transition-colors">
            Mark {bulkTargets.length} as no-tracking
          </button>
        )}
        <span className="text-xs text-gray-400 font-medium">{filtered.length} of {items.length}</span>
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
                <th className="text-right px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Margin</th>
                <th className="text-right px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Can Make</th>
                <th className="text-left px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wide">Status</th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-gray-400">Loading…</td></tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-gray-400">
                  {items.length === 0 ? 'No menu items' : (
                    <>Nothing matches the current filters.{' '}
                      {hasFilters && <button onClick={clearFilters} className="font-bold text-amber-600 hover:text-amber-700">Clear all filters</button>}
                    </>
                  )}
                </td></tr>
              )}
              {!loading && filtered.slice(0, cap).map((m, nIdx) => {
                const open = !!expanded[m.id]
                const shown = open ? m.ingredients : m.ingredients.slice(0, 3)
                return (
                  <tr key={m.id} data-row-idx={nIdx} onClick={() => openRow(m)} title="Click to edit"
                    className={`cursor-pointer transition-colors ${nIdx === highlightedIdx ? 'ring-2 ring-inset ring-amber-400 bg-amber-50/60' : 'hover:bg-gray-50'} ${m.is_available === 0 ? 'opacity-50' : ''}`}>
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
                          {Number(m.yield_servings) > 1 && (
                            <div className="text-[10px] text-indigo-600 font-semibold mt-0.5">batch recipe — makes {fmtQty(m.yield_servings)} servings</div>
                          )}
                          {m.ingredient_count > 3 && (
                            <button onClick={(e) => { e.stopPropagation(); setExpanded(x => ({ ...x, [m.id]: !open })) }}
                              className="flex items-center gap-0.5 text-[11px] font-bold text-amber-600 hover:text-amber-700 mt-0.5 px-1 py-0.5 -ml-1 rounded hover:bg-amber-50">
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
                      {(() => {
                        const mg = marginOf(m)
                        if (mg == null) return <span className="text-gray-300">—</span>
                        return <span className={mg < 0 ? 'text-red-600' : mg < 30 ? 'text-amber-600' : 'text-emerald-700'}>{Math.round(mg)}%</span>
                      })()}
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
                      <div className="flex items-center justify-end gap-1" onClick={e => e.stopPropagation()}>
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
              {!loading && filtered.length > cap && (
                <tr><td colSpan={9} className="px-4 py-3 text-center bg-gray-50">
                  <button onClick={() => setCap(filtered.length)}
                    className="text-xs font-bold text-amber-600 hover:text-amber-700">
                    Show all {filtered.length} rows ({filtered.length - cap} more)
                  </button>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Kitchen recipe editor modal */}
      <Modal
        isOpen={!!editItem}
        onClose={() => setEditItem(null)}
        title={editItem ? `${editItem.kind === 'none' ? 'Create' : 'Edit'} Recipe — ${editItem.name}${(() => { const i = filtered.findIndex(m => m.id === editItem.id); return i >= 0 && filtered.length > 1 ? `  ·  ${i + 1} of ${filtered.length}` : '' })()}` : 'Recipe'}
        size="2xl"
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
            <Button variant="secondary" onClick={() => saveRecipe(true)} disabled={saving}>Save & Next →</Button>
            <Button onClick={() => saveRecipe(false)} disabled={saving}>{saving ? 'Saving…' : exempt ? 'Turn Off Tracking' : 'Save Recipe'}</Button>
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

          {/* Batch yield + copy-recipe — the two biggest entry speedups. */}
          {!exempt && (
            <div className="flex items-end gap-3 flex-wrap">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-0.5">Batch — makes</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number" min="1" step="1" value={yieldSv}
                    onChange={e => setYieldSv(e.target.value)}
                    className="w-20 px-2 py-1.5 text-sm border border-gray-200 rounded-lg"
                    title="How many servings one batch of these ingredients produces. 1 = per-serving recipe."
                  />
                  <span className="text-xs text-gray-500">serving{yieldN === 1 ? '' : 's'}/batch</span>
                </div>
              </div>
              <div className="flex-1 min-w-[220px] max-w-xs">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-0.5">Copy recipe from</label>
                <SearchSelect
                  options={copyOpts}
                  value=""
                  onChange={v => { if (!v) return; ingredients.length === 0 ? applyCopy(v, 'replace') : setCopyFrom(v) }}
                  placeholder="— clone another item's recipe —"
                />
              </div>
            </div>
          )}
          {!exempt && copyFrom && (() => {
            const src = items.find(m => m.id === Number(copyFrom))
            return src ? (
              <div className="flex items-center gap-3 text-xs bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                <Copy className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="text-indigo-800">Copy <b>{src.ingredient_count}</b> ingredients from <b>"{src.name}"</b>?</span>
                <button onClick={() => applyCopy(copyFrom, 'replace')} className="font-bold text-indigo-700 hover:text-indigo-900 underline">Replace {ingredients.filter(i => i.inventory_item_id || i.source_name).length} rows</button>
                <button onClick={() => applyCopy(copyFrom, 'merge')} className="font-bold text-indigo-700 hover:text-indigo-900 underline">Append</button>
                <button onClick={() => setCopyFrom(null)} className="ml-auto text-gray-400 hover:text-gray-600"><X className="w-3.5 h-3.5" /></button>
              </div>
            ) : null
          })()}

          {!exempt && (
            <>
              <p className="text-xs text-gray-500">Ingredients consumed {yieldN > 1 ? 'per batch (qtys below are for the whole batch)' : 'per serving'}. Type qty freely — "1/2" becomes 0.5. Unit auto-fills from the material; pick another from the list or "+ Other" for a custom unit (custom units won't auto-deduct — flagged for review).</p>
              {kitchenOpts.length === 0 && (
                <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  No kitchen raw materials yet — add them in Purchases / Kitchen Stock first.
                </div>
              )}
              {ingredients.length > 0 && (
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                  <span className="flex-1">Raw material</span>
                  <span className="w-24">{yieldN > 1 ? 'Qty / batch' : 'Qty / serving'}</span>
                  <span className="w-28">Unit</span>
                  <span className="w-7" />
                </div>
              )}
              <div className="max-h-[46vh] overflow-y-auto pr-1 space-y-3">
              {ingredients.map((ing, i) => {
                const calc = rowCalc(ing)
                const err = rowErrs[i]
                const uOpts = unitOptsFor(ing.inventory_item_id)
                return (
                  <div key={i} className="space-y-1" data-ingrow={i}>
                    <div className={`flex items-center gap-2 ${err ? 'has-error' : ''}`}>
                      {ing.source_name && !ing.inventory_item_id ? (
                        <div className="flex-1 px-3 py-2 text-sm border border-amber-300 bg-amber-50 rounded-lg text-amber-800 flex items-center justify-between gap-2">
                          <span className="truncate"><AlertTriangle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />{ing.source_name} <span className="text-amber-500 text-xs">— pick the matching material →</span></span>
                          <SearchSelect
                            options={kitchenOpts}
                            value=""
                            onChange={v => setIngredients(list => { const l = [...list]; const inv = invById.get(Number(v)); l[i] = { inventory_item_id: Number(v), quantity: ing.quantity, unit: (inv?.consumption_unit || inv?.unit || ''), source_name: '' }; return l })}
                            placeholder="match…"
                            onCreate={name => openMatModal(i, name, false)}
                            createLabel="Add as new raw material"
                          />
                        </div>
                      ) : (
                        <SearchSelect
                          options={kitchenOpts}
                          value={ing.inventory_item_id}
                          onChange={v => setIngredients(list => { const l = [...list]; const inv = invById.get(Number(v)); l[i] = { ...l[i], inventory_item_id: Number(v), unit: inv?.consumption_unit || inv?.unit || l[i].unit }; return l })}
                          placeholder="— search raw material —"
                          autoFocus={i === ingredients.length - 1 && !ing.inventory_item_id}
                          onPicked={() => document.querySelector(`[data-qty="${i}"]`)?.focus()}
                          onCreate={name => openMatModal(i, name, false)}
                          createLabel="Add as new raw material"
                        />
                      )}
                      <input
                        type="text" inputMode="decimal" placeholder="Qty" data-qty={i}
                        className={`w-24 px-3 py-2 text-sm border rounded-lg ${err ? 'border-red-300 bg-red-50' : 'border-gray-200'}`}
                        value={ing.quantity}
                        onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], quantity: e.target.value }; return l })}
                        onBlur={e => {
                          const p = parseQty(e.target.value)
                          if (p !== e.target.value) setIngredients(list => { const l = [...list]; l[i] = { ...l[i], quantity: p }; return l })
                        }}
                        onKeyDown={e => {
                          if (e.key !== 'Enter') return
                          e.preventDefault(); e.stopPropagation()
                          if (i === ingredients.length - 1) {
                            // Enter on the last row = "next ingredient": append
                            // an empty row — its picker autofocuses.
                            setIngredients(list => [...list, { inventory_item_id: '', quantity: '', unit: '', source_name: '' }])
                          } else {
                            document.querySelector(`[data-ingrow="${i + 1}"] input`)?.focus()
                          }
                        }}
                      />
                      {(() => {
                        // Unit is ALWAYS editable: item's own units + the safe
                        // catalog (always convertible) + "+ Other" → free text.
                        const base = [...new Set([...uOpts, ...SAFE_UNITS])]
                        const known = base.some(u => u.toLowerCase() === String(ing.unit || '').toLowerCase())
                        const isCustom = customUnit[i] || (ing.unit !== '' && !known)
                        if (isCustom) return (
                          <span className="w-28 shrink-0 flex items-center gap-1">
                            <input
                              type="text" value={ing.unit} placeholder="unit…" autoFocus={!!customUnit[i]}
                              className="w-full px-2 py-2 text-sm border border-amber-300 bg-amber-50 rounded-lg outline-none"
                              onChange={e => setIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: e.target.value }; return l })}
                            />
                            <button type="button" title="Back to unit list"
                              onClick={() => { setCustomUnit(c => ({ ...c, [i]: false })); setIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: uOpts[0] || 'GM' }; return l }) }}
                              className="text-gray-300 hover:text-amber-600 font-bold text-xs shrink-0">↩</button>
                          </span>
                        )
                        return (
                          <select
                            className={`w-28 shrink-0 px-2 py-2 text-sm border rounded-lg bg-white ${err ? 'border-red-300 bg-red-50' : 'border-gray-200'}`}
                            value={ing.unit}
                            onChange={e => {
                              const v = e.target.value
                              if (v === '__custom') {
                                setCustomUnit(c => ({ ...c, [i]: true }))
                                setIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: '' }; return l })
                              } else {
                                setIngredients(list => { const l = [...list]; l[i] = { ...l[i], unit: v }; return l })
                              }
                            }}
                          >
                            <option value="">unit…</option>
                            {base.map(u => <option key={u} value={u}>{u}</option>)}
                            <option value="__custom">+ Other (custom)…</option>
                          </select>
                        )
                      })()}
                      <button onClick={() => setIngredients(list => list.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-600 shrink-0"><Trash2 className="w-4 h-4" /></button>
                    </div>
                    {/* Live context line — stock, consumption, line cost */}
                    {calc.inv && !err && (
                      <div className="pl-1 text-[11px] text-gray-400 flex items-center gap-3">
                        <span>in stock: <b className="text-gray-600">{fmtQty(calc.inv.store_stock)} {calc.stockUnit}</b></span>
                        {calc.required != null && <span>uses <b className="text-gray-600">{fmtQty(calc.required)} {calc.stockUnit}</b>/serving</span>}
                        {calc.mismatch && <span className="text-amber-600 font-bold">⚠ won't auto-deduct — use GM/ML/PIECE or set a conversion on the material</span>}
                        {calc.lineCost != null && <span>line cost <b className="text-gray-600">{fmt(calc.lineCost)}</b></span>}
                        {calc.canMake != null && <span className={calc.canMake <= 0 ? 'text-red-600 font-bold' : ''}>≈ {calc.canMake} servings in stock</span>}
                      </div>
                    )}
                    {err && <div className="pl-1 text-[11px] font-bold text-red-600">⚠ {err}</div>}
                  </div>
                )
              })}
              </div>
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
        title={barEdit ? `Bottle Link — ${barEdit.name}${(() => { const i = filtered.findIndex(m => m.id === barEdit.id); return i >= 0 && filtered.length > 1 ? `  ·  ${i + 1} of ${filtered.length}` : '' })()}` : 'Bottle Link'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBarEdit(null)}>{t('common.cancel')}</Button>
            <Button variant="secondary" onClick={() => saveBarLink(true)} disabled={barSaving}>Save & Next →</Button>
            <Button onClick={() => saveBarLink(false)} disabled={barSaving}>{barSaving ? 'Saving…' : exempt ? 'Turn Off Tracking' : 'Save'}</Button>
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
                  onCreate={name => openMatModal('bar', name, true)}
                  createLabel="Add as new bar item"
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
            <SearchSelect
              options={cats.map(c => ({ id: c.id, label: c.name }))}
              value={newForm.category_id}
              onChange={v => setNewForm(f => ({ ...f, category_id: v || '' }))}
              placeholder="— search category —"
            />
          </div>
          <Input
            label="Selling price (₹)" type="number" min="0" step="0.5" placeholder="e.g. 180"
            value={newForm.price}
            onChange={e => setNewForm(f => ({ ...f, price: e.target.value }))}
          />
        </div>
      </Modal>

      {/* Inline new raw material / bar item — the picker dead-end is gone */}
      <Modal
        isOpen={!!matModal}
        onClose={() => setMatModal(null)}
        title={matModal?.liquor ? 'New Bar Item' : 'New Raw Material'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMatModal(null)}>{t('common.cancel')}</Button>
            <Button onClick={createMaterial} disabled={matBusy}>{matBusy ? 'Adding…' : 'Add & Use'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-500">
            Creates a {matModal?.liquor ? 'bar item (liquor)' : 'kitchen raw material'} and selects it in the row that opened this. Pack/conversion details can be tuned later in {matModal?.liquor ? 'Bar Stock' : 'Kitchen Stock'}.
          </p>
          <Input
            label="Name" autoFocus
            value={matForm.name}
            onChange={e => setMatForm(f => ({ ...f, name: e.target.value }))}
          />
          <div>
            <label className="block text-xs font-bold text-gray-600 mb-1">Category</label>
            <input
              list="mat-cats" placeholder="e.g. Vegetables, Spices, Oil"
              value={matForm.category}
              onChange={e => setMatForm(f => ({ ...f, category: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-amber-500"
            />
            <datalist id="mat-cats">
              {[...new Set((matModal?.liquor ? barInv : kitchenInv).map(v => v.category).filter(Boolean))].sort().map(c => <option key={c} value={c} />)}
            </datalist>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-gray-600 mb-1">Stock unit</label>
              <select
                value={matForm.unit}
                onChange={e => setMatForm(f => ({ ...f, unit: e.target.value }))}
                className="w-full px-2 py-2 text-sm border border-gray-200 rounded-lg bg-white"
              >
                {(matModal?.liquor ? ['BOTTLE', 'ML', 'PIECE'] : SAFE_UNITS).map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <Input
              label="Opening stock" type="number" min="0" step="any" placeholder="0"
              value={matForm.store_stock}
              onChange={e => setMatForm(f => ({ ...f, store_stock: e.target.value }))}
            />
            <Input
              label={`Cost / ${matForm.unit || 'unit'} (₹)`} type="number" min="0" step="any" placeholder="0"
              value={matForm.cost_per_unit}
              onChange={e => setMatForm(f => ({ ...f, cost_per_unit: e.target.value }))}
            />
          </div>
        </div>
      </Modal>

      {/* Recipe xlsx import — pick file → preview → commit */}
      <Modal
        isOpen={!!impData}
        onClose={() => setImpData(null)}
        title="Import Recipes from Spreadsheet"
        size="2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setImpData(null)}>{t('common.cancel')}</Button>
            <Button onClick={commitImport} disabled={impBusy}>
              {impBusy ? 'Importing…' : `Import ${impData?.items?.filter(x => !x.skip).length || 0} recipes`}
            </Button>
          </>
        }
      >
        {impData && (
          <div className="space-y-3 py-2">
            <div className="flex flex-wrap gap-2 text-xs font-bold">
              <span className="px-2 py-1 rounded bg-gray-100 text-gray-700">{impData.total} items in file</span>
              <span className="px-2 py-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">{impData.matched_menu} matched to existing</span>
              <span className="px-2 py-1 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">{impData.new_menu} new menu items</span>
              {impData.unmatched_ingredients > 0 && <span className="px-2 py-1 rounded bg-amber-50 text-amber-700 border border-amber-200">{impData.unmatched_ingredients} unmatched ingredients</span>}
              {impData.missing_qty > 0 && <span className="px-2 py-1 rounded bg-red-50 text-red-700 border border-red-200">{impData.missing_qty} missing qty</span>}
            </div>
            <div className="max-h-72 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100">
              {impData.items.map((it, i) => (
                <label key={i} className={`flex items-center gap-2 px-3 py-1.5 text-xs cursor-pointer hover:bg-gray-50 ${it.skip ? 'opacity-40' : ''}`}>
                  <input type="checkbox" checked={!!it.skip}
                    onChange={e => setImpData(d => ({ ...d, items: d.items.map((x, j) => j === i ? { ...x, skip: e.target.checked } : x) }))}
                    className="w-3.5 h-3.5 accent-gray-400" title="Skip this row" />
                  <span className="flex-1 truncate font-medium text-gray-800">{it.name}</span>
                  <span className="text-gray-400">{it.ingredients?.length || 0} ing</span>
                  {it.unmatched_ingredients > 0 && <span className="text-amber-600 font-bold">{it.unmatched_ingredients} unmatched</span>}
                  {it.missing_qty > 0 && <span className="text-red-600 font-bold">{it.missing_qty} no qty</span>}
                  <span className={`font-bold ${it.status === 'new' ? 'text-indigo-600' : 'text-emerald-600'}`}>{it.status === 'new' ? 'new' : 'matched'}</span>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-gray-400">Ticked rows are skipped. Existing recipes get replaced; unmatched ingredients are kept for matching here later; new menu items are created at ₹0.</p>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Delete Recipe"
        message={`Delete the recipe for "${deleteTarget?.name}"? The menu item stays — only its ingredient mapping is removed.`}
      />

      {/* Bulk no-tracking — marks every 'No recipe' item in the current filter
          (only offered when a category is picked, so the blast radius is what
          the operator is looking at). */}
      <ConfirmDialog
        isOpen={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onConfirm={runBulkExempt}
        loading={bulkBusy}
        title="Mark items as No Tracking"
        confirmLabel={`Mark ${bulkTargets.length} items`}
        message={`All ${bulkTargets.length} recipe-less items in "${cat}" will be flagged No tracking — they'll sell without deducting kitchen stock and leave the gap list. You can un-flag any item later from its editor.`}
      />
    </div>
  )
}
