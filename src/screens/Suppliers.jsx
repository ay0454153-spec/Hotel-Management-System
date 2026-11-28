import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useNavigate } from 'react-router-dom'
import { Truck, Plus, Search, Pencil, Trash2, X, ShoppingCart, Link2, AlertTriangle, IndianRupee, Receipt, Ban, Undo2, History, Merge, ChevronDown, ChevronUp } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { StatusBadge } from '../components/shared/Badge'
import { Modal, ConfirmDialog } from '../components/Modal'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { SupplierFormModal } from '../components/purchases/SupplierFormModal'
import { StockPullModal } from '../components/stock/StockPullModal'
import { format } from 'date-fns'

// Expandable supplier-bill lines — receipt style, same as the khata view.
// detail = { loading?, data? (purchase + items), error? }
function PoLines({ detail, money }) {
  if (!detail || detail.loading) return <div className="py-3 text-center text-xs text-gray-400">Loading bill…</div>
  if (detail.error) return <div className="py-3 text-center text-xs text-red-400">{detail.error}</div>
  const po = detail.data
  const items = po?.items || []
  if (!items.length) return <div className="py-3 text-center text-xs text-gray-400">No lines on this bill</div>
  return (
    <div className="bg-white border border-dashed border-gray-300 rounded-lg px-3.5 py-2">
      <div className="divide-y divide-dashed divide-gray-200">
        {items.map(it => (
          <div key={it.id} className="flex justify-between gap-3 py-1 text-xs">
            <span className="text-gray-800 min-w-0 truncate">
              {it.item_name} <span className="text-gray-400">× {it.quantity}{Number(it.qty_cases) > 0 ? ` · ${it.qty_cases} cs` : ''}</span>
            </span>
            <span className="text-gray-600 whitespace-nowrap">
              <span className="text-gray-400 mr-2">@ {money(it.rate)}</span>{money(Number(it.total_amount) || (Number(it.quantity) * Number(it.rate)))}
            </span>
          </div>
        ))}
      </div>
      <div className="border-t border-dashed border-gray-300 mt-1 pt-1.5 flex justify-between font-extrabold text-gray-900 text-xs">
        <span>TOTAL</span><span>{money(po.total_amount)}</span>
      </div>
    </div>
  )
}

// SUPPLIERS — dedicated vendor screen (replaces the cramped list modal).
// Left: searchable supplier list + unlinked-brands tray. Right: the selected
// vendor's card — identity + licences, spend KPIs, the brands they supply
// (link/unlink inline) and their recent bills. All data is client-side over
// existing IPC: getSuppliers / inventory.getAll / purchases.getAll/lastRates.
export function Suppliers() {
  const toast = useToast()
  const t = useT()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())

  const [suppliers, setSuppliers] = useState([])
  const [inventoryItems, setInventoryItems] = useState([])
  const [purchases, setPurchases] = useState([])
  const [lastRates, setLastRates] = useState({})
  const [sold, setSold] = useState({})            // purchases:soldSince — { iid: {bottles,lastBuy} }
  const [poOpen, setPoOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState(null)   // supplier id | 'unlinked'
  const [query, setQuery] = useState('')
  const [brandFilter, setBrandFilter] = useState('')
  const [cardView, setCardView] = useState('brands')   // 'brands' | 'bills' — segmented toggle in the card header
  const [openPo, setOpenPo] = useState(null)           // expanded bill id in Bills view
  const [poDetail, setPoDetail] = useState({})         // bill id -> { loading, data, error }
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkQuery, setLinkQuery] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editSupplier, setEditSupplier] = useState(null)
  const [confirmDel, setConfirmDel] = useState(null)   // supplier pending delete
  const [mergeOpen, setMergeOpen] = useState(null)     // supplier being merged away
  const [mergeTarget, setMergeTarget] = useState('')   // keeper supplier id
  const [mergeBusy, setMergeBusy] = useState(false)
  // Dues & payments ledger (v100)
  const [supDues, setSupDues] = useState([])
  const [supPayments, setSupPayments] = useState([])
  const today = format(new Date(), 'yyyy-MM-dd')
  const [payOpen, setPayOpen] = useState(false)
  const [payForm, setPayForm] = useState({ amount: '', method: 'cash', paidTo: '', txnRef: '', notes: '', paidAt: today })
  const [payBusy, setPayBusy] = useState(false)
  const [dueOpen, setDueOpen] = useState(false)
  const [dueForm, setDueForm] = useState({ amount: '', dueDate: '', notes: '' })
  const [dueBusy, setDueBusy] = useState(false)
  const [voidReceipt, setVoidReceipt] = useState(null)  // receipt pending void
  const [cancelDueId, setCancelDueId] = useState(null)  // due pending cancel

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, inv, p, lr, so, du, pm] = await Promise.all([
        window.api.purchases.getSuppliers(),
        window.api.inventory.getAll(),
        window.api.purchases.getAll(),
        window.api.purchases.lastRates(),
        window.api.purchases.soldSince(),
        window.api.purchases.listSupplierDues?.(),
        window.api.purchases.listSupplierPayments?.(),
      ])
      // Gated reads return { success:false, ... } on deny — truthy objects,
      // so || [] is NOT a guard; Array.isArray is.
      const denied = [s, inv, p, lr, so, du, pm].find(r => r && r.success === false)
      if (denied) toast.error(denied.error || 'Insufficient permission for this action')
      setSuppliers(Array.isArray(s) ? s : [])
      setInventoryItems((Array.isArray(inv) ? inv : []).filter(i => !i.is_parent_brand))
      setPurchases(Array.isArray(p) ? p : [])
      setLastRates(lr && lr.success !== false ? lr : {})
      setSold(so && so.success !== false ? so : {})
      setSupDues(Array.isArray(du) ? du : [])
      setSupPayments(Array.isArray(pm) ? pm : [])
    } catch (e) {
      toast.error(e?.message || 'Failed to load suppliers')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [])

  // Supplier + purchase writes broadcast service-changed — edits on another
  // screen/PC refresh this list instantly.
  useServiceChanged(load)

  // Default selection — first supplier once data lands.
  useEffect(() => {
    if (!selectedId && suppliers.length) setSelectedId(suppliers[0].id)
  }, [suppliers, selectedId])

  const money = (n) => `${currency}${Math.round(Number(n) || 0).toLocaleString('en-IN')}`
  const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')

  // Tap a bill row in the Bills view → expand its items; loads once, cached.
  const togglePo = async (p) => {
    const next = openPo === p.id ? null : p.id
    setOpenPo(next)
    if (next && !poDetail[next]?.data && !poDetail[next]?.loading) {
      setPoDetail(d => ({ ...d, [next]: { loading: true } }))
      try {
        const data = await window.api.purchases.getById(next)
        setPoDetail(d => ({ ...d, [next]: { loading: false, data } }))
      } catch (e) {
        setPoDetail(d => ({ ...d, [next]: { loading: false, error: 'Could not load this bill' } }))
      }
    }
  }

  // Brand/bill maps memoized once per load — the left list renders a row per
  // supplier, so per-row rescans would be O(suppliers × items) every render.
  const brandsBySupplier = useMemo(() => {
    const m = {}
    for (const i of inventoryItems) {
      if (!i.preferred_supplier_id) continue
      const k = Number(i.preferred_supplier_id)
      ;(m[k] ||= []).push({ ...i, lastRate: lastRates[i.id] || null })
    }
    return m
  }, [inventoryItems, lastRates])
  const supplierBrands = (sid) => brandsBySupplier[Number(sid)] || []

  const statsBySupplier = useMemo(() => {
    const m = {}
    for (const p of purchases) {
      if (p.status === 'cancelled' || !p.supplier_id) continue
      const s = (m[Number(p.supplier_id)] ||= { bills: 0, spent: 0, due: 0, last: '' })
      s.bills += 1
      s.spent += Number(p.total_amount) || 0
      s.due += Math.max(0, (Number(p.total_amount) || 0) - (Number(p.paid_amount) || 0))
      if (String(p.invoice_date || '') > s.last) s.last = String(p.invoice_date)
    }
    // Manual dues — open balance counts toward outstanding.
    for (const d of supDues) {
      if (d.status !== 'open' || !d.supplier_id) continue
      const s = (m[Number(d.supplier_id)] ||= { bills: 0, spent: 0, due: 0, last: '' })
      s.due += Math.max(0, (Number(d.amount) || 0) - (Number(d.paid_amount) || 0))
    }
    // Live unallocated payment chunks are advance credit — reduces outstanding.
    for (const p of supPayments) {
      if (p.voided || p.purchase_id || p.due_id || !p.supplier_id) continue
      const s = (m[Number(p.supplier_id)] ||= { bills: 0, spent: 0, due: 0, last: '' })
      s.due -= Number(p.amount) || 0
    }
    return m
  }, [purchases, supDues, supPayments])
  const stats = (sid) => statsBySupplier[Number(sid)] || { bills: 0, spent: 0, due: 0, last: '' }

  // Scope — 'all' | 'bar' | 'kitchen'. Kitchen items = non-liquor stock
  // (menu-dish shadows excluded); kitchen bills carry the KB- invoice / 
  // 'Kitchen …' notes marker stamped by Daily Buy and Kitchen Order.
  const [scope, setScope] = useState('all')
  const isKitchenItem = (i) => !i.is_liquor && !(Number(i.dish_link) > 0)
  const isKitchenPurchase = (p) =>
    !!p.has_kitchen || String(p.invoice_number || '').startsWith('KB-') || /^kitchen/i.test(String(p.notes || ''))
  const scopeOkItem = (i) => scope === 'all' || (scope === 'kitchen' ? isKitchenItem(i) : !!i.is_liquor)
  const scopeOkPurchase = (p) => scope === 'all' || (scope === 'kitchen' ? isKitchenPurchase(p) : !isKitchenPurchase(p))
  // A vendor belongs to a scope when it has an in-scope pinned item or an
  // in-scope bill. Vendors with no signal either way stay visible in all.
  const scopeOkSupplier = (s) => {
    if (scope === 'all') return true
    const brands = supplierBrands(s.id)
    const pur = purchases.filter(p => Number(p.supplier_id) === Number(s.id) && p.status !== 'cancelled')
    if (brands.length === 0 && pur.length === 0) return true
    return brands.some(scopeOkItem) || pur.some(scopeOkPurchase)
  }

  const unpinnedItems = inventoryItems.filter(i => !i.preferred_supplier_id && scopeOkItem(i))
  const supplierName = (sid) => suppliers.find(s => Number(s.id) === Number(sid))?.name || ''

  // Left-list filter — supplier name OR any of its brands matches.
  const q = query.trim().toLowerCase()
  const brandHit = (b) => !q || String(b.name).toLowerCase().includes(q)
  const visibleSuppliers = suppliers.filter(s => scopeOkSupplier(s) &&
    (!q || String(s.name).toLowerCase().includes(q) || supplierBrands(s.id).some(brandHit)))
  const visibleUnpinned = unpinnedItems.filter(brandHit)

  const sel = suppliers.find(s => Number(s.id) === Number(selectedId))
  const selBrands = sel ? supplierBrands(sel.id).filter(scopeOkItem) : []
  const selStats = sel ? stats(sel.id) : null
  // Every bill for the vendor in this scope, newest first — the Bills tab.
  const selBills = sel
    ? purchases.filter(p => Number(p.supplier_id) === Number(sel.id) && p.status !== 'cancelled' && scopeOkPurchase(p))
        .sort((a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')))
    : []
  // Ledger — open bills + open dues feed the payment auto-allocation
  // (oldest purchase bills first, then oldest dues — mirrors the backend).
  const openBills = useMemo(() => sel
    ? purchases.filter(p => Number(p.supplier_id) === Number(sel.id)
        && (p.status === 'confirmed' || p.status === 'paid')
        && (Number(p.total_amount) - Number(p.paid_amount)) > 0.005)
        .sort((a, b) => String(a.invoice_date || '').localeCompare(String(b.invoice_date || '')) || (a.id - b.id))
    : [], [sel, purchases])
  const selDueRows = useMemo(() => sel
    ? supDues.filter(d => Number(d.supplier_id) === Number(sel.id) && d.status !== 'cancelled')
    : [], [sel, supDues])
  const openDues = useMemo(() =>
    selDueRows.filter(d => d.status === 'open' && (Number(d.amount) - Number(d.paid_amount)) > 0.005),
    [selDueRows])
  // Receipts — ledger rows grouped by receipt_no; a void receipt stays
  // visible but struck through and excluded from the outstanding math.
  const selReceipts = useMemo(() => {
    if (!sel) return []
    const byRc = {}
    for (const p of supPayments) {
      if (Number(p.supplier_id) !== Number(sel.id)) continue
      const r = (byRc[p.receipt_no] ||= {
        receipt_no: p.receipt_no, paid_at: p.paid_at, method: p.payment_method,
        notes: p.notes || '', amount: 0, targets: [], voided: true, by: p.created_by_name,
        paidTo: '', txnRef: '',
      })
      if (!r.paidTo && p.paid_to) r.paidTo = p.paid_to
      if (!r.txnRef && p.txn_ref) r.txnRef = p.txn_ref
      if (String(p.paid_at || '') > String(r.paid_at || '')) r.paid_at = p.paid_at
      if (p.voided) continue
      r.voided = false
      r.amount += Number(p.amount) || 0
      r.targets.push(p.purchase_id
        ? `Bill ${p.purchase_label || p.purchase_id}`
        : p.due_id ? `Due ${p.due_notes ? `· ${p.due_notes}` : `#${p.due_id}`}` : 'Advance')
    }
    return Object.values(byRc).sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)))
  }, [sel, supPayments])
  // Preview of the oldest-first auto-split the backend will apply.
  const payPreview = useMemo(() => {
    const amt = Number(payForm.amount) || 0
    if (!sel || amt <= 0) return []
    let rem = amt
    const out = []
    for (const p of openBills) {
      if (rem <= 0) break
      const a = Math.min(rem, Number(p.total_amount) - Number(p.paid_amount))
      out.push({ label: `Bill ${p.invoice_number || `PO-${String(p.id).padStart(4, '0')}`}`, amount: a })
      rem -= a
    }
    for (const d of openDues) {
      if (rem <= 0) break
      const a = Math.min(rem, Number(d.amount) - Number(d.paid_amount))
      out.push({ label: `Due — ${d.notes || d.due_date || `#${d.id}`}`, amount: a })
      rem -= a
    }
    if (rem > 0.005) out.push({ label: 'Advance (kept as credit)', amount: rem })
    return out
  }, [payForm.amount, sel, openBills, openDues])

  const isOM = ['owner', 'manager'].includes(user?.role)
  const openPay = () => {
    setPayForm({
      amount: selStats?.due > 0.5 ? String(Math.round(selStats.due)) : '',
      method: 'cash', paidTo: sel?.name || '', txnRef: '', notes: '', paidAt: today,
    })
    setPayOpen(true)
  }
  const doRecordPayment = async () => {
    const amt = Number(payForm.amount)
    if (!sel || !Number.isFinite(amt) || amt <= 0) { toast.error('Enter a payment amount'); return }
    setPayBusy(true)
    const r = await window.api.purchases.recordSupplierPayment({
      supplierId: sel.id, amount: amt, method: payForm.method,
      paidTo: payForm.paidTo, txnRef: payForm.txnRef,
      notes: payForm.notes, paidAt: payForm.paidAt ? `${payForm.paidAt} 12:00:00` : '',
    }, user?.id)
    setPayBusy(false)
    if (!r?.success) { toast.error(r?.error || 'Payment failed'); return }
    toast.success(`Payment recorded — ${r.receipt_no}`)
    setPayOpen(false)
    load()
  }
  const doAddDue = async () => {
    const amt = Number(dueForm.amount)
    if (!sel || !Number.isFinite(amt) || amt <= 0) { toast.error('Enter a due amount'); return }
    setDueBusy(true)
    const r = await window.api.purchases.addSupplierDue({
      supplierId: sel.id, amount: amt, dueDate: dueForm.dueDate, notes: dueForm.notes,
    }, user?.id)
    setDueBusy(false)
    if (!r?.success) { toast.error(r?.error || 'Could not add due'); return }
    toast.success('Due added')
    setDueOpen(false)
    load()
  }
  const doVoidReceipt = async () => {
    const rc = voidReceipt
    setVoidReceipt(null)
    const r = await window.api.purchases.voidSupplierPayment(rc.receipt_no, '')
    if (!r?.success) { toast.error(r?.error || 'Void failed'); return }
    toast.success(`${rc.receipt_no} voided — balances restored`)
    load()
  }
  const doCancelDue = async () => {
    const id = cancelDueId
    setCancelDueId(null)
    const r = await window.api.purchases.cancelSupplierDue(id)
    if (!r?.success) { toast.error(r?.error || 'Cancel failed'); return }
    toast.success('Due cancelled')
    load()
  }
  // Brand filter only applies while its box is rendered (>8 brands) — a
  // stale query must not silently hide rows when the box disappears.
  const bq = selBrands.length > 8 ? brandFilter.trim().toLowerCase() : ''
  const shownBrands = bq ? selBrands.filter(b => String(b.name).toLowerCase().includes(bq)) : selBrands
  const candidates = sel ? inventoryItems
    .filter(i => i.is_liquor && !i.is_parent_brand && Number(i.preferred_supplier_id) !== Number(sel.id))
    .filter(i => !linkQuery.trim() || String(i.name).toLowerCase().includes(linkQuery.trim().toLowerCase()))
    .sort((a, b) => (a.preferred_supplier_id ? 1 : 0) - (b.preferred_supplier_id ? 1 : 0) || String(a.name).localeCompare(String(b.name)))
    .slice(0, 40) : []

  // Brand ↔ supplier pin. inventory:update is partial-safe — omitted fields
  // are preserved, and null clears the pin explicitly.
  const pinBrand = async (itemId, supplierId) => {
    const r = await window.api.inventory.update(itemId, { preferred_supplier_id: supplierId })
    if (!r?.success) { toast.error(r?.error || 'Link failed'); return }
    load()
  }
  const unpinBrand = async (b) => {
    const r = await window.api.inventory.update(b.id, { preferred_supplier_id: null })
    if (!r?.success) { toast.error(r?.error || 'Unlink failed'); return }
    toast.success(`${b.name} unlinked`)
    load()
  }
  const removeSupplier = async () => {
    const s = confirmDel
    setConfirmDel(null)
    const r = await window.api.purchases.deleteSupplier(s.id)
    if (!r?.success) { toast.error(r?.error || 'Delete failed'); return }
    toast.success(`${s.name} removed`)
    if (Number(selectedId) === Number(s.id)) setSelectedId(null)
    load()
  }

  const mergeSupplier = async () => {
    const s = mergeOpen
    const toId = Number(mergeTarget)
    if (!s || !toId || mergeBusy) return
    setMergeBusy(true)
    const r = await window.api.purchases.mergeSupplier(s.id, toId)
    setMergeBusy(false)
    if (!r?.success) { toast.error(r?.error || 'Merge failed'); return }
    const m = r.moved || {}
    const bits = [
      m.purchases && `${m.purchases} bills`,
      m.dues && `${m.dues} dues`,
      m.payments && `${m.payments} payments`,
      m.expenses && `${m.expenses} expenses`,
      m.items && `${m.items} brands`,
    ].filter(Boolean).join(', ')
    toast.success(`${t('sup.mergedToast')} ${r.mergedInto}${bits ? ` — ${bits}` : ''}`)
    setMergeOpen(null); setMergeTarget('')
    if (Number(selectedId) === Number(s.id)) setSelectedId(toId)
    load()
  }

  const openEdit = (s) => { setEditSupplier(s); setFormOpen(true) }
  const openNew = () => { setEditSupplier(null); setFormOpen(true) }
  const newPurchase = (s) => navigate('/purchases', { state: { supplierId: String(s.id), from: '/suppliers' } })

  // Create PO opens the shared Load-Godown wizard (StockPullModal) straight
  // on this vendor's order step — editable qty-in-cases + rate, bill header,
  // PO print, pin-learning — the same flow BarStock uses.

  // Brand-new liquor SKU from the link panel — created AND pinned to this
  // vendor in one shot. Backend twin-guard rejects name+size duplicates.
  const createBrand = async (name) => {
    if (!sel || !name) return
    const r = await window.api.inventory.add({
      name, category: 'Liquor', unit: 'Bottles', is_liquor: 1,
      preferred_supplier_id: sel.id,
    })
    if (!r?.success) { toast.error(r?.error || 'Create failed'); return }
    toast.success(`${name} created & linked`)
    load()
  }

  const Kpi = ({ label, value, tone = 'text-gray-900' }) => (
    <div className="bg-white rounded-xl border border-gray-200 px-4 py-3">
      <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">{label}</div>
      <div className={`text-xl font-extrabold tabular-nums mt-0.5 ${tone}`}>{value}</div>
    </div>
  )

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-100">
      <TopBar title={t('sup.title')} subtitle={t('sup.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <button onClick={() => navigate('/purchase-history')} title={t('sup.historyHint')}
              className="inline-flex items-center gap-2 text-[13px] px-4 py-2 rounded-xl font-extrabold whitespace-nowrap border-2 transition-colors text-white bg-indigo-600 border-indigo-700 hover:bg-indigo-700 hover:border-indigo-800 shadow">
              <History className="w-4 h-4" /> Bills
            </button>
            <Button icon={Plus} onClick={openNew}>{t('sup.addSupplier')}</Button>
          </div>
        } />

      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* ---------- LEFT: supplier list ---------- */}
        <div className="w-full md:w-80 flex-shrink-0 max-h-[40dvh] md:max-h-none bg-white border-b md:border-b-0 md:border-r border-gray-200 flex flex-col">
          <div className="p-3 border-b border-gray-100">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder={t('sup.searchPh')}
                value={query}
                onChange={e => setQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:border-amber-500 focus:ring-1 focus:ring-amber-200 outline-none"
              />
            </div>
            <div className="flex gap-1.5 mt-2">
              {[['all', 'All'], ['bar', 'Bar'], ['kitchen', 'Kitchen']].map(([k, l]) => (
                <button key={k} type="button" onClick={() => setScope(k)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors ${scope === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'}`}>{l}</button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {loading && <div className="text-sm text-gray-400 text-center py-8">Loading…</div>}
            {!loading && visibleSuppliers.length === 0 && (
              <div className="text-sm text-gray-400 text-center py-8">{q ? `No matches for “${query}”` : 'No suppliers yet'}</div>
            )}
            {visibleSuppliers.map(s => {
              const st = stats(s.id)
              const brands = supplierBrands(s.id)
              const hitBrands = q && !String(s.name).toLowerCase().includes(q)
                ? brands.filter(brandHit) : []
              const active = Number(selectedId) === Number(s.id)
              const sugBtl = Math.ceil(brands.reduce((a, b) => a + (Number(sold[b.id]?.bottles) || 0), 0) * 10) / 10
              return (
                <button key={s.id} type="button" onClick={() => { setSelectedId(s.id); setLinkOpen(false); setBrandFilter(''); setCardView('brands'); setOpenPo(null) }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                    active ? 'bg-amber-50 border-amber-300' : 'border-transparent hover:bg-gray-50'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-gray-900 truncate">{s.name}</span>
                    {st.due > 0.5 && <span className="text-[10px] font-bold text-rose-600 shrink-0">{money(st.due)} due</span>}
                  </div>
                  <div className="text-[11px] text-gray-500 mt-0.5 flex gap-x-2">
                    <span>{brands.length} brand{brands.length !== 1 ? 's' : ''}</span>
                    {st.bills > 0 && <span>· {st.bills} bill{st.bills !== 1 ? 's' : ''}</span>}
                    {st.last && <span>· last {format(new Date(st.last), 'dd MMM')}</span>}
                  </div>
                  {sugBtl > 0 && <div className="text-[10px] font-bold text-indigo-600 mt-0.5">~{sugBtl} btl to order</div>}
                  {hitBrands.slice(0, 3).map(b => (
                    <div key={b.id} className="text-[10px] text-amber-700 mt-0.5 truncate">↳ {b.name}</div>
                  ))}
                </button>
              )
            })}
          </div>
          {/* Unlinked-brands tray */}
          {visibleUnpinned.length > 0 && (
            <button type="button" onClick={() => { setSelectedId('unlinked'); setLinkOpen(false); setBrandFilter(''); setCardView('brands'); setOpenPo(null) }}
              className={`m-2 flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-left ${
                selectedId === 'unlinked' ? 'bg-amber-50 border-amber-300' : 'border-amber-200 bg-amber-50/60 hover:bg-amber-50'}`}>
              <span className="flex items-center gap-2 text-xs font-bold text-amber-800">
                <AlertTriangle className="w-4 h-4" />
                {visibleUnpinned.length} {t('sup.itemsNotLinked')}
              </span>
              <span className="text-[10px] font-bold text-amber-700">{t('sup.assignNow')}</span>
            </button>
          )}
        </div>

        {/* ---------- RIGHT: detail pane ---------- */}
        <div className="flex-1 overflow-y-auto p-4">
          {selectedId === 'unlinked' ? (
            /* ---- Unlinked brands assignment view ---- */
            <div className="bg-white rounded-xl border border-gray-200 max-w-3xl">
              <div className="px-4 py-3 border-b border-gray-100">
                <h3 className="text-sm font-extrabold text-gray-900">{t('sup.unlinkedTitle')}</h3>
                <p className="text-[11px] text-gray-500 mt-0.5">{t('sup.unlinkedDesc')}</p>
              </div>
              <div className="divide-y divide-gray-100">
                {visibleUnpinned.map(i => (
                  <div key={i.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <span className="text-sm font-medium text-gray-800 truncate">
                      {i.name}{i.bottle_size_ml ? ` · ${i.bottle_size_ml}ml` : ''}
                    </span>
                    <select
                      defaultValue=""
                      onChange={e => { if (e.target.value) pinBrand(i.id, Number(e.target.value)) }}
                      className="shrink-0 px-2 py-1.5 border border-gray-300 rounded-lg text-xs text-gray-700 bg-white focus:border-amber-500 outline-none">
                      <option value="" disabled>{t('sup.assignSupplierPh')}</option>
                      {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          ) : sel ? (
            <div className="space-y-4 max-w-5xl">
              {/* ---- Identity card ---- */}
              <div className="bg-white rounded-xl border border-gray-200 px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-extrabold text-gray-900">{sel.name}</h2>
                    <div className="text-xs text-gray-500 mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5">
                      {sel.licence_no && <span><b className="text-gray-700">Lic</b> {sel.licence_no}</span>}
                      {sel.pan && <span><b className="text-gray-700">PAN</b> {sel.pan}</span>}
                      {sel.gstin && <span><b className="text-gray-700">GSTIN</b> {sel.gstin}</span>}
                      {sel.scm_party_code && <span><b className="text-gray-700">SCM</b> {sel.scm_party_code}</span>}
                      {sel.phone && <span>{sel.phone}</span>}
                      {sel.district && <span>{sel.district}</span>}
                      {sel.address && <span className="text-gray-400">{sel.address}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button size="sm" variant="secondary" icon={Pencil} onClick={() => openEdit(sel)}>{t('sup.edit')}</Button>
                    <Button size="sm" variant="secondary" icon={Receipt}
                      title={t('sup.dueHint')}
                      onClick={() => { setDueForm({ amount: '', dueDate: '', notes: '' }); setDueOpen(true) }}>{t('sup.addDue')}</Button>
                    {isOM && (
                      <Button size="sm" variant="secondary" icon={IndianRupee}
                        title={t('sup.payHint')}
                        onClick={openPay}>{t('sup.pay')}</Button>
                    )}
                    <Button size="sm" icon={ShoppingCart} onClick={() => newPurchase(sel)}>{t('sup.newPurchase')}</Button>
                    <button type="button" title={t('sup.mergeHint')} onClick={() => { setMergeOpen(sel); setMergeTarget('') }}
                      className="p-2 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors">
                      <Merge className="w-4 h-4" />
                    </button>
                    <button type="button" title={t('sup.deleteHint')} onClick={() => setConfirmDel(sel)}
                      className="p-2 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* ---- KPIs ---- */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Kpi label={t('sup.kpiBrands')} value={selBrands.length} />
                <Kpi label={t('sup.kpiGodown')} value={selBrands.reduce((a, b) => a + (Number(b.store_stock) || 0), 0)} />
                <Kpi label={t('sup.kpiBills')} value={selStats.bills} />
                <Kpi label={t('sup.kpiOutstanding')} value={selStats.due > 0.5 ? money(selStats.due) : '—'}
                  tone={selStats.due > 0.5 ? 'text-rose-600' : 'text-gray-900'} />
              </div>

              {/* ---- Brands card ---- */}
              <div className="bg-white rounded-xl border border-gray-200">
                <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-extrabold text-gray-900">{t('sup.brandsSupplied')}</h3>
                    <div className="flex items-center gap-0.5 bg-gray-100 rounded-lg p-0.5" title="Switch between this supplier's brands and its bills">
                      <button type="button" onClick={() => setCardView('brands')}
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${cardView === 'brands' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-400 hover:text-gray-600'}`}>
                        Brands <span className="text-[9px] text-gray-400">{selBrands.length}</span>
                      </button>
                      <button type="button" onClick={() => setCardView('bills')}
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${cardView === 'bills' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-400 hover:text-gray-600'}`}>
                        Bills <span className="text-[9px] text-gray-400">{selBills.length}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {cardView === 'brands' && selBrands.length > 8 && (
                      <input type="text" placeholder={t('sup.filterBrandsPh')} value={brandFilter}
                        onChange={e => setBrandFilter(e.target.value)}
                        className="w-36 px-2 py-1.5 text-xs border border-gray-300 rounded-lg focus:border-amber-500 outline-none" />
                    )}
                    <Button size="sm" variant="blue" icon={ShoppingCart} onClick={() => setPoOpen(true)}
                      title={t('sup.poHint')}>
                      {t('sup.createPo')}
                    </Button>
                    <Button size="sm" variant="secondary" icon={Link2}
                      onClick={() => { setLinkOpen(v => !v); setLinkQuery('') }}>
                      {linkOpen ? t('sup.done') : t('sup.linkBrand')}
                    </Button>
                  </div>
                </div>

                {cardView === 'brands' && linkOpen && (
                  <div className="border-b border-amber-200 bg-amber-50/50 px-4 py-3">
                    <div className="flex items-center gap-2 mb-2">
                      <Search className="w-4 h-4 text-gray-400 shrink-0" />
                      <input autoFocus type="text" placeholder={t('sup.searchLinkPh')}
                        value={linkQuery} onChange={e => setLinkQuery(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 text-xs border border-gray-300 rounded-lg focus:border-amber-500 focus:ring-1 focus:ring-amber-200 outline-none" />
                    </div>
                    <div className="max-h-56 overflow-y-auto divide-y divide-gray-100 bg-white border border-gray-200 rounded-lg">
                      {candidates.map(i => (
                        <button type="button" key={i.id} onClick={() => pinBrand(i.id, sel.id)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-amber-50">
                          <span className="text-xs font-medium text-gray-800 truncate">
                            {i.name}{i.bottle_size_ml ? ` · ${i.bottle_size_ml}ml` : ''}
                          </span>
                          <span className="text-[10px] text-gray-400 shrink-0">
                            {i.preferred_supplier_id ? `now: ${supplierName(i.preferred_supplier_id)}` : t('sup.unassigned')}
                          </span>
                        </button>
                      ))}
                      {candidates.length === 0 && <div className="px-3 py-3 text-xs text-gray-400">{t('sup.noBrandsMatch')}</div>}
                      {linkQuery.trim() && (
                        <button type="button" onClick={() => createBrand(linkQuery.trim())}
                          className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-emerald-50 border-t border-emerald-100">
                          <Plus className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span className="text-xs font-bold text-emerald-700">Create “{linkQuery.trim()}” as a new brand — pinned to {sel.name}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {cardView === 'bills' ? (selBills.length === 0 ? (
                  <div className="px-4 py-5 text-sm text-gray-400">No bills from this supplier yet — create one with New Purchase above.</div>
                ) : (
                  <div className="max-h-[5] overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 z-10">
                        <tr className="bg-gray-50/60 text-[9px] uppercase tracking-wider text-gray-400 border-b border-gray-100">
                          <th className="px-4 py-2 text-left font-bold">{t('sup.thDate')}</th>
                          <th className="px-3 py-2 text-left font-bold">{t('sup.thInvoice')}</th>
                          <th className="px-3 py-2 text-left font-bold">{t('sup.thTp')}</th>
                          <th className="px-3 py-2 text-right font-bold">{t('sup.thTotal')}</th>
                          <th className="px-3 py-2 text-right font-bold">{t('sup.thBalance')}</th>
                          <th className="px-4 py-2 text-left font-bold">{t('sup.thStatus')}</th>
                          <th className="w-8"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {selBills.map(p => {
                          const bal = (Number(p.total_amount) || 0) - (Number(p.paid_amount) || 0)
                          return (
                            <React.Fragment key={p.id}>
                              <tr onClick={() => togglePo(p)} title="Tap to see this bill's items"
                                className={`border-t border-gray-50 cursor-pointer hover:bg-amber-50/60 ${openPo === p.id ? 'bg-amber-50/50' : ''}`}>
                                <td className="px-4 py-2 text-gray-600 tabular-nums">{p.invoice_date ? format(new Date(p.invoice_date), 'dd MMM yy') : '—'}</td>
                                <td className="px-3 py-2 text-gray-800 font-medium">
                                  <span className="inline-flex items-center gap-1">
                                    {openPo === p.id ? <ChevronUp className="w-3 h-3 text-amber-500" /> : <ChevronDown className="w-3 h-3 text-gray-300" />}
                                    {p.invoice_number || `PO-${String(p.id).padStart(4, '0')}`}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-gray-500">{p.tp_number || p.manual_tp_no || '—'}</td>
                                <td className="px-3 py-2 text-right tabular-nums text-gray-800">{money(p.total_amount)}</td>
                                <td className={`px-3 py-2 text-right tabular-nums font-bold ${bal > 0.5 ? 'text-rose-600' : 'text-gray-400'}`}>{bal > 0.5 ? money(bal) : '—'}</td>
                                <td className="px-4 py-2"><StatusBadge status={p.status} /></td>
                                <td className="w-8 pr-2 text-right">
                                  <button type="button" onClick={e => { e.stopPropagation(); navigate('/purchases', { state: { viewId: p.id, from: '/suppliers' } }) }}
                                    title={t('sup.openBillHint')} className="p-1 text-gray-300 hover:text-amber-600 rounded transition-colors">
                                    <Receipt className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                              {openPo === p.id && (
                                <tr>
                                  <td colSpan={7} className="px-3 py-2 bg-gray-50/80">
                                    <PoLines detail={poDetail[p.id]} money={money} />
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )) : (shownBrands.length === 0 ? (
                  <div className="px-4 py-5 text-sm text-gray-400">
                    {bq ? `No brands match “${brandFilter}”` : 'No brands pinned — use Link brand above, or run the supplier catalog import.'}
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-gray-50/60 text-[9px] uppercase tracking-wider text-gray-400 border-b border-gray-100">
                        <th className="px-4 py-2 text-left font-bold">{t('sup.thBrand')}</th>
                        <th className="px-3 py-2 text-right font-bold">{t('sup.thSize')}</th>
                        <th className="px-3 py-2 text-right font-bold">{t('sup.thMrp')}</th>
                        <th className="px-3 py-2 text-right font-bold">{t('sup.thLastRate')}</th>
                        <th className="px-3 py-2 text-right font-bold" title="Bottles sold since the last confirmed purchase — the reorder signal">{t('sup.thSold')}</th>
                        <th className="px-3 py-2 text-right font-bold">{t('sup.thCounter')}</th>
                        <th className="px-3 py-2 text-right font-bold">{t('sup.thGodown')}</th>
                        <th className="w-10"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownBrands.map(b => (
                        <tr key={b.id} className="border-t border-gray-50 hover:bg-gray-50/50">
                          <td className="px-4 py-2 font-medium text-gray-800">{b.name}</td>
                          <td className="px-3 py-2 text-gray-500 text-right">{b.bottle_size_ml ? `${b.bottle_size_ml}ml` : ''}{b.pack_type ? ` · ${b.pack_type}` : ''}</td>
                          <td className="px-3 py-2 text-gray-500 text-right tabular-nums">{b.mrp ? `${currency}${b.mrp}` : '—'}</td>
                          <td className="px-3 py-2 text-gray-500 text-right tabular-nums">{b.lastRate ? `${currency}${Number(b.lastRate.rate).toFixed(2)}` : '—'}</td>
                          <td className={`px-3 py-2 text-right tabular-nums ${Number(sold[b.id]?.bottles) > 0 ? 'text-indigo-600 font-bold' : 'text-gray-300'}`}
                            title={sold[b.id]?.lastBuy ? `Sold since last buy (${sold[b.id].lastBuy})` : 'All-time sales — never purchased'}>
                            {Number(sold[b.id]?.bottles) > 0 ? sold[b.id].bottles : '—'}
                          </td>
                          <td className="px-3 py-2 text-gray-500 text-right tabular-nums">{Number(b.counter_stock) || 0}</td>
                          <td className={`px-3 py-2 text-right tabular-nums font-semibold ${Number(b.store_stock) > 0 ? 'text-gray-700' : 'text-rose-600'}`}>{Number(b.store_stock) || 0}</td>
                          <td className="w-10 pr-2 text-right">
                            <button type="button" title={t('sup.unlinkHint')} onClick={() => unpinBrand(b)}
                              className="p-1.5 text-gray-300 hover:text-rose-500 rounded-lg transition-colors"><X className="w-3.5 h-3.5" /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ))}
              </div>

              {/* ---- Dues & payments ledger ---- */}
              <div className="bg-white rounded-xl border border-gray-200">
                <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-extrabold text-gray-900">{t('sup.duesPayments')}</h3>
                  {selStats?.due > 0.5 && isOM && (
                    <button type="button" onClick={openPay}
                      className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg hover:bg-emerald-100 transition-colors">
                      {t('sup.clearDue')} {money(selStats.due)} →
                    </button>
                  )}
                </div>

                {/* Open manual dues */}
                {openDues.length > 0 && (
                  <div className="px-4 pt-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">{t('sup.openDues')}</div>
                    <div className="divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
                      {openDues.map(d => {
                        const bal = Number(d.amount) - Number(d.paid_amount)
                        return (
                          <div key={d.id} className="flex items-center gap-3 px-3 py-2 bg-white">
                            <span className="text-xs font-medium text-gray-800 truncate">
                              {d.notes || t('sup.manualDue')}{d.due_date ? ` · ${d.due_date}` : ''}
                            </span>
                            {Number(d.paid_amount) > 0.005 && (
                              <span className="text-[10px] text-gray-400 shrink-0">{t('sup.paidTag')} {money(d.paid_amount)}</span>
                            )}
                            <span className="ml-auto text-xs font-extrabold text-rose-600 tabular-nums shrink-0">{money(bal)}</span>
                            {isOM && Number(d.paid_amount) < 0.005 && (
                              <button type="button" title={t('sup.cancelDueHint')} onClick={() => setCancelDueId(d.id)}
                                className="p-1 text-gray-300 hover:text-rose-500 rounded transition-colors">
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Payment receipts */}
                {selReceipts.length === 0 && openDues.length === 0 ? (
                  <div className="px-4 py-5 text-sm text-gray-400">{t('sup.noLedgerYet')}</div>
                ) : selReceipts.length > 0 && (
                  <div className="px-4 py-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">{t('sup.payments')}</div>
                    <div className="divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
                      {selReceipts.slice(0, 12).map(r => (
                        <div key={r.receipt_no}
                          className={`flex items-center gap-3 px-3 py-2 ${r.voided ? 'bg-gray-50 text-gray-400' : 'bg-white'}`}>
                          <span className={`text-[11px] font-mono font-bold ${r.voided ? 'line-through' : 'text-gray-500'}`}>{r.receipt_no}</span>
                          <span className="text-[11px] text-gray-400 tabular-nums shrink-0">
                            {r.paid_at ? String(r.paid_at).slice(0, 10) : '—'}
                          </span>
                          <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${r.voided ? 'bg-gray-100' : 'bg-emerald-50 text-emerald-700'}`}>
                            {r.method}
                          </span>
                          <span className={`text-[11px] truncate ${r.voided ? 'line-through' : 'text-gray-600'}`}>
                            {r.paidTo ? <b className="text-gray-800">{r.paidTo} · </b> : null}
                            {r.targets.join(' · ') || '—'}{r.txnRef ? ` #${r.txnRef}` : ''}{r.notes ? ` — ${r.notes}` : ''}
                          </span>
                          <span className={`ml-auto text-xs font-extrabold tabular-nums shrink-0 ${r.voided ? 'line-through' : 'text-gray-900'}`}>
                            {money(r.amount)}
                          </span>
                          {!r.voided && isOM && (
                            <button type="button" title={t('sup.voidReceiptHint')}
                              onClick={() => setVoidReceipt(r)}
                              className="p-1 text-gray-300 hover:text-rose-500 rounded transition-colors">
                              <Undo2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {r.voided && <span className="text-[9px] font-extrabold uppercase text-gray-300 shrink-0">{t('sup.voidedTag')}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <EmptyState icon={Truck} title={t('sup.selectSupplier')}
              description={suppliers.length ? t('sup.pickVendor') : t('sup.addFirst')}
              action={openNew} actionLabel={t('sup.addSupplier')} actionIcon={Plus} />
          )}
        </div>
      </div>

      <SupplierFormModal
        isOpen={formOpen}
        supplier={editSupplier}
        onClose={() => { setFormOpen(false); setEditSupplier(null) }}
        onSaved={load}
      />

      {/* ---- Record payment ---- */}
      <Modal isOpen={payOpen} onClose={() => setPayOpen(false)} title={`${t('sup.payTitle')} ${sel?.name || t('sup.supplierFallback')}`} size="md"
        footer={<>
          <Button variant="secondary" onClick={() => setPayOpen(false)}>{t('sup.cancel')}</Button>
          <Button icon={IndianRupee} loading={payBusy} onClick={doRecordPayment}>{t('sup.recordPayment')}</Button>
        </>}>
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>{t('sup.kpiOutstanding')}</span>
            <span className="font-extrabold text-rose-600 tabular-nums">{selStats?.due > 0.5 ? money(selStats.due) : '—'}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.amount')}</label>
              <input autoFocus type="number" min="0" step="1" value={payForm.amount}
                onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') doRecordPayment() }}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-bold tabular-nums focus:border-amber-500 outline-none" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.method')}</label>
              <select value={payForm.method} onChange={e => setPayForm(f => ({ ...f, method: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none">
                <option value="cash">{t('sup.methodCash')}</option>
                <option value="upi">{t('sup.methodUpi')}</option>
                <option value="bank transfer">{t('sup.methodBank')}</option>
                <option value="cheque">{t('sup.methodCheque')}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.paidOn')}</label>
              <input type="date" value={payForm.paidAt} max={today}
                onChange={e => setPayForm(f => ({ ...f, paidAt: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none" />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.note')}</label>
              <input type="text" maxLength={200} value={payForm.notes} placeholder={t('sup.notePh')}
                onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.paidTo')}</label>
              <input type="text" maxLength={120} value={payForm.paidTo}
                onChange={e => setPayForm(f => ({ ...f, paidTo: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none" />
              <div className="flex gap-1.5 mt-1.5">
                {[sel?.name, t('sup.ownerChip')].filter(Boolean).map(n => (
                  <button key={n} type="button" onClick={() => setPayForm(f => ({ ...f, paidTo: n }))}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors ${payForm.paidTo === n ? 'bg-amber-100 border-amber-400 text-amber-800' : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'}`}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.txnRef')}</label>
              <input type="text" maxLength={80} value={payForm.txnRef} placeholder={t('sup.txnRefPh')}
                onChange={e => setPayForm(f => ({ ...f, txnRef: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none" />
            </div>
          </div>
          {payPreview.length > 0 && (
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                {t('sup.splitsOldest')}
              </div>
              {payPreview.map((a, i) => (
                <div key={i} className="flex items-center justify-between text-xs py-0.5">
                  <span className="text-gray-600">{a.label}</span>
                  <span className="font-bold tabular-nums text-gray-800">{money(a.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* ---- Add due ---- */}
      <Modal isOpen={dueOpen} onClose={() => setDueOpen(false)} title={`${t('sup.addDueTitle')} — ${sel?.name || t('sup.supplierFallback')}`} size="sm"
        footer={<>
          <Button variant="secondary" onClick={() => setDueOpen(false)}>{t('sup.cancel')}</Button>
          <Button icon={Receipt} loading={dueBusy} onClick={doAddDue}>{t('sup.addDueTitle')}</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-xs text-gray-500">{t('sup.dueDesc')}</p>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.amount')}</label>
            <input autoFocus type="number" min="0" step="1" value={dueForm.amount}
              onChange={e => setDueForm(f => ({ ...f, amount: e.target.value }))}
              onKeyDown={e => { if (e.key === 'Enter') doAddDue() }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-bold tabular-nums focus:border-amber-500 outline-none" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.dueDate')}</label>
            <input type="date" value={dueForm.dueDate}
              onChange={e => setDueForm(f => ({ ...f, dueDate: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">{t('sup.whatFor')}</label>
            <input type="text" maxLength={200} value={dueForm.notes} placeholder={t('sup.whatForPh')}
              onChange={e => setDueForm(f => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:border-amber-500 outline-none" />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={!!voidReceipt}
        onClose={() => setVoidReceipt(null)}
        onConfirm={doVoidReceipt}
        title={t('sup.voidPaymentTitle')}
        message={`${t('sup.voidMsgPre')} ${voidReceipt?.receipt_no} (${voidReceipt ? money(voidReceipt.amount) : ''})${t('sup.voidMsgPost')}`}
        confirmLabel={t('sup.voidReceiptBtn')}
      />
      <ConfirmDialog
        isOpen={!!cancelDueId}
        onClose={() => setCancelDueId(null)}
        onConfirm={doCancelDue}
        title={t('sup.cancelDueTitle')}
        message={t('sup.cancelDueMsg')}
        confirmLabel={t('sup.cancelDueTitle')}
      />

      {/* Order wizard — the same Load-Godown flow BarStock uses, jumped
          straight to this vendor's order step. Draft POs land in Purchase
          History; pins learned on send refresh via load(). */}
      {sel && (
        <StockPullModal
          mode="godown"
          items={inventoryItems.filter(i => i.is_liquor)}
          isOpen={poOpen}
          onClose={() => { setPoOpen(false); load() }}
          user={user}
          dn={dn}
          currency={currency}
          onChanged={load}
          initialSupplier={sel?.id ?? null}
        />
      )}
      <ConfirmDialog
        isOpen={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={removeSupplier}
        title={t('sup.deleteTitle')}
        message={`${t('sup.deleteMsgPre')} ${confirmDel?.name}? ${t('sup.deleteMsgPost')}`}
        confirmLabel={t('sup.deleteBtn')}
      />

      {/* Merge supplier — folds a duplicate into the keeper, moves all refs */}
      <Modal isOpen={!!mergeOpen} onClose={() => { setMergeOpen(null); setMergeTarget('') }} title={t('sup.mergeTitle')} size="sm">
        <div className="space-y-4">
          <p className="text-sm text-gray-600 leading-relaxed">
            <b>{mergeOpen?.name}</b> {t('sup.mergeWarnPost')}
          </p>
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">{t('sup.mergeInto')}</label>
            <p className="text-[11px] text-gray-400 mb-1.5">{t('sup.mergePick')}</p>
            <select value={mergeTarget} onChange={e => setMergeTarget(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:border-amber-500 outline-none bg-white">
              <option value="">—</option>
              {suppliers.filter(s => Number(s.id) !== Number(mergeOpen?.id)).map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { setMergeOpen(null); setMergeTarget('') }}>{t('sup.cancel')}</Button>
            <Button className="flex-1" icon={Merge} loading={mergeBusy} disabled={!mergeTarget} onClick={mergeSupplier}>{t('sup.mergeConfirm')}</Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
