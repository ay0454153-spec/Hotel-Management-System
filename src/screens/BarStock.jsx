import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Wine, Plus, Edit2, Trash2, ArrowUpDown, RefreshCw, AlertTriangle, ArrowRight, ArrowLeft, ArrowUp, History, Search, Store, IndianRupee, ClipboardPaste, Info, Layers, ClipboardList, Package, BookOpen } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { PinConfirmModal } from '../components/PinConfirmModal'
import { Input, Select } from '../components/shared/Input'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { BottleStockInput, splitBottleStock, joinBottleStock } from '../components/BottleStockInput'
import { caseSizeFor } from '../utils/units'
import { fmtBtlMl } from '../utils/stockFmt'
import { OpeningStockImport } from '../components/stock/OpeningStockImport'
import { ZeroStockModal } from '../components/stock/ZeroStockModal'
import { StockCellEdit } from '../components/stock/StockCellEdit'
import { ROW_BAND } from '../utils/rowNav'
import { StockPullModal } from '../components/stock/StockPullModal'
import { PriceRewriteModal } from '../components/stock/PriceRewriteModal'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

// Friendly labels for movement reasons — shared by the Stock History modal
// badges and its export doc so printed audits match what the operator saw.
const MOVEMENT_REASON_LABELS = {
  pool_tp_first: ['Sell order → TP first', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  pool_ntp_first: ['Sell order → NTP first', 'bg-rose-50 text-rose-700 border-rose-200'],
  opening_stock: ['Opening stock · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  opening_stock_ntp: ['Opening stock · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  stock_set: ['Stock set', 'bg-gray-100 text-gray-600 border-gray-200'],
  stock_set_ntp: ['Stock set · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  stock_set_tp: ['Stock set · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  manual_set: ['Manual set', 'bg-gray-100 text-gray-600 border-gray-200'],
  manual_in: ['Manual add', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  manual_ntp_in: ['Manual add · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  manual_tp_in: ['Manual add · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  transfer_out: ['Transfer out', 'bg-rose-50 text-rose-700 border-rose-200'],
  transfer_in: ['Transfer return', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  stock_zero_reset: ['Zeroed', 'bg-red-50 text-red-600 border-red-200'],
}

function healthText(item) {
  if (item.store_stock < 0 || item.counter_stock < 0) return 'Negative'
  if (item.current_stock <= 0) return 'Out of Stock'
  if (item.current_stock <= item.min_stock_level) return 'Critical'
  if (item.current_stock <= item.min_stock_level * 1.5) return 'Low Stock'
  return 'In Stock'
}

// Per-area rate tiers — every floor mapped in settings.area_price_map gets a
// column on the sell-as ladder; blank keeps the row's base price for that area.
// Order mirrors the client's rate sheet (menu1.csv).
const AREA_TIERS = [['ac', 'AC'], ['restaurant', 'Res'], ['lobby', 'Lby'], ['counter', 'Ctr'], ['hut', 'Hut'], ['parcel', 'Pcl']]
const AREA_TIER_KEYS = AREA_TIERS.map(([t]) => t)
const AREA_TIER_FORM_FIELDS = [['ac', 'ac_price'], ['restaurant', 'restaurant_price'], ['lobby', 'lobby_price'], ['counter', 'counter_price'], ['hut', 'hut_price'], ['parcel', 'parcel_price']]
// 6 area-rate columns instead of 3 — grid template shared by header, ladder
// rows and the sealed-bottle row so all columns stay aligned.
const LADDER_GRID = 'grid-cols-[26px_48px_56px_1fr_80px_52px_52px_52px_52px_52px_52px]'

// Compact relative time for the Updated indicator — calmer than a ticking clock.
function relTime(ts, now) {
  const s = Math.max(0, Math.floor((now - ts) / 1000))
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ago`
}

// One row of the batch size grid — every field optional except size.
const newSizeRow = (size = 750) => ({ size_ml: String(size), scm: '', sale_price: '', mrp: '', cost: '', tp_qty: '', ntp_qty: '', case_size: '' })

function HealthBadge({ item }) {
  const base = 'inline-block text-[11px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wide border'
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
  // Owner-only visibility mode — when on, every displayed figure is TP-only
  // (NTP pool subtracted) and no TP/NTP split UI is rendered. Pools still
  // load — they're the source of the subtraction.
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const refreshInFlightRef = useRef(false)
  const [items, setItems] = useState([])
  const [counterStatus, setCounterStatus] = useState([])
  // Category pills are DERIVED from the loaded liquor items — kitchen-only
  // categories never reach this screen's filter bar.
  const [showAllCats, setShowAllCats] = useState(false)
  const searchRef = useRef(null)
  const [nowTick, setNowTick] = useState(Date.now())
  // Display unit for stock numbers — 'btl' (default, everywhere),
  // 'ml' (physical liquid), 'cs' (case_size / pack conversion).
  const [unitMode, setUnitMode] = useState('btl')
  const [filter, setFilter] = useState('all')
  // Pool filter — which pool holds stock (tp = excise-tracked, ntp = direct).
  // Display-only: pools come from the same replay as the excise register.
  const [poolSeg, setPoolSeg] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [showAdjust, setShowAdjust] = useState(null)
  const [showZeroScope, setShowZeroScope] = useState(false)
  const [showZeroConfirm, setShowZeroConfirm] = useState(false)
  const [zeroSel, setZeroSel] = useState(null) // {target, scopeText, count}
  const [showOpening, setShowOpening] = useState(false)
  const [zeroing, setZeroing] = useState(false)
  const [showParConfirm, setShowParConfirm] = useState(false)
  const [parIssuing, setParIssuing] = useState(false)
  const [showIssueModal, setShowIssueModal] = useState(null)
  const [issueQty, setIssueQty] = useState('')
  const [issueNotes, setIssueNotes] = useState('')
  const [showTransfer, setShowTransfer] = useState(false)
  const [receivers, setReceivers] = useState([])
  const [newRecvMode, setNewRecvMode] = useState(false)
  const [newRecv, setNewRecv] = useState({ name: '', phone: '', address: '' })
  const [transferForm, setTransferForm] = useState({ receiver_id: '', payment_method: 'cash', transfer_date: '', notes: '' })
  const [transferRows, setTransferRows] = useState([])
  const [transferSaving, setTransferSaving] = useState(false)
  const [rowMenu, setRowMenu] = useState(null) // {x, y, item} — right-click context menu
  const rowMenuRef = useRef(null)
  const [rowMenuH, setRowMenuH] = useState(0)
  useLayoutEffect(() => {
    if (rowMenu && rowMenuRef.current) setRowMenuH(rowMenuRef.current.offsetHeight)
  }, [rowMenu])
  const [parDraft, setParDraft] = useState('')
  const [parAutoDraft, setParAutoDraft] = useState(false)
  const [showReturnModal, setShowReturnModal] = useState(null)
  const [returnQty, setReturnQty] = useState('')
  const [returnNotes, setReturnNotes] = useState('')
  const [showMovements, setShowMovements] = useState(null)
  const [movements, setMovements] = useState([])
  const [movementsLoading, setMovementsLoading] = useState(false)
  // Inline cell editor — { item, field: 'store'|'counter'|'total', anchor: {left, bottom} }
  const [cellEdit, setCellEdit] = useState(null)
  // Fold the stat cards into a one-line strip once the table scrolls.
  const [compactHead, setCompactHead] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [pinErr, setPinErr] = useState('')
  const [pools, setPools] = useState({})
  // House default sell order (settings.pool_default_priority) — per-brand
  // markers override it; the bulk toggle writes this key, not movements.
  const [poolDefault, setPoolDefault] = useState('ntp')
  // Vendor list for the preferred-supplier picker (godown order grouping).
  const [suppliers, setSuppliers] = useState([])
  // Peg sizes each bottle pours (reverse of menu_items.inventory_item_id).
  const [pours, setPours] = useState({})
  const [menuRows, setMenuRows] = useState([])
  // {menu_item_id: {tier: price}} — loaded with menu rows; feeds the ladder's
  // 6 per-area rate inputs so edits prefill (and blank = clear that tier).
  const tierMapRef = useRef({})
  const [adjustForm, setAdjustForm] = useState({ movement_type: 'in', stock_full: '', stock_open_ml: '', notes: '', supplier: '', invoice: '', reason: '', pool: 'tp', tp_no: '' })
  const emptyForm = { name: '', display_name: '', category: 'Whisky', stock_full: '', stock_open_ml: '', unit: 'Bottles', min_stock_level: '', cost_per_unit: '', is_liquor: true, bottle_size_ml: '750', case_size: '', purchase_unit: '', conversion_qty: '', commission_type: 'fixed', commission_value: '', excise_class: '', origin: '', scm_item_code: '', sale_price: '', mrp: '', ac_price: '', restaurant_price: '', lobby_price: '', counter_price: '', hut_price: '', parcel_price: '', counter_par: '', counter_auto: false, store_par: '', preferred_supplier_id: '', stock_pool: 'tp', pegs: {}, pegCustom: '', bottle_on: true, bottle_was_on: true, is_parent_brand: false, parent_item_id: '', pour_priority: '', sub_rows: [], opening_tp_no: '', menu_name: '' }
  const [form, setForm] = useState(emptyForm)
  // 'counter' = morning pull list / 'godown' = purchase list — shared modal.
  const [pullMode, setPullMode] = useState(null)
  // Double-fire guard — Modal Enter (onEnter) + a button click can stack
  // before the async save finishes; without it every row inserts twice.
  // The ref is the synchronous check; state only drives the button spinner.
  const [saving, setSaving] = useState(false)
  const saveBusyRef = useRef(false)
  // Same double-fire guard for stock adjustments (modal + cell popover) —
  // an unguarded inventory.adjust writes a movement per click.
  const [adjustBusy, setAdjustBusy] = useState(false)
  const adjustBusyRef = useRef(false)
  // Batch add — multi-size grid, add-mode only (single-size flow untouched).
  const [batchMode, setBatchMode] = useState(false)
  const [sizeRows, setSizeRows] = useState([newSizeRow()])
  // Menu categories cached once — saves don't refetch them per click.
  const barCatsRef = useRef(null)
  const updSizeRow = (i, k, v) => setSizeRows(rs => rs.map((r, j) => j === i ? { ...r, [k]: v } : r))
  const delSizeRow = (i) => setSizeRows(rs => rs.filter((_, j) => j !== i))
  // The batch grid replaces the single-size bottle/stock/pricing/ladder
  // sections — only for a plain add (not edit, sub-brand, or brand shell).
  const batchUI = batchMode && !editItem && !form.is_parent_brand && !form.parent_item_id
  const sizeRowsFilled = sizeRows.filter(r => parseInt(r.size_ml) > 0)
  // "+ Sub" batch — multi-row name+price grid under an existing shell;
  // size/case/excise inherited from the brand, so those sections hide.
  const subMulti = !editItem && !!form.parent_item_id
  const subRowsFilled = (form.sub_rows || []).filter(s => (s.name || '').trim()).length
  // Operator-facing name — display_name wins, falls back to the legal name.
  const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')
  const location = useLocation()
  const navigate = useNavigate()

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
    // Excise-license names (deepali register) — same suggestions, no manual pick.
    'IMFL': { excise_class: 'spirits', origin: 'im' },
    'MML': { excise_class: 'mml', origin: 'im' },
    'Fermated Laqours': { excise_class: 'fermented', origin: 'im' },
    'Fermented Liquors': { excise_class: 'fermented', origin: 'im' },
    'Mild Laqour': { excise_class: 'mild', origin: 'im' },
    'Mild Liquor': { excise_class: 'mild', origin: 'im' },
  }
  const onCategoryChange = (v) => setForm(f => ({ ...f, category: v, ...(EXCISE_SUGGEST[v] || {}) }))
  // Category field: dropdown of existing categories; '+ New category' flips
  // back to free text for a genuinely new one.
  const [catNewMode, setCatNewMode] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(Date.now())

  // light=true skips the heavy menu.getItems call — the pour map only
  // changes when menu items change, so interval refreshes reuse it.
  const load = useCallback(async ({ showSpinner = false, light = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true

    if (showSpinner) setLoading(true)

    try {
      const [inv, counter, poolList, menuRows, tierMap, cats, sup, poolDef] = await Promise.all([
        window.api.inventory.getAll('liquor'),
        window.api.inventory.getCounterStatus(),
        window.api.inventory.getStockPools ? window.api.inventory.getStockPools() : Promise.resolve([]),
        light ? Promise.resolve(null) : (window.api.menu?.getItems ? window.api.menu.getItems() : Promise.resolve([])),
        light ? Promise.resolve(null) : (window.api.menu?.getAllTiers ? window.api.menu.getAllTiers() : Promise.resolve({})),
        barCatsRef.current ? Promise.resolve(null) : window.api.menu.getCategories().catch(() => []),
        window.api.purchases.getSuppliers().catch(() => []),
        window.api.settings?.get ? window.api.settings.get('pool_default_priority').catch(() => null) : Promise.resolve(null),
      ])
      setItems(inv)
      setSuppliers(Array.isArray(sup) ? sup : [])
      if (cats) barCatsRef.current = (Array.isArray(cats) ? cats : []).filter(c => c.item_type === 'bar')
      setCounterStatus(Array.isArray(counter) ? counter : [])
      const poolMap = {}
      ;(Array.isArray(poolList) ? poolList : []).forEach(p => { poolMap[p.inventory_item_id] = p })
      setPools(poolMap)
      if (poolDef != null) setPoolDefault(poolDef === 'tp' ? 'tp' : 'ntp')
      if (menuRows) {
        // Pour map: bottle → peg {ml, price} rows that drain it (sorted, deduped).
        const pourMap = {}
        ;(Array.isArray(menuRows) ? menuRows : []).forEach(m => {
          if (!m.inventory_item_id) return
          (pourMap[m.inventory_item_id] = pourMap[m.inventory_item_id] || { pegs: [], sealed: 0 })
          if (m.peg_size_ml) {
            const ml = Number(m.peg_size_ml)
            const ex = pourMap[m.inventory_item_id].pegs.find(p => p.ml === ml)
            // live = at least one AVAILABLE row sells this size; a size that
            // exists only on hidden rows renders struck through below.
            if (!ex) {
              pourMap[m.inventory_item_id].pegs.push({ ml, price: Number(m.price) || 0, live: m.is_available !== 0 })
            } else if (m.is_available !== 0) {
              ex.live = true
              if (!(ex.price > 0)) ex.price = Number(m.price) || 0
            }
          } else pourMap[m.inventory_item_id].sealed++
        })
        Object.values(pourMap).forEach(p => p.pegs.sort((a, b) => a.ml - b.ml))
        setPours(pourMap)
      }
      setMenuRows(Array.isArray(menuRows) ? menuRows : [])
      if (tierMap && typeof tierMap === 'object') tierMapRef.current = tierMap
      setLastUpdated(Date.now())
    } finally {
      if (showSpinner) setLoading(false)
      refreshInFlightRef.current = false
    }
  // No deps — the body reads no reactive values; a stable identity keeps
  // the mount effect from refiring when the settings store resolves late.
  }, [])

  useEffect(() => { load({ showSpinner: true }) }, [load])

  // Auto-refresh every 60s in light mode; the nowTick keeps the relative
  // "Updated" label honest between refreshes.
  useEffect(() => {
    const interval = setInterval(() => { if (document.visibilityState === 'visible') load({ light: true }) }, 60000)
    const tick = setInterval(() => { if (document.visibilityState === 'visible') setNowTick(Date.now()) }, 30000)
    const onVisible = () => { if (document.visibilityState === 'visible') { load({ light: true }); setNowTick(Date.now()) } }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  // BOT pours + bill writes consume counter stock and emit 'service-changed' —
  // light refresh now instead of waiting on the 60s poll. Debounced so a
  // burst of bar advances lands one fetch.
  const svcTimer = useRef(null)
  useEffect(() => {
    const off = window.api.service?.onChanged?.(() => {
      clearTimeout(svcTimer.current)
      svcTimer.current = setTimeout(() => load({ light: true }), 400)
    })
    return () => { if (typeof off === 'function') off(); clearTimeout(svcTimer.current) }
  }, [load])

  // MenuItems quick-edit / full editor also dispatch 'menu-changed' — refresh
  // stock, pours and MRP here instantly. Our own saves dispatch it too, but
  // the listener's load() wins the in-flight race so still only one fetch.
  useEffect(() => {
    const onMenuChanged = () => load()
    window.addEventListener('menu-changed', onMenuChanged)
    return () => window.removeEventListener('menu-changed', onMenuChanged)
  }, [load])

  // Host main-process ping + LAN SSE variant of the same event.
  useEffect(() => {
    const off = window.api.menu?.onChanged?.(load)
    return () => { if (typeof off === 'function') off() }
  }, [load])

  // Peg price suggestion — same model as the backend's menu:calculatePrice:
  // proportional to the bottle's counter rate (sale_price/ml × peg), floored
  // at cost/ml. Falls back to the item's stored commission margin only when
  // no bottle rate exists. '' when neither applies.
  const calcPegPrice = (f, peg) => {
    const bml = parseInt(f.bottle_size_ml)
    if (!(bml > 0) || !(peg > 0)) return ''
    const cost = parseFloat(f.cost_per_unit)
    // Counter rate first; the MRP/wholesale rate is the next-best basis for
    // the same ₹/ml model — pegs suggest off MRP until a sale price exists.
    const sp = parseFloat(f.sale_price) || parseFloat(f.mrp)
    const costFloor = cost > 0 ? (cost / bml) * peg : 0
    if (sp > 0) return String(Math.max(Math.ceil(costFloor), Math.round((sp / bml) * peg)))
    const comm = parseFloat(f.commission_value)
    if (!(cost > 0) || !(comm > 0)) return ''
    const pegCost = (cost / bml) * peg
    return String(Math.round(f.commission_type === 'percent' ? pegCost * (1 + comm / 100) : pegCost + (comm / bml) * peg))
  }
  // Peg entries: { on, price, dirty, id?, wasOn?, wasPrice? }. dirty =
  // operator typed a price → live suggestions stop overwriting that row.
  const togglePeg = (peg) => {
    setForm(f => {
      const pegs = { ...(f.pegs || {}) }
      const cur = pegs[peg]
      if (cur === undefined) pegs[peg] = { on: true, price: calcPegPrice(f, peg), dirty: false }
      else pegs[peg] = { ...cur, on: !cur.on }
      return { ...f, pegs }
    })
  }
  // Menu-row base name drops the size token — "Royal Stag 750ml" names its
  // pours "Royal Stag 60ml" and the bottle row just "Royal Stag".
  const baseNameOf = (n) => String(n || '').replace(/\(?\d+(?:\.\d+)?\s*ml\)?/gi, ' ').replace(/\s+/g, ' ').trim()
  const ladderSizes = useMemo(() => {
    const keys = Object.keys(form.pegs || {}).map(Number).filter(n => n > 0)
    return [...new Set([30, 60, 90, 180, ...keys])].sort((a, b) => a - b)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.pegs])
  // Board parity: ≤180ml renders as a peg column, >180ml as a bottle column.
  // Same menu_rows either way — this split is display-only so the ladder
  // reads the same left→right as the POS price board.
  const pourSizes = useMemo(() => ladderSizes.filter(ml => ml <= 180), [ladderSizes])
  const btlSizes = useMemo(() => ladderSizes.filter(ml => ml > 180), [ladderSizes])
  // Re-suggest prices for sizes the operator hasn't manually priced.
  useEffect(() => {
    setForm(f => {
      const pegs = { ...(f.pegs || {}) }
      let changed = false
      for (const [ml, e] of Object.entries(pegs)) {
        if (!e || e.dirty) continue
        const s = calcPegPrice(f, Number(ml))
        if (s && e.price !== s) { pegs[ml] = { ...e, price: s }; changed = true }
      }
      return changed ? { ...f, pegs } : f
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.cost_per_unit, form.bottle_size_ml, form.sale_price, form.mrp, form.commission_type, form.commission_value])
  // Operator typed the 60ml rate they charge → offer to fill every untyped
  // size at the same ₹/ml. Bottle row and manually-priced sizes stay put.
  const rate60 = parseFloat(form.pegs?.[60]?.price)
  const canScaleFrom60 = !!(form.pegs?.[60]?.dirty && rate60 > 0)
  const scaleLadderFrom60 = () => {
    setForm(f => {
      const rate = rate60 / 60 // ₹/ml implied by the operator's 60ml price
      const pegs = { ...(f.pegs || {}) }
      for (const [ml, e] of Object.entries(pegs)) {
        if (Number(ml) === 60 || e.dirty) continue
        pegs[ml] = { ...e, price: String(Math.round(rate * Number(ml))), dirty: false }
      }
      return { ...f, pegs }
    })
  }
  // Rewrite modal — Pricing-Required style: lists the brand family's REAL
  // menu rows (menu_items.name — never a name rebuilt from the SKU) with
  // current + ₹/ml suggestions. Typed cells write via menu.setPrice.
  const [priceModal, setPriceModal] = useState(null) // { rows }
  const [priceBusy, setPriceBusy] = useState(false)
  const openPriceRewrite = async () => {
    if (!editItem?.id) { toast.error('Save the item first, then rewrite'); return }
    const rate = parseFloat(form.sale_price)
    const rows = await window.api.menu.getLinked(editItem.id).catch(() => [])
    const list = (Array.isArray(rows) ? rows : []).map(m => ({
      id: m.id, name: m.name,
      sub: m.peg_size_ml ? `${m.peg_size_ml}ml pour` : (m.category_name || 'Bottle'),
      price: m.price,
      ml: m.peg_size_ml ? Number(m.peg_size_ml) : null,
      suggested: m.peg_size_ml ? (calcPegPrice(form, m.peg_size_ml) || 0) : (rate > 0 ? Math.round(rate) : 0),
    }))
    if (!list.length) { toast.error('No linked menu rows yet — save the Sell as ladder first'); return }
    setPriceModal({ rows: list })
  }
  // Whole-sheet rewrite — every bar menu row in ONE Pricing-Required table:
  // real menu_items names, current prices, and ₹/ml suggestions for pours
  // prorated from each brand family's sealed-row price. Screen scope: only
  // rows linked to THIS screen's liquor items (pegs link the parent shell —
  // a listed row — so whole families come through the id set).
  const openAllPrices = async () => {
    const kIds = new Set()
    const byId = {}
    ;(items || []).forEach(i => { kIds.add(i.id); if (i.parent_item_id) kIds.add(i.parent_item_id); byId[i.id] = i })
    const allBar = (menuRows || []).filter(m => m.inventory_item_id && kIds.has(m.inventory_item_id))
    // Family facts — sealed bottle price, bottle size, MRP — gathered over
    // ALL family rows so the context shows next to the unpriced ones.
    const fam = {}
    allBar.forEach(m => {
      const k = m.parent_item_id || m.inventory_item_id || `x${m.id}`
      fam[k] = fam[k] || {}
      const it = byId[m.inventory_item_id]
      if (Number(it?.mrp) > 0 && !fam[k].mrp) fam[k].mrp = Number(it.mrp)
      if (!m.peg_size_ml) {
        if (Number(m.price) > 0 && !fam[k].sealed) fam[k].sealed = Number(m.price)
        if (Number(m.bottle_size_ml) > 0 && !fam[k].bml) fam[k].bml = Number(m.bottle_size_ml)
      }
    })
    // Missing prices only — this is a fill-in-the-blanks sheet.
    const rows = allBar.filter(m => !(Number(m.price) > 0)).map(m => {
      const k = m.parent_item_id || m.inventory_item_id || `x${m.id}`
      const f = fam[k] || {}
      let suggested = 0
      if (m.peg_size_ml && f.sealed > 0 && f.bml > 0)
        suggested = Math.round((f.sealed / f.bml) * Number(m.peg_size_ml))
      else if (!m.peg_size_ml && f.sealed > 0) suggested = Math.round(f.sealed)
      const ctx = [m.peg_size_ml ? `${m.peg_size_ml}ml pour` : (m.category_name || 'Bottle')]
      if (m.peg_size_ml && f.sealed > 0) ctx.push(`btl ₹${f.sealed}`)
      if (f.mrp > 0) ctx.push(`MRP ₹${f.mrp}`)
      return {
        id: m.id, name: m.name, sub: ctx.join(' · '),
        price: m.price, ml: m.peg_size_ml ? Number(m.peg_size_ml) : null, suggested,
      }
    }).sort((a, b) => a.name.localeCompare(b.name))
    setPriceModal({ item: null, rows, priced: allBar.length - rows.length })
  }
  const applyPriceRewrite = async (edits) => {
    setPriceBusy(true)
    try {
      let saved = 0
      const pegPatch = {}
      for (const [id, val] of Object.entries(edits)) {
        const p = Number(val)
        if (val === '' || !Number.isFinite(p) || p <= 0) continue
        const r = await window.api.menu.setPrice(Number(id), p)
        if (r?.success) {
          saved++
          const row = priceModal.rows.find(x => x.id === Number(id))
          if (row?.ml) pegPatch[row.ml] = p
        }
      }
      if (!saved) { toast.info('No prices to save — type at least one (or Fill all with suggested)'); return }
      toast.success(`Saved ${saved} menu price${saved !== 1 ? 's' : ''}`)
      // Patch the ladder's typed prices so a later item Save can't write
      // the stale values back over the rewrite.
      setForm(f => {
        const pegs = { ...(f.pegs || {}) }
        for (const [ml, p] of Object.entries(pegPatch)) {
          if (pegs[ml]) pegs[ml] = { ...pegs[ml], price: String(p) }
        }
        return { ...f, pegs }
      })
      setPriceModal(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setPriceBusy(false) }
  }
  // Existing menu rows for a SKU → ladder state for the edit modal.
  const sealedRowFor = (item) => menuRows.find(m => m.inventory_item_id === item.id && !m.peg_size_ml)
  // The sealed row COVERING an item — shells never link one themselves;
  // the dedupe puts the single brand row on the first sub-brand SKU. Sub
  // brands without their own row inherit a sibling's for the same reason.
  const sealedRowOf = (item) => {
    if (!item) return null
    const direct = sealedRowFor(item)
    if (direct) return direct
    if (item.is_parent_brand) {
      for (const ch of childrenOf(item.id)) { const r = sealedRowFor(ch); if (r) return r }
    } else if (item.parent_item_id) {
      for (const sib of childrenOf(item.parent_item_id)) { const r = sealedRowFor(sib); if (r) return r }
    }
    return null
  }
  const pegsForItem = (item) => {
    const pegs = {}
    // Peg rows live on the brand shell (v59) — a sub-brand SKU's pegs are
    // owned by its parent, not the SKU itself.
    const ownerId = item.is_parent_brand ? item.id : (item.parent_item_id || item.id)
    menuRows.forEach(m => {
      if (m.inventory_item_id === ownerId && m.peg_size_ml) {
        const wasOn = m.is_available !== 0
        const t = tierMapRef.current?.[m.id] || {}
        pegs[Number(m.peg_size_ml)] = { on: wasOn, price: String(m.price ?? ''), dirty: true, id: m.id, wasOn, wasPrice: m.price }
        // Prefill all 6 area rates — blank input = clear that tier on save.
        for (const tk of AREA_TIER_KEYS) pegs[Number(m.peg_size_ml)][tk] = t[tk] != null ? String(t[tk]) : ''
      }
    })
    return pegs
  }

  // One sell-as ladder row — shared by the pours and bottle-serve groups.
  // Last 6 columns hold per-area rates (AC/Res/Lby/Ctr/Hut/Pcl tiers); a
  // blank cell charges the row's base price in that area.
  const ladderRow = (ml) => {
    const e = (form.pegs || {})[ml]
    const on = !!e && e.on !== false
    const sugg = calcPegPrice(form, ml)
    const btl = ml > 180
    const setPeg = (patch) => setForm(f => ({ ...f, pegs: { ...(f.pegs || {}), [ml]: { ...(f.pegs?.[ml] || {}), on: true, ...patch } } }))
    return (
      <div key={ml} className={`grid ${LADDER_GRID} items-center gap-1.5 px-3 py-1.5 border-b border-gray-100 ${on ? 'bg-white' : 'bg-gray-50/50'}`}>
        <input type="checkbox" checked={on} onChange={() => togglePeg(ml)} className={`w-4 h-4 ${btl ? 'accent-amber-500' : 'accent-violet-600'}`} />
        <span className={`text-xs font-bold ${on ? (btl ? 'text-amber-700' : 'text-violet-700') : 'text-gray-400'}`}>{ml}ml</span>
        <span className="text-xs text-gray-400 tabular-nums">{sugg || '—'}</span>
        <span className="text-[11px] text-gray-500 truncate">{e?.id ? (menuRows.find(r => r.id === e.id)?.name || `${baseNameOf(form.name) || '…'} ${ml}ml`) : `${baseNameOf(form.name) || '…'} ${ml}ml · new`}{e?.id && !e.wasOn ? ' · hidden' : ''}</span>
        <input type="number" min="0" step="0.01" placeholder={sugg || '0'} disabled={!on}
          value={e?.price ?? ''}
          onChange={ev => setPeg({ price: ev.target.value, dirty: true })}
          className={`w-full px-1.5 py-1 text-xs border rounded-md outline-none disabled:bg-gray-100 disabled:text-gray-300 ${btl ? 'border-amber-200 focus:border-amber-400' : 'border-gray-200 focus:border-violet-400'}`} />
        {AREA_TIER_KEYS.map(t => (
          <input key={t} type="number" min="0" step="0.01" placeholder="—" disabled={!on}
            value={e?.[t] ?? ''}
            onChange={ev => setPeg({ [t]: ev.target.value })}
            className="w-full px-1 py-1 text-[11px] text-center border border-sky-200 rounded-md outline-none disabled:bg-gray-100 disabled:text-gray-300 focus:border-sky-400" />
        ))}
      </div>
    )
  }

  // Batch path — ONE ipc creates every size SKU + pool-tagged openings +
  // sealed menu rows in a single transaction (inventory:addBatch); a bad
  // row rolls the whole brand back, nothing half-exists.
  const handleBatchSave = async () => {
    const base = baseNameOf(form.name) || form.name.trim()
    if (!base) { toast.error(t('bstock.brandNameRequired')); return }
    const rows = sizeRowsFilled
    if (!rows.length) { toast.error(t('bstock.addBottleSize')); return }
    if (!barCatsRef.current) {
      const cats = await window.api.menu.getCategories().catch(() => [])
      barCatsRef.current = (Array.isArray(cats) ? cats : []).filter(c => c.item_type === 'bar')
    }
    const catId = ((barCatsRef.current || []).find(c => String(c.name || '').toLowerCase() === String(form.category || '').toLowerCase()) || (barCatsRef.current || [])[0])?.id || null
    const res = await window.api.inventory.addBatch({
      category: form.category, excise_class: form.excise_class || null, origin: form.origin || null,
      display_name: (form.display_name || '').trim() || null, unit: 'Bottles',
      opening_tp_no: form.opening_tp_no, created_by: user?.id,
      menu: { category_id: catId },
      items: rows.map(r => ({
        name: `${base} ${parseInt(r.size_ml)}ml`,
        bottle_size_ml: parseInt(r.size_ml),
        case_size: r.case_size === '' || r.case_size == null ? (caseSizeFor(parseInt(r.size_ml), { name: base, origin: form.origin }) || null) : Number(r.case_size),
        scm_item_code: (r.scm || '').trim() || null,
        sale_price: parseFloat(r.sale_price) || 0,
        mrp: r.mrp === '' || r.mrp == null ? null : parseFloat(r.mrp),
        cost_per_unit: parseFloat(r.cost) || 0,
        tp_qty: parseFloat(r.tp_qty) || 0,
        ntp_qty: hideNonTp ? 0 : (parseFloat(r.ntp_qty) || 0),
      })),
    })
    if (!res?.success) { toast.error(res?.error || t('bstock.batchAddFailed')); return }
    const menuN = rows.filter(r => parseFloat(r.sale_price) > 0).length
    const noScm = rows.filter(r => !(r.scm || '').trim()).length
    toast.success(`${res.created.length} size${res.created.length !== 1 ? 's' : ''} added${menuN ? ` · ${menuN} on menu` : ''}`)
    if (noScm) toast.warning(`${noScm} size${noScm !== 1 ? 's' : ''} missing SCM code — needed for excise`)
    window.dispatchEvent(new Event('menu-changed'))
    setShowAdd(false); setEditItem(null); setForm(emptyForm)
    setBatchMode(false); setSizeRows([newSizeRow()])
    load()
  }

  const doSave = async () => {
    if (batchUI) return handleBatchSave()
    if (!subMulti && !form.name.trim()) { toast.error(t('bstock.brandNameRequired')); return }
    if (subMulti && !subRowsFilled) { toast.error(t('bstock.subBrandRequired')); return }
    const openingQty = joinBottleStock(form.stock_full, form.stock_open_ml, form.bottle_size_ml)
    const data = {
      ...form,
      // Hidden mode: the form prefilled the TP-only figure — add the hidden
      // pool back so the real total (and the NTP pool) is preserved.
      // Add mode keeps 0 here — opening stock lands via a pool-tagged
      // movement after the insert so TP/NTP attribution is right.
      current_stock: editItem ? openingQty + ntpOf(editItem) : 0,
      min_stock_level: parseFloat(form.min_stock_level) || 0, 
      cost_per_unit: parseFloat(form.cost_per_unit) || 0, 
      bottle_size_ml: parseInt(form.bottle_size_ml) || 750,
      case_size: form.case_size === '' || form.case_size == null ? null : parseInt(form.case_size) || null,
      commission_type: form.commission_type || 'fixed',
      commission_value: parseFloat(form.commission_value) || 0,
      mrp: form.mrp,
      // Pack bridge (KitchenStock parity): stock stays in bottles; the pack
      // name + qty lets purchases/recipes say "1 Case" instead of "12 btl".
      purchase_unit: (form.purchase_unit || '').trim() || null,
      consumption_unit: (form.purchase_unit || '').trim() && parseFloat(form.conversion_qty) > 0 ? 'Bottles' : null,
      conversion_qty: (form.purchase_unit || '').trim() ? (parseFloat(form.conversion_qty) || null) : null,
      // Pool tag for stock changes made via edit — backend only writes the
      // movement (and uses this) when the total actually changed.
      pool: form.stock_pool === 'ntp' ? 'ntp' : undefined,
      created_by: user?.id,
      is_liquor: true,
      // Sub-brand consolidation (schema v50)
      is_parent_brand: !!form.is_parent_brand,
      parent_item_id: form.is_parent_brand ? null : (form.parent_item_id || null),
      pour_priority: form.pour_priority === '' || form.pour_priority == null ? null : Number(form.pour_priority)
    }
    // Resolve the bar menu category once — both add and edit may create rows.
    if (!barCatsRef.current) {
      const cats = await window.api.menu.getCategories().catch(() => [])
      barCatsRef.current = (Array.isArray(cats) ? cats : []).filter(c => c.item_type === 'bar')
    }
    const barCats = barCatsRef.current || []
    const catName = String(form.category || '').toLowerCase()
    const catId = (barCats.find(c => String(c.name || '').toLowerCase() === catName) || barCats[0])?.id || null
    const baseName = baseNameOf(form.name) || form.name.trim()
    const pegEntries = Object.entries(form.pegs || {})
      .filter(([ml, e]) => parseInt(ml) > 0 && e && e.on !== false)
    // One-shot sub-brand creation — shared by Add (new shell) and Edit
    // (conversion tick / existing shell). Each named row becomes a real SKU
    // under parentId; TP/NTP qty land as pool-tagged opening movements, the
    // TP no creates a purchase record, and a priced row gets its sealed menu
    // item so the bottle is sellable immediately.
    const createSubRows = async (parentId) => {
      // Dedupe by name — a doubled row in the grid must not create two SKUs.
      const seenNames = new Set()
      const rows = (form.sub_rows || [])
        .filter(s => (s.name || '').trim())
        .filter(s => { const k = s.name.trim().toLowerCase(); return seenNames.has(k) ? false : (seenNames.add(k), true) })
      const createdMenuNames = new Set()
      let subOk = 0
      for (const row of rows) {
        const nm = row.name.trim()
        const rowMrp = parseFloat(row.mrp) || 0
        const sr = await window.api.inventory.add({
          name: nm, category: form.category, unit: 'Bottles', is_liquor: true,
          bottle_size_ml: parseInt(form.bottle_size_ml) || 750,
          case_size: data.case_size,
          excise_class: form.excise_class || null, origin: form.origin || null,
          scm_item_code: (row.scm || '').trim() || null,
          mrp: rowMrp || null,
          purchase_unit: data.purchase_unit, consumption_unit: data.consumption_unit,
          conversion_qty: data.conversion_qty,
          min_stock_level: 0, cost_per_unit: 0,
          is_parent_brand: false, parent_item_id: parentId,
          created_by: user?.id,
        })
        if (!sr?.success) { toast.error(`Sub-brand "${nm}": ${sr?.error || 'failed'}`); continue }
        subOk++
        const tpQ = parseFloat(row.tp_qty) || 0
        const ntpQ = hideNonTp ? 0 : (parseFloat(row.ntp_qty) || 0)
        const tpNo = (row.tp_no || '').trim()
        if (tpQ > 0) await window.api.inventory.adjust({
          inventory_item_id: sr.id, movement_type: 'in', quantity: tpQ,
          reference_type: 'purchase', reason: 'manual_tp_in', tp_no: tpNo || undefined,
          notes: `Opening stock (TP)${tpNo ? ` · TP ${tpNo}` : ''}`, created_by: user?.id,
        })
        if (ntpQ > 0) await window.api.inventory.adjust({
          inventory_item_id: sr.id, movement_type: 'in', quantity: ntpQ,
          reason: 'manual_ntp_in', notes: 'Opening stock (direct)', created_by: user?.id,
        })
        if (parseFloat(row.sale_price) > 0) {
          // The sealed row carries the BRAND's name — sub-brand excise names
          // (RS1/RS2) stay stock-side only. The dedupe then collapses every
          // same-brand sub into ONE sellable row, linked to the first/default
          // sub SKU, so billing drains the default brand.
          // Parent lookup: subMulti picks the shell from `items`; the plain
          // Add-shell path's parent is this very form (not yet in `items`).
          const parentItem = items.find(i => i.id === parentId)
          const brandLabel = dn(parentItem) || form.name
          const menuName = baseNameOf(brandLabel) || brandLabel.trim()
          const dup = createdMenuNames.has(menuName.toLowerCase())
            || menuRows.some(m => !m.peg_size_ml && String(m.name || '').toLowerCase() === menuName.toLowerCase())
          if (!dup) {
            const mr = await window.api.menu.addItem({
              category_id: catId, name: menuName,
              price: parseFloat(row.sale_price),
              is_available: true, inventory_item_id: sr.id,
            })
            if (!mr?.success) toast.error(`Menu row for "${menuName}": ${mr?.error || 'add failed'} — bottle won't be sellable`)
            createdMenuNames.add(menuName.toLowerCase())
            // MRP tier on the sealed row when the sub-brand row carried one
            if (mr?.success && mr.id && rowMrp > 0) {
              await window.api.menu.setTier(mr.id, 'mrp', rowMrp)
            }
          }
        }
      }
      if (subOk) toast.success(`${subOk} sub-brand${subOk !== 1 ? 's' : ''} created`)
    }
    if (editItem) {
      const r = await window.api.inventory.update(editItem.id, data)
      if (!r.success) { toast.error(r.error); return }
      const sealedId = editItem.menu_item_id || null
      // Peg rows consolidate on the shell — same owner id the rename path uses.
      const pegOwnerId = editItem.is_parent_brand ? editItem.id : (editItem.parent_item_id || editItem.id)
      let menuFail = 0
      if (sealedId) {
        // Bottle row follows the ladder tick; price/MRP write through.
        if (form.bottle_on !== form.bottle_was_on) {
          const tr = await window.api.menu.toggleAvailable(sealedId)
          if (!tr?.success) menuFail++
        }
        if (form.bottle_on) {
          if (form.sale_price !== '' && Number(form.sale_price) !== Number(editItem.sale_price)) {
            const pr = await window.api.menu.setPrice(sealedId, parseFloat(form.sale_price))
            if (!pr?.success) menuFail++
          }
          const curMrp = editItem.mrp_price ?? editItem.mrp ?? ''
          if (String(form.mrp) !== String(curMrp)) {
            const tr = await window.api.menu.setTier(sealedId, 'mrp', form.mrp === '' ? null : parseFloat(form.mrp))
            if (!tr?.success) menuFail++
          }
          // Area rates — all 6 floor tiers on the sealed row; blank clears.
          for (const [t, k] of AREA_TIER_FORM_FIELDS) {
            const tr = await window.api.menu.setTier(sealedId, t, form[k] === '' ? null : parseFloat(form[k]))
            if (!tr?.success) menuFail++
          }
        }
      } else if (form.bottle_on && !form.is_parent_brand) {
        // No sealed menu row exists — create it so the bottle sells.
        // Shells never get a sealed row (backend rejects; sealed stays 1:1
        // on a sub-brand).
        const mr = await window.api.menu.addItem({
          category_id: catId, name: baseName,
          price: parseFloat(form.sale_price) || 0,
          is_available: true, inventory_item_id: editItem.id,
        })
        if (mr?.success && form.mrp !== '' && Number(form.mrp) > 0) {
          const tr = await window.api.menu.setTier(mr.id, 'mrp', parseFloat(form.mrp))
          if (!tr?.success) menuFail++
        } else if (!mr?.success) menuFail++
      }
      // Peg ladder diff: new ticks create rows; existing rows follow the
      // tick (hide instead of delete — bills reference the row) + price.
      let pegFail = 0
      for (const [ml, e] of Object.entries(form.pegs || {})) {
        if (!(parseInt(ml) > 0) || !e) continue
        // Fallback lookup — if the row exists but wasn't in form state
        // (stale menuRows), update it instead of inserting a duplicate.
        const existing = e.id
          ? menuRows.find(m => m.id === e.id)
          : menuRows.find(m => m.inventory_item_id === pegOwnerId && m.peg_size_ml === parseInt(ml))
        const exId = e.id || existing?.id
        const exOn = e.id ? e.wasOn : (existing ? existing.is_available !== 0 : false)
        if (!exId) {
          if (!e.on) continue
          const pr = await window.api.menu.addItem({
            category_id: catId, name: `${baseName} ${ml}ml`,
            price: parseFloat(e.price) || 0,
            is_available: true, inventory_item_id: editItem.id, peg_size_ml: parseInt(ml),
          })
          if (pr?.success) {
            for (const t of AREA_TIER_KEYS) {
              if (e[t] !== undefined && e[t] !== '' && Number(e[t]) > 0) {
                await window.api.menu.setTier(pr.id, t, parseFloat(e[t]))
              }
            }
          } else pegFail++
          continue
        }
        if (e.on !== exOn) {
          const tr = await window.api.menu.toggleAvailable(exId)
          if (!tr?.success) menuFail++
        }
        if (e.on && e.price !== '' && Number(e.price) !== Number(existing?.price ?? e.wasPrice)) {
          const pr = await window.api.menu.setPrice(exId, parseFloat(e.price))
          if (!pr?.success) menuFail++
        }
        // Area tiers — only touch rows the form knows about (existing rows
        // were loaded with their tiers; blank clears a stale override).
        if (e.id) {
          for (const t of AREA_TIER_KEYS) {
            if (e[t] === undefined) continue
            const tr = await window.api.menu.setTier(exId, t, e[t] === '' ? null : parseFloat(e[t]))
            if (!tr?.success) menuFail++
          }
        }
      }
      // Menu display name — menu_items.name is what POS chips and bills
      // print; renaming Short Name/display_name never reached it. Renames
      // the covering sealed row (shells → the shared sub-brand row) plus
      // every peg row still titled "<old name> <ml>ml".
      const menuRow = sealedRowOf(editItem)
      const newMenuName = (form.menu_name || '').trim()
      if (menuRow && newMenuName && newMenuName !== menuRow.name) {
        const oldName = menuRow.name
        let rnFail = 0
        const renameRow = async (row, name) => {
          const rr = await window.api.menu.updateItem(row.id, {
            category_id: row.category_id ?? null, name,
            description: row.description || '', price: row.price,
            is_available: row.is_available !== 0,
            inventory_item_id: row.inventory_item_id || null,
            peg_size_ml: row.peg_size_ml || null,
            barcode: row.barcode || null, short_code: row.short_code || null,
          })
          if (!rr?.success) { rnFail++; toast.error(rr?.error || `${t('bstock.renameFailed')} "${name}"`) }
        }
        await renameRow(menuRow, newMenuName)
        for (const m of menuRows) {
          if (!m.peg_size_ml || Number(m.inventory_item_id) !== Number(pegOwnerId)) continue
          if (m.name === `${oldName} ${m.peg_size_ml}ml`) {
            await renameRow(m, `${newMenuName} ${m.peg_size_ml}ml`)
          }
        }
        if (!rnFail) toast.success(`${t('bstock.menuRenamed')} "${newMenuName}"`)
      }
      // Inline sub-brand rows — same one-shot flow as Add mode; parent is the
      // item being edited (shell after the update above).
      if (form.is_parent_brand) await createSubRows(editItem.id)
      const failed = pegFail + menuFail
      toast.success(`Item updated${failed ? ` — ${failed} menu write${failed !== 1 ? 's' : ''} failed` : ''}`)
    } else {
      // "+ Sub" batch — each named row becomes a SKU under the shell;
      // createSubRows writes item → pool openings → sealed menu row (price).
      if (subMulti) {
        await createSubRows(form.parent_item_id)
        window.dispatchEvent(new Event('menu-changed'))
        setShowAdd(false); setEditItem(null); setForm(emptyForm)
        load()
        return
      }
      const r = await window.api.inventory.add(data)
      if (!r.success) { toast.error(r.error); return }
      // Opening stock via a pool-tagged movement (not a silent column write)
      // — TP gets a receipt reason + optional TP no → purchase record; NTP
      // lands in the direct pool. Hidden mode forces TP (all visible stock
      // is TP there).
      if (!form.is_parent_brand && openingQty > 0) {
        const pool = hideNonTp ? 'tp' : (form.stock_pool || 'tp')
        const tpNo = pool === 'tp' ? (form.opening_tp_no || '').trim() : ''
        const ar = await window.api.inventory.adjust({
          inventory_item_id: r.id, movement_type: 'in', quantity: openingQty,
          reference_type: pool === 'tp' ? 'purchase' : null,
          reason: pool === 'tp' ? 'manual_tp_in' : 'manual_ntp_in',
          tp_no: tpNo || undefined,
          notes: `Opening stock (${pool.toUpperCase()})${tpNo ? ` · TP ${tpNo}` : ''}`,
          created_by: user?.id,
        })
        if (!ar?.success) toast.warning(`Item added — opening stock write failed: ${ar?.error || 'unknown'}`)
      }
      // Menu ladder: sealed bottle row (unless unticked) + one row per
      // ticked peg — all land in Menu/POS automatically via brand grouping.
      try {
        let sealedOk = false, pegFail = 0
        // Shells never get a sealed row — sealed bottles link 1:1 to a
        // specific sub-brand SKU, not to the brand.
        if (form.bottle_on !== false && !form.is_parent_brand) {
          const mr = await window.api.menu.addItem({
            category_id: catId, name: baseName,
            price: parseFloat(form.sale_price) || 0,
            is_available: true, inventory_item_id: r.id,
          })
          sealedOk = !!mr?.success
          if (sealedOk) {
            if (form.mrp !== '' && Number(form.mrp) > 0) {
              const tr = await window.api.menu.setTier(mr.id, 'mrp', parseFloat(form.mrp))
              if (tr?.success === false) toast.warning(`MRP tier not saved: ${tr.error || 'failed'}`)
            }
            for (const [t, k] of AREA_TIER_FORM_FIELDS) {
              if (form[k] !== '' && Number(form[k]) > 0) {
                await window.api.menu.setTier(mr.id, t, parseFloat(form[k]))
              }
            }
          } else {
            toast.warning(`Item added — menu link failed: ${mr?.error || 'unknown'}`)
          }
        }
        for (const [ml, e] of pegEntries) {
          const pr = await window.api.menu.addItem({
            category_id: catId, name: `${baseName} ${ml}ml`,
            price: parseFloat(e?.price) || 0,
            is_available: true, inventory_item_id: r.id, peg_size_ml: parseInt(ml),
          })
          if (pr?.success) {
            for (const t of AREA_TIER_KEYS) {
              if (e?.[t] !== undefined && e[t] !== '' && Number(e[t]) > 0) {
                await window.api.menu.setTier(pr.id, t, parseFloat(e[t]))
              }
            }
          } else pegFail++
        }
        const pegOk = pegEntries.length - pegFail
        if (sealedOk || pegOk) {
          toast.success(`Item added${sealedOk ? ' + bottle on menu' : ''}${pegOk ? ` +${pegOk} peg${pegOk !== 1 ? 's' : ''}` : ''}${sealedOk && !(parseFloat(form.sale_price) > 0) ? ' — set a price in Menu' : ''}`)
        } else {
          toast.success('Item added — not on menu')
        }
        if (pegFail) toast.warning(`${pegFail} peg row${pegFail !== 1 ? 's' : ''} failed — add in Menu`)
      } catch (e) {
        toast.warning(`Item added — menu link failed: ${e.message}`)
      }
      // One-shot brand setup — every named sub-brand row becomes a real SKU
      // under this shell (shared helper, same as edit-mode conversion).
      if (form.is_parent_brand) await createSubRows(r.id)
    }
    window.dispatchEvent(new Event('menu-changed'))
    setShowAdd(false); setEditItem(null)
    setForm(emptyForm)
    load()
  }

  // Guarded entry — drops any second fire while a save is in flight.
  const handleSave = async () => {
    if (saveBusyRef.current) return
    saveBusyRef.current = true
    setSaving(true)
    try { await doSave() } finally { saveBusyRef.current = false; setSaving(false) }
  }

  const handleDelete = async (pin) => {
    setDeleting(true)
    const r = await window.api.inventory.delete(deleteTarget.id, pin)
    setDeleting(false)
    if (!r.success) { setPinErr(r.error || 'Delete failed'); return }
    setPinErr('')
    toast.success(t('kstock.itemDeleted')); setDeleteTarget(null); load()
  }

  const handleZeroAll = async (pin) => {
    setZeroing(true)
    const r = await window.api.inventory.zeroAll('bar', user?.id, pin, zeroSel?.target)
    setZeroing(false)
    if (!r.success) { setPinErr(r.error || 'Zero failed'); return }
    setPinErr('')
    toast.success(`${t('kstock.stockZeroedFor')} ${r.count} ${t('kstock.itemsWord')}`)
    setShowZeroConfirm(false)
    setZeroSel(null)
    load()
  }

  const handleAdjust = async () => {
    if (!adjustForm.stock_full && !adjustForm.stock_open_ml) { toast.error(t('kstock.qtyRequired')); return }
    let notes = adjustForm.notes || ''
    if (adjustForm.movement_type === 'in' && (adjustForm.supplier || adjustForm.invoice)) {
      const parts = []
      if (adjustForm.supplier) parts.push(`Supplier: ${adjustForm.supplier}`)
      if (adjustForm.invoice) parts.push(`Invoice: ${adjustForm.invoice}`)
      if (parts.length > 0) notes = notes ? `${notes} | ${parts.join(', ')}` : parts.join(', ')
    }
    // Pool pick (visible mode): TP → purchase receipt + optional TP no →
    // purchase history; NTP → direct pool. Under a pool view the viewed
    // pool is forced — an add on the NTP view IS NTP stock. Hidden mode
    // forces TP — an unreferenced stock-in would land in the invisible pool.
    const adjQty = joinBottleStock(adjustForm.stock_full, adjustForm.stock_open_ml, showAdjust.bottle_size_ml)
    const isTp = poolView ? poolView === 'tp' : (hideNonTp || adjustForm.pool === 'tp')
    const tpNo = adjustForm.movement_type === 'in' && isTp ? (adjustForm.tp_no || '').trim() : ''
    if (tpNo) notes = notes ? `${notes} · TP ${tpNo}` : `TP ${tpNo}`
    // Pool-view exact count: the typed figure is the VIEWED pool's count.
    // NTP view → declare stock_set_ntp, physical columns untouched (TP
    // recomputes from physical). TP view → physical = count + NTP (pool
    // preserved, neutral reason; stock_set_tp would wipe the NTP pool).
    // A TP-view 'out' with no reason picked drains TP only (clear_tp);
    // the NTP view already drains exempt-first.
    const adjReal = items.find(x => x.id === showAdjust.id) || showAdjust
    const adjStore = Number(adjReal.store_stock) || 0
    const adjCounter = Number(adjReal.counter_stock) || 0
    const adjNtp = Math.max(0, ntpPoolOf(adjReal))
    const poolSet = poolView && adjustForm.movement_type === 'adjustment'
      ? (poolView === 'ntp'
          ? { quantity: adjQty, reason: 'stock_set_ntp', store_stock: adjStore, counter_stock: adjCounter }
          : { quantity: adjQty + adjNtp, reason: 'manual_set',
              store_stock: Math.max(0, adjQty + adjNtp - adjCounter), counter_stock: adjCounter })
      : {}
    const reason = (adjustForm.movement_type === 'out' && !adjustForm.reason && poolView === 'tp' ? 'clear_tp' : adjustForm.reason)
      || (adjustForm.movement_type === 'in' ? (isTp ? 'manual_tp_in' : 'manual_ntp_in') : null)
    const r = await window.api.inventory.adjust({
      inventory_item_id: showAdjust.id,
      movement_type: adjustForm.movement_type,
      quantity: adjQty,
      notes,
      created_by: user?.id,
      reference_type: adjustForm.movement_type === 'in' && isTp ? 'purchase' : undefined,
      tp_no: tpNo || undefined,
      reason,
      ...poolSet,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('kstock.stockAdjusted')); setShowAdjust(null)
    setAdjustForm({ movement_type: 'in', stock_full: '', stock_open_ml: '', notes: '', supplier: '', invoice: '', reason: '', pool: 'tp', tp_no: '' }); load()
  }

  // Click a stock cell → popover quick edit. Semantics per field:
  //   total  Set → absolute set (counter preserved, store gets remainder)
  //          Add → 'in' delta; TP = purchase receipt (excise-tracked),
  //          NTP = exempt receipt. Pool only exists when the split is on.
  //   store  Add → 'in' (lands in store + total). Pool pick offered in
  //          visible mode like the total cell — TP = purchase receipt,
  //          NTP = exempt receipt; hidden mode forces TP.
  //   counter/total-else Set/Add → absolute 'adjustment' on that column
  //          ('in' can't write counter directly).
  const openCellEdit = (item, field, e) => openCellEditAt(item, field, e.currentTarget)
  const openCellEditAt = (item, field, el) => {
    const r = el.getBoundingClientRect()
    // `item` may be a displayed (TP-only) copy — recover the real row for the
    // backend write and keep the displayed qty for the popover's prefill.
    const real = items.find(x => x.id === item.id) || item
    const displayQty = Number(item[field === 'total' ? 'current_stock' : `${field}_stock`]) || 0
    setCellEdit({ item: real, field, anchorEl: el, anchor: { left: r.left, bottom: r.bottom, top: r.top }, displayQty })
  }
  // Enter on a highlighted row = the counting action — open the Total stock
  // editor anchored to that row's Total cell. Parent brands carry no own
  // stock → fall back to the full edit modal.
  const openTotalFor = (idx) => {
    const item = orderedItems[idx]
    if (!item) return
    if (item.is_parent_brand) { openEdit(item); return }
    const cell = document.querySelector(`[data-row-idx="${idx}"]`)?.querySelectorAll('td')[3]
    if (cell) openCellEditAt(item, 'total', cell)
    else openEdit(item)
  }
  const applyCellEdit = async (mode, qty, pool, tpNo) => {
    if (adjustBusyRef.current) return // double-fire — one movement per apply
    adjustBusyRef.current = true
    setAdjustBusy(true)
    const { item, field } = cellEdit
    const counter = Number(item.counter_stock) || 0
    const store = Number(item.store_stock) || 0
    // Pool-view translation — the operator typed a figure in the VIEWED
    // pool's space. showPool = the Count-as picker (All-pools view only);
    // under a pool filter the view itself is the pool and effPool decides
    // receipt tagging. delta translates a typed set back to physical
    // ('all' view → delta is just the physical change).
    const showPool = !hideNonTp && !poolView
    const effPool = poolView || (showPool ? pool : 'tp')
    const ntp = Math.max(0, ntpPoolOf(item))
    const shownQty = cellEdit.displayQty || 0
    const delta = qty - shownQty
    const tpTag = tpNo ? ` · TP ${tpNo}` : ''
    const label = field === 'total' ? 'Total' : field === 'store' ? 'Store' : 'Counter'
    let payload
    if (mode === 'set') {
      if (poolView === 'ntp') {
        // Typed figure IS the NTP quantity — declare the pool absolute.
        // Total: physical columns untouched (TP recomputes from physical).
        // Store/counter: physical column moves by the delta AND the pool
        // grows by it, so the declared NTP figure is covered.
        payload = {
          inventory_item_id: item.id, movement_type: 'adjustment',
          quantity: field === 'total' ? qty : ntp + delta,
          store_stock: field === 'total' ? store : field === 'counter' ? store : store + delta,
          counter_stock: field === 'counter' ? counter + delta : counter,
          reason: 'stock_set_ntp',
          notes: `${label} (NTP) ${shownQty.toFixed(2)} → ${qty.toFixed(2)} btl`, created_by: user?.id,
        }
      } else {
        const realQty = (field === 'counter' ? counter : field === 'store' ? store : store + counter) + delta
        const newStore = field === 'counter' ? store : field === 'total' ? Math.max(0, realQty - counter) : realQty
        const newCounter = field === 'counter' ? realQty : counter
        payload = {
          inventory_item_id: item.id, movement_type: 'adjustment', quantity: realQty,
          store_stock: newStore, counter_stock: newCounter,
          reason: field === 'total' && showPool ? (pool === 'ntp' ? 'stock_set_ntp' : 'stock_set_tp') : 'manual_set',
          notes: `${label} set to ${qty.toFixed(2)} btl`, created_by: user?.id,
        }
      }
    } else {
      if (field === 'counter') {
        const newCounter = counter + qty
        // NTP stock landing on the counter: adjustments can't bump the NTP
        // pool by delta — declare the absolute (old pool + added qty) so the
        // displayed NTP-counter figure actually grows. Other views stay a
        // pool-neutral column write (TP absorbs it automatically).
        payload = effPool === 'ntp'
          ? { inventory_item_id: item.id, movement_type: 'adjustment', quantity: ntp + qty,
              store_stock: store, counter_stock: newCounter, reason: 'stock_set_ntp',
              notes: `Counter (NTP) +${qty.toFixed(2)} → ${newCounter.toFixed(2)} btl`, created_by: user?.id }
          : { inventory_item_id: item.id, movement_type: 'adjustment', quantity: qty,
              store_stock: store, counter_stock: newCounter, reason: 'manual_set',
              notes: `Counter +${qty.toFixed(2)} → ${newCounter.toFixed(2)} btl`, created_by: user?.id }
      } else if (effPool === 'tp') {
        // TP receipt — picked in All view, forced under the TP view or
        // hidden mode (every displayed add is TP → visible + bookable).
        payload = {
          inventory_item_id: item.id, movement_type: 'in', quantity: qty,
          reference_type: 'purchase', reason: 'manual_tp_in', tp_no: tpNo,
          notes: `Quick add ${qty.toFixed(2)} btl (TP)${tpTag}`, created_by: user?.id,
        }
      } else {
        payload = {
          inventory_item_id: item.id, movement_type: 'in', quantity: qty,
          reason: 'manual_ntp_in',
          notes: `Quick add ${qty.toFixed(2)} btl`, created_by: user?.id,
        }
      }
    }
    const r = await window.api.inventory.adjust(payload)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('kstock.stockUpdated')); setCellEdit(null); load()
  }

  const openEdit = (item) => {
    setBatchMode(false)
    setEditItem(item);
    const split = splitBottleStock(item.current_stock, item.bottle_size_ml)
    setCatNewMode(false)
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
      counter_auto: !!item.counter_auto,
      store_par: item.store_par ?? '',
      preferred_supplier_id: item.preferred_supplier_id ?? '',
      purchase_unit: item.purchase_unit || '',
      conversion_qty: item.conversion_qty ?? '',
      sale_price: item.sale_price != null ? String(item.sale_price) : '',
      mrp: (item.mrp_price ?? item.mrp) != null ? String(item.mrp_price ?? item.mrp) : '',
      stock_pool: 'tp',
      pegs: pegsForItem(item),
      pegCustom: '',
      bottle_on: sealedRowFor(item) ? sealedRowFor(item).is_available !== 0 : false,
      bottle_was_on: sealedRowFor(item) ? sealedRowFor(item).is_available !== 0 : false,
      is_parent_brand: !!item.is_parent_brand,
      parent_item_id: item.parent_item_id || '',
      pour_priority: item.pour_priority ?? '',
      menu_name: sealedRowOf(item)?.name || '',
      // Prefill the sealed row's 6 area rates — blank clears that tier.
      ...Object.fromEntries(AREA_TIER_FORM_FIELDS.map(([t, k]) => {
        const v = tierMapRef.current?.[sealedRowOf(item)?.id]?.[t]
        return [k, v != null ? String(v) : '']
      })),
    });
    setShowAdd(true)
  }

  // "Add sub-brand" — same form in add mode, parent pre-set and identity
  // fields inherited from the shell. The operator types the sub-brand's own
  // name + SCM code; stock goes here, never on the shell.
  const openAddSubBrand = (shell) => {
    setEditItem(null); setCatNewMode(false); setBatchMode(false); setSizeRows([newSizeRow()])
    setForm({
      ...emptyForm,
      parent_item_id: shell.id,
      category: shell.category || 'Whisky',
      bottle_size_ml: String(shell.bottle_size_ml || 750),
      case_size: shell.case_size ?? '',
      purchase_unit: shell.purchase_unit || '',
      conversion_qty: shell.conversion_qty ?? '',
      excise_class: shell.excise_class || '',
      origin: shell.origin || '',
      sub_rows: [{ name: '', tp_qty: '', ntp_qty: '', tp_no: '', scm: '', sale_price: '', mrp: '' }],
    })
    setShowAdd(true)
  }

  // POS deep-link: right-click a brand tile → "Add sub-brand" lands here
  // with the shell id; open the form once the item list is loaded.
  useEffect(() => {
    const want = location.state?.addSubBrandFor
    if (!want || !items.length) return
    const shell = items.find(i => i.id === want && i.is_parent_brand)
    if (shell) openAddSubBrand(shell)
    navigate(location.pathname, { replace: true, state: {} })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, items])

  const handleIssueToCounter = async () => {
    const qty = parseFloat(issueQty)
    if (!qty || qty <= 0) {
      toast.error(t('bstock.enterValidQty'))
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
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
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
    toast.success(`${qty} ${t('bstock.bottlesOf')} ${dn(showReturnModal)} ${t('bstock.returnedToStore')}`)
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
    toast.success(par > 0 ? `${t('bstock.counterParSet')} ${par} btl${parAutoDraft ? ' + auto-replenish' : ''}` : t('bstock.counterParCleared'))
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
    if (qty <= 0) { toast.error(t('bstock.noStoreStock')); return }
    const r = await window.api.inventory.issueToCounter({
      inventory_item_id: item.id, quantity: qty,
      notes: `Issued to par (${item.counter_par})`, created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${qty} ${t('bstock.bottlesOf')} ${dn(item)} ${t('bstock.issuedToCounter')}`)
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
    if (!r?.success) { toast.error(r?.error || t('bstock.changeSellOrderFailed')); return }
    toast.success(`${dn(item)}: sales will use ${next === 'tp' ? 'TP' : 'non-TP'} stock first`)
    load()
  }

  // House default — ONE settings write, not a marker per brand. Per-brand
  // pills still write their own markers and override this default.
  const bulkSetPoolPriority = async (mode) => {
    const r = await window.api.settings.set('pool_default_priority', mode)
    if (r?.success === false) { toast.error(r.error || t('bstock.sellOrderSaveFailed')); return }
    setPoolDefault(mode === 'tp' ? 'tp' : 'ntp')
    toast.success(`House sell order: sales drain ${mode === 'tp' ? 'TP (excise)' : 'non-TP (direct)'} stock first — per-brand flips still override`)
    load()
  }

  const allTpFirst = poolDefault === 'tp'
  const allNtpFirst = poolDefault === 'ntp'
  // Brands whose own marker overrides the house default right now — the
  // count shows next to the toggle so mixed states are never a surprise.
  const poolOverrides = items.filter(i => !i.is_parent_brand && pools[i.id] && pools[i.id].priority !== poolDefault).length

  // Per-item stock movement audit log
  const openMovements = async (item) => {
    setShowMovements(item); setMovementsLoading(true); setMovements([])
    try {
      const res = await window.api.inventory.getMovements(item.id, 100)
      setMovements(Array.isArray(res) ? res : [])
    } catch { setMovements([]) }
    setMovementsLoading(false)
  }

  // --- Inter-hotel transfer (internal sale order, NTP stock) ---
  const openTransfer = async (presetItem) => {
    setTransferForm({ receiver_id: '', payment_method: 'cash', transfer_date: format(new Date(), 'yyyy-MM-dd'), notes: '' })
    // Right-click → Transfer Stock pre-picks the row's item; toolbar button
    // passes the click event (no .id) so it still opens empty.
    setTransferRows([presetItem?.id
      ? { item_id: String(presetItem.id), qty: '', rate: String(presetItem.mrp_price || presetItem.mrp || presetItem.sale_price || presetItem.cost_per_unit || '') }
      : { item_id: '', qty: '', rate: '' }])
    setNewRecvMode(false)
    setNewRecv({ name: '', phone: '', address: '' })
    setShowTransfer(true)
    // role-gated (OM) — a denied call returns {success:false}, not an array
    try { const r = await window.api.transfers.listReceivers(); setReceivers(Array.isArray(r) ? r : []) } catch { setReceivers([]) }
  }
  const saveReceiver = async () => {
    if (!newRecv.name.trim()) { toast.error(t('bstock.hotelNameRequired')); return }
    const res = await window.api.transfers.addReceiver(newRecv)
    if (!res?.success) { toast.error(res?.error || t('bstock.receiverSaveFailed')); return }
    const rl = await window.api.transfers.listReceivers()
    setReceivers(Array.isArray(rl) ? rl : [])
    setTransferForm(f => ({ ...f, receiver_id: String(res.receiver.id) }))
    setNewRecvMode(false)
    toast.success(`Receiver "${res.receiver.name}" saved`)
  }
  const updateTrfRow = (i, patch) => setTransferRows(r => r.map((row, j) => {
    if (j !== i) return row
    const next = { ...row, ...patch }
    // Auto-fill rate from MRP → sale price → cost when an item is picked and
    // the operator hasn't typed one yet.
    if (patch.item_id && !next.rate) {
      const it = items.find(x => x.id === Number(patch.item_id))
      if (it) next.rate = String(it.mrp || it.sale_price || it.cost_per_unit || '')
    }
    return next
  }))
  const trfTotalQty = transferRows.reduce((s, r) => s + (parseFloat(r.qty) || 0), 0)
  const trfTotalAmt = transferRows.reduce((s, r) => s + (parseFloat(r.qty) || 0) * (parseFloat(r.rate) || 0), 0)
  const saveTransfer = async () => {
    if (!transferForm.receiver_id) { toast.error(t('bstock.chooseReceiver')); return }
    const lines = transferRows
      .filter(r => r.item_id && parseFloat(r.qty) > 0)
      .map(r => ({ inventory_item_id: Number(r.item_id), qty: parseFloat(r.qty), rate: parseFloat(r.rate) || 0 }))
    if (!lines.length) { toast.error(t('bstock.addItemQty')); return }
    setTransferSaving(true)
    try {
      const res = await window.api.transfers.create({
        receiver_id: Number(transferForm.receiver_id),
        transfer_date: transferForm.transfer_date,
        payment_method: transferForm.payment_method,
        notes: transferForm.notes,
        items: lines,
        created_by: user?.id,
      })
      if (!res?.success) { toast.error(res?.error || t('bstock.transferFailed')); return }
      toast.success(`Transfer ${res.transfer_no} created · ₹${Math.round(res.total_amount).toLocaleString('en-IN')}`)
      setShowTransfer(false)
      load()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setTransferSaving(false)
    }
  }

  // --- Pool-scoped display math ------------------------------------------
  // The grid renders ONE pool's figures, never a fused view. NTP is
  // attributed to the STORE column first (direct purchases land in store via
  // 'in' movements), overflow to counter — keeps displayed
  // store + counter = total in every view. Real numbers never change; only
  // what renders. poolView: hide_non_tp forces 'tp'; otherwise the pool
  // filter scopes cells — TP → TP stock, Non-TP → NTP stock, all → full.
  const poolView = hideNonTp ? 'tp' : (poolSeg === 'tp' || poolSeg === 'ntp' ? poolSeg : null)
  const ntpPoolOf = (i) => Number(pools[i?.id]?.non_tp) || 0
  const ntpOf = (i) => hideNonTp ? ntpPoolOf(i) : 0
  const visItem = (i) => {
    if (!poolView) return i
    const s = Number(i.store_stock) || 0
    const c = Number(i.counter_stock) || 0
    // Negative stock is a data-error flag — never mask it behind display math.
    if (s < 0 || c < 0) return i
    const ntp = Math.max(0, ntpPoolOf(i))
    const ntpS = Math.min(ntp, s)
    const ntpC = Math.min(Math.max(0, ntp - s), c)
    if (poolView === 'ntp') return { ...i, store_stock: ntpS, counter_stock: ntpC, current_stock: ntpS + ntpC }
    if (!ntp) return i
    const vs = s - ntpS
    const vc = c - ntpC
    return { ...i, store_stock: vs, counter_stock: vc, current_stock: vs + vc }
  }
  // Brand shells aggregate their sub-brands' stock for display; they hold
  // none of their own and are excluded from every stat total (children
  // already contribute the real numbers).
  const byParent = useMemo(() => {
    const m = {}
    items.forEach(i => { if (i.parent_item_id) (m[i.parent_item_id] ||= []).push(i) })
    return m
  }, [items])
  const childrenOf = (id) => byParent[id] || []
  const parentNameOf = (id) => dn(items.find(i => i.id === id)) || `#${id}`
  const baseItems = poolView ? items.map(visItem) : items
  const displayItems = baseItems.map(i => i.is_parent_brand
    ? { ...i,
        store_stock: childrenOf(i.id).reduce((s, c) => s + (Number(visItem(c).store_stock) || 0), 0),
        counter_stock: childrenOf(i.id).reduce((s, c) => s + (Number(visItem(c).counter_stock) || 0), 0),
        current_stock: childrenOf(i.id).reduce((s, c) => s + (Number(visItem(c).current_stock) || 0), 0) }
    : i)

  // Stat cards follow the displayed (view-scoped) stock — under a pool
  // filter they total the viewed pool, matching the grid. Shells excluded
  // so the aggregate doesn't double-count their sub-brands.
  const realItems = displayItems.filter(i => !i.is_parent_brand)
  const totalBottles = realItems.reduce((sum, i) => sum + (i.current_stock || 0), 0)
  const storeBottles = realItems.reduce((sum, i) => sum + (i.store_stock || 0), 0)
  const counterBottles = realItems.reduce((sum, i) => sum + (i.counter_stock || 0), 0)
  const totalValue = realItems.reduce((sum, i) => sum + ((i.current_stock || 0) * (i.cost_per_unit || 0)), 0)
  // Below-min only counts items with a real threshold set (>0) — the default
  // 0 threshold flagged every empty row as "below minimum".
  const lowStockCount = realItems.filter(i => (Number(i.min_stock_level) || 0) > 0 && i.current_stock <= i.min_stock_level).length
  const counterEmptyCount = realItems.filter(i => i.counter_stock <= 0).length
  // "Below par" = counter is under its declared par (items without par don't
  // count). Clicking the card jumps to the counterLow filter.
  const belowParCount = realItems.filter(i => (Number(i.counter_par) || 0) > 0 && Number(i.counter_stock) < Number(i.counter_par)).length
  // Godown side of the same morning check — items under their store_par
  // belong on the purchase list (Load Godown button badge).
  const belowStoreParCount = realItems.filter(i => (Number(i.store_par) || 0) > 0 && Number(i.store_stock) < Number(i.store_par)).length

  // Stock display unit — 'btl' bottles / 'ml' physical liquid / 'cs' cases.
  // Returns { main, sub }: main is the big number, sub the alt-unit hint.
  const fmtStock = (item, qty) => {
    const q = Number(qty) || 0
    if (unitMode === 'ml') {
      const ml = Math.round(q * (Number(item.bottle_size_ml) || 750))
      return { main: ml.toLocaleString('en-IN'), unit: 'ml', sub: `= ${q.toFixed(2)} btl` }
    }
    if (unitMode === 'cs') {
      const cs = Number(item.case_size) || Number(item.conversion_qty) || 0
      if (cs <= 0) return { main: q.toFixed(2), unit: 'btl', sub: 'no case size' }
      const pack = (item.purchase_unit || 'cs').toLowerCase()
      return { main: (q / cs).toFixed(1), unit: pack, sub: `= ${q.toFixed(2)} btl` }
    }
    // '4 + 280ml' — one stock layout everywhere (shared stockFmt).
    return { main: fmtBtlMl(item, q), unit: 'btl', sub: null }
  }

  // Filtered list — shared by the table render and arrow-key nav
  // Category pills from the liquor items themselves (count-sorted; the old
  // getCategories IPC leaked kitchen categories in here).
  const catCounts = items.reduce((m, i) => { const c = i.category || 'General'; m.set(c, (m.get(c) || 0) + 1); return m }, new Map())
  const catList = [...catCounts.keys()].sort((a, b) =>
    (a === 'General') - (b === 'General') || catCounts.get(b) - catCounts.get(a) || a.localeCompare(b))
  const CAT_PILL_LIMIT = 8
  const visibleCats = showAllCats ? catList : catList.slice(0, CAT_PILL_LIMIT)
  // Category dropdown options — the categories already in use first
  // (most-used order, same as the pills), then the standard excise types
  // so a new brand can be filed correctly without re-typing.
  const catOptions = [...new Set([...catList, ...Object.keys(EXCISE_SUGGEST).sort()])]

  // Non-standard excise classes already in use — reusable in the class
  // dropdown so operators pick the same token instead of re-typing variants.
  const STANDARD_CLASSES = useMemo(() => new Set(['spirits', 'mml', 'wine', 'fermented', 'mild', 'bitters']), [])
  const customClasses = useMemo(
    () => [...new Set(items.map(i => String(i.excise_class || '').toLowerCase()).filter(c => c && !STANDARD_CLASSES.has(c)))].sort(),
    [items, STANDARD_CLASSES]
  )
  const normClass = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

  // Pool quantities from the excise-pool replay map (keyed by inventory_item_id).
  // Parent brand shells aggregate their sub-brands' pools — same rule as the
  // stock columns above. Epsilon absorbs float dust from bottle-fraction math.
  const POOL_EPS = 0.001
  const poolQty = (i, k) => i.is_parent_brand
    ? childrenOf(i.id).reduce((s, c) => s + (Number(pools[c.id]?.[k]) || 0), 0)
    : (Number(pools[i.id]?.[k]) || 0)

  // Filtered list — shared by the table render and arrow-key nav.
  // Search matches brand, short name, category, SCM code and bottle size
  // ("750" or "750ml" both work).
  const filteredItems = displayItems.filter(i => {
    const q = search.trim().toLowerCase()
    if (q && !(`${i.name} ${i.display_name || ''} ${i.category} ${i.brand || ''} ${i.scm_item_code || ''} ${i.bottle_size_ml || ''}ml`.toLowerCase().includes(q))) return false
    // Pool pills — items holding that pool right now. An item can hold both
    // pools; it appears under TP and Non-TP alike. Hidden mode keeps the
    // grid TP-only as before (no NTP UI at all).
    if (!hideNonTp && poolSeg === 'tp' && !(poolQty(i, 'tp') > POOL_EPS)) return false
    if (!hideNonTp && poolSeg === 'ntp' && !(poolQty(i, 'non_tp') > POOL_EPS)) return false
    return filter === 'all' || (filter === 'low' ? ((Number(i.min_stock_level) || 0) > 0 && i.current_stock <= i.min_stock_level) : filter === 'counterLow' ? ((Number(i.counter_par) || 0) > 0 && i.counter_stock < i.counter_par) : i.category === filter)
  })

  // Display grouping — same stripped base name collapses under one brand
  // header row (its bottle sizes), shells carry their sub-brands.
  // orderedItems = flat render/nav order: shell first, then SKUs by size.
  const groupKeyOf = (it) => it.is_parent_brand ? `shell-${it.id}`
    : it.parent_item_id ? `shell-${it.parent_item_id}`
    : `bn-${(baseNameOf(it.name) || it.name).toLowerCase()}`
  const groupByKey = new Map()
  for (const it of filteredItems) {
    const k = groupKeyOf(it)
    if (!groupByKey.has(k)) groupByKey.set(k, { key: k, items: [] })
    groupByKey.get(k).items.push(it)
  }
  for (const g of groupByKey.values()) {
    const rowSort = (i) => (Number(i.store_sort) > 0 ? Number(i.store_sort) : (Number(i.counter_sort) > 0 ? 100000 + Number(i.counter_sort) : 200000))
    g.items.sort((a, b) => (Number(!!b.is_parent_brand) - Number(!!a.is_parent_brand))
      || (rowSort(a) - rowSort(b)) || ((a.bottle_size_ml || 0) - (b.bottle_size_ml || 0)) || a.name.localeCompare(b.name))
    const head = g.items[0]
    g.label = baseNameOf(head.name) || dn(head)
    // Shells already render their children's combined stock — summing them
    // here would double-count. Totals/counts only use real SKU rows.
    g.skuCount = g.items.filter(i => !i.is_parent_brand).length
    g.totals = g.items.filter(i => !i.is_parent_brand).reduce((s, i) => ({
      store: s.store + (Number(i.store_stock) || 0),
      counter: s.counter + (Number(i.counter_stock) || 0),
      total: s.total + (Number(i.current_stock) || 0),
    }), { store: 0, counter: 0, total: 0 })
    g.noScm = g.items.filter(i => !i.is_parent_brand && !(i.scm_item_code || '').trim()).length
  }
  // Groups render in godown register order — the client's sheet sequence
  // lives on each item's store_sort; a group takes its earliest member's
  // slot, counter_sort is the legacy fallback, unordered groups tail off.
  const groupSort = (g) => {
    const sv = g.items.map((i) => i.store_sort).filter((v) => v != null && v !== 0)
    if (sv.length) return Math.min(...sv)
    const cv = g.items.map((i) => i.counter_sort).filter((v) => v != null && v !== 0)
    return cv.length ? Math.min(...cv) : null
  }
  const orderedItems = [...groupByKey.values()]
    .sort((a, b) => {
      const ao = groupSort(a), bo = groupSort(b)
      if (ao != null || bo != null) {
        if (ao == null) return 1
        if (bo == null) return -1
        if (ao !== bo) return ao - bo
      }
      return a.label.localeCompare(b.label)
    })
    .flatMap(g => g.items)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const toggleGroup = (k) => setCollapsed(s => {
    const n = new Set(s)
    if (n.has(k)) n.delete(k); else n.add(k)
    return n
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
    rows: orderedItems.map(i => [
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
    // filteredItems rows already carry displayed (TP-only) figures when hidden.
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
      { label: 'Type' }, { label: 'Qty', right: true }, { label: 'Reason' }, { label: 'Notes' },
      { label: 'Date' }, { label: 'By' },
    ],
    rows: movements.map(m => [
      (m.movement_type || m.type || '').replace(/_/g, ' '),
      `${['in', 'return_to_store', 'purchase'].includes(m.movement_type) ? '+' : '-'}${Math.abs(Number(m.quantity) || 0)}`,
      MOVEMENT_REASON_LABELS[String(m.reason || '').toLowerCase()]?.[0] || (m.reason || '—'),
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
  const modalOpen = showAdd || editItem || showAdjust || showIssueModal || showReturnModal || showMovements || deleteTarget || showZeroScope || showZeroConfirm || showOpening || cellEdit
  const navSearchKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, orderedItems.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (orderedItems[idx]) { e.preventDefault(); openTotalFor(idx) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (modalOpen) return
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, orderedItems.length - 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
      else if (e.key === 'Enter' && highlightedIdx >= 0 && orderedItems[highlightedIdx]) { e.preventDefault(); openTotalFor(highlightedIdx) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [orderedItems, highlightedIdx, modalOpen])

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
            <div className="flex items-center gap-1.5 mr-1" title={`Last refreshed ${format(lastUpdated, 'h:mm:ss a')}`}>
              <div className={`w-2 h-2 rounded-full ${nowTick - lastUpdated < 90000 ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">
                Updated {relTime(lastUpdated, nowTick)}
              </span>
            </div>
            <Button variant="secondary" size="sm" icon={BookOpen} onClick={() => navigate('/daily-report')}>Daily Register</Button>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load()}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={() => { setEditItem(null); setForm(emptyForm); setCatNewMode(false); setBatchMode(false); setSizeRows([newSizeRow()]); setShowAdd(true) }}>Add Item</Button>
          </div>
        }
      />

      {/* Toolbar — bulk/data actions on the left, pool sell-order on the
          right. Everything that used to crowd (and clip) the TopBar lives
          here now; nothing was removed. */}
      <div className="px-6 pt-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-2 flex items-center gap-2 flex-wrap">
          <ExportMenu doc={stockDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
          <button onClick={() => setShowOpening(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm shadow-violet-200 transition-colors">
            <ClipboardPaste className="w-3.5 h-3.5" /> Opening Stock
          </button>
          {/* Transfer Out is an NTP-only operation (transfer_out drains the
              exempt pool entirely) — it must not exist in hidden mode. */}
          {!hideNonTp && (
            <button onClick={openTransfer}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm shadow-rose-200 transition-colors"
              title="Move NTP stock to another hotel — internal sale order, priced lines">
              <ArrowRight className="w-3.5 h-3.5" /> Transfer Out
            </button>
          )}
          {belowParCount > 0 && (
            <Button size="sm" icon={ArrowUp} onClick={() => setShowParConfirm(true)}
              title="Top every below-par brand up to its counter level — whole bottles from store">
              Issue to par · {belowParCount}
            </Button>
          )}
          <div className="w-px h-6 bg-gray-200 mx-1" />
          {/* Display unit — bottles / physical ml / cases. Pure view switch;
              stored data and exports stay in bottles. */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-extrabold text-gray-400 uppercase tracking-wide">Show</span>
            <div className="flex rounded-lg border border-gray-300 overflow-hidden bg-white">
              {[['btl','Btl'],['ml','ml'],['cs','Cases']].map(([k, label]) => (
                <button key={k} onClick={() => setUnitMode(k)}
                  title={k === 'btl' ? 'Bottles' : k === 'ml' ? 'Physical liquid (stock × bottle size)' : 'Cases — uses case size / pack conversion'}
                  className={`px-2.5 py-1.5 text-[11px] font-extrabold transition-colors ${unitMode === k ? 'bg-slate-700 text-white' : 'text-gray-500 hover:bg-gray-50'} ${k !== 'btl' ? 'border-l border-gray-300' : ''}`}
                >{label}</button>
              ))}
            </div>
          </div>
          <div className="w-px h-6 bg-gray-200 mx-1" />
          <Button variant="danger" size="sm" icon={AlertTriangle} onClick={() => setShowZeroScope(true)}>Zero Stock</Button>
          <Button size="sm" icon={ClipboardList} onClick={() => setPullMode('counter')}
            className="font-extrabold shadow-md shadow-amber-200"
            title="Morning check — counter bottles below par; editable pull list, prints A4 / 80mm">Load Counter{belowParCount > 0 ? ` · ${belowParCount}` : ''}</Button>
          <Button variant="blue" size="sm" icon={Package} onClick={() => setPullMode('godown')}
            className="font-extrabold shadow-md shadow-blue-200"
            title="Godown = store stock — purchase list for items below store par; editable par + need, cases computed, prints A4 / 80mm">Load Godown{belowStoreParCount > 0 ? ` · ${belowStoreParCount}` : ''}</Button>
          <button onClick={openAllPrices}
            title="Every bar menu row in one sheet — same table as Menu Items' Pricing Required"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm shadow-emerald-200 transition-colors">
            <IndianRupee className="w-3.5 h-3.5" /> Menu Prices
          </button>
          {!hideNonTp && (
            <div className="ml-auto flex items-center gap-2">
              <Info className="w-3.5 h-3.5 text-gray-400 cursor-help"
                aria-label="TP = excise-tracked stock · NTP = direct purchase, never in excise · Sell first = house default pool order; the row pill overrides per brand" />
              <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wide">Sell first</span>
              <div className="flex rounded-lg border border-gray-300 overflow-hidden bg-white shadow-sm">
                <button
                  onClick={() => bulkSetPoolPriority('ntp')}
                  title="House default: unmarked brands drain non-TP (direct purchase) stock first"
                  className={`px-3 py-1.5 text-[11px] font-extrabold transition-colors ${allNtpFirst ? 'bg-rose-600 text-white' : 'text-rose-700 hover:bg-rose-50'}`}
                >NTP first</button>
                <button
                  onClick={() => bulkSetPoolPriority('tp')}
                  title="House default: unmarked brands drain TP (excise-tracked) stock first"
                  className={`px-3 py-1.5 text-[11px] font-extrabold border-l border-gray-300 transition-colors ${allTpFirst ? 'bg-indigo-600 text-white' : 'text-indigo-700 hover:bg-indigo-50'}`}
                >TP first</button>
              </div>
              {poolOverrides > 0 && (
                <span className="text-[10px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5"
                  title={`${poolOverrides} brand${poolOverrides !== 1 ? 's have' : ' has'} their own sell order — flip via the row pill`}>
                  {poolOverrides} override{poolOverrides !== 1 ? 's' : ''}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Summary stat cards — numbers that mean something. Below Minimum
          only counts items with a configured min; Below Par is the real
          replenish queue (counter-empty count preserved as its subtext).
          Once the table scrolls they fold into the compact strip. */}
      {compactHead ? (
        <div className="px-6 pt-3 pb-3">
          <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-1.5 flex items-center gap-4 text-[11px] font-bold text-gray-600 overflow-x-auto whitespace-nowrap">
            <span className="text-indigo-700">{items.length} items · {totalBottles.toFixed(2)} btl</span>
            <span className="text-gray-400 font-medium">store {storeBottles.toFixed(1)} · counter {counterBottles.toFixed(1)}</span>
            <span className={totalValue < 0 ? 'text-red-600' : 'text-amber-700'}>{currency}{totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
            <button onClick={() => setFilter('low')} title="Items at or below their minimum stock level"
              className={`${lowStockCount > 0 ? 'text-red-600' : 'text-gray-400'} hover:underline`}>{lowStockCount} below min</button>
            <button onClick={() => setFilter('counterLow')} title="Brands whose counter stock is under par"
              className={`${belowParCount > 0 ? 'text-amber-600' : 'text-gray-400'} hover:underline`}>{belowParCount} below par</button>
          </div>
        </div>
      ) : (
      <div className="px-6 pt-3 pb-3 grid grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex items-center gap-3">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${totalBottles < 0 ? 'bg-red-100' : 'bg-indigo-100'}`}>
            <Wine className={`w-5 h-5 ${totalBottles < 0 ? 'text-red-600' : 'text-indigo-600'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Bottles · {items.length} items</div>
            <div className={`text-2xl font-extrabold tabular-nums leading-tight ${totalBottles < 0 ? 'text-red-600' : 'text-gray-900'}`}>{totalBottles.toFixed(2)} <span className="text-sm font-bold text-gray-400">btl</span></div>
            <div className="text-[11px] font-semibold text-gray-400">
              store {storeBottles.toFixed(1)} · counter {counterBottles.toFixed(1)}
              {unitMode === 'ml' && ` · ${Math.round(items.reduce((s, i) => s + (Number(i.current_stock) || 0) * (Number(i.bottle_size_ml) || 750), 0)).toLocaleString('en-IN')} ml total`}
            </div>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 flex items-center gap-3">
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${totalValue < 0 ? 'bg-red-100' : 'bg-amber-100'}`}>
            <IndianRupee className={`w-5 h-5 ${totalValue < 0 ? 'text-red-600' : 'text-amber-600'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Estimated Value</div>
            <div className={`text-2xl font-extrabold tabular-nums leading-tight ${totalValue < 0 ? 'text-red-600' : 'text-gray-900'}`}>{currency}{totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
            <div className="text-[11px] font-semibold text-gray-400">at cost price</div>
          </div>
        </div>
        <button
          onClick={() => setFilter('low')}
          title="Items at or below their configured minimum stock level"
          className={`bg-white rounded-2xl border shadow-sm p-4 flex items-center gap-3 text-left transition-all ${filter==='low' ? 'border-red-400 ring-2 ring-red-200' : 'border-gray-200 hover:border-red-300'}`}
        >
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${lowStockCount > 0 ? 'bg-red-100' : 'bg-gray-100'}`}>
            <AlertTriangle className={`w-5 h-5 ${lowStockCount > 0 ? 'text-red-600' : 'text-gray-400'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Below Minimum</div>
            <div className={`text-2xl font-extrabold leading-tight ${lowStockCount > 0 ? 'text-red-600' : 'text-gray-900'}`}>{lowStockCount} <span className="text-sm font-bold text-gray-500">items</span></div>
            <div className="text-[11px] font-semibold text-gray-400">with a min level set</div>
          </div>
        </button>
        <button
          onClick={() => setFilter('counterLow')}
          title="Brands whose counter stock is under their par level"
          className={`bg-white rounded-2xl border shadow-sm p-4 flex items-center gap-3 text-left transition-all ${filter==='counterLow' ? 'border-amber-400 ring-2 ring-amber-200' : 'border-gray-200 hover:border-amber-300'}`}
        >
          <div className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${belowParCount > 0 ? 'bg-amber-100' : 'bg-emerald-100'}`}>
            <Store className={`w-5 h-5 ${belowParCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Below Par</div>
            <div className={`text-2xl font-extrabold leading-tight ${belowParCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{belowParCount} <span className="text-sm font-bold text-gray-500">items</span></div>
            <div className="text-[11px] font-semibold text-gray-400">{counterEmptyCount} counter empty</div>
          </div>
        </button>
      </div>
      )}

      {/* Filters card — one search box covers brand/short name/category/
          SCM code/bottle size; pills only list categories that actually
          have liquor items, biggest first. */}
      <div className="px-6 pb-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                ref={searchRef}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={navSearchKey}
                placeholder="Search brand, category, code, size…  ( / )"
                className="pl-9 pr-8 py-2 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 w-72"
              />
              {search && (
                <button onClick={() => setSearch('')} title="Clear search (Esc)"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-gray-100 text-gray-400 hover:bg-gray-200 hover:text-gray-600 text-[11px] font-bold flex items-center justify-center">×</button>
              )}
            </div>
            {(search || filter !== 'all') && (
              <span className="text-[11px] font-bold text-gray-400 whitespace-nowrap">{filteredItems.length} of {items.length}</span>
            )}
            <button
              onClick={() => setFilter('all')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter==='all' ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
            >All <span className="opacity-60">· {items.length}</span></button>
            <button
              onClick={() => setFilter('low')}
              title="Items at or below their configured minimum level"
              className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter==='low' ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
            >Low Stock{lowStockCount > 0 ? ` · ${lowStockCount}` : ''}</button>
            <button
              onClick={() => setFilter('counterLow')}
              title="Items below their counter par level"
              className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter==='counterLow' ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
            >Below Par{belowParCount > 0 ? ` · ${belowParCount}` : ''}</button>
            {!hideNonTp && (<>
              <div className="w-px h-5 bg-gray-200" />
              {[['all', 'All pools', 'bg-gray-400'], ['tp', 'TP · excise', 'bg-indigo-500'], ['ntp', 'Non-TP · direct', 'bg-rose-500']].map(([k, l, dot]) => {
                const n = k === 'all' ? displayItems.length
                  : displayItems.filter(i => poolQty(i, k === 'tp' ? 'tp' : 'non_tp') > POOL_EPS).length
                const active = poolSeg === k
                return (
                  <button key={k} onClick={() => setPoolSeg(k)}
                    title={k === 'tp' ? 'Only excise-tracked (TP) stock — grid, pills and edits all show TP'
                      : k === 'ntp' ? 'Only direct-purchase (non-TP) stock — grid, pills and edits all show NTP'
                      : 'Every item, both pools at full physical counts'}
                    className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all inline-flex items-center gap-1.5 ${
                      active
                        ? k === 'tp' ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : k === 'ntp' ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                          : 'bg-gray-700 text-white border-gray-700 shadow-sm'
                        : k === 'tp' ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                          : k === 'ntp' ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                          : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white/80' : dot}`} />
                    {l} <span className="opacity-60">· {n}</span>
                  </button>
                )
              })}
            </>)}
            <div className="w-px h-5 bg-gray-200" />
            {visibleCats.map(c => (
              <button key={c} onClick={() => setFilter(filter === c ? 'all' : c)}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all ${filter===c ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-300 hover:border-amber-300 hover:text-amber-700'}`}
              >{c} <span className="opacity-60">· {catCounts.get(c)}</span></button>
            ))}
            {catList.length > CAT_PILL_LIMIT && (
              <button onClick={() => setShowAllCats(v => !v)}
                className="px-3 py-1.5 text-xs font-bold rounded-full border border-dashed border-gray-300 text-gray-500 hover:border-amber-300 hover:text-amber-700 transition-all"
              >{showAllCats ? 'less ▴' : `+${catList.length - CAT_PILL_LIMIT} more ▾`}</button>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-6 pb-6" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }} onScroll={(e) => setCompactHead(e.currentTarget.scrollTop > 80)}>
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm">
            <EmptyState icon={Wine} title="No liquor items" description="Add your first liquor item to start tracking bar stock" action={() => setShowAdd(true)} actionLabel="Add Item" actionIcon={Plus} />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm">
            <EmptyState icon={Search} title="No items match" description="Try a different search or clear the filters" action={() => { setSearch(''); setFilter('all') }} actionLabel="Clear filters" />
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-gray-200">
                {['Brand','Store','Counter','Total','Health','Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-2.5 text-[11px] font-extrabold text-gray-600 uppercase tracking-wider sticky top-0 bg-slate-50 z-10">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {orderedItems.map((item, idx) => {
                const g = groupByKey.get(groupKeyOf(item))
                const isMulti = g.items.length > 1
                const isHead = isMulti && g.items[0] === item
                const groupOpen = !isMulti || !collapsed.has(g.key)
                return (
                <React.Fragment key={item.id}>
                {isHead && (
                  <tr onClick={() => toggleGroup(g.key)} className="bg-slate-100 hover:bg-slate-200/80 cursor-pointer border-b border-slate-200">
                    <td colSpan={6} className="px-4 py-1.5">
                      <div className="flex items-center gap-2">
                        <span className={`text-slate-500 text-[11px] font-black inline-block transition-transform ${groupOpen ? '' : '-rotate-90'}`}>▼</span>
                        <span className="text-[12px] font-extrabold text-slate-800">{g.label}</span>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 uppercase">{g.skuCount} SKU{g.skuCount !== 1 ? 's' : ''}</span>
                        {g.noScm > 0 && <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-red-100 text-red-700 uppercase">NO SCM ×{g.noScm}</span>}
                        <span className="ml-auto text-[11px] font-bold text-slate-500 tabular-nums">store {g.totals.store.toFixed(0)} · counter {g.totals.counter.toFixed(0)} · total {g.totals.total.toFixed(0)}</span>
                      </div>
                    </td>
                  </tr>
                )}
                {groupOpen && (
                <tr key={item.id} data-row-idx={idx}
                  onClick={() => setHighlightedIdx(idx)}
                  onContextMenu={(e) => { e.preventDefault(); setRowMenu({ x: e.clientX, y: e.clientY, item }) }}
                  className={`transition-colors group cursor-pointer ${
                  idx === highlightedIdx ? ROW_BAND :
                  item.current_stock <= 0 && !(item.store_stock < 0 || item.counter_stock < 0)
                    ? 'opacity-70 hover:bg-slate-50'
                    : 'hover:bg-slate-50'
                }`}>
                  <td className={`${isMulti ? 'pl-9 pr-4' : 'px-4'} py-2.5 border-l-4 ${
                    item.store_stock < 0 || item.counter_stock < 0 || item.current_stock <= 0
                      ? 'border-red-500'
                      : item.current_stock <= item.min_stock_level
                      ? 'border-red-400'
                      : item.current_stock <= item.min_stock_level * 1.5
                      ? 'border-amber-400'
                      : 'border-emerald-500'
                  }`}>
                    <div className="text-[15px] font-bold text-gray-900">{item.name}{item.is_parent_brand ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-extrabold uppercase align-middle" title={`Brand — ${childrenOf(item.id).length} sub-brand${childrenOf(item.id).length !== 1 ? 's' : ''} · stock = combined`}>Brand</span> : null}{item.parent_item_id ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 text-[10px] font-extrabold uppercase align-middle" title={`Sub-brand of ${parentNameOf(item.parent_item_id)}`}>Sub</span> : null}</div>
                    {(item.display_name || '').trim() && item.display_name.trim() !== item.name ? (
                      <div className="text-[10px] font-semibold text-gray-400 mt-0.5 truncate" title="Operator short name — used on stock screens & pickers">
                        POS: <span className="text-gray-500">{item.display_name.trim()}</span>
                      </div>
                    ) : null}
                    <div className="text-[11px] font-semibold text-gray-400 mt-0.5">
                      {item.category} · {item.bottle_size_ml}ml{item.excise_class ? ` · ${item.excise_class}` : ''}{item.origin ? ` · ${String(item.origin).toUpperCase()}` : ''}{item.case_size ? ` · cs ${item.case_size}` : ''}{item.scm_item_code ? ` · ${item.scm_item_code}` : ''}{(item.mrp_price ?? item.mrp) != null ? ` · MRP ₹${Number(item.mrp_price ?? item.mrp).toLocaleString('en-IN')}` : ''}
                      {(() => {
                        const mrp = Number(item.mrp_price ?? item.mrp) || 0
                        const sale = Number(item.sale_price) || 0
                        if (!(mrp > 0 && sale > 0) || Math.abs(sale - mrp) < 0.005) return null
                        const d = sale - mrp
                        return (
                          <span className="ml-1 px-1 py-px rounded bg-rose-100 text-rose-700 text-[9px] font-extrabold align-middle"
                            title={`Counter sells at ₹${sale.toLocaleString('en-IN')} — ${d > 0 ? '+' : '−'}₹${Math.abs(d).toLocaleString('en-IN')} vs MRP tier`}>
                            ≠ ₹{sale.toLocaleString('en-IN')}
                          </span>
                        )
                      })()}
                      {!item.is_parent_brand && !(item.scm_item_code || '').trim() && <span className="ml-1 px-1 py-px rounded bg-red-100 text-red-600 text-[9px] font-extrabold uppercase">NO SCM</span>}
                    </div>
                    {item.purchase_unit && Number(item.conversion_qty) > 0 && (
                      <div className="text-[11px] font-bold text-gray-400 mt-0.5">1 {item.purchase_unit} = {item.conversion_qty} btl</div>
                    )}
                    {pours[item.id] && (pours[item.id].pegs.length > 0 || pours[item.id].sealed > 0) && (
                      <div className="text-[10px] font-bold text-violet-500 mt-0.5 tracking-wide">
                        {pours[item.id].pegs.map(p => {
                          // Real menu price wins; unpriced rows derive from the
                          // bottle's counter rate (same ₹/ml, cost floor).
                          let price = p.price
                          if (!(price > 0)) {
                            const bml = Number(item.bottle_size_ml) || 0
                            const rate = Number(item.sale_price) || 0
                            if (bml > 0 && rate > 0) {
                              const costFloor = Number(item.cost_per_unit) > 0 ? (item.cost_per_unit / bml) * p.ml : 0
                              price = Math.max(Math.ceil(costFloor), Math.round((rate / bml) * p.ml))
                            }
                          }
                          return (
                            <span
                              key={p.ml}
                              className={`mr-1.5 ${p.live === false ? 'line-through opacity-45' : ''}`}
                              title={p.live === false
                                ? 'Hidden — every row at this size is off the menu (Menu Items → toggle)'
                                : p.price > 0 ? 'menu price' : 'derived from bottle rate — unpriced on menu'}
                            >
                              {p.ml}ml{price > 0 ? ` ₹${price}` : ''}{p.price > 0 ? '' : (price > 0 ? '~' : '')}
                            </span>
                          )
                        })}
                        {pours[item.id].pegs.length > 0 && pours[item.id].sealed > 0 && ' + '}
                        {pours[item.id].sealed > 0 && `sealed bottle${item.sale_price > 0 ? ` ₹${Number(item.sale_price).toLocaleString('en-IN')}` : ''}`}
                      </div>
                    )}
                    {(() => { const mr = sealedRowOf(item); return mr ? (
                      <div className="text-[11px] font-semibold text-gray-400 mt-0.5 truncate" title="Menu row name — what POS chips & bills print">
                        Menu: <span className="text-gray-500">{mr.name}</span>
                      </div>
                    ) : null })()}
                  </td>
                  <td className="px-4 py-2.5">
                    <div onClick={(e) => !item.is_parent_brand && openCellEdit(item, 'store', e)} title={item.is_parent_brand ? 'Combined sub-brand store stock' : 'Click to set or add store stock'}
                      className={`rounded-md -m-1 p-1 w-fit transition-colors ${item.is_parent_brand ? 'cursor-default' : 'cursor-pointer hover:bg-amber-50 hover:ring-1 hover:ring-amber-300'}`}>
                    {(() => { const f = fmtStock(item, item.store_stock); return (<>
                      <span className={`font-mono text-[17px] font-extrabold tabular-nums ${item.store_stock < 0 ? 'text-red-600' : item.store_stock === 0 ? 'text-gray-400' : 'text-sky-700'}`}>
                        {f.main}
                      </span>
                      <div className="text-[10px] font-bold text-gray-400">
                        {item.store_stock < 0 ? <span className="text-red-500">NEGATIVE</span> : f.unit}
                        {f.sub && ` · ${f.sub}`}
                      </div>
                    </>) })()}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    {(() => {
                      const par = Number(item.counter_par) || 0
                      const belowPar = par > 0 && Number(item.counter_stock) < par
                      const warn = item.counter_stock > 0 && (par > 0 ? belowPar : item.counter_stock <= item.min_stock_level)
                      const tone = item.counter_stock < 0 ? 'neg' : item.counter_stock === 0 || warn ? 'warn' : 'ok'
                      return (
                        <div onClick={(e) => !item.is_parent_brand && openCellEdit(item, 'counter', e)} title={item.is_parent_brand ? 'Combined sub-brand counter stock' : 'Click to set or add counter stock'}
                          className={`rounded-md -m-1 p-1 w-fit transition-colors ${item.is_parent_brand ? 'cursor-default' : 'cursor-pointer hover:bg-amber-50 hover:ring-1 hover:ring-amber-300'}`}>
                          {(() => { const f = fmtStock(item, item.counter_stock); return (<>
                            <span className={`font-mono text-[17px] font-extrabold tabular-nums ${tone === 'neg' ? 'text-red-600' : tone === 'warn' ? 'text-amber-600' : 'text-emerald-700'}`}>
                              {f.main}
                            </span>
                            <div className="text-[10px] font-bold text-gray-400">
                              {item.counter_stock < 0 ? <span className="text-red-500">NEGATIVE</span> : item.counter_stock === 0 ? 'empty' : f.unit}{par > 0 ? ` / par ${par} btl` : ''}
                              {f.sub && ` · ${f.sub}`}
                            </div>
                          </>) })()}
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
                  <td className="px-4 py-2.5">
                    <div onClick={(e) => !item.is_parent_brand && openCellEdit(item, 'total', e)} title={item.is_parent_brand ? 'Combined sub-brand total' : 'Click to set or add total stock (TP/NTP pick)'}
                      className={`rounded-md -m-1 p-1 w-fit transition-colors ${item.is_parent_brand ? 'cursor-default' : 'cursor-pointer hover:bg-amber-50 hover:ring-1 hover:ring-amber-300'}`}>
                    {(() => { const f = fmtStock(item, item.current_stock); return (<>
                      <span className={`font-mono text-[17px] font-extrabold tabular-nums ${item.current_stock < 0 ? 'text-red-600' : item.current_stock === 0 ? 'text-gray-400' : 'text-gray-900'}`}>
                        {f.main}
                      </span>
                      <div className="text-[10px] font-bold text-gray-400">
                        {item.current_stock < 0 ? <span className="text-red-500">NEGATIVE</span> : f.unit}
                        {f.sub && ` · ${f.sub}`}
                      </div>
                    </>) })()}
                    </div>
                    {!hideNonTp && pools[item.id] && item.current_stock > 0 && (() => {
                      const tpQ = Number(pools[item.id].tp) || 0
                      const ntpQ = Number(pools[item.id].non_tp) || 0
                      const isTp = pools[item.id].priority === 'tp'
                      // Single rounded pill — pool tag · qty · sell-status in
                      // one line. ONE pool only: filter-scoped, else the pool
                      // this brand drains. Negative out-of-scope NTP flips it
                      // to the amber warning — anomalies stay visible.
                      const shownPool = poolSeg === 'tp' || poolSeg === 'ntp' ? poolSeg : (isTp ? 'tp' : 'ntp')
                      const shownQ = shownPool === 'tp' ? tpQ : ntpQ
                      const shownDrains = (shownPool === 'tp') === isTp
                      const ntpAlarm = shownPool !== 'ntp' && ntpQ < 0
                      // ONE rounded pill — pool tag · qty · status inline.
                      // Filled pool color = this pool sells; tinted = idle;
                      // amber = negative out-of-scope NTP warning. Click flips
                      // the per-brand sell-priority.
                      const pillCls = ntpAlarm
                        ? 'bg-amber-50 border-amber-300 text-amber-700'
                        : shownDrains
                          ? (shownPool === 'tp' ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm' : 'bg-rose-600 border-rose-600 text-white shadow-sm')
                          : (shownPool === 'tp' ? 'bg-indigo-50 border-indigo-200 text-indigo-600' : 'bg-rose-50 border-rose-200 text-rose-600')
                      const tagCls = ntpAlarm ? 'text-amber-500'
                        : shownDrains ? 'text-white/75'
                        : shownPool === 'tp' ? 'text-indigo-400' : 'text-rose-400'
                      const statusText = ntpAlarm ? `⚠ NTP ${ntpQ.toFixed(1)}` : shownDrains ? 'selling' : 'idle'
                      return (
                        <button
                          onClick={() => togglePoolPriority(item)}
                          title={ntpAlarm
                            ? `NTP pool went negative — sales over-attributed to non-TP, needs audit · TP ${tpQ.toFixed(2)} · NTP ${ntpQ.toFixed(2)}`
                            : `${isTp ? 'TP (excise)' : 'NTP (direct)'} stock drains first — click to flip this brand · TP ${tpQ.toFixed(2)} · NTP ${ntpQ.toFixed(2)}`}
                          className={`mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-extrabold whitespace-nowrap leading-none cursor-pointer hover:shadow-sm transition-all ${pillCls}`}
                        >
                          <span className="opacity-70">{shownPool === 'tp' ? 'TP' : 'NTP'}</span>
                          <span className="tabular-nums">{shownQ.toFixed(1)}</span>
                          <span className={`text-[8.5px] font-bold uppercase tracking-wider ${tagCls}`}>{statusText}</span>
                        </button>
                      )
                    })()}
                  </td>
                  <td className="px-4 py-2.5">
                    <HealthBadge item={item} />
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {item.is_parent_brand && (
                        <button onClick={() => openAddSubBrand(item)} title="Add a sub-brand SKU under this brand"
                          className="px-3 py-1.5 rounded-lg text-[12px] font-bold flex items-center gap-1 transition-colors bg-violet-600 text-white hover:bg-violet-700 shadow-sm">
                          <Layers className="w-3.5 h-3.5" /> + Sub
                        </button>
                      )}
                      {!item.is_parent_brand && (Number(item.counter_par) || 0) > 0 && Number(item.counter_stock) < Number(item.counter_par) && (
                        <button
                          onClick={() => issueToPar(item)}
                          disabled={item.store_stock <= 0}
                          title={`Top up to par (${item.counter_par} btl) — one click, no modal`}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-extrabold flex items-center gap-0.5 transition-colors bg-amber-500 text-white hover:bg-amber-600 shadow-sm disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none disabled:cursor-not-allowed"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />{item.counter_par}
                        </button>
                      )}
                      {!item.is_parent_brand && (<>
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
                      </>)}
                      <div className="flex items-center gap-1">
                        {!item.is_parent_brand && (<>
                        <button onClick={() => openMovements(item)} title="Stock History"
                          className="w-8 h-8 rounded-lg flex items-center justify-center bg-indigo-100 text-indigo-700 hover:bg-indigo-600 hover:text-white transition-colors">
                          <History className="w-4 h-4" />
                        </button>
                        <button onClick={() => { setAdjustForm(f => ({ ...f, pool: poolView || 'tp' })); setShowAdjust(item) }} title="Adjust Stock"
                          className="w-8 h-8 rounded-lg flex items-center justify-center bg-sky-100 text-sky-700 hover:bg-sky-600 hover:text-white transition-colors">
                          <ArrowUpDown className="w-4 h-4" />
                        </button>
                        </>)}
                        <button onClick={() => openPriceRewrite(item, item)} title="Menu prices — rewrite linked rows"
                          className="w-8 h-8 rounded-lg flex items-center justify-center bg-emerald-100 text-emerald-700 hover:bg-emerald-600 hover:text-white transition-colors">
                          <IndianRupee className="w-4 h-4" />
                        </button>
                        <button onClick={() => openEdit(item)} title="Edit"
                          className="w-8 h-8 rounded-lg flex items-center justify-center bg-amber-100 text-amber-700 hover:bg-amber-500 hover:text-white transition-colors">
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button onClick={() => setDeleteTarget(item)} title="Delete"
                          className="w-8 h-8 rounded-lg flex items-center justify-center bg-red-100 text-red-600 hover:bg-red-600 hover:text-white transition-colors">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
                )}
                </React.Fragment>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>

      {/* Counter pull list + godown purchase list — shared editable modal */}
      <StockPullModal mode={pullMode || 'counter'} isOpen={!!pullMode} onClose={() => setPullMode(null)}
        items={realItems} user={user} dn={dn} currency={currency} onChanged={load}
        pools={pools} hideNtp={hideNonTp} />

      {/* Rewrite-price table — Pricing-Required style rows fed by
          menu:getLinked; real menu_items names, current + ₹/ml suggested. */}
      <PriceRewriteModal
        isOpen={!!priceModal}
        onClose={() => setPriceModal(null)}
        title={priceModal?.item ? `Rewrite Prices — ${dn(priceModal.item)}` : 'Menu Prices — Bar'}
        rows={priceModal?.rows || []}
        priced={priceModal?.priced}
        busy={priceBusy}
        onSave={applyPriceRewrite}
      />

      {/* Add/Edit modal */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditItem(null); setBatchMode(false) }} title={editItem ? 'Edit Liquor Item' : subMulti ? `Add Sub-brands — ${parentNameOf(Number(form.parent_item_id))}` : 'Add Liquor Item'} size={batchUI || form.is_parent_brand || subMulti ? '5xl' : '3xl'} onEnter={handleSave}
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditItem(null); setBatchMode(false) }}>Cancel</Button><Button onClick={handleSave} loading={saving}>{editItem ? 'Save' : batchUI ? `Add ${sizeRowsFilled.length} size${sizeRowsFilled.length !== 1 ? 's' : ''}` : subMulti ? `Add ${subRowsFilled} sub-brand${subRowsFilled !== 1 ? 's' : ''}` : 'Add Item'}</Button></>}
      >
        <div className="grid grid-cols-2 gap-4">
          {!subMulti && (<>
          <div className="col-span-2 -mb-2 text-[11px] font-extrabold text-gray-400 uppercase tracking-wider border-b border-gray-100 pb-1">Identity</div>
          <div className="col-span-2"><Input label="Brand Name (excise / SCM) *" placeholder="e.g., Johnnie Walker Black Label" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} /></div>
          <div className="col-span-2"><Input label="Short Name — shown on screens" placeholder="Optional · leave blank to use the brand name" value={form.display_name || ''} onChange={e => setForm(f=>({...f,display_name:e.target.value}))} /></div>
          </>)}
          {/* Brand shell — add-mode toggle, edit-mode badge with children
              count + quick "add sub-brand". Shells are display-only: stock
              and SCM fields are hidden below and force-zeroed server-side. */}
          {!form.parent_item_id && !editItem?.is_parent_brand && (
            <label className="col-span-2 flex items-center gap-2 bg-violet-50/60 border border-violet-100 rounded-lg px-3 py-2 cursor-pointer">
              <input type="checkbox" checked={!!form.is_parent_brand} onChange={e => setForm(f => ({ ...f, is_parent_brand: e.target.checked }))} className="w-4 h-4 accent-violet-600" />
              <span className="text-xs font-bold text-violet-700">This is a brand — display name only · stock lives on its sub-brands</span>
            </label>
          )}
          {editItem && !editItem.is_parent_brand && form.is_parent_brand && (
            <div className="col-span-2 -mt-2 px-1 text-[11px] font-semibold text-violet-600">
              Converts to a display-only brand — its stock must be 0 first. Add its sub-brands in the rows below.
            </div>
          )}
          {/* One-shot brand setup — tick the brand box (add mode) or convert
              via edit and type each sub-brand's name / opening TP+NTP / TP
              no / bottle price right here. One save creates/updates the
              shell + every SKU. Bottle size follows the brand's (sub-brands
              must match — backend enforces). Existing shells get the same
              rows for adding more subs. */}
          {(form.is_parent_brand || subMulti) && (
            <div className="col-span-2 rounded-xl border border-violet-200 bg-violet-50/40 p-2.5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-extrabold text-violet-700 uppercase tracking-wider flex items-center gap-1.5"><Layers className="w-3.5 h-3.5" /> {subMulti ? `Sub-brands — inherit ${parseInt(form.bottle_size_ml) || 750}ml · ${form.category} · ${form.excise_class || 'excise'} from the brand` : 'Sub-brands — SKUs that hold the stock'}</span>
                <button type="button" onClick={() => setForm(f => ({ ...f, sub_rows: [...(f.sub_rows || []), { name: '', tp_qty: '', ntp_qty: '', tp_no: '', scm: '', sale_price: '', mrp: '' }] }))}
                  className="text-[11px] font-extrabold text-violet-600 hover:text-violet-800 underline underline-offset-2">+ Add row</button>
              </div>
              {(form.sub_rows || []).length === 0 ? (
                <div className="text-[11px] font-semibold text-violet-500 px-1 pb-1">No sub-brands yet — add rows here or later via + Sub on the brand's row.</div>
              ) : (
                <div className="space-y-1.5">
                  {/* 2-line cards — each field gets real width. Line 1 carries
                      identity (name + SCM code → excise TP matching); line 2
                      is the numbers row: TP / NTP bottles, TP no (only when
                      TP is entered — it writes the purchase record), and the
                      bottle's sale price. */}
                  {form.sub_rows.map((row, i) => (
                    <div key={i} className="rounded-xl border border-violet-200/70 bg-white shadow-sm p-3">
                      {/* Line 1 — identity: full name + SCM excise code + remove */}
                      <div className="flex items-center gap-2">
                        <input type="text" placeholder={`e.g. ${(subMulti ? parentNameOf(Number(form.parent_item_id)) : baseNameOf(form.name)) || 'Brand'} Premium`} value={row.name} autoFocus={i === form.sub_rows.length - 1}
                          onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], name: e.target.value }; return { ...f, sub_rows: r } })}
                          className="min-w-0 flex-1 bg-white border border-gray-300 rounded-lg px-3 py-2 text-[13px] font-bold outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-200" />
                        <input type="text" placeholder="SCM code" value={row.scm || ''}
                          onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], scm: e.target.value }; return { ...f, sub_rows: r } })}
                          className="w-40 shrink-0 bg-gray-50 border border-gray-300 rounded-lg px-2.5 py-2 text-xs font-semibold outline-none focus:border-violet-500 uppercase tracking-wide" title="SCM item code — from the SCM portal / purchase TP · feeds excise reports" />
                        <button type="button" onClick={() => setForm(f => ({ ...f, sub_rows: f.sub_rows.filter((_, j) => j !== i) }))}
                          className="shrink-0 w-7 h-7 rounded-full text-gray-300 hover:text-red-500 hover:bg-red-50 text-base font-bold transition-colors" title="Remove row">×</button>
                      </div>
                      {/* Line 2 — stock pools + pricing grid: TP / NTP bottles,
                          TP no (only when TP stock entered), MRP + bottle sale
                          price side by side. */}
                      <div className="grid grid-cols-6 gap-2 mt-2.5">
                        <label>
                          <span className="block text-[10px] font-black uppercase tracking-wider text-indigo-500 mb-1">TP btl</span>
                          <input type="number" min="0" step="0.01" placeholder="0" value={row.tp_qty}
                            onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], tp_qty: e.target.value }; return { ...f, sub_rows: r } })}
                            className="w-full bg-indigo-50/50 border border-indigo-200 rounded-lg px-2 py-2 text-[13px] font-bold text-center outline-none focus:border-indigo-500" title="TP — excise-tracked bottles" />
                        </label>
                        {!hideNonTp ? (
                          <label>
                            <span className="block text-[10px] font-black uppercase tracking-wider text-rose-500 mb-1">NTP btl</span>
                            <input type="number" min="0" step="0.01" placeholder="0" value={row.ntp_qty}
                              onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], ntp_qty: e.target.value }; return { ...f, sub_rows: r } })}
                              className="w-full bg-rose-50/50 border border-rose-200 rounded-lg px-2 py-2 text-[13px] font-bold text-center outline-none focus:border-rose-500" title="NTP — direct bottles (not in excise)" />
                          </label>
                        ) : <div />}
                        <label className={parseFloat(row.tp_qty) > 0 ? '' : 'opacity-40'}>
                          <span className="block text-[10px] font-black uppercase tracking-wider text-indigo-400 mb-1">TP no · bill</span>
                          <input type="text" placeholder="optional" value={row.tp_no}
                            onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], tp_no: e.target.value }; return { ...f, sub_rows: r } })}
                            className="w-full bg-white border border-gray-300 rounded-lg px-2 py-2 text-xs outline-none focus:border-indigo-400" />
                        </label>
                        <label>
                          <span className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">MRP ₹</span>
                          <input type="number" min="0" step="0.01" placeholder="0" value={row.mrp || ''}
                            onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], mrp: e.target.value }; return { ...f, sub_rows: r } })}
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-2 text-[13px] font-bold text-center outline-none focus:border-slate-500" title="Printed bottle MRP — saved to inventory + menu 'mrp' tier" />
                        </label>
                        <label className="col-span-2">
                          <span className="block text-[10px] font-black uppercase tracking-wider text-amber-600 mb-1">Bottle sale ₹</span>
                          <input type="number" min="0" step="0.01" placeholder="0" value={row.sale_price}
                            onChange={e => setForm(f => { const r = [...f.sub_rows]; r[i] = { ...r[i], sale_price: e.target.value }; return { ...f, sub_rows: r } })}
                            className="w-full bg-amber-50 border border-amber-300 rounded-lg px-2 py-2 text-[13px] font-bold text-center outline-none focus:border-amber-500" title="Bottle sale price — blank = not on menu yet" />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {!!editItem?.is_parent_brand && (
            <div className="col-span-2 flex items-center justify-between gap-2 bg-violet-50/60 border border-violet-100 rounded-lg px-3 py-2">
              <span className="text-xs font-bold text-violet-700 flex items-center gap-1.5"><Layers className="w-3.5 h-3.5" /> Brand — {childrenOf(editItem.id).length} sub-brand{childrenOf(editItem.id).length !== 1 ? 's' : ''} linked</span>
              <button type="button" onClick={() => { const s = editItem; setShowAdd(false); openAddSubBrand(s) }}
                className="text-[11px] font-extrabold text-violet-600 hover:text-violet-800 underline underline-offset-2 shrink-0">+ Add sub-brand</button>
            </div>
          )}
          {!!form.parent_item_id && (
            <div className="col-span-2 flex items-center justify-between gap-2 bg-sky-50 border border-sky-100 rounded-lg px-3 py-2">
              <span className="text-xs font-bold text-sky-700 flex items-center gap-1.5 truncate"><Layers className="w-3.5 h-3.5" /> Sub-brand of {parentNameOf(Number(form.parent_item_id))}</span>
              {editItem && (
                <button type="button" onClick={() => setForm(f => ({ ...f, parent_item_id: '' }))}
                  title="Detach from the brand — becomes a normal standalone item"
                  className="text-[11px] font-extrabold text-sky-600 hover:text-sky-800 underline underline-offset-2 shrink-0">Unlink</button>
              )}
            </div>
          )}
          {!!form.parent_item_id && !subMulti && (
            <div className="col-span-2">
              <Input label="Pour order — smaller pours first on sale (blank = last)" type="number" min="1" step="1" placeholder="e.g. 1" value={form.pour_priority} onChange={e => setForm(f=>({...f,pour_priority:e.target.value}))} />
            </div>
          )}
          {!subMulti && (
          <div>
            {!catNewMode ? (
              <Select
                label="Category"
                value={catOptions.includes(form.category) ? form.category : ''}
                onChange={e => {
                  if (e.target.value === '__new__') { setCatNewMode(true); onCategoryChange(''); return }
                  onCategoryChange(e.target.value)
                }}>
                <option value="">— Select category —</option>
                {catOptions.map(c => <option key={c} value={c}>{c}</option>)}
                <option value="__new__">+ New category…</option>
              </Select>
            ) : (
              <div>
                <Input label="Category — new" placeholder="Type the new category name" value={form.category} onChange={e => onCategoryChange(e.target.value)} />
                <button type="button" onClick={() => setCatNewMode(false)}
                  className="mt-1 text-[11px] font-semibold text-amber-600 hover:text-amber-700">← pick from existing</button>
              </div>
            )}
          </div>
          )}
          {!subMulti && (
          <div className="col-span-2 -mb-2 mt-1 flex items-center justify-between text-[11px] font-extrabold text-gray-400 uppercase tracking-wider border-b border-gray-100 pb-1">
            <span>{batchUI ? 'Sizes — one SKU each' : 'Bottle & Pack'}</span>
            {!editItem && !form.is_parent_brand && !form.parent_item_id && (
              <button type="button" onClick={() => setBatchMode(v => !v)}
                className="normal-case tracking-normal text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline underline-offset-2">
                {batchUI ? '← single size' : '+ multiple sizes'}
              </button>
            )}
          </div>
          )}
          {batchUI && (
            <div className="col-span-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2">
              {/* Tap each size the brand sells — one SKU per row. */}
              <div className="flex flex-wrap gap-1.5 items-center">
                {[90, 180, 275, 330, 375, 500, 650, 750, 1000, 2000].map(s => {
                  const has = sizeRows.some(r => parseInt(r.size_ml) === s)
                  return (
                    <button key={s} type="button" disabled={has}
                      onClick={() => setSizeRows(rs => [...rs, newSizeRow(s)])}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors ${has ? 'bg-indigo-200/60 text-indigo-400 border-indigo-200' : 'bg-white text-indigo-700 border-indigo-300 hover:bg-indigo-100'}`}>
                      {s}
                    </button>
                  )
                })}
                <input type="number" min="1" placeholder="+ ml"
                  onKeyDown={e => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    const v = parseInt(e.target.value)
                    if (v > 0 && !sizeRows.some(r => parseInt(r.size_ml) === v)) { setSizeRows(rs => [...rs, newSizeRow(v)]); e.target.value = '' }
                  }}
                  className="w-16 px-2 py-1 text-[11px] font-bold border border-indigo-300 rounded-lg outline-none focus:border-indigo-500" />
              </div>
              <div className="grid grid-cols-[62px_1fr_66px_66px_66px_56px_56px_52px_18px] gap-1.5 px-0.5 text-[10px] font-black uppercase tracking-wider text-indigo-400">
                <span>Size ml</span><span>SCM code</span><span>Price ₹</span><span>MRP ₹</span><span>Rate ₹</span><span>TP btl</span><span>{hideNonTp ? '' : 'NTP'}</span><span>Case</span><span></span>
              </div>
              {sizeRows.map((r, i) => (
                <div key={i} className="grid grid-cols-[62px_1fr_66px_66px_66px_56px_56px_52px_18px] gap-1.5 items-center">
                  <input type="number" min="1" value={r.size_ml} onChange={e => updSizeRow(i, 'size_ml', e.target.value)}
                    className="w-full px-1 py-1.5 text-xs font-bold border border-gray-200 rounded-md outline-none focus:border-indigo-400 text-center" />
                  <input type="text" value={r.scm} placeholder="SCM…" onChange={e => updSizeRow(i, 'scm', e.target.value)}
                    className="w-full px-2 py-1.5 text-[11px] border border-gray-200 rounded-md outline-none focus:border-indigo-400 uppercase" />
                  <input type="number" min="0" step="0.01" value={r.sale_price} placeholder="0" onChange={e => updSizeRow(i, 'sale_price', e.target.value)}
                    className="w-full px-1 py-1.5 text-xs border border-amber-200 rounded-md outline-none focus:border-amber-400 text-center" />
                  <input type="number" min="0" step="0.01" value={r.mrp} placeholder="0" onChange={e => updSizeRow(i, 'mrp', e.target.value)}
                    className="w-full px-1 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-indigo-400 text-center" />
                  <input type="number" min="0" step="0.01" value={r.cost} placeholder="0" onChange={e => updSizeRow(i, 'cost', e.target.value)}
                    className="w-full px-1 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-indigo-400 text-center" />
                  <input type="number" min="0" step="0.01" value={r.tp_qty} placeholder="0" onChange={e => updSizeRow(i, 'tp_qty', e.target.value)}
                    className="w-full px-1 py-1.5 text-xs border border-indigo-200 rounded-md outline-none focus:border-indigo-400 text-center" />
                  {!hideNonTp ? (
                    <input type="number" min="0" step="0.01" value={r.ntp_qty} placeholder="0" onChange={e => updSizeRow(i, 'ntp_qty', e.target.value)}
                      className="w-full px-1 py-1.5 text-xs border border-rose-200 rounded-md outline-none focus:border-rose-400 text-center" />
                  ) : <span />}
                  <input type="number" min="1" value={r.case_size} placeholder="auto" onChange={e => updSizeRow(i, 'case_size', e.target.value)}
                    className="w-full px-1 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-indigo-400 text-center" />
                  <button type="button" onClick={() => delSizeRow(i)} disabled={sizeRows.length <= 1}
                    className="text-gray-300 hover:text-red-500 text-sm font-bold disabled:opacity-30 disabled:hover:text-gray-300">×</button>
                </div>
              ))}
              <div className="flex items-center gap-2 pt-1">
                <input type="text" placeholder="TP no (optional) — one purchase record for all rows" value={form.opening_tp_no || ''}
                  onChange={e => setForm(f => ({ ...f, opening_tp_no: e.target.value }))}
                  className="flex-1 px-2 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-indigo-400" />
                <span className="text-[11px] font-bold text-indigo-500 whitespace-nowrap">
                  {sizeRowsFilled.length} SKU{sizeRowsFilled.length !== 1 ? 's' : ''} → {baseNameOf(form.name) || 'Brand'} ·Xml
                </span>
              </div>
            </div>
          )}
          {!batchUI && !subMulti && (<>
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
          </>)}
          {/* Pack/unit bridge — the same mechanism KitchenStock has: stock
              stays counted in bottles, the pack name + qty lets purchases
              and recipes say "1 Case" instead of "12 bottles". Not shown for
              brand shells — they are never purchased. */}
          {!form.is_parent_brand && !batchUI && !subMulti && (
          <div className="col-span-2">
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">Comes in packs? — optional</label>
            <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <input type="text" list="bar-pack-names" placeholder="Pack name (Case / Carton / Box)" value={form.purchase_unit || ''} onChange={e => setForm(f=>({...f,purchase_unit:e.target.value}))} className="flex-1 min-w-0 bg-transparent text-sm outline-none" />
              <datalist id="bar-pack-names">
                <option value="Case" />
                <option value="Carton" />
                <option value="Box" />
                <option value="Crate" />
              </datalist>
              <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">1 {form.purchase_unit || 'pack'} =</span>
              <input type="number" min="0" step="0.01" placeholder="qty" value={form.conversion_qty || ''} onChange={e => setForm(f=>({...f,conversion_qty:e.target.value}))} className="w-20 bg-white border border-gray-200 rounded-md px-2 py-1 text-sm outline-none" />
              <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">bottles</span>
            </div>
            <p className="text-[11px] text-gray-400 mt-1">Purchases and recipes can then use the pack name — stock still counts in bottles. Tip: match this to the case size.</p>
          </div>
          )}
          {/* Stock — a brand shell holds no stock (every drop lives on the
              sub-brand SKUs). The header + reason line stay rendered so the
              form's shape never changes silently on the operator. */}
          {form.is_parent_brand && (
            <div className="col-span-2 mt-1 flex items-center gap-2 border-y border-gray-100 py-2">
              <span className="text-[11px] font-extrabold text-gray-400 uppercase tracking-wider shrink-0">Stock</span>
              <span className="text-[11px] font-semibold text-violet-600">— brand holds no stock; it lives on each sub-brand</span>
            </div>
          )}
          {!form.is_parent_brand && !batchUI && !subMulti && (<>
          <div className="col-span-2 -mb-2 mt-1 text-[11px] font-extrabold text-gray-400 uppercase tracking-wider border-b border-gray-100 pb-1">Stock</div>
          {editItem && !hideNonTp && (
            <div className="col-span-2">
              <Select label="If stock changed — count it as" value={form.stock_pool || 'tp'} onChange={e => setForm(f=>({...f,stock_pool:e.target.value}))}>
                <option value="tp">TP — excise-tracked stock</option>
                <option value="ntp">NTP — direct stock (not in excise)</option>
              </Select>
            </div>
          )}
          <BottleStockInput
            label="Opening Stock"
            bottleSizeMl={form.bottle_size_ml}
            caseSize={Number(form.case_size) || caseSizeFor(form.bottle_size_ml, { name: form.name, origin: form.origin }) || editItem?.case_size}
            full={form.stock_full}
            openMl={form.stock_open_ml}
            onChange={v => setForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
          />
          {/* Add-mode pool pick — the opening figure lands as a pool-tagged
              movement on save (TP → purchase receipt, optional TP no →
              purchase history; NTP → direct pool). Hidden mode forces TP. */}
          {!editItem && (
            <div>
              {!hideNonTp ? (
                <Select label="Opening stock counts as" value={form.stock_pool || 'tp'} onChange={e => setForm(f=>({...f,stock_pool:e.target.value}))}>
                  <option value="tp">TP — excise-tracked stock</option>
                  <option value="ntp">NTP — direct stock (not in excise)</option>
                </Select>
              ) : null}
              {(hideNonTp || form.stock_pool === 'tp') && (
                <div className={!hideNonTp ? 'mt-2' : ''}>
                  <Input label="TP No. — optional · saved to purchase history" placeholder="e.g. TP-12345" value={form.opening_tp_no || ''} onChange={e => setForm(f=>({...f,opening_tp_no:e.target.value}))} />
                </div>
              )}
            </div>
          )}
          <Input label="Min Stock Level (Bottles)" type="number" min="0" step="0.01" placeholder="0.00 — blank/0 = no alert" value={form.min_stock_level} onChange={e => setForm(f=>({...f,min_stock_level:e.target.value}))} />
          <div>
            <Input label="Counter Par — bottles kept at counter" type="number" min="0" step="1" placeholder="e.g. 2 — blank = no rule" value={form.counter_par} onChange={e => setForm(f=>({...f,counter_par:e.target.value}))} />
            <label className="flex items-center gap-2 mt-1.5 cursor-pointer">
              <input type="checkbox" checked={!!form.counter_auto} disabled={!(Number(form.counter_par) > 0)}
                onChange={e => setForm(f=>({...f,counter_auto:e.target.checked}))} className="w-4 h-4 accent-amber-500" />
              <span className="text-xs font-semibold text-gray-600">Auto-replenish counter to par on sales{!(Number(form.counter_par) > 0) ? ' — set a par first' : ''}</span>
            </label>
          </div>
          <Input label="Store Par — bottles kept in godown" type="number" min="0" step="1" placeholder="e.g. 12 — blank = no purchase rule" value={form.store_par} onChange={e => setForm(f=>({...f,store_par:e.target.value}))} />
          {/* Pinned vendor — the godown purchase list groups by this supplier;
              blank falls back to whoever supplied the last purchase. */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Supplier — usual vendor for this brand</label>
            <select value={form.preferred_supplier_id ?? ''}
              onChange={e => setForm(f => ({ ...f, preferred_supplier_id: e.target.value === '' ? '' : Number(e.target.value) }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 bg-white">
              <option value="">— none (uses last purchase) —</option>
              {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          </>)}
          {/* Pricing — three plain-named prices. Always rendered; a brand
              shell disables them because it sells nothing itself — pegs
              carry their own prices in the ladder below and bottle prices
              live on each sub-brand. Sale Price writes the sealed menu row's
              price (what the customer pays); MRP is the permit/wholesale
              tier; Rate is only for cost/margin bookkeeping. */}
          {!batchUI && !subMulti && (<>
          <div className="col-span-2 -mb-2 mt-1 text-[11px] font-extrabold text-gray-400 uppercase tracking-wider border-b border-gray-100 pb-1">Pricing</div>
          {form.is_parent_brand && (
            <div className="col-span-2 -mt-1 px-1 text-[11px] font-semibold text-violet-600">Brand sells nothing itself — peg prices go in the ladder below; bottle prices live on each sub-brand.</div>
          )}
          <Input label="Sale Price (₹) — what customers pay" type="number" min="0" step="0.01" placeholder="0.00" value={form.sale_price} disabled={!!form.is_parent_brand} onChange={e => setForm(f=>({...f,sale_price:e.target.value}))} />
          <Input label="MRP (₹) — permit / wholesale bills" type="number" min="0" step="0.01" placeholder="0.00" value={form.mrp} disabled={!!form.is_parent_brand} onChange={e => setForm(f => {
            // Sealed bottle defaults to MRP until the operator sets their
            // own counter price — keeps the ladder's ₹/ml suggestions fed.
            const sale = !(parseFloat(f.sale_price) > 0) ? { sale_price: e.target.value } : {}
            return { ...f, mrp: e.target.value, ...sale }
          })} />
          <Input label="Rate (₹) — what you paid per bottle · optional" type="number" min="0" step="0.01" placeholder="0.00" value={form.cost_per_unit} disabled={!!form.is_parent_brand} onChange={e => setForm(f=>({...f,cost_per_unit:e.target.value}))} />
          <div className="col-span-2 flex items-center gap-3 -my-1 px-1">
            {parseFloat(form.cost_per_unit) > 0 && parseInt(form.bottle_size_ml) > 0 && (
              <span className="text-[11px] font-bold text-gray-500">
                ₹{(parseFloat(form.cost_per_unit) / parseInt(form.bottle_size_ml)).toFixed(2)}/ml
                {parseFloat(form.sale_price) > 0 && ` · margin ₹${Math.round(parseFloat(form.sale_price) - parseFloat(form.cost_per_unit))} (${Math.round((parseFloat(form.sale_price) - parseFloat(form.cost_per_unit)) / parseFloat(form.sale_price) * 100)}%)`}
              </span>
            )}
            <span className="text-[11px] text-gray-400 ml-auto">Ticked sizes become POS chips — ≤180 pour, &gt;180 bottle</span>
          </div>
          {/* Commission type/value stay on the item silently — they feed the
              legacy price-suggestion fallback when no bottle rate is set and
              the liquor margin report — but are no longer editable here.
              One price model: bottle rate → pours at the same ₹/ml. */}
          {/* Sell-as ladder — one row per sellable size. Ticked = a menu row
              exists/created; price editable, suggested col recomputes from
              the bottle rate (same ₹/ml) until the operator types their own. */}
          <div className="col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-gray-700">Sell as — menu rows for this bottle</label>
              <div className="flex items-center gap-3">
                {canScaleFrom60 && (
                  <button type="button" onClick={scaleLadderFrom60}
                    className="text-[11px] font-bold text-violet-600 hover:text-violet-800 underline underline-offset-2">
                    Scale other sizes like 60ml (₹{Math.round(rate60)})
                  </button>
                )}
                {editItem && (
                  <button type="button" onClick={() => openPriceRewrite(editItem, form)}
                    title="Open this brand's linked menu rows and rewrite their prices — same table as Menu Items' Pricing Required"
                    className="text-[11px] font-bold text-emerald-600 hover:text-emerald-800 underline underline-offset-2">
                    Rewrite menu prices…
                  </button>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-gray-200 overflow-hidden">
              <div className={`grid ${LADDER_GRID} items-center gap-1.5 px-3 py-1.5 bg-gray-50 border-b border-gray-200 text-[10px] font-black uppercase tracking-wider text-gray-400`}>
                <span>Sell</span><span>Size</span><span>Sugg ₹</span><span>Menu row</span><span>Price ₹</span>{AREA_TIERS.map(([tk, lb]) => <span key={tk} className="text-sky-500">{lb}</span>)}
              </div>
              {/* Same split the POS board uses: ≤180 = pour column, >180 = bottle column.
                  Sub-brands keep only the sealed row — their pours live on the
                  parent brand; shells never get a sealed row (sealed stays
                  1:1 on a sub-brand SKU). */}
              {!form.parent_item_id ? (
                <>
                  <div className="px-3 py-1 bg-violet-50/70 border-b border-gray-100 text-[10px] font-black uppercase tracking-wider text-violet-500">Pours — peg columns</div>
                  {pourSizes.map(ladderRow)}
                </>
              ) : (
                <div className="px-3 py-2 text-[11px] font-semibold text-sky-600 bg-sky-50/50">Pours — ticked on the brand; this sub-brand sells the sealed bottle only</div>
              )}
              <div className="px-3 py-1 bg-amber-50/70 border-b border-gray-100 text-[10px] font-black uppercase tracking-wider text-amber-600">Bottles — bottle columns</div>
              {/* Bottle serve rows + the sealed row at its ascending ml spot */}
              {(() => {
                const bml = parseInt(form.bottle_size_ml) || 0
                const before = bml && !form.parent_item_id ? btlSizes.filter(s => s < bml) : []
                const after = bml && !form.parent_item_id ? btlSizes.filter(s => s >= bml) : []
                return (<>
                  {before.map(ladderRow)}
                  {/* Full-bottle row — the sealed menu item. Price displays
                      the Sale Price field above — one input, one source of
                      truth, no second price box. Shells never get this row
                      (sealed stays 1:1 on a sub-brand SKU). */}
                  {!form.is_parent_brand ? (
                  <div className={`grid ${LADDER_GRID} items-center gap-1.5 px-3 py-1.5 ${form.bottle_on ? 'bg-white' : 'bg-gray-50/50'}`}>
                    <input type="checkbox" checked={form.bottle_on !== false} onChange={e => setForm(f => ({ ...f, bottle_on: e.target.checked }))}
                      className="w-4 h-4 accent-amber-500" title={editItem ? 'Untick = hide bottle from menu' : 'Untick = stock only, no bottle on menu'} />
                    <span className={`text-xs font-bold ${form.bottle_on ? 'text-amber-700' : 'text-gray-400'}`}>{parseInt(form.bottle_size_ml) || '—'}ml</span>
                    <span className="text-xs text-gray-400">btl</span>
                    <span className="text-[11px] text-gray-500 truncate">{baseNameOf(form.name) || '…'} {editItem && !editItem.menu_item_id ? '· new' : ''}</span>
                    <span className="text-xs font-bold text-amber-700 text-right">
                      {parseFloat(form.sale_price) > 0 ? `₹${Number(form.sale_price).toLocaleString('en-IN')}` : <span className="text-gray-400 font-semibold">set above</span>}
                    </span>
                    {[['ac_price', 'AC rate'], ['restaurant_price', 'Restaurant rate'], ['lobby_price', 'Lobby rate'], ['counter_price', 'Counter rate'], ['hut_price', 'Hut rate'], ['parcel_price', 'Parcel rate']].map(([k, tt]) => (
                      <input key={k} type="number" min="0" step="0.01" placeholder="—" title={tt} disabled={form.bottle_on === false}
                        value={form[k] ?? ''}
                        onChange={ev => setForm(f => ({ ...f, [k]: ev.target.value }))}
                        className="w-full px-1 py-1 text-[11px] text-center border border-sky-200 rounded-md outline-none disabled:bg-gray-100 disabled:text-gray-300 focus:border-sky-400" />
                    ))}
                  </div>
                  ) : (
                  <div className="px-3 py-2 text-[11px] font-semibold text-violet-500">Sealed bottles sell on sub-brands — the brand itself stays display-only</div>
                  )}
                  {after.map(ladderRow)}
                </>)
              })()}
            </div>
            {!form.parent_item_id && (
            <div className="flex items-center gap-2 mt-1.5">
              <input type="number" min="1" step="1" placeholder="+ ml"
                value={form.pegCustom || ''}
                onChange={e => setForm(f => ({ ...f, pegCustom: e.target.value }))}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); togglePeg(Number(form.pegCustom)); setForm(f => ({ ...f, pegCustom: '' })) }
                }}
                className="w-20 px-2 py-1 text-xs border border-gray-200 rounded-md outline-none focus:border-violet-400" />
              <button type="button"
                onClick={() => { if (Number(form.pegCustom) > 0) { togglePeg(Number(form.pegCustom)); setForm(f => ({ ...f, pegCustom: '' })) } }}
                className="text-[11px] font-bold text-violet-600 hover:text-violet-800 underline underline-offset-2">
                Add size
              </button>
            </div>
            )}
          </div>
          {/* Menu display name — the name POS chips & bills actually print.
              Only offered when a sealed row already covers this item (or the
              brand's shared sub-brand row); renames peg rows that still
              carry the old "<name> <ml>ml" title on save. */}
          {editItem && !subMulti && sealedRowOf(editItem) && (
            <div className="col-span-2">
              <Input
                label="Menu name — shown on POS & bills"
                value={form.menu_name || ''}
                onChange={e => setForm(f => ({ ...f, menu_name: e.target.value }))}
              />
              <p className="text-[11px] font-semibold text-gray-400 mt-1 px-1">
                Renames the sealed menu row; peg rows titled "name + ml" follow along.
              </p>
            </div>
          )}
          </>)}
          {!subMulti && (<>
          <div className="col-span-2 -mb-2 mt-1 text-[11px] font-extrabold text-gray-400 uppercase tracking-wider border-b border-gray-100 pb-1">Excise</div>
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
          <div>
            <Input label="SCM Item Code" placeholder={form.is_parent_brand ? 'Brand carries no SCM code' : 'e.g., SCMLS0019503'} disabled={!!form.is_parent_brand} value={form.is_parent_brand ? '' : (form.scm_item_code || '')} onChange={e => setForm(f=>({...f,scm_item_code:e.target.value}))} />
            {form.is_parent_brand && <p className="text-[11px] text-violet-600 font-semibold mt-1 px-1">Each sub-brand carries its own SCM code.</p>}
          </div>
          </>)}
        </div>
      </Modal>

      {/* Adjust Stock modal */}
      <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Adjust Stock — ${dn(showAdjust)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowAdjust(null)}>Cancel</Button><Button onClick={handleAdjust} disabled={adjustBusy}>{adjustBusy ? 'Saving…' : 'Apply Adjustment'}</Button></>}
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
              {!hideNonTp && !poolView && (
                <Select label="Count as" value={adjustForm.pool || 'tp'} onChange={e => setAdjustForm(f=>({...f,pool:e.target.value}))}>
                  <option value="tp">TP — excise-tracked stock</option>
                  <option value="ntp">NTP — direct stock (not in excise)</option>
                </Select>
              )}
              {(hideNonTp || adjustForm.pool === 'tp') && (
                <Input label="TP No. — optional · saved to purchase history" placeholder="e.g. TP-12345" value={adjustForm.tp_no || ''} onChange={e => setAdjustForm(f=>({...f,tp_no:e.target.value}))} />
              )}
              <Input label="Supplier (optional)" placeholder="Supplier name" value={adjustForm.supplier} onChange={e => setAdjustForm(f=>({...f,supplier:e.target.value}))} />
              <Input label="Invoice Number (optional)" placeholder="Invoice #" value={adjustForm.invoice} onChange={e => setAdjustForm(f=>({...f,invoice:e.target.value}))} />
            </>
          )}
          {((adjustForm.movement_type === 'out') || (adjustForm.movement_type === 'adjustment' && !poolView)) && (
            <Select label="Reason (excise)" value={adjustForm.reason || ''} onChange={e => setAdjustForm(f=>({...f,reason:e.target.value}))}>
              <option value="">— General —</option>
              {poolView === 'tp' && <option value="clear_tp">TP stock only (drain excise)</option>}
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
          <div className="flex flex-col gap-4">
            <div className="bg-blue-50 border-[1.5px] border-blue-600 rounded-lg px-3 py-2.5 text-xs">
              <div className="flex justify-between mb-1">
                <span className="text-gray-500">Store stock:</span>
                <span className="font-bold text-gray-900">{showIssueModal.store_stock.toFixed(2)} bottles</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Counter stock:</span>
                <span className="font-bold text-gray-900">{showIssueModal.counter_stock.toFixed(2)} bottles</span>
              </div>
              {parN > 0 && (
                <div className="flex justify-between mt-1">
                  <span className="text-gray-500">Counter par:</span>
                  <span className={`font-bold ${toPar > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {parN} bottles{toPar > 0 ? ` — issue ${toPar}` : ' · at par'}
                  </span>
                </div>
              )}
            </div>

            {/* Par setter — always visible so the rule is discoverable right
                where stock gets issued; blank = manual only. */}
            <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              <span className="text-[11px] font-bold text-amber-800 whitespace-nowrap">Counter par</span>
              <input
                type="number" min="0" step="1" value={parDraft} placeholder="—"
                onChange={e => setParDraft(e.target.value)}
                className="w-14 px-1.5 py-0.5 text-xs font-bold border border-gray-200 rounded-md text-center outline-none"
              />
              <span className="text-[10px] text-gray-500">btl</span>
              <label className="flex items-center gap-1 text-[11px] font-semibold text-amber-800 cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={parAutoDraft} disabled={!(Number(parDraft) > 0)}
                  onChange={e => setParAutoDraft(e.target.checked)} className="accent-amber-500" />
                auto-reload
              </label>
              <button type="button" onClick={saveCounterPar}
                className="ml-auto px-3 py-1 text-[11px] font-extrabold rounded-md bg-amber-500 text-white hover:bg-amber-600 transition-colors">
                Set
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Bottles to issue to counter *</label>
              <input
                type="number"
                min="0.5"
                step="0.5"
                max={showIssueModal.store_stock}
                placeholder="e.g. 6"
                value={issueQty}
                onChange={e => setIssueQty(e.target.value)}
                className="w-full px-3 py-2 border-[1.5px] border-gray-200 rounded-lg text-sm outline-none focus:border-amber-400"
                autoFocus
              />
              {parseFloat(issueQty) > showIssueModal.store_stock && (
                <p className="text-[11px] text-red-600 mt-1">
                  ⚠️ Cannot exceed store stock of {showIssueModal.store_stock.toFixed(2)} bottles
                </p>
              )}
              <div className="flex gap-1.5 mt-2 flex-wrap">
                {[1, 2, 4].map(n => (
                  <button key={n} type="button" onClick={() => setIssueQty(String(n))}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-full border transition-colors ${issueQty === String(n) ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'}`}>{n}</button>
                ))}
                {(Number(showIssueModal.case_size) || Number(showIssueModal.conversion_qty)) > 0 && (
                  <button type="button" onClick={() => setIssueQty(String(Number(showIssueModal.case_size) || Number(showIssueModal.conversion_qty)))}
                    title={`One ${showIssueModal.purchase_unit || 'case'} = ${Number(showIssueModal.case_size) || Number(showIssueModal.conversion_qty)} bottles`}
                    className="px-2.5 py-1 text-[11px] font-bold rounded-full border border-violet-200 bg-violet-50 text-violet-700">+case ({Number(showIssueModal.case_size) || Number(showIssueModal.conversion_qty)})</button>
                )}
                {toPar > 0 && (
                  <button type="button" onClick={() => setIssueQty(String(toPar))}
                    className="px-2.5 py-1 text-[11px] font-extrabold rounded-full border border-amber-500 bg-amber-100 text-amber-700">To par · {toPar}</button>
                )}
              </div>
              {parseFloat(issueQty) > 0 && (
                <p className="text-[10px] text-gray-400 mt-1">
                  = {Math.round(parseFloat(issueQty) * (Number(showIssueModal.bottle_size_ml) || 750)).toLocaleString('en-IN')} ml
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Notes (optional)</label>
              <input
                type="text"
                placeholder="e.g. Evening shift issue"
                value={issueNotes}
                onChange={e => setIssueNotes(e.target.value)}
                className="w-full px-3 py-2 border-[1.5px] border-gray-200 rounded-lg text-[13px] outline-none focus:border-amber-400"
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
          <div className="flex flex-col gap-4">
            <div className="bg-emerald-50 border-[1.5px] border-emerald-600 rounded-lg px-3 py-2.5 text-xs">
              <div className="flex justify-between mb-1">
                <span className="text-gray-500">Counter stock:</span>
                <span className="font-bold text-gray-900">{showReturnModal.counter_stock.toFixed(2)} bottles</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Store stock:</span>
                <span className="font-bold text-gray-900">{showReturnModal.store_stock.toFixed(2)} bottles</span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Bottles to return to store *</label>
              <input
                type="number" min="0.5" step="0.5" max={showReturnModal.counter_stock}
                placeholder="e.g. 3" value={returnQty} onChange={e => setReturnQty(e.target.value)}
                className="w-full px-3 py-2 border-[1.5px] border-gray-200 rounded-lg text-sm outline-none focus:border-emerald-400"
                autoFocus
              />
              {parseFloat(returnQty) > showReturnModal.counter_stock && (
                <p className="text-[11px] text-red-600 mt-1">
                  ⚠️ Cannot exceed counter stock of {showReturnModal.counter_stock.toFixed(2)} bottles
                </p>
              )}
              <div className="flex gap-1.5 mt-2 flex-wrap">
                {[1, 2, 4].map(n => (
                  <button key={n} type="button" onClick={() => setReturnQty(String(n))}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-full border transition-colors ${returnQty === String(n) ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'}`}>{n}</button>
                ))}
                {(Number(showReturnModal.case_size) || Number(showReturnModal.conversion_qty)) > 0 && (
                  <button type="button" onClick={() => setReturnQty(String(Number(showReturnModal.case_size) || Number(showReturnModal.conversion_qty)))}
                    title={`One ${showReturnModal.purchase_unit || 'case'} = ${Number(showReturnModal.case_size) || Number(showReturnModal.conversion_qty)} bottles`}
                    className="px-2.5 py-1 text-[11px] font-bold rounded-full border border-violet-200 bg-violet-50 text-violet-700">+case ({Number(showReturnModal.case_size) || Number(showReturnModal.conversion_qty)})</button>
                )}
              </div>
              {parseFloat(returnQty) > 0 && (
                <p className="text-[10px] text-gray-400 mt-1">
                  = {Math.round(parseFloat(returnQty) * (Number(showReturnModal.bottle_size_ml) || 750)).toLocaleString('en-IN')} ml
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Notes (optional)</label>
              <input
                type="text" placeholder="e.g. End of day return" value={returnNotes} onChange={e => setReturnNotes(e.target.value)}
                className="w-full px-3 py-2 border-[1.5px] border-gray-200 rounded-lg text-[13px] outline-none focus:border-emerald-400"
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
          size="xl"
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
            <div className="max-h-[70vh] overflow-y-auto divide-y divide-gray-100">
              {movements.map((m, i) => (
                <div key={m.id || i} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-bold text-gray-800 capitalize">{(m.movement_type || m.type || '').replace(/_/g, ' ')}</span>
                    {m.reference_type === 'auto' && <span className="ml-1 text-[10px] font-extrabold text-amber-700 bg-amber-100 border border-amber-200 rounded px-1 py-0.5">AUTO</span>}
                    {(() => {
                      const rsn = String(m.reason || '').toLowerCase()
                      const lb = MOVEMENT_REASON_LABELS[rsn]
                      return lb ? <span className={`ml-1 text-[10px] font-extrabold border rounded px-1 py-0.5 ${lb[1]}`}>{lb[0]}</span> : null
                    })()}
                    {m.notes && <span className="text-gray-400 ml-2">{m.notes}</span>}
                    <div className="text-[11px] text-gray-400">{m.created_at ? String(m.created_at).slice(0, 16) : ''}{m.created_by_name ? ` · ${m.created_by_name}` : ''}</div>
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

      {/* Row right-click menu — Create Sub-Brand / Transfer Stock */}
      {rowMenu && (
        <>
          <div className="fixed inset-0 z-[60]" onMouseDown={() => setRowMenu(null)}
            onContextMenu={(e) => { e.preventDefault(); setRowMenu(null) }} />
          <div ref={rowMenuRef} className="fixed z-[61] w-56 bg-white rounded-xl border border-gray-200 shadow-xl py-1.5"
            style={(() => {
              // Measured height (was: hardcoded 150 guess → clipped menus).
              // Flip above the cursor when it wouldn't fit below; else clamp.
              const h = rowMenuH || 220
              const flip = rowMenu.y + h + 8 > window.innerHeight && rowMenu.y - h - 4 >= 8
              return {
                left: Math.max(8, Math.min(rowMenu.x, window.innerWidth - 240 - 8)),
                top: flip ? rowMenu.y - h - 4 : Math.min(rowMenu.y, window.innerHeight - h - 8),
              }
            })()}>
            <div className="px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-gray-400 truncate border-b border-gray-100 mb-1">
              {dn(rowMenu.item)}
            </div>
            <button onClick={() => { const it = rowMenu.item; setRowMenu(null); openEdit(it) }}
              className="w-full text-left px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-2">
              <Edit2 className="w-3.5 h-3.5" /> Edit Item &amp; Prices
            </button>
            {!rowMenu.item.is_parent_brand && (
              <button onClick={() => { const it = rowMenu.item; setRowMenu(null); openAddSubBrand(it) }}
                className="w-full text-left px-3 py-2 text-xs font-bold text-violet-700 hover:bg-violet-50 flex items-center gap-2"
                title="Add a sub-brand SKU under this brand">
                <Layers className="w-3.5 h-3.5" /> Create Sub-Brand
              </button>
            )}
            {!hideNonTp && (
              <button onClick={() => { const it = rowMenu.item; setRowMenu(null); openTransfer(it) }}
                className="w-full text-left px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2"
                title="Open Transfer Out with this item pre-picked">
                <ArrowRight className="w-3.5 h-3.5" /> Transfer Stock
              </button>
            )}
          </div>
        </>
      )}

      {/* Transfer Out — internal sale order to another hotel */}
      {showTransfer && (
        <Modal isOpen onClose={() => setShowTransfer(false)} title="Transfer Stock to Another Hotel" size="xl" onEnter={saveTransfer}
          footer={<>
            <Button variant="secondary" onClick={() => setShowTransfer(false)}>Cancel</Button>
            <Button onClick={saveTransfer} disabled={transferSaving}>{transferSaving ? 'Saving…' : `Create Transfer${trfTotalQty > 0 ? ` · ${trfTotalQty} btl` : ''}`}</Button>
          </>}>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-700">To Hotel *</label>
                  <button type="button" onClick={() => setNewRecvMode(v => !v)}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-700">
                    {newRecvMode ? 'Select existing' : '+ New receiver'}
                  </button>
                </div>
                {newRecvMode ? (
                  <div className="space-y-2 border border-rose-200 bg-rose-50/50 rounded-lg p-2.5">
                    <input value={newRecv.name} onChange={e => setNewRecv(r => ({ ...r, name: e.target.value }))}
                      placeholder="Hotel name *" className="w-full px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg" />
                    <input value={newRecv.phone} onChange={e => setNewRecv(r => ({ ...r, phone: e.target.value }))}
                      placeholder="Phone (optional)" className="w-full px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg" />
                    <input value={newRecv.address} onChange={e => setNewRecv(r => ({ ...r, address: e.target.value }))}
                      placeholder="Address (optional)" className="w-full px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg" />
                    <button type="button" onClick={saveReceiver}
                      className="w-full py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg">
                      Save Receiver
                    </button>
                  </div>
                ) : (
                  <Select value={transferForm.receiver_id} onChange={e => setTransferForm(f => ({ ...f, receiver_id: e.target.value }))}>
                    <option value="">— choose receiver —</option>
                    {receivers.map(r => <option key={r.id} value={r.id}>{r.name}{r.phone ? ` · ${r.phone}` : ''}</option>)}
                  </Select>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input label="Date" type="date" value={transferForm.transfer_date}
                  onChange={e => setTransferForm(f => ({ ...f, transfer_date: e.target.value }))} />
                <Select label="Payment" value={transferForm.payment_method}
                  onChange={e => setTransferForm(f => ({ ...f, payment_method: e.target.value }))}>
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                  <option value="bank">Bank</option>
                  <option value="credit">Credit</option>
                </Select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-gray-700">Items (NTP stock)</label>
                <button type="button" onClick={() => setTransferRows(r => [...r, { item_id: '', qty: '', rate: '' }])}
                  className="text-[11px] font-bold text-rose-600 hover:text-rose-700">+ Add row</button>
              </div>
              <div className="space-y-1.5">
                {transferRows.map((row, i) => {
                  const it = items.find(x => x.id === Number(row.item_id))
                  const amt = (parseFloat(row.qty) || 0) * (parseFloat(row.rate) || 0)
                  return (
                    <div key={i} className="flex items-center gap-2">
                      <select value={row.item_id} onChange={e => updateTrfRow(i, { item_id: e.target.value })}
                        className="flex-1 px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white">
                        <option value="">— pick item —</option>
                        {items.filter(x => !Number(x.is_parent_brand)).map(x => (
                          <option key={x.id} value={x.id}>
                            {dn(x)}{x.bottle_size_ml ? ` · ${x.bottle_size_ml}ml` : ''}{x.current_stock != null ? ` · stock ${x.current_stock}` : ''}
                          </option>
                        ))}
                      </select>
                      <input type="number" min="0" step="any" value={row.qty} placeholder="Qty"
                        onChange={e => updateTrfRow(i, { qty: e.target.value })}
                        className="w-20 px-2 py-1.5 text-sm border border-gray-200 rounded-lg text-right" />
                      <input type="number" min="0" step="any" value={row.rate} placeholder={it ? `Rate (MRP ${it.mrp_price || it.mrp || it.sale_price || it.cost_per_unit || '—'})` : 'Rate'}
                        onChange={e => updateTrfRow(i, { rate: e.target.value })}
                        className="w-28 px-2 py-1.5 text-sm border border-gray-200 rounded-lg text-right" />
                      <span className="w-20 text-right text-xs font-bold text-gray-700 tabular-nums">{amt ? `₹${amt.toFixed(0)}` : ''}</span>
                      <button type="button" onClick={() => setTransferRows(r => r.filter((_, j) => j !== i))}
                        className="text-gray-300 hover:text-red-500 text-lg leading-none px-1">×</button>
                    </div>
                  )
                })}
                {transferRows.length === 0 && (
                  <div className="text-xs text-gray-400 text-center py-4 border border-dashed border-gray-200 rounded-lg">
                    No items — click "+ Add row" to pick stock
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2">
              <Input label="" value={transferForm.notes} placeholder="Notes (optional)" className="!mb-0 flex-1 mr-3"
                onChange={e => setTransferForm(f => ({ ...f, notes: e.target.value }))} />
              <div className="text-right whitespace-nowrap">
                <div className="text-[11px] font-bold text-gray-400 uppercase">Total</div>
                <div className="text-sm font-extrabold text-gray-900">{trfTotalQty} btl · ₹{trfTotalAmt.toFixed(0)}</div>
              </div>
            </div>
          </div>
        </Modal>
      )}

      <PinConfirmModal isOpen={!!deleteTarget} onClose={() => { setDeleteTarget(null); setPinErr('') }} onSubmit={handleDelete} busy={deleting} error={pinErr}
        title="Delete Liquor Item" message={`Permanently delete "${dn(deleteTarget)}"? Owner PIN required.`} confirmLabel="Delete"
      />

      <ConfirmDialog isOpen={showParConfirm} onClose={() => setShowParConfirm(false)} onConfirm={handleIssueAllToPar} loading={parIssuing}
        title="Issue All to Par" message={`Top up all ${belowParCount} brand(s) below their counter par? Whole bottles issue from store, capped by what's available.`}
      />

      <OpeningStockImport isOpen={showOpening} onClose={() => setShowOpening(false)} scope="bar" items={items} onApplied={() => load()} />
      <ZeroStockModal
        isOpen={showZeroScope}
        onClose={() => setShowZeroScope(false)}
        items={items}
        catList={catList}
        scopeLabel="bar"
        onConfirm={(target, scopeText, count) => {
          setZeroSel({ target, scopeText, count })
          setShowZeroScope(false)
          setShowZeroConfirm(true)
        }}
      />
      <PinConfirmModal isOpen={showZeroConfirm} onClose={() => { setShowZeroConfirm(false); setZeroSel(null); setPinErr('') }} onSubmit={handleZeroAll} busy={zeroing} error={pinErr}
        title={`Zero ${zeroSel?.scopeText || 'Bar Stock'}`} message={`Set store, counter and current stock to 0 for ${zeroSel?.scopeText || 'every liquor item'} (${zeroSel?.count ?? 0} item${(zeroSel?.count ?? 0) !== 1 ? 's' : ''})? Both pools wipe too. Sales history is kept — only stock levels reset. This cannot be undone. Owner PIN required.`} confirmLabel="Zero Stock"
      />

      {/* Inline cell editor — click any Store/Counter/Total number */}
      {cellEdit && (
        <StockCellEdit
          anchor={cellEdit.anchor}
          anchorEl={cellEdit.anchorEl}
          title={dn(cellEdit.item)}
          fieldLabel={cellEdit.field === 'total' ? 'Total stock' : cellEdit.field === 'store' ? 'Store stock' : 'Counter stock'}
          currentText={`${fmtBtlMl(cellEdit.item, cellEdit.displayQty || 0)} btl`}
          initialQty={cellEdit.displayQty || 0}
          bottleSizeMl={cellEdit.item.bottle_size_ml}
          caseSize={cellEdit.item.case_size || cellEdit.item.conversion_qty}
          poolEnabled={!poolView && !hideNonTp}
          poolSetEnabled={!poolView && cellEdit.field === 'total'}
          tpNoEnabled={(cellEdit.field === 'total' || cellEdit.field === 'store') && poolView !== 'ntp'}
          onApply={applyCellEdit}
          onClose={() => setCellEdit(null)}
        />
      )}
    </div>
  )
}
