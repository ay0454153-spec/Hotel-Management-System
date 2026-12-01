import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Plus, RefreshCw, Grid3X3, List, History, Search, Pencil, ArrowLeftRight, Trash2, RotateCcw, AlertTriangle, LayoutGrid, Merge, GripVertical, Users, CheckCircle2, Printer, Minus } from 'lucide-react'
import { useDragReorder } from '../hooks/useDragReorder'
import { GripHandle } from '../components/shared/GripHandle'
import { TopBar } from '../components/TopBar'
import { Modal, ConfirmDialog } from '../components/Modal'
import { PinConfirmModal } from '../components/PinConfirmModal'
import { Button } from '../components/shared/Button'
import { Input } from '../components/shared/Input'
import { useSettingsStore } from '../store/settingsStore'
import { useAuthStore } from '../store/authStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { TableGrid } from '../components/pos/TableGrid'
import { GuestOrders } from '../components/pos/GuestOrders'
import { SplitUpiQr } from '../components/pos/SplitUpiQr'
import { ShiftHistoryModal } from '../components/pos/ShiftHistoryModal'
import { fmtPrice } from '../components/pos/posUtils'
import { ClampedMenu } from '../components/ClampedMenu'
import {
  _cartsByTable, _cartStartTime, _sentQtyByCart,
  getActiveCartTables, setActiveCartTables as setActiveCartTablesRegistry,
  orderCartKey, tableIdOfKey, allTableCartLines, tableHasCart,
  deleteTableCarts, deleteOrderCart, moveTableCarts, tableCartKeys,
} from '../store/posCartRegistry'

// TablesScreen — table grid + quick-bill entry points. Clicking a table or
// quick-bill tile navigates to PosScreen (/pos/table/:id | /pos/quick/:type).
// All cart state lives in posCartRegistry so it survives the navigation.

// Natural ordering for table numbers — G2 before G10 (backend returns a
// plain string sort). Presentation-layer only; table_number data untouched.
const naturalTableSort = (a, b) =>
  String(a.table_number).localeCompare(String(b.table_number), undefined, { numeric: true, sensitivity: 'base' })

export function TablesScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const { currency, foodGst, liquorGst } = useSettingsStore(s => ({
    currency: s.currency(), foodGst: s.foodGst(), liquorGst: s.liquorGst()
  }))
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())

  // Data
  const [tables, setTables] = useState([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem('samindra_pos_view_mode') || 'tiles' } catch { return 'tiles' }
  })
  const [todayStats, setTodayStats] = useState({ total_amount: 0, bill_count: 0 })
  const [lowCounterCount, setLowCounterCount] = useState(0)
  const [quickOrders, setQuickOrders] = useState({ takeaway: null, delivery: null })

  // Mirror of the shared registry's active-cart set — refreshed on every sync
  // so tiles show the "running" indicator for carts open in PosScreen.
  const [activeCartTables, setActiveCartTables] = useState(new Set(getActiveCartTables()))
  const cartsByTable = useRef(_cartsByTable)
  const cartStartTime = useRef(_cartStartTime)
  const sentQtyByCart = useRef(_sentQtyByCart)

  const [hoveredTable, setHoveredTable] = useState(null)
  const [flashTable, setFlashTable] = useState(null)

  // Group filter + local table search (client-side only, no backend)
  const [activeGroup, setActiveGroup] = useState('all')
  const [tableSearch, setTableSearch] = useState('')

  // Table management modals
  const [showAddTableModal, setShowAddTableModal] = useState(false)
  const [newTableForm, setNewTableForm] = useState({
    table_number: '',
    capacity: '4',
    floor_name: 'Ground Floor',
  })
  const [showEditTableModal, setShowEditTableModal] = useState(false)
  const [editingTable, setEditingTable] = useState(null)
  const [editTableForm, setEditTableForm] = useState({
    table_number: '',
    floor_name: '',
    capacity: '4',
  })
  const [contextMenu, setContextMenu] = useState(null)
  const [confirmDeleteTable, setConfirmDeleteTable] = useState(null)
  const [confirmResetTable, setConfirmResetTable] = useState(null)
  const [resetPinTable, setResetPinTable] = useState(null) // paid bills → owner-PIN retry
  const [resetPin, setResetPin] = useState('')
  const [resetPinErr, setResetPinErr] = useState('')
  const [transferSource, setTransferSource] = useState(null)
  const [mergeSource, setMergeSource] = useState(null) // anchor table — right-clicked entry point
  const [mergeChecked, setMergeChecked] = useState({}) // {tableId:true} — every member of the merge
  const [mergeHostId, setMergeHostId] = useState(null) // table that receives the combined bill
  const [merging, setMerging] = useState(false) // busy-lock while merge runs
  const [mergePinPending, setMergePinPending] = useState(false) // PinConfirmModal — bill-level merge voids bills
  const [mergePinErr, setMergePinErr] = useState('')
  // Per-merge idempotency key — { sig, key }. Keyed to the member set so a
  // PIN-modal round-trip or an IPC-retry of the SAME merge replays instead
  // of minting a second merged bill / double-pouring member items.
  const mergeIdemRef = useRef(null)
  const [deletingTable, setDeletingTable] = useState(false)
  const [delPinErr, setDelPinErr] = useState('')
  const [resettingTable, setResettingTable] = useState(false)
  const [showWaiterModal, setShowWaiterModal] = useState(false)
  const [waiterModalTable, setWaiterModalTable] = useState(null)
  const [waiters, setWaiters] = useState([])

  // Area (floor) management — rename + reorder. Order persists in settings
  // key 'floor_order' as a JSON array of floor names.
  const [floorOrder, setFloorOrder] = useState([])
  const [floorsReady, setFloorsReady] = useState(false) // gates group chips until floor_order resolves

  // Tile zoom — 60–140%, persisted per machine so each counter picks its
  // own comfortable density.
  const [tileZoom, setTileZoom] = useState(() => {
    const v = Number(localStorage.getItem('hbd.tableZoom'))
    return v >= 0.6 && v <= 1.4 ? v : 1
  })
  const saveZoom = (n) => {
    const v = Math.min(1.4, Math.max(0.6, Math.round(n * 10) / 10))
    setTileZoom(v)
    localStorage.setItem('hbd.tableZoom', String(v))
  }

  // ---------- pay-from-tables — collect a ready bill without opening POS ----------
  const [payTable, setPayTable] = useState(null)
  const [payBills, setPayBills] = useState(null)      // null = loading
  const [payBill, setPayBill] = useState(null)        // picked bill (auto when only one)
  const [payMethod, setPayMethod] = useState('cash')
  const [payAmount, setPayAmount] = useState('')
  const [payBusy, setPayBusy] = useState(false)
  const [payDone, setPayDone] = useState(null)        // {billId, amount, method} — success view
  const [payKhataName, setPayKhataName] = useState('')
  const [payKhataId, setPayKhataId] = useState(null)
  const [payKhataResults, setPayKhataResults] = useState([])
  const [payKhataAll, setPayKhataAll] = useState([])     // quick-pick chips
  const [payKhataErr, setPayKhataErr] = useState(false) // name required
  const payIdemRef = useRef(null)
  // Per-area table sequence — settings key 'table_order' = { floorName: [ids] }.
  // Tables absent from the list fall back to naturalTableSort (appended last).
  const [tableOrder, setTableOrder] = useState({})
  const [selAreaIdx, setSelAreaIdx] = useState(0) // Area Manager: which area's tables show in the right pane
  const [newFloorCustom, setNewFloorCustom] = useState(false) // Add-table: "+ New area…" selected
  const [editFloorCustom, setEditFloorCustom] = useState(false) // Edit-table: same
  const [showAreaManager, setShowAreaManager] = useState(false)
  const [areaDraft, setAreaDraft] = useState([]) // [{name, tables}] editable copy
  const [savingAreas, setSavingAreas] = useState(false)
  // Save-in-progress gate — while a Manage Areas save runs, the self-heal
  // effect below must not write floor_order: the mid-save render can see
  // renamed floor names on reloaded tables against the old order and
  // clobber the just-persisted sequence (reorder reverts on next mount).
  const savingAreasRef = useRef(false)

  // Shift history
  const [showShiftHistory, setShowShiftHistory] = useState(false)
  const [shiftHistory, setShiftHistory] = useState([])
  const [shiftHistoryLoading, setShiftHistoryLoading] = useState(false)

  const intervalRef = useRef(null)

  const updateActiveCartTables = (updater) => {
    setActiveCartTables(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      setActiveCartTablesRegistry(next)
      return next
    })
  }

  // Load data
  const loadTables = useCallback(async () => {
    const t = await window.api.tables.getAll()
    // Settle reconciliation — a table with no live orders can't have a live
    // cart. 'T<id>#<n>' slots left by payments done outside PosScreen (grid
    // PAY, another device) would keep the tile green 'occupied' forever.
    // '#new' slots are unsaved drafts typed on THIS device — never purge.
    let purged = false
    for (const row of t || []) {
      if (Number(row.active_order_count) !== 0) continue
      for (const k of tableCartKeys(row.id)) {
        const m = /^T\d+#(\d+)$/.exec(k)
        if (m) { deleteOrderCart(row.id, Number(m[1])); purged = true }
      }
    }
    if (purged) setActiveCartTables(new Set(getActiveCartTables()))
    setTables(t)
  }, [])

  const loadFloorOrder = useCallback(async () => {
    try {
      const raw = await window.api.settings.get('floor_order')
      const arr = raw ? JSON.parse(raw) : []
      setFloorOrder(Array.isArray(arr) ? arr : [])
      const traw = await window.api.settings.get('table_order')
      const tObj = traw ? JSON.parse(traw) : {}
      setTableOrder(tObj && typeof tObj === 'object' && !Array.isArray(tObj) ? tObj : {})
    } catch { setFloorOrder([]); setTableOrder({}) }
    setFloorsReady(true)
  }, [])

  const loadTodayStats = useCallback(async () => {
    const stats = await window.api.billing.getTodayStats()
    setTodayStats(stats)
  }, [])

  const loadLowCounterCount = useCallback(async () => {
    const count = await window.api.inventory.getLowCounterStockCount()
    setLowCounterCount(count)
  }, [])

  // Active takeaway/delivery orders for the QUICK BILL cards
  const loadQuickOrders = useCallback(async () => {
    try {
      const [takeaway, delivery] = await Promise.all([
        window.api.orders.getActiveQuickBill('takeaway'),
        window.api.orders.getActiveQuickBill('delivery'),
      ])
      setQuickOrders({ takeaway, delivery })
    } catch (e) {
      // Non-fatal — cards just show no running state
    }
  }, [])

  // Load waiters for assignment — users:listStaff is the staff-scoped roster;
  // getAll is admin-gated and a denial object there silently emptied this list.
  const loadWaiters = useCallback(async () => {
    try {
      const allUsers = await window.api.users.listStaff()
      const waiterList = (Array.isArray(allUsers) ? allUsers : []).filter(u => u.role === 'waiter' && u.is_active)
      setWaiters(waiterList)
    } catch (e) {
      console.error('Failed to load waiters:', e)
      setWaiters([])
    }
  }, [])

  // Initial load
  useEffect(() => {
    const init = async () => {
      await Promise.all([loadTables(), loadTodayStats(), loadLowCounterCount(), loadQuickOrders(), loadFloorOrder(), loadWaiters()])
      setLoading(false)
    }
    init()
  }, [loadTables, loadTodayStats, loadLowCounterCount, loadQuickOrders, loadWaiters])

  // Real-time sync every 15 seconds — also re-mirrors the registry's
  // active-cart set so tiles reflect carts edited in PosScreen.
  useEffect(() => {
    const sync = async () => {
      await Promise.all([loadTables(), loadTodayStats(), loadLowCounterCount(), loadQuickOrders()])
      setActiveCartTables(new Set(getActiveCartTables()))
    }
    intervalRef.current = setInterval(() => { if (document.visibilityState === 'visible') sync() }, 15000)
    return () => clearInterval(intervalRef.current)
  }, [loadTables, loadTodayStats, loadLowCounterCount, loadQuickOrders])

  // Refresh on window focus (e.g., returning from PosScreen via OS focus)
  useEffect(() => {
    const handleFocus = () => { loadTables(); loadQuickOrders(); setActiveCartTables(new Set(getActiveCartTables())) }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [loadTables, loadQuickOrders])

  // Private-register toggle — Cabin tables appear/disappear instantly.
  useEffect(() => {
    const refresh = () => loadTables()
    window.addEventListener('ledger-changed', refresh)
    return () => window.removeEventListener('ledger-changed', refresh)
  }, [loadTables])

  // Instant refresh on ANY order/bill/table mutation — the 15s poll is just
  // the fallback now (it was why settled tiles looked stuck green).
  useEffect(() => {
    const off = window.api.tables?.onChanged?.(loadTables)
    return () => { if (typeof off === 'function') off() }
  }, [loadTables])

  // Flash animation target passed back from PosScreen after payment
  useEffect(() => {
    if (location.state?.flashTable) {
      setFlashTable(location.state.flashTable)
      const timer = setTimeout(() => setFlashTable(null), 700)
      // Clear the state so a re-render doesn't reflash
      navigate(location.pathname, { replace: true, state: {} })
      return () => clearTimeout(timer)
    }
  }, [location.state])

  // Escape key handler for custom overlays
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key !== 'Escape') return
      if (contextMenu) { setContextMenu(null); return }
      if (showEditTableModal) { setShowEditTableModal(false); return }
      if (showAddTableModal) { setShowAddTableModal(false); return }
      if (showShiftHistory) { setShowShiftHistory(false); return }
      if (transferSource) { setTransferSource(null); return }
      if (mergeSource) { setMergeSource(null); setMergeChecked({}); setMergeHostId(null); return }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [contextMenu, showEditTableModal, showAddTableModal, showShiftHistory, transferSource, mergeSource])

  // Navigation — table/quick-bill selection opens PosScreen
  // Merged members' bills live on the host — pay there.
  const openPay = async (table) => {
    const host = table.merged_into ? (tables.find(t => t.id === table.merged_into) || table) : table
    setPayTable(host)
    setPayBill(null); setPayDone(null); setPayMethod('cash'); setPayAmount('')
    setPayKhataName(''); setPayKhataId(null); setPayKhataResults([]); setPayKhataAll([]); setPayKhataErr(false)
    setPayBills(null)
    const bills = await window.api.billing.getTableBills(host.id)
    const open = (bills || []).filter(b => Number(b.remaining) > 0)
    setPayBills(open)
    if (open.length === 1) pickPayBill(open[0])
  }

  const pickPayBill = (b) => {
    setPayBill(b)
    setPayAmount(String(Number(b.remaining).toFixed(2)))
  }

  // Pick the khata method → offer existing customers as one-tap chips.
  const pickPayMethod = (m) => {
    setPayMethod(m)
    setPayKhataErr(false)
    if (m === 'khata' && payKhataAll.length === 0) {
      window.api.customers.list().then(res => setPayKhataAll(Array.isArray(res) ? res : [])).catch(() => {})
    }
  }

  const searchPayKhata = async (q) => {
    setPayKhataName(q); setPayKhataId(null); setPayKhataErr(false)
    if (!q || q.trim().length < 2) { setPayKhataResults([]); return }
    try {
      const res = await window.api.customers.search(q.trim())
      setPayKhataResults(Array.isArray(res) ? res : [])
    } catch { setPayKhataResults([]) }
  }

  // Typed name isn't a saved customer — persist it and link, same as the
  // POS khata dropdown, so the ledger groups by a real person.
  const createPayKhataCustomer = async () => {
    const name = payKhataName.trim()
    if (name.length < 2) return
    try {
      const res = await window.api.customers.create({ name })
      if (res?.success && res.customer) {
        setPayKhataName(res.customer.name); setPayKhataId(res.customer.id)
        setPayKhataResults([]); setPayKhataErr(false)
        setPayKhataAll(prev => prev.some(c => c.id === res.customer.id) ? prev : [...prev, res.customer])
        toast.success(`Customer "${name}" saved`)
      } else {
        toast.error(res?.error || 'Could not save customer')
      }
    } catch (_) {
      toast.error('Could not save customer')
    }
  }

  const doPay = async () => {
    if (!payBill) return
    const isKhata = payMethod === 'khata'
    const amount = isKhata ? null : Number(payAmount)
    if (isKhata && !payKhataName.trim()) { setPayKhataErr(true); return }
    if (!isKhata) {
      if (!Number.isFinite(amount) || amount <= 0) { toast.error(t('pos.enterValidAmt')); return }
      if (amount > Number(payBill.remaining) + 0.001) { toast.error(t('pos.exceedsLeft')); return }
    }
    setPayBusy(true)
    try {
      const res = await window.api.billing.completePayment(
        payBill.bill_id, payMethod, isKhata ? payKhataName.trim() : null, payKhataId, amount,
        (payIdemRef.current ||= crypto.randomUUID()))
      if (!res?.success) { toast.error(res?.error || 'Payment failed'); return }
      payIdemRef.current = null
      if (res.partiallyPaid) {
        // Split tender — stay on the bill, show the new remaining.
        const bills = await window.api.billing.getTableBills(payTable.id)
        const open = (bills || []).filter(b => Number(b.remaining) > 0)
        setPayBills(open)
        const upd = open.find(b => b.bill_id === payBill.bill_id)
        if (upd) pickPayBill(upd)
        loadTables(); loadTodayStats()
        toast.success(`${t('pos.collectedWord')} ${fmtPrice(amount, currency)} — ${fmtPrice(res.remaining, currency)} ${t('pos.leftWord')}`)
        return
      }
      // Settled — drop this order's cart slot so its lines can't keep the
      // tile 'occupied'-green via hasActiveForTable (PosScreen's own pay
      // path does the same for its cartKey).
      if (payBill.order_id != null) deleteOrderCart(payTable.id, payBill.order_id)
      setActiveCartTables(new Set(getActiveCartTables()))
      setPayDone({ billId: payBill.bill_id, amount: Number(payBill.remaining), method: payMethod })
      setFlashTable(payTable.id)
      setTimeout(() => setFlashTable(null), 1600)
      loadTables(); loadTodayStats()
    } finally { setPayBusy(false) }
  }

  const closePay = () => {
    setPayTable(null); setPayBills(null); setPayBill(null); setPayDone(null)
    payIdemRef.current = null
  }

  const printPaidBill = async () => {
    try { await window.api.billing.printBill(payDone.billId) } catch (e) { toast.error(e.message) }
  }

  const handleSelectTable = (table) => {
    // Merged member — the combined order lives on the host.
    if (table.merged_into) {
      navigate(`/pos/table/${table.merged_into}`)
      return
    }
    navigate(`/pos/table/${table.id}`)
  }

  const handleUnmerge = async (table) => {
    const r = await window.api.tables.unmerge(table.id)
    if (!r?.success) { toast.error(r?.error || 'Unmerge failed'); return }
    toast.success(table.merged_into
      ? `${table.table_number} released from ${table.host_table_number || 'merge'}`
      : `Merge on ${table.table_number} dissolved — bill stays on ${table.table_number}`)
    await loadTables()
  }

  const handleSelectQuickBill = (type) => {
    navigate(`/pos/quick/${type}`)
  }

  // Shift history — list past shifts with opened/closed-by
  const openShiftHistory = async () => {
    setShowShiftHistory(true); setShiftHistoryLoading(true); setShiftHistory([])
    try {
      const res = await window.api.shifts.getHistory()
      setShiftHistory(Array.isArray(res) ? res : [])
    } catch { setShiftHistory([]) }
    setShiftHistoryLoading(false)
  }

  const handleSaveNewTable = async () => {
    if (!newTableForm.table_number.trim()) {
      toast.error('Enter a table number')
      return
    }
    const r = await window.api.tables.add({
      table_number: newTableForm.table_number.trim(),
      capacity: parseInt(newTableForm.capacity) || 4,
      floor_name: newTableForm.floor_name.trim() || 'Ground Floor',
    })
    if (r.success) {
      toast.success('Table added')
      setShowAddTableModal(false)
      await loadTables()
    } else {
      toast.error(r.error || 'Failed to add table')
    }
  }

  const handleSaveEditTable = async () => {
    if (!editTableForm.table_number.trim()) {
      toast.error('Enter table number')
      return
    }
    const r = await window.api.tables.update(editingTable.id, {
      table_number: editTableForm.table_number.trim(),
      floor_name: editTableForm.floor_name.trim() || 'Ground Floor',
      capacity: parseInt(editTableForm.capacity) || 4,
    })
    if (r.success) {
      toast.success('Table updated')
      setShowEditTableModal(false)
      await loadTables()
    } else {
      toast.error(r.error || 'Update failed')
    }
  }

  const handleDeleteTable = async (pin) => {
    if (!confirmDeleteTable) return
    setDeletingTable(true)
    const r = await window.api.tables.delete(confirmDeleteTable.id, pin)
    setDeletingTable(false)
    if (!r?.success) { setDelPinErr(r?.error || 'Delete failed'); return }
    setDelPinErr('')
    setConfirmDeleteTable(null)
    if (r.success) {
      toast.success('Table deleted')
      await loadTables()
    } else {
      toast.error(r.error || 'Delete failed')
    }
  }

  const handleResetTable = async (table = confirmResetTable, pin = null) => {
    if (!table) return
    setResettingTable(true)
    const r = await window.api.tables.forceReset(table.id, pin)
    setResettingTable(false)
    if (r?.success) {
      setConfirmResetTable(null)
      setResetPinTable(null); setResetPin(''); setResetPinErr('')
      toast.success(`Table reset. ${r.cancelledOrders} order(s) cancelled${r.voidedBills ? `, ${r.voidedBills} bill(s) voided` : ''}.${r.carried ? ' That tab was carried over from a previous shift.' : ''}`)
      const removed = deleteTableCarts(table.id)
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        for (const k of removed) next.delete(k)
        return next
      })
      await loadTables()
      return
    }
    if (r?.code === 'OWNER_PIN_REQUIRED') {
      // Paid bill on the table — reset needs owner PIN to refund+void it.
      // Server made no changes yet; swap confirm → PIN modal.
      setConfirmResetTable(null)
      setResetPinTable(table)
      setResetPinErr(r.error || '')
      return
    }
    setConfirmResetTable(null)
    toast.error(r?.error || 'Reset failed')
  }

  // Move an occupied table's order + cart to a different (available) table
  const handleTransferTable = async (targetTable) => {
    const src = transferSource
    if (!src || !targetTable) return
    if (targetTable.id === src.id) { setTransferSource(null); return }
    try {
      // Move EVERY active order/bill — a multi-bill party stays together.
      const r = await window.api.orders.transferAll(src.id, targetTable.id)
      if (!r?.success) {
        if (r?.error === 'No active orders on source table') {
          // Cart-only table — no persisted orders; the moved carts below
          // drive the tile (occupied/billing are order-derived, not settable).
        } else {
          toast.error(r?.error || 'Transfer failed'); return
        }
      }
      // Move ALL of the table's bill-slots across — one order moves, every
      // draft cart follows it.
      const moved = moveTableCarts(src.id, targetTable.id)
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        for (const p of moved) { next.delete(p.from); next.add(p.to) }
        return next
      })
      setTransferSource(null)
      toast.success(`Moved ${src.table_number} → ${targetTable.table_number}`)
      await loadTables()
    } catch (e) {
      toast.error('Transfer failed: ' + e.message)
    }
  }

  const closeMergePicker = () => {
    setMergeSource(null)
    setMergeChecked({})
    setMergeHostId(null)
  }

  const toggleMergeMember = (id) => {
    const next = { ...mergeChecked }
    if (next[id]) delete next[id]; else next[id] = true
    setMergeChecked(next)
    // Host must stay a member — fall back to the anchor, else first checked.
    if (!next[mergeHostId]) {
      setMergeHostId(next[mergeSource?.id] ? mergeSource.id : (Number(Object.keys(next)[0]) || null))
    }
  }

  // Merge ANY number of tables into one host — works in EVERY state:
  //  - No bills anywhere: pure order-level merge. Sent items pour into the
  //    host's order (orders:addItems), unsent cart items merge into the host
  //    cart, source orders cancelled → sources freed. No stock touched.
  //  - Any bill in the set: gather EVERYTHING (every bill's items + open-order
  //    items + unsent carts from every member), void each bill (cancelBill
  //    reverses its stock OUT movements + cancels the order), cancel any
  //    leftover open orders, then generate ONE combined bill on the host —
  //    stock consumed exactly once, audit trail keeps the voided bills.
  // A bill with recorded payments can't be voided — the read phase snapshots
  // every member BEFORE any write, so a paid bill aborts the whole merge with
  // zero changes. Multi-bill tables (2nd party) are fully captured via
  // billing:getTableBills + billing:getBillByOrder — getBilledOrder's LIMIT 1
  // would silently drop the older bills.
  const handleMergeTables = async (pin) => {
    if (typeof pin !== 'string' || !pin) pin = null // onClick passes the click event
    // Merge rollback state — declared OUTSIDE try so the catch can restore
    // voided bills when the merge aborts mid-write.
    const voidedBills = []
    let mergedBillId = null
    // Restore every bill voided during this merge — an aborted merge must
    // never leave a table bill-less. Skipped once the merged bill exists
    // (the voids were legitimately consumed into it).
    const restoreVoids = async () => {
      if (mergedBillId) return
      for (const id of voidedBills) {
        try { await window.api.billing.unvoidBill(id, pin, 'merge aborted — restore bill') } catch {}
      }
      await loadTables()
    }
    const host = tables.find(t => t.id === mergeHostId)
    const members = tables.filter(t => mergeChecked[t.id])
    if (!host || !mergeChecked[host.id] || members.length < 2 || merging) return
    // Stable per-merge idempotency key — survives the PIN round-trip and
    // IPC retries, so a re-attempt can't mint a duplicate merged bill.
    // (Must come after `members` — TDZ ReferenceError silently killed every
    // merge attempt when this ran above the declaration.)
    const mergeSig = members.map(m => m.id).sort((a, b) => a - b).join(',')
    if (mergeIdemRef.current?.sig !== mergeSig) {
      mergeIdemRef.current = { sig: mergeSig, key: crypto.randomUUID() }
    }
    const mergeIdemKey = mergeIdemRef.current.key
    setMerging(true)
    try {
      // ---------- READ PHASE — nothing is written until every member is
      // snapshotted and every bill confirmed voidable. ----------
      const snaps = []
      for (const m of members) {
        const [bills, orderRows] = await Promise.all([
          window.api.billing.getTableBills(m.id),
          window.api.orders.getTableOrders(m.id),
        ])
        const paid = (bills || []).find(b => Number(b.paid_amount) > 0)
        if (paid) {
          toast.error(`${m.table_number}: bill ${paid.bill_number} already has ₹${Number(paid.paid_amount).toFixed(0)} collected — settle it first. Merge cancelled.`)
          return
        }
        const billDetails = []
        for (const b of bills || []) {
          const d = await window.api.billing.getBillByOrder(b.order_id)
          if (d?.id) billDetails.push(d)
        }
        const openOrders = []
        const orphanOrders = []
        for (const o of orderRows || []) {
          if (o.order_status === 'open' || o.order_status === 'held') {
            const full = await window.api.orders.getById(o.order_id)
            if (full?.id) openOrders.push(full)
          } else if (o.order_status === 'billed' && !o.bill_id) {
            // Billed order whose only bill is voided (the join filters
            // is_voided) — cancel so the table frees; items stay voided.
            orphanOrders.push({ id: o.order_id })
          }
        }
        snaps.push({ table: m, bills: billDetails, openOrders, orphanOrders, cart: allTableCartLines(m.id) })
      }

      const hostSnap = snaps.find(s => s.table.id === host.id)
      const anyBills = snaps.some(s => s.bills.length > 0)
      // Bill-level merge voids every member bill — collect the owner PIN
      // once via PinConfirmModal; it is passed to each cancelBill so every
      // void lands on the audit feed. First call validates the PIN.
      if (anyBills && !pin) { setMergePinPending(true); return }
      if (anyBills) { setMergePinPending(false); setMergePinErr('') }
      const memberNames = members.map(m => m.table_number).join('+')
      // Combined order value for the confirmation toast (bill path shows its
      // own computed grand total).
      const mergedTotal = snaps.reduce((sum, s) => sum +
        s.openOrders.reduce((a, o) => a + (o.items || []).reduce((x, i) => x + i.quantity * i.unit_price, 0), 0) +
        s.cart.reduce((a, i) => a + (i.quantity || 0) * (i.unit_price || 0), 0), 0)

      // ---------- WRITE PHASE ----------
      if (!anyBills) {
        // ---------- ORDER-LEVEL MERGE (no bills anywhere) ----------
        let hostOrderId = hostSnap.openOrders[0]?.id || null
        let hostOrder = hostSnap.openOrders[0] || null
        if (!hostOrderId) {
          // Host has no persisted order — carry a member's order over, then
          // pour the rest into it. Falls back to cart-only merge below.
          const donor = snaps.find(s => s.table.id !== host.id && s.openOrders.length > 0)
          if (donor) {
            const tr = await window.api.orders.transfer(donor.openOrders[0].id, host.id)
            if (!tr?.success) { toast.error(tr?.error || 'Transfer failed'); return }
            hostOrderId = donor.openOrders[0].id
            hostOrder = donor.openOrders[0]
            donor.openOrders = donor.openOrders.slice(1)
          }
        }
        if (!hostOrderId) {
          // Nobody has a persisted order — carts only. Occupy the host.
          await window.api.tables.setStatus(host.id, 'occupied')
        }
        // Phase 1 — pour every member order's items into the host BEFORE any
        // cancel. A failed pour leaves member orders untouched (still the
        // source of truth) instead of items split across two orders.
        // Per-order idempotency keys make a retried merge replay-safe.
        for (const s of snaps) {
          for (const o of s.openOrders) {
            if (o.id === hostOrderId) continue
            const rows = (o.items || []).map(i => ({
              menu_item_id: i.menu_item_id, name: i.item_name,
              quantity: i.quantity, unit_price: i.unit_price,
            }))
            if (!rows.length) continue
            const a = await window.api.orders.addItems(
              hostOrderId, rows, `${mergeIdemKey}-o${o.id}`)
            if (!a?.success) {
              toast.error(
                (a?.error || 'Merge failed') +
                ` — member orders were left intact; check ${host.table_number} for partial items before retrying`
              )
              return
            }
          }
        }
        // Phase 2 — close member orders only after every pour succeeded. A
        // failed cancel leaves the order open with items also on the host —
        // recoverable via table reset, nothing is lost.
        for (const s of snaps) {
          for (const o of s.openOrders) {
            if (o.id === hostOrderId) continue
            const c = await window.api.orders.cancel(o.id)
            if (!c?.success) {
              toast.error(`Could not close ${s.table.table_number} order — items are safe on ${host.table_number}; reset that table manually`)
            }
          }
          // Orphan billed orders (bill already voided) — close them so the
          // table fully releases.
          for (const o of s.orphanOrders) {
            await window.api.orders.cancel(o.id)
          }
        }

        // Link members to the host — they stay occupied and mirror the host's
        // combined order/bill until it settles.
        const memberIds = members.filter(m => m.id !== host.id).map(m => m.id)
        const grp = await window.api.tables.mergeGroup(host.id, memberIds)
        if (!grp?.success) { toast.error(grp?.error || 'Could not link tables'); return }

        if (hostOrder) {
          // A held host order must wake up as the live merged order.
          if (hostOrder.status === 'held') await window.api.orders.unhold(hostOrderId)
          // Carry over a customer name when the host order has none.
          if (!hostOrder.customer_name) {
            const named = snaps.map(s => s.openOrders.find(o => o.customer_name && o.id !== hostOrderId))
              .find(Boolean)
            if (named) {
              await window.api.orders.updateCustomer(hostOrderId, {
                customer_name: named.customer_name,
                customer_phone: named.customer_phone || null,
                delivery_address: named.delivery_address || null,
                customer_id: named.customer_id || null,
              })
            }
          }
        }

        // Merge unsent carts onto the host — same menu item sums qty.
        const mergedCart = [...hostSnap.cart]
        for (const s of snaps) {
          if (s.table.id === host.id) continue
          for (const ci of s.cart) {
            const ex = ci.menu_item_id != null
              ? mergedCart.findIndex(x => x.menu_item_id === ci.menu_item_id)
              : -1
            if (ex >= 0) mergedCart[ex] = { ...mergedCart[ex], quantity: mergedCart[ex].quantity + ci.quantity }
            else mergedCart.push({ ...ci })
          }
        }
        if (mergedCart.length) cartsByTable.current[orderCartKey(host.id, hostOrderId)] = mergedCart
        // Cart-only merge: persist the combined cart as the host order now, so
        // the group has a real order to anchor on (tables:getAll derives
        // status from it) and PosScreen hydrates from the DB like any table.
        if (!hostOrderId && mergedCart.length) {
          const cr = await window.api.orders.create({
            table_id: host.id,
            user_id: user?.id,
            items: mergedCart.map(i => ({ menu_item_id: i.menu_item_id, name: i.item_name, quantity: i.quantity, unit_price: i.unit_price })),
            order_type: 'dine_in',
          })
          if (!cr?.success) { toast.error(cr?.error || 'Could not open merged order'); return }
          hostOrderId = cr.orderId
        }
        const removedKeys = []
        for (const s of snaps) {
          if (s.table.id === host.id) continue
          removedKeys.push(...deleteTableCarts(s.table.id))
        }
        const hostSlot = orderCartKey(host.id, hostOrderId)
        if (!cartStartTime.current[hostSlot]) cartStartTime.current[hostSlot] = new Date().toISOString()
        updateActiveCartTables(prev => {
          const next = new Set(prev)
          for (const k of removedKeys) next.delete(k)
          for (const k of [...next]) if (tableIdOfKey(k) != null && snaps.some(s => s.table.id !== host.id && s.table.id === tableIdOfKey(k))) next.delete(k)
          if (mergedCart.length) next.add(hostSlot)
          return next
        })

        closeMergePicker()
        mergeIdemRef.current = null
        toast.success(`Merged ${memberNames} → ${host.table_number}${mergedTotal ? ` · ${fmtPrice(mergedTotal, currency)}` : ''}`)
        await loadTables()
        navigate(`/pos/table/${host.id}`)
        return
      }

      // ---------- BILL-LEVEL MERGE (at least one bill in the set) ----------
      const mergedItems = []
      for (const s of snaps) {
        for (const b of s.bills) mergedItems.push(...(b.items || []))
        for (const o of s.openOrders) mergedItems.push(...(o.items || []))
        mergedItems.push(...s.cart)
      }
      const validItems = mergedItems.filter(i => i.item_name && i.quantity > 0 && Number.isFinite(i.unit_price))
      if (validItems.length === 0) { toast.error('Nothing to merge'); return }

      // Payments were preflighted above — every bill here is voidable.
      for (const s of snaps) {
        for (const b of s.bills) {
          const c = await window.api.billing.cancelBill(b.id, { pin, reason: `merge → ${host.table_number}` })
          if (!c?.success) {
            // Roll back voids already committed — no table left bill-less.
            for (const id of voidedBills) {
              try { await window.api.billing.unvoidBill(id, pin, 'merge aborted — restore bill') } catch {}
            }
            await loadTables()
            setMergePinErr(c?.error || `Could not void ${s.table.table_number} bill`); setMergePinPending(true); return
          }
          voidedBills.push(b.id)
        }
      }
      // Items already captured — close leftover orders so the merged bill is
      // the ONLY active thing on the host.
      for (const s of snaps) {
        for (const o of s.openOrders) {
          const c = await window.api.orders.cancel(o.id)
          if (!c?.success) {
            toast.error(c?.error || `Could not close ${s.table.table_number} order — bills restored`)
            await restoreVoids()
            return
          }
        }
        for (const o of s.orphanOrders) {
          await window.api.orders.cancel(o.id)
        }
      }

      const menuItems = await window.api.menu.getItems().catch(() => []) || []
      const itemsWithInventory = validItems.map(item => {
        const menuItem = menuItems.find(m => m.id === item.menu_item_id)
        return {
          menu_item_id: item.menu_item_id,
          name: item.item_name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          is_liquor: menuItem?.is_liquor === 1 || menuItem?.is_liquor === true,
          category_id: menuItem?.category_id || null,
          inventory_item_id: menuItem?.inventory_item_id,
          peg_size_ml: menuItem?.peg_size_ml,
        }
      })

      const mSub = validItems.reduce((s, i) => s + i.unit_price * i.quantity, 0)
      const mFood = validItems
        .filter(i => { const m = menuItems.find(x => x.id === i.menu_item_id); return m && !(m.is_liquor === 1 || m.is_liquor === true) })
        .reduce((s, i) => s + i.unit_price * i.quantity, 0)
      const mLiq = mSub - mFood
      const taxItems = validItems.map(i => {
        const mi = menuItems.find(m => m.id === i.menu_item_id)
        return { quantity: i.quantity, unit_price: i.unit_price, category_id: mi?.category_id || null, is_liquor: mi?.is_liquor === 1 || mi?.is_liquor === true }
      })
      const taxR = await Promise.resolve(window.api.tax?.compute?.(taxItems, { discountAmount: 0 })).catch(() => null)
      const mFoodTax = taxR && !taxR.error ? (taxR.food || 0) : mFood * foodGst / 100
      const mLiqTax = taxR && !taxR.error ? (taxR.liquor || 0) : mLiq * liquorGst / 100
      const mGrand = mSub + mFoodTax + mLiqTax

      const billRes = await window.api.billing.generateBill({
        table_id: host.id,
        user_id: user?.id,
        items: itemsWithInventory,
        subtotal: mSub,
        food_subtotal: mFood,
        liquor_subtotal: mLiq,
        gst_percent: foodGst,
        gst_amount: mFoodTax,
        food_gst_percent: foodGst,
        food_gst_amount: mFoodTax,
        liquor_excise_percent: liquorGst,
        liquor_excise_amount: mLiqTax,
        discount_type: 'none',
        discount_value: 0,
        discount_amount: 0,
        grand_total: mGrand,
        payment_method: 'cash',
        created_by: user?.id,
        // Per-merge key — a retried attempt replays the stored bill
        // instead of minting a duplicate (fresh UUID here once double-billed).
        idempotency_key: mergeIdemKey,
      }, false)
      if (!billRes?.success) {
        toast.error(billRes?.error || 'Merged bill failed to generate — bills restored')
        await restoreVoids()
        return
      }
      mergedBillId = billRes.billId || billRes.id || null

      // Link members to the host — they stay busy and share the merged bill.
      // If this fails the merged bill is still real on the host; voids stay
      // consumed, the cashier can link or reset tables manually.
      const grpB = await window.api.tables.mergeGroup(host.id, members.filter(m => m.id !== host.id).map(m => m.id))
      if (!grpB?.success) {
        toast.error((grpB?.error || 'Could not link tables') + ` — merged bill ${billRes.billNumber || ''} is live on ${host.table_number}`)
      }

      // Clear stale cart state for ALL members — PosScreen restores the host
      // from the new bill on open.
      const stale = []
      for (const s of snaps) stale.push(...deleteTableCarts(s.table.id))
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        for (const k of stale) next.delete(k)
        return next
      })

      closeMergePicker()
      mergeIdemRef.current = null
      toast.success(`Merged ${memberNames} → ${host.table_number} · Bill ${billRes.billNumber} · ${fmtPrice(mGrand, currency)}`)
      await loadTables()
      navigate(`/pos/table/${host.id}`)
    } catch (e) {
      // Unexpected failure mid-write — if the merged bill never committed,
      // put the voided member bills back so no table is left bill-less.
      await restoreVoids().catch(() => {})
      toast.error('Merge failed: ' + e.message)
    } finally {
      setMerging(false)
    }
  }

  const tableStats = {
    available: tables.filter(t => t.status === 'available').length,
    occupied: tables.filter(t => t.status === 'occupied').length,
    billing: tables.filter(t => t.status === 'billing').length,
    reserved: tables.filter(t => t.status === 'reserved').length,
  }

  // Area-based grouping: floor_name -> { tables, running count, running value }
  const areaGroups = useMemo(() => {
    const groups = {}
    for (const table of tables) {
      const area = table.floor_name || 'Ground Floor'
      if (!groups[area]) groups[area] = { name: area, tables: [], running: 0, runningValue: 0 }
      groups[area].tables.push(table)
      if (table.order_status) {
        groups[area].running += 1
        groups[area].runningValue += table.current_bill || 0
      }
    }
    // Saved per-area sequence wins; natural sort orders unsaved tails so
    // G2 sorts before G10 (string sort from the backend gives G1, G10, G2…).
    const result = Object.values(groups)
    result.forEach(g => {
      const saved = tableOrder[g.name]
      if (saved && saved.length) {
        const pos = new Map(saved.map((id, i) => [id, i]))
        g.tables.sort((a, b) => {
          const ia = pos.has(a.id) ? pos.get(a.id) : Infinity
          const ib = pos.has(b.id) ? pos.get(b.id) : Infinity
          return ia !== ib ? ia - ib : naturalTableSort(a, b)
        })
      } else {
        g.tables.sort(naturalTableSort)
      }
    })
    // Areas that exist only in floor_order (created in Manage Areas, no
    // tables yet) still render — otherwise an "add area" would be invisible
    // until its first table arrived.
    for (const n of floorOrder) {
      if (n && !groups[n]) result.push({ name: n, tables: [], running: 0, runningValue: 0 })
    }
    // Stored floor order wins; floors not in the list append alphabetically.
    result.sort((a, b) => {
      const ia = floorOrder.indexOf(a.name)
      const ib = floorOrder.indexOf(b.name)
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
      return a.name.localeCompare(b.name)
    })
    return result
  }, [tables, floorOrder, tableOrder])

  // Self-heal the saved order — a floor created outside the Area Manager
  // (add/edit table) isn't in floor_order and would float to the end,
  // re-sorting differently every time the floor set changes. Appending to
  // STATE keeps the display stable; the setting itself is written ONLY by
  // handleSaveAreas — auto-writing here raced with that save (stale order
  // re-appending over the user's drag) and is gone deliberately.
  useEffect(() => {
    if (!floorsReady || savingAreasRef.current) return
    const missing = areaGroups.map(g => g.name).filter(n => !floorOrder.includes(n))
    if (!missing.length) return
    setFloorOrder(prev => [...prev, ...missing])
  }, [areaGroups, floorOrder, floorsReady])

  // Group + search filtering — fully client-side
  const visibleAreaGroups = useMemo(() => {
    const q = tableSearch.trim().toLowerCase()
    return areaGroups
      .filter(g => activeGroup === 'all' || g.name === activeGroup)
      .map(g => q
        ? { ...g, tables: g.tables.filter(tb => String(tb.table_number).toLowerCase().includes(q)) }
        : g)
      .filter(g => g.tables.length > 0)
  }, [areaGroups, activeGroup, tableSearch])

  const handleViewMode = (mode) => {
    setViewMode(mode)
    try { localStorage.setItem('samindra_pos_view_mode', mode) } catch {}
  }

  const openTableContextMenu = (e, table) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, table })
  }

  const openWaiterModal = (table) => {
    setWaiterModalTable(table)
    setShowWaiterModal(true)
  }

  const handleAssignWaiter = async (waiterId) => {
    if (!waiterModalTable) return
    try {
      const result = await window.api.tables.setWaiter(waiterModalTable.id, waiterId)
      if (result.success) {
        toast.success('Waiter assigned successfully')
        await loadTables()
      } else {
        toast.error(result.error || 'Failed to assign waiter')
      }
    } catch (e) {
      toast.error('Failed to assign waiter')
    } finally {
      setShowWaiterModal(false)
      setWaiterModalTable(null)
    }
  }

  const openAddTableModal = () => {
    setNewTableForm({
      table_number: '',
      capacity: '4',
      floor_name: areaGroups[0]?.name || 'Ground Floor',
    })
    setNewFloorCustom(false)
    setShowAddTableModal(true)
  }

  // --- Area manager --------------------------------------------------------
  const openAreaManager = () => {
    setAreaDraft(areaGroups.map(g => ({ name: g.name, orig: g.name, count: g.tables.length, tables: g.tables })))
    setSelAreaIdx(0)
    setShowAreaManager(true)
  }

  // Drag reorder — areas reorder the draft list directly; tables reorder the
  // SELECTED area's tables array via a functional updater on the same draft.
  const areaDrag = useDragReorder(setAreaDraft)
  const tblDrag = useDragReorder((fn) => setAreaDraft(prev => prev.map((a, i) =>
    i === selAreaIdx ? { ...a, tables: fn(a.tables || []) } : a
  )))
  // Selected area — clamped so removing/adding rows can never point past the list.
  const selArea = areaDraft.length ? areaDraft[Math.min(selAreaIdx, areaDraft.length - 1)] : null

  const renameAreaDraft = (idx, val) => {
    setAreaDraft(prev => prev.map((a, i) => i === idx ? { ...a, name: val } : a))
  }

  // "+ Add area" — a name-only row; persists via floor_order on save and
  // renders as an empty group until its first table arrives. Areas holding
  // tables can't be removed (self-heal would re-add them anyway).
  const addAreaDraft = () =>
    setAreaDraft(prev => [...prev, { name: '', orig: null, count: 0, isNew: true }])
  const removeAreaDraft = (idx) => {
    setAreaDraft(prev => prev.filter((_, i) => i !== idx))
    if (idx <= selAreaIdx) setSelAreaIdx(s => Math.max(0, s - 1))
  }

  const handleSaveAreas = async () => {
    const names = areaDraft.map(a => a.name.trim())
    if (names.some(n => !n)) { toast.error('Area name cannot be empty'); return }
    if (new Set(names).size !== names.length) { toast.error('Duplicate area names'); return }
    savingAreasRef.current = true
    setSavingAreas(true)
    try {
      // Apply renames first — each draft row carries its original name so
      // reordering doesn't misalign the rename pairs. A failed rename degrades
      // to keeping the old name in the order instead of aborting the save.
      const failed = []
      const finalNames = []
      for (const a of areaDraft) {
        const from = a.orig
        const to = a.name.trim()
        if (from === null) { finalNames.push(to); continue } // new area — nothing to rename
        if (from !== to) {
          const r = await window.api.tables.renameFloor(from, to)
          if (!r?.success) { failed.push(`${from} (${r?.error || 'failed'})`); finalNames.push(from); continue }
        }
        finalNames.push(to)
      }
      // Persist the new sequences — area order + per-area table order keyed
      // by final names (index-aligned: the rename loop pushed one name per
      // draft row, failed renames keep the old name as their key).
      const foRes = await window.api.settings.set('floor_order', JSON.stringify(finalNames))
      const orderObj = {}
      areaDraft.forEach((a, i) => {
        if (a.tables?.length) orderObj[finalNames[i]] = a.tables.map(t => t.id)
      })
      const toRes = await window.api.settings.set('table_order', JSON.stringify(orderObj))
      if (foRes?.success === false || toRes?.success === false) {
        toast.warning(`Layout may not persist: ${foRes?.error || toRes?.error || 'save failed'}`)
      }
      setTableOrder(orderObj)
      // Tables reload BEFORE the order state changes — otherwise the
      // self-heal effect fires with a renamed-away name still in the groups
      // and re-appends it to floor_order (the "reorder reverts" bug).
      await loadTables()
      setFloorOrder(finalNames)
      setShowAreaManager(false)
      if (failed.length) toast.warning(`Rename skipped: ${failed.join(', ')}`)
      toast.success('Areas updated')
    } catch (e) {
      toast.error('Save failed: ' + e.message)
    }
    savingAreasRef.current = false
    setSavingAreas(false)
  }

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      <TopBar
        title={t('nav.tablesPos')}
        subtitle="HotelBarDost Bar & Restaurant"
        actions={
          <>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => { loadTables(); loadTodayStats(); loadQuickOrders() }}>{t('common.refresh')}</Button>
            {shiftsOn && <Button variant="secondary" size="sm" icon={History} onClick={openShiftHistory} title="Shift history" />}
          </>
        }
      />

      {/* Main content — full-width table area */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 flex flex-col bg-white border-r border-gray-200">
          {/* Summary stats */}
          <div className="p-3 border-b border-gray-100 bg-gray-50 text-[11px]">
            <div className="font-bold text-gray-900 tabular-nums">Today {fmtPrice(todayStats.total_amount, currency)} · {todayStats.bill_count} bills</div>
            <div className="text-gray-600 mt-1 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-gray-300 inline-block" /> {tableStats.available} free ·
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> {tableStats.occupied} busy ·
              <span className="w-2 h-2 rounded-full bg-red-500 inline-block" /> {tableStats.billing} bill
            </div>
            {lowCounterCount > 0 && (
              <div
                onClick={() => navigate('/bar-stock')}
                className="mt-1.5 px-2 py-1.5 bg-red-100 border border-red-600 rounded-lg cursor-pointer flex items-center gap-1.5 hover:bg-red-200/70 transition-colors"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-red-700 flex-shrink-0" />
                <span className="text-[11px] font-bold text-red-900">
                  {lowCounterCount} item{lowCounterCount > 1 ? 's' : ''} counter empty — issue bottles
                </span>
              </div>
            )}
          </div>

          {/* Group filter tabs — driven by real floor_name data */}
          <div className="px-2 pt-2 border-b border-gray-100">
            <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="flex items-center gap-1.5 overflow-x-auto pb-2">
              <button
                onClick={() => setActiveGroup('all')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${
                  activeGroup === 'all'
                    ? 'bg-gray-900 text-white'
                    : 'bg-white text-gray-600 border border-gray-200 hover:border-gray-300'
                }`}
              >
                All
              </button>
              {floorsReady && areaGroups.map(g => (
                <button
                  key={g.name}
                  onClick={() => setActiveGroup(g.name)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${
                    activeGroup === g.name
                      ? 'bg-amber-500 text-white'
                      : 'bg-white text-gray-600 border border-gray-200 hover:border-amber-300'
                  }`}
                >
                  {g.name} <span className={activeGroup === g.name ? 'text-white/80' : 'text-gray-400'}>({g.tables.length})</span>
                </button>
              ))}
            </div>
            {/* Search + compact actions */}
            <div className="flex items-center gap-1.5 pb-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  value={tableSearch}
                  onChange={e => setTableSearch(e.target.value)}
                  placeholder="Search table… (Z1, G4, H10)"
                  className="w-full pl-8 pr-2 py-1.5 text-xs font-medium bg-gray-50 border border-gray-200 rounded-lg outline-none focus:border-amber-500"
                />
              </div>
              <button
                onClick={openAddTableModal}
                className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold rounded-lg flex items-center gap-1 transition-colors flex-shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> {t('tables.addTable')}
              </button>
              <button
                onClick={openAreaManager}
                title="Rename / reorder areas"
                className="px-2.5 py-1.5 bg-white border border-gray-200 text-gray-600 text-[11px] font-bold rounded-lg flex items-center gap-1 hover:border-amber-300 hover:text-amber-700 transition-colors flex-shrink-0"
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Areas
              </button>
              {/* Guest QR ordering — bell lights up when a table requests items */}
              <GuestOrders currency={currency} />
              <div className="flex border border-gray-200 rounded-lg overflow-hidden flex-shrink-0">
                <button
                  onClick={() => handleViewMode('tiles')}
                  title="Tiles"
                  className={`px-2 py-1.5 transition-colors ${viewMode === 'tiles' ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => handleViewMode('list')}
                  title="List"
                  className={`px-2 py-1.5 transition-colors ${viewMode === 'list' ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
              {/* Tile zoom — shrink to fit more tables, grow for readability */}
              <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden flex-shrink-0">
                <button
                  onClick={() => saveZoom(tileZoom - 0.1)}
                  disabled={tileZoom <= 0.6}
                  title="Smaller tiles"
                  className="px-1.5 py-1.5 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-40 transition-colors"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => saveZoom(1)}
                  title="Reset size"
                  className="px-1.5 py-1.5 text-[10px] font-extrabold tabular-nums text-gray-600 bg-white hover:bg-gray-50 min-w-[38px] transition-colors"
                >
                  {Math.round(tileZoom * 100)}%
                </button>
                <button
                  onClick={() => saveZoom(tileZoom + 0.1)}
                  disabled={tileZoom >= 1.4}
                  title="Bigger tiles"
                  className="px-1.5 py-1.5 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-40 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Table grid */}
          <TableGrid
            tables={tables}
            areaGroups={visibleAreaGroups}
            viewMode={viewMode}
            loading={loading}
            quickOrders={quickOrders}
            activeQuickType={null}
            selectedTableId={null}
            activeCartTables={activeCartTables}
            cartStartTime={cartStartTime}
            currency={currency}
            tileZoom={tileZoom}
            hoveredTable={hoveredTable}
            flashTable={flashTable}
            onSelectTable={handleSelectTable}
            onPay={openPay}
            onSelectQuickBill={handleSelectQuickBill}
            onContextMenu={openTableContextMenu}
            onHoverTable={setHoveredTable}
            onAddTable={openAddTableModal}
            t={t}
          />
        </div>
      </div>

      {/* Add Table modal */}
      <Modal
        isOpen={showAddTableModal}
        onClose={() => setShowAddTableModal(false)}
        title="Add New Table"
        size="sm"
        onEnter={handleSaveNewTable}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAddTableModal(false)}>Cancel</Button>
            <Button onClick={handleSaveNewTable}>Add Table</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Table Number *"
            placeholder="e.g. T-11"
            value={newTableForm.table_number}
            onChange={e => setNewTableForm(f => ({ ...f, table_number: e.target.value }))}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">Area (Floor)</label>
            <select
              value={newFloorCustom || !areaGroups.some(g => g.name === newTableForm.floor_name) ? '__new__' : newTableForm.floor_name}
              onChange={e => {
                if (e.target.value === '__new__') {
                  setNewFloorCustom(true)
                  setNewTableForm(f => ({ ...f, floor_name: '' }))
                } else {
                  setNewFloorCustom(false)
                  setNewTableForm(f => ({ ...f, floor_name: e.target.value }))
                }
              }}
              className="w-full px-3 py-2 text-sm font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500"
            >
              {areaGroups.map(g => <option key={g.name} value={g.name}>{g.name}</option>)}
              <option value="__new__">+ New area…</option>
            </select>
            {newFloorCustom && (
              <div className="mt-2">
                <Input
                  placeholder="New area name (e.g. Terrace)"
                  value={newTableForm.floor_name}
                  onChange={e => setNewTableForm(f => ({ ...f, floor_name: e.target.value }))}
                />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">Capacity (seats)</label>
            <div className="flex gap-2">
              {['2','4','6','8','10'].map(cap => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => setNewTableForm(f => ({ ...f, capacity: cap }))}
                  className={`flex-1 py-1.5 rounded-lg border text-[13px] font-bold transition-colors ${
                    newTableForm.capacity === cap
                      ? 'bg-amber-500 border-amber-500 text-white'
                      : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300'
                  }`}
                >
                  {cap}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Edit Table Modal */}
      <Modal
        isOpen={showEditTableModal && !!editingTable}
        onClose={() => setShowEditTableModal(false)}
        title={`Edit — ${editingTable?.table_number || ''}`}
        size="sm"
        onEnter={handleSaveEditTable}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowEditTableModal(false)}>Cancel</Button>
            <Button onClick={handleSaveEditTable}>Save</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Table Number"
            value={editTableForm.table_number}
            onChange={e => setEditTableForm(f => ({ ...f, table_number: e.target.value }))}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">Area (Floor)</label>
            <select
              value={editFloorCustom ? '__new__' : editTableForm.floor_name}
              onChange={e => {
                if (e.target.value === '__new__') {
                  setEditFloorCustom(true)
                  setEditTableForm(f => ({ ...f, floor_name: '' }))
                } else {
                  setEditFloorCustom(false)
                  setEditTableForm(f => ({ ...f, floor_name: e.target.value }))
                }
              }}
              className="w-full px-3 py-2 text-sm font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500"
            >
              {[...new Set([...areaGroups.map(g => g.name), editTableForm.floor_name].filter(Boolean))].map(n => (
                <option key={n} value={n}>{n}</option>
              ))}
              <option value="__new__">+ New area…</option>
            </select>
            {editFloorCustom && (
              <div className="mt-2">
                <Input
                  placeholder="New area name"
                  value={editTableForm.floor_name}
                  onChange={e => setEditTableForm(f => ({ ...f, floor_name: e.target.value }))}
                />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">Capacity</label>
            <div className="flex gap-2">
              {['2','4','6','8','10'].map(cap => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => setEditTableForm(f => ({ ...f, capacity: cap }))}
                  className={`flex-1 py-1.5 rounded-lg border text-[13px] font-bold transition-colors ${
                    editTableForm.capacity === cap
                      ? 'bg-amber-500 border-amber-500 text-white'
                      : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300'
                  }`}
                >{cap}</button>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Context Menu */}
      {contextMenu && (
        <div
          onClick={() => setContextMenu(null)}
          onWheel={() => setContextMenu(null)}
          className="fixed inset-0 z-[9999]"
        >
          <ClampedMenu
            x={contextMenu.x} y={contextMenu.y}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-lg shadow-xl min-w-[170px] overflow-hidden border border-gray-200"
          >
            <div
              onClick={async () => {
                setContextMenu(null)
                setEditingTable(contextMenu.table)
                setEditTableForm({
                  table_number: contextMenu.table.table_number,
                  floor_name: contextMenu.table.floor_name || 'Ground Floor',
                  capacity: String(contextMenu.table.capacity || 4),
                })
                setEditFloorCustom(false)
                setShowEditTableModal(true)
              }}
              className="px-4 py-2.5 text-[13px] text-gray-900 cursor-pointer flex items-center gap-2 hover:bg-gray-100 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5 text-gray-500" /> Edit Table
            </div>
            {(user?.role === 'owner' || user?.role === 'manager') && (
              <div
                onClick={() => {
                  openWaiterModal(contextMenu.table)
                  setContextMenu(null)
                }}
                className="px-4 py-2.5 text-[13px] text-blue-600 cursor-pointer flex items-center gap-2 hover:bg-blue-50 transition-colors border-t border-gray-200"
              >
                <Users className="w-3.5 h-3.5" /> Assign Waiter
              </div>
            )}
            {/* Shift works on any table that has anything — order, bill, or
                even just an unsent cart. Truly empty tables have nothing to move. */}
            {!contextMenu.table.merged_into && (contextMenu.table.order_status || contextMenu.table.status === 'occupied' || contextMenu.table.status === 'billing' || tableHasCart(contextMenu.table.id)) && (
              <div
                onClick={() => {
                  setTransferSource(contextMenu.table)
                  setContextMenu(null)
                }}
                className="px-4 py-2.5 text-[13px] text-blue-700 cursor-pointer flex items-center gap-2 hover:bg-blue-50 transition-colors border-t border-gray-200"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Shift to Table
              </div>
            )}
            {!contextMenu.table.merged_into && (contextMenu.table.status === 'occupied' || contextMenu.table.status === 'billing' || contextMenu.table.order_status) && (
              <div
                onClick={() => {
                  const t = contextMenu.table
                  setContextMenu(null)
                  // Every bill owns its cart slot now — a new bill never
                  // discards the other bills' unsent items.
                  navigate(`/pos/table/${t.id}`, { state: { newOrder: true } })
                  toast.info(`New bill on ${t.table_number} — existing bill kept separate`)
                }}
                className="px-4 py-2.5 text-[13px] text-violet-700 cursor-pointer flex items-center gap-2 hover:bg-violet-50 transition-colors border-t border-gray-200"
              >
                <Plus className="w-3.5 h-3.5" /> New Bill (2nd party)
              </div>
            )}
            {/* Merge on ANY table — a family spread over several tables
                (some may be empty seating) gets ONE combined bill. The
                picker lists every table; billed members void + re-bill. */}
            {!contextMenu.table.merged_into && (
              <div
                onClick={() => {
                  setMergeSource(contextMenu.table)
                  setMergeChecked({ [contextMenu.table.id]: true })
                  setMergeHostId(contextMenu.table.id)
                  setContextMenu(null)
                }}
                className="px-4 py-2.5 text-[13px] text-emerald-700 cursor-pointer flex items-center gap-2 hover:bg-emerald-50 transition-colors border-t border-gray-200"
              >
                <Merge className="w-3.5 h-3.5" /> Merge Tables
              </div>
            )}
            {(contextMenu.table.merged_into || (contextMenu.table.merged_members || []).length > 0) && (
              <div
                onClick={() => {
                  const t = contextMenu.table
                  setContextMenu(null)
                  handleUnmerge(t)
                }}
                className="px-4 py-2.5 text-[13px] text-amber-700 cursor-pointer flex items-center gap-2 hover:bg-amber-50 transition-colors border-t border-gray-200"
              >
                <Merge className="w-3.5 h-3.5 rotate-180" />
                {contextMenu.table.merged_into
                  ? `Unmerge from ${contextMenu.table.host_table_number || 'host'}`
                  : `Unmerge (${(contextMenu.table.merged_members || []).map(m => m.table_number).join(', ')})`}
              </div>
            )}
            <div
              onClick={() => {
                if (contextMenu.table.status !== 'available') {
                  toast.error('Cannot delete occupied table')
                  setContextMenu(null)
                  return
                }
                setConfirmDeleteTable(contextMenu.table)
                setContextMenu(null)
              }}
              className="px-4 py-2.5 text-[13px] text-red-600 cursor-pointer flex items-center gap-2 hover:bg-red-50 transition-colors border-t border-gray-200"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Table
            </div>
            <div
              onClick={() => {
                if (contextMenu.table.status === 'available') {
                  toast.error('Table is already available')
                  setContextMenu(null)
                  return
                }
                setConfirmResetTable(contextMenu.table)
                setContextMenu(null)
              }}
              className="px-4 py-2.5 text-[13px] text-red-600 cursor-pointer flex items-center gap-2 hover:bg-red-50 transition-colors border-t border-gray-200"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Force Reset
            </div>
          </ClampedMenu>
        </div>
      )}

      {/* Transfer Table picker */}
      <Modal
        isOpen={!!transferSource}
        onClose={() => setTransferSource(null)}
        title={`Transfer ${transferSource?.table_number || ''}`}
        size="sm"
        footer={<Button variant="secondary" className="w-full" onClick={() => setTransferSource(null)}>Cancel</Button>}
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">Move this order to an available table</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[300px] overflow-y-auto">
          {tables.filter(t => t.status === 'available' && t.id !== transferSource?.id).map(t => (
            <button
              key={t.id}
              onClick={() => handleTransferTable(t)}
              className="py-3.5 px-2 rounded-xl border border-gray-200 bg-gray-50 text-sm font-bold text-gray-900 hover:bg-blue-50 hover:border-blue-500 transition-colors"
            >
              {t.table_number}
            </button>
          ))}
          {tables.filter(t => t.status === 'available' && t.id !== transferSource?.id).length === 0 && (
            <div className="col-span-3 text-center text-gray-400 text-[13px] py-5">
              No available tables
            </div>
          )}
        </div>
      </Modal>

      {/* Merge picker — ONE modal, ONE click. Check every table to combine
          (any status — free tables can be members or the host), pick the
          host below, hit Merge. Billed members get a live warning here. */}
      <Modal
        isOpen={!!mergeSource}
        onClose={closeMergePicker}
        title="Merge Tables"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeMergePicker}>Cancel</Button>
            <Button
              onClick={handleMergeTables}
              disabled={tables.filter(t => mergeChecked[t.id]).length < 2 || !mergeChecked[mergeHostId] || merging}
            >
              {(() => {
                const mems = tables.filter(t => mergeChecked[t.id])
                const host = tables.find(t => t.id === mergeHostId)
                if (merging) return 'Merging…'
                return mems.length >= 2 && host
                  ? `Merge ${mems.map(m => m.table_number).join('+')} → ${host.table_number}`
                  : 'Merge Tables'
              })()}
            </Button>
          </>
        }
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">
          Check every table in the party — orders, bills and unsent items combine into one bill on the host table. All checked tables stay busy together until that bill is settled.
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[260px] overflow-y-auto">
          {tables.filter(t => t.status !== 'reserved' && !t.merged_into).map(t => {
            const billed = t.status === 'billing' || t.order_status === 'billed'
            const cartItems = allTableCartLines(t.id)
            const cartTotal = cartItems.reduce((a, i) => a + (i.quantity || 0) * (i.unit_price || 0), 0)
            const hasOrder = billed || !!t.order_status || t.status === 'occupied'
            const cartOnly = !hasOrder && cartItems.length > 0
            const hasContent = hasOrder || cartItems.length > 0
            const checked = !!mergeChecked[t.id]
            return (
              <button
                key={t.id}
                onClick={() => toggleMergeMember(t.id)}
                className={`py-2.5 px-2 rounded-xl border-2 transition-colors flex flex-col items-center gap-0.5 relative ${checked
                  ? billed ? 'border-emerald-600 bg-yellow-500' : 'border-emerald-600 bg-emerald-50'
                  : billed ? 'border-yellow-700 bg-yellow-500/60 hover:bg-yellow-400'
                  : hasContent ? 'border-gray-300 bg-gray-100 hover:bg-blue-50 hover:border-blue-400'
                  : 'border-dashed border-gray-300 bg-gray-50 hover:bg-blue-50 hover:border-blue-300'
                  }`}
              >
                <span className={`absolute top-1 left-1.5 w-3.5 h-3.5 rounded border-2 flex items-center justify-center text-[10px] font-black leading-none ${checked ? 'border-emerald-700 bg-emerald-600 text-white' : billed ? 'border-white/70 text-transparent' : 'border-gray-400 text-transparent'}`}>✓</span>
                <span className={`text-sm font-extrabold ${billed ? 'text-white' : 'text-gray-900'}`}>{t.table_number}</span>
                <span className={`text-[11px] font-bold ${billed ? 'text-white/90' : 'text-gray-400'}`}>{hasContent ? fmtPrice(t.current_bill || cartTotal || 0, currency) : '—'}</span>
                <span className={`text-[9px] font-extrabold rounded px-1.5 py-px ${billed ? 'text-yellow-900 bg-white/85' : hasContent ? 'text-blue-700 bg-blue-100' : 'text-gray-500 bg-gray-200'}`}>{billed ? 'BILL' : cartOnly ? 'CART' : hasContent ? 'ORDER' : 'FREE'}</span>
              </button>
            )
          })}
          {tables.filter(t => t.status !== 'reserved').length === 0 && (
            <div className="col-span-3 text-center text-gray-400 text-[13px] py-5">
              No tables to merge
            </div>
          )}
        </div>
        {tables.filter(t => mergeChecked[t.id]).some(m => m.status === 'billing' || m.order_status === 'billed') && (
          <div className="mt-3 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
            Bills on checked tables will be voided and re-generated as ONE combined bill.
          </div>
        )}
        <div className="mt-3">
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Combine into table</label>
          <select
            value={mergeHostId || ''}
            onChange={e => setMergeHostId(Number(e.target.value))}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-semibold text-gray-900 focus:border-emerald-500 outline-none bg-white"
          >
            {tables.filter(t => mergeChecked[t.id]).map(t => (
              <option key={t.id} value={t.id}>{t.table_number}{t.floor_name ? ` · ${t.floor_name}` : ''}</option>
            ))}
          </select>
        </div>
      </Modal>

      {/* Confirm: Delete Table — destructive, owner PIN */}
      <PinConfirmModal
        isOpen={!!confirmDeleteTable}
        onClose={() => { setConfirmDeleteTable(null); setDelPinErr('') }}
        onSubmit={handleDeleteTable}
        busy={deletingTable}
        error={delPinErr}
        title={`Delete ${confirmDeleteTable?.table_number}?`}
        message="This action cannot be undone. Owner PIN required."
        confirmLabel="Delete Table"
      />

      {/* Owner PIN — merge voids every member bill */}
      <PinConfirmModal
        isOpen={mergePinPending}
        onClose={() => { setMergePinPending(false); setMergePinErr('') }}
        onSubmit={(p) => handleMergeTables(p)}
        busy={merging}
        error={mergePinErr}
        title="Merge tables with bills?"
        message="Merging voids every open bill on these tables — each void is logged with your PIN — then creates one combined bill on the host."
        confirmLabel="Void Bills & Merge"
      />

      {/* Confirm: Force Reset Table */}
      <ConfirmDialog
        isOpen={!!confirmResetTable}
        onClose={() => setConfirmResetTable(null)}
        onConfirm={handleResetTable}
        title={`Force Reset ${confirmResetTable?.table_number}?`}
        message={confirmResetTable?.order_carried
          ? "This will cancel all active orders — including a tab carried over from a previous shift. Its items and poured stock will be released, not billed."
          : "This will cancel all active orders for this table. Unpaid bills are voided; paid bills need the owner PIN."}
        confirmLabel="Force Reset"
        confirmVariant="danger"
        loading={resettingTable}
      />

      {/* Owner PIN — only when the table's bill has recorded payments */}
      <Modal
        isOpen={!!resetPinTable}
        onClose={() => { setResetPinTable(null); setResetPin(''); setResetPinErr('') }}
        title={`Owner PIN — ${resetPinTable?.table_number}`}
        size="sm"
      >
        <p className="text-sm text-gray-600 mb-3">
          This table has a <span className="font-semibold">paid bill</span>. Resetting
          refunds the payment and voids the bill in the audit trail — owner PIN required.
        </p>
        {resetPinErr && <p className="text-xs text-rose-600 font-medium mb-2">{resetPinErr}</p>}
        <input
          autoFocus
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={resetPin}
          onChange={(e) => setResetPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          onKeyDown={(e) => { if (e.key === 'Enter' && resetPin.length === 4) handleResetTable(resetPinTable, resetPin) }}
          className="w-full text-center text-2xl tracking-[0.5em] border-2 border-gray-300 rounded-lg py-2 mb-4 focus:border-rose-400 focus:outline-none"
          placeholder="••••"
        />
        <Button
          variant="danger"
          className="w-full"
          disabled={resetPin.length !== 4 || resettingTable}
          onClick={() => handleResetTable(resetPinTable, resetPin)}
        >
          {resettingTable ? 'Resetting…' : 'Refund Bill & Reset Table'}
        </Button>
      </Modal>

      {/* Waiter Assignment Modal */}
      <Modal
        isOpen={showWaiterModal}
        onClose={() => setShowWaiterModal(false)}
        title={`Assign Waiter — ${waiterModalTable?.table_number || ''}`}
        size="sm"
        footer={<Button variant="secondary" className="w-full" onClick={() => setShowWaiterModal(false)}>Cancel</Button>}
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">Select a waiter to assign to this table</div>
        <div className="space-y-2 max-h-[300px] overflow-y-auto">
          <button
            onClick={() => handleAssignWaiter(null)}
            className="w-full py-2.5 px-3 rounded-lg border border-gray-200 bg-gray-50 text-sm font-semibold text-gray-700 hover:bg-gray-100 transition-colors flex items-center gap-2"
          >
            <span className="w-6 h-6 rounded-full bg-gray-200 flex items-center justify-center text-xs font-bold text-gray-500">—</span>
            Clear Waiter
          </button>
          {waiters.length === 0 ? (
            <div className="text-center text-gray-400 text-[13px] py-4">
              No active waiters available
            </div>
          ) : (
            waiters.map(w => (
              <button
                key={w.id}
                onClick={() => handleAssignWaiter(w.id)}
                className={`w-full py-2.5 px-3 rounded-lg border transition-colors flex items-center gap-2 ${
                  waiterModalTable?.current_waiter_id === w.id
                    ? 'border-blue-500 bg-blue-50 text-blue-900'
                    : 'border-gray-200 bg-white text-gray-700 hover:bg-blue-50 hover:border-blue-300'
                }`}
              >
                <span className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center text-xs font-bold text-blue-700">
                  {w.name.charAt(0).toUpperCase()}
                </span>
                <span className="font-semibold">{w.name}</span>
                {waiterModalTable?.current_waiter_id === w.id && (
                  <span className="ml-auto text-xs font-bold text-blue-600">Assigned</span>
                )}
              </button>
            ))
          )}
        </div>
      </Modal>

      {/* Manage Areas — left: areas (drag to reorder, rename inline, remove),
          right: the selected area's tables in drag order. Same draft the save
          flow always wrote to — handleSaveAreas is unchanged. */}
      <Modal
        isOpen={showAreaManager}
        onClose={() => setShowAreaManager(false)}
        title="Manage Areas"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAreaManager(false)}>Cancel</Button>
            <Button onClick={handleSaveAreas} disabled={savingAreas}>{savingAreas ? 'Saving…' : 'Save'}</Button>
          </>
        }
      >
        <p className="text-xs text-gray-500 mb-3 -mt-1 flex items-center gap-1">
          Drag <GripVertical className="w-3.5 h-3.5 inline text-gray-400" /> to reorder ·
          pick an area to arrange its tables · an empty area stays until you remove it
        </p>
        <div className="grid grid-cols-[1fr_1.15fr] gap-4">
          {/* Areas list */}
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">Areas</div>
            <div className="space-y-1.5 max-h-[5] overflow-y-auto pr-1">
              {areaDraft.map((a, i) => {
                const isSel = i === selAreaIdx
                return (
                  <div
                    key={i}
                    onDragEnter={areaDrag.enter(i)}
                    onDragOver={e => e.preventDefault()}
                    onDragEnd={areaDrag.end}
                    onClick={() => setSelAreaIdx(i)}
                    className={`flex items-center gap-1.5 rounded-lg border px-1.5 py-1 cursor-pointer transition-colors ${
                      areaDrag.dragIdx === i ? 'opacity-40' : ''
                    } ${isSel ? 'border-amber-400 bg-amber-50/60' : 'border-gray-200 hover:border-amber-300'}`}
                  >
                    <GripHandle {...areaDrag.grip(i)} />
                    <input
                      value={a.name}
                      placeholder={a.isNew ? 'New area name…' : ''}
                      onChange={e => renameAreaDraft(i, e.target.value)}
                      onClick={e => e.stopPropagation()}
                      className="flex-1 min-w-0 px-1.5 py-1 text-sm font-semibold text-gray-800 bg-transparent border border-transparent rounded-md outline-none focus:border-amber-400 focus:bg-white"
                    />
                    <span className="text-xs font-bold text-gray-400 flex-shrink-0 px-1 tabular-nums">
                      {a.isNew ? 'new' : a.count}
                    </span>
                    <button
                      onClick={(e) => { e.stopPropagation(); removeAreaDraft(i) }}
                      disabled={a.count > 0}
                      title={a.count > 0 ? 'Area has tables — move them to another area first' : 'Remove this area'}
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-25 transition-colors flex-shrink-0"
                    ><Trash2 className="w-4 h-4" /></button>
                  </div>
                )
              })}
              {areaDraft.length === 0 && (
                <div className="text-center text-gray-400 text-sm py-4">No areas yet — add one below</div>
              )}
            </div>
            <button
              type="button"
              onClick={addAreaDraft}
              className="w-full mt-1.5 px-3 py-2 border border-dashed border-amber-300 text-amber-700 text-xs font-bold rounded-lg hover:bg-amber-50 transition-colors flex items-center justify-center gap-1.5"
            ><Plus className="w-4 h-4" /> Add area</button>
          </div>

          {/* Tables of the selected area — drag to set the grid's order */}
          <div className="min-w-0 border-l border-gray-100 pl-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5 truncate">
              Tables{selArea?.name ? ` — ${selArea.name}` : ''}
            </div>
            {selArea?.tables?.length ? (
              <div className="space-y-1.5 max-h-[5] overflow-y-auto pr-1">
                {selArea.tables.map((tb, ti) => (
                  <div
                    key={tb.id}
                    onDragEnter={tblDrag.enter(ti)}
                    onDragOver={e => e.preventDefault()}
                    onDragEnd={tblDrag.end}
                    className={`flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-1.5 py-1 ${
                      tblDrag.dragIdx === ti ? 'opacity-40' : ''
                    }`}
                  >
                    <GripHandle {...tblDrag.grip(ti)} />
                    <span className="flex-1 px-1.5 py-1 text-sm font-semibold text-gray-700">{tb.table_number}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-gray-400 text-xs px-1 py-4 leading-relaxed">
                {areaDraft.length
                  ? 'Select an area with tables to set their order in the grid.'
                  : 'No tables to arrange.'}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* ============ PAY FROM TABLE — collect without opening POS ============ */}
      <Modal isOpen={!!payTable} onClose={closePay} size="md" onEnter={payDone ? undefined : doPay}
        title={payTable ? `${payTable.table_number} — ${t('pos.payTitle')}` : ''}
        footer={payDone ? (
          <div className="flex items-center justify-between w-full">
            <Button variant="secondary" onClick={closePay}>{t('common.cancel')}</Button>
            <Button icon={Printer} onClick={printPaidBill}>{t('pos.printBillBtn')}</Button>
          </div>
        ) : payBill ? (<>
          <Button variant="secondary" onClick={closePay}>{t('common.cancel')}</Button>
          <Button onClick={doPay} loading={payBusy}
            disabled={payBusy || (payMethod === 'khata' ? !payKhataName.trim() : !(Number(payAmount) > 0))}>
            {t('pos.collectWord')}{payMethod !== 'khata' && Number(payAmount) > 0 ? ` ${fmtPrice(Number(payAmount), currency)}` : ''}
          </Button>
        </>) : (
          <Button variant="secondary" onClick={closePay}>{t('common.cancel')}</Button>
        )}>
        {payDone ? (
          <div className="text-center py-4">
            <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-3">
              <CheckCircle2 className="w-8 h-8 text-emerald-600" />
            </div>
            <div className="text-lg font-extrabold text-emerald-700">{t('pos.collectedWord')} {fmtPrice(payDone.amount, currency)}</div>
            <div className="text-xs font-bold text-gray-400 uppercase mt-1">{payDone.method}</div>
          </div>
        ) : !payBills ? (
          <div className="py-8 text-center text-sm font-semibold text-gray-400">…</div>
        ) : payBills.length === 0 ? (
          <div className="py-8 text-center text-sm font-semibold text-gray-400">{t('pos.noBillHere')}</div>
        ) : !payBill ? (
          <div className="space-y-1.5">
            <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-2">{t('pos.chooseBill')}</div>
            {payBills.map(b => (
              <button key={b.bill_id} onClick={() => pickPayBill(b)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border-2 border-gray-200 hover:border-emerald-400 hover:bg-emerald-50/40 transition-colors text-left">
                <span className="font-extrabold text-gray-800">{b.bill_number}</span>
                {b.customer_name && <span className="text-xs text-gray-500 truncate">{b.customer_name}</span>}
                <span className="flex-1" />
                {b.paid_amount > 0 && <span className="text-[11px] font-bold text-amber-600">{fmtPrice(b.paid_amount, currency)} {t('pos.paidWord')}</span>}
                <span className="text-sm font-extrabold text-gray-900 tabular-nums">{fmtPrice(b.remaining, currency)}</span>
              </button>))}
          </div>
        ) : (
          <div className="space-y-3">
            {payBills.length > 1 && (
              <button onClick={() => setPayBill(null)} className="text-[11px] font-extrabold text-sky-600 hover:underline">‹ {t('pos.allBills')}</button>
            )}
            <div className="flex items-center justify-between rounded-xl bg-gray-50 border border-gray-200 px-3 py-2.5">
              <div>
                <div className="font-extrabold text-gray-800">{payBill.bill_number}</div>
                {payBill.customer_name && <div className="text-[11px] text-gray-500">{payBill.customer_name}</div>}
              </div>
              <div className="text-right">
                <div className="text-lg font-extrabold text-gray-900 tabular-nums">{fmtPrice(payBill.remaining, currency)}</div>
                {payBill.paid_amount > 0 && (
                  <div className="text-[11px] font-bold text-amber-600">{fmtPrice(payBill.paid_amount, currency)} {t('pos.paidWord')} · {fmtPrice(payBill.remaining, currency)} {t('pos.leftWord')}</div>
                )}
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[['cash', 'exp.m_cash'], ['upi', 'exp.m_upi'], ['card', 'exp.m_card'], ['khata', 'pos.khataLbl']].map(([v, k]) => (
                <button key={v} type="button" onClick={() => pickPayMethod(v)}
                  className={`py-2 rounded-lg text-[11px] font-extrabold uppercase border transition-colors ${
                    payMethod === v ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-500 border-gray-200 hover:border-emerald-300'}`}>
                  {t(k)}
                </button>))}
            </div>
            {payMethod === 'khata' ? (
              <div className="relative space-y-1.5">
                <Input label={t('pos.khataCust')} value={payKhataName}
                  onChange={e => searchPayKhata(e.target.value)}
                  error={payKhataErr ? t('pos.enterCustName') : undefined} autoFocus />
                {payKhataName.trim().length >= 2 && !payKhataId && (
                  <div className="absolute z-10 left-0 right-0 mt-1 rounded-lg border border-gray-200 bg-white shadow-lg max-h-36 overflow-y-auto">
                    {payKhataResults.map(c => (
                      <button key={c.id} type="button"
                        onClick={() => { setPayKhataName(c.name); setPayKhataId(c.id); setPayKhataResults([]); setPayKhataErr(false) }}
                        className="w-full text-left px-3 py-2 text-xs font-bold text-gray-700 hover:bg-emerald-50">
                        {c.name}{c.phone ? ` · ${c.phone}` : ''}
                      </button>))}
                    {/* Typed name isn't saved — offer to create it so the
                        khata ledger groups by this person. */}
                    {!payKhataResults.some(c => c.name.trim().toLowerCase() === payKhataName.trim().toLowerCase()) && (
                      <button type="button" onClick={createPayKhataCustomer}
                        className="w-full text-left px-3 py-2 text-xs font-bold text-emerald-700 bg-emerald-50/60 border-t border-gray-100 hover:bg-emerald-50">
                        + Save “{payKhataName.trim()}” as new customer
                      </button>
                    )}
                  </div>)}
                {/* One-tap regulars — or type a fresh name for a new khata */}
                {payKhataResults.length === 0 && !payKhataName && payKhataAll.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {payKhataAll.slice(0, 8).map(c => (
                      <button key={c.id} type="button"
                        onClick={() => { setPayKhataName(c.name); setPayKhataId(c.id); setPayKhataErr(false) }}
                        className="px-2 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold text-emerald-700 hover:bg-emerald-100 transition-colors">
                        {c.name}
                      </button>))}
                  </div>)}
                <div className="text-[10px] font-semibold text-gray-400">{t('pos.khataPick')}</div>
              </div>
            ) : (
              <>
                <Input label={t('pos.amountWord')} type="number" min="0" step="0.01" value={payAmount}
                  onChange={e => setPayAmount(e.target.value)} autoFocus />
                {payMethod === 'upi' && <SplitUpiQr billId={payBill.bill_id} amount={Number(payAmount) || 0} currency={currency} />}
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Shift History Modal */}
      <ShiftHistoryModal
        isOpen={showShiftHistory}
        onClose={() => setShowShiftHistory(false)}
        shiftHistory={shiftHistory}
        loading={shiftHistoryLoading}
      />
    </div>
  )
}
