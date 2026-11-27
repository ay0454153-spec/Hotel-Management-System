import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useNavigate } from 'react-router-dom'
import { ShoppingCart, Plus, Search, Eye, Pencil, CheckCircle, Trash2, XCircle, FileText, IndianRupee, Truck } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input } from '../components/shared/Input'
import { StatusBadge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { ROW_BAND } from '../utils/rowNav'
import { format } from 'date-fns'

// PURCHASE HISTORY — full-width bill manager. Every saved purchase listed with
// per-row actions; drafts are fully editable (loaded back into the entry
// workstation and saved via purchases:update). Confirmed/paid/cancelled bills
// are locked except TP edit + status transitions — stock already moved.
export function PurchaseHistory() {
  const toast = useToast()
  const t = useT()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const today = format(new Date(), 'yyyy-MM-dd')

  const [purchases, setPurchases] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [viewing, setViewing] = useState(null)       // full purchase for the view modal
  const [tpEdit, setTpEdit] = useState(null)         // { purchase_id, tp_number, tp_date }
  const [payModal, setPayModal] = useState(null)     // { purchase, amount, method, paid_date, refs }
  const [confirm, setConfirm] = useState(null)       // { title, message, label, run }
  const [actionLoading, setActionLoading] = useState(false)

  // Legacy rows: bills marked paid before the pay-flow recorded paid_amount
  // stayed at 0 — self-heal the display so they never read as still due.
  const paidOf = (p) => p.status === 'paid' && !Number(p.paid_amount)
    ? (Number(p.total_amount) || 0)
    : (Number(p.paid_amount) || 0)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [p, s] = await Promise.all([
        window.api.purchases.getAll(),
        window.api.purchases.getSuppliers(),
      ])
      // Gated reads return { success:false, ... } on deny — truthy objects,
      // so || [] would not have caught them; filter/map would crash.
      const denied = [p, s].find(r => r && r.success === false)
      if (denied) toast.error(denied.error || 'Insufficient permission for this action')
      setPurchases(Array.isArray(p) ? p : [])
      setSuppliers(Array.isArray(s) ? s : [])
    } catch (e) {
      toast.error(e?.message || 'Failed to load purchases')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [])

  // Purchase writes broadcast service-changed — bills posted/edited on
  // another screen/PC refresh this list instantly.
  useServiceChanged(load)

  const purchaseSource = (p) => {
    if (p.excise_exempt) return 'direct'
    if (String(p.notes || '').startsWith('TP import')) return 'tp'
    return 'manual'
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return purchases.filter(p => {
      if (q && !`${p.invoice_number || ''} ${p.tp_number || ''} ${p.supplier_name || ''}`.toLowerCase().includes(q)) return false
      if (statusFilter !== 'all' && p.status !== statusFilter) return false
      if (supplierFilter && String(p.supplier_id) !== supplierFilter) return false
      if (dateFrom && (p.invoice_date || '') < dateFrom) return false
      if (dateTo && (p.invoice_date || '') > dateTo) return false
      return true
    })
  }, [purchases, search, statusFilter, supplierFilter, dateFrom, dateTo])

  const totals = useMemo(() => filtered.reduce((acc, p) => {
    acc.amount += Number(p.total_amount) || 0
    acc.paid += paidOf(p)
    return acc
  }, { amount: 0, paid: 0 }), [filtered])

  // Drafts inbox — unposted purchases pinned above the table regardless of
  // filters. Drafts move no stock until confirmed; this is the review queue.
  const drafts = useMemo(() => purchases.filter(p => p.status === 'draft'), [purchases])

  // ---------- actions ----------
  // Received qty per line for drafts — seeded from the bill's qty,
  // compared against ordered_qty at receive time.
  const [recv, setRecv] = useState({})
  const openView = async (p) => {
    const full = await window.api.purchases.getById(p.id)
    if (full) {
      setViewing(full)
      if (full.status === 'draft') {
        const r = {}
        ;(full.items || []).forEach((it, ix) => { r[it.id ?? ix] = String(it.quantity) })
        setRecv(r)
      } else setRecv({})
    }
  }

  const openEdit = (p) => navigate('/purchases', { state: { editId: p.id } })

  // Arrow-key nav — ↑/↓ highlight a bill row, Enter opens the view modal.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, statusFilter, supplierFilter, dateFrom, dateTo])
  const modalOpen = viewing || tpEdit || confirm
  const navKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (filtered[idx]) { e.preventDefault(); openView(filtered[idx]) }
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

  const doStatus = async (id, status, successMsg) => {
    setActionLoading(true)
    const r = await window.api.purchases.updateStatus(id, status, user?.id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(successMsg)
    setConfirm(null); setViewing(null)
    load()
  }

  const doDelete = async (id) => {
    setActionLoading(true)
    const r = await window.api.purchases.delete(id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Draft purchase deleted')
    setConfirm(null); setViewing(null)
    load()
  }

  const saveTpEdit = async () => {
    setActionLoading(true)
    const r = await window.api.purchases.updateTp(tpEdit.purchase_id, tpEdit.tp_number.trim(), tpEdit.tp_date || '')
    setActionLoading(false)
    if (!r.success) { toast.error(r.error || 'Failed to save TP details'); return }
    toast.success('TP details updated')
    const thenConfirm = tpEdit.thenConfirm
    setTpEdit(null)
    if (viewing?.id === tpEdit.purchase_id) openView(viewing)
    load()
    if (thenConfirm) await doStatus(tpEdit.purchase_id, 'confirmed', 'Purchase confirmed & inventory updated!')
  }

  // Liquor bills can't post without a TP trail — if the bill has no TP and
  // isn't marked direct, ask for it instead of dead-ending on the backend.
  const needsTp = (full) =>
    full && !Number(full.excise_exempt) && !String(full.tp_number || '').trim() &&
    (full.items || []).some(it => it.is_liquor)

  const askConfirm = async (p) => {
    const full = await window.api.purchases.getById(p.id)
    if (needsTp(full)) {
      setTpEdit({ purchase_id: p.id, tp_number: '', tp_date: today, thenConfirm: true, draftExempt: true })
      return
    }
    setConfirm({
      title: 'Confirm this purchase?',
      message: `Stock will be added to store for ${p.item_count || ''} item(s). This cannot be edited afterwards.`,
      label: 'Confirm & Post',
      run: () => doStatus(p.id, 'confirmed', 'Purchase confirmed & inventory updated!'),
    })
  }

  // Receive & Post — writes the received quantities onto the draft (zero
  // lines drop off the bill), then confirms. Ordered qty stays recorded
  // on each line so the delta survives.
  const receiveAndPost = async () => {
    const v = viewing
    if (!v) return
    const items = (v.items || []).map((it, ix) => {
      const q = Number(recv[it.id ?? ix] ?? it.quantity) || 0
      return {
        inventory_item_id: it.inventory_item_id,
        item_name: it.item_name,
        quantity: q,
        ordered_qty: it.ordered_qty ?? it.quantity,
        unit: it.unit,
        rate: Number(it.rate) || 0,
        tax_percent: it.tax_percent || 0,
        total_amount: q * (Number(it.rate) || 0),
        tp_no: it.tp_no || '',
        qty_cases: it.qty_cases ?? null,
        case_size: it.case_size ?? null,
        mrp: it.mrp ?? null,
        is_liquor: it.is_liquor,
      }
    }).filter(it => it.quantity > 0)
    if (!items.length) { toast.error('Nothing received — edit the draft or delete it'); return }
    setActionLoading(true)
    const u = await window.api.purchases.update(v.id, {
      supplier_id: v.supplier_id,
      invoice_number: v.invoice_number || '',
      tp_number: v.tp_number || '',
      tp_date: v.tp_date || '',
      invoice_date: v.invoice_date,
      due_date: v.due_date || '',
      notes: v.notes || '',
      manual_tp_no: v.manual_tp_no,
      received_date: v.received_date,
      inward_no: v.inward_no,
      inward_date: v.inward_date,
      paid_amount: v.paid_amount,
      discount_amount: v.discount_amount,
      tcs_percent: v.tcs_percent,
      extra_charges: v.extra_charges,
      transporter_name: v.transporter_name,
      transporter_address: v.transporter_address,
      transporter_route: v.transporter_route,
      vehicle_no: v.vehicle_no,
      driver_name: v.driver_name,
      driver_mobile: v.driver_mobile,
      driver_license: v.driver_license,
      transporter_city: v.transporter_city,
      excise_exempt: v.excise_exempt,
      items,
    })
    setActionLoading(false)
    if (!u?.success) { toast.error(u?.error || 'Could not save received quantities'); return }
    const refreshed = await window.api.purchases.getById(v.id)
    if (refreshed) setViewing(refreshed)
    if (needsTp(refreshed)) {
      setTpEdit({ purchase_id: v.id, tp_number: '', tp_date: today, thenConfirm: true, draftExempt: true })
      return
    }
    doStatus(v.id, 'confirmed', 'Received & posted — stock updated!')
  }

  // Mark a draft as direct (no TP) and confirm — for the confirm guard.
  const markExemptAndConfirm = async () => {
    setActionLoading(true)
    const full = await window.api.purchases.getById(tpEdit.purchase_id)
    if (!full) { setActionLoading(false); toast.error('Could not load the purchase'); return }
    const u = await window.api.purchases.update(tpEdit.purchase_id, {
      ...full,
      excise_exempt: 1,
      items: (full.items || []).map(it => ({
        ...it,
        ordered_qty: it.ordered_qty ?? it.quantity,
        total_amount: Number(it.quantity) * (Number(it.rate) || 0),
      })),
    })
    setActionLoading(false)
    if (!u?.success) { toast.error(u?.error || 'Could not mark direct'); return }
    setTpEdit(null)
    await doStatus(tpEdit.purchase_id, 'confirmed', 'Purchase confirmed & inventory updated!')
  }
  // Pay = record the actual payment — amount (partial allowed), method,
  // date + refs. The money-out lands in the expense register automatically,
  // and a cash payment hits the open shift's drawer. Supplier bank/UPI
  // details prefill from the supplier master.
  const askPaid = (p) => {
    const sup = suppliers.find(s => String(s.id) === String(p.supplier_id)) || {}
    const bal = Math.max(0, (Number(p.total_amount) || 0) - paidOf(p))
    const isKb = String(p.invoice_number || '').startsWith('KB-')
    setPayModal({
      purchase: p,
      amount: bal > 0 ? String(bal) : '',
      method: isKb ? 'cash' : 'bank',
      paid_date: today,
      bank_account: sup.bank_account || '', ifsc: sup.ifsc || '',
      upi_id: sup.upi_id || '', txn_ref: '',
    })
  }

  const confirmPay = async () => {
    const m = payModal
    if (!(Number(m.amount) > 0)) { toast.error('Enter a payment amount'); return }
    setActionLoading(true)
    const r = await window.api.purchases.recordPayment(m.purchase.id, {
      amount: Number(m.amount),
      payment_method: m.method,
      paid_date: m.paid_date,
      bank_account: m.bank_account, ifsc: m.ifsc,
      upi_id: m.upi_id, txn_ref: m.txn_ref,
      created_by: user?.id,
    })
    setActionLoading(false)
    if (!r?.success) { toast.error(r?.error || 'Payment failed'); return }
    toast.success(`Payment recorded — ${r.expense_number || 'money-out booked'}${r.status === 'paid' ? ' · bill settled' : ' · partial'}`)
    setPayModal(null); setViewing(null)
    load()
  }
  const askCancel = (p) => setConfirm({
    title: 'Cancel this purchase?',
    message: 'Stock inward will be reversed via reversal movements (originals preserved).',
    label: 'Cancel Purchase',
    run: () => doStatus(p.id, 'cancelled', 'Purchase cancelled — stock inward reversed'),
  })
  const askDelete = (p) => setConfirm({
    title: 'Delete this draft?',
    message: 'The draft and its items will be permanently removed.',
    label: 'Delete',
    run: () => doDelete(p.id),
  })

  // Per-row action buttons by status.
  const RowActions = ({ p }) => (
    <div className="flex items-center justify-end gap-0.5">
      <button onClick={(e) => { e.stopPropagation(); openView(p) }} title="View bill"
        className="p-1.5 rounded text-slate-500 hover:bg-slate-100 transition-colors"><Eye className="w-4 h-4" /></button>
      {p.status === 'draft' && (
        <>
          <button onClick={(e) => { e.stopPropagation(); openEdit(p) }} title="Edit draft — opens in Purchase Entry"
            className="p-1.5 rounded text-sky-600 hover:bg-sky-50 transition-colors"><Pencil className="w-4 h-4" /></button>
          <button onClick={(e) => { e.stopPropagation(); askConfirm(p) }} title="Confirm & post stock"
            className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 transition-colors"><CheckCircle className="w-4 h-4" /></button>
          <button onClick={(e) => { e.stopPropagation(); askDelete(p) }} title="Delete draft"
            className="p-1.5 rounded text-red-500 hover:bg-red-50 transition-colors"><Trash2 className="w-4 h-4" /></button>
        </>
      )}
      {p.status === 'confirmed' && (
        <>
          <button onClick={(e) => { e.stopPropagation(); setTpEdit({ purchase_id: p.id, tp_number: p.tp_number || '', tp_date: p.tp_date || today }) }} title="Edit TP"
            className="p-1.5 rounded text-indigo-600 hover:bg-indigo-50 transition-colors"><FileText className="w-4 h-4" /></button>
          <button onClick={(e) => { e.stopPropagation(); askPaid(p) }} title="Mark paid"
            className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 transition-colors"><IndianRupee className="w-4 h-4" /></button>
          <button onClick={(e) => { e.stopPropagation(); askCancel(p) }} title="Cancel purchase (reverses stock)"
            className="p-1.5 rounded text-red-500 hover:bg-red-50 transition-colors"><XCircle className="w-4 h-4" /></button>
        </>
      )}
      {p.status === 'paid' && (
        <button onClick={(e) => { e.stopPropagation(); setTpEdit({ purchase_id: p.id, tp_number: p.tp_number || '', tp_date: p.tp_date || today }) }} title="Edit TP"
          className="p-1.5 rounded text-indigo-600 hover:bg-indigo-50 transition-colors"><FileText className="w-4 h-4" /></button>
      )}
    </div>
  )

  const hasFilters = search || statusFilter !== 'all' || supplierFilter || dateFrom || dateTo

  // Unified export doc — mirrors the filtered register table exactly.
  const registerDoc = reportDoc({
    title: 'Purchase Register',
    subtitle: 'All supplier invoices & transport permits',
    landscape: true,
    meta: [
      ...(statusFilter !== 'all' ? [['Status', statusFilter]] : []),
      ...(supplierFilter ? [['Supplier', suppliers.find(s => String(s.id) === supplierFilter)?.name || supplierFilter]] : []),
      ...(dateFrom || dateTo ? [['Period', `${dateFrom || '…'} to ${dateTo || '…'}`]] : []),
      ...(search.trim() ? [['Search', search.trim()]] : []),
      ['Bills', filtered.length],
      ['Total', `${currency}${totals.amount.toFixed(2)}`],
    ],
    head: [
      { label: 'Invoice' }, { label: 'TP No' }, { label: 'Supplier' }, { label: 'Date' },
      { label: 'Items', right: true }, { label: 'Total', right: true },
      { label: 'Paid', right: true }, { label: 'Balance', right: true }, { label: 'Status' },
    ],
    rows: filtered.map(p => {
      const paid = paidOf(p)
      const bal = (Number(p.total_amount) || 0) - paid
      return [
        p.invoice_number || `PO-${String(p.id).padStart(4, '0')}`,
        p.excise_exempt ? 'DIRECT' : (p.tp_number || '—'),
        p.supplier_name || '—',
        p.invoice_date || '—',
        p.item_count ?? '—',
        `${currency}${Number(p.total_amount).toFixed(2)}`,
        paid > 0 ? `${currency}${paid.toFixed(2)}` : '—',
        p.status === 'cancelled' ? '—' : `${currency}${bal.toFixed(2)}`,
        p.status,
      ]
    }),
    foot: [[
      'Total', '', '', '', '',
      `${currency}${totals.amount.toFixed(2)}`,
      `${currency}${totals.paid.toFixed(2)}`,
      `${currency}${(totals.amount - totals.paid).toFixed(2)}`,
      '',
    ]],
  })

  return (
    <div className="flex flex-col h-full">
      <TopBar title="Purchase History" subtitle="every bill — view, edit drafts, post, pay, cancel"
        actions={
          <div className="flex items-center gap-2">
            <ExportMenu doc={registerDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            <button onClick={() => navigate('/suppliers')} title="Suppliers — vendors, dues & payments"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-gray-200 hover:border-teal-300 hover:bg-teal-50 text-xs font-bold text-gray-700 shadow-sm transition-colors">
              <Truck className="w-3.5 h-3.5" /> Suppliers
            </button>
            <Button size="sm" icon={Plus} onClick={() => navigate('/purchases')}>New Bill</Button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-4" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }}>
        <div className="max-w-7xl mx-auto space-y-3">

          {/* Filters */}
          <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={navKey}
                placeholder="Invoice, TP or supplier… (↑↓ Enter)"
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            <div className="flex items-center gap-1">
              {['all', 'draft', 'confirmed', 'paid', 'cancelled'].map(s => (
                <button key={s} onClick={() => setStatusFilter(s)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                    statusFilter === s ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                  {s === 'all' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
            <select value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}
              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 max-w-[160px]">
              <option value="">All suppliers</option>
              {suppliers.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
            </select>
            <div className="flex items-center gap-1 text-xs text-gray-500">
              <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
              <span>–</span>
              <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            {hasFilters && (
              <button onClick={() => { setSearch(''); setStatusFilter('all'); setSupplierFilter(''); setDateFrom(''); setDateTo('') }}
                className="text-[11px] font-semibold text-amber-600 hover:text-amber-700">Clear</button>
            )}
            <span className="flex-1" />
            <div className="flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-slate-100 text-slate-600 border border-slate-200">{filtered.length} BILL{filtered.length !== 1 ? 'S' : ''}</span>
              <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200">{currency}{totals.amount.toFixed(2)}</span>
              {totals.amount - totals.paid > 0.005 && (
                <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-red-50 text-red-600 border border-red-200">DUE {currency}{(totals.amount - totals.paid).toFixed(2)}</span>
              )}
            </div>
          </div>

          {/* Awaiting review — drafts pinned above the history table so a
              TP import is never invisible. */}
          {drafts.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 overflow-hidden">
              <div className="px-4 py-2 flex items-center gap-2 border-b border-amber-200">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                  Awaiting review ({drafts.length}) — drafts don't post stock until confirmed
                </span>
              </div>
              {drafts.map(p => (
                <div key={p.id} className="flex items-center gap-3 px-4 py-2 border-t border-amber-100 first:border-t-0 hover:bg-amber-100/50 transition-colors">
                  <span className="font-mono text-[12px] font-bold text-gray-900">
                    {p.tp_number || p.invoice_number || `PO-${String(p.id).padStart(4, '0')}`}
                  </span>
                  {purchaseSource(p) === 'tp' && <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">TP</span>}
                  <span className="text-[12px] text-gray-600 truncate flex-1">{p.supplier_name || '—'}</span>
                  <span className="text-[11px] font-bold text-gray-400 whitespace-nowrap">{p.item_count ?? '—'} items</span>
                  <span className="text-[12px] font-extrabold text-gray-900 tabular-nums whitespace-nowrap">{currency}{Number(p.total_amount || 0).toFixed(2)}</span>
                  <button onClick={() => openEdit(p)}
                    className="text-[11px] font-extrabold text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1 hover:bg-sky-100 transition-colors">
                    Review
                  </button>
                  <button onClick={() => askConfirm(p)}
                    className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 hover:bg-emerald-100 transition-colors">
                    Confirm &amp; Post
                  </button>
                  <button onClick={() => askDelete(p)} title="Delete draft"
                    className="p-1 rounded text-red-500 hover:bg-red-50 transition-colors">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Table */}
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
            {loading ? (
              <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
            ) : filtered.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={ShoppingCart} title={t('purchases.noPurchases')} description={t('purchases.noPurchasesDesc')}
                  action={() => navigate('/purchases')} actionLabel={t('purchases.recordFirstPurchase')} actionIcon={Plus} />
              </div>
            ) : (
              <table className="w-full">
                <thead>
                  <tr className="bg-slate-700 text-white">
                    {['Invoice', 'TP No', 'Supplier', 'Date', 'Items', 'Total', 'Paid', 'Balance', 'Status', ''].map((h, i) => (
                      <th key={i} className={`px-3 py-2.5 text-[11px] font-extrabold uppercase tracking-wider sticky top-0 bg-slate-700 z-10 ${['Total','Paid','Balance'].includes(h) ? 'text-right' : h === 'Items' ? 'text-center' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map((p, nIdx) => {
                    const paid = paidOf(p)
                    const bal = (Number(p.total_amount) || 0) - paid
                    return (
                      <tr key={p.id} data-row-idx={nIdx} onClick={() => openView(p)} className={`cursor-pointer group ${nIdx === highlightedIdx ? ROW_BAND : 'hover:bg-amber-50/40'}`}>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[12.5px] font-bold text-gray-900 font-mono">{p.invoice_number || `PO-${String(p.id).padStart(4, '0')}`}</span>
                            {purchaseSource(p) === 'tp' && <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">TP</span>}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          {p.excise_exempt
                            ? <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">DIRECT</span>
                            : <span className="text-xs font-semibold text-gray-700 font-mono">{p.tp_number || '—'}</span>}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold text-gray-800">{p.supplier_name || '—'}</td>
                        <td className="px-3 py-2.5 text-xs text-gray-500">{p.invoice_date || '—'}</td>
                        <td className="px-3 py-2.5 text-center text-xs font-bold text-gray-600">{p.item_count ?? '—'}</td>
                        <td className="px-3 py-2.5 text-right text-xs font-extrabold text-gray-900 tabular-nums">{currency}{Number(p.total_amount).toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-right text-xs font-semibold text-emerald-700 tabular-nums">{paid > 0 ? `${currency}${paid.toFixed(2)}` : '—'}</td>
                        <td className={`px-3 py-2.5 text-right text-xs font-bold tabular-nums ${bal > 0.005 && p.status !== 'cancelled' ? 'text-red-600' : 'text-gray-400'}`}>
                          {p.status === 'cancelled' ? '—' : `${currency}${bal.toFixed(2)}`}
                        </td>
                        <td className="px-3 py-2.5"><StatusBadge status={p.status} /></td>
                        <td className="px-3 py-2.5"><RowActions p={p} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* ============ VIEW MODAL — read-only bill detail ============ */}
      <Modal isOpen={!!viewing} onClose={() => setViewing(null)} size="3xl"
        title={viewing ? `${viewing.invoice_number || `PO-${String(viewing.id).padStart(4, '0')}`} — ${viewing.supplier_name || ''}` : ''}
        footer={viewing && (
          <div className="flex items-center gap-2 w-full">
            <StatusBadge status={viewing.status} />
            <span className="flex-1" />
            {viewing.status === 'draft' && (
              <>
                <Button variant="secondary" size="sm" icon={Pencil} onClick={() => { setViewing(null); openEdit(viewing) }}>Edit Draft</Button>
                <Button size="sm" icon={CheckCircle} loading={actionLoading} onClick={receiveAndPost}>Receive &amp; Post</Button>
                <Button variant="danger" size="sm" icon={Trash2} onClick={() => askDelete(viewing)}>Delete</Button>
              </>
            )}
            {viewing.status === 'confirmed' && (
              <>
                <Button variant="secondary" size="sm" icon={FileText} onClick={() => setTpEdit({ purchase_id: viewing.id, tp_number: viewing.tp_number || '', tp_date: viewing.tp_date || today })}>Edit TP</Button>
                <Button size="sm" icon={IndianRupee} onClick={() => askPaid(viewing)}>Mark Paid</Button>
                <Button variant="danger" size="sm" icon={XCircle} onClick={() => askCancel(viewing)}>Cancel Bill</Button>
              </>
            )}
            {viewing.status === 'paid' && (
              <Button variant="secondary" size="sm" icon={FileText} onClick={() => setTpEdit({ purchase_id: viewing.id, tp_number: viewing.tp_number || '', tp_date: viewing.tp_date || today })}>Edit TP</Button>
            )}
          </div>
        )}
      >
        {viewing && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">{t('purchases.supplier')}</span><div className="font-bold">{viewing.supplier_name || '—'}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">TP No</span><div className="font-bold font-mono">{viewing.tp_number || '—'}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">TP Date</span><div className="font-bold">{viewing.tp_date || '—'}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Bill Date</span><div className="font-bold">{viewing.invoice_date || '—'}</div></div>
              {viewing.manual_tp_no && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Manual TP</span><div className="font-bold font-mono">{viewing.manual_tp_no}</div></div>}
              {viewing.inward_no && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Inward</span><div className="font-bold">{viewing.inward_no}{viewing.inward_date ? ` · ${viewing.inward_date}` : ''}</div></div>}
              {viewing.transporter_name && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Transporter</span><div className="font-bold">{viewing.transporter_name}{viewing.vehicle_no ? ` · ${viewing.vehicle_no}` : ''}</div></div>}
              {(viewing.status === 'paid' || paidOf(viewing) > 0) && (
                <div><span className="text-[11px] font-bold text-gray-400 uppercase">Payment</span>
                  <div className="font-bold text-emerald-700">
                    {currency}{paidOf(viewing).toFixed(2)}{viewing.paid_date ? ` · ${viewing.paid_date}` : ''}{viewing.payment_method ? ` · ${viewing.payment_method.toUpperCase()}` : ''}
                  </div>
                </div>)}
              {viewing.notes && <div className="col-span-2"><span className="text-[11px] font-bold text-gray-400 uppercase">Remark</span><div className="font-semibold text-gray-700">{viewing.notes}</div></div>}
            </div>

            {viewing.status === 'confirmed' || viewing.status === 'paid' ? (
              <div className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                POSTED — stock added to store stock on confirmation.
              </div>
            ) : viewing.status === 'cancelled' ? (
              <div className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                Cancelled — stock was reversed via reversal movements.
              </div>
            ) : (
              <div className="text-[11px] font-semibold text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                Draft — no stock movement yet. Fully editable until confirmed.
              </div>
            )}

            <div className="rounded-lg border border-gray-200 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                    <th className="px-3 py-2 text-left w-8">#</th>
                    <th className="px-3 py-2 text-left">{t('purchases.item')}</th>
                    {viewing.status === 'draft' && <th className="px-3 py-2 text-right w-16">Ordered</th>}
                    <th className="px-3 py-2 text-right w-20">{viewing.status === 'draft' ? 'Received' : t('purchases.qty')}</th>
                    {viewing.status === 'draft' && <th className="px-3 py-2 text-right w-14">Δ</th>}
                    <th className="px-3 py-2 text-right w-24">{t('purchases.rate')}</th>
                    <th className="px-3 py-2 text-right w-16">TP</th>
                    <th className="px-3 py-2 text-right w-24">{t('purchases.total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {viewing.items?.map((item, i) => {
                    const isDraft = viewing.status === 'draft'
                    const ordered = item.ordered_qty ?? item.quantity
                    const recvQ = isDraft ? (recv[item.id ?? i] ?? String(item.quantity)) : String(item.quantity)
                    const delta = isDraft ? (Number(recvQ) || 0) - (Number(ordered) || 0) : 0
                    const recvTotal = (Number(recvQ) || 0) * (Number(item.rate) || 0)
                    return (
                      <tr key={i} className={isDraft && delta !== 0 ? 'bg-amber-50/50' : ''}>
                        <td className="px-3 py-2 text-gray-400 font-mono">{i + 1}</td>
                        <td className="px-3 py-2 font-semibold text-gray-900">{item.item_name}</td>
                        {isDraft && (
                          <td className="px-3 py-2 text-right font-bold text-gray-500 tabular-nums">
                            {ordered}
                            {Number(item.case_size || item.item_case_size || item.item_conversion_qty) > 0 && ordered > 0 && (
                              <span className="block text-[10px] font-semibold text-gray-400">{+(ordered / (item.case_size || item.item_case_size || item.item_conversion_qty)).toFixed(2)} cs</span>
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2 text-right font-bold tabular-nums">
                          {isDraft ? (
                            <input type="number" min="0" step="1" value={recvQ}
                              onChange={e => setRecv(r => ({ ...r, [item.id ?? i]: e.target.value }))}
                              className="w-16 text-right font-bold border border-gray-200 rounded px-1.5 py-0.5 outline-none focus:border-amber-500" />
                          ) : (
                            <>{item.quantity} <span className="text-[11px] font-normal text-gray-400">{item.unit}</span></>
                          )}
                        </td>
                        {isDraft && (
                          <td className={`px-3 py-2 text-right font-extrabold tabular-nums ${delta > 0 ? 'text-emerald-600' : delta < 0 ? 'text-rose-600' : 'text-gray-300'}`}>
                            {delta > 0 ? `+${delta}` : delta < 0 ? delta : '—'}
                          </td>
                        )}
                        <td className="px-3 py-2 text-right tabular-nums">{currency}{Number(item.rate).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono text-[11px]">{item.tp_no || '—'}</td>
                        <td className="px-3 py-2 text-right font-extrabold tabular-nums">{currency}{(isDraft ? recvTotal : Number(item.total_amount)).toFixed(2)}</td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 bg-gray-50/60">
                    <td colSpan={viewing.status === 'draft' ? 7 : 5} className="px-3 py-2 font-bold text-right text-gray-900">{t('purchases.grandTotal')}</td>
                    <td className="px-3 py-2 font-extrabold text-right text-amber-600 tabular-nums">
                      {currency}{(viewing.status === 'draft'
                        ? (viewing.items || []).reduce((s, item, i) => s + (Number(recv[item.id ?? i] ?? item.quantity) || 0) * (Number(item.rate) || 0), 0)
                        : Number(viewing.total_amount)).toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {viewing.status === 'draft' && (
              <div className="text-[11px] text-gray-400 -mt-2">
                Received defaults to what was ordered — type what actually came. Amber rows differ. Zero = didn't arrive (drops off the bill).
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* ============ TP EDIT MODAL ============ */}
      <Modal isOpen={!!tpEdit} onClose={() => setTpEdit(null)} onEnter={saveTpEdit} title={tpEdit?.thenConfirm ? 'TP needed to confirm' : 'Edit TP Details'} size="sm"
        footer={<>
          <Button variant="secondary" onClick={() => setTpEdit(null)}>{t('common.cancel')}</Button>
          {tpEdit?.draftExempt && (
            <Button variant="secondary" onClick={markExemptAndConfirm} disabled={actionLoading}>No TP — direct</Button>
          )}
          <Button onClick={saveTpEdit} disabled={actionLoading}>{tpEdit?.thenConfirm ? 'Save TP & Post' : 'Save TP'}</Button>
        </>}
      >
        {tpEdit && (
          <div className="space-y-3">
            {tpEdit.thenConfirm && (
              <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                This bill has liquor lines and no TP — enter the TP number, or mark it No&nbsp;TP/direct (stays out of the excise register).
              </div>
            )}
            <Input label="TP Number" value={tpEdit.tp_number} onChange={e => setTpEdit(f => ({ ...f, tp_number: e.target.value }))} />
            <Input label="TP Date" type="date" value={tpEdit.tp_date} onChange={e => setTpEdit(f => ({ ...f, tp_date: e.target.value }))} />
          </div>
        )}
      </Modal>

      {/* ============ PAY MODAL — real money-out capture ============ */}
      <Modal isOpen={!!payModal} onClose={() => setPayModal(null)} onEnter={confirmPay} size="sm"
        title={`Pay — ${payModal?.purchase?.invoice_number || `PO-${String(payModal?.purchase?.id || 0).padStart(4, '0')}`}`}
        footer={<>
          <Button variant="secondary" onClick={() => setPayModal(null)}>{t('common.cancel')}</Button>
          <Button onClick={confirmPay} disabled={actionLoading || !(Number(payModal?.amount) > 0) || !payModal?.paid_date} loading={actionLoading}>Record Payment</Button>
        </>}
      >
        {payModal && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Bill <b>{currency}{Number(payModal.purchase.total_amount).toFixed(2)}</b> to <b>{payModal.purchase.supplier_name || 'Supplier'}</b>
              {' '}· balance <b className="text-rose-600">{currency}{Math.max(0, Number(payModal.purchase.total_amount) - paidOf(payModal.purchase)).toFixed(2)}</b>.
            </p>
            <Input label={`Amount (${currency}) — full or partial`} type="number" min="0" step="0.01" value={payModal.amount}
              onChange={e => setPayModal(p => ({ ...p, amount: e.target.value }))} autoFocus />
            <div>
              <div className="text-[11px] font-bold text-gray-500 mb-1">Paid via</div>
              <div className="flex gap-1.5">
                {[['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank']].map(([k, l]) => (
                  <button key={k} type="button"
                    onClick={() => setPayModal(p => ({ ...p, method: k }))}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-extrabold uppercase border transition-colors ${
                      payModal.method === k ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-500 border-gray-200 hover:border-emerald-300 hover:text-emerald-700'}`}>
                    {l}
                  </button>
                ))}
              </div>
              {payModal.method === 'cash'
                ? <p className="text-[11px] text-amber-600 font-semibold mt-1">Comes out of today's cash drawer.</p>
                : <p className="text-[11px] text-sky-600 font-semibold mt-1">Paid outside the drawer — does not touch cash.</p>}
            </div>
            <Input label="Paid on (money left on)" type="date" value={payModal.paid_date}
              onChange={e => setPayModal(p => ({ ...p, paid_date: e.target.value }))} />
            {payModal.method === 'bank' && (
              <div className="grid grid-cols-2 gap-3">
                <Input label="Account No." value={payModal.bank_account}
                  onChange={e => setPayModal(p => ({ ...p, bank_account: e.target.value }))} />
                <Input label="IFSC" value={payModal.ifsc} maxLength={11}
                  onChange={e => setPayModal(p => ({ ...p, ifsc: e.target.value.toUpperCase() }))} />
              </div>
            )}
            {['bank', 'upi'].includes(payModal.method) && (
              <Input label="UPI ID" value={payModal.upi_id}
                onChange={e => setPayModal(p => ({ ...p, upi_id: e.target.value }))} placeholder="payee@bank (if used)" />
            )}
            {payModal.method !== 'cash' && (
              <Input label={payModal.method === 'card' ? 'Card / Txn Ref' : 'UTR / Txn Ref'} value={payModal.txn_ref}
                onChange={e => setPayModal(p => ({ ...p, txn_ref: e.target.value }))} placeholder="Transfer reference no." />
            )}
            <p className="text-[11px] text-gray-400">
              Books a Supplier Payment expense — visible in the expense register, EOD and cash book.
            </p>
          </div>
        )}
      </Modal>

      {/* ============ CONFIRM DIALOG ============ */}
      <ConfirmDialog isOpen={!!confirm} onClose={() => setConfirm(null)} onConfirm={confirm?.run}
        title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} loading={actionLoading} />
    </div>
  )
}
