import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useLocation } from 'react-router-dom'
import { ChefHat, Wine, RefreshCw, Clock, History, CheckCircle, Armchair, Bike, ShoppingBag, UtensilsCrossed, User, Printer, X, Eye, Ban, Undo2, RotateCcw } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Modal } from '../components/Modal'
import { EmptyState } from '../components/EmptyState'
import { PaymentBadge } from '../components/shared/PaymentBadge'
import { FilterChips } from '../components/shared/FilterChips'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { ReturnModal } from '../components/ReturnModal'
import { AskOwnerButton } from '../components/AskOwnerButton'
import { reportDoc } from '../utils/reportDoc'
import { ROW_BAND } from '../utils/rowNav'
import { format, formatDistanceToNow, parseISO } from 'date-fns'

function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

// Label for the order source: table number for dine-in, type for quick orders
const orderLabel = (row) => {
  if (row.table_number) return <span className="inline-flex items-center gap-1"><Armchair className="w-3.5 h-3.5 text-gray-400" />{row.table_number}</span>
  if (row.order_type === 'delivery') return <span className="inline-flex items-center gap-1"><Bike className="w-3.5 h-3.5 text-gray-400" />Delivery</span>
  if (row.order_type === 'takeaway') return <span className="inline-flex items-center gap-1"><ShoppingBag className="w-3.5 h-3.5 text-gray-400" />Takeaway</span>
  return <span className="inline-flex items-center gap-1"><ShoppingBag className="w-3.5 h-3.5 text-gray-400" />Quick</span>
}

const KOT_FLOW = { new: 'preparing', preparing: 'ready', ready: 'delivered' }
const KOT_ACTION = { new: 'Start', preparing: 'Ready', ready: 'Delivered' }
const BAR_FLOW = { new: 'preparing', preparing: 'ready', ready: 'served' }
const BAR_ACTION = { new: 'Start', preparing: 'Ready', ready: 'Served' }

const STATUS_STYLE = {
  new: 'bg-red-100 text-red-700 border-red-200',
  preparing: 'bg-amber-100 text-amber-700 border-amber-200',
  ready: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  delivered: 'bg-gray-100 text-gray-500 border-gray-200',
  served: 'bg-gray-100 text-gray-500 border-gray-200',
}

// Minutes elapsed since the ticket was created (drives urgency colour)
const elapsedMinutes = (createdAt) => {
  if (!createdAt) return 0
  const ms = Date.now() - parseISO(createdAt).getTime()
  return Math.max(0, Math.floor(ms / 60000))
}
// Urgency colour for elapsed time — visual emphasis only, no new state
const elapsedStyle = (mins) =>
  mins >= 20 ? 'text-red-600' : mins >= 10 ? 'text-amber-600' : 'text-gray-400'

// Live ticket card shared by Kitchen and Bar tabs
function TicketCard({ ticket, kind, onAdvance, onReprint }) {
  const flow = kind === 'kot' ? KOT_FLOW : BAR_FLOW
  const actions = kind === 'kot' ? KOT_ACTION : BAR_ACTION
  const next = flow[ticket.status]
  const mins = elapsedMinutes(ticket.created_at)
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
      <div className="flex items-start justify-between mb-2">
        <div>
          <div className="text-sm font-extrabold text-gray-900">
            {kind === 'kot' ? ticket.ticket_number : `BAR-${String(ticket.id).padStart(4, '0')}`}
          </div>
          <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-1.5">
            <span>{orderLabel(ticket)}</span>
            {ticket.floor_name && <span>· {ticket.floor_name}</span>}
          </div>
        </div>
        <span className={`text-[11px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${STATUS_STYLE[ticket.status] || STATUS_STYLE.new}`}>
          {ticket.status}
        </span>
      </div>
      <div className="border-t border-gray-100 pt-2 space-y-1">
        {(ticket.items || []).map((item, i) => {
          const overridden = !!item.price_overridden && item.original_price != null && item.unit_price != null
          const diff = overridden ? (item.unit_price - item.original_price) : 0
          return (
            <div key={i} className={`flex justify-between text-[13px] text-gray-700 ${overridden ? 'bg-rose-50 border border-rose-200 rounded-md px-1.5 py-0.5 -mx-1.5' : ''}`}>
              <span className="flex items-center gap-1.5 min-w-0">
                {kind === 'kot'
                  ? <UtensilsCrossed className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                  : <Wine className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />}
                <span className="truncate">{item.item_name}</span>
                {item.peg_size && <span className="ml-1 text-[11px] text-gray-500 bg-gray-100 rounded px-1 flex-shrink-0">{item.peg_size}</span>}
                {overridden && (
                  <span
                    className="ml-1 flex-shrink-0 text-[11px] font-extrabold text-rose-700 bg-rose-100 border border-rose-200 rounded px-1"
                    title={`Rate overridden: ${fmtPrice(item.original_price)} → ${fmtPrice(item.unit_price)} each`}
                  >
                    {fmtPrice(item.original_price)}→{fmtPrice(item.unit_price)}
                    {` (${diff >= 0 ? '+' : '−'}₹${Math.abs(diff * item.quantity).toFixed(0)})`}
                  </span>
                )}
              </span>
              <span className="font-bold text-gray-500 text-xs flex-shrink-0">×{item.quantity}</span>
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-between mt-3">
        <span className={`flex items-center gap-1 text-[11px] font-bold ${elapsedStyle(mins)}`}>
          <Clock className="w-3 h-3" />
          {ticket.created_at ? formatDistanceToNow(parseISO(ticket.created_at), { addSuffix: true }) : '—'}
        </span>
        <span className="flex items-center gap-1.5">
          <button
            onClick={() => onReprint(ticket.id)}
            title="Reprint ticket"
            className="w-7 h-7 rounded-lg flex items-center justify-center bg-slate-100 text-slate-600 hover:bg-indigo-500 hover:text-white transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
          {next && (
            <button
              onClick={() => onAdvance(ticket.id, next)}
              className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-500 hover:bg-indigo-600 rounded-lg transition-colors flex items-center gap-1"
            >
              <CheckCircle className="w-3.5 h-3.5" /> {actions[ticket.status]}
            </button>
          )}
        </span>
      </div>
    </div>
  )
}

export function ServiceBoard() {
  const toast = useToast()
  const t = useT()
  const location = useLocation()
  const { user } = useAuthStore()
  // Role-aware default: kitchen staff land on Kitchen, bar staff on Bar.
  // Other roles keep the route-driven default. No tabs are hidden.
  const role = user?.role
  const isOwner = role === 'owner'
  // /history just lands on the History tab — same unified screen as /kitchen and /bar
  const initialTab =
    location.pathname === '/history' ? 'history'
    : location.pathname === '/bar' ? 'bar'
    : role === 'kitchen' ? 'kitchen'
    : role === 'bar' ? 'bar'
    : 'kitchen'
  const [tab, setTab] = useState(initialTab)

  const [kots, setKots] = useState([])
  const [barOrders, setBarOrders] = useState([])
  const [history, setHistory] = useState([]) 
  const [loading, setLoading] = useState(true)
  const [viewBill, setViewBill] = useState(null)
  const [viewBillLoading, setViewBillLoading] = useState(false)
  // Owner bill void — PIN-gated; confirmVoid sends it to the main process
  const [voidAsk, setVoidAsk] = useState(null) // {billId, billNumber, reopen}
  const [voidPin, setVoidPin] = useState('')
  const [voidReason, setVoidReason] = useState('')
  const [voidBusy, setVoidBusy] = useState(false)
  // Sales return — credit-note flow; ReturnModal owns the item pick + owner
  // PIN and calls billing:returnItems server-side.
  const [returnBill, setReturnBill] = useState(null)

  const today = format(new Date(), 'yyyy-MM-dd') // local date — toISOString is UTC
  // Sticky filters — restore last selection so a returning user sees the same view
  const saved = (() => { try { return JSON.parse(localStorage.getItem('sbHistoryFilters') || '{}') } catch { return {} } })()
  const [dateFrom, setDateFrom] = useState(saved.dateFrom || today)
  const [dateTo, setDateTo] = useState(saved.dateTo || today)
  const [quickRange, setQuickRange] = useState(saved.quickRange || 'today')
  // Record type — the primary split: everything, bills only, KOTs only, BOTs only
  const [recordType, setRecordType] = useState(saved.recordType || 'all')
  const [kindFilter, setKindFilter] = useState(saved.kindFilter || 'all')
  const [payFilter, setPayFilter] = useState(saved.payFilter || 'all')
  // Bill flags — rate-changed lines (price_overridden) or discounted bills.
  const [flagsFilter, setFlagsFilter] = useState(saved.flagsFilter || 'all')
  const [search, setSearch] = useState('')
  // Single-day by default; range mode reveals the 'to' picker
  const [rangeOn, setRangeOn] = useState((saved.dateFrom || today) !== (saved.dateTo || today))

  // Persist filter selection across the session
  useEffect(() => {
    try { localStorage.setItem('sbHistoryFilters', JSON.stringify({ dateFrom, dateTo, quickRange, recordType, kindFilter, payFilter, flagsFilter })) } catch {}
  }, [dateFrom, dateTo, quickRange, recordType, kindFilter, payFilter, flagsFilter])

  // Quick-range chips set both dates; 'custom' leaves them for the pickers
  const applyQuickRange = (key) => {
    setQuickRange(key)
    const t = new Date()
    const iso = (d) => format(d, 'yyyy-MM-dd') // local date — toISOString is UTC
    if (key === 'today') { setDateFrom(iso(t)); setDateTo(iso(t)); setRangeOn(false) }
    else if (key === 'yesterday') { const y = new Date(t); y.setDate(y.getDate() - 1); setDateFrom(iso(y)); setDateTo(iso(y)); setRangeOn(false) }
    else if (key === '7d') { const s = new Date(t); s.setDate(s.getDate() - 6); setDateFrom(iso(s)); setDateTo(iso(t)); setRangeOn(true) }
    else if (key === 'month') { const s = new Date(t.getFullYear(), t.getMonth(), 1); setDateFrom(iso(s)); setDateTo(iso(t)); setRangeOn(true) }
  }

  const loadLive = useCallback(async () => {
    try {
      // 'all' date — the live queue is every undelivered ticket; an overnight
      // pending KOT must still show next morning, not vanish at midnight.
      const [k, b] = await Promise.all([
        window.api.kot.getAll('all', 'all'),
        window.api.bar.getAll('all', 'all'),
      ])
      setKots(k || [])
      setBarOrders(b || [])
    } catch (e) {
      toast.error('Failed to load live orders')
    }
  }, [toast])

  const loadHistory = useCallback(async () => {
    try {
      const range = { from: dateFrom, to: dateTo }
      const [food, liquor, kotHist, barHist] = await Promise.all([
        window.api.billing.getKitchenHistory(range),
        window.api.billing.getBarHistory(range),
        window.api.kot.getHistory(range),
        window.api.bar.getHistory(range),
      ])
      // Merge by bill id — a bill can carry both food and liquor items
      const byBill = new Map()
      for (const b of food || []) {
        byBill.set(b.id, { ...b, items: (b.items || []).map(i => ({ ...i, _kind: 'food' })) })
      }
      for (const b of liquor || []) {
        const existing = byBill.get(b.id)
        const liquorItems = (b.items || []).map(i => ({ ...i, _kind: 'liquor' }))
        if (existing) existing.items = [...existing.items, ...liquorItems]
        else byBill.set(b.id, { ...b, items: liquorItems })
      }
      // Kitchen + bar tickets ride the same list as bill-shaped rows — a sent
      // but never-billed order would otherwise be invisible in history.
      // paid_at ← created_at so rows interleave by time and group by day.
      const ticketRow = (t, kind) => ({
        ...t,
        id: `${kind}-${t.id}`, tk_id: t.id, ticket_kind: kind, isTicket: true,
        bill_number: t.ticket_number || `BOT-${String(t.id).padStart(4, '0')}`,
        paid_at: t.created_at,
        grand_total: null,
        est_total: (t.items || []).reduce((s, i) => s + Number(i.quantity || 0) * Number(i.unit_price || 0), 0),
        items: (t.items || []).map(i => ({ ...i, _kind: kind === 'kot' ? 'food' : 'liquor' })),
      })
      const bills = [...byBill.values()]
      // Reverse link: a bill picks up the ticket numbers it consumed so
      // 'KOT-0005' in search finds BILL-0085 too. When an order was voided
      // and re-billed, prefer the live bill as the link target.
      const byOrderId = new Map()
      for (const b of bills) {
        if (!b.order_id) continue
        const prev = byOrderId.get(b.order_id)
        if (!prev || (prev.is_voided && !b.is_voided)) byOrderId.set(b.order_id, b)
      }
      const pushTicket = (t, kind) => {
        const row = ticketRow(t, kind)
        bills.push(row)
        const bill = t.order_id ? byOrderId.get(t.order_id) : null
        // _foldBillId marks the ticket as redundant in the merged 'All' view —
        // its contents already show inside the bill row via linkedTickets.
        if (bill) {
          row._foldBillId = bill.id
          ;(bill.linkedTickets = bill.linkedTickets || []).push({
            kind,
            label: t.ticket_number || `BOT-${String(t.id).padStart(4, '0')}`,
            status: t.status,
          })
        }
      }
      for (const t of kotHist || []) pushTicket(t, 'kot')
      for (const t of barHist || []) pushTicket(t, 'bar')
      bills.sort((a, b) => String(b.paid_at || '').localeCompare(String(a.paid_at || '')))
      setHistory(bills)
    } catch (e) {
      toast.error('Failed to load history')
    }
  }, [dateFrom, dateTo, toast])

  const load = useCallback(async () => {
    setLoading(true)
    await Promise.all([loadLive(), loadHistory()])
    setLoading(false)
  }, [loadLive, loadHistory])

  useEffect(() => { load() }, [load])

  // Instant refresh — 'service-changed' fires on every ticket create/status
  // change and every bill write. Debounced so a burst of advances runs one query.
  useServiceChanged(() => { loadLive(); loadHistory() })

  // Entering the History tab re-reads — otherwise it serves rows cached at mount
  const prevTab = useRef(tab)
  useEffect(() => {
    if (prevTab.current === tab) return
    prevTab.current = tab
    if (tab === 'history') loadHistory()
  }, [tab, loadHistory])

  // Live tabs poll every 15s
  useEffect(() => {
    if (tab === 'history') return
    const id = setInterval(() => { if (document.visibilityState === 'visible') loadLive() }, 15000)
    const onVisible = () => { if (document.visibilityState === 'visible') loadLive() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [tab, loadLive])

  const advance = async (kind, id, status) => {
    const res = kind === 'kot'
      ? await window.api.kot.updateStatus(id, status)
      : await window.api.bar.updateStatus(id, status)
    if (res?.success) {
      await loadLive()
    } else {
      toast.error(res?.error || 'Update failed')
    }
  }

  // Re-fire a ticket to its station printer — lost-paper recovery path.
  const reprintTicket = async (kind, id) => {
    const res = kind === 'kot'
      ? await window.api.kot.reprint(id)
      : await window.api.bar.reprint(id)
    if (res?.success) toast.success('Ticket re-sent to printer')
    else toast.error(res?.error || 'Reprint failed')
  }

  const ticketOnly = recordType === 'kot' || recordType === 'bot'
  const filteredHistory = useMemo(() => {
    return history
      // Kind filter — under food/liquor show only the matching items
      .map(bill => ({
        ...bill,
        items: kindFilter === 'all' ? bill.items : (bill.items || []).filter(i => i._kind === kindFilter)
      }))
      .filter(bill => {
        // Record type — the top-level split between bills and ticket kinds
        if (recordType === 'bills' && bill.isTicket) return false
        if (recordType === 'kot' && !(bill.isTicket && bill.ticket_kind === 'kot')) return false
        if (recordType === 'bot' && !(bill.isTicket && bill.ticket_kind === 'bot')) return false
        if (kindFilter !== 'all' && !(bill.items || []).length) return false
        // Payment + flags are bill concepts — skipped in ticket-only views
        // (the chips are disabled there anyway).
        if (!ticketOnly) {
          if (payFilter === 'khata') {
            if (!(bill.khata_status === 'pending' || bill.khata_status === 'collected')) return false
          } else if (payFilter !== 'all' && (bill.payment_method !== payFilter || bill.khata_status === 'pending' || bill.khata_status === 'collected')) {
            // Khata bills store payment_method='cash' — exclude them from tender
            // filters so 'cash' means actual cash received, not credit sales.
            return false
          }
          // Flags — rate-changed any line or a discounted bill. Both flags
          // already ride the payload (price_overridden on items, discount_amount
          // on the bill), so this filter is purely client-side.
          if (flagsFilter === 'ratechanged' && !(bill.items || []).some(i => i.price_overridden)) return false
          if (flagsFilter === 'discounted' && !(Number(bill.discount_amount) > 0)) return false
        }
        if (search.trim()) {
          const q = search.trim().toLowerCase()
          // Bill identity + every item's name/barcode/short-code — scanning a
          // bottle or typing a dish name lands on the bill it was sold on.
          const itemHay = (bill.items || [])
            .map(i => `${i.item_name || ''} ${i.barcode || ''} ${i.inv_barcode || ''} ${i.short_code || ''} ${i.scm_item_code || ''}`)
            .join(' ')
          const hay = `${bill.bill_number} ${bill.table_number || ''} ${bill.khata_customer_name || ''} ${bill.linked_bill_number || ''} ${(bill.linkedTickets || []).map(t => t.label).join(' ')} ${itemHay}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
  }, [history, recordType, ticketOnly, kindFilter, payFilter, flagsFilter, search])

  // Fold billed tickets into their bill row in the 'All' view — a ticket that
  // produced a bill is redundant noise (its chips already show on the bill).
  // Unbilled/orphan tickets always stay visible: they need attention.
  // Only folds when the linked bill is actually in the filtered set.
  const { visibleHistory, foldedCount } = useMemo(() => {
    if (recordType !== 'all') return { visibleHistory: filteredHistory, foldedCount: 0 }
    const billIds = new Set(filteredHistory.filter(b => !b.isTicket).map(b => b.id))
    const rows = filteredHistory.filter(b => !(b.isTicket && b._foldBillId && billIds.has(b._foldBillId)))
    return { visibleHistory: rows, foldedCount: filteredHistory.length - rows.length }
  }, [filteredHistory, recordType])

  // Group bills by paid date for multi-day ranges. A collected khata bill
  // fetched via the collection-date match (its own bill date sits outside the
  // picked range) groups under its collection day instead — collecting today
  // shows in today's group, not under an off-screen date.
  const groupedHistory = useMemo(() => {
    const groups = new Map()
    for (const bill of visibleHistory) {
      const billDay = bill.paid_at ? bill.paid_at.split(' ')[0].split('T')[0] : ''
      const collectedDay = bill.khata_status === 'collected' && bill.collected_at
        ? bill.collected_at.split(' ')[0].split('T')[0]
        : ''
      const inRange = billDay && billDay >= dateFrom && billDay <= dateTo
      const day = inRange || !collectedDay ? (billDay || 'unknown') : collectedDay
      if (!groups.has(day)) groups.set(day, [])
      groups.get(day).push(bill)
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [visibleHistory, dateFrom, dateTo])
  const multiDay = dateFrom !== dateTo

  // Arrow-key nav on the History tab — ↑/↓ highlight a bill row,
  // Enter opens its details. Only active on history; KOT/bar cards are
  // button-driven workflows, not lists.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, recordType, kindFilter, payFilter, flagsFilter, dateFrom, dateTo, tab])
  const navIdxById = useMemo(() => {
    const m = new Map()
    visibleHistory.forEach((b, i) => m.set(b.id, i))
    return m
  }, [visibleHistory])
  const navKey = (e) => {
    if (e.key === 'Escape') { if (e.target?.tagName === 'INPUT') e.target.blur(); return }
    if (tab !== 'history' || viewBill) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, visibleHistory.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      const bill = visibleHistory[idx]
      if (bill) { e.preventDefault(); bill.isTicket ? setViewBill({ ...bill, isTicket: true }) : openBillDetails(bill.id) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') navKey(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visibleHistory, highlightedIdx, viewBill, tab])
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  // Derived display state for a ticket row — the operational status is stale
  // the moment a bill exists, so History shows what actually happened.
  const ticketView = (bill) =>
    bill.linked_bill_number ? 'billed' : (!bill.order_id ? 'quick' : (bill.status || 'new'))

  // Unified export doc — mirrors the filtered history list exactly.
  const historyDoc = reportDoc({
    title: 'Kitchen & Bar History',
    subtitle: 'Paid bills + kitchen/bar tickets',
    landscape: true,
    meta: [
      ['Period', dateFrom === dateTo ? dateFrom : `${dateFrom} to ${dateTo}`],
      ...(recordType !== 'all' ? [['Type', { bills: 'Bills', kot: 'KOT', bot: 'BOT' }[recordType] || recordType]] : []),
      ...(kindFilter !== 'all' ? [['Items', kindFilter]] : []),
      ...(!ticketOnly && payFilter !== 'all' ? [['Payment', payFilter.toUpperCase()]] : []),
      ...(search.trim() ? [['Search', search.trim()]] : []),
      ['Bills', visibleHistory.filter(b => !b.isTicket).length],
      ...(visibleHistory.some(b => b.isTicket) ? [['Tickets', visibleHistory.filter(b => b.isTicket).length]] : []),
      ['Total', fmtPrice(visibleHistory.reduce((s, b) => s + Number(b.grand_total), 0))],
    ],
    head: [
      { label: 'Bill #' }, { label: 'Type' }, { label: 'Source' }, { label: 'Customer' },
      { label: 'Items' }, { label: 'Payment' }, { label: 'Status' },
      { label: 'Total', right: true }, { label: 'Paid At' },
    ],
    rows: visibleHistory.map(b => [
      b.bill_number + ((b.linkedTickets || []).length ? ` (${b.linkedTickets.map(t => t.label).join(' · ')})` : ''),
      b.isTicket ? b.ticket_kind.toUpperCase() : 'BILL',
      b.table_number || (b.order_type === 'delivery' ? 'Delivery' : b.order_type === 'takeaway' ? 'Takeaway' : 'Quick'),
      b.khata_customer_name || '—',
      (b.items || []).map(i => `${i.item_name} ×${i.quantity}`).join(', '),
      b.isTicket ? '—' : (b.payment_method || '—'),
      b.isTicket
        ? (ticketView(b) === 'billed'
            ? `Billed → ${b.linked_bill_number}${Number(b.linked_bill_voided) ? ' (void)' : ''}`
            : ticketView(b) === 'quick' ? 'Quick send' : b.status)
        : (Number(b.is_voided) ? 'VOID' : b.khata_status === 'pending' ? 'Khata due' : b.khata_status === 'collected' ? 'Khata paid' : 'Paid'),
      b.isTicket ? (b.est_total ? `~${fmtPrice(b.est_total)}` : '—') : fmtPrice(b.grand_total),
      b.paid_at ? String(b.paid_at).slice(0, 16) : '—',
    ]),
    foot: [[
      'Total', '', '', '', '', '', '',
      fmtPrice(visibleHistory.reduce((s, b) => s + Number(b.grand_total), 0)),
      '',
    ]],
  })

  // Full bill details — richer than the summary card (tax, discount, customer, payments)
  const openBillDetails = async (billId) => {
    setViewBillLoading(true); setViewBill({ id: billId })
    try {
      const res = await window.api.billing.getBill(billId)
      setViewBill(res || null)
    } catch { setViewBill(null) }
    setViewBillLoading(false)
  }

  // Owner bill void / restore — PIN goes to the main process; renderer role
  // is never trusted server-side. reopen=true puts the order back to 'open'
  // for correction + rebill (the supported "edit a settled bill" path).
  // unvoid=true restores a wrongly-voided bill — stock re-deducts, synthetic
  // refund rows cancel, and the order returns to paid/billed.
  const confirmVoid = async () => {
    if (!voidAsk || voidBusy) return
    if (!/^\d{4}$/.test(voidPin)) { toast.error('Enter the 4-digit owner PIN'); return }
    setVoidBusy(true)
    try {
      const r = voidAsk.unvoid
        ? await window.api.billing.unvoidBill(voidAsk.billId, voidPin, voidReason)
        : await window.api.billing.voidBill(voidAsk.billId, voidPin, voidReason, voidAsk.reopen)
      if (!r?.success) { toast.error(r?.error || (voidAsk.unvoid ? 'Restore failed' : 'Void failed')); return }
      toast.success(voidAsk.unvoid ? 'Bill restored' : voidAsk.reopen ? 'Bill voided — order reopened for editing' : 'Bill voided')
      setVoidAsk(null); setVoidPin(''); setVoidReason(''); setViewBill(null)
      load()
    } catch (e) {
      toast.error(e?.message || (voidAsk.unvoid ? 'Restore failed' : 'Void failed'))
    } finally { setVoidBusy(false) }
  }

  // Item the history search actually matched — pre-checks that line in the
  // Return modal so a barcode/dish lookup lands on the right row.
  const matchedItemId = (bill) => {
    const q = search.trim().toLowerCase()
    if (!q || !bill) return null
    const hit = (bill.items || []).find(i =>
      [i.item_name, i.barcode, i.inv_barcode, i.short_code, i.scm_item_code]
        .some(v => String(v || '').toLowerCase().includes(q)))
    return hit?.menu_item_id ?? null
  }

  const reprint = async (billId) => {
    try {
      const res = await window.api.billing.printBill(billId)
      if (res?.success === false) toast.error(res.error || 'Print failed')
      else toast.success('Sent to printer')
    } catch (e) {
      toast.error('Print failed')
    }
  }

  const activeKots = kots.filter(k => k.status !== 'delivered')
  const activeBar = barOrders.filter(b => b.status !== 'served')

  const TABS = [
    { key: 'kitchen', label: 'Kitchen', Icon: ChefHat, count: activeKots.length },
    { key: 'bar', label: 'Bar', Icon: Wine, count: activeBar.length },
    { key: 'history', label: 'History', Icon: History, count: null },
  ]

  return (
    <div className="flex flex-col h-full overflow-hidden bg-slate-100">
      <TopBar
        title="Kitchen & Bar Order History"
        subtitle="Live kitchen & bar orders + bill history"
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>}
      />

      {/* Tabs — one unified screen on /kitchen, /bar and /history */}
      <div className="px-3 sm:px-6 pt-3 bg-white border-b border-gray-200 flex gap-2">
        {TABS.map(({ key, label, Icon, count }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-t-lg border-b-2 transition-colors ${
              tab === key
                ? 'border-amber-500 text-amber-700 bg-amber-50'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
            {count !== null && count > 0 && (
              <span className="ml-1 min-w-[18px] h-[18px] px-1 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white">
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* History filters */}
      {tab === 'history' && (
        <div className="px-3 sm:px-6 pb-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3 space-y-2">
          {/* Quick-range chips + custom date range */}
          <div className="flex items-center gap-2 flex-wrap">
            <FilterChips
              options={[
                { value: 'today', label: 'Today' },
                { value: 'yesterday', label: 'Yesterday' },
                { value: '7d', label: 'Last 7D' },
                { value: 'month', label: 'This Month' },
              ]}
              value={quickRange}
              onChange={applyQuickRange}
            />
            <span className="w-2" />
            <input
              type="date"
              value={dateFrom}
              max={today}
              onChange={e => { setDateFrom(e.target.value); if (!rangeOn) setDateTo(e.target.value); setQuickRange('custom') }}
              className="px-2 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:border-amber-400"
            />
            {rangeOn ? (
              <>
                <span className="text-xs text-gray-400">to</span>
                <input
                  type="date"
                  value={dateTo}
                  max={today}
                  onChange={e => { setDateTo(e.target.value); setQuickRange('custom') }}
                  className="px-2 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:border-amber-400"
                />
                <button
                  onClick={() => { setRangeOn(false); setDateTo(dateFrom) }}
                  title="Single date"
                  className="p-1.5 rounded-lg border border-gray-200 bg-gray-50 text-gray-500 hover:text-gray-700 transition-colors"
                ><X className="w-3.5 h-3.5" /></button>
              </>
            ) : (
              <button
                onClick={() => setRangeOn(true)}
                title="Pick a date range"
                className="px-2.5 py-1.5 rounded-lg border border-dashed border-gray-300 bg-gray-50 text-gray-500 text-[11px] font-bold hover:border-amber-300 hover:text-amber-700 transition-colors"
              >+ range</button>
            )}
            <span className="w-2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={navKey}
              placeholder="Search bill / table / item / barcode (↑↓ Enter)"
              className="px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:border-amber-400 min-w-[180px]"
            />
          </div>
          {/* Record type first — then item-kind, then bill-only filters */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <FilterChips
              options={[
                { value: 'all', label: 'All' },
                { value: 'bills', label: 'Bills' },
                { value: 'kot', label: 'KOT' },
                { value: 'bot', label: 'BOT' },
              ]}
              value={recordType}
              onChange={setRecordType}
            />
            <span className="w-px h-[18px] bg-gray-200 mx-1" />
            <FilterChips
              options={[
                { value: 'all', label: 'All items' },
                { value: 'food', label: 'Food' },
                { value: 'liquor', label: 'Liquor' },
              ]}
              value={kindFilter}
              onChange={setKindFilter}
            />
            <span className="w-px h-[18px] bg-gray-200 mx-1" />
            <span className={ticketOnly ? 'opacity-40 pointer-events-none' : ''} title={ticketOnly ? 'Applies to bills' : ''}>
              <FilterChips
                options={['all', 'cash', 'upi', 'card', 'khata']}
                value={payFilter}
                onChange={setPayFilter}
              />
            </span>
            <span className="w-px h-[18px] bg-gray-200 mx-1" />
            <span className={ticketOnly ? 'opacity-40 pointer-events-none' : ''} title={ticketOnly ? 'Applies to bills' : ''}>
              <FilterChips
                options={[
                  { value: 'all', label: 'All bills' },
                  { value: 'ratechanged', label: '* Rate changed' },
                  { value: 'discounted', label: 'Discounted' },
                ]}
                value={flagsFilter}
                onChange={setFlagsFilter}
              />
            </span>
          </div>
        </div>
        </div>
      )}

      {/* History summary strip — sits inside the table card look */}
      {tab === 'history' && (
        <div className="px-3 sm:px-6 pb-3">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm flex items-center justify-between px-4 py-2.5">
            <div className="text-[13px] font-extrabold text-gray-700">
              {(() => {
                const nT = visibleHistory.filter(b => b.isTicket).length
                const nB = visibleHistory.length - nT
                const base =
                  recordType === 'kot' ? `${nT} KOT${nT !== 1 ? 's' : ''}`
                  : recordType === 'bot' ? `${nT} BOT${nT !== 1 ? 's' : ''}`
                  : recordType === 'bills' ? `${nB} ${nB === 1 ? 'bill' : 'bills'}`
                  : `${nB} ${nB === 1 ? 'bill' : 'bills'}${nT ? ` · ${nT} open ticket${nT !== 1 ? 's' : ''}` : ''}`
                return base + (!ticketOnly && payFilter !== 'all' ? ` (${payFilter.toUpperCase()})` : '')
              })()}
              {foldedCount > 0 && (
                <span
                  className="ml-2 text-[11px] font-bold text-gray-400"
                  title="Tickets already billed are folded into their bill row — switch to KOT/BOT to see every ticket"
                >· {foldedCount} billed ticket{foldedCount !== 1 ? 's' : ''} folded</span>
              )}
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <ExportMenu doc={historyDoc} dateTag={dateFrom === dateTo ? dateFrom : `${dateFrom}_to_${dateTo}`} />
              <div className="text-base font-extrabold text-gray-900 tabular-nums">
                {fmtPrice(visibleHistory.reduce((s, b) => s + Number(b.grand_total), 0))}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 sm:px-6 pb-6" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }}>
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : tab === 'kitchen' ? (
          activeKots.length === 0 ? (
            <EmptyState icon={ChefHat} title="No active kitchen orders" description="New food items sent from POS will appear here" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {activeKots.map(k => <TicketCard key={k.id} ticket={k} kind="kot" onAdvance={(id, s) => advance('kot', id, s)} onReprint={(id) => reprintTicket('kot', id)} />)}
            </div>
          )
        ) : tab === 'bar' ? (
          activeBar.length === 0 ? (
            <EmptyState icon={Wine} title="No active bar orders" description="New liquor items sent from POS will appear here" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {activeBar.map(b => <TicketCard key={b.id} ticket={b} kind="bar" onAdvance={(id, s) => advance('bar', id, s)} onReprint={(id) => reprintTicket('bar', id)} />)}
            </div>
          )
        ) : (
          visibleHistory.length === 0 ? (
            <div>
              <EmptyState
                icon={History}
                title={recordType === 'kot' ? 'No KOTs found' : recordType === 'bot' ? 'No BOTs found' : recordType === 'bills' ? 'No bills found' : 'Nothing found'}
                description={recordType === 'bills' ? 'No paid bills in this range — try widening the dates'
                  : ticketOnly ? 'No tickets sent in this range — try widening the dates'
                  : 'No bills or tickets in this range — try widening the dates'}
              />
              <div className="text-center mt-2">
                <button
                  onClick={() => applyQuickRange('7d')}
                  className="px-3.5 py-1.5 rounded-lg border border-gray-200 bg-gray-50 text-gray-700 text-xs font-bold hover:border-amber-300 hover:text-amber-700 transition-colors"
                >Show Last 7 Days</button>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="bg-slate-50 border-b border-gray-200">
                    {['Time','Bill #','Type','Source','Customer','Items','Payment','Total',''].map(h => (
                      <th key={h || 'actions'} className={`text-left px-4 py-2.5 text-[11px] font-extrabold text-gray-600 uppercase tracking-wider sticky top-0 bg-slate-50 z-10 ${h === 'Total' ? 'text-right' : ''}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groupedHistory.map(([day, bills]) => (
                    <React.Fragment key={day}>
                      {multiDay && (
                        <tr className="bg-slate-100/80">
                          <td colSpan={9} className="px-4 py-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-extrabold text-gray-700 uppercase tracking-wide">{day}</span>
                              <span className="text-[11px] font-bold text-gray-500 tabular-nums">
                                {(() => { const nT = bills.filter(b => b.isTicket).length; const nB = bills.length - nT; return `${nB} bill${nB !== 1 ? 's' : ''}${nT ? ` · ${nT} ticket${nT !== 1 ? 's' : ''}` : ''} · ${fmtPrice(bills.reduce((s, b) => s + Number(b.grand_total), 0))}` })()}
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                      {bills.map(bill => {
                        const items = bill.items || []
                        const first = items[0]
                        const nIdx = navIdxById.get(bill.id)
                        const rcCount = items.filter(i => i.price_overridden).length
                        const disc = Number(bill.discount_amount || 0)
                        return (
                          <tr key={bill.id}
                            data-row-idx={nIdx}
                            onClick={() => bill.isTicket ? setViewBill({ ...bill, isTicket: true }) : openBillDetails(bill.id)}
                            title={bill.isTicket ? 'Click to view ticket' : 'Click to view bill'}
                            className={`border-b border-gray-100 cursor-pointer transition-colors ${Number(bill.is_voided) ? 'opacity-60' : ''} ${nIdx === highlightedIdx ? ROW_BAND : bill.khata_status === 'pending' ? 'bg-red-50/50 hover:bg-red-50' : 'hover:bg-amber-50/60'}`}
                          >
                            <td className={`px-4 py-2.5 text-xs font-semibold text-gray-500 tabular-nums border-l-4 ${bill.khata_status === 'pending' ? 'border-red-400' : 'border-transparent'}`}>
                              {bill.paid_at ? String(bill.paid_at).slice(11, 16) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-[13px] font-extrabold text-gray-900">
                              {bill.bill_number}
                              {bill.isTicket && bill.linked_bill_number && (
                                <span className="block text-[10px] font-bold text-gray-400">
                                  billed → {bill.linked_bill_number}
                                  {Number(bill.linked_bill_voided) ? <span className="text-amber-600"> (void)</span> : null}
                                </span>
                              )}
                              {!bill.isTicket && bill.linkedTickets?.length > 0 && (
                                <span className="block text-[10px] font-bold">
                                  {bill.linkedTickets.map((lt, i) => (
                                    <span key={i}>
                                      {i > 0 && <span className="text-gray-300"> · </span>}
                                      <span className={lt.kind === 'kot' ? 'text-orange-600' : 'text-purple-600'}>{lt.label}</span>
                                    </span>
                                  ))}
                                </span>
                              )}
                              {Number(bill.is_voided) ? (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-gray-200 text-gray-500 text-[10px] font-extrabold align-middle" title="Bill voided">VOID</span>
                              ) : null}
                              {!bill.isTicket && bill.pool ? (
                                <span
                                  className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-extrabold align-middle ${bill.pool === 'ntp' ? 'bg-purple-100 text-purple-700' : bill.pool === 'mixed' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}
                                  title={bill.pool === 'ntp' ? 'All liquor lines sold from non-TP stock' : bill.pool === 'mixed' ? 'Liquor lines split across TP and non-TP stock' : 'All liquor lines sold from TP stock'}
                                >{bill.pool.toUpperCase()}</span>
                              ) : null}
                              {isOwner && rcCount > 0 && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-extrabold align-middle" title={`${rcCount} hand-priced line${rcCount !== 1 ? 's' : ''}`}>RC×{rcCount}</span>
                              )}
                              {isOwner && disc > 0 && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-extrabold align-middle" title={`Discount −${fmtPrice(disc)}${bill.discount_type && bill.discount_type !== 'none' ? ` (${bill.discount_type})` : ''}`}>D</span>
                              )}
                            </td>
                            <td className="px-2 py-2.5">
                              {bill.isTicket ? (
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${bill.ticket_kind === 'kot' ? 'bg-orange-100 text-orange-700' : 'bg-purple-100 text-purple-700'}`}>
                                  {bill.ticket_kind.toUpperCase()}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-slate-100 text-slate-600">BILL</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                {orderLabel(bill)}
                                {bill.floor_name && <span className="text-gray-400">· {bill.floor_name}</span>}
                                {(bill.waiter_name || bill.bartender_name) && (
                                  <span className="text-gray-400">· {bill.waiter_name || bill.bartender_name}</span>
                                )}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                              {bill.khata_customer_name ? (
                                <span className="inline-flex items-center gap-1.5 font-semibold text-orange-700">
                                  <User className="w-3 h-3" />{bill.khata_customer_name}
                                  {bill.khata_status === 'pending' && <span className="bg-red-100 text-red-600 text-[10px] font-extrabold px-1.5 py-0.5 rounded">UNPAID</span>}
                                  {bill.khata_status === 'collected' && <span className="bg-emerald-100 text-emerald-700 text-[10px] font-extrabold px-1.5 py-0.5 rounded">COLLECTED</span>}
                                </span>
                              ) : <span className="text-gray-300">—</span>}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-gray-600 max-w-[240px]">
                              <div className="truncate">
                                <span className="font-bold text-gray-700">{items.length} item{items.length !== 1 ? 's' : ''}</span>
                                {first && <span className="text-gray-400"> · {isOwner && first.price_overridden ? '*' : ''}{first.item_name} ×{first.quantity}{items.length > 1 ? `, +${items.length - 1}` : ''}</span>}
                                {!bill.isTicket && bill.has_other && kindFilter !== 'all' && (
                                  <span
                                    className="ml-1 text-[10px] font-extrabold text-amber-600"
                                    title={`This bill also has ${kindFilter === 'food' ? 'bar' : 'kitchen'} items — switch to All items to see the full bill`}
                                  >+{kindFilter === 'food' ? 'bar' : 'kitchen'}</span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-2.5">
                              {bill.isTicket ? (
                                ticketView(bill) === 'billed' ? (
                                  <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold uppercase border bg-teal-100 text-teal-700 border-teal-200" title={`Settled on ${bill.linked_bill_number}`}>Billed</span>
                                ) : ticketView(bill) === 'quick' ? (
                                  <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold uppercase border bg-slate-100 text-slate-500 border-slate-200" title="Standalone send — never attached to an order">Quick</span>
                                ) : (
                                  <span className={`px-1.5 py-0.5 rounded text-[11px] font-extrabold uppercase border ${STATUS_STYLE[bill.status] || STATUS_STYLE.delivered}`}>{bill.status}</span>
                                )
                              ) : (
                                <PaymentBadge method={bill.payment_method} khataStatus={bill.khata_status} customerName={bill.khata_customer_name} />
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[13px] font-extrabold text-gray-900 tabular-nums">
                              {bill.isTicket
                                ? (bill.est_total ? <span className="text-gray-400 font-bold" title="Estimated — not billed yet">~{fmtPrice(bill.est_total)}</span> : '—')
                                : fmtPrice(bill.grand_total)}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-1 justify-end">
                                <button
                                  onClick={(e) => { e.stopPropagation(); bill.isTicket ? setViewBill({ ...bill, isTicket: true }) : openBillDetails(bill.id) }}
                                  title={bill.isTicket ? 'View ticket' : 'View bill'}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-slate-100 text-slate-600 hover:bg-amber-500 hover:text-white transition-colors"
                                ><Eye className="w-3.5 h-3.5" /></button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); bill.isTicket ? reprintTicket(bill.ticket_kind, bill.tk_id) : reprint(bill.id) }}
                                  title={bill.isTicket ? 'Reprint ticket' : 'Reprint bill'}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-slate-100 text-slate-600 hover:bg-amber-500 hover:text-white transition-colors"
                                ><Printer className="w-3.5 h-3.5" /></button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Bill details modal — full bill via getBill */}
      {viewBill && (
        <Modal
          isOpen={!!viewBill}
          onClose={() => setViewBill(null)}
          title={viewBill.isTicket
            ? `${viewBill.ticket_kind === 'kot' ? 'Kitchen' : 'Bar'} ticket ${viewBill.bill_number || ''}`
            : (viewBill.bill_number ? `Bill ${viewBill.bill_number}` : 'Bill Details')}
          size="md"
        >
          {viewBillLoading || !viewBill.bill_number ? (
            <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
          ) : (
            <div className="space-y-3 text-sm">
              {/* Customer + order info */}
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-bold text-gray-800">{orderLabel(viewBill)}</div>
                  {viewBill.customer_name && (
                    <div className="text-xs text-gray-600 mt-0.5 flex items-center gap-1">
                      <User className="w-3.5 h-3.5 text-gray-400" />
                      {viewBill.customer_name}
                      {viewBill.customer_phone && <span className="text-gray-400"> · {viewBill.customer_phone}</span>}
                    </div>
                  )}
                  {viewBill.customer_address && <div className="text-xs text-gray-400">{viewBill.customer_address}</div>}
                </div>
                <div className="text-xs text-gray-400">{viewBill.paid_at ? String(viewBill.paid_at).slice(0, 16) : ''}</div>
              </div>

              {/* Items — owner sees the hand-priced marker + was→now rate */}
              <div className="border-t border-gray-100 pt-2 divide-y divide-gray-50">
                {(viewBill.items || []).map((item, i) => {
                  // Boolean(): price_overridden is a SQLite int — 'x && 0'
                  // renders a literal 0 next to the item name.
                  const ovr = Boolean(isOwner && item.price_overridden && item.original_price != null)
                  return (
                    <div key={i} className="flex justify-between py-1.5">
                      <span className="text-gray-700">
                        {ovr && <span className="text-rose-500 font-extrabold" title={`Rate changed — was ${fmtPrice(item.original_price)}, charged ${fmtPrice(item.unit_price)}`}>* </span>}
                        {item.item_name} <span className="text-gray-400">×{item.quantity}</span>
                        {item.pool ? (
                          <span
                            className={`ml-1.5 px-1 py-0.5 rounded text-[9px] font-extrabold align-middle ${item.pool === 'ntp' ? 'bg-purple-100 text-purple-700' : item.pool === 'mixed' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}
                            title={item.pool === 'ntp' ? 'Sold from non-TP stock' : item.pool === 'mixed' ? 'Split TP + non-TP stock' : 'Sold from TP stock'}
                          >{item.pool.toUpperCase()}</span>
                        ) : null}
                        {item.source_name ? (
                          <span
                            className="ml-1.5 text-[11px] font-semibold text-gray-500"
                            title={`Poured from ${item.source_name}`}
                          >· {item.source_name}</span>
                        ) : null}
                        {ovr && <span className="ml-1.5 text-[11px] font-bold text-rose-500"><s className="opacity-60">{fmtPrice(item.original_price)}</s>→{fmtPrice(item.unit_price)}</span>}
                      </span>
                      <span className="font-semibold text-gray-800">{fmtPrice(item.line_total ?? (item.quantity * item.unit_price))}</span>
                    </div>
                  )
                })}
              </div>

              {/* Totals — tickets have no bill money yet: status + link + est. */}
              {viewBill.isTicket ? (
                <div className="border-t border-gray-200 pt-2 space-y-1">
                  <div className="flex justify-between text-xs text-gray-600">
                    <span>Status</span>
                    {ticketView(viewBill) === 'billed' ? (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold uppercase border bg-teal-100 text-teal-700 border-teal-200">Billed</span>
                    ) : ticketView(viewBill) === 'quick' ? (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold uppercase border bg-slate-100 text-slate-500 border-slate-200" title="Standalone send — never attached to an order">Quick</span>
                    ) : (
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-extrabold uppercase border ${STATUS_STYLE[viewBill.status] || STATUS_STYLE.delivered}`}>{viewBill.status}</span>
                    )}
                  </div>
                  <div className="flex justify-between text-xs text-gray-600">
                    <span>Bill</span>
                    {viewBill.linked_bill_number ? (
                      <button
                        onClick={() => viewBill.linked_bill_id && openBillDetails(viewBill.linked_bill_id)}
                        className="font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                        title="Open this bill"
                      >{viewBill.linked_bill_number}{Number(viewBill.linked_bill_voided) ? ' (void)' : ''}</button>
                    ) : (
                      <span>— not billed yet</span>
                    )}
                  </div>
                  <div className="flex justify-between text-xs font-semibold text-gray-800 pt-1 border-t border-gray-100"><span>Est. total</span><span>{fmtPrice(viewBill.est_total ?? (viewBill.items || []).reduce((s, i) => s + (i.quantity || 0) * (i.unit_price || 0), 0))}</span></div>
                </div>
              ) : (
              <div className="border-t border-gray-200 pt-2 space-y-1">
                {viewBill.subtotal != null && (
                  <div className="flex justify-between text-xs text-gray-600"><span>Subtotal</span><span>{fmtPrice(viewBill.subtotal)}</span></div>
                )}
                {Number(viewBill.discount_amount) > 0 && (
                  <div className="flex justify-between text-xs text-emerald-600"><span>Discount</span><span>−{fmtPrice(viewBill.discount_amount)}</span></div>
                )}
                {Number(viewBill.tax_amount) > 0 && (
                  <div className="flex justify-between text-xs text-gray-600"><span>Tax</span><span>{fmtPrice(viewBill.tax_amount)}</span></div>
                )}
                <div className="flex justify-between font-bold text-gray-900 pt-1 border-t border-gray-100"><span>Total</span><span>{fmtPrice(viewBill.grand_total)}</span></div>
                <div className="flex justify-between text-xs text-gray-500"><span>Payment</span><span className="capitalize">{viewBill.payment_method || '—'}{viewBill.khata_status === 'pending' ? ' (khata pending)' : ''}</span></div>
                {Number(viewBill.returned_total) > 0 && (
                  <>
                    <div className="flex justify-between text-xs text-rose-600"><span>Returned</span><span>−{fmtPrice(viewBill.returned_total)}</span></div>
                    <div className="flex justify-between text-xs font-bold text-gray-700"><span>Net total</span><span>{fmtPrice(viewBill.effective_total ?? Number(viewBill.grand_total) - Number(viewBill.returned_total))}</span></div>
                    {viewBill.khata_status === 'pending' && (
                      <div className="flex justify-between text-xs text-orange-600"><span>Khata outstanding</span><span>{fmtPrice(viewBill.remaining)}</span></div>
                    )}
                    {(viewBill.returns || []).map(r => (
                      <div key={r.id} className="flex justify-between text-[11px] text-gray-400 pl-3">
                        <span>{r.return_number} · {r.refund_method}{r.returned_by_name ? ` · ${r.returned_by_name}` : ''}</span>
                        <span>−{fmtPrice(r.grand_total)}</span>
                      </div>
                    ))}
                  </>
                )}
              </div>
              )}

              {/* Bill lineage — replacement chains so history reads
                  BILL-0022 →void→ BILL-0031 instead of two orphans. */}
              {(viewBill.replaces_bill_number || viewBill.replaced_by_number) && (
                <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-700">
                  {viewBill.replaces_bill_number ? `Replaces ${viewBill.replaces_bill_number} (voided)` : ''}
                  {viewBill.replaces_bill_number && viewBill.replaced_by_number ? ' · ' : ''}
                  {viewBill.replaced_by_number ? `Re-billed as ${viewBill.replaced_by_number}` : ''}
                </div>
              )}

              {Number(viewBill.is_voided) ? (
                <div className="space-y-2">
                  <div className="rounded-lg bg-gray-100 border border-gray-200 px-3 py-2 text-xs font-bold text-gray-500">
                    VOIDED{viewBill.voided_at ? ` — ${String(viewBill.voided_at).slice(0, 16)}` : ''}{viewBill.void_reason ? ` · ${viewBill.void_reason}` : ''}
                  </div>
                  {(isOwner && !viewBill.isTicket) && (
                    <button
                      onClick={() => setVoidAsk({ billId: viewBill.id, billNumber: viewBill.bill_number, unvoid: true })}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 text-xs font-extrabold hover:bg-emerald-100 transition-colors"
                      title="Undo the void — stock re-deducts and the bill counts again"
                    ><Undo2 className="w-3.5 h-3.5" />Restore Bill</button>
                  )}
                </div>
              ) : (isOwner && !viewBill.isTicket) ? (
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => setReturnBill(viewBill)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-sky-300 bg-sky-50 text-sky-700 text-xs font-extrabold hover:bg-sky-100 transition-colors"
                    title="Return selected items — stock comes back, payment refunds or khata reduces"
                  ><RotateCcw className="w-3.5 h-3.5" />Return</button>
                  <button
                    onClick={() => setVoidAsk({ billId: viewBill.id, billNumber: viewBill.bill_number, reopen: false })}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-300 bg-rose-50 text-rose-700 text-xs font-extrabold hover:bg-rose-100 transition-colors"
                    title="Void permanently — money is refunded, order is cancelled. Use when the customer is gone."
                  ><Ban className="w-3.5 h-3.5" />Void — customer left</button>
                  <button
                    onClick={() => setVoidAsk({ billId: viewBill.id, billNumber: viewBill.bill_number, reopen: true })}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-extrabold hover:bg-amber-100 transition-colors"
                    title="Void this bill and reopen its order for correction + re-billing — the new bill links back to this one"
                  ><Undo2 className="w-3.5 h-3.5" />Void & re-bill</button>
                </div>
              ) : null}
            </div>
          )}
        </Modal>
      )}

      {/* Owner PIN gate for bill void — PIN verified in main process */}
      {voidAsk && (
        <Modal
          isOpen={!!voidAsk}
          onClose={() => { setVoidAsk(null); setVoidPin(''); setVoidReason('') }}
          title={voidAsk.unvoid ? `Restore ${voidAsk.billNumber || 'bill'}?` : voidAsk.reopen ? `Void & reopen ${voidAsk.billNumber || 'bill'}?` : `Void ${voidAsk.billNumber || 'bill'}?`}
          size="sm"
        >
          <div className="space-y-3">
            <p className="text-xs text-gray-500">
              {voidAsk.unvoid
                ? 'Bill un-voids — stock is re-deducted, void refunds cancel, and it counts again. Refused if the order was already re-billed.'
                : voidAsk.reopen
                  ? 'Bill voids and its order returns to the floor for correction + re-billing. Paid amounts are auto-refunded.'
                  : 'Bill voids permanently — it stays in history marked VOID. Paid amounts are auto-refunded.'}
            </p>
            <input
              type="password" inputMode="numeric" maxLength={4} autoFocus
              value={voidPin}
              onChange={e => setVoidPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              onKeyDown={e => { if (e.key === 'Enter') confirmVoid() }}
              placeholder="Owner PIN"
              className="w-full px-3 py-2.5 rounded-lg border border-gray-300 text-center text-lg font-extrabold tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-rose-400"
            />
            {/* One-tap reasons — feeds the audit report a clean label instead
                of free text when the cashier is in a hurry. */}
            <div className="flex flex-wrap gap-1.5">
              {(voidAsk.reopen
                ? ['Correct items', 'Re-generate bill', 'Wrong discount']
                : ['Customer left unpaid', 'Wrong items', 'Test bill']
              ).map(r => (
                <button
                  key={r} type="button"
                  onClick={() => setVoidReason(voidReason === r ? '' : r)}
                  className={`px-2 py-1 rounded-full border text-[10px] font-bold transition-colors ${
                    voidReason === r
                      ? 'border-rose-400 bg-rose-100 text-rose-800'
                      : 'border-gray-300 bg-white text-gray-600 hover:border-rose-300'
                  }`}
                >{r}</button>
              ))}
            </div>
            <input
              type="text" maxLength={200}
              value={voidReason}
              onChange={e => setVoidReason(e.target.value)}
              placeholder="Reason (tap a chip or type — saved to audit)"
              className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-rose-400"
            />
            <div className="flex gap-2">
              <button
                onClick={() => { setVoidAsk(null); setVoidPin(''); setVoidReason('') }}
                className="flex-1 px-3 py-2.5 rounded-lg border border-gray-300 text-sm font-bold text-gray-600 hover:bg-gray-50 transition-colors"
              >Cancel</button>
              <button
                onClick={confirmVoid}
                disabled={voidBusy || voidPin.length !== 4}
                className={`flex-1 px-3 py-2.5 rounded-lg text-white text-sm font-extrabold disabled:opacity-50 transition-colors ${voidAsk.unvoid ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}`}
              >{voidBusy ? (voidAsk.unvoid ? 'Restoring…' : 'Voiding…') : voidAsk.unvoid ? 'Restore Bill' : voidAsk.reopen ? 'Void & Reopen' : 'Void Bill'}</button>
            </div>
            <AskOwnerButton
              kind={voidAsk.unvoid ? 'bill_unvoid' : 'bill_void'}
              payload={{ billId: voidAsk.billId, reason: voidReason || null, reopen: !!voidAsk.reopen }}
              onSent={() => { setVoidAsk(null); setVoidPin(''); setVoidReason('') }}
            />
          </div>
        </Modal>
      )}

      {/* Sales return — credit-note modal; owner PIN verified server-side.
          The history search term pre-selects the matched line. */}
      {returnBill && (
        <ReturnModal
          bill={returnBill}
          preselectItemId={matchedItemId(viewBill)}
          onClose={() => setReturnBill(null)}
          onDone={() => { setReturnBill(null); setViewBill(null); load() }}
        />
      )}
    </div>
  )
}
