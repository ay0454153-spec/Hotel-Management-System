import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Share2, Play, Square, Banknote, XCircle, ArrowLeftRight, AlertTriangle, ExternalLink, FileSpreadsheet } from 'lucide-react'
import { ReportShell, fmtC } from './ReportShell'
import { ExportMenu } from './ExportMenu'
import { reportDocMulti } from '../../utils/reportDoc'
import { Button } from '../shared/Button'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { useToast } from '../Toast'
import { Modal } from '../Modal'
import { ChartCard, MixDonut, BarsChart } from './charts'

// INR note denominations for the drawer count — mirrors the cash-book grid.
const DENOMS = [500, 200, 100, 50, 20, 10, 5]
// payment_method → settle-view label. khata_pending = billed on credit —
// NOT money in the drawer, shown amber so it never reads as cash in hand.
const PAY_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', khata_pending: 'Khata (credit)' }
const PAY_DOT = { cash: 'bg-emerald-500', upi: 'bg-sky-500', card: 'bg-violet-500', khata_pending: 'bg-amber-500' }

// End of Day / Daily Collection — moved verbatim from the old Reports EOD tab.
export function EodPanel({ onBack }) {
  const navigate = useNavigate()
  const currency = useSettingsStore(s => s.currency())
  // shift_enabled='false' → hide the Shift & Cash card; Cash Out keeps working.
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())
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
  const [denoms, setDenoms] = useState({}) // note-wise count → shifts.cash_denoms
  // Last-touched wins: 'notes' = the grid drives the total, 'manual' = the
  // lump-sum box does. Without this the grid overwrote manual edits every
  // keystroke and the box was dead once any note count existed.
  const [countSrc, setCountSrc] = useState(null) // null | 'notes' | 'manual'
  const [taken, setTaken] = useState('')
  // Editable float — the operator can type what stays in the drawer and the
  // take-home back-computes. Focus-local text avoids fighting the derived value.
  const [floatFocus, setFloatFocus] = useState(false)
  const [floatText, setFloatText] = useState('')
  const [upiCounted, setUpiCounted] = useState('') // UPI verify — blank = matches billed
  const [cashCounted, setCashCounted] = useState('') // Cash verify — blank = matches billed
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
      // Deny/error envelope is not EOD data — render the panel error state
      // rather than a broken shape.
      if (d?.success === false) { setError(d); setLoading(false); return }
      setEodData(d); setShiftOpen(cur?.id ? cur : null)
      refreshDayBills() // verify card needs the day's bills eagerly, not on expand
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

  // Fresh date = fresh ritual — pills, open fix-forms, the verified tick.
  useEffect(() => { setVerifyDone(false); setVerifyFilter('all'); setFixRow(null); setFixNote('') }, [eodDate])

  // ── Payment-method verify/correct ────────────────────────────────────
  // Expanding a breakdown row lists that date's bills for that method so the
  // owner can eyeball them pre-close and flip a mis-tagged one. bills and the
  // payments ledger move together in billing:updatePaymentMethod.
  const [corrections, setCorrections] = useState({})
  const [dayBills, setDayBills] = useState(null) // null = not yet fetched (shows "Loading…")
  const [fixBusy, setFixBusy] = useState(null)   // bill id mid method-correction
  // Method correction rewrites the payments ledger — owner-only, audited.
  const canFixMethods = user?.role === 'owner'
  // Verify-collections surface — flat list of the day's paid bills with
  // inline method correction + comment; unpaid bills collect/void inline.
  const [verifyFilter, setVerifyFilter] = useState('all')
  const [verifyDone, setVerifyDone] = useState(false)
  const [fixRow, setFixRow] = useState(null)   // bill id with the fix form open
  const [fixNote, setFixNote] = useState('')
  const [unpaidBusy, setUnpaidBusy] = useState(null)
  const [voidAsk, setVoidAsk] = useState(null) // unpaid bill pending PIN void
  const [voidPin, setVoidPin] = useState('')
  const [voidReason, setVoidReason] = useState('')
  const [voidBusy, setVoidBusy] = useState(false)
  const verifyRef = useRef(null)
  const unpaidRef = useRef(null)
  const shiftRef = useRef(null)
  const scrollTo = (ref) => ref?.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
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
  // Operator picks the method the bill was actually paid by; the note is
  // stored as the audit reason on payment_corrections.
  const correctMethod = async (bill, method) => {
    if (fixBusy) return
    setFixBusy(bill.id)
    try {
      const r = await window.api.billing.updatePaymentMethod(bill.id, method, user?.id, fixNote.trim() || 'EOD verification')
      if (!r?.success) { toast.error(r?.error || 'Correction failed') }
      else {
        toast.success(`${bill.bill_number} → ${method.toUpperCase()}`)
        setFixRow(null); setFixNote('')
        await refreshDayBills()
        load()
      }
    } catch (e) { toast.error(e.message) }
    setFixBusy(null)
  }

  // Unpaid billed — bill was generated but the payment step never ran.
  // Collect settles it through the same completePayment path POS uses;
  // void removes it, gated by the owner PIN verified in the main process.
  const collectUnpaid = async (bill, method) => {
    if (unpaidBusy) return
    setUnpaidBusy(bill.id)
    try {
      const r = await window.api.billing.completePayment(bill.id, method)
      if (!r?.success) { toast.error(r?.error || 'Collect failed') }
      else { toast.success(`${bill.bill_number} collected · ${method.toUpperCase()}`); load() }
    } catch (e) { toast.error(e.message) }
    setUnpaidBusy(null)
  }
  const confirmUnpaidVoid = async () => {
    if (!voidAsk || voidBusy) return
    if (!/^\d{4}$/.test(voidPin)) { toast.error('Enter the 4-digit owner PIN'); return }
    setVoidBusy(true)
    try {
      const r = await window.api.billing.voidBill(voidAsk.id, voidPin, voidReason, false)
      if (!r?.success) { toast.error(r?.error || 'Void failed'); setVoidBusy(false); return }
      toast.success(`${voidAsk.bill_number} voided`)
      setVoidAsk(null); setVoidPin(''); setVoidReason('')
      load()
    } catch (e) { toast.error(e.message) }
    setVoidBusy(false)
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
  // Method-wise sales for the settle view — khata rows mean billed-on-credit.
  const payBreak = Array.isArray(shiftStats?.payment_breakdown) ? shiftStats.payment_breakdown : []
  const settleDiscount = Number(shiftStats?.discount_total || 0)
  // Split the billed total: money actually received vs credit still owed.
  const khataCredit = payBreak.filter(p => p.payment_method === 'khata_pending')
    .reduce((s, p) => s + Number(p.total || 0), 0)
  const inHand = payBreak.filter(p => p.payment_method !== 'khata_pending')
    .reduce((s, p) => s + Number(p.total || 0), 0)
  // Payments-ledger cash can exceed bill-method cash — earlier khata collected
  // today and split bills land in the ledger without a same-window bill.
  const cashBilled = Number(payBreak.find(p => p.payment_method === 'cash')?.total || 0)
  const cashGap = cashSales - cashBilled
  const upiBilledN = Number(payBreak.find(p => p.payment_method === 'upi')?.total || 0)
  // This shift's cash-out entries — expenses auto-link to the open shift;
  // unlinked same-day rows still count (created while it was running).
  const shiftCashOuts = !shiftOpen ? [] : (eodData?.cashExpenses || []).filter(e =>
    e.shift_id === shiftOpen.id || (e.shift_id == null && eodDate === today))
  // Physical count — blank means the drawer matches expectation (variance 0).
  const countedN = counted === '' ? null : (parseFloat(counted) || 0)
  const denomTotal = DENOMS.reduce((s, d) => s + d * (parseInt(denoms[d], 10) || 0), 0)
  // Notes entered ARE the count — until the operator types the lump-sum box
  // directly. Manual wins from that keystroke on; touching the grid again
  // hands control back. Whichever was touched last owns the total.
  useEffect(() => { if (countSrc !== 'manual' && denomTotal > 0) setCounted(String(denomTotal)) }, [denomTotal, countSrc])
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
        <span className="text-[11px] font-semibold text-amber-600">no action = carries open</span>
      </div>
      {carriedOrders.map(o => {
        const ageH = Math.max(0, (Date.now() - new Date(String(o.created_at).replace(' ', 'T'))) / 3600000)
        const carried = !!o.carried_in
        return (
          <div key={o.id} className="flex items-center justify-between gap-2 px-3 py-2 border-t border-amber-100 text-xs">
            <div className="min-w-0">
              <div className="font-bold text-gray-900 flex items-center gap-1.5">
                {o.table_label || `#${o.id}`}
                {carried && <span className="text-[10px] font-extrabold text-violet-700 bg-violet-100 px-1 rounded">CARRIED</span>}
                <span className={`text-[10px] font-extrabold px-1 rounded ${o.status === 'billed' ? 'text-red-700 bg-red-100' : o.status === 'held' ? 'text-amber-700 bg-amber-100' : 'text-emerald-700 bg-emerald-100'}`}>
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
                  className="px-2 py-1 text-[11px] font-extrabold text-white bg-emerald-600 rounded hover:bg-emerald-700">
                  Collect
                </button>
              ) : (
                <button
                  onClick={() => autoBillOrder(o)}
                  disabled={billBusy === o.id}
                  className="px-2 py-1 text-[11px] font-extrabold text-white bg-amber-600 rounded hover:bg-amber-700 disabled:opacity-50">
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
  // Bills generated but never completed — dead money hiding outside
  // paid_at-keyed totals. Always visible (any date), never folded into
  // attnClear: a stale unpaid bill is attention-worthy even on quiet days.
  const unpaidBills = Array.isArray(eodData?.unpaidBills) ? eodData.unpaidBills : []
  const unpaidTotal = unpaidBills.reduce((s, b) => s + (Number(b.grand_total) || 0), 0)
  const negativeStock = Array.isArray(eodData?.negativeStock) ? eodData.negativeStock : []
  const attnUnpaid = unpaidBills.length

  // Flat verify list — all the day's non-voided paid bills. Khata-pending
  // bills ride the 'cash' method so they get their own filter pill.
  const verifyBills = (dayBills || []).filter(b => !Number(b.is_voided))
  const khataBills = verifyBills.filter(b => b.khata_status === 'pending')
  const methodCount = (m) => verifyBills.filter(b => b.payment_method === m && b.khata_status !== 'pending').length
  const filteredVerify = verifyBills.filter(b =>
    verifyFilter === 'all' ? true
    : verifyFilter === 'khata_pending' ? b.khata_status === 'pending'
    : b.payment_method === verifyFilter && b.khata_status !== 'pending')
  const attnClear = attnOpenOrders === 0 && attnKhataCount === 0 && attnOvr === 0 && attnUnpaid === 0

  const resetSettle = () => {
    setSettling(false); setCounted(''); setDenoms({}); setCountSrc(null); setTaken(''); setSNotes(''); setConfirmClose(false)
    setUpiCounted(''); setCashCounted(''); setFloatFocus(false); setFloatText('')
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
    setDayBusy(true)
    try {
      // Settle on LIVE numbers — shiftStats is a load()-time snapshot and
      // bills/cash-outs recorded while the settle form sat open would
      // otherwise write a stale cash_carried, freezing a wrong float into
      // the auto-resumed next shift.
      let fresh = shiftStats
      try { fresh = await window.api.shifts.getStats(shiftOpen.id) } catch (_) {}
      const freshExpected = opening + Number(fresh?.cash_sales || 0) - Number(fresh?.cash_expenses || 0)
      const freshDrawerTotal = countedN == null ? freshExpected : countedN
      const freshVariance = countedN == null ? 0 : countedN - freshExpected
      const freshCarried = freshDrawerTotal - takenN
      if (taken !== '' && takenN > freshDrawerTotal) { toast.error('Take-home is more than the expected cash'); setDayBusy(false); return }
      // Collection verification — cash/UPI amounts edited in the collections
      // rows that differ from billed ride along in the shift notes.
      let notesOut = sNotes.trim()
      const verifyTag = (label, typed, billed) => {
        const diff = typed - billed
        if (Math.abs(diff) < 0.01) return null
        return `${label} verified ${fmtC(typed, currency)} vs billed ${fmtC(billed, currency)} (${diff > 0 ? '+' : '−'}${fmtC(Math.abs(diff), currency)})`
      }
      const verifyNotes = [
        upiCounted === '' || upiCounted == null ? null : verifyTag('UPI', parseFloat(upiCounted) || 0, upiBilledN),
        cashCounted === '' || cashCounted == null ? null : verifyTag('Cash', parseFloat(cashCounted) || 0, cashBilled),
      ].filter(Boolean)
      if (verifyNotes.length) notesOut = [notesOut, ...verifyNotes].filter(Boolean).join(' · ')
      const r = await window.api.shifts.close(shiftOpen.id, {
        closed_by: user?.id,
        closing_cash: Math.max(0, freshDrawerTotal),
        expected_closing_cash: freshExpected,
        cash_variance: freshVariance,
        cash_withdrawn: takenN,
        cash_carried: Math.max(0, freshCarried),
        shift_notes: notesOut,
        cash_denoms: DENOMS.map(d => ({ d, n: parseInt(denoms[d], 10) || 0 })).filter(x => x.n > 0),
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to close the day'); setDayBusy(false); return }
      toast.success(`Settled · ${fmtC(Math.max(0, freshCarried), currency)} carried into the new shift`)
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

  // Daily Cash Book — one CSV in the client's sheet layout: particulars
  // (opening + sales by method), expenses, bill-level discounts, the
  // note-wise drawer count, then the settle summary. Sections stack.
  const csvEsc = (v) => {
    const s = String(v ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }

  const buildCashBookCsv = () => {
    const d = eodData
    if (!d) return ''
    const num = (v) => Number(v) || 0
    const lines = []
    const row = (...cells) => lines.push(cells.map(csvEsc).join(','))
    const closedShifts = (d.dayShifts || []).filter(s => s.closing_time)
    const earliest = (d.dayShifts || []).length ? d.dayShifts[d.dayShifts.length - 1] : null
    const openingBal = earliest ? num(earliest.opening_cash) : 0
    const cashSale = num((d.paymentBreakdown || []).find(p => p.payment_method === 'cash')?.total)
    const cashOut = (d.cashExpenses || []).reduce((s, e) => s + num(e.amount), 0)
    const sumOf = (f) => closedShifts.reduce((s, x) => s + num(x[f]), 0)

    row(`${restaurantName} - Daily Cash Book`)
    row('Date', new Date(d.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }))
    row()
    row('PARTICULARS', 'AMOUNT')
    row('Opening balance', openingBal)
    const METHOD_LABEL = { cash: 'Cash Sale', upi: 'UPI Sale', card: 'Card Sale', khata_pending: 'Khata Sale (credit)' }
    for (const p of d.paymentBreakdown || []) row(METHOD_LABEL[p.payment_method] || `${p.payment_method} Sale`, num(p.total))
    row('Total Sale', num(d.totalSales?.grand_total))
    row('Total Discount', num(d.totalSales?.total_discount))
    row()
    row('EXPENSE', 'PAYEE', 'METHOD', 'AMOUNT')
    const allExp = [...(d.cashExpenses || []), ...(d.nonCashExpenses || [])]
    for (const e of allExp) row(e.notes || e.category_name, e.payee || '', e.payment_method, num(e.amount))
    row('Total Expenses', '', '', allExp.reduce((s, e) => s + num(e.amount), 0))
    row('of which cash (left the drawer)', '', '', cashOut)
    row()
    row('BILL NO', 'BILL AMOUNT', 'DISCOUNT', 'TYPE')
    for (const x of d.discounts || []) row(x.bill_number, num(x.grand_total), num(x.discount_amount), x.discount_type || '')
    if ((d.discounts || []).length) row('Total Discount', '', (d.discounts || []).reduce((s, x) => s + num(x.discount_amount), 0), '')
    row()
    // Note-wise counts merged across the day's closes.
    const merged = {}
    for (const s of d.dayShifts || []) {
      try { (JSON.parse(s.cash_denoms || '[]') || []).forEach(x => { merged[x.d] = (merged[x.d] || 0) + Number(x.n || 0) }) } catch { /* bad json */ }
    }
    const denKeys = Object.keys(merged).map(Number).filter(k => merged[k] > 0).sort((a, b) => b - a)
    if (denKeys.length) {
      row('DENOMINATION', 'COUNT', 'VALUE')
      let cashTotal = 0
      for (const k of denKeys) { row(k, merged[k], k * merged[k]); cashTotal += k * merged[k] }
      row('Total Cash (counted)', '', cashTotal)
      row()
    }
    row('SUMMARY', 'AMOUNT')
    if (closedShifts.length) {
      row('Expected drawer', sumOf('expected_closing_cash'))
      row('Counted', sumOf('closing_cash'))
      row('Variance', sumOf('cash_variance'))
      row('Taken home', sumOf('cash_withdrawn'))
      const latest = closedShifts.slice().sort((a, b) => String(b.closing_time).localeCompare(String(a.closing_time)))[0]
      row('Closing balance (carried)', num(latest?.cash_carried))
    } else {
      row('Shift still open - drawer not yet counted', '')
    }
    row()
    row('TOTAL (Opening + Cash sales)', openingBal + cashSale)
    row('TOTAL (Cash out + counted)', cashOut + sumOf('closing_cash'))
    return lines.join('\r\n')
  }

  const exportCashBook = async () => {
    try {
      const r = await window.api.docs.saveCsv(buildCashBookCsv(), `cash-book-${eodDate}.csv`)
      if (r?.success) toast.success('Cash Book saved')
      else if (r && !r.canceled) toast.error(r.error || 'Export failed')
    } catch (e) { toast.error(e.message) }
  }

  // Cash Book as a printable doc — same numbers as the CSV, rendered through
  // the docs pipeline so it can preview + print on the 80mm roll.
  const buildCashBookDoc = () => {
    const d = eodData
    if (!d) return null
    const num = (v) => Number(v) || 0
    const money = (v) => fmtC(num(v), currency)
    const closedShifts = (d.dayShifts || []).filter(s => s.closing_time)
    const earliest = (d.dayShifts || []).length ? d.dayShifts[d.dayShifts.length - 1] : null
    const openingBal = earliest ? num(earliest.opening_cash) : 0
    const cashSale = num((d.paymentBreakdown || []).find(p => p.payment_method === 'cash')?.total)
    const cashOut = (d.cashExpenses || []).reduce((s, e) => s + num(e.amount), 0)
    const sumOf = (f) => closedShifts.reduce((s, x) => s + num(x[f]), 0)
    const METHOD_LABEL = { cash: 'Cash Sale', upi: 'UPI Sale', card: 'Card Sale', khata_pending: 'Khata Sale (credit)' }
    const allExp = [...(d.cashExpenses || []), ...(d.nonCashExpenses || [])]
    const merged = {}
    for (const s of d.dayShifts || []) {
      try { (JSON.parse(s.cash_denoms || '[]') || []).forEach(x => { merged[x.d] = (merged[x.d] || 0) + Number(x.n || 0) }) } catch { /* bad json */ }
    }
    const denKeys = Object.keys(merged).map(Number).filter(k => merged[k] > 0).sort((a, b) => b - a)
    const latest = closedShifts.slice().sort((a, b) => String(b.closing_time).localeCompare(String(a.closing_time)))[0]
    return reportDocMulti({
      title: 'Daily Cash Book',
      subtitle: 'Drawer money in / out — full-day ledger',
      meta: [['Date', new Date(d.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })]],
      tables: [
        {
          head: [{ label: 'Particulars' }, { label: 'Amount', right: true }],
          rows: [
            ['Opening balance', money(openingBal)],
            ...(d.paymentBreakdown || []).map(p => [METHOD_LABEL[p.payment_method] || `${p.payment_method} Sale`, money(p.total)]),
            ['Total Sale', money(d.totalSales?.grand_total)],
            ['Total Discount', money(d.totalSales?.total_discount)],
          ],
        },
        {
          head: [{ label: 'Expenses' }, { label: 'Payee' }, { label: 'Method' }, { label: 'Amount', right: true }],
          rows: allExp.map(e => [e.notes || e.category_name, e.payee || '—', e.payment_method, money(e.amount)]),
          foot: [
            ['Total Expenses', '', '', money(allExp.reduce((s, e) => s + num(e.amount), 0))],
            ['of which cash (left drawer)', '', '', money(cashOut)],
          ],
        },
        ...((d.discounts || []).length ? [{
          head: [{ label: 'Discounts' }, { label: 'Bill Amt', right: true }, { label: 'Discount', right: true }, { label: 'Type' }],
          rows: d.discounts.map(x => [x.bill_number, money(x.grand_total), money(x.discount_amount), x.discount_type || '']),
          foot: [['Total Discount', '', money(d.discounts.reduce((s, x) => s + num(x.discount_amount), 0)), '']],
        }] : []),
        ...(denKeys.length ? [{
          head: [{ label: 'Denominations' }, { label: 'Count', right: true }, { label: 'Value', right: true }],
          rows: denKeys.map(k => [`₹${k}`, merged[k], money(k * merged[k])]),
          foot: [['Total Cash (counted)', '', money(denKeys.reduce((s, k) => s + k * merged[k], 0))]],
        }] : []),
        {
          head: [{ label: 'Settlement' }, { label: 'Amount', right: true }],
          rows: closedShifts.length ? [
            ['Expected drawer', money(sumOf('expected_closing_cash'))],
            ['Counted', money(sumOf('closing_cash'))],
            ['Variance', money(sumOf('cash_variance'))],
            ['Taken home', money(sumOf('cash_withdrawn'))],
            ['Closing balance (carried)', money(latest?.cash_carried)],
          ] : [['Shift still open — drawer not yet counted', '']],
          foot: [
            ['Grand Total (Opening + Cash sales)', money(openingBal + cashSale)],
            ['Total (Cash out + counted)', money(cashOut + sumOf('closing_cash'))],
          ],
        },
      ],
    })
  }

  // One descriptor drives every Cash Book format — PDF/Print/80mm/XLSX/CSV
  // all flow through ExportMenu; the bespoke client-layout CSV stays as an
  // extra because its section order matches the client's own sheet.
  const cashBookDoc = useMemo(() => buildCashBookDoc(), [eodData, currency])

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
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Payment Mix" desc="Share of the day's billed total by mode">
            <MixDonut data={payBreak.map(p => ({ name: PAY_LABEL[p.payment_method] || p.payment_method, value: Number(p.total || 0) }))} money={currency} />
          </ChartCard>
          <ChartCard title="Cash vs Digital vs Credit" desc="Where the day's money sits">
            <BarsChart data={[
              { x: 'Cash', y: payBreak.filter(p => p.payment_method === 'cash').reduce((s, p) => s + Number(p.total || 0), 0) },
              { x: 'Digital (UPI+Card)', y: payBreak.filter(p => ['upi', 'card'].includes(p.payment_method)).reduce((s, p) => s + Number(p.total || 0), 0) },
              { x: 'Khata (credit)', y: khataCredit },
            ]} money={currency} color="#10B981" />
          </ChartCard>
        </div>
      }
      actions={
        <div className="flex items-center gap-2">
          <ExportMenu doc={cashBookDoc} dateTag={eodDate} label="Cash Book"
            disabled={!cashBookDoc}
            extra={[{ key: 'cbcsv', icon: FileSpreadsheet, label: 'Cash Book CSV (client layout)', onClick: exportCashBook }]} />
          <Button variant="secondary" size="sm" icon={Share2} onClick={handleShareText}>Share as Text</Button>
        </div>
      }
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
          ...((eodData.unpaidBills || []).length ? [{
            head: [{ label: 'Bill (unpaid)' }, { label: 'Table' }, { label: 'Billed' }, { label: 'Amount', right: true }],
            rows: eodData.unpaidBills.map((b) => [b.bill_number, b.table_number ? `T-${b.table_number}` : '—', String(b.billed_at || '').slice(0, 16), fmtC(b.grand_total, currency)]),
          }] : []),
          ...((eodData.negativeStock || []).length ? [{
            head: [{ label: 'Item (negative stock)' }, { label: 'Store', right: true }, { label: 'Counter', right: true }, { label: 'Total', right: true }],
            rows: eodData.negativeStock.map((s) => [s.name, s.store_stock, s.counter_stock, s.current_stock]),
          }] : []),
          ...((eodData.standaloneBots || []).length ? [{
            head: [{ label: 'BOT (unbilled)' }, { label: 'Table' }, { label: 'Items', right: true }, { label: 'Est. Value', right: true }],
            rows: eodData.standaloneBots.map((t) => [`BOT-${String(t.id).padStart(4, '0')}`, t.table_number, t.item_count, fmtC(t.est_value, currency)]),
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
                <div className="text-[11px] font-extrabold uppercase tracking-widest text-amber-700">Cash in drawer — now</div>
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
            {shiftsOn && (
            <div ref={shiftRef} className="col-span-3 bg-white border-2 border-amber-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-gray-900">Shift & Cash</h3>
              {showLiveShift ? (
                <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5">
                  {shiftOpen.shift_name || 'Running'} · since {fmtWhen(shiftOpen.opening_time)}
                </span>
              ) : (
                <span className="text-[11px] font-bold text-gray-500 bg-gray-100 border border-gray-200 rounded-full px-2.5 py-0.5">No shift running</span>
              )}
            </div>

            {showLiveShift ? (
              !settling ? (
                <>
                  {/* Drawer math lives once, in the hero banner above — the
                      card keeps who opened it, carried tabs, and the action. */}
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-600">Opened</span>
                    <span className="text-gray-900">{shiftOpen.opened_by_name || '—'} · {fmtWhen(shiftOpen.opening_time)}</span>
                  </div>
                  {/* Collections so far — the owner must see how money came in
                      (cash/UPI/card/khata) WITHOUT pressing the red Settle
                      button first. Read-only; the settle form below carries
                      the full detail. */}
                  {payBreak.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-amber-100">
                      <div className="text-[11px] font-bold text-gray-500 uppercase">
                        Collections so far{shiftStats?.bill_count ? ` · ${shiftStats.bill_count} bills` : ''}
                      </div>
                      <div className="space-y-0.5 mt-1">
                        {payBreak.map(p => {
                          const pending = p.payment_method === 'khata_pending'
                          return (
                            <div key={p.payment_method} className="flex justify-between items-center text-xs">
                              <span className="flex items-center gap-1.5 text-gray-600">
                                <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${PAY_DOT[p.payment_method] || 'bg-gray-300'}`} />
                                {PAY_LABEL[p.payment_method] || p.payment_method}
                                <span className="text-gray-400">×{p.count}</span>
                              </span>
                              <span className={`font-semibold tabular-nums ${pending ? 'text-amber-700' : 'text-gray-900'}`}>{fmtC(p.total, currency)}</span>
                            </div>
                          )
                        })}
                      </div>
                      <div className="flex justify-between text-[11px] mt-1.5 pt-1 border-t border-gray-100">
                        <span className="text-emerald-700 font-semibold">In hand {fmtC(inHand, currency)}{khataCredit > 0 ? ` · khata due ${fmtC(khataCredit, currency)}` : ''}</span>
                        <span className="text-amber-700 font-semibold tabular-nums">drawer ≈ {fmtC(expectedDrawer, currency)}</span>
                      </div>
                    </div>
                  )}
                  {/* Carried tabs — visible on the live card too, so the
                      morning shift sees the handover before pressing Settle. */}
                  {carriedBlock}

                  {/* Settle only makes sense while looking at today — on a
                      past date the card is a read-only position snapshot. */}
                  {eodDate === today ? (
                    <>
                    <button onClick={() => setSettling(true)}
                      className="mt-3 w-full py-2 text-sm font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center justify-center gap-2">
                      <Square className="w-4 h-4" /> Settle Cash
                    </button>
                    {/* Handover entry — a signed-in owner/manager who is NOT the
                        shift owner can open the count-and-take-over modal from
                        here too; the login prompt alone is too easy to miss. */}
                    {user && ['owner', 'manager'].includes(user.role) && shiftOpen.opened_by !== user.id && (
                      <button onClick={() => window.dispatchEvent(new Event('shift-handover-open'))}
                        className="mt-2 w-full py-2 text-sm font-bold text-amber-700 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 flex items-center justify-center gap-2">
                        <ArrowLeftRight className="w-4 h-4" /> Take over — hand {shiftOpen.opened_by_name || 'their'} shift to {user.name}
                      </button>
                    )}
                    </>
                  ) : (
                    <div className="mt-3 text-[11px] text-gray-400 text-center">Still running — settle it from today's view.</div>
                  )}
                  {settledSessions.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-amber-100 space-y-2">
                      <div className="text-[11px] font-bold text-gray-500 uppercase">Settled earlier on this date</div>
                      {settledSessions.map(s => (
                        <div key={s.id}>
                          <div className="flex justify-between text-xs text-gray-600">
                            <span>{fmtWhen(s.opening_time)} → {fmtWhen(s.closing_time)} · {s.closed_by_name || '—'}</span>
                            <span className="tabular-nums">took {fmtC(s.cash_withdrawn || 0, currency)} · left {fmtC(s.cash_carried || 0, currency)}</span>
                          </div>
                          {(s.payment_breakdown || []).length > 0 && (
                            <div className="text-[10px] text-gray-400 tabular-nums">
                              {s.payment_breakdown.map(p => `${PAY_LABEL[p.payment_method] || p.payment_method} ${fmtC(p.total, currency)}`).join(' · ')}
                              {Number(s.discount_total) > 0 && ` · discounts −${fmtC(s.discount_total, currency)}`}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                /* ── Close-day settlement, inline ── */
                <div className="space-y-3">
                  {/* Context first — which shift is being settled, so the
                      owner never counts against the wrong session. */}
                  <div className="text-[11px] font-semibold text-gray-500 -mb-1">
                    Settling {shiftOpen.shift_name ? `"${shiftOpen.shift_name}" shift` : 'shift'} — opened by {shiftOpen.opened_by_name || '—'} · {fmtWhen(shiftOpen.opening_time)}
                  </div>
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
                  {/* Collections — method-wise sales in this shift's window,
                      split into money received vs credit owed. Khata is billed
                      on credit — it must never read as money in hand. */}
                  {payBreak.length > 0 && (
                    <div className="border border-gray-200 rounded-lg p-3">
                      <div className="text-xs font-extrabold uppercase tracking-wide text-gray-500 mb-1.5">Collections this shift</div>
                      <div className="space-y-1 text-sm">
                        {payBreak.map(p => {
                          const pending = p.payment_method === 'khata_pending'
                          // Cash/UPI amounts are editable right here — verify
                          // what was actually received against the system total.
                          // The edit is an annotation: it never rewrites the
                          // billed math; a difference shows inline and rides
                          // the settle notes at close.
                          const editable = p.payment_method === 'cash' || p.payment_method === 'upi'
                          const sysAmt = Math.round((Number(p.total) || 0) * 100) / 100
                          const vGet = p.payment_method === 'cash' ? cashCounted : upiCounted
                          const vSet = p.payment_method === 'cash' ? setCashCounted : setUpiCounted
                          const vDiff = vGet === '' ? 0 : (parseFloat(vGet) || 0) - sysAmt
                          return (
                            <div key={p.payment_method} className="flex justify-between items-center">
                              <span className="flex items-center gap-1.5 text-gray-600">
                                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${PAY_DOT[p.payment_method] || 'bg-gray-300'}`} />
                                {PAY_LABEL[p.payment_method] || p.payment_method}
                                <span className="text-gray-400"> × {p.count}</span>
                                {pending && <span className="ml-1 text-[10px] font-bold text-amber-600">· not collected</span>}
                              </span>
                              {editable ? (
                                <span className="flex items-center gap-1.5">
                                  {Math.abs(vDiff) >= 0.01 && (
                                    <span className={`text-[10px] font-extrabold ${vDiff < 0 ? 'text-red-600' : 'text-emerald-600'}`}
                                      title={`System billed ${fmtC(sysAmt, currency)}`}>
                                      {vDiff > 0 ? '+' : '−'}{fmtC(Math.abs(vDiff), currency)}
                                    </span>
                                  )}
                                  <input type="number" min="0" inputMode="decimal"
                                    value={vGet === '' ? String(sysAmt) : vGet}
                                    onFocus={e => { if (vGet === '') vSet(String(sysAmt)); requestAnimationFrame(() => e.target.select()) }}
                                    onChange={e => vSet(e.target.value)}
                                    title={`Verify the actual ${PAY_LABEL[p.payment_method]} received — edit if it differs`}
                                    className={`w-24 px-1.5 py-0.5 text-right font-semibold tabular-nums rounded border transition-colors focus:outline-none focus:ring-1 ${
                                      Math.abs(vDiff) >= 0.01
                                        ? 'border-red-300 bg-red-50 text-red-700 focus:ring-red-400'
                                        : 'border-transparent bg-transparent hover:border-gray-300 focus:border-amber-400 focus:bg-white text-gray-900 focus:ring-amber-400'
                                    }`} />
                                </span>
                              ) : (
                                <span className={`font-semibold tabular-nums ${pending ? 'text-amber-700' : 'text-gray-900'}`}>{fmtC(p.total, currency)}</span>
                              )}
                            </div>
                          )
                        })}
                        <div className="pt-1.5 mt-1 border-t border-gray-200 space-y-1">
                          <div className="flex justify-between">
                            <span className="font-bold text-emerald-700">Collected in hand</span>
                            <span className="font-extrabold tabular-nums text-emerald-700">{fmtC(inHand, currency)}</span>
                          </div>
                          {khataCredit > 0 && (
                            <div className="flex justify-between">
                              <span className="text-amber-700">On khata — collect later</span>
                              <span className="font-semibold tabular-nums text-amber-700">{fmtC(khataCredit, currency)}</span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span className="text-gray-500">Total billed</span>
                            <span className="font-semibold tabular-nums text-gray-700">{fmtC(shiftStats?.total_sales, currency)}</span>
                          </div>
                          {settleDiscount > 0 && (
                            <div className="flex justify-between">
                              <span className="text-gray-600">Discounts given</span>
                              <span className="font-semibold tabular-nums text-red-500">− {fmtC(settleDiscount, currency)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="bg-gray-50 rounded-lg p-3 space-y-1.5 text-sm">
                    <div className="flex justify-between"><span className="text-gray-600">Opening float</span><span className="font-semibold tabular-nums text-gray-900">{fmtC(opening, currency)}</span></div>
                    <div className="flex justify-between"><span className="text-gray-600">Cash sales</span><span className="font-semibold tabular-nums text-gray-900">{fmtC(cashSales, currency)}</span></div>
                    {cashGap > 0.5 && (
                      <div className="text-[10px] text-gray-400 -mt-1 pl-1">
                        incl. {fmtC(cashGap, currency)} earlier collections — khata dues/splits paid this window
                      </div>
                    )}
                    <div className="flex justify-between"><span className="text-gray-600">Cash out</span><span className="font-semibold tabular-nums text-rose-600">− {fmtC(cashExp, currency)}</span></div>
                    {shiftCashOuts.length > 0 && (
                      <div className="pl-3 space-y-0.5">
                        {shiftCashOuts.map(e => (
                          <div key={e.id} className="flex justify-between text-[11px]">
                            <span className="text-gray-500 truncate">{e.payee || '—'} <span className="text-gray-400">{e.category_name}{e.notes ? ` · ${e.notes}` : ''}</span></span>
                            <span className="tabular-nums text-rose-500 shrink-0 pl-2">− {fmtC(e.amount, currency)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex justify-between pt-1.5 border-t border-gray-200"><span className="font-bold text-amber-700">Expected in drawer</span><span className="font-extrabold tabular-nums text-amber-700">{fmtC(expectedDrawer, currency)}</span></div>
                  </div>
                  {eodData.nonCashExpenses?.length > 0 && (
                    <div className="text-[11px] text-gray-400 px-1">
                      Non-cash expenses today: {eodData.nonCashExpenses.map(e => `${e.payee || '—'} ${fmtC(e.amount, currency)}`).join(' · ')}
                    </div>
                  )}
                  <div className="border border-gray-200 rounded-lg p-3 space-y-2">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-gray-500">Counted in drawer</span>
                    {/* Note-wise count — mirrors the cash-book grid. Any note
                        entered becomes the count; the box below shows the total. */}
                    <div className="grid grid-cols-[auto_1fr_auto] gap-x-2 gap-y-1 items-center text-xs">
                      {DENOMS.map(d => {
                        const n = parseInt(denoms[d], 10) || 0
                        return (
                          <React.Fragment key={d}>
                            <span className="font-bold text-gray-500 tabular-nums">{d} ×</span>
                            <input type="number" min="0" value={denoms[d] ?? ''} inputMode="numeric"
                              onFocus={e => e.target.select()}
                              onChange={e => { setDenoms(p => ({ ...p, [d]: e.target.value })); setCountSrc('notes') }}
                              placeholder="0"
                              className="w-full px-1.5 py-0.5 border border-gray-200 rounded text-xs font-bold text-right tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-400" />
                            <span className="w-16 text-right tabular-nums font-semibold text-gray-400">{n ? fmtC(d * n, currency) : ''}</span>
                          </React.Fragment>
                        )
                      })}
                    </div>
                    {denomTotal > 0 && (
                      <div className="flex justify-between text-[11px] font-extrabold text-gray-600">
                        <span>Notes total</span><span className="tabular-nums">{fmtC(denomTotal, currency)}</span>
                      </div>
                    )}
                    {/* Lump-sum fallback — labelled, no autofocus: a stray keypress
                        here used to assert a ₹2 drawer and flash a giant shortfall. */}
                    <label className="block text-[11px] font-bold text-gray-500">
                      Or type the total counted — skip the note grid. <span className="text-gray-400 font-semibold">Blank = matches {fmtC(expectedDrawer, currency)}</span>
                    </label>
                    <input type="number" min="0" value={counted} inputMode="decimal"
                      onFocus={e => e.target.select()}
                      onChange={e => { setCounted(e.target.value); setCountSrc('manual') }}
                      placeholder={`Total cash in drawer (₹)`}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base font-extrabold text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400" />
                    {countSrc === 'manual' && denomTotal > 0 && (
                      <div className="text-[11px] font-semibold text-sky-600">Manual total in use — notes total {fmtC(denomTotal, currency)} ignored. Edit any note to count by notes again.</div>
                    )}
                    {countedN != null && (
                      <div className={`flex justify-between text-sm font-bold ${varianceN < 0 ? 'text-red-600' : varianceN > 0 ? 'text-emerald-600' : 'text-gray-500'}`}>
                        <span>{varianceN < 0 ? 'Shortfall' : varianceN > 0 ? 'Excess' : 'Matches expected'}</span>
                        <span className="tabular-nums">{varianceN !== 0 ? `${varianceN > 0 ? '+' : '−'}${fmtC(Math.abs(varianceN), currency)}` : '—'}</span>
                      </div>
                    )}
                  </div>
                  <div className="border border-gray-200 rounded-lg p-3 space-y-2">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-gray-500">Take home</span>
                    <input type="number" min="0" value={taken} inputMode="decimal"
                      onFocus={e => e.target.select()}
                      onChange={e => setTaken(e.target.value)}
                      placeholder="Cash taken home (₹) — 0 = keep all"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base font-extrabold text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400" />
                    {takenTooHigh && <div className="text-[11px] font-bold text-red-600">Can't take more than {fmtC(drawerTotal, currency)}.</div>}
                    {/* One-tap fills — the common cases are never typed. */}
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => setTaken(String(Math.max(0, Math.round(drawerTotal * 100) / 100)))}
                        className="flex-1 py-1 rounded-md text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 hover:bg-amber-100 transition-colors">TAKE ALL</button>
                      <button type="button" onClick={() => setTaken(String(Math.max(0, Math.round((drawerTotal - 1000) * 100) / 100)))}
                        title={`Take everything except a ${currency}1,000 float`}
                        className="flex-1 py-1 rounded-md text-[11px] font-extrabold text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 transition-colors">LEAVE {currency}1,000</button>
                      <button type="button" onClick={() => setTaken('0')}
                        className="flex-1 py-1 rounded-md text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition-colors">KEEP ALL</button>
                    </div>
                    {/* Float is editable too — type what stays and take-home
                        back-computes. Last keystroke in either box wins. */}
                    <div className="flex items-center justify-between gap-2 bg-violet-50 border border-violet-200 rounded-lg px-3 py-1.5">
                      <span className="text-xs font-bold text-violet-700">Left in drawer — next shift's float</span>
                      <input type="number" min="0" inputMode="decimal"
                        value={floatFocus ? floatText : String(Math.max(0, Math.round(carried * 100) / 100))}
                        onFocus={e => { setFloatFocus(true); setFloatText(String(Math.max(0, Math.round(carried * 100) / 100))); requestAnimationFrame(() => e.target.select()) }}
                        onBlur={() => setFloatFocus(false)}
                        onChange={e => {
                          setFloatText(e.target.value)
                          const f = parseFloat(e.target.value)
                          if (!isNaN(f) && f >= 0) setTaken(String(Math.max(0, Math.round((drawerTotal - f) * 100) / 100)))
                        }}
                        className="w-24 px-1.5 py-0.5 bg-white border border-violet-300 rounded text-sm font-extrabold text-violet-700 text-right tabular-nums focus:outline-none focus:ring-1 focus:ring-violet-400" />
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
                      {dayBusy ? 'Settling…' : confirmClose ? 'Sure? Tap again' : `Settle — take ${fmtC(takenN, currency)} · leave ${fmtC(Math.max(0, carried), currency)}`}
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
                            {(s.payment_breakdown || []).length > 0 && (
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-600 shrink-0">Collected</span>
                                <span className="tabular-nums text-gray-500 text-[11px] text-right">
                                  {s.payment_breakdown.map(p => `${PAY_LABEL[p.payment_method] || p.payment_method} ${fmtC(p.total, currency)}`).join(' · ')}
                                </span>
                              </div>
                            )}
                            {Number(s.discount_total) > 0 && (
                              <div className="flex justify-between">
                                <span className="text-gray-600">Discounts given</span>
                                <span className="tabular-nums text-red-500">−{fmtC(s.discount_total, currency)}</span>
                              </div>
                            )}
                            {(() => {
                              try {
                                const dd = JSON.parse(s.cash_denoms || '[]')
                                return dd.length ? (
                                  <div className="flex justify-between">
                                    <span className="text-gray-600">Notes counted</span>
                                    <span className="tabular-nums text-gray-500 text-[11px]">{dd.map(x => `${x.d}×${x.n}`).join(' · ')}</span>
                                  </div>
                                ) : null
                              } catch { return null }
                            })()}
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
                    <div className="text-[11px] font-bold text-gray-500 uppercase mb-2">Start a shift</div>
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
                    <p className="text-[11px] text-gray-400 mt-1.5">Prefilled from the cash carried in the drawer — editable.</p>
                  </div>
                )}
              </div>
            )}
          </div>
            )}

          {/* Cash Out — money that left the drawer (owner withdrawals, petty cash) */}
          <div className={`${shiftsOn ? 'col-span-2' : 'col-span-5'} bg-gray-50 border border-gray-200 rounded-xl p-4`}>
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
                <div className="text-[11px] font-bold text-gray-500 uppercase mb-2">
                  {coCategory === 'Owner Transfer' ? 'Transfer cash to owner' : 'Cash out from drawer'}
                </div>
                <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="text-[11px] font-bold text-gray-500 uppercase">Payee</label>
                  <input value={coPayee} onChange={e => setCoPayee(e.target.value)} placeholder="Owner"
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm focus:border-amber-400 outline-none" />
                </div>
                <div className="w-28">
                  <label className="text-[11px] font-bold text-gray-500 uppercase">Amount ₹</label>
                  <input type="number" value={coAmount} onChange={e => setCoAmount(e.target.value)} placeholder="0"
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm font-bold tabular-nums focus:border-amber-400 outline-none" />
                </div>
                <div className="flex-1">
                  <label className="text-[11px] font-bold text-gray-500 uppercase">Note</label>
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

          {/* Close ritual — three steps in order; each chip scrolls to its
              surface. Step 1 ticks on a logged correction or an explicit
              Looks-right; step 2 on a typed count; step 3 settles in-card. */}
          {eodDate === today && showLiveShift && (
            <div className="flex items-stretch gap-2">
              {[
                { n: '1', label: 'Verify collections', done: verifyDone || Object.keys(corrections).length > 0, ref: verifyRef },
                { n: '2', label: 'Count drawer', done: counted !== '', ref: shiftRef },
                { n: '3', label: 'Settle & carry', done: false, ref: shiftRef },
              ].map(s => (
                <button key={s.n} type="button" onClick={() => scrollTo(s.ref)}
                  className={`flex-1 flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${s.done ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-gray-200 hover:border-amber-300'}`}>
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-extrabold flex-shrink-0 ${s.done ? 'bg-emerald-500 text-white' : 'bg-gray-200 text-gray-600'}`}>{s.done ? '✓' : s.n}</span>
                  <span className={`text-xs font-bold ${s.done ? 'text-emerald-700' : 'text-gray-700'}`}>{s.label}</span>
                </button>
              ))}
            </div>
          )}

          {/* Needs attention — unsettled orders + khata due; eager on today's
              view so nothing gets discovered only after pressing Settle. */}
          {eodDate === today && (
            <div role="button" tabIndex={0}
              onClick={() => { if (!attnClear) scrollTo(attnUnpaid ? unpaidRef : verifyRef) }}
              title={attnClear ? undefined : 'Jump to what needs attention'}
              className={`flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-semibold ${attnClear ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-300 text-amber-800 cursor-pointer'}`}>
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
                    {(attnOpenOrders > 0 || attnKhataCount > 0 || attnCarriedIn > 0 || attnOvr > 0) && attnUnpaid > 0 && ' · '}
                    {attnUnpaid > 0 && `${attnUnpaid} bill${attnUnpaid !== 1 ? 's' : ''} ${fmtC(unpaidTotal, currency)} never collected`}
                  </span>
                </>
              )}
            </div>
          )}

          {/* Unpaid billed — generated bills that never reached a completed
              payment. Invisible to every paid_at total; this block is the
              only place they surface. */}
          {unpaidBills.length > 0 && (
            <div ref={unpaidRef} className="border border-rose-200 rounded-lg overflow-hidden scroll-mt-4">
              <div className="flex justify-between items-center bg-rose-50 px-3 py-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wide text-rose-800">
                  Unpaid billed — {fmtC(unpaidTotal, currency)} never collected
                </span>
                <span className="text-[11px] font-semibold text-rose-500">not in any sales total — collect or void</span>
              </div>
              {unpaidBills.map(b => (
                <div key={b.id} className="flex items-center justify-between gap-2 px-3 py-2 border-t border-rose-100 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-gray-900">{b.bill_number}</span>
                    {b.table_number && <span className="text-gray-500"> · T-{b.table_number}</span>}
                    <span className="text-gray-400"> · billed {String(b.billed_at || '').slice(0, 16)}</span>
                  </div>
                  <span className="flex items-center gap-1.5 flex-shrink-0">
                    <span className="font-extrabold tabular-nums text-rose-700">{fmtC(b.grand_total, currency)}</span>
                    {['cash', 'card', 'upi'].map(m => (
                      <button key={m} type="button" disabled={unpaidBusy === b.id}
                        onClick={() => collectUnpaid(b, m)}
                        title={`Collect ${fmtC(b.grand_total, currency)} as ${m.toUpperCase()}`}
                        className="px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase border bg-white text-gray-500 border-gray-200 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-40">
                        {m}
                      </button>
                    ))}
                    <button type="button" onClick={() => { setVoidAsk(b); setVoidPin(''); setVoidReason('') }}
                      title="Void this bill — needs the owner PIN"
                      className="px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase border bg-rose-100 text-rose-600 border-rose-200 hover:bg-rose-200">
                      Void
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Verify collections — flat bill list; the breakdown below is the
              summary, this is where mis-tagged methods get fixed. Every fix
              carries a note into payment_corrections so the day has a log. */}
          <div ref={verifyRef} className="bg-white border border-gray-200 rounded-xl p-4 scroll-mt-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-gray-900">Verify Collections</h3>
              <div className="flex items-center gap-2">
                {canFixMethods && (
                  <button type="button" onClick={() => setVerifyDone(true)}
                    className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 hover:bg-emerald-100">
                    ✓ Looks right
                  </button>
                )}
                <span className="text-[11px] text-gray-400">
                  {canFixMethods ? 'Tap a bill → pick what it was actually paid by · note goes in the log' : 'Method fixes are owner-only'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 mb-3 flex-wrap">
              {[
                ['all', 'All', verifyBills.length],
                ['cash', 'Cash', methodCount('cash')],
                ['card', 'Card', methodCount('card')],
                ['upi', 'UPI', methodCount('upi')],
                ['khata_pending', 'Khata due', khataBills.length],
              ].filter(([k, , c]) => k === 'all' || c > 0).map(([k, label, c]) => (
                <button key={k} type="button" onClick={() => setVerifyFilter(k)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${verifyFilter === k ? 'bg-gray-800 text-white border-gray-800' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-400'}`}>
                  {label} · {c}
                </button>
              ))}
            </div>
            {dayBills == null ? (
              <div className="text-sm text-gray-400 py-3">Loading…</div>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredVerify.map(b => (
                  <div key={b.id} className="py-1.5">
                    <button type="button" disabled={!canFixMethods}
                      onClick={() => { setFixRow(fixRow === b.id ? null : b.id); setFixNote('') }}
                      className={`w-full flex items-center justify-between gap-2 text-xs text-left rounded px-1 ${canFixMethods ? 'hover:bg-gray-50 cursor-pointer' : 'cursor-default'}`}>
                      <span className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="font-mono font-bold text-gray-800">{b.bill_number}</span>
                        {b.table_number ? <span className="text-gray-400">T-{b.table_number}</span> : null}
                        <span className="text-gray-400">{String(b.paid_at || '').slice(11, 16)}</span>
                        {b.khata_status === 'pending' && (
                          <span className="text-[10px] font-extrabold uppercase bg-rose-100 text-rose-600 rounded px-1 py-0.5">khata</span>
                        )}
                        {corrections[b.id] && (
                          <span className="text-[10px] font-bold text-amber-600"
                            title={`${corrections[b.id].old_method} → ${corrections[b.id].new_method} by ${corrections[b.id].corrected_by_name || 'system'}${corrections[b.id].reason ? ` — ${corrections[b.id].reason}` : ''}`}>
                            ✎ was {corrections[b.id].old_method}{corrections[b.id].reason ? ` · ${corrections[b.id].reason}` : ''}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="tabular-nums font-bold text-gray-900">{fmtC(b.grand_total, currency)}</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase bg-gray-100 text-gray-600 border border-gray-200">{b.payment_method}</span>
                      </span>
                    </button>
                    {fixRow === b.id && canFixMethods && (
                      <div className="mt-1.5 mb-1 ml-1 p-2.5 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Actually paid by:</span>
                          {['cash', 'card', 'upi'].map(m2 => (
                            <button key={m2} type="button" disabled={fixBusy === b.id}
                              onClick={() => m2 !== b.payment_method && correctMethod(b, m2)}
                              title={m2 === b.payment_method ? 'current method' : `Mark as ${m2.toUpperCase()}`}
                              className={`px-2 py-1 rounded text-[11px] font-extrabold uppercase border transition-colors disabled:opacity-40 ${
                                m2 === b.payment_method ? 'bg-gray-800 text-white border-gray-800' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-400 hover:text-amber-700'}`}>
                              {m2}
                            </button>
                          ))}
                        </div>
                        <input value={fixNote} onChange={e => setFixNote(e.target.value)}
                          placeholder="Note for the log — e.g. customer actually paid cash"
                          className="w-full px-2.5 py-1.5 text-xs border border-amber-200 rounded-lg bg-white focus:border-amber-500 outline-none" />
                      </div>
                    )}
                  </div>
                ))}
                {filteredVerify.length === 0 && (
                  <div className="py-3 text-sm text-gray-400">No bills under this filter.</div>
                )}
              </div>
            )}
          </div>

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
                        onClick={() => scrollTo(verifyRef)}
                        title={pending ? 'Collect khata from the Khata screen' : 'Verify these bills in the list above'}
                        className={`w-full flex items-center justify-between text-sm rounded px-1 -mx-1 transition-colors ${pending ? 'cursor-default' : 'hover:bg-white cursor-pointer'}`}>
                        <span className={`capitalize flex items-center gap-1.5 ${pending ? 'text-rose-600 font-semibold' : 'text-gray-700'}`}>
                          <ChevronRight className={`w-3.5 h-3.5 ${pending ? 'invisible' : ''}`} />
                          <span className={`w-2 h-2 rounded-full ${PAY_DOT[p.payment_method] || 'bg-gray-300'}`} />
                          {pending ? 'Khata (pending)' : p.payment_method}
                        </span>
                        <span className={`font-bold ${pending ? 'text-rose-600' : 'text-gray-900'}`}>{fmtC(p.total, currency)} ({p.count} bills)</span>
                      </button>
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
                {/* In-hand footer — collected money separated from credit due,
                    same mental model as the settle-view Collections block. */}
                {eodData.paymentBreakdown.length > 0 && (() => {
                  const kh = eodData.paymentBreakdown.filter(p => p.payment_method === 'khata_pending')
                    .reduce((s, p) => s + Number(p.total || 0), 0)
                  const ih = eodData.paymentBreakdown.reduce((s, p) => s + Number(p.total || 0), 0) - kh
                  return (
                    <div className="pt-2 mt-1 border-t border-gray-200 space-y-0.5">
                      <div className="flex justify-between text-sm">
                        <span className="font-bold text-emerald-700">Collected in hand</span>
                        <span className="font-extrabold tabular-nums text-emerald-700">{fmtC(ih, currency)}</span>
                      </div>
                      {kh > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-amber-700">Khata due — collect later</span>
                          <span className="font-semibold tabular-nums text-amber-700">{fmtC(kh, currency)}</span>
                        </div>
                      )}
                    </div>
                  )
                })()}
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

          {/* Standalone bar tickets — poured with no POS order. They
              consume no stock and never reach a bill unless re-entered;
              this is the only place the day surfaces them. */}
          {(eodData.standaloneBots || []).length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-amber-900">Standalone bar tickets — {eodData.standaloneBots.length} unbilled</h3>
                <span className="text-[11px] font-semibold text-amber-600">poured stock, no sale — add to a bill or confirm spillage</span>
              </div>
              <div className="space-y-1.5">
                {eodData.standaloneBots.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-sm">
                    <span className="text-gray-700">
                      <span className="font-mono font-bold">BOT-{String(t.id).padStart(4, '0')}</span>
                      <span className="text-gray-400"> · {t.table_number} · {t.item_count} item{t.item_count !== 1 ? 's' : ''} · {String(t.created_at || '').slice(11, 16)}</span>
                    </span>
                    <span className="text-gray-900 tabular-nums font-semibold">{t.est_value > 0 ? fmtC(t.est_value, currency) : '—'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Negative stock — counter/store pools gone below zero. Sales
              never block on stock, so drift shows up here for correction. */}
          {negativeStock.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-rose-900">Negative stock — {negativeStock.length} item{negativeStock.length !== 1 ? 's' : ''} below zero</h3>
                <span className="text-[11px] font-semibold text-rose-500">stock drifted past zero — reconcile in Bar Stock / Kitchen Stock</span>
              </div>
              <div className="space-y-1.5">
                {negativeStock.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-sm">
                    <span className="text-gray-700 truncate">{s.name}</span>
                    <span className="text-gray-900 tabular-nums flex-shrink-0">
                      store {Number(s.store_stock).toFixed(2)} · counter {Number(s.counter_stock).toFixed(2)} · total <span className="font-bold text-rose-700">{Number(s.current_stock).toFixed(2)}</span> {s.unit || ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>
      )}

      {/* Owner PIN gate for voiding an unpaid bill — PIN verified in main. */}
      <Modal isOpen={!!voidAsk} onClose={() => setVoidAsk(null)} title={`Void ${voidAsk?.bill_number || 'bill'}?`} size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVoidAsk(null)}>Cancel</Button>
            <Button variant="danger" loading={voidBusy} onClick={confirmUnpaidVoid}>Void bill</Button>
          </>
        }>
        <div className="space-y-3">
          <p className="text-xs text-gray-500">
            This bill was generated but never paid. Voiding marks it void — it
            leaves every total. Enter the 4-digit owner PIN to confirm.
          </p>
          <input type="password" inputMode="numeric" value={voidPin}
            onChange={e => setVoidPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="Owner PIN"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-center text-lg tracking-[0.5em] font-bold focus:border-rose-400 outline-none" />
          <input value={voidReason} onChange={e => setVoidReason(e.target.value)}
            placeholder="Reason — e.g. wrong table, test bill"
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-rose-400 outline-none" />
        </div>
      </Modal>

    </ReportShell>
  )
}
