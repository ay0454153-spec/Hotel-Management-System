import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Plus, RefreshCw, Grid3X3, List, History, Search, Pencil, ArrowLeftRight, Trash2, RotateCcw, AlertTriangle, ArrowUp, ArrowDown, LayoutGrid, Merge } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Button } from '../components/shared/Button'
import { Input } from '../components/shared/Input'
import { useSettingsStore } from '../store/settingsStore'
import { useAuthStore } from '../store/authStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { TableGrid } from '../components/pos/TableGrid'
import { ShiftHistoryModal } from '../components/pos/ShiftHistoryModal'
import { fmtPrice } from '../components/pos/posUtils'
import {
  _cartsByTable, _cartStartTime, _sentQtyByCart,
  getActiveCartTables, setActiveCartTables as setActiveCartTablesRegistry,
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
  const [transferSource, setTransferSource] = useState(null)
  const [mergeSource, setMergeSource] = useState(null) // bill-ready table being merged into another
  const [mergeTarget, setMergeTarget] = useState(null) // picked target awaiting confirm
  const [merging, setMerging] = useState(false) // busy-lock while merge runs
  const [confirmNewBill, setConfirmNewBill] = useState(null) // table with unsent cart items
  const [deletingTable, setDeletingTable] = useState(false)
  const [resettingTable, setResettingTable] = useState(false)

  // Area (floor) management — rename + reorder. Order persists in settings
  // key 'floor_order' as a JSON array of floor names.
  const [floorOrder, setFloorOrder] = useState([])
  const [floorsReady, setFloorsReady] = useState(false) // gates group chips until floor_order resolves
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
    } catch { setFloorOrder([]) }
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
    intervalRef.current = setInterval(sync, 15000)
    return () => clearInterval(intervalRef.current)
  }, [loadTables, loadTodayStats, loadLowCounterCount, loadQuickOrders])

  // Refresh on window focus (e.g., returning from PosScreen via OS focus)
  useEffect(() => {
    const handleFocus = () => { loadTables(); loadQuickOrders(); setActiveCartTables(new Set(getActiveCartTables())) }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [loadTables, loadQuickOrders])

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
      if (mergeTarget) { setMergeTarget(null); return }
      if (mergeSource) { setMergeSource(null); return }
      if (confirmNewBill) { setConfirmNewBill(null); return }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [contextMenu, showEditTableModal, showAddTableModal, showShiftHistory, transferSource, mergeSource, mergeTarget, confirmNewBill])

  // Navigation — table/quick-bill selection opens PosScreen
  const handleSelectTable = (table) => {
    navigate(`/pos/table/${table.id}`)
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

  const handleDeleteTable = async () => {
    if (!confirmDeleteTable) return
    setDeletingTable(true)
    const r = await window.api.tables.delete(confirmDeleteTable.id)
    setDeletingTable(false)
    setConfirmDeleteTable(null)
    if (r.success) {
      toast.success('Table deleted')
      await loadTables()
    } else {
      toast.error(r.error || 'Delete failed')
    }
  }

  const handleResetTable = async () => {
    if (!confirmResetTable) return
    setResettingTable(true)
    const r = await window.api.tables.forceReset(confirmResetTable.id)
    setResettingTable(false)
    setConfirmResetTable(null)
    if (r.success) {
      toast.success(`Table reset. ${r.cancelledOrders} order(s) cancelled.`)
      delete cartsByTable.current[confirmResetTable.id]
      delete cartStartTime.current[confirmResetTable.id]
      delete sentQtyByCart.current[confirmResetTable.id]
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(confirmResetTable.id)
        return next
      })
      await loadTables()
    } else {
      toast.error(r.error || 'Reset failed')
    }
  }

  // Move an occupied table's order + cart to a different (available) table
  const handleTransferTable = async (targetTable) => {
    const src = transferSource
    if (!src || !targetTable) return
    if (targetTable.id === src.id) { setTransferSource(null); return }
    try {
      const openOrder = await window.api.orders.getActiveByTable(src.id)
      if (openOrder?.id) {
        const r = await window.api.orders.transfer(openOrder.id, targetTable.id)
        if (!r?.success) { toast.error(r?.error || 'Transfer failed'); return }
      } else {
        // No persisted order — just a local cart. Flip table statuses manually.
        await window.api.tables.setStatus(src.id, 'available')
        await window.api.tables.setStatus(targetTable.id, 'occupied')
      }
      // Move local cart state across
      if (cartsByTable.current[src.id]) {
        cartsByTable.current[targetTable.id] = cartsByTable.current[src.id]
        delete cartsByTable.current[src.id]
      }
      if (cartStartTime.current[src.id]) {
        cartStartTime.current[targetTable.id] = cartStartTime.current[src.id]
        delete cartStartTime.current[src.id]
      }
      if (sentQtyByCart.current[src.id]) {
        sentQtyByCart.current[targetTable.id] = sentQtyByCart.current[src.id]
        delete sentQtyByCart.current[src.id]
      }
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        if (next.delete(src.id)) next.add(targetTable.id)
        return next
      })
      setTransferSource(null)
      toast.success(`Moved ${src.table_number} → ${targetTable.table_number}`)
      await loadTables()
    } catch (e) {
      toast.error('Transfer failed: ' + e.message)
    }
  }

  // Merge two bill-ready tables into one bill on the target table.
  // Flow: void BOTH bills (cancelBill reverses each bill's stock OUT
  // movements, cancels the orders and frees both tables), then generate a
  // single fresh bill on the target table with the combined items — so
  // stock is consumed exactly once and the audit trail keeps both voided
  // bills. Bills with recorded payments can't be voided → merge blocked.
  const handleMergeTable = async (targetTable) => {
    const src = mergeSource
    if (!src || !targetTable || merging) return
    if (targetTable.id === src.id) { setMergeSource(null); setMergeTarget(null); return }
    setMerging(true)
    try {
      const srcBill = await window.api.billing.getBilledOrder(src.id)
      const tgtBill = await window.api.billing.getBilledOrder(targetTable.id)
      if (!srcBill?.id) { toast.error(`${src.table_number} has no generated bill to merge`); return }
      if (!tgtBill?.id) { toast.error(`${targetTable.table_number} has no generated bill`); return }

      const c1 = await window.api.billing.cancelBill(srcBill.id)
      if (!c1?.success) { toast.error(c1?.error || `Could not void ${src.table_number} bill`); return }
      const c2 = await window.api.billing.cancelBill(tgtBill.id)
      if (!c2?.success) { toast.error(c2?.error || `Could not void ${targetTable.table_number} bill`); return }

      const menuItems = await window.api.menu.getItems().catch(() => []) || []
      const mergedItems = [...(tgtBill.items || []), ...(srcBill.items || [])]
      const itemsWithInventory = mergedItems.map(item => {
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

      const mSub = mergedItems.reduce((s, i) => s + i.unit_price * i.quantity, 0)
      const mFood = mergedItems
        .filter(i => { const m = menuItems.find(x => x.id === i.menu_item_id); return m && !(m.is_liquor === 1 || m.is_liquor === true) })
        .reduce((s, i) => s + i.unit_price * i.quantity, 0)
      const mLiq = mSub - mFood
      const taxItems = mergedItems.map(i => {
        const mi = menuItems.find(m => m.id === i.menu_item_id)
        return { quantity: i.quantity, unit_price: i.unit_price, category_id: mi?.category_id || null, is_liquor: mi?.is_liquor === 1 || mi?.is_liquor === true }
      })
      const taxR = await Promise.resolve(window.api.tax?.compute?.(taxItems, { discountAmount: 0 })).catch(() => null)
      const mFoodTax = taxR && !taxR.error ? (taxR.food || 0) : mFood * foodGst / 100
      const mLiqTax = taxR && !taxR.error ? (taxR.liquor || 0) : mLiq * liquorGst / 100
      const mGrand = mSub + mFoodTax + mLiqTax

      const billRes = await window.api.billing.generateBill({
        table_id: targetTable.id,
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
      if (!billRes?.success) { toast.error(billRes?.error || 'Merged bill failed to generate'); return }

      // Clear stale cart state for both tables — PosScreen restores the
      // target from the new bill on open.
      delete cartsByTable.current[src.id]
      delete cartsByTable.current[targetTable.id]
      delete cartStartTime.current[src.id]
      delete cartStartTime.current[targetTable.id]
      delete sentQtyByCart.current[src.id]
      delete sentQtyByCart.current[targetTable.id]
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(src.id)
        next.delete(targetTable.id)
        return next
      })

      setMergeSource(null)
      setMergeTarget(null)
      toast.success(`Merged ${src.table_number} → ${targetTable.table_number} · Bill ${billRes.billNumber}`)
      await loadTables()
      navigate(`/pos/table/${targetTable.id}`)
    } catch (e) {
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
    // Natural sort within each group so G2 sorts before G10 (string sort
    // from the backend would give G1, G10, G2…). Presentation-layer only.
    const result = Object.values(groups)
    result.forEach(g => g.tables.sort(naturalTableSort))
    // Stored floor order wins; floors not in the list append alphabetically.
    result.sort((a, b) => {
      const ia = floorOrder.indexOf(a.name)
      const ib = floorOrder.indexOf(b.name)
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
      return a.name.localeCompare(b.name)
    })
    return result
  }, [tables, floorOrder])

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
    setAreaDraft(areaGroups.map(g => ({ name: g.name, orig: g.name, count: g.tables.length })))
    setShowAreaManager(true)
  }

  const moveArea = (idx, dir) => {
    setAreaDraft(prev => {
      const next = [...prev]
      const j = idx + dir
      if (j < 0 || j >= next.length) return prev
      ;[next[idx], next[j]] = [next[j], next[idx]]
      return next
    })
  }

  const renameAreaDraft = (idx, val) => {
    setAreaDraft(prev => prev.map((a, i) => i === idx ? { ...a, name: val } : a))
  }

  const handleSaveAreas = async () => {
    const names = areaDraft.map(a => a.name.trim())
    if (names.some(n => !n)) { toast.error('Area name cannot be empty'); return }
    if (new Set(names).size !== names.length) { toast.error('Duplicate area names'); return }
    setSavingAreas(true)
    try {
      // Apply renames first — each draft row carries its original name so
      // reordering doesn't misalign the rename pairs.
      for (const a of areaDraft) {
        const from = a.orig
        const to = a.name.trim()
        if (from !== to) {
          const r = await window.api.tables.renameFloor(from, to)
          if (!r?.success) { toast.error(r?.error || `Rename failed: ${from}`); setSavingAreas(false); return }
        }
      }
      // Persist the new sequence
      await window.api.settings.set('floor_order', JSON.stringify(names))
      setFloorOrder(names)
      setShowAreaManager(false)
      toast.success('Areas updated')
      await loadTables()
    } catch (e) {
      toast.error('Save failed: ' + e.message)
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
            <Button variant="secondary" size="sm" icon={History} onClick={openShiftHistory} title="Shift history" />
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
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2">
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
          className="fixed inset-0 z-[9999]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bg-white rounded-lg shadow-xl min-w-[170px] overflow-hidden border border-gray-200"
            style={{ left: contextMenu.x, top: contextMenu.y }}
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
            {(contextMenu.table.status === 'occupied' || cartsByTable.current[contextMenu.table.id]?.length > 0) && (
              <div
                onClick={() => {
                  setTransferSource(contextMenu.table)
                  setContextMenu(null)
                }}
                className="px-4 py-2.5 text-[13px] text-blue-700 cursor-pointer flex items-center gap-2 hover:bg-blue-50 transition-colors border-t border-gray-200"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Transfer to Table
              </div>
            )}
            {(contextMenu.table.status === 'occupied' || contextMenu.table.status === 'billing' || contextMenu.table.order_status) && (
              <div
                onClick={() => {
                  const t = contextMenu.table
                  setContextMenu(null)
                  // Unsent cart items would be discarded by the fresh cart —
                  // confirm first so nothing is silently lost.
                  if ((cartsByTable.current[t.id] || []).length > 0) {
                    setConfirmNewBill(t)
                    return
                  }
                  navigate(`/pos/table/${t.id}`, { state: { newOrder: true } })
                  toast.info(`New bill on ${t.table_number} — existing bill kept separate`)
                }}
                className="px-4 py-2.5 text-[13px] text-violet-700 cursor-pointer flex items-center gap-2 hover:bg-violet-50 transition-colors border-t border-gray-200"
              >
                <Plus className="w-3.5 h-3.5" /> New Bill (2nd party)
              </div>
            )}
            {(contextMenu.table.status === 'billing' || contextMenu.table.order_status === 'billed') && (
              <div
                onClick={() => {
                  setMergeSource(contextMenu.table)
                  setContextMenu(null)
                }}
                className="px-4 py-2.5 text-[13px] text-emerald-700 cursor-pointer flex items-center gap-2 hover:bg-emerald-50 transition-colors border-t border-gray-200"
              >
                <Merge className="w-3.5 h-3.5" /> Merge Into Table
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
          </div>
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
              No available tables
            </div>
          )}
        </div>
      </Modal>

      {/* Merge Bill picker — bill-ready tables only, shown as billing tiles */}
      <Modal
        isOpen={!!mergeSource}
        onClose={() => setMergeSource(null)}
        title={`Merge ${mergeSource?.table_number || ''} into…`}
        size="sm"
        footer={<Button variant="secondary" className="w-full" onClick={() => setMergeSource(null)}>Cancel</Button>}
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">
          Both bills are voided and one merged bill is generated on the chosen table; {mergeSource?.table_number} becomes available
        </div>
        <div className="grid grid-cols-3 gap-2 max-h-[300px] overflow-y-auto">
          {tables.filter(t => t.id !== mergeSource?.id && (t.status === 'billing' || t.order_status === 'billed')).map(t => (
            <button
              key={t.id}
              onClick={() => setMergeTarget(t)}
              className="py-2.5 px-2 rounded-xl border-2 border-yellow-700 bg-yellow-500 hover:bg-yellow-400 transition-colors flex flex-col items-center gap-0.5"
            >
              <span className="text-sm font-extrabold text-white">{t.table_number}</span>
              <span className="text-[11px] font-bold text-white/90">{fmtPrice(t.current_bill || 0, currency)}</span>
              <span className="text-[8px] font-extrabold text-yellow-900 bg-white/85 rounded px-1.5 py-px">BILL</span>
            </button>
          ))}
          {tables.filter(t => t.id !== mergeSource?.id && (t.status === 'billing' || t.order_status === 'billed')).length === 0 && (
            <div className="col-span-3 text-center text-gray-400 text-[13px] py-5">
              No other bill-ready tables
            </div>
          )}
        </div>
      </Modal>

      {/* Confirm: Merge bills — shows combined total before committing */}
      <ConfirmDialog
        isOpen={!!mergeTarget}
        onClose={() => setMergeTarget(null)}
        onConfirm={() => handleMergeTable(mergeTarget)}
        title={`Merge ${mergeSource?.table_number} into ${mergeTarget?.table_number}?`}
        message={`Both bills will be voided and one merged bill of ${fmtPrice((mergeSource?.current_bill || 0) + (mergeTarget?.current_bill || 0), currency)} (+tax) will be generated on ${mergeTarget?.table_number}. ${mergeSource?.table_number} becomes available.`}
        confirmLabel="Merge Bills"
        confirmVariant="primary"
        loading={merging}
      />

      {/* Confirm: discard unsent cart items before starting a 2nd bill */}
      <ConfirmDialog
        isOpen={!!confirmNewBill}
        onClose={() => setConfirmNewBill(null)}
        onConfirm={() => {
          const t = confirmNewBill
          setConfirmNewBill(null)
          navigate(`/pos/table/${t.id}`, { state: { newOrder: true } })
          toast.info(`New bill on ${t.table_number} — existing bill kept separate`)
        }}
        title={`Start new bill on ${confirmNewBill?.table_number}?`}
        message={`${(cartsByTable.current[confirmNewBill?.id] || []).length} unsent item(s) in the current cart will be discarded.`}
        confirmLabel="Discard & New Bill"
        confirmVariant="danger"
      />

      {/* Confirm: Delete Table */}
      <ConfirmDialog
        isOpen={!!confirmDeleteTable}
        onClose={() => setConfirmDeleteTable(null)}
        onConfirm={handleDeleteTable}
        title={`Delete ${confirmDeleteTable?.table_number}?`}
        message="This action cannot be undone."
        confirmLabel="Delete Table"
        confirmVariant="danger"
        loading={deletingTable}
      />

      {/* Confirm: Force Reset Table */}
      <ConfirmDialog
        isOpen={!!confirmResetTable}
        onClose={() => setConfirmResetTable(null)}
        onConfirm={handleResetTable}
        title={`Force Reset ${confirmResetTable?.table_number}?`}
        message="This will cancel all active orders for this table."
        confirmLabel="Force Reset"
        confirmVariant="danger"
        loading={resettingTable}
      />

      {/* Manage Areas modal — rename floors + set display sequence */}
      <Modal
        isOpen={showAreaManager}
        onClose={() => setShowAreaManager(false)}
        title="Manage Areas"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAreaManager(false)}>Cancel</Button>
            <Button onClick={handleSaveAreas} disabled={savingAreas}>{savingAreas ? 'Saving…' : 'Save'}</Button>
          </>
        }
      >
        <div className="text-xs text-gray-500 mb-3 -mt-1">Rename areas and set the order they appear on the tables screen.</div>
        <div className="space-y-2">
          {areaDraft.map((a, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={a.name}
                onChange={e => renameAreaDraft(i, e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-[13px] font-semibold border border-gray-200 rounded-lg focus:outline-none focus:border-amber-400"
              />
              <span className="text-[10px] text-gray-400 font-bold w-14 text-right flex-shrink-0">{a.count} tables</span>
              <button
                onClick={() => moveArea(i, -1)}
                disabled={i === 0}
                className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:border-amber-300 hover:text-amber-700 disabled:opacity-30 transition-colors"
              ><ArrowUp className="w-3.5 h-3.5" /></button>
              <button
                onClick={() => moveArea(i, 1)}
                disabled={i === areaDraft.length - 1}
                className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:border-amber-300 hover:text-amber-700 disabled:opacity-30 transition-colors"
              ><ArrowDown className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          {areaDraft.length === 0 && (
            <div className="text-center text-gray-400 text-[13px] py-4">No areas yet — add a table first</div>
          )}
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
