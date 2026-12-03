import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Plus, RefreshCw, Grid3X3, List, History, Search, Pencil, ArrowLeftRight, Trash2, RotateCcw, AlertTriangle, ArrowUp, ArrowDown, LayoutGrid, Merge, GripVertical } from 'lucide-react'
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
import { ShiftHistoryModal } from '../components/pos/ShiftHistoryModal'
import { fmtPrice } from '../components/pos/posUtils'
import { ClampedMenu } from '../components/ClampedMenu'
import {
  _cartsByTable, _cartStartTime, _sentQtyByCart,
  getActiveCartTables, setActiveCartTables as setActiveCartTablesRegistry,
  orderCartKey, tableIdOfKey, allTableCartLines, tableHasCart,
  deleteTableCarts, moveTableCarts,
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
  const showBar = useSettingsStore(s => s.businessMode() !== 'restaurant')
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
  const [deletingTable, setDeletingTable] = useState(false)
  const [delPinErr, setDelPinErr] = useState('')
  const [resettingTable, setResettingTable] = useState(false)

  // Area (floor) management — rename + reorder. Order persists in settings
  // key 'floor_order' as a JSON array of floor names.
  const [floorOrder, setFloorOrder] = useState([])
  const [floorsReady, setFloorsReady] = useState(false) // gates group chips until floor_order resolves
  // Per-area table sequence — settings key 'table_order' = { floorName: [ids] }.
  // Tables absent from the list fall back to naturalTableSort (appended last).
  const [tableOrder, setTableOrder] = useState({})
  const [selAreaIdx, setSelAreaIdx] = useState(0) // Area Manager: which area's tables show in the right pane
  const [newFloorCustom, setNewFloorCustom] = useState(false) // Add-table: "+ New area…" selected
  const [editFloorCustom, setEditFloorCustom] = useState(false) // Edit-table: same
  const [showAreaManager, setShowAreaManager] = useState(false)
  const [areaDraft, setAreaDraft] = useState([]) // [{name, tables}] editable copy
  const [savingAreas, setSavingAreas] = useState(false)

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

  // Initial load
  useEffect(() => {
    const init = async () => {
      await Promise.all([loadTables(), loadTodayStats(), loadLowCounterCount(), loadQuickOrders(), loadFloorOrder()])
      setLoading(false)
    }
    init()
  }, [loadTables, loadTodayStats, loadLowCounterCount, loadQuickOrders])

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
    if (!r?.success) { toast.error(r?.error || t('tables.unmergeFailed')); return }
    toast.success(table.merged_into
      ? `${table.table_number} ${t('tables.releasedFrom')} ${table.host_table_number || t('tables.mergeWord')}`
      : `${t('tables.mergeOn')} ${table.table_number} ${t('tables.dissolved')} ${table.table_number}`)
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
      toast.error(t('tables.enterTableNo'))
      return
    }
    const r = await window.api.tables.add({
      table_number: newTableForm.table_number.trim(),
      capacity: parseInt(newTableForm.capacity) || 4,
      floor_name: newTableForm.floor_name.trim() || 'Ground Floor',
    })
    if (r.success) {
      toast.success(t('tables.tableAddedShort'))
      setShowAddTableModal(false)
      await loadTables()
    } else {
      toast.error(r.error || t('tables.addFailed'))
    }
  }

  const handleSaveEditTable = async () => {
    if (!editTableForm.table_number.trim()) {
      toast.error(t('tables.enterTableNo'))
      return
    }
    const r = await window.api.tables.update(editingTable.id, {
      table_number: editTableForm.table_number.trim(),
      floor_name: editTableForm.floor_name.trim() || 'Ground Floor',
      capacity: parseInt(editTableForm.capacity) || 4,
    })
    if (r.success) {
      toast.success(t('tables.tableUpdated'))
      setShowEditTableModal(false)
      await loadTables()
    } else {
      toast.error(r.error || t('tables.updateFailed'))
    }
  }

  const handleDeleteTable = async (pin) => {
    if (!confirmDeleteTable) return
    setDeletingTable(true)
    const r = await window.api.tables.delete(confirmDeleteTable.id, pin)
    setDeletingTable(false)
    if (!r?.success) { setDelPinErr(r?.error || t('recipes.delFailed')); return }
    setDelPinErr('')
    setConfirmDeleteTable(null)
    if (r.success) {
      toast.success(t('tables.tableDeleted'))
      await loadTables()
    } else {
      toast.error(r.error || t('recipes.delFailed'))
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
      toast.success(`${t('tables.tableReset')} ${r.cancelledOrders} ${t('tables.ordersCancelled')}${r.voidedBills ? `, ${r.voidedBills} ${t('tables.billsVoided')}` : ''}.${r.carried ? ` ${t('tables.carriedTab')}` : ''}`)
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
    toast.error(r?.error || t('tables.resetFailed'))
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
          toast.error(r?.error || t('tables.transferFailed')); return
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
      toast.success(`${t('tables.moved')} ${src.table_number} → ${targetTable.table_number}`)
      await loadTables()
    } catch (e) {
      toast.error(`${t('tables.transferFailed')}: ${e.message}`)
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
  const handleMergeTables = async () => {
    const host = tables.find(t => t.id === mergeHostId)
    const members = tables.filter(t => mergeChecked[t.id])
    if (!host || !mergeChecked[host.id] || members.length < 2 || merging) return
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
          toast.error(`${m.table_number}: ${t('tables.billWord')} ${paid.bill_number} ${t('tables.alreadyHas')} ${currency}${Number(paid.paid_amount).toFixed(0)} ${t('tables.collectedSettle')}`)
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
            if (!tr?.success) { toast.error(tr?.error || t('tables.transferFailed')); return }
            hostOrderId = donor.openOrders[0].id
            hostOrder = donor.openOrders[0]
            donor.openOrders = donor.openOrders.slice(1)
          }
        }
        if (!hostOrderId) {
          // Nobody has a persisted order — carts only. Occupy the host.
          await window.api.tables.setStatus(host.id, 'occupied')
        }
        for (const s of snaps) {
          for (const o of s.openOrders) {
            if (o.id === hostOrderId) continue
            const rows = (o.items || []).map(i => ({
              menu_item_id: i.menu_item_id, name: i.item_name,
              quantity: i.quantity, unit_price: i.unit_price,
            }))
            if (rows.length) {
              const a = await window.api.orders.addItems(hostOrderId, rows)
              if (!a?.success) { toast.error(a?.error || t('tables.mergeFailed')); return }
            }
            const c = await window.api.orders.cancel(o.id)
            if (!c?.success) { toast.error(c?.error || `${t('tables.closeOrderErr')} ${s.table.table_number} ${t('tables.orderWord')}`); return }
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
        if (!grp?.success) { toast.error(grp?.error || t('tables.linkFailed')); return }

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
          if (!cr?.success) { toast.error(cr?.error || t('tables.openMergeFailed')); return }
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
        toast.success(`${t('tables.merged')} ${memberNames} → ${host.table_number}${mergedTotal ? ` · ${fmtPrice(mergedTotal, currency)}` : ''}`)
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
      if (validItems.length === 0) { toast.error(t('tables.nothingToMerge')); return }

      // Payments were preflighted above — every bill here is voidable.
      for (const s of snaps) {
        for (const b of s.bills) {
          const c = await window.api.billing.cancelBill(b.id)
          if (!c?.success) { toast.error(c?.error || `${t('tables.voidBillErr')} ${s.table.table_number} ${t('tables.billWord')}`); return }
        }
      }
      // Items already captured — close leftover orders so the merged bill is
      // the ONLY active thing on the host.
      for (const s of snaps) {
        for (const o of s.openOrders) {
          const c = await window.api.orders.cancel(o.id)
          if (!c?.success) { toast.error(c?.error || `${t('tables.closeOrderErr')} ${s.table.table_number} ${t('tables.orderWord')}`); return }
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
        idempotency_key: crypto.randomUUID(),
      }, false)
      if (!billRes?.success) { toast.error(billRes?.error || t('tables.mergedBillFailed')); return }

      // Link members to the host — they stay busy and share the merged bill.
      const grpB = await window.api.tables.mergeGroup(host.id, members.filter(m => m.id !== host.id).map(m => m.id))
      if (!grpB?.success) { toast.error(grpB?.error || t('tables.linkFailed')); return }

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
      toast.success(`${t('tables.merged')} ${memberNames} → ${host.table_number} · ${t('tables.billWordCap')} ${billRes.billNumber} · ${fmtPrice(mGrand, currency)}`)
      await loadTables()
      navigate(`/pos/table/${host.id}`)
    } catch (e) {
      toast.error(`${t('tables.mergeFailed')}: ${e.message}`)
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
  // re-sorting differently every time the floor set changes. Append unseen
  // floors once so every area keeps a stable position forever.
  useEffect(() => {
    if (!floorsReady) return
    const missing = areaGroups.map(g => g.name).filter(n => !floorOrder.includes(n))
    if (!missing.length) return
    const next = [...floorOrder, ...missing]
    setFloorOrder(next)
    window.api.settings.set('floor_order', JSON.stringify(next)).catch(() => {})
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
    if (names.some(n => !n)) { toast.error(t('tables.areaNameEmpty')); return }
    if (new Set(names).size !== names.length) { toast.error(t('tables.dupAreaNames')); return }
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
        toast.warning(`${t('tables.layoutPersistWarn')}: ${foRes?.error || toRes?.error || t('recipes.saveFailed')}`)
      }
      setTableOrder(orderObj)
      // Tables reload BEFORE the order state changes — otherwise the
      // self-heal effect fires with a renamed-away name still in the groups
      // and re-appends it to floor_order (the "reorder reverts" bug).
      await loadTables()
      setFloorOrder(finalNames)
      setShowAreaManager(false)
      if (failed.length) toast.warning(`${t('tables.renameSkipped')}: ${failed.join(', ')}`)
      toast.success(t('tables.areasUpdated'))
    } catch (e) {
      toast.error(`${t('recipes.saveFailed')}: ${e.message}`)
    }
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
            {shiftsOn && <Button variant="secondary" size="sm" icon={History} onClick={openShiftHistory} title={t('tables.shiftHistoryTip')} />}
          </>
        }
      />

      {/* Main content — full-width table area */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 flex flex-col bg-white border-r border-gray-200">
          {/* Summary stats */}
          <div className="p-3 border-b border-gray-100 bg-gray-50 text-[11px]">
            <div className="font-bold text-gray-900 tabular-nums">{t('common.today')} {fmtPrice(todayStats.total_amount, currency)} · {todayStats.bill_count} {t('tables.billsWord')}</div>
            <div className="text-gray-600 mt-1 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-gray-300 inline-block" /> {tableStats.available} {t('tables.freeWord')} ·
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> {tableStats.occupied} {t('tables.busyWord')} ·
              <span className="w-2 h-2 rounded-full bg-red-500 inline-block" /> {tableStats.billing} {t('tables.billWord')}
            </div>
            {showBar && lowCounterCount > 0 && (
              <div
                onClick={() => navigate('/bar-stock')}
                className="mt-1.5 px-2 py-1.5 bg-red-100 border border-red-600 rounded-lg cursor-pointer flex items-center gap-1.5 hover:bg-red-200/70 transition-colors"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-red-700 flex-shrink-0" />
                <span className="text-[11px] font-bold text-red-900">
                  {lowCounterCount} {t('tables.itemsWord')} {t('tables.counterEmpty')}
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
                {t('common.all')}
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
                  placeholder={t('tables.searchPh')}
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
                title={t('tables.areasTip')}
                className="px-2.5 py-1.5 bg-white border border-gray-200 text-gray-600 text-[11px] font-bold rounded-lg flex items-center gap-1 hover:border-amber-300 hover:text-amber-700 transition-colors flex-shrink-0"
              >
                <LayoutGrid className="w-3.5 h-3.5" /> {t('tables.areasBtn')}
              </button>
              <div className="flex border border-gray-200 rounded-lg overflow-hidden flex-shrink-0">
                <button
                  onClick={() => handleViewMode('tiles')}
                  title={t('tables.tilesTip')}
                  className={`px-2 py-1.5 transition-colors ${viewMode === 'tiles' ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => handleViewMode('list')}
                  title={t('tables.listTip')}
                  className={`px-2 py-1.5 transition-colors ${viewMode === 'list' ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                >
                  <List className="w-3.5 h-3.5" />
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
            hoveredTable={hoveredTable}
            flashTable={flashTable}
            onSelectTable={handleSelectTable}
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
        title={t('tables.addTableTitle')}
        size="sm"
        onEnter={handleSaveNewTable}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAddTableModal(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleSaveNewTable}>{t('tables.addTable')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label={`${t('tables.tableNumber')} *`}
            placeholder="e.g. T-11"
            value={newTableForm.table_number}
            onChange={e => setNewTableForm(f => ({ ...f, table_number: e.target.value }))}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">{t('tables.areaFloor')}</label>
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
              <option value="__new__">{t('tables.newAreaOpt')}</option>
            </select>
            {newFloorCustom && (
              <div className="mt-2">
                <Input
                  placeholder={t('tables.newAreaPh')}
                  value={newTableForm.floor_name}
                  onChange={e => setNewTableForm(f => ({ ...f, floor_name: e.target.value }))}
                />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">{t('tables.capacitySeats')}</label>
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
        title={`${t('recipes.editTitle')} ${editingTable?.table_number || ''}`}
        size="sm"
        onEnter={handleSaveEditTable}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowEditTableModal(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleSaveEditTable}>{t('common.save')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label={t('tables.tableNumber')}
            value={editTableForm.table_number}
            onChange={e => setEditTableForm(f => ({ ...f, table_number: e.target.value }))}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">{t('tables.areaFloor')}</label>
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
              <option value="__new__">{t('tables.newAreaOpt')}</option>
            </select>
            {editFloorCustom && (
              <div className="mt-2">
                <Input
                  placeholder={t('tables.newAreaPhShort')}
                  value={editTableForm.floor_name}
                  onChange={e => setEditTableForm(f => ({ ...f, floor_name: e.target.value }))}
                />
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">{t('tables.capacity')}</label>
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
              <Pencil className="w-3.5 h-3.5 text-gray-500" /> {t('tables.editTable')}
            </div>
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
                <ArrowLeftRight className="w-3.5 h-3.5" /> {t('tables.ctxShift')}
              </div>
            )}
            {!contextMenu.table.merged_into && (contextMenu.table.status === 'occupied' || contextMenu.table.status === 'billing' || contextMenu.table.order_status) && (
              <div
                onClick={() => {
                  const tb = contextMenu.table
                  setContextMenu(null)
                  // Every bill owns its cart slot now — a new bill never
                  // discards the other bills' unsent items.
                  navigate(`/pos/table/${tb.id}`, { state: { newOrder: true } })
                  toast.info(`${t('tables.newBillOn')} ${tb.table_number} — ${t('tables.keptSeparate')}`)
                }}
                className="px-4 py-2.5 text-[13px] text-violet-700 cursor-pointer flex items-center gap-2 hover:bg-violet-50 transition-colors border-t border-gray-200"
              >
                <Plus className="w-3.5 h-3.5" /> {t('tables.ctxNewBill')}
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
                <Merge className="w-3.5 h-3.5" /> {t('tables.ctxMerge')}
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
                  ? `${t('tables.unmergeFrom')} ${contextMenu.table.host_table_number || t('tables.hostWord')}`
                  : `${t('tables.unmergeLbl')} (${(contextMenu.table.merged_members || []).map(m => m.table_number).join(', ')})`}
              </div>
            )}
            <div
              onClick={() => {
                if (contextMenu.table.status !== 'available') {
                  toast.error(t('tables.occupiedDelErr'))
                  setContextMenu(null)
                  return
                }
                setConfirmDeleteTable(contextMenu.table)
                setContextMenu(null)
              }}
              className="px-4 py-2.5 text-[13px] text-red-600 cursor-pointer flex items-center gap-2 hover:bg-red-50 transition-colors border-t border-gray-200"
            >
              <Trash2 className="w-3.5 h-3.5" /> {t('tables.deleteTable')}
            </div>
            <div
              onClick={() => {
                if (contextMenu.table.status === 'available') {
                  toast.error(t('tables.alreadyAvailErr'))
                  setContextMenu(null)
                  return
                }
                setConfirmResetTable(contextMenu.table)
                setContextMenu(null)
              }}
              className="px-4 py-2.5 text-[13px] text-red-600 cursor-pointer flex items-center gap-2 hover:bg-red-50 transition-colors border-t border-gray-200"
            >
              <RotateCcw className="w-3.5 h-3.5" /> {t('tables.ctxReset')}
            </div>
          </ClampedMenu>
        </div>
      )}

      {/* Transfer Table picker */}
      <Modal
        isOpen={!!transferSource}
        onClose={() => setTransferSource(null)}
        title={`${t('tables.transferTitle')} ${transferSource?.table_number || ''}`}
        size="sm"
        footer={<Button variant="secondary" className="w-full" onClick={() => setTransferSource(null)}>{t('common.cancel')}</Button>}
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">{t('tables.transferDesc')}</div>
        <div className="grid grid-cols-3 gap-2 max-h-[300px] overflow-y-auto">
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
              {t('tables.noAvail')}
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
        title={t('tables.ctxMerge')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeMergePicker}>{t('common.cancel')}</Button>
            <Button
              onClick={handleMergeTables}
              disabled={tables.filter(t => mergeChecked[t.id]).length < 2 || !mergeChecked[mergeHostId] || merging}
            >
              {(() => {
                const mems = tables.filter(t => mergeChecked[t.id])
                const host = tables.find(t => t.id === mergeHostId)
                if (merging) return t('tables.mergingLbl')
                return mems.length >= 2 && host
                  ? `${t('tables.mergeBtn')} ${mems.map(m => m.table_number).join('+')} → ${host.table_number}`
                  : t('tables.ctxMerge')
              })()}
            </Button>
          </>
        }
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">
          {t('tables.mergeDesc')}
        </div>
        <div className="grid grid-cols-3 gap-2 max-h-[260px] overflow-y-auto">
          {tables.filter(tb => tb.status !== 'reserved' && !tb.merged_into).map(tb => {
            const billed = tb.status === 'billing' || tb.order_status === 'billed'
            const cartItems = allTableCartLines(tb.id)
            const cartTotal = cartItems.reduce((a, i) => a + (i.quantity || 0) * (i.unit_price || 0), 0)
            const hasOrder = billed || !!tb.order_status || tb.status === 'occupied'
            const cartOnly = !hasOrder && cartItems.length > 0
            const hasContent = hasOrder || cartItems.length > 0
            const checked = !!mergeChecked[tb.id]
            return (
              <button
                key={tb.id}
                onClick={() => toggleMergeMember(tb.id)}
                className={`py-2.5 px-2 rounded-xl border-2 transition-colors flex flex-col items-center gap-0.5 relative ${checked
                  ? billed ? 'border-emerald-600 bg-yellow-500' : 'border-emerald-600 bg-emerald-50'
                  : billed ? 'border-yellow-700 bg-yellow-500/60 hover:bg-yellow-400'
                  : hasContent ? 'border-gray-300 bg-gray-100 hover:bg-blue-50 hover:border-blue-400'
                  : 'border-dashed border-gray-300 bg-gray-50 hover:bg-blue-50 hover:border-blue-300'
                  }`}
              >
                <span className={`absolute top-1 left-1.5 w-3.5 h-3.5 rounded border-2 flex items-center justify-center text-[10px] font-black leading-none ${checked ? 'border-emerald-700 bg-emerald-600 text-white' : billed ? 'border-white/70 text-transparent' : 'border-gray-400 text-transparent'}`}>✓</span>
                <span className={`text-sm font-extrabold ${billed ? 'text-white' : 'text-gray-900'}`}>{tb.table_number}</span>
                <span className={`text-[11px] font-bold ${billed ? 'text-white/90' : 'text-gray-400'}`}>{hasContent ? fmtPrice(tb.current_bill || cartTotal || 0, currency) : '—'}</span>
                <span className={`text-[9px] font-extrabold rounded px-1.5 py-px ${billed ? 'text-yellow-900 bg-white/85' : hasContent ? 'text-blue-700 bg-blue-100' : 'text-gray-500 bg-gray-200'}`}>{billed ? t('tables.tagBill') : cartOnly ? t('tables.tagCart') : hasContent ? t('tables.tagOrder') : t('tables.tagFree')}</span>
              </button>
            )
          })}
          {tables.filter(t => t.status !== 'reserved').length === 0 && (
            <div className="col-span-3 text-center text-gray-400 text-[13px] py-5">
              {t('tables.noMerge')}
            </div>
          )}
        </div>
        {tables.filter(t => mergeChecked[t.id]).some(m => m.status === 'billing' || m.order_status === 'billed') && (
          <div className="mt-3 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
            {t('tables.mergeWarn')}
          </div>
        )}
        <div className="mt-3">
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">{t('tables.combineInto')}</label>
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
        title={`${t('common.delete')} ${confirmDeleteTable?.table_number}?`}
        message={t('tables.delPinMsg')}
        confirmLabel={t('tables.deleteTable')}
      />

      {/* Confirm: Force Reset Table */}
      <ConfirmDialog
        isOpen={!!confirmResetTable}
        onClose={() => setConfirmResetTable(null)}
        onConfirm={handleResetTable}
        title={`${t('tables.ctxReset')} ${confirmResetTable?.table_number}?`}
        message={confirmResetTable?.order_carried
          ? t('tables.resetMsgCarried')
          : t('tables.resetMsgNormal')}
        confirmLabel={t('tables.ctxReset')}
        confirmVariant="danger"
        loading={resettingTable}
      />

      {/* Owner PIN — only when the table's bill has recorded payments */}
      <Modal
        isOpen={!!resetPinTable}
        onClose={() => { setResetPinTable(null); setResetPin(''); setResetPinErr('') }}
        title={`${t('tables.pinTitle')} ${resetPinTable?.table_number}`}
        size="sm"
      >
        <p className="text-sm text-gray-600 mb-3">
          {t('tables.pinDescA')} <span className="font-semibold">{t('tables.pinDescPaid')}</span>{t('tables.pinDescB')}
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
          {resettingTable ? t('tables.resettingLbl') : t('tables.refundReset')}
        </Button>
      </Modal>

      {/* Manage Areas — left: areas (drag to reorder, rename inline, remove),
          right: the selected area's tables in drag order. Same draft the save
          flow always wrote to — handleSaveAreas is unchanged. */}
      <Modal
        isOpen={showAreaManager}
        onClose={() => setShowAreaManager(false)}
        title={t('tables.areaMgrTitle')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAreaManager(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleSaveAreas} disabled={savingAreas}>{savingAreas ? t('common.saving') : t('common.save')}</Button>
          </>
        }
      >
        <p className="text-xs text-gray-500 mb-3 -mt-1 flex items-center gap-1">
          {t('tables.areaHintA')} <GripVertical className="w-3.5 h-3.5 inline text-gray-400" /> {t('tables.areaHintB')}
        </p>
        <div className="grid grid-cols-[1fr_1.15fr] gap-4">
          {/* Areas list */}
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">{t('tables.areasBtn')}</div>
            <div className="space-y-1.5 max-h-[52vh] overflow-y-auto pr-1">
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
                      placeholder={a.isNew ? t('tables.newAreaDraftPh') : ''}
                      onChange={e => renameAreaDraft(i, e.target.value)}
                      onClick={e => e.stopPropagation()}
                      className="flex-1 min-w-0 px-1.5 py-1 text-sm font-semibold text-gray-800 bg-transparent border border-transparent rounded-md outline-none focus:border-amber-400 focus:bg-white"
                    />
                    <span className="text-xs font-bold text-gray-400 flex-shrink-0 px-1 tabular-nums">
                      {a.isNew ? t('recipes.stNew') : a.count}
                    </span>
                    <button
                      onClick={(e) => { e.stopPropagation(); removeAreaDraft(i) }}
                      disabled={a.count > 0}
                      title={a.count > 0 ? t('tables.areaHasTables') : t('tables.removeArea')}
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-25 transition-colors flex-shrink-0"
                    ><Trash2 className="w-4 h-4" /></button>
                  </div>
                )
              })}
              {areaDraft.length === 0 && (
                <div className="text-center text-gray-400 text-sm py-4">{t('tables.noAreas')}</div>
              )}
            </div>
            <button
              type="button"
              onClick={addAreaDraft}
              className="w-full mt-1.5 px-3 py-2 border border-dashed border-amber-300 text-amber-700 text-xs font-bold rounded-lg hover:bg-amber-50 transition-colors flex items-center justify-center gap-1.5"
            ><Plus className="w-4 h-4" /> {t('tables.addAreaBtn')}</button>
          </div>

          {/* Tables of the selected area — drag to set the grid's order */}
          <div className="min-w-0 border-l border-gray-100 pl-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5 truncate">
              {t('tables.tablesHdr')}{selArea?.name ? ` — ${selArea.name}` : ''}
            </div>
            {selArea?.tables?.length ? (
              <div className="space-y-1.5 max-h-[52vh] overflow-y-auto pr-1">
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
                  ? t('tables.selAreaHint')
                  : t('tables.noTablesArrange')}
              </div>
            )}
          </div>
        </div>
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
