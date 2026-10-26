import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Share2, Play, Square, Banknote, XCircle, ArrowLeftRight, AlertTriangle, ExternalLink } from 'lucide-react'
import { ReportShell, fmtC } from './ReportShell'
import { reportDocMulti } from '../../utils/reportDoc'
import { Button } from '../shared/Button'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { useToast } from '../Toast'

// End of Day / Daily Collection — moved verbatim from the old Reports EOD tab.
export function EodPanel({ onBack }) {
  const navigate = useNavigate()
  const currency = useSettingsStore(s => s.currency())
  const restaurantName = useSettingsStore(s => s.restaurantName())
  const { user } = useAuthStore()
  const toast = useToast()
  // Local date — toISOString() is UTC and is wrong 00:00–05:30 IST.
  const today = new Date().toLocaleDateString('en-CA')
  const [eodDate, setEodDate] = useState(today)
  const [eodData, setEodData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [shiftOpen, setShiftOpen] = useState(null)
  const [shiftStats, setShiftStats] = useState(null)
  // Shift lifecycle — float in / settle, all inline on the card.
  const [floatIn, setFloatIn] = useState('')
  const [settling, setSettling] = useState(false)
  const [counted, setCounted] = useState('')
  const [taken, setTaken] = useState('')
  const [sNotes, setSNotes] = useState('')
  const [confirmClose, setConfirmClose] = useState(false)
  const [dayBusy, setDayBusy] = useState(false)
  const confirmTimer = useRef(null)
  // Quick cash-out entry — owner withdrawals / petty cash leaving the drawer.
  // 'Owner Withdrawal' = petty cash / misc · 'Owner Transfer' = cash to owner.
  const [showCashOut, setShowCashOut] = useState(false)
  const [coCategory, setCoCategory] = useState('Owner Withdrawal')
  const [coPayee, setCoPayee] = useState('')
  const [coAmount, setCoAmount] = useState('')
  const [coNote, setCoNote] = useState('')
  const [coBusy, setCoBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError(false)
    try {
      const [d, cur] = await Promise.all([
        window.api.reports.endOfDay(eodDate),
        window.api.shifts.getCurrent(),
      ])
      setEodData(d); setShiftOpen(cur?.id ? cur : null)
      if (cur?.id) {
        try { setShiftStats(await window.api.shifts.getStats(cur.id)) } catch { setShiftStats(null) }
      } else {
        setShiftStats(null)
        // No day running — prefill the start float from the last carried cash.
        try {
          const lf = await window.api.shifts.lastFloat()
          setFloatIn(lf?.carried > 0 ? String(Math.round(lf.carried)) : '')
        } catch { setFloatIn('') }
      }
    } catch { setError(true) }
    setLoading(false)
  }, [eodDate])

  useEffect(() => {
    load()
  }, [load])

  // ── Payment-method verify/correct ────────────────────────────────────
  // Expanding a breakdown row lists that date's bills for that method so the
  // owner can eyeball them pre-close and flip a mis-tagged one. bills and the
  // payments ledger move together in billing:updatePaymentMethod.
  const [corrections, setCorrections] = useState({})
  const refreshDayBills = async () => {
    try {
      const [bills, corr] = await Promise.all([
        window.api.billing.getByDateRange(eodDate, eodDate),
        window.api.billing.getPaymentCorrections(eodDate),
      ])
      setDayBills(bills)
      const map = {}
      for (const c of corr || []) map[c.bill_id] = c
      setCorrections(map)
    } catch { setDayBills([]); setCorrections({}) }
  }
  const toggleMethodBills = (method) => {
    if (expandedMethod === method) { setExpandedMethod(null); return }
    setExpandedMethod(method)
    refreshDayBills()
  }
  const correctMethod = async (bill, method) => {
    if (fixBusy) return
    setFixBusy(bill.id)
    try {
      const r = await window.api.billing.updatePaymentMethod(bill.id, method, user?.id, 'EOD verification')
      if (!r?.success) { toast.error(r?.error || 'Correction failed') }
      else {
        toast.success(`${bill.bill_number} → ${method.toUpperCase()}`)
        await refreshDayBills()
        load()
      }
    } catch (e) { toast.error(e.message) }
    setFixBusy(null)
  }

  // Records a cash withdrawal as a cash expense — expenses:create auto-links
  // it to the open shift, so the close settlement subtracts it automatically.
  const saveCashOut = async () => {
    const amt = parseFloat(coAmount)
    if (!(amt > 0)) { toast.error('Enter an amount'); return }
    const payee = coPayee.trim() || 'Owner'
    setCoBusy(true)
    try {
      // Dedicated category so withdrawals report cleanly; create if missing.
      let cats = await window.api.expenses.getCategories()
      let cat = (cats || []).find(c => String(c.name).toLowerCase() === coCategory.toLowerCase())
      if (!cat) {
        const ac = await window.api.expenses.addCategory(coCategory)
        if (ac && ac.success === false) toast.warning(`Category not created: ${ac.error || 'failed'}`)
        cats = await window.api.expenses.getCategories()
        cat = (cats || []).find(c => String(c.name).toLowerCase() === coCategory.toLowerCase())
      }
      const r = await window.api.expenses.create({
        amount: amt,
        payment_method: 'cash',
        category_id: cat?.id || null,
        payee,
        notes: coNote.trim(),
        created_by: user?.id,
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to save'); setCoBusy(false); return }
      toast.success(`Cash out ${fmtC(amt, currency)} recorded`)
      setCoAmount(''); setCoNote(''); setShowCashOut(false)
      load()
    } catch (e) { toast.error(e.message) }
    setCoBusy(false)
  }

  const voidCashOut = async (id) => {
    try {
      const r = await window.api.expenses.updateStatus(id, 'void', user?.id, 'voided from End of Day')
      if (r && r.success === false) { toast.error(r.error || 'Failed to void'); return }
      toast.success('Cash out voided')
      load()
    } catch (e) { toast.error(e.message) }
  }

  // ── Day lifecycle ─────────────────────────────────────────────────
  // Start day → drawer opens with a float. Close day → settlement ladder:
  // float + cash sales − cash out = expected → count → take-home → carry.
  const opening = Number(shiftOpen?.opening_cash || 0)
  const cashSales = Number(shiftStats?.cash_sales || 0)
  const cashExp = Number(shiftStats?.cash_expenses || 0)
  const expectedDrawer = opening + cashSales - cashExp
  // Physical count — blank means the drawer matches expectation (variance 0).
  const countedN = counted === '' ? null : (parseFloat(counted) || 0)
  const drawerTotal = countedN == null ? expectedDrawer : countedN
  const varianceN = countedN == null ? 0 : countedN - expectedDrawer
  const takenN = parseFloat(taken) || 0
  // Take-home splits whatever the drawer actually holds.
  const carried = drawerTotal - takenN
  const takenTooHigh = taken !== '' && takenN > drawerTotal

  // The open shift renders as the live card only on dates it actually
  // overlaps — on earlier dates it would look like it belongs to that day.
  const shiftOpenDate = String(shiftOpen?.opening_time || '').slice(0, 10)
  const showLiveShift = !!shiftOpen && eodDate >= shiftOpenDate
  const dayShifts = eodData?.dayShifts || []
  // Settled sessions on this date other than the currently-running one —
  // shown as "Settled earlier" rows under the live card on today's view.
  const settledSessions = dayShifts.filter(s => s.id && s.id !== shiftOpen?.id)

  // Carried open tables — orders still live at close. Each row offers
  // Auto-bill (freeze the tab → billed, collects next shift) or Settle at
  // POS; doing nothing carries the order open into the next shift.
  const carriedOrders = Array.isArray(shiftStats?.carried_orders) ? shiftStats.carried_orders : []
  const carriedTotal = carriedOrders.reduce((s, o) => s + (Number(o.total) || 0), 0)
  const [billBusy, setBillBusy] = useState(null) // order id mid auto-bill

  const autoBillOrder = async (o) => {
    setBillBusy(o.id)
    try {
      // Held orders can't bill — the parked status guards billing. Wake it
      // first, same pattern mergeGroup uses on a held host. If unhold fails,
      // generateBill would hit that guard anyway — surface the real cause.
      if (o.status === 'held') {
        const u = await window.api.orders.unhold(o.id)
        if (u && u.success === false) { toast.error(u.error || 'Could not resume held order'); return }
      }
      const order = await window.api.orders.getById(o.id)
      const items = (order?.items || []).map(i => ({
        menu_item_id: i.menu_item_id,
        name: i.item_name,
        quantity: i.quantity,
        unit_price: i.unit_price,
      }))
      if (!items.length) { toast.error('Order has no items'); return }
      // Server-side totals are authoritative — discount zero, payment is
      // recorded when the customer actually pays (next shift's cash ledger).
      const mi = await window.api.menu.getItems()
      const itemsWithInv = items.map(i => {
        const m = (mi || []).find(x => x.id === i.menu_item_id)
        return { ...i, inventory_item_id: m?.inventory_item_id || null, peg_size_ml: m?.peg_size_ml || null }
      })
      const r = await window.api.billing.generateBill({
        order_id: o.id,
        table_id: o.table_id || null,
        user_id: user?.id,
        items: itemsWithInv,
        discount_type: 'none',
        payment_method: 'cash',
        idempotency_key: crypto.randomUUID(),
      }, false)
      if (!r?.success) { toast.error(r?.error || 'Auto-bill failed'); return }
      toast.success(`${o.table_label || 'Order'} billed — ${r.billNumber} · collects next shift`)
      setShiftStats(await window.api.shifts.getStats(shiftOpen.id))
    } catch (e) { toast.error(e.message) } finally { setBillBusy(null) }
  }

  // Jump to the order's own context — table bills open the table, quick
  // orders (takeaway/delivery) open their quick-bill lane.
  const openAtPos = (o) => {
    if (o.table_id) navigate(`/pos/table/${o.table_id}`)
    else if (o.order_type === 'takeaway' || o.order_type === 'delivery') navigate(`/pos/quick/${o.order_type}`)
    else navigate('/tables')
  }

  // Shared carried-orders block — the live card shows it as the morning
  // handover; the settle view shows it again under "close anyway".
  const carriedBlock = carriedOrders.length > 0 && (
    <div className="border border-amber-200 rounded-lg overflow-hidden">
      <div className="flex justify-between items-center bg-amber-50 px-3 py-2">
        <span className="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
          Open tables — {fmtC(carriedTotal, currency)} on tabs
        </span>
        <span className="text-[10px] font-semibold text-amber-600">no action = carries open</span>
      </div>
      {carriedOrders.map(o => {
        const ageH = Math.max(0, (Date.now() - new Date(String(o.created_at).replace(' ', 'T'))) / 3600000)
        const carried = !!o.carried_in
        return (
          <div key={o.id} className="flex items-center justify-between gap-2 px-3 py-2 border-t border-amber-100 text-xs">
            <div className="min-w-0">
              <div className="font-bold text-gray-900 flex items-center gap-1.5">
                {o.table_label || `#${o.id}`}
                {carried && <span className="text-[9px] font-extrabold text-violet-700 bg-violet-100 px-1 rounded">CARRIED</span>}
                <span className={`text-[9px] font-extrabold px-1 rounded ${o.status === 'billed' ? 'text-red-700 bg-red-100' : o.status === 'held' ? 'text-amber-700 bg-amber-100' : 'text-emerald-700 bg-emerald-100'}`}>
                  {o.status === 'billed' ? 'BILLED' : o.status === 'held' ? 'HELD' : 'OPEN'}
                </span>
              </div>
              <div className="text-gray-500">
                {o.item_count} item{o.item_count !== 1 ? 's' : ''} · {ageH >= 1 ? `${Math.floor(ageH)}h ago` : 'just now'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <span className="font-extrabold tabular-nums text-gray-900">{fmtC(o.total, currency)}</span>
              {o.status === 'billed' ? (
                <button
                  onClick={() => openAtPos(o)}
                  title="Unpaid bill — collect at POS"
                  className="px-2 py-1 text-[10px] font-extrabold text-white bg-emerald-600 rounded hover:bg-emerald-700">
                  Collect
                </button>
              ) : (
                <button
                  onClick={() => autoBillOrder(o)}
                  disabled={billBusy === o.id}
                  className="px-2 py-1 text-[10px] font-extrabold text-white bg-amber-600 rounded hover:bg-amber-700 disabled:opacity-50">
                  {billBusy === o.id ? '…' : 'Auto-bill'}
                </button>
              )}
              <button
                onClick={() => openAtPos(o)}
                title="Settle at POS"
                className="px-1.5 py-1 text-gray-500 hover:text-gray-800 border border-gray-200 rounded">
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )

  // Needs-attention strip (today's view only): unsettled orders + khata due
  // — surfaced eagerly instead of hiding inside the settle form.
  const attnOpenOrders = Number(shiftStats?.open_orders || 0)
  const attnKhata = eodData?.paymentBreakdown?.find(p => p.payment_method === 'khata_pending')
  const attnKhataCount = attnKhata?.count || 0
  const attnKhataTotal = Number(attnKhata?.total || 0)
  // Orders opened under a previous shift — the "carried in" morning handover.
  const attnCarriedIn = Number(shiftStats?.carried_in_count || 0)
  const attnCarriedTotal = Number(shiftStats?.carried_in_total || 0)
  // Hand-priced bill lines this shift — audit flag, keeps the strip alive
  // even when nothing is pending.
  const attnOvr = Number(shiftStats?.overridden_lines || 0)
  const attnOvrDiff = Number(shiftStats?.overridden_diff || 0)
  const attnClear = attnOpenOrders === 0 && attnKhataCount === 0 && attnOvr === 0

  const resetSettle = () => {
    setSettling(false); setCounted(''); setTaken(''); setSNotes(''); setConfirmClose(false)
    clearTimeout(confirmTimer.current)
  }

  const doStartDay = async () => {
    setDayBusy(true)
    try {
      const r = await window.api.shifts.open({
        opened_by: user?.id,
        shift_name: 'Day Shift',
        opening_cash: parseFloat(floatIn) || 0,
        notes: '',
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to start the day'); setDayBusy(false); return }
      toast.success('Shift started')
      load(); window.dispatchEvent(new Event('shift-changed'))
    } catch (e) { toast.error(e.message) }
    setDayBusy(false)
  }

  // Two-tap confirm — first tap arms for 3s, second executes.
  const handleCloseDayTap = () => {
    if (!confirmClose) {
      setConfirmClose(true)
      clearTimeout(confirmTimer.current)
      confirmTimer.current = setTimeout(() => setConfirmClose(false), 3000)
      return
    }
    setConfirmClose(false); clearTimeout(confirmTimer.current)
    doCloseDay()
  }

  const doCloseDay = async () => {
    if (takenTooHigh) { toast.error('Take-home is more than the expected cash'); return }
    setDayBusy(true)
    try {
      const r = await window.api.shifts.close(shiftOpen.id, {
        closed_by: user?.id,
        closing_cash: Math.max(0, drawerTotal),
        expected_closing_cash: expectedDrawer,
        cash_variance: varianceN,
        cash_withdrawn: takenN,
        cash_carried: Math.max(0, carried),
        shift_notes: sNotes,
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to close the day'); setDayBusy(false); return }
      toast.success(`Settled · ${fmtC(Math.max(0, carried), currency)} carried into the new shift`)
      resetSettle()
      load(); window.dispatchEvent(new Event('shift-changed'))
    } catch (e) { toast.error(e.message) }
    setDayBusy(false)
  }

  const navigateEodDate = (days) => {
    const date = new Date(`${eodDate}T00:00:00`)
    date.setDate(date.getDate() + days)
    const next = date.toLocaleDateString('en-CA')
    if (next > today) return // future dates have no data — cap like the input's max
    setEodDate(next)
  }

  // 'HH:MM' on the viewed date, 'd Mon, HH:MM' on other dates — a shift can
  // run for days, so open/close stamps need the date attached to stay honest.
  const fmtWhen = (ts) => {
    const s = String(ts || '')
    if (s.length < 16) return '—'
    const hm = s.slice(11, 16)
    const d = s.slice(0, 10)
    return d === eodDate
      ? hm
      : `${new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${hm}`
  }

  const handleShareText = () => {
    if (!eodData) return
    const d = eodData
    const text = `${restaurantName.toUpperCase()} - ${new Date(d.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
Total Bills: ${d.totalSales.bill_count}
Food: ₹${Number(d.totalSales.food_total).toLocaleString('en-IN')} | Liquor: ₹${Number(d.totalSales.liquor_total).toLocaleString('en-IN')}
Total: ₹${Number(d.totalSales.grand_total).toLocaleString('en-IN')}
Cash: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'cash')?.total || 0).toLocaleString('en-IN')} | UPI: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'upi')?.total || 0).toLocaleString('en-IN')} | Card: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'card')?.total || 0).toLocaleString('en-IN')}${d.paymentBreakdown.find(p => p.payment_method === 'khata_pending') ? ` | Khata due: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'khata_pending').total).toLocaleString('en-IN')}` : ''}${d.cashExpenses?.length ? `\nCash out: ₹${Number(d.cashExpenses.reduce((s, e) => s + Number(e.amount || 0), 0)).toLocaleString('en-IN')}` : ''}
Top item: ${d.topItems[0]?.item_name || 'N/A'} (${d.topItems[0]?.qty || 0} sold)
vs Yesterday: ${d.yesterdaySales.total > 0 ? ((d.totalSales.grand_total - d.yesterdaySales.total) / d.yesterdaySales.total * 100).toFixed(0) + '%' : 'N/A'}`
    navigator.clipboard.writeText(text)
    toast.success('Summary copied to clipboard')
  }

  return (
    <ReportShell
      title="Daily Collection (End of Day)" description="Full-day totals, payments, items, tables and shift"
      onBack={onBack} loading={loading} error={error} isEmpty={!eodData}
      emptyText="No data for this date"
      filters={
        <div className="flex items-center gap-3 no-print">
          <button onClick={() => navigateEodDate(-1)} className="p-1.5 hover:bg-gray-100 rounded-lg"><ChevronLeft className="w-4 h-4" /></button>
          <input type="date" value={eodDate} max={today} onChange={e => setEodDate(e.target.value)}
            className="px-3 py-1.5 border border-gray-200 rounded-lg text-sm font-medium" />
          <button onClick={() => navigateEodDate(1)} disabled={eodDate >= today} className="p-1.5 hover:bg-gray-100 rounded-lg disabled:opacity-30 disabled:hover:bg-transparent"><ChevronRight className="w-4 h-4" /></button>
        </div>
      }
      actions={<Button variant="secondary" size="sm" icon={Share2} onClick={handleShareText}>Share as Text</Button>}
      doc={eodData ? reportDocMulti({
        title: 'Daily Collection (End of Day)',
        subtitle: 'Full-day totals, payments, items, tables and shift',
        meta: [['Date', new Date(eodData.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })]],
        tables: [
          {
            head: [{ label: 'Metric' }, { label: 'Value', right: true }],
            rows: [
              ['Total Bills', eodData.totalSales.bill_count],
              ['Food Sales', fmtC(eodData.totalSales.food_total, currency)],
              ['Liquor Sales', fmtC(eodData.totalSales.liquor_total, currency)],
              ['Discount Given', fmtC(eodData.totalSales.total_discount, currency)],
              ['Grand Total', fmtC(eodData.totalSales.grand_total, currency)],
              ['Yesterday Total', eodData.yesterdaySales.total > 0 ? fmtC(eodData.yesterdaySales.total, currency) : '—'],
            ],
          },
          {
            head: [{ label: 'Payment Mode' }, { label: 'Bills', right: true }, { label: 'Amount', right: true }],
            rows: eodData.paymentBreakdown.map((p) => [p.payment_method, p.count, fmtC(p.total, currency)]),
          },
          {
            head: [{ label: '#' }, { label: 'Top Items' }, { label: 'Qty', right: true }, { label: 'Revenue', right: true }],
            rows: eodData.topItems.map((it, i) => [i + 1, it.item_name, it.qty, fmtC(it.revenue, currency)]),
          },
          {
            head: [{ label: 'Hour' }, { label: 'Bills', right: true }, { label: 'Sales', right: true }],
            rows: eodData.hourlyBreakdown.map((h) => [`${h.hour}:00`, h.bill_count, fmtC(h.total, currency)]),
          },
          {
            head: [{ label: 'Table' }, { label: 'Bills', right: true }, { label: 'Total', right: true }],
            rows: eodData.tablesSummary.map((t) => [`T-${t.table_number}`, t.bill_count, fmtC(t.total, currency)]),
          },
          ...((eodData.cashExpenses || []).length ? [{
            head: [{ label: 'Cash Out' }, { label: 'Payee' }, { label: 'Category' }, { label: 'Amount', right: true }],
            rows: eodData.cashExpenses.map((e) => [e.expense_number || `#${e.id}`, e.payee || '—', e.category_name, fmtC(e.amount, currency)]),
          }] : []),
          ...(eodData.shiftInfo?.id ? [{
            head: [{ label: 'Shift' }, { label: 'Detail', right: true }],
            rows: [
              ['Opened', `${eodData.shiftInfo.opened_by_name || ''} · ${new Date(eodData.shiftInfo.opening_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`],
              ...(eodData.shiftInfo.closing_time ? [['Closed', new Date(eodData.shiftInfo.closing_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })]] : []),
              ['Duration', `${Math.round((new Date(eodData.shiftInfo.closing_time || new Date()) - new Date(eodData.shiftInfo.opening_time)) / 3600000)} hours`],
            ],
          }] : []),
        ],
      }) : null}
      dateTag={eodDate}>

      {eodData && (
        <div className="space-y-5">
          {/* Cash in Drawer — standalone live box. The number the owner asks
              for at close: float + cash sales − cash out, before settling. */}
          {showLiveShift && (
            <div className="rounded-xl border-2 border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50 px-5 py-3.5 flex items-center gap-5">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-widest text-amber-700">Cash in drawer — now</div>
                <div className="text-2xl font-extrabold tabular-nums text-amber-800 leading-tight">{fmtC(expectedDrawer, currency)}</div>
              </div>
              <div className="text-[11px] font-semibold text-amber-700/80 leading-snug border-l border-amber-200 pl-4">
                float {fmtC(opening, currency)} + sales {fmtC(cashSales, currency)} − cash out {fmtC(cashExp, currency)}
                {countedN != null && settling && (
                  <span className={`block font-bold ${varianceN < 0 ? 'text-red-600' : varianceN > 0 ? 'text-emerald-600' : ''}`}>
                    counted {fmtC(countedN, currency)} — {varianceN === 0 ? 'matches' : `${varianceN > 0 ? '+' : '−'}${fmtC(Math.abs(varianceN), currency)}`}
                  </span>
                )}
              </div>
            </div>
          )}
          {/* Zone 1 — the cash ritual: shift lifecycle + cash out side by side */}
          <div className="grid grid-cols-5 gap-4 items-start">
          {/* Shift & Cash — the drawer session lives on this card:
              float → live drawer position → settle. Settle auto-starts the
              next shift with the carried cash; a shift may run for days. */}
          <div className="col-span-3 bg-white border-2 border-amber-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-gray-900">Shift & Cash</h3>
              {showLiveShift ? (
                <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5">
                  Running · since {fmtWhen(shiftOpen.opening_time)}
                </span>
              ) : (
                <span className="text-[11px] font-bold text-gray-500 bg-gray-100 border border-gray-200 rounded-full px-2.5 py-0.5">No shift running</span>
              )}
            </div>

            {showLiveShift ? (
              !settling ? (
                <>
                  {/* Live drawer position */}
                  <div className="space-y-1.5 text-sm">
                    <div className="flex justify-between"><span className="text-gray-600">Opened</span><span className="text-gray-900">{shiftOpen.opened_by_name || '—'} · {fmtWhen(shiftOpen.opening_time)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-600">Opening float</span><span className="font-semibold tabular-nums text-gray-900">{fmtC(opening, currency)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-600">+ Cash sales</span><span className="font-semibold tabular-nums text-gray-900">{fmtC(cashSales, currency)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-600">− Cash out</span><span className="font-semibold tabular-nums text-rose-600">− {fmtC(cashExp, currency)}</span></div>
                    <div className="flex justify-between pt-1.5 border-t border-gray-100">
                      <span className="font-bold text-amber-700">Expected in drawer</span>
                      <span className="font-extrabold tabular-nums text-amber-700">{fmtC(expectedDrawer, currency)}</span>
                    </div>
                  </div>
                  {/* Carried tabs — visible on the live card too, so the
                      morning shift sees the handover before pressing Settle. */}
                  {carriedBlock}

                  {/* Settle only makes sense while looking at today — on a
                      past date the card is a read-only position snapshot. */}
                  {eodDate === today ? (
                    <button onClick={() => setSettling(true)}
                      className="mt-3 w-full py-2 text-sm font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center justify-center gap-2">
                      <Square className="w-4 h-4" /> Settle Cash
                    </button>
                  ) : (
                    <div className="mt-3 text-[11px] text-gray-400 text-center">Still running — settle it from today's view.</div>
                  )}
                  {settledSessions.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-amber-100 space-y-2">
                      <div className="text-[10px] font-bold text-gray-500 uppercase">Settled earlier on this date</div>
                      {settledSessions.map(s => (
                        <div key={s.id} className="flex justify-between text-xs text-gray-600">
                          <span>{fmtWhen(s.opening_time)} → {fmtWhen(s.closing_time)} · {s.closed_by_name || '—'}</span>
                          <span className="tabular-nums">took {fmtC(s.cash_withdrawn || 0, currency)} · left {fmtC(s.cash_carried || 0, currency)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                /* ── Close-day settlement, inline ── */
                <div className="space-y-3">
                  {((shiftStats?.pending_khata_count || 0) > 0 || (shiftStats?.open_orders || 0) > 0) && (
                    <div className="flex items-start gap-2 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                      <span>
                        {(shiftStats?.pending_khata_count || 0) > 0 && `${shiftStats.pending_khata_count} khata bill${shiftStats.pending_khata_count !== 1 ? 's' : ''} ${fmtC(shiftStats.pending_khata_total || 0, currency)} pending — carries to khata`}
                        {(shiftStats?.pending_khata_count || 0) > 0 && (shiftStats?.open_orders || 0) > 0 && ' · '}
                        {(shiftStats?.open_orders || 0) > 0 && `${shiftStats.open_orders} order${shiftStats.open_orders !== 1 ? 's' : ''} unsettled — close anyway?`}
                      </span>
                    </div>
                  )}
                  {carriedBlock}
                  <div className="bg-gray-50 rounded-lg p-3 space-y-1.5 text-sm">
                    <div className="flex justify-between"><span className="text-gray-600">Opening float</span><span className="font-semibold tabular-nums text-gray-900">{fmtC(opening, currency)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-600">Cash sales</span><span className="font-semibold tabular-nums text-gray-900">{fmtC(cashSales, currency)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-600">Cash out</span><span className="font-semibold tabular-nums text-rose-600">− {fmtC(cashExp, currency)}</span></div>
                    <div className="flex justify-between pt-1.5 border-t border-gray-200"><span className="font-bold text-amber-700">Expected in drawer</span><span className="font-extrabold tabular-nums text-amber-700">{fmtC(expectedDrawer, currency)}</span></div>
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3 space-y-2">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-gray-500">Counted in drawer</span>
                    <input type="number" min="0" autoFocus value={counted} onChange={e => setCounted(e.target.value)}
                      placeholder={`Physical count (₹) — blank = ${fmtC(expectedDrawer, currency)}`}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base font-extrabold text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400" />
                    {countedN != null && (
                      <div className={`flex justify-between text-sm font-bold ${varianceN < 0 ? 'text-red-600' : varianceN > 0 ? 'text-emerald-600' : 'text-gray-500'}`}>
                        <span>{varianceN < 0 ? 'Shortfall' : varianceN > 0 ? 'Excess' : 'Matches expected'}</span>
                        <span className="tabular-nums">{varianceN !== 0 ? `${varianceN > 0 ? '+' : '−'}${fmtC(Math.abs(varianceN), currency)}` : '—'}</span>
                      </div>
                    )}
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3 space-y-2">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-gray-500">Take home</span>
                    <input type="number" min="0" value={taken} onChange={e => setTaken(e.target.value)}
                      placeholder="Cash taken home (₹) — 0 = keep all"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base font-extrabold text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400" />
                    {takenTooHigh && <div className="text-[11px] font-bold text-red-600">Can't take more than {fmtC(drawerTotal, currency)}.</div>}
                    <div className="flex items-center justify-between bg-violet-50 border border-violet-200 rounded-lg px-3 py-2">
                      <span className="text-xs font-bold text-violet-700">Left in drawer — next shift's float</span>
                      <span className="text-sm font-extrabold text-violet-700 tabular-nums">{fmtC(Math.max(0, carried), currency)}</span>
                    </div>
                  </div>
                  <textarea value={sNotes} onChange={e => setSNotes(e.target.value)} rows={2}
                    placeholder="Notes — shortfall reason, change owed…"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none resize-none" />
                  <div className="flex gap-2">
                    <button onClick={resetSettle} disabled={dayBusy}
                      className="flex-1 py-2 text-sm font-bold text-gray-600 bg-gray-100 border border-gray-200 rounded-lg hover:bg-gray-200 disabled:opacity-50">
                      Cancel
                    </button>
                    <button onClick={handleCloseDayTap} disabled={dayBusy || takenTooHigh}
                      className={`flex-1 py-2 text-sm font-extrabold text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed ${confirmClose ? 'bg-red-700 animate-pulse' : 'bg-red-600 hover:bg-red-700'}`}>
                      {dayBusy ? 'Settling…' : confirmClose ? 'Sure? Tap again' : 'Settle'}
                    </button>
                  </div>
                </div>
              )
            ) : (
              <div className="space-y-3">
                {dayShifts.length > 0 ? (
                  dayShifts.map(s => (
                    <div key={s.id} className={`space-y-1.5 text-sm ${dayShifts.length > 1 ? 'pb-3 border-b border-amber-100 last:border-0 last:pb-0' : ''}`}>
                      <div className="flex justify-between">
                        <span className="text-gray-600">Opened:</span>
                        <span className="text-gray-900">{s.opened_by_name || '—'} · {fmtWhen(s.opening_time)}</span>
                      </div>
                      {s.closing_time ? (
                        <>
                          <div className="flex justify-between">
                            <span className="text-gray-600">Settled:</span>
                            <span className="text-gray-900">{s.closed_by_name || '—'} · {fmtWhen(s.closing_time)}</span>
                          </div>
                          <div className="pt-1.5 mt-1.5 border-t border-amber-100 space-y-1.5">
                            <div className="flex justify-between"><span className="text-gray-600">Expected cash</span><span className="tabular-nums text-gray-900">{fmtC(s.expected_closing_cash || 0, currency)}</span></div>
                            <div className="flex justify-between"><span className="text-gray-600">Counted cash</span><span className="tabular-nums text-gray-900">{fmtC(s.closing_cash || 0, currency)}</span></div>
                            <div className="flex justify-between">
                              <span className="text-gray-600">Variance</span>
                              <span className={`tabular-nums font-semibold ${(s.cash_variance || 0) < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmtC(s.cash_variance || 0, currency)}</span>
                            </div>
                            <div className="flex justify-between"><span className="text-gray-600">Owner took home</span><span className="tabular-nums text-gray-900">{fmtC(s.cash_withdrawn || 0, currency)}</span></div>
                            <div className="flex justify-between"><span className="text-gray-600">Carried to drawer</span><span className="tabular-nums text-gray-900">{fmtC(s.cash_carried || 0, currency)}</span></div>
                          </div>
                        </>
                      ) : (
                        <div className="text-[11px] font-semibold text-amber-700">Still running — live drawer shown on today's view.</div>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="text-sm text-gray-400">No shift recorded on this date.</div>
                )}
                {/* Start a shift — only on today's view; it's the fallback for
                    first launch / reset, settles auto-start the next shift. */}
                {eodDate === today && (
                  <div className="pt-3 border-t border-amber-100">
                    <div className="text-[10px] font-bold text-gray-500 uppercase mb-2">Start a shift</div>
                    <div className="flex items-end gap-2">
                      <div className="flex-1">
                        <label className="block text-[11px] text-gray-500 mb-0.5">Opening float (₹)</label>
                        <input type="number" min="0" value={floatIn} onChange={e => setFloatIn(e.target.value)}
                          placeholder="0"
                          className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm font-bold text-right tabular-nums outline-none focus:border-amber-400" />
                      </div>
                      <Button size="sm" icon={Play} onClick={doStartDay} disabled={dayBusy}>
                        {dayBusy ? 'Starting…' : 'Start Shift'}
                      </Button>
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1.5">Prefilled from the cash carried in the drawer — editable.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Cash Out — money that left the drawer (owner withdrawals, petty cash) */}
          <div className="col-span-2 bg-gray-50 border border-gray-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-gray-900">Cash Out</h3>
              {showCashOut && eodDate === today ? (
                <button onClick={() => setShowCashOut(false)}
                  className="text-[11px] font-bold text-gray-500 bg-gray-100 border border-gray-200 rounded-lg px-2.5 py-1 hover:bg-gray-200">
                  Cancel
                </button>
              ) : (
                <div className="flex items-center gap-1.5" title={eodDate !== today ? "Entries always post to today's drawer — switch to today to add" : undefined}>
                  <button onClick={() => { setCoCategory('Owner Withdrawal'); setShowCashOut(true) }} disabled={eodDate !== today}
                    className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 hover:bg-amber-100 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-amber-50">
                    <Banknote className="w-3.5 h-3.5" /> + Cash Out
                  </button>
                  <button onClick={() => { setCoCategory('Owner Transfer'); setCoPayee('Owner'); setShowCashOut(true) }} disabled={eodDate !== today}
                    className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 hover:bg-emerald-100 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-emerald-50">
                    <ArrowLeftRight className="w-3.5 h-3.5" /> To Owner
                  </button>
                </div>
              )}
            </div>

            {showCashOut && eodDate === today && (
              <div className="mb-3 pb-3 border-b border-gray-200">
                <div className="text-[10px] font-bold text-gray-500 uppercase mb-2">
                  {coCategory === 'Owner Transfer' ? 'Transfer cash to owner' : 'Cash out from drawer'}
                </div>
                <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-gray-500 uppercase">Payee</label>
                  <input value={coPayee} onChange={e => setCoPayee(e.target.value)} placeholder="Owner"
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm focus:border-amber-400 outline-none" />
                </div>
                <div className="w-28">
                  <label className="text-[10px] font-bold text-gray-500 uppercase">Amount ₹</label>
                  <input type="number" value={coAmount} onChange={e => setCoAmount(e.target.value)} placeholder="0"
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm font-bold tabular-nums focus:border-amber-400 outline-none" />
                </div>
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-gray-500 uppercase">Note</label>
                  <input value={coNote} onChange={e => setCoNote(e.target.value)} placeholder="Reason (optional)"
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm focus:border-amber-400 outline-none" />
                </div>
                <Button size="sm" onClick={saveCashOut} disabled={coBusy}>
                  {coBusy ? 'Saving…' : 'Save'}
                </Button>
                </div>
              </div>
            )}

            {eodData.cashExpenses?.length ? (
              <div className="space-y-1.5">
                {eodData.cashExpenses.map((e) => (
                  <div key={e.id} className="flex items-center justify-between text-sm group">
                    <span className="text-gray-700">
                      {e.payee || '—'} <span className="text-[11px] text-gray-400">{e.category_name}{e.notes ? ` · ${e.notes}` : ''}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-bold tabular-nums text-rose-600">− {fmtC(e.amount, currency)}</span>
                      {eodDate === today && (
                        <button onClick={() => voidCashOut(e.id)} title="Void this entry"
                          className="opacity-60 hover:opacity-100 p-0.5 rounded hover:bg-rose-50 transition-opacity">
                          <XCircle className="w-3.5 h-3.5 text-rose-400" />
                        </button>
                      )}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between pt-1.5 border-t border-gray-200 text-sm">
                  <span className="font-semibold text-gray-600">Total cash out</span>
                  <span className="font-extrabold tabular-nums text-rose-600">− {fmtC(eodData.cashExpenses.reduce((s, e) => s + Number(e.amount || 0), 0), currency)}</span>
                </div>
              </div>
            ) : (
              <div className="text-sm text-gray-400">No cash taken out{eodDate === today ? ' yet today' : ' on this date'}.</div>
            )}
            {eodData.nonCashExpenses?.length > 0 && (
              <div className="mt-2 pt-2 border-t border-gray-200 text-[11px] text-gray-400">
                Non-cash expenses: {eodData.nonCashExpenses.map(e => `${e.payee || '—'} ${fmtC(e.amount, currency)}`).join(' · ')}
              </div>
            )}
          </div>
          </div>

          {/* Needs attention — unsettled orders + khata due; eager on today's
              view so nothing gets discovered only after pressing Settle. */}
          {eodDate === today && (
            <div className={`flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-semibold ${attnClear ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
              {attnClear ? '✓ All clear — nothing pending' : (
                <>
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>
                    {attnOpenOrders > 0 && `${attnOpenOrders} order${attnOpenOrders !== 1 ? 's' : ''} still unsettled`}
                    {attnOpenOrders > 0 && attnKhataCount > 0 && ' · '}
                    {attnKhataCount > 0 && `${attnKhataCount} khata bill${attnKhataCount !== 1 ? 's' : ''} ${fmtC(attnKhataTotal, currency)} pending`}
                    {(attnOpenOrders > 0 || attnKhataCount > 0) && attnCarriedIn > 0 && ' · '}
                    {attnCarriedIn > 0 && `${attnCarriedIn} tab${attnCarriedIn !== 1 ? 's' : ''} ${fmtC(attnCarriedTotal, currency)} carried in`}
                    {(attnOpenOrders > 0 || attnKhataCount > 0 || attnCarriedIn > 0) && attnOvr > 0 && ' · '}
                    {attnOvr > 0 && `${attnOvr} hand-priced line${attnOvr !== 1 ? 's' : ''} (${attnOvrDiff >= 0 ? '+' : '−'}${fmtC(Math.abs(attnOvrDiff), currency)} vs list)`}
                  </span>
                </>
              )}
            </div>
          )}

          {/* Zone 2 — collections: grand total hero + payment reconciliation */}
          <div className="grid grid-cols-5 gap-4 items-stretch">
            <div className="col-span-2 bg-white border border-gray-200 border-t-4 border-t-purple-500 rounded-xl p-4">
              <div className="text-xs text-gray-500 font-medium">Grand Total</div>
              <div className="text-3xl font-extrabold text-gray-900 tabular-nums mt-1">{fmtC(eodData.totalSales.grand_total, currency)}</div>
              <div className="flex items-center gap-2 mt-1.5 text-xs font-semibold">
                <span className="text-gray-500">{eodData.totalSales.bill_count} bill{eodData.totalSales.bill_count !== 1 ? 's' : ''}</span>
                {eodData.yesterdaySales.total > 0 && (
                  <span className={eodData.totalSales.grand_total >= eodData.yesterdaySales.total ? 'text-emerald-600' : 'text-red-600'}>
                    {eodData.totalSales.grand_total >= eodData.yesterdaySales.total ? '▲' : '▼'} {Math.abs((eodData.totalSales.grand_total - eodData.yesterdaySales.total) / eodData.yesterdaySales.total * 100).toFixed(0)}% vs yesterday
                  </span>
                )}
              </div>
              <div className="text-[11px] text-gray-400 mt-2 pt-2 border-t border-gray-100">
                Food {fmtC(eodData.totalSales.food_total, currency)} · Liquor {fmtC(eodData.totalSales.liquor_total, currency)}{eodData.totalSales.total_discount > 0 ? ` · Discount −${fmtC(eodData.totalSales.total_discount, currency)}` : ''}
              </div>
            </div>

            {/* Payment Breakdown — the reconciliation surface */}
            <div className="col-span-3 bg-gray-50 border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Payment Breakdown</h3>
              <div className="space-y-2">
                {eodData.paymentBreakdown.map((p, i) => {
                  const pending = p.payment_method === 'khata_pending'
                  const cashOutSum = (eodData.cashExpenses || []).reduce((s, e) => s + Number(e.amount || 0), 0)
                  const cashOutN = (eodData.cashExpenses || []).length
                  const row = (label, val, cls = 'text-gray-700', strong = false) => (
                    <div key={label} className="flex justify-between">
                      <span className={strong ? 'font-bold text-gray-700' : 'text-gray-500'}>{label}</span>
                      <span className={`tabular-nums font-semibold ${cls}`}>{val}</span>
                    </div>
                  )
                  return (
                    <React.Fragment key={i}>
                      <button type="button" disabled={pending}
                        onClick={() => toggleMethodBills(p.payment_method)}
                        title={pending ? 'Collect khata from the Khata screen' : 'Tap to verify bills — fix a mis-tagged method'}
                        className={`w-full flex items-center justify-between text-sm rounded px-1 -mx-1 transition-colors ${pending ? 'cursor-default' : 'hover:bg-white cursor-pointer'}`}>
                        <span className={`capitalize flex items-center gap-1 ${pending ? 'text-rose-600 font-semibold' : 'text-gray-700'}`}>
                          <ChevronRight className={`w-3.5 h-3.5 transition-transform ${expandedMethod === p.payment_method ? 'rotate-90' : ''} ${pending ? 'invisible' : ''}`} />
                          {pending ? 'Khata (pending)' : p.payment_method}
                        </span>
                        <span className={`font-bold ${pending ? 'text-rose-600' : 'text-gray-900'}`}>{fmtC(p.total, currency)} ({p.count} bills)</span>
                      </button>
                      {/* Verify list — the day's bills under this method. Tap a
                          chip to correct a mis-tagged method (audited). */}
                      {expandedMethod === p.payment_method && (
                        <div className="ml-3 pl-3 mt-1 mb-1 border-l-2 border-purple-200 space-y-1 text-xs">
                          {dayBills == null && <div className="text-gray-400 py-1">Loading…</div>}
                          {(dayBills || []).filter(b => b.payment_method === p.payment_method && b.khata_status !== 'pending' && !Number(b.is_voided)).map(b => (
                            <div key={b.id} className="flex items-center justify-between gap-2">
                              <span className="text-gray-600 truncate">
                                <span className="font-mono font-bold text-gray-800">{b.bill_number}</span>
                                {b.table_number ? ` · T-${b.table_number}` : ''}
                                {corrections[b.id] && (
                                  <span className="ml-1 text-[9px] font-bold text-rose-500 uppercase"
                                    title={`Corrected ${corrections[b.id].old_method} → ${corrections[b.id].new_method} by ${corrections[b.id].corrected_by_name || 'system'} at ${String(corrections[b.id].created_at || '').slice(11, 16)}`}>
                                    was {corrections[b.id].old_method}
                                  </span>
                                )}
                              </span>
                              <span className="flex items-center gap-1.5 shrink-0">
                                <span className="tabular-nums font-bold text-gray-800">{fmtC(b.grand_total, currency)}</span>
                                {canFixMethods ? (
                                  ['cash', 'card', 'upi'].map(m2 => (
                                    <button key={m2} type="button" disabled={fixBusy === b.id}
                                      onClick={() => m2 !== b.payment_method && correctMethod(b, m2)}
                                      title={m2 === b.payment_method ? 'current' : `Mark as ${m2.toUpperCase()}`}
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase border transition-colors ${
                                        m2 === b.payment_method ? 'bg-gray-800 text-white border-gray-800' : 'bg-white text-gray-400 border-gray-200 hover:border-amber-400 hover:text-amber-700'}`}>
                                      {m2}
                                    </button>
                                  ))
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase bg-gray-200 text-gray-500">{b.payment_method}</span>
                                )}
                              </span>
                            </div>
                          ))}
                          {dayBills != null && !dayBills.some(b => b.payment_method === p.payment_method && b.khata_status !== 'pending' && !Number(b.is_voided)) && (
                            <div className="text-gray-400 py-1">No bills under this method.</div>
                          )}
                        </div>
                      )}
                      {/* Cash position — where the day's drawer money sits. Live
                          math while a shift is open; settlement rows after close;
                          bare cash−out when no shift exists for the date. */}
                      {p.payment_method === 'cash' && (
                        <div className="ml-3 pl-3 mt-1 mb-1 border-l-2 border-amber-200 space-y-1 text-xs">
                          {/* Live drawer math while the shift covering this date is open —
                              opening_time is localtime so this holds across midnight. */}
                          {showLiveShift && shiftStats && eodDate <= today ? (<>
                            {row('Opening float', fmtC(shiftStats.opening_cash || 0, currency))}
                            {row('+ Cash sales', fmtC(shiftStats.cash_sales || 0, currency))}
                            {row(`− Cash out (${shiftStats.cash_expense_count || 0} ${(shiftStats.cash_expense_count || 0) === 1 ? 'entry' : 'entries'})`, `− ${fmtC(shiftStats.cash_expenses || 0, currency)}`, 'text-rose-600')}
                            {row('= Expected in drawer', fmtC((shiftStats.opening_cash || 0) + (shiftStats.cash_sales || 0) - (shiftStats.cash_expenses || 0), currency), 'text-amber-700', true)}
                          </>) : eodData.shiftInfo?.closing_time ? (<>
                            {row('Expected cash', fmtC(eodData.shiftInfo.expected_closing_cash || 0, currency))}
                            {row('Counted cash', fmtC(eodData.shiftInfo.closing_cash || 0, currency))}
                            {row('Variance', fmtC(eodData.shiftInfo.cash_variance || 0, currency), (eodData.shiftInfo.cash_variance || 0) < 0 ? 'text-red-600' : 'text-emerald-600')}
                            {row('Owner took home', fmtC(eodData.shiftInfo.cash_withdrawn || 0, currency))}
                            {row('Carried to drawer', fmtC(eodData.shiftInfo.cash_carried || 0, currency), 'text-gray-700', true)}
                          </>) : (<>
                            {row(`− Cash out (${cashOutN} ${cashOutN === 1 ? 'entry' : 'entries'})`, `− ${fmtC(cashOutSum, currency)}`, 'text-rose-600')}
                            {row('= Should be in drawer', fmtC(Number(p.total || 0) - cashOutSum, currency), 'text-amber-700', true)}
                          </>)}
                        </div>
                      )}
                    </React.Fragment>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Zone 3 — insights: reference data below the cash ritual */}
          <div className="grid grid-cols-2 gap-5">
            {/* Top 10 Items */}
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Top 10 Items</h3>
              <div className="space-y-1.5">
                {eodData.topItems.map((item, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <span className="text-gray-700">{i + 1}. {item.item_name}</span>
                    <span className="text-gray-900">{item.qty} sold · {fmtC(item.revenue, currency)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Hourly Breakdown */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Hourly Breakdown</h3>
            <div className="space-y-2">
              {eodData.hourlyBreakdown.map((h, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-xs text-gray-500 w-12">{h.hour}:00</span>
                  <div className="flex-1 h-4 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-amber-400 rounded-full" style={{ width: `${(h.total / Math.max(...eodData.hourlyBreakdown.map(x => x.total), 1)) * 100}%` }} />
                  </div>
                  <span className="text-xs text-gray-600 w-16 text-right">{h.bill_count} bills</span>
                </div>
              ))}
            </div>
          </div>
          </div>

          {/* Table Performance */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Table Performance</h3>
            <div className="space-y-1.5">
              {eodData.tablesSummary.map((t, i) => (
                <div key={i} className="flex items-center justify-between text-sm">
                  <span className="text-gray-700">T-{t.table_number}</span>
                  <span className="text-gray-900">{fmtC(t.total, currency)} ({t.bill_count} bills)</span>
                </div>
              ))}
            </div>
          </div>

        </div>
      )}

    </ReportShell>
  )
}
