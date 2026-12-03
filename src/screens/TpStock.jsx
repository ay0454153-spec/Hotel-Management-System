import React, { useState, useEffect, useRef, useCallback } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { Landmark, Plus, Minus, ArrowRight, History, RefreshCw, Search, AlertTriangle, Info, Repeat, PenLine, ClipboardList, Package } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { permPin } from '../utils/permPin'
import { BottleStockInput, joinBottleStock } from '../components/BottleStockInput'
import { fmtBtlMl } from '../utils/stockFmt'
import { StockPullModal } from '../components/stock/StockPullModal'

// Reason badges — same vocabulary as BarStock's movement log.
const REASON_BADGES = {
  manual_tp_in: ['Manual add · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  opening_stock: ['Opening stock · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  stock_set: ['Stock set · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  manual_set: ['Stock set · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  clear_tp: ['Clear TP', 'bg-amber-50 text-amber-700 border-amber-200'],
  manual_in: ['Manual add', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  transfer_out: ['Transfer out', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  transfer_in: ['Transfer return', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  pool_tp_first: ['Sell order → TP first', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  pool_ntp_first: ['Sell order → NTP first', 'bg-rose-50 text-rose-700 border-rose-200'],
  issue_to_counter: ['Issued to counter', 'bg-sky-50 text-sky-700 border-sky-200'],
  issue_from_counter: ['Returned to store', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  mark_ntp: ['Marked · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  mark_tp: ['Marked · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
}
const badgeFor = (reason) => REASON_BADGES[reason] || [reason || '—', 'bg-gray-100 text-gray-600 border-gray-200']

// Labeled action pill — text + icon so operators don't have to guess.
const ActBtn = ({ icon: Icon, label, tone, onClick, disabled, title }) => (
  <button
    onClick={onClick} disabled={disabled} title={title || label}
    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-extrabold border transition-colors disabled:opacity-40 ${tone}`}
  >
    <Icon className="w-3.5 h-3.5" />{label}
  </button>
)

export function TpStock() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()

  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const currency = useSettingsStore(s => s.currency())

  const [items, setItems] = useState([])
  const [pools, setPools] = useState({})
  const [poolDefault, setPoolDefault] = useState('tp')
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [onlyWithTp, setOnlyWithTp] = useState(true)
  // Sold & closing audit columns — hidden until the operator asks; the
  // default grid stays the compact pool view.
  const [showSold, setShowSold] = useState(false)
  const [soldMap, setSoldMap] = useState({})       // itemId → ml billed today
  // Load Counter / Load Godown — same StockPullModal Bar Stock opens.
  const [pullMode, setPullMode] = useState(null)  // 'counter' | 'godown'

  const [addOpen, setAddOpen] = useState(false)
  const [addForm, setAddForm] = useState({ itemId: '', stock_full: '', stock_open_ml: '', tp_no: '', notes: '' })
  const [outModal, setOutModal] = useState(null)
  const [outForm, setOutForm] = useState({ stock_full: '', stock_open_ml: '', notes: '' })
  const [setModal, setSetModal] = useState(null)
  const [setForm, setSetForm] = useState({ stock_full: '', stock_open_ml: '', notes: '' })
  const [issueModal, setIssueModal] = useState(null)
  const [issueQty, setIssueQty] = useState('')
  const [ntpModal, setNtpModal] = useState(null)
  const [ntpForm, setNtpForm] = useState({ stock_full: '', stock_open_ml: '', notes: '' })
  const [historyItem, setHistoryItem] = useState(null)
  const [history, setHistory] = useState([])
  const [flipConfirm, setFlipConfirm] = useState(null) // { item, next }
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const refreshInFlightRef = useRef(false)

  const load = useCallback(async () => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true
    try {
      const [inv, poolList, poolDef, sold] = await Promise.all([
        window.api.inventory.getAll('liquor'),
        window.api.inventory.getStockPools(),
        window.api.settings?.get ? window.api.settings.get('pool_default_priority').catch(() => null) : Promise.resolve(null),
        window.api.inventory.soldToday ? window.api.inventory.soldToday().catch(() => ({})) : Promise.resolve({}),
      ])
      const poolMap = {}
      ;(Array.isArray(poolList) ? poolList : []).forEach(p => { poolMap[p.inventory_item_id] = p })
      setPools(poolMap)
      setItems((Array.isArray(inv) ? inv : []).filter(i => !Number(i.is_parent_brand)))
      if (poolDef != null) setPoolDefault(poolDef === 'ntp' ? 'ntp' : 'tp')
      setSoldMap(sold && typeof sold === 'object' ? sold : {})
    } catch (e) {
      toast.error(e.message || t('tp.loadFailed'))
    } finally {
      refreshInFlightRef.current = false
      setLoading(false)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
    const onMenuChanged = () => load()
    window.addEventListener('menu-changed', onMenuChanged)
    return () => window.removeEventListener('menu-changed', onMenuChanged)
  }, [load])

  // Sales/issues/tags broadcast service-changed — pool levels move with
  // every bill, so reload on the debounced push too (LAN PCs included).
  useServiceChanged(load)

  // ── Derived rows — TP view only; no NTP figure rendered ──────
  const tpOf = (item) => Number(pools[item.id]?.tp) || 0
  // NTP pool is still needed internally for TP set-exact math (physical =
  // TP count + preserved NTP) — computed, never displayed.
  const ntpHidden = (item) => Math.max(0, Number(pools[item.id]?.non_tp) || 0)
  const priorityOf = (item) => pools[item.id]?.priority || poolDefault
  const storeOf = (item) => Number(item.store_stock) || 0
  const counterOf = (item) => Number(item.counter_stock) || 0
  const totalOf = (item) => storeOf(item) + counterOf(item)   // closing = physical on hand
  const soldOf = (item) => { const sz = Number(item.bottle_size_ml) || 0; return sz > 0 ? (Number(soldMap[item.id]) || 0) / sz : 0 }
  const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')
  // Pull-list badges — same par logic Bar Stock shows on the buttons.
  const belowParCount = items.filter(i => (Number(i.counter_par) || 0) > 0 && Number(i.counter_stock) < Number(i.counter_par)).length
  const belowStoreParCount = items.filter(i => (Number(i.store_par) || 0) > 0 && Number(i.store_stock) < Number(i.store_par)).length

  // Bottle counts read "4 + 280ml" — shared stockFmt, never a decimal.
  // Negatives stay numeric; the ⚠ flag carries them.
  const btlMl = fmtBtlMl

  const q = search.trim().toLowerCase()
  const rows = items.filter(i => {
    if (q && !`${i.name} ${i.display_name || ''} ${i.category || ''}`.toLowerCase().includes(q)) return false
    if (onlyWithTp && tpOf(i) <= 0) return false
    return true
  }).sort((a, b) => {
    const neg = (tpOf(b) < 0 ? 1 : 0) - (tpOf(a) < 0 ? 1 : 0)
    if (neg) return neg
    const cs = (x) => (x.counter_sort == null || x.counter_sort === 0) ? Number.MAX_SAFE_INTEGER : x.counter_sort
    if (cs(a) !== cs(b)) return cs(a) - cs(b)
    return (a.name || '').localeCompare(b.name || '')
  })

  const totalTp = items.reduce((s, i) => s + tpOf(i), 0)
  const withTp = items.filter(i => tpOf(i) > 0).length
  const negativeCount = items.filter(i => tpOf(i) < 0).length

  // ── House-wide sell order ─────────────────────────────────────
  const setHousePriority = async (mode) => {
    if (mode === poolDefault) return
    setBusy(true)
    try {
      const r = await window.api.settings.set('pool_default_priority', mode)
      if (r && r.success === false) { toast.error(r.error || t('tp.failed')); return }
      setPoolDefault(mode)
      await useSettingsStore.getState().loadSettings()
      toast.success(mode === 'ntp' ? t('tp.sellNtpFirst') : t('tp.sellTpFirst'))
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { setBusy(false) }
  }

  const flipPriority = async (item) => {
    const next = priorityOf(item) === 'ntp' ? 'tp' : 'ntp'
    setBusy(true)
    try {
      const r = await window.api.inventory.setPoolPriority(item.id, next, user?.id)
      if (!r || r.success === false) { toast.error(r?.error || t('tp.failed')); return }
      toast.success(next === 'ntp' ? t('tp.sellNtpFirst') : t('tp.sellTpFirst'))
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { setBusy(false) }
  }

  // ── Add TP stock — reference_type 'purchase' + manual_tp_in ──
  // lands in the excise-tracked TP pool and (with tp_no) writes a
  // confirmed purchase record into Purchase History.
  const openAdd = (item) => {
    setAddForm({ itemId: item ? String(item.id) : '', stock_full: '', stock_open_ml: '', tp_no: '', notes: '' })
    setAddOpen(true)
  }
  const saveAdd = async () => {
    if (busyRef.current) return
    const item = items.find(i => String(i.id) === String(addForm.itemId))
    if (!item) { toast.error(t('tp.pickBrand')); return }
    const qty = joinBottleStock(addForm.stock_full, addForm.stock_open_ml, item.bottle_size_ml)
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const tpNo = (addForm.tp_no || '').trim()
      let notes = addForm.notes || 'TP stock added — TP Stock screen'
      if (tpNo) notes = `${notes} · TP ${tpNo}`
      const r = await window.api.inventory.adjust({
        inventory_item_id: item.id,
        movement_type: 'in',
        quantity: qty,
        reason: 'manual_tp_in',
        reference_type: 'purchase',
        tp_no: tpNo || undefined,
        notes,
        created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('tp.failed')); return }
      toast.success(t('tp.stockAdded'))
      setAddOpen(false)
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Remove TP stock — 'clear_tp' drains the TP pool only ─────
  const saveOut = async () => {
    if (!outModal || busyRef.current) return
    const qty = joinBottleStock(outForm.stock_full, outForm.stock_open_ml, outModal.bottle_size_ml)
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await window.api.inventory.adjust({
        inventory_item_id: outModal.id,
        movement_type: 'out',
        quantity: qty,
        reason: 'clear_tp',
        notes: outForm.notes || 'TP stock removed — TP Stock screen',
        created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('tp.failed')); return }
      toast.success(t('tp.stockRemoved'))
      setOutModal(null)
      setOutForm({ stock_full: '', stock_open_ml: '', notes: '' })
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Set exact TP count ────────────────────────────────────────
  // TP-view semantics from BarStock: physical = TP count + preserved NTP,
  // neutral 'manual_set' reason (stock_set_tp would wipe the NTP pool);
  // store = physical − counter.
  const saveSet = async () => {
    if (!setModal || busyRef.current) return
    const tpQty = joinBottleStock(setForm.stock_full, setForm.stock_open_ml, setModal.bottle_size_ml)
    if (!Number.isFinite(tpQty) || tpQty < 0) { toast.error(t('bstock.enterValidQty')); return }
    const counter = counterOf(setModal)
    const physical = tpQty + ntpHidden(setModal)
    busyRef.current = true; setBusy(true)
    try {
      const r = await window.api.inventory.adjust({
        inventory_item_id: setModal.id,
        movement_type: 'adjustment',
        quantity: physical,
        reason: 'manual_set',
        store_stock: Math.max(0, physical - counter),
        counter_stock: counter,
        notes: setForm.notes || `TP count set to ${tpQty.toFixed(2)} — TP Stock screen`,
        created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('tp.failed')); return }
      toast.success(t('tp.stockSet'))
      setSetModal(null)
      setSetForm({ stock_full: '', stock_open_ml: '', notes: '' })
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Issue to counter (aggregate move — pool split at sale) ────
  const saveIssue = async () => {
    if (!issueModal || busyRef.current) return
    const qty = parseFloat(issueQty)
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await window.api.inventory.issueToCounter({
        inventory_item_id: issueModal.id, quantity: qty,
        notes: 'Issued from TP Stock screen', created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('tp.failed')); return }
      toast.success(t('bstock.issuedToCounter'))
      setIssueModal(null); setIssueQty('')
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Re-tag TP → NTP — wrong-TP-entry correction ──────────────
  // Stock entered under a TP that should never have been excise-tracked
  // moves to the direct (NTP) pool: physical stock unchanged, one
  // mark_ntp ledger row shifts the pool balance.
  const saveNtp = async () => {
    if (!ntpModal || busyRef.current) return
    const qty = joinBottleStock(ntpForm.stock_full, ntpForm.stock_open_ml, ntpModal.bottle_size_ml)
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await permPin(pin => window.api.inventory.markPool({
        inventory_item_id: ntpModal.id, quantity: qty, direction: 'ntp',
        notes: ntpForm.notes || 'Re-tagged TP → NTP — TP Stock screen',
        created_by: user?.id,
      }, pin))
      if (!r || r.success === false) { if (!r?.cancelled) toast.error(r?.error || t('tp.failed')); return }
      toast.success(t('tp.markedNtp'))
      setNtpModal(null)
      setNtpForm({ stock_full: '', stock_open_ml: '', notes: '' })
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  const openHistory = async (item) => {
    setHistoryItem(item); setHistory([])
    try {
      const rows = await window.api.inventory.getMovements(item.id, 100)
      setHistory(Array.isArray(rows) ? rows : [])
    } catch (e) { toast.error(e.message) }
  }

  const sizeOf = (item) => Number(item.bottle_size_ml) || 750

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <TopBar
        title={t('nav.tpStock')}
        subtitle={t('tp.subtitle')}
        actions={
          <>
            <span className="text-xs font-bold text-gray-500">{t('tp.sellOrder')}:</span>
            <div className="flex items-center rounded-lg border border-gray-200 overflow-hidden text-xs font-bold">
              <button
                onClick={() => setHousePriority('ntp')} disabled={busy}
                className={`px-3 py-1.5 transition-colors ${poolDefault === 'ntp' ? 'bg-rose-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
              >{t('tp.ntpFirst')}</button>
              <button
                onClick={() => setHousePriority('tp')} disabled={busy}
                className={`px-3 py-1.5 transition-colors ${poolDefault === 'tp' ? 'bg-indigo-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
              >{t('tp.tpFirst')}</button>
            </div>
            <Button size="sm" icon={ClipboardList} onClick={() => setPullMode('counter')}
              title="Morning check — counter bottles below par; editable pull list, prints A4 / 80mm">Load Counter{belowParCount > 0 ? ` · ${belowParCount}` : ''}</Button>
            <Button variant="blue" size="sm" icon={Package} onClick={() => setPullMode('godown')}
              title="Godown = store stock — purchase list for items below store par; editable par + need, cases computed, prints A4 / 80mm">Load Godown{belowStoreParCount > 0 ? ` · ${belowStoreParCount}` : ''}</Button>
            <Button size="sm" icon={Plus} onClick={() => openAdd(null)}>{t('tp.addStock')}</Button>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load} disabled={loading}>{t('common.refresh')}</Button>
          </>
        }
      />

      {/* Summary strip */}
      <div className="px-3 sm:px-6 pt-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-indigo-600">{t('tp.totalTp')}</div>
            <div className="text-2xl font-extrabold text-indigo-800 tabular-nums">{totalTp.toFixed(2)} <span className="text-sm font-bold">{t('tp.btl')}</span></div>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">{t('tp.brandsWithTp')}</div>
            <div className="text-2xl font-extrabold text-gray-800 tabular-nums">{withTp} <span className="text-sm font-bold text-gray-400">/ {items.length}</span></div>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">{t('tp.sellOrder')}</div>
            <div className={`text-2xl font-extrabold ${poolDefault === 'tp' ? 'text-indigo-700' : 'text-rose-700'}`}>
              {poolDefault === 'tp' ? t('tp.tpFirst') : t('tp.ntpFirst')}
            </div>
          </div>
        </div>
      </div>

      {/* Negative-stock warning */}
      {negativeCount > 0 && (
        <div className="mx-6 mt-3 flex items-center gap-2 bg-amber-50 border border-amber-300 text-amber-800 text-xs font-bold rounded-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          {negativeCount} {t('tp.negativeWarn')}
        </div>
      )}

      {/* Filter bar */}
      <div className="px-3 sm:px-6 py-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400"
            placeholder={t('tp.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={onlyWithTp} onChange={e => setOnlyWithTp(e.target.checked)} className="w-4 h-4 accent-indigo-500" />
          {t('tp.onlyWithStock')}
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={showSold} onChange={e => setShowSold(e.target.checked)} className="w-4 h-4 accent-indigo-500" />
          {t('tp.showSold')}
        </label>
      </div>

      {/* Table — TP view only */}
      <div className="flex-1 overflow-auto px-3 sm:px-6 pb-6">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-gray-400 text-sm">{t('common.loading')}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Landmark} title={t('tp.empty')} description={t('tp.emptySub')}
            action={() => openAdd(null)} actionLabel={t('tp.addStock')} actionIcon={Plus} />
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 border-b border-gray-200 z-10">
                <tr className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
                  <th className="text-left px-4 py-2.5">{t('tp.brand')}</th>
                  <th className="text-left px-4 py-2.5">{t('inventory.category')}</th>
                  <th className="text-right px-4 py-2.5 text-indigo-600">{t('tp.tpStock')} (btl)</th>
                  <th className="text-right px-4 py-2.5">{t('tp.store')} (btl)</th>
                  <th className="text-right px-4 py-2.5">{t('tp.counter')} (btl)</th>
                  {showSold && <th className="text-right px-4 py-2.5">{t('tp.soldToday')}</th>}
                  {showSold && <th className="text-right px-4 py-2.5">{t('tp.closing')} (btl)</th>}
                  <th className="text-center px-4 py-2.5">{t('tp.sellOrder')}</th>
                  <th className="text-left px-4 py-2.5">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(item => {
                  const tp = tpOf(item), pri = priorityOf(item)
                  const neg = tp < 0
                  return (
                    <tr key={item.id} className={`border-b border-gray-100 transition-colors ${neg ? 'bg-red-50/60 hover:bg-red-50' : 'hover:bg-indigo-50/30'}`}>
                      <td className="px-4 py-2.5">
                        <div className="text-[15px] font-extrabold text-gray-900" title={item.name}>{item.name}</div>
                        {item.display_name && item.display_name !== item.name && (
                          <div className="text-[11px] text-gray-400">{item.display_name}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-gray-500">{item.category || '—'}</td>
                      <td className={`px-4 py-2.5 text-right font-extrabold tabular-nums ${neg ? 'text-red-600' : tp > 0 ? 'text-indigo-700' : 'text-gray-300'}`}>
                        {neg && <AlertTriangle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />}
                        {btlMl(item, tp)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-gray-700 tabular-nums">{btlMl(item, storeOf(item))}</td>
                      <td className="px-4 py-2.5 text-right text-gray-500 tabular-nums">{btlMl(item, counterOf(item))}</td>
                      {showSold && <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-amber-600">{soldOf(item) > 0 ? btlMl(item, soldOf(item)) : '—'}</td>}
                      {showSold && <td className="px-4 py-2.5 text-right tabular-nums font-bold text-gray-800">{btlMl(item, totalOf(item))}</td>}
                      <td className="px-4 py-2.5 text-center">
                        <button
                          onClick={() => setFlipConfirm({ item, next: pri === 'ntp' ? 'tp' : 'ntp' })} disabled={busy}
                          title={t('tp.flipHint')}
                          className={`inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-full border transition-colors ${
                            pri === 'ntp'
                              ? 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100 hover:border-rose-400'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-300 hover:bg-indigo-100 hover:border-indigo-400'
                          }`}
                        >
                          <Repeat className="w-3.5 h-3.5" />
                          {pri === 'ntp' ? t('tp.ntpFirst') : t('tp.tpFirst')}
                        </button>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1 flex-wrap">
                          <ActBtn icon={Plus} label={t('tp.actAdd')} tone="bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                            title={t('tp.addStock')} onClick={() => openAdd(item)} disabled={busy} />
                          <ActBtn icon={Minus} label={t('tp.actOut')} tone="bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                            title={t('tp.removeStock')} onClick={() => { setOutModal(item); setOutForm({ stock_full: '', stock_open_ml: '', notes: '' }) }} disabled={busy} />
                          <ActBtn icon={PenLine} label={t('tp.actSet')} tone="bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100"
                            title={t('tp.setCountHint')} onClick={() => { setSetModal(item); setSetForm({ stock_full: '', stock_open_ml: '', notes: '' }) }} disabled={busy} />
                          <ActBtn icon={ArrowRight} label={t('tp.actIssue')} tone="bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100"
                            title={t('tp.issueToCounter')} onClick={() => { setIssueModal(item); setIssueQty('') }} disabled={busy} />
                          <ActBtn icon={History} label={t('tp.actLog')} tone="bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100"
                            title={t('tp.history')} onClick={() => openHistory(item)} />
                          <ActBtn icon={Repeat} label={t('tp.actToNtp')} tone="bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
                            title={t('tp.ntpHint')} onClick={() => { setNtpModal(item); setNtpForm({ stock_full: '', stock_open_ml: '', notes: '' }) }} disabled={busy || tpOf(item) <= 0} />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add TP stock — brand picker + TP no. + bottle entry */}
      {addOpen && (
        <Modal isOpen title={t('tp.addStock')} onClose={() => setAddOpen(false)}>
          <Select label={t('tp.brand')} value={addForm.itemId} onChange={e => setAddForm(f => ({ ...f, itemId: e.target.value }))}>
            <option value="">{t('tp.pickBrand')}</option>
            {items.map(i => <option key={i.id} value={i.id}>{i.name}{i.category ? ` — ${i.category}` : ''}</option>)}
          </Select>
          {addForm.itemId && (() => {
            const item = items.find(i => String(i.id) === String(addForm.itemId))
            return item ? (
              <div className="mt-3">
                <BottleStockInput
                  bottleSizeMl={sizeOf(item)}
                  full={addForm.stock_full} openMl={addForm.stock_open_ml}
                  onChange={v => setAddForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
                  label={t('tp.quantity')}
                />
              </div>
            ) : null
          })()}
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">{t('tp.tpNo')}</label>
              <Input value={addForm.tp_no} onChange={e => setAddForm(f => ({ ...f, tp_no: e.target.value }))} placeholder={t('tp.tpNoPlaceholder')} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">{t('tp.notes')}</label>
              <Input value={addForm.notes} onChange={e => setAddForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('tp.notesPlaceholder')} />
            </div>
          </div>
          <div className="mt-2 flex items-start gap-2 text-[11px] text-gray-500 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-indigo-400" />
            <span>{t('tp.addHint')}</span>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setAddOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={saveAdd} disabled={busy || !addForm.itemId}>{busy ? t('tp.saving') : t('tp.addStock')}</Button>
          </div>
        </Modal>
      )}

      {/* Remove TP stock */}
      {outModal && (
        <Modal isOpen title={`${t('tp.removeStock')} — ${outModal.name}`} onClose={() => setOutModal(null)}>
          <BottleStockInput
            bottleSizeMl={sizeOf(outModal)}
            full={outForm.stock_full} openMl={outForm.stock_open_ml}
            onChange={v => setOutForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
            label={t('tp.quantity')}
          />
          <div className="mt-3">
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t('tp.notes')}</label>
            <Input value={outForm.notes} onChange={e => setOutForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('tp.outPlaceholder')} />
          </div>
          <div className="mt-2 flex items-start gap-2 text-[11px] text-gray-500 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-amber-400" />
            <span>{t('tp.outHint')} {t('tp.outCounterNote')}</span>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setOutModal(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={saveOut} disabled={busy}>{busy ? t('tp.saving') : t('tp.removeStock')}</Button>
          </div>
        </Modal>
      )}

      {/* Set exact TP count */}
      {setModal && (
        <Modal isOpen title={`${t('tp.setCount')} — ${setModal.name}`} onClose={() => setSetModal(null)}>
          <div className="mb-3 text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            {t('tp.currentTp')}: <span className="font-extrabold text-indigo-700">{btlMl(setModal, tpOf(setModal))} btl</span>
          </div>
          <BottleStockInput
            bottleSizeMl={sizeOf(setModal)}
            full={setForm.stock_full} openMl={setForm.stock_open_ml}
            onChange={v => setSetForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
            label={t('tp.exactCount')}
          />
          <div className="mt-3">
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t('tp.notes')}</label>
            <Input value={setForm.notes} onChange={e => setSetForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('tp.setPlaceholder')} />
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setSetModal(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveSet} disabled={busy}>{busy ? t('tp.saving') : t('tp.setCount')}</Button>
          </div>
        </Modal>
      )}

      {/* Issue to counter */}
      {issueModal && (
        <Modal isOpen title={`${t('tp.issueToCounter')} — ${issueModal.name}`} onClose={() => setIssueModal(null)}>
          <div className="mb-3 text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            {t('tp.store')}: <span className="font-extrabold">{btlMl(issueModal, storeOf(issueModal))} btl</span>
          </div>
          <label className="block text-xs font-semibold text-gray-700 mb-1">{t('tp.quantity')} (btl)</label>
          <Input type="number" min="0" max={storeOf(issueModal)} step="0.5" value={issueQty} onChange={e => setIssueQty(e.target.value)} autoFocus />
          <div className="mt-2 flex items-start gap-2 text-[11px] text-gray-500 bg-sky-50 border border-sky-100 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-sky-400" />
            <span>{t('tp.issueHint')}</span>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setIssueModal(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveIssue} disabled={busy || !(parseFloat(issueQty) > 0) || parseFloat(issueQty) > storeOf(issueModal)}>{busy ? t('tp.saving') : t('tp.issue')}</Button>
          </div>
        </Modal>
      )}

      {/* Re-tag TP → NTP — wrong-TP-entry correction */}
      {ntpModal && (
        <Modal isOpen title={`${t('tp.ntpTitle')} — ${ntpModal.name}`} onClose={() => setNtpModal(null)}>
          <div className="mb-3 text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            {t('tp.ntpAvailable')}: <span className="font-extrabold">{btlMl(ntpModal, tpOf(ntpModal))} btl</span>
          </div>
          <BottleStockInput
            bottleSizeMl={sizeOf(ntpModal)}
            full={ntpForm.stock_full} openMl={ntpForm.stock_open_ml}
            onChange={v => setNtpForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
            label={t('tp.quantity')}
          />
          <div className="mt-3">
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t('tp.notes')}</label>
            <Input value={ntpForm.notes} onChange={e => setNtpForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('tp.ntpNotesPlaceholder')} />
          </div>
          <div className="mt-2 flex items-start gap-2 text-[11px] text-gray-500 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-rose-400" />
            <span>{t('tp.ntpHint')}</span>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setNtpModal(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveNtp} disabled={busy || !(joinBottleStock(ntpForm.stock_full, ntpForm.stock_open_ml, ntpModal.bottle_size_ml) > 0)}>{busy ? t('tp.saving') : t('tp.actToNtp')}</Button>
          </div>
        </Modal>
      )}

      {/* Movement history */}
      {historyItem && (
        <Modal isOpen size="3xl" title={`${t('tp.history')} — ${historyItem.name}`} onClose={() => setHistoryItem(null)}>
          {history.length === 0 ? (
            <div className="text-center text-gray-400 text-sm py-8">{t('tp.noMovements')}</div>
          ) : (
            <div className="max-h-[7] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50">
                  <tr className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
                    <th className="text-left px-3 py-2">{t('tp.date')}</th>
                    <th className="text-left px-3 py-2">{t('tp.type')}</th>
                    <th className="text-right px-3 py-2">{t('tp.quantity')}</th>
                    <th className="text-left px-3 py-2">{t('tp.notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map(m => {
                    const [label, cls] = badgeFor(m.reason || m.movement_type)
                    return (
                      <tr key={m.id} className="border-b border-gray-100">
                        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{m.created_at}</td>
                        <td className="px-3 py-2">
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${cls}`}>{label}</span>
                        </td>
                        <td className={`px-3 py-2 text-right font-semibold tabular-nums ${m.movement_type === 'in' ? 'text-emerald-600' : m.movement_type === 'out' ? 'text-rose-600' : 'text-gray-600'}`}>
                          {m.movement_type === 'out' ? '−' : '+'}{fmtBtlMl(historyItem, m.quantity)}
                        </td>
                        <td className="px-3 py-2 text-gray-500 truncate max-w-[480px]">{m.notes || '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}

      {/* Sell-order change — confirm before writing the ledger marker */}
      <ConfirmDialog
        isOpen={!!flipConfirm}
        onClose={() => setFlipConfirm(null)}
        onConfirm={() => { const c = flipConfirm; setFlipConfirm(null); flipPriority(c.item) }}
        title={t('tp.flipTitle')}
        message={flipConfirm ? `${flipConfirm.item.name} — ${flipConfirm.next === 'ntp' ? t('tp.sellNtpFirst') : t('tp.sellTpFirst')}` : ''}
        confirmLabel={t('tp.flipBtn')}
        confirmVariant="blue"
      />

      {/* Load Counter / Load Godown — same checklist modal as Bar Stock */}
      <StockPullModal mode={pullMode || 'counter'} isOpen={!!pullMode} onClose={() => setPullMode(null)}
        items={items} user={user} dn={dn} currency={currency} onChanged={load}
        pools={pools} hideNtp={hideNonTp} channel="tp" />
    </div>
  )
}
