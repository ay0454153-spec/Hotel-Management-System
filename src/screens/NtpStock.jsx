import React, { useState, useEffect, useRef, useCallback } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { Wine, Plus, Minus, ArrowRight, History, RefreshCw, Search, AlertTriangle, Info, Repeat, PenLine, ClipboardList, Package } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { BottleStockInput, joinBottleStock } from '../components/BottleStockInput'
import { fmtBtlMl } from '../utils/stockFmt'
import { StockPullModal } from '../components/stock/StockPullModal'

// Labeled action pill — text + icon so operators don't have to guess
// what a bare symbol does (title stays as a hover fallback).
const ActBtn = ({ icon: Icon, label, tone, onClick, disabled, title }) => (
  <button
    onClick={onClick} disabled={disabled} title={title || label}
    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-extrabold border transition-colors disabled:opacity-40 ${tone}`}
  >
    <Icon className="w-3.5 h-3.5" />{label}
  </button>
)

// Reason badges — same vocabulary as BarStock's movement log so a row read
// here matches the same row read there.
const REASON_BADGES = {
  manual_ntp_in: ['Manual add · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  manual_ntp_out: ['Manual remove · NTP', 'bg-amber-50 text-amber-700 border-amber-200'],
  opening_stock_ntp: ['Opening stock · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  stock_set_ntp: ['Stock set · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  manual_tp_in: ['Manual add · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  opening_stock: ['Opening stock · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  manual_in: ['Manual add', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  transfer_out: ['Transfer out', 'bg-rose-50 text-rose-700 border-rose-200'],
  transfer_in: ['Transfer return', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  pool_tp_first: ['Sell order → TP first', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
  pool_ntp_first: ['Sell order → NTP first', 'bg-rose-50 text-rose-700 border-rose-200'],
  issue_to_counter: ['Issued to counter', 'bg-sky-50 text-sky-700 border-sky-200'],
  mark_ntp: ['Marked · NTP', 'bg-rose-50 text-rose-700 border-rose-200'],
  mark_tp: ['Marked · TP', 'bg-indigo-50 text-indigo-700 border-indigo-200'],
}
const badgeFor = (reason) => REASON_BADGES[reason] || [reason || '—', 'bg-gray-100 text-gray-600 border-gray-200']

export function NtpStock() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  // Screen is hidden entirely when the owner enables hide_non_tp — pool
  // mechanics must not leak in that mode (same gate as the sidebar).
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const screenOff = useSettingsStore(s => s.getSetting('screen_ntp_stock')) === 'false'
  const currency = useSettingsStore(s => s.currency())

  const [items, setItems] = useState([])        // liquor items (stockable only)
  const [pools, setPools] = useState({})        // itemId → {physical, tp, non_tp, priority}
  const [poolDefault, setPoolDefault] = useState('ntp')
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  // Default ON — opening an NTP screen means the operator cares about
  // rows that hold NTP stock; the toggle reveals the full catalogue.
  const [onlyWithNtp, setOnlyWithNtp] = useState(true)
  // Sold & closing audit columns — hidden until the operator asks; the
  // default grid stays the compact pool view.
  const [showSold, setShowSold] = useState(false)
  const [soldMap, setSoldMap] = useState({})       // itemId → ml billed today
  // Load Counter / Load Godown — same StockPullModal Bar Stock opens.
  const [pullMode, setPullMode] = useState(null)  // 'counter' | 'godown'

  const [addOpen, setAddOpen] = useState(false)
  const [addForm, setAddForm] = useState({ itemId: '', stock_full: '', stock_open_ml: '', notes: '' })
  const [setModal, setSetModal] = useState(null)
  const [setForm, setSetForm] = useState({ stock_full: '', stock_open_ml: '', notes: '' })
  const [outModal, setOutModal] = useState(null)
  const [outForm, setOutForm] = useState({ stock_full: '', stock_open_ml: '', notes: '' })
  const [issueModal, setIssueModal] = useState(null)
  const [issueQty, setIssueQty] = useState('')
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
        window.api.inventory.getStockPools ? window.api.inventory.getStockPools() : Promise.resolve([]),
        window.api.settings?.get ? window.api.settings.get('pool_default_priority').catch(() => null) : Promise.resolve(null),
        window.api.inventory.soldToday ? window.api.inventory.soldToday().catch(() => ({})) : Promise.resolve({}),
      ])
      const poolMap = {}
      ;(Array.isArray(poolList) ? poolList : []).forEach(p => { poolMap[p.inventory_item_id] = p })
      setPools(poolMap)
      // Brand shells hold no stock — only stockable sub-brand rows.
      setItems((Array.isArray(inv) ? inv : []).filter(i => !Number(i.is_parent_brand)))
      if (poolDef != null) setPoolDefault(poolDef === 'tp' ? 'tp' : 'ntp')
      setSoldMap(sold && typeof sold === 'object' ? sold : {})
    } catch (e) {
      toast.error(e.message || t('ntp.loadFailed'))
    } finally {
      refreshInFlightRef.current = false
      setLoading(false)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Gates run before any pool data is fetched — hidden mode must not
    // even load the NTP replay into renderer memory.
    if (hideNonTp || screenOff) { setLoading(false); return }
    load()
    const onMenuChanged = () => load()
    window.addEventListener('menu-changed', onMenuChanged)
    return () => window.removeEventListener('menu-changed', onMenuChanged)
  }, [load, hideNonTp, screenOff])

  // Sales/issues/tags broadcast service-changed — reload on the debounced
  // push, but only while the NTP view is actually visible.
  useServiceChanged(() => { if (!hideNonTp && !screenOff) load() })

  // ── Derived rows — NTP view only. Pool data still loads (priority +
  // non_tp come from the same replay) but no TP figure is rendered here.
  const ntpOf = (item) => Number(pools[item.id]?.non_tp) || 0
  const priorityOf = (item) => pools[item.id]?.priority || poolDefault
  const storeOf = (item) => Number(item.store_stock) || 0
  const counterOf = (item) => Number(item.counter_stock) || 0
  const totalOf = (item) => storeOf(item) + counterOf(item)   // closing = physical on hand
  const soldOf = (item) => { const sz = Number(item.bottle_size_ml) || 0; return sz > 0 ? (Number(soldMap[item.id]) || 0) / sz : 0 }
  const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')
  // Pull-list badges — same par logic Bar Stock shows on the buttons.
  const belowParCount = items.filter(i => (Number(i.counter_par) || 0) > 0 && Number(i.counter_stock) < Number(i.counter_par)).length
  const belowStoreParCount = items.filter(i => (Number(i.store_par) || 0) > 0 && Number(i.store_stock) < Number(i.store_par)).length

  // "4 + 280ml" — shared stockFmt, never a decimal.
  const btlMl = fmtBtlMl

  const q = search.trim().toLowerCase()
  const rows = items.filter(i => {
    if (q && !`${i.name} ${i.display_name || ''} ${i.category || ''}`.toLowerCase().includes(q)) return false
    if (onlyWithNtp && ntpOf(i) <= 0) return false
    return true
  }).sort((a, b) => {
    // Negative NTP first — those rows need attention; then counter order, then name.
    const neg = (ntpOf(b) < 0 ? 1 : 0) - (ntpOf(a) < 0 ? 1 : 0)
    if (neg) return neg
    const cs = (x) => (x.counter_sort == null || x.counter_sort === 0) ? Number.MAX_SAFE_INTEGER : x.counter_sort
    if (cs(a) !== cs(b)) return cs(a) - cs(b)
    return (a.name || '').localeCompare(b.name || '')
  })

  const totalNtp = items.reduce((s, i) => s + ntpOf(i), 0)
  const withNtp = items.filter(i => ntpOf(i) > 0).length
  const negativeCount = items.filter(i => ntpOf(i) < 0).length

  // ── House-wide sell order ─────────────────────────────────────
  const setHousePriority = async (mode) => {
    if (mode === poolDefault) return
    setBusy(true)
    try {
      const r = await window.api.settings.set('pool_default_priority', mode)
      if (r && r.success === false) { toast.error(r.error || t('ntp.failed')); return }
      setPoolDefault(mode)
      await useSettingsStore.getState().loadSettings()
      toast.success(mode === 'ntp' ? t('ntp.sellNtpFirst') : t('ntp.sellTpFirst'))
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { setBusy(false) }
  }

  // ── Per-brand sell order ──────────────────────────────────────
  const flipPriority = async (item) => {
    const next = priorityOf(item) === 'ntp' ? 'tp' : 'ntp'
    setBusy(true)
    try {
      const r = await window.api.inventory.setPoolPriority(item.id, next, user?.id)
      if (!r || r.success === false) { toast.error(r?.error || t('ntp.failed')); return }
      toast.success(next === 'ntp' ? t('ntp.sellNtpFirst') : t('ntp.sellTpFirst'))
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { setBusy(false) }
  }

  // ── Add NTP stock ─────────────────────────────────────────────
  // 'in' without a purchase reference_type lands in the exempt (NTP) pool —
  // the excise replay never sees it as TP. reason='manual_ntp_in' labels it.
  const openAdd = (item) => {
    setAddForm({ itemId: item ? String(item.id) : '', stock_full: '', stock_open_ml: '', notes: '' })
    setAddOpen(true)
  }
  const saveAdd = async () => {
    if (busyRef.current) return
    const item = items.find(i => String(i.id) === String(addForm.itemId))
    if (!item) { toast.error(t('ntp.pickBrand')); return }
    const qty = joinBottleStock(addForm.stock_full, addForm.stock_open_ml, item.bottle_size_ml)
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await window.api.inventory.adjust({
        inventory_item_id: item.id,
        movement_type: 'in',
        quantity: qty,
        reason: 'manual_ntp_in',
        notes: addForm.notes || 'NTP stock added — NTP Stock screen',
        created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('ntp.failed')); return }
      toast.success(t('ntp.stockAdded'))
      setAddOpen(false)
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Set exact NTP count ───────────────────────────────────────
  // 'adjustment' + stock_set_ntp marks the entered figure as the exempt
  // pool total; explicit store/counter keep physical columns untouched
  // (mirrors BarStock's NTP-view set semantics).
  const saveSet = async () => {
    if (!setModal || busyRef.current) return
    const qty = joinBottleStock(setForm.stock_full, setForm.stock_open_ml, setModal.bottle_size_ml)
    if (!Number.isFinite(qty) || qty < 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await window.api.inventory.adjust({
        inventory_item_id: setModal.id,
        movement_type: 'adjustment',
        quantity: qty,
        reason: 'stock_set_ntp',
        store_stock: storeOf(setModal),
        counter_stock: counterOf(setModal),
        notes: setForm.notes || 'NTP count set — NTP Stock screen',
        created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('ntp.failed')); return }
      toast.success(t('ntp.stockSet'))
      setSetModal(null)
      setSetForm({ stock_full: '', stock_open_ml: '', notes: '' })
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Remove stock (wastage/adjustment out) ─────────────────────
  // 'out' drains the NTP pool first in the replay — matches operator intent
  // when removing direct stock from this screen.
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
        reason: 'manual_ntp_out',
        notes: outForm.notes || 'NTP stock removed — NTP Stock screen',
        created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('ntp.failed')); return }
      toast.success(t('ntp.stockRemoved'))
      setOutModal(null)
      setOutForm({ stock_full: '', stock_open_ml: '', notes: '' })
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── Issue to counter ──────────────────────────────────────────
  // Counter stock is pool-agnostic — this moves physical bottles store→counter;
  // the TP/NTP split is decided at sale time by pool priority.
  const saveIssue = async () => {
    if (!issueModal || busyRef.current) return
    const qty = parseFloat(issueQty)
    if (!qty || qty <= 0) { toast.error(t('bstock.enterValidQty')); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await window.api.inventory.issueToCounter({
        inventory_item_id: issueModal.id, quantity: qty,
        notes: 'Issued from NTP Stock screen', created_by: user?.id,
      })
      if (!r || r.success === false) { toast.error(r?.error || t('ntp.failed')); return }
      toast.success(t('bstock.issuedToCounter'))
      setIssueModal(null); setIssueQty('')
      window.dispatchEvent(new Event('menu-changed'))
      load()
    } catch (e) { toast.error(e.message) }
    finally { busyRef.current = false; setBusy(false) }
  }

  // ── History ───────────────────────────────────────────────────
  const openHistory = async (item) => {
    setHistoryItem(item); setHistory([])
    try {
      const rows = await window.api.inventory.getMovements(item.id, 100)
      setHistory(Array.isArray(rows) ? rows : [])
    } catch (e) { toast.error(e.message) }
  }

  // ── Gates ─────────────────────────────────────────────────────
  if (hideNonTp) return (
    <div className="flex-1 flex flex-col">
      <TopBar title={t('nav.ntpStock')} />
      <EmptyState icon={Wine} title={t('ntp.hiddenByMode')} description={t('ntp.hiddenByModeSub')} />
    </div>
  )
  if (screenOff) return (
    <div className="flex-1 flex flex-col">
      <TopBar title={t('nav.ntpStock')} />
      <EmptyState icon={Wine} title={t('ntp.screenOff')} description={t('ntp.screenOffSub')} />
    </div>
  )

  const sizeOf = (item) => Number(item.bottle_size_ml) || 750

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <TopBar
        title={t('nav.ntpStock')}
        subtitle={t('ntp.subtitle')}
        actions={
          <>
            {/* House-wide sell order — the TP/NTP selling switch */}
            <span className="text-xs font-bold text-gray-500">{t('ntp.sellOrder')}:</span>
            <div className="flex items-center rounded-lg border border-gray-200 overflow-hidden text-xs font-bold">
              <button
                onClick={() => setHousePriority('ntp')} disabled={busy}
                className={`px-3 py-1.5 transition-colors ${poolDefault === 'ntp' ? 'bg-rose-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
              >{t('ntp.ntpFirst')}</button>
              <button
                onClick={() => setHousePriority('tp')} disabled={busy}
                className={`px-3 py-1.5 transition-colors ${poolDefault === 'tp' ? 'bg-indigo-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
              >{t('ntp.tpFirst')}</button>
            </div>
            <Button size="sm" icon={ClipboardList} onClick={() => setPullMode('counter')}
              title="Morning check — counter bottles below par; editable pull list, prints A4 / 80mm">Load Counter{belowParCount > 0 ? ` · ${belowParCount}` : ''}</Button>
            <Button variant="blue" size="sm" icon={Package} onClick={() => setPullMode('godown')}
              title="Godown = store stock — purchase list for items below store par; editable par + need, cases computed, prints A4 / 80mm">Load Godown{belowStoreParCount > 0 ? ` · ${belowStoreParCount}` : ''}</Button>
            <Button size="sm" icon={Plus} onClick={() => openAdd(null)}>{t('ntp.addStock')}</Button>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load} disabled={loading}>{t('common.refresh')}</Button>
          </>
        }
      />

      {/* Summary strip */}
      <div className="px-3 sm:px-6 pt-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-rose-600">{t('ntp.totalNtp')}</div>
            <div className="text-2xl font-extrabold text-rose-800 tabular-nums">{totalNtp.toFixed(2)} <span className="text-sm font-bold">{t('ntp.btl')}</span></div>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">{t('ntp.brandsWithNtp')}</div>
            <div className="text-2xl font-extrabold text-gray-800 tabular-nums">{withNtp} <span className="text-sm font-bold text-gray-400">/ {items.length}</span></div>
          </div>
          <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">{t('ntp.sellOrder')}</div>
            <div className={`text-2xl font-extrabold ${poolDefault === 'ntp' ? 'text-rose-700' : 'text-indigo-700'}`}>
              {poolDefault === 'ntp' ? t('ntp.ntpFirst') : t('ntp.tpFirst')}
            </div>
          </div>
        </div>
      </div>

      {/* Negative-stock warning */}
      {negativeCount > 0 && (
        <div className="mx-6 mt-3 flex items-center gap-2 bg-amber-50 border border-amber-300 text-amber-800 text-xs font-bold rounded-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          {negativeCount} {t('ntp.negativeWarn')}
        </div>
      )}

      {/* Filter bar */}
      <div className="px-3 sm:px-6 py-3 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
            placeholder={t('ntp.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={onlyWithNtp} onChange={e => setOnlyWithNtp(e.target.checked)} className="w-4 h-4 accent-rose-500" />
          {t('ntp.onlyWithStock')}
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-600 cursor-pointer select-none">
          <input type="checkbox" checked={showSold} onChange={e => setShowSold(e.target.checked)} className="w-4 h-4 accent-rose-500" />
          {t('ntp.showSold')}
        </label>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto px-3 sm:px-6 pb-6">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-gray-400 text-sm">{t('common.loading')}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Wine} title={t('ntp.empty')} description={t('ntp.emptySub')}
            action={() => openAdd(null)} actionLabel={t('ntp.addStock')} actionIcon={Plus} />
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 border-b border-gray-200 z-10">
                <tr className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
                  <th className="text-left px-4 py-2.5">{t('ntp.brand')}</th>
                  <th className="text-left px-4 py-2.5">{t('inventory.category')}</th>
                  <th className="text-right px-4 py-2.5 text-rose-600">{t('ntp.ntpStock')} (btl)</th>
                  <th className="text-right px-4 py-2.5">{t('ntp.store')} (btl)</th>
                  <th className="text-right px-4 py-2.5">{t('ntp.counter')} (btl)</th>
                  {showSold && <th className="text-right px-4 py-2.5">{t('ntp.soldToday')}</th>}
                  {showSold && <th className="text-right px-4 py-2.5">{t('ntp.closing')} (btl)</th>}
                  <th className="text-center px-4 py-2.5">{t('ntp.sellOrder')}</th>
                  <th className="text-left px-4 py-2.5">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(item => {
                  const ntp = ntpOf(item), pri = priorityOf(item)
                  const neg = ntp < 0
                  return (
                    <tr key={item.id} className={`border-b border-gray-100 transition-colors ${neg ? 'bg-red-50/60 hover:bg-red-50' : 'hover:bg-rose-50/30'}`}>
                      <td className="px-4 py-2.5">
                        <div className="text-[15px] font-extrabold text-gray-900" title={item.name}>{item.name}</div>
                        {item.display_name && item.display_name !== item.name && (
                          <div className="text-[11px] text-gray-400">{item.display_name}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-gray-500">{item.category || '—'}</td>
                      <td className={`px-4 py-2.5 text-right font-extrabold tabular-nums ${neg ? 'text-red-600' : ntp > 0 ? 'text-rose-700' : 'text-gray-300'}`}>
                        {neg && <AlertTriangle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />}
                        {btlMl(item, ntp)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-gray-700 tabular-nums">{btlMl(item, storeOf(item))}</td>
                      <td className="px-4 py-2.5 text-right text-gray-500 tabular-nums">{btlMl(item, counterOf(item))}</td>
                      {showSold && <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-amber-600">{soldOf(item) > 0 ? btlMl(item, soldOf(item)) : '—'}</td>}
                      {showSold && <td className="px-4 py-2.5 text-right tabular-nums font-bold text-gray-800">{btlMl(item, totalOf(item))}</td>}
                      <td className="px-4 py-2.5 text-center">
                        <button
                          onClick={() => setFlipConfirm({ item, next: pri === 'ntp' ? 'tp' : 'ntp' })} disabled={busy}
                          title={t('ntp.flipHint')}
                          className={`inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-full border transition-colors ${
                            pri === 'ntp'
                              ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                          }`}
                        >
                          <Repeat className="w-3 h-3" />
                          {pri === 'ntp' ? t('ntp.ntpFirst') : t('ntp.tpFirst')}
                        </button>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1 flex-wrap">
                          <ActBtn icon={Plus} label={t('ntp.actAdd')} tone="bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                            title={t('ntp.addStock')} onClick={() => openAdd(item)} disabled={busy} />
                          <ActBtn icon={Minus} label={t('ntp.actOut')} tone="bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                            title={t('ntp.removeStock')} onClick={() => { setOutModal(item); setOutForm({ stock_full: '', stock_open_ml: '', notes: '' }) }} disabled={busy} />
                          <ActBtn icon={PenLine} label={t('ntp.actSet')} tone="bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100"
                            title={t('ntp.setCountHint')} onClick={() => { setSetModal(item); setSetForm({ stock_full: '', stock_open_ml: '', notes: '' }) }} disabled={busy} />
                          <ActBtn icon={ArrowRight} label={t('ntp.actIssue')} tone="bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100"
                            title={t('ntp.issueToCounter')} onClick={() => { setIssueModal(item); setIssueQty('') }} disabled={busy} />
                          <ActBtn icon={History} label={t('ntp.actLog')} tone="bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100"
                            title={t('ntp.history')} onClick={() => openHistory(item)} />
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

      {/* Add NTP stock — brand picker + bottle entry */}
      {addOpen && (
        <Modal isOpen title={t('ntp.addStock')} onClose={() => setAddOpen(false)}>
          <Select label={t('ntp.brand')} value={addForm.itemId} onChange={e => setAddForm(f => ({ ...f, itemId: e.target.value }))}>
            <option value="">{t('ntp.pickBrand')}</option>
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
                  label={t('ntp.quantity')}
                />
              </div>
            ) : null
          })()}
          <div className="mt-3">
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t('ntp.notes')}</label>
            <Input value={addForm.notes} onChange={e => setAddForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('ntp.notesPlaceholder')} />
          </div>
          <div className="mt-2 flex items-start gap-2 text-[11px] text-gray-500 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-rose-400" />
            <span>{t('ntp.addHint')}</span>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setAddOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={saveAdd} disabled={busy || !addForm.itemId}>{busy ? t('ntp.saving') : t('ntp.addStock')}</Button>
          </div>
        </Modal>
      )}

      {/* Remove stock */}
      {outModal && (
        <Modal isOpen title={`${t('ntp.removeStock')} — ${outModal.name}`} onClose={() => setOutModal(null)}>
          <BottleStockInput
            bottleSizeMl={sizeOf(outModal)}
            full={outForm.stock_full} openMl={outForm.stock_open_ml}
            onChange={v => setOutForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
            label={t('ntp.quantity')}
          />
          <div className="mt-3">
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t('ntp.notes')}</label>
            <Input value={outForm.notes} onChange={e => setOutForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('ntp.outPlaceholder')} />
          </div>
          <div className="mt-2 text-[11px] text-gray-400">{t('ntp.outCounterNote')}</div>
          {/* Sell-order caveat — a plain 'out' follows the brand's pool
              priority, so on TP-first brands this removal reduces TP
              stock, not NTP. Set is the way to correct NTP directly. */}
          {priorityOf(outModal) === 'tp' && (
            <div className="mt-2 flex items-start gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-amber-500" />
              <span>{t('ntp.outTpWarn')}</span>
            </div>
          )}
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setOutModal(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={saveOut} disabled={busy}>{busy ? t('ntp.saving') : t('ntp.removeStock')}</Button>
          </div>
        </Modal>
      )}

      {/* Set exact NTP count */}
      {setModal && (
        <Modal isOpen title={`${t('ntp.setCount')} — ${setModal.name}`} onClose={() => setSetModal(null)}>
          <div className="mb-3 text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            {t('ntp.currentNtp')}: <span className="font-extrabold text-rose-700">{btlMl(setModal, ntpOf(setModal))} btl</span>
          </div>
          <BottleStockInput
            bottleSizeMl={sizeOf(setModal)}
            full={setForm.stock_full} openMl={setForm.stock_open_ml}
            onChange={v => setSetForm(f => ({ ...f, stock_full: v.full, stock_open_ml: v.openMl }))}
            label={t('ntp.exactCount')}
          />
          <div className="mt-3">
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t('ntp.notes')}</label>
            <Input value={setForm.notes} onChange={e => setSetForm(f => ({ ...f, notes: e.target.value }))} placeholder={t('ntp.setPlaceholder')} />
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setSetModal(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveSet} disabled={busy}>{busy ? t('ntp.saving') : t('ntp.setCount')}</Button>
          </div>
        </Modal>
      )}

      {/* Issue to counter */}
      {issueModal && (
        <Modal isOpen title={`${t('ntp.issueToCounter')} — ${issueModal.name}`} onClose={() => setIssueModal(null)}>
          <div className="mb-3 text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            {t('ntp.store')}: <span className="font-extrabold">{btlMl(issueModal, storeOf(issueModal))} btl</span>
          </div>
          <label className="block text-xs font-semibold text-gray-700 mb-1">{t('ntp.quantity')} (btl)</label>
          <Input type="number" min="0" max={storeOf(issueModal)} step="0.5" value={issueQty} onChange={e => setIssueQty(e.target.value)} autoFocus />
          <div className="mt-2 flex items-start gap-2 text-[11px] text-gray-500 bg-sky-50 border border-sky-100 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-sky-400" />
            <span>{t('ntp.issueHint')}</span>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="secondary" onClick={() => setIssueModal(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveIssue} disabled={busy || !(parseFloat(issueQty) > 0) || parseFloat(issueQty) > storeOf(issueModal)}>{busy ? t('ntp.saving') : t('ntp.issue')}</Button>
          </div>
        </Modal>
      )}

      {/* Movement history */}
      {historyItem && (
        <Modal isOpen size="3xl" title={`${t('ntp.history')} — ${historyItem.name}`} onClose={() => setHistoryItem(null)}>
          {history.length === 0 ? (
            <div className="text-center text-gray-400 text-sm py-8">{t('ntp.noMovements')}</div>
          ) : (
            <div className="max-h-[7] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50">
                  <tr className="text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
                    <th className="text-left px-3 py-2">{t('ntp.date')}</th>
                    <th className="text-left px-3 py-2">{t('ntp.type')}</th>
                    <th className="text-right px-3 py-2">{t('ntp.quantity')}</th>
                    <th className="text-left px-3 py-2">{t('ntp.notes')}</th>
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
        title={t('ntp.flipTitle')}
        message={flipConfirm ? `${flipConfirm.item.name} — ${flipConfirm.next === 'ntp' ? t('ntp.sellNtpFirst') : t('ntp.sellTpFirst')}` : ''}
        confirmLabel={t('ntp.flipBtn')}
        confirmVariant="blue"
      />

      {/* Load Counter / Load Godown — same checklist modal as Bar Stock */}
      <StockPullModal mode={pullMode || 'counter'} isOpen={!!pullMode} onClose={() => setPullMode(null)}
        items={items} user={user} dn={dn} currency={currency} onChanged={load}
        pools={pools} hideNtp={hideNonTp} channel="ntp" />
    </div>
  )
}
