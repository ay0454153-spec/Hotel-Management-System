import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { ChefHat, Wine, RefreshCw, Clock, History, CheckCircle } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Modal } from '../components/Modal'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useT } from '../hooks/useT'
import { formatDistanceToNow, parseISO } from 'date-fns'

function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

// Label for the order source: table number for dine-in, type for quick orders
const orderLabel = (row) => {
  if (row.table_number) return `🪑 ${row.table_number}`
  if (row.order_type === 'delivery') return '🛵 Delivery'
  if (row.order_type === 'takeaway') return '🥡 Takeaway'
  return '🥡 Quick'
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

const getPaymentBadge = (method, khataStatus, customerName) => {
  if (method === 'cash' && khataStatus === 'pending') {
    return (
      <span style={{ background: '#fff7ed', color: '#c2410c', border: '1px solid #fed7aa', borderRadius: '6px', padding: '2px 8px', fontSize: '10px', fontWeight: '700' }}>
        🪙 KHATA{customerName ? ` — ${customerName}` : ''}
      </span>
    )
  }
  const styles = {
    cash: { bg: '#f0fdf4', color: '#15803d', border: '#bbf7d0', label: '💵 CASH' },
    upi: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe', label: '📱 UPI' },
    card: { bg: '#faf5ff', color: '#7e22ce', border: '#e9d5ff', label: '💳 CARD' },
  }
  const s = styles[method] || { bg: '#f9fafb', color: '#374151', border: '#e5e7eb', label: method?.toUpperCase() }
  return (
    <span style={{ background: s.bg, color: s.color, border: `1px solid ${s.border}`, borderRadius: '6px', padding: '2px 8px', fontSize: '10px', fontWeight: '700' }}>
      {s.label}
    </span>
  )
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
function TicketCard({ ticket, kind, onAdvance }) {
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
        <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${STATUS_STYLE[ticket.status] || STATUS_STYLE.new}`}>
          {ticket.status}
        </span>
      </div>
      <div className="border-t border-gray-100 pt-2 space-y-1">
        {(ticket.items || []).map((item, i) => (
          <div key={i} className="flex justify-between text-[13px] text-gray-700">
            <span>
              {kind === 'kot' ? '🍛' : '🥃'} {item.item_name}
              {item.peg_size && <span className="ml-1 text-[10px] text-gray-500 bg-gray-100 rounded px-1">{item.peg_size}</span>}
            </span>
            <span className="font-bold text-gray-500 text-xs">×{item.quantity}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between mt-3">
        <span className={`flex items-center gap-1 text-[11px] font-bold ${elapsedStyle(mins)}`}>
          <Clock className="w-3 h-3" />
          {ticket.created_at ? formatDistanceToNow(parseISO(ticket.created_at), { addSuffix: true }) : '—'}
        </span>
        {next && (
          <button
            onClick={() => onAdvance(ticket.id, next)}
            className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-500 hover:bg-indigo-600 rounded-lg transition-colors flex items-center gap-1"
          >
            <CheckCircle className="w-3.5 h-3.5" /> {actions[ticket.status]}
          </button>
        )}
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
  // /history is a dedicated history screen — no live-ops tabs
  const isHistoryRoute = location.pathname === '/history'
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

  const today = new Date().toISOString().split('T')[0]
  // Sticky filters — restore last selection so a returning user sees the same view
  const saved = (() => { try { return JSON.parse(localStorage.getItem('sbHistoryFilters') || '{}') } catch { return {} } })()
  const [dateFrom, setDateFrom] = useState(saved.dateFrom || today)
  const [dateTo, setDateTo] = useState(saved.dateTo || today)
  const [quickRange, setQuickRange] = useState(saved.quickRange || 'today')
  const [kindFilter, setKindFilter] = useState(saved.kindFilter || 'all')
  const [payFilter, setPayFilter] = useState(saved.payFilter || 'all')
  const [search, setSearch] = useState('')
  // Single-day by default; range mode reveals the 'to' picker
  const [rangeOn, setRangeOn] = useState((saved.dateFrom || today) !== (saved.dateTo || today))

  // Persist filter selection across the session
  useEffect(() => {
    try { localStorage.setItem('sbHistoryFilters', JSON.stringify({ dateFrom, dateTo, quickRange, kindFilter, payFilter })) } catch {}
  }, [dateFrom, dateTo, quickRange, kindFilter, payFilter])

  // Quick-range chips set both dates; 'custom' leaves them for the pickers
  const applyQuickRange = (key) => {
    setQuickRange(key)
    const t = new Date()
    const iso = (d) => d.toISOString().split('T')[0]
    if (key === 'today') { setDateFrom(iso(t)); setDateTo(iso(t)); setRangeOn(false) }
    else if (key === 'yesterday') { const y = new Date(t); y.setDate(y.getDate() - 1); setDateFrom(iso(y)); setDateTo(iso(y)); setRangeOn(false) }
    else if (key === '7d') { const s = new Date(t); s.setDate(s.getDate() - 6); setDateFrom(iso(s)); setDateTo(iso(t)); setRangeOn(true) }
    else if (key === 'month') { const s = new Date(t.getFullYear(), t.getMonth(), 1); setDateFrom(iso(s)); setDateTo(iso(t)); setRangeOn(true) }
  }

  const loadLive = useCallback(async () => {
    try {
      const [k, b] = await Promise.all([
        window.api.kot.getAll('all', 'today'),
        window.api.bar.getAll('all', 'today'),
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
      const [food, liquor] = await Promise.all([
        window.api.billing.getKitchenHistory(range),
        window.api.billing.getBarHistory(range),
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
      setHistory([...byBill.values()])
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

  // Live tabs poll every 15s
  useEffect(() => {
    if (tab === 'history') return
    const id = setInterval(loadLive, 15000)
    return () => clearInterval(id)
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

  const filteredHistory = useMemo(() => {
    return history
      // Kind filter — under food/liquor show only the matching items
      .map(bill => ({
        ...bill,
        items: kindFilter === 'all' ? bill.items : (bill.items || []).filter(i => i._kind === kindFilter)
      }))
      .filter(bill => {
        if (kindFilter !== 'all' && !(bill.items || []).length) return false
        if (payFilter === 'khata') {
          if (!(bill.khata_status === 'pending' || bill.khata_status === 'collected')) return false
        } else if (payFilter !== 'all' && bill.payment_method !== payFilter) {
          return false
        }
        if (search.trim()) {
          const q = search.trim().toLowerCase()
          const hay = `${bill.bill_number} ${bill.table_number || ''} ${bill.khata_customer_name || ''}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
  }, [history, kindFilter, payFilter, search])

  // Group bills by paid date for multi-day ranges
  const groupedHistory = useMemo(() => {
    const groups = new Map()
    for (const bill of filteredHistory) {
      const day = bill.paid_at ? bill.paid_at.split(' ')[0].split('T')[0] : 'unknown'
      if (!groups.has(day)) groups.set(day, [])
      groups.get(day).push(bill)
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [filteredHistory])
  const multiDay = dateFrom !== dateTo

  // Full bill details — richer than the summary card (tax, discount, customer, payments)
  const openBillDetails = async (billId) => {
    setViewBillLoading(true); setViewBill({ id: billId })
    try {
      const res = await window.api.billing.getBill(billId)
      setViewBill(res || null)
    } catch { setViewBill(null) }
    setViewBillLoading(false)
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
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Service Board"
        subtitle="Live kitchen & bar orders + bill history"
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>}
      />

      {/* Tabs — hidden on the dedicated /history screen */}
      {!isHistoryRoute && (
      <div className="px-6 pt-3 bg-white border-b border-gray-200 flex gap-2">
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
              <span className="ml-1 min-w-[18px] h-[18px] px-1 bg-red-500 rounded-full flex items-center justify-center text-[10px] font-bold text-white">
                {count}
              </span>
            )}
          </button>
        ))}
      </div>
      )}

      {/* History filters */}
      {tab === 'history' && (
        <div className="px-6 py-3 bg-white border-b border-gray-200 space-y-2">
          {/* Quick-range chips + custom date range */}
          <div className="flex items-center gap-2 flex-wrap">
            {[
              { k: 'today', label: 'Today' },
              { k: 'yesterday', label: 'Yesterday' },
              { k: '7d', label: 'Last 7D' },
              { k: 'month', label: 'This Month' },
            ].map(({ k, label }) => (
              <button
                key={k}
                onClick={() => applyQuickRange(k)}
                style={{
                  padding: '4px 10px', borderRadius: '6px', border: '1.5px solid',
                  borderColor: quickRange === k ? '#f59e0b' : '#e5e7eb',
                  background: quickRange === k ? '#fef3c7' : '#f9fafb',
                  color: quickRange === k ? '#92400e' : '#6b7280',
                  fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                }}
              >{label}</button>
            ))}
            <span style={{ width: '8px' }} />
            <input
              type="date"
              value={dateFrom}
              max={today}
              onChange={e => { setDateFrom(e.target.value); if (!rangeOn) setDateTo(e.target.value); setQuickRange('custom') }}
              style={{ padding: '4px 8px', borderRadius: '6px', fontSize: '12px', border: '1.5px solid #e5e7eb', fontFamily: 'inherit', outline: 'none' }}
            />
            {rangeOn ? (
              <>
                <span style={{ fontSize: '12px', color: '#9ca3af' }}>to</span>
                <input
                  type="date"
                  value={dateTo}
                  max={today}
                  onChange={e => { setDateTo(e.target.value); setQuickRange('custom') }}
                  style={{ padding: '4px 8px', borderRadius: '6px', fontSize: '12px', border: '1.5px solid #e5e7eb', fontFamily: 'inherit', outline: 'none' }}
                />
                <button
                  onClick={() => { setRangeOn(false); setDateTo(dateFrom) }}
                  title="Single date"
                  style={{ padding: '4px 8px', borderRadius: '6px', border: '1.5px solid #e5e7eb', background: '#f9fafb', color: '#6b7280', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}
                >✕</button>
              </>
            ) : (
              <button
                onClick={() => setRangeOn(true)}
                title="Pick a date range"
                style={{ padding: '4px 10px', borderRadius: '6px', border: '1.5px dashed #d1d5db', background: '#f9fafb', color: '#6b7280', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}
              >+ range</button>
            )}
            <span style={{ width: '8px' }} />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search bill # / table / customer"
              style={{ padding: '4px 10px', borderRadius: '6px', fontSize: '12px', border: '1.5px solid #e5e7eb', fontFamily: 'inherit', outline: 'none', minWidth: '180px' }}
            />
          </div>
          {/* Kind + payment filters */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { k: 'all', label: 'All items' },
              { k: 'food', label: '🍛 Food' },
              { k: 'liquor', label: '🥃 Liquor' },
            ].map(({ k, label }) => (
              <button
                key={k}
                onClick={() => setKindFilter(k)}
                style={{
                  padding: '4px 10px', borderRadius: '6px', border: '1.5px solid',
                  borderColor: kindFilter === k ? '#6366f1' : '#e5e7eb',
                  background: kindFilter === k ? '#eef2ff' : '#f9fafb',
                  color: kindFilter === k ? '#4338ca' : '#6b7280',
                  fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                }}
              >{label}</button>
            ))}
            <span style={{ width: '8px', borderLeft: '1px solid #e5e7eb', height: '18px', margin: '0 4px' }} />
            {['all', 'cash', 'upi', 'card', 'khata'].map(f => (
              <button
                key={f}
                onClick={() => setPayFilter(f)}
                style={{
                  padding: '4px 10px', borderRadius: '6px', border: '1.5px solid',
                  borderColor: payFilter === f ? '#f59e0b' : '#e5e7eb',
                  background: payFilter === f ? '#fef3c7' : '#f9fafb',
                  color: payFilter === f ? '#92400e' : '#6b7280',
                  fontSize: '11px', fontWeight: '700', cursor: 'pointer', textTransform: 'capitalize',
                }}
              >
                {f === 'all' ? 'All' : f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* History summary bar */}
      {tab === 'history' && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
          <div style={{ fontSize: '13px', fontWeight: '700', color: '#374151' }}>
            {filteredHistory.length} {filteredHistory.length === 1 ? 'bill' : 'bills'}{payFilter !== 'all' ? ` (${payFilter.toUpperCase()})` : ''}
          </div>
          <div style={{ fontSize: '16px', fontWeight: '800', color: '#111827', fontFamily: 'monospace' }}>
            {fmtPrice(filteredHistory.reduce((s, b) => s + Number(b.grand_total), 0))}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : tab === 'kitchen' ? (
          activeKots.length === 0 ? (
            <EmptyState icon={ChefHat} title="No active kitchen orders" description="New food items sent from POS will appear here" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {activeKots.map(k => <TicketCard key={k.id} ticket={k} kind="kot" onAdvance={(id, s) => advance('kot', id, s)} />)}
            </div>
          )
        ) : tab === 'bar' ? (
          activeBar.length === 0 ? (
            <EmptyState icon={Wine} title="No active bar orders" description="New liquor items sent from POS will appear here" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {activeBar.map(b => <TicketCard key={b.id} ticket={b} kind="bar" onAdvance={(id, s) => advance('bar', id, s)} />)}
            </div>
          )
        ) : (
          filteredHistory.length === 0 ? (
            <div>
              <EmptyState icon={History} title="No bills found" description="No paid bills in this range — try widening the dates" />
              <div style={{ textAlign: 'center', marginTop: '8px' }}>
                <button
                  onClick={() => applyQuickRange('7d')}
                  style={{ padding: '6px 14px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', color: '#374151', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
                >Show Last 7 Days</button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedHistory.map(([day, bills]) => (
                <div key={day}>
                  {multiDay && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 4px', marginBottom: '8px', borderBottom: '2px solid #e5e7eb' }}>
                      <span style={{ fontSize: '13px', fontWeight: '800', color: '#374151' }}>{day}</span>
                      <span style={{ fontSize: '12px', fontWeight: '700', color: '#6b7280' }}>
                        {bills.length} bills · {fmtPrice(bills.reduce((s, b) => s + Number(b.grand_total), 0))}
                      </span>
                    </div>
                  )}
                  <div className="space-y-4">
                    {bills.map(bill => (
                      <div key={bill.id} className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm hover:shadow-md transition-shadow">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                          <div>
                            <div style={{ fontSize: '15px', fontWeight: '800', color: '#111827', letterSpacing: '-0.3px' }}>{bill.bill_number}</div>
                            <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span>{orderLabel(bill)}</span>
                              {bill.floor_name && <><span>·</span><span>{bill.floor_name}</span></>}
                            </div>
                            {bill.khata_customer_name && (
                              <div style={{ fontSize: '12px', fontWeight: '600', color: '#c2410c', marginTop: '2px' }}>
                                👤 {bill.khata_customer_name}
                                {bill.khata_status === 'pending' && <span style={{ background: '#fee2e2', color: '#dc2626', fontSize: '9px', fontWeight: '800', padding: '1px 5px', borderRadius: '4px', marginLeft: '4px' }}>UNPAID</span>}
                                {bill.khata_status === 'collected' && <span style={{ background: '#f0fdf4', color: '#15803d', fontSize: '9px', fontWeight: '800', padding: '1px 5px', borderRadius: '4px', marginLeft: '4px' }}>COLLECTED</span>}
                              </div>
                            )}
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontSize: '18px', fontWeight: '800', color: '#111827', fontFamily: 'monospace' }}>{fmtPrice(bill.grand_total)}</div>
                            <div style={{ marginTop: '4px' }}>{getPaymentBadge(bill.payment_method, bill.khata_status, bill.khata_customer_name)}</div>
                          </div>
                        </div>
                        <div className="border-t border-gray-100 pt-3">
                          <div className="space-y-1">
                            {bill.items?.map((item, i) => (
                              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0', fontSize: '13px', color: '#374151' }}>
                                <span>
                                  <span style={{ marginRight: '5px' }}>{item._kind === 'liquor' ? '🥃' : '🍛'}</span>
                                  {item.item_name}
                                  {item.peg_size_ml && <span style={{ fontSize: '10px', color: '#6b7280', marginLeft: '4px', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>{item.peg_size_ml}ml</span>}
                                </span>
                                <span style={{ fontWeight: '700', color: '#6b7280', fontSize: '12px' }}>×{item.quantity}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-xs text-gray-500 mt-3">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {bill.paid_at ? formatDistanceToNow(parseISO(bill.paid_at), { addSuffix: true }) : '—'}
                          </span>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              onClick={() => openBillDetails(bill.id)}
                              style={{ padding: '4px 12px', borderRadius: '6px', border: '1.5px solid #e5e7eb', background: '#fff', color: '#374151', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}
                            >View</button>
                            <button
                              onClick={() => reprint(bill.id)}
                              style={{ padding: '4px 12px', borderRadius: '6px', border: '1.5px solid #e5e7eb', background: '#f9fafb', color: '#374151', fontSize: '11px', fontWeight: '700', cursor: 'pointer' }}
                            >🖨 Reprint</button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {/* Bill details modal — full bill via getBill */}
      {viewBill && (
        <Modal
          isOpen={!!viewBill}
          onClose={() => setViewBill(null)}
          title={viewBill.bill_number ? `Bill ${viewBill.bill_number}` : 'Bill Details'}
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
                    <div className="text-xs text-gray-600 mt-0.5">
                      👤 {viewBill.customer_name}
                      {viewBill.customer_phone && <span className="text-gray-400"> · {viewBill.customer_phone}</span>}
                    </div>
                  )}
                  {viewBill.customer_address && <div className="text-xs text-gray-400">{viewBill.customer_address}</div>}
                </div>
                <div className="text-xs text-gray-400">{viewBill.paid_at ? String(viewBill.paid_at).slice(0, 16) : ''}</div>
              </div>

              {/* Items */}
              <div className="border-t border-gray-100 pt-2 divide-y divide-gray-50">
                {(viewBill.items || []).map((item, i) => (
                  <div key={i} className="flex justify-between py-1.5">
                    <span className="text-gray-700">{item.item_name} <span className="text-gray-400">×{item.quantity}</span></span>
                    <span className="font-semibold text-gray-800">{fmtPrice(item.line_total ?? (item.quantity * item.unit_price))}</span>
                  </div>
                ))}
              </div>

              {/* Totals */}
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
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}
