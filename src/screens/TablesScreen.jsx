import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Plus, RefreshCw, Grid3X3, List, History, Search } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { ConfirmDialog } from '../components/Modal'
import { useSettingsStore } from '../store/settingsStore'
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
  const { currency } = useSettingsStore(s => ({ currency: s.currency() }))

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
  const [deletingTable, setDeletingTable] = useState(false)
  const [resettingTable, setResettingTable] = useState(false)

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
      await Promise.all([loadTables(), loadTodayStats(), loadLowCounterCount(), loadQuickOrders()])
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
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [contextMenu, showEditTableModal, showAddTableModal, showShiftHistory, transferSource])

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
    return result
  }, [tables])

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
      floor_name: 'Ground Floor',
    })
    setShowAddTableModal(true)
  }

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      <TopBar
        title={t('nav.tablesPos')}
        subtitle="HotelBarDost Bar & Restaurant"
        actions={
          <>
            <button
              onClick={() => { loadTables(); loadTodayStats(); loadQuickOrders() }}
              style={{
                display: 'flex', alignItems: 'center',
                gap: '4px', padding: '6px 10px',
                borderRadius: '8px',
                border: '1.5px solid #e5e7eb',
                background: '#f9fafb', color: '#374151',
                fontSize: '12px', fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={13} />
              {t('common.refresh')}
            </button>
            <button
              onClick={openShiftHistory}
              title="Shift history"
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                padding: '6px 8px', borderRadius: '8px',
                border: '1.5px solid #e5e7eb', background: '#fff',
                color: '#6b7280', cursor: 'pointer',
              }}
            >
              <History size={13} />
            </button>
          </>
        }
      />

      {/* Main content — full-width table area */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 flex flex-col bg-white border-r border-gray-200">
          {/* Summary stats */}
          <div className="p-3 border-b border-gray-100 bg-gray-50" style={{ fontSize: '11px' }}>
            <div className="font-bold text-gray-900">Today {fmtPrice(todayStats.total_amount, currency)} · {todayStats.bill_count} bills</div>
            <div className="text-gray-600 mt-1">🟢 {tableStats.available} free · 🔴 {tableStats.occupied} busy · 🟡 {tableStats.billing} bill</div>
            {lowCounterCount > 0 && (
              <div
                onClick={() => navigate('/bar-stock')}
                style={{
                  marginTop: '6px',
                  padding: '5px 8px',
                  background: '#fee2e2',
                  border: '1.5px solid #dc2626',
                  borderRadius: '7px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <span style={{ fontSize: '12px' }}>⚠️</span>
                <span style={{
                  fontSize: '11px',
                  fontWeight: '700',
                  color: '#7f1d1d',
                }}>
                  {lowCounterCount} item{lowCounterCount > 1 ? 's' : ''}
                  {' '}counter empty — issue bottles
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
              {areaGroups.map(g => (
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
      {showAddTableModal && (
        <div style={{
          position: 'fixed', inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex', alignItems: 'center',
          justifyContent: 'center', zIndex: 1000,
        }}>
          <div style={{
            background: '#fff', borderRadius: '14px',
            padding: '24px', width: '340px',
            boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
          }}>
            <div style={{
              fontSize: '16px', fontWeight: '700',
              color: '#111827', marginBottom: '20px',
            }}>
              Add New Table
            </div>

            <div style={{
              display: 'flex', flexDirection: 'column',
              gap: '14px',
            }}>
              <div>
                <label style={{
                  display: 'block', fontSize: '12px',
                  fontWeight: '600', color: '#374151',
                  marginBottom: '5px',
                }}>
                  Table Number *
                </label>
                <input
                  type="text"
                  placeholder="e.g. T-11"
                  value={newTableForm.table_number}
                  onChange={e => setNewTableForm(f => ({
                    ...f, table_number: e.target.value
                  }))}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveNewTable() }}
                  autoFocus
                  style={{
                    width: '100%', padding: '9px 12px',
                    border: '1.5px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '14px',
                    fontFamily: 'inherit', outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{
                  display: 'block', fontSize: '12px',
                  fontWeight: '600', color: '#374151',
                  marginBottom: '5px',
                }}>
                  Floor Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Ground Floor"
                  value={newTableForm.floor_name}
                  onChange={e => setNewTableForm(f => ({
                    ...f, floor_name: e.target.value
                  }))}
                  style={{
                    width: '100%', padding: '9px 12px',
                    border: '1.5px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '14px',
                    fontFamily: 'inherit', outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{
                  display: 'block', fontSize: '12px',
                  fontWeight: '600', color: '#374151',
                  marginBottom: '5px',
                }}>
                  Capacity (seats)
                </label>
                <div style={{
                  display: 'flex', gap: '8px',
                  marginBottom: '6px',
                }}>
                  {['2','4','6','8','10'].map(cap => (
                    <button
                      key={cap}
                      onClick={() => setNewTableForm(f =>
                        ({ ...f, capacity: cap }))}
                      style={{
                        flex: '1', padding: '7px 0',
                        borderRadius: '7px',
                        border: '1.5px solid',
                        borderColor:
                          newTableForm.capacity === cap
                            ? '#f59e0b' : '#e5e7eb',
                        background:
                          newTableForm.capacity === cap
                            ? '#fef3c7' : '#f9fafb',
                        color:
                          newTableForm.capacity === cap
                            ? '#92400e' : '#6b7280',
                        fontSize: '13px',
                        fontWeight: '700',
                        cursor: 'pointer',
                      }}
                    >
                      {cap}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{
              display: 'flex', gap: '10px',
              marginTop: '20px',
            }}>
              <button
                onClick={() => setShowAddTableModal(false)}
                style={{
                  flex: '1', padding: '10px',
                  borderRadius: '9px',
                  border: '1.5px solid #e5e7eb',
                  background: '#f9fafb',
                  color: '#6b7280',
                  fontSize: '13px', fontWeight: '600',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveNewTable}
                style={{
                  flex: '2', padding: '10px',
                  borderRadius: '9px', border: 'none',
                  background: '#f59e0b', color: '#000',
                  fontSize: '13px', fontWeight: '700',
                  cursor: 'pointer',
                }}
              >
                Add Table
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Table Modal */}
      {showEditTableModal && editingTable && (
        <div style={{
          position: 'fixed', inset: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex', alignItems: 'center',
          justifyContent: 'center', zIndex: 1000,
        }}>
          <div style={{
            background: '#fff', borderRadius: '14px',
            padding: '24px', width: '340px',
            boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
          }}>
            <div style={{
              fontSize: '16px', fontWeight: '700',
              color: '#111827', marginBottom: '20px',
            }}>
              Edit — {editingTable.table_number}
            </div>
            <div style={{
              display: 'flex', flexDirection: 'column',
              gap: '14px',
            }}>
              <div>
                <label style={{
                  display: 'block', fontSize: '12px',
                  fontWeight: '600', color: '#371512',
                  marginBottom: '5px',
                }}>Table Number</label>
                <input
                  type="text"
                  autoFocus
                  value={editTableForm.table_number}
                  onChange={e => setEditTableForm(f =>
                    ({ ...f, table_number: e.target.value })
                  )}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveEditTable() }}
                  style={{
                    width: '100%', padding: '9px 12px',
                    border: '1.5px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '14px',
                    fontFamily: 'inherit', outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div>
                <label style={{
                  display: 'block', fontSize: '12px',
                  fontWeight: '600', color: '#371512',
                  marginBottom: '5px',
                }}>Floor Name</label>
                <input
                  type="text"
                  value={editTableForm.floor_name}
                  onChange={e => setEditTableForm(f =>
                    ({ ...f, floor_name: e.target.value })
                  )}
                  style={{
                    width: '100%', padding: '9px 12px',
                    border: '1.5px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '14px',
                    fontFamily: 'inherit', outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div>
                <label style={{
                  display: 'block', fontSize: '12px',
                  fontWeight: '600', color: '#371512',
                  marginBottom: '5px',
                }}>Capacity</label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {['2','4','6','8','10'].map(cap => (
                    <button key={cap}
                      onClick={() => setEditTableForm(f =>
                        ({ ...f, capacity: cap })
                      )}
                      style={{
                        flex: '1', padding: '7px 0',
                        borderRadius: '7px',
                        border: '1.5px solid',
                        borderColor: editTableForm.capacity === cap
                          ? '#f59e0b' : '#e5e7eb',
                        background: editTableForm.capacity === cap
                          ? '#fef3c7' : '#f9fafb',
                        color: editTableForm.capacity === cap
                          ? '#92400e' : '#6b7280',
                        fontSize: '13px', fontWeight: '700',
                        cursor: 'pointer',
                      }}
                    >{cap}</button>
                  ))}
                </div>
              </div>
            </div>
            <div style={{
              display: 'flex', gap: '10px',
              marginTop: '20px',
            }}>
              <button
                onClick={() => setShowEditTableModal(false)}
                style={{
                  flex: '1', padding: '10px',
                  borderRadius: '9px', border: 'none',
                  background: '#f59e0b', color: '#000',
                  fontSize: '13px', fontWeight: '700',
                  cursor: 'pointer',
                }}
              >Cancel</button>
              <button
                onClick={handleSaveEditTable}
                style={{
                  flex: '2', padding: '10px',
                  borderRadius: '9px', border: 'none',
                  background: '#f59e0b', color: '#000',
                  fontSize: '13px', fontWeight: '700',
                  cursor: 'pointer',
                }}
              >Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Context Menu */}
      {contextMenu && (
        <div
          onClick={() => setContextMenu(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: contextMenu.x,
              top: contextMenu.y,
              background: '#fff',
              borderRadius: '8px',
              boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
              minWidth: '160px',
              overflow: 'hidden',
              border: '1px solid #e5e7eb',
            }}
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
                setShowEditTableModal(true)
              }}
              style={{
                padding: '10px 16px',
                fontSize: '13px',
                color: '#111827',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'background 0.15s',
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = '#f3f4f6'}
              onMouseLeave={(e) => e.currentTarget.style.background = '#fff'}
            >
              ✏️ Edit Table
            </div>
            {(contextMenu.table.status === 'occupied' || cartsByTable.current[contextMenu.table.id]?.length > 0) && (
              <div
                onClick={() => {
                  setTransferSource(contextMenu.table)
                  setContextMenu(null)
                }}
                style={{
                  padding: '10px 16px',
                  fontSize: '13px',
                  color: '#1d4ed8',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'background 0.15s',
                  borderTop: '1px solid #e5e7eb',
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = '#eff6ff'}
                onMouseLeave={(e) => e.currentTarget.style.background = '#fff'}
              >
                🔀 Transfer to Table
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
              style={{
                padding: '10px 16px',
                fontSize: '13px',
                color: '#dc2626',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'background 0.15s',
                borderTop: '1px solid #e5e7eb',
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = '#fef2f2'}
              onMouseLeave={(e) => e.currentTarget.style.background = '#fff'}
            >
              🗑️ Delete Table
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
              style={{
                padding: '10px 16px',
                fontSize: '13px',
                color: '#dc2626',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'background 0.15s',
                borderTop: '1px solid #e5e7eb',
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = '#fef2f2'}
              onMouseLeave={(e) => e.currentTarget.style.background = '#fff'}
            >
              🔄 Force Reset
            </div>
          </div>
        </div>
      )}

      {/* Transfer Table picker */}
      {transferSource && (
        <div
          onClick={() => setTransferSource(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: '14px', padding: '20px', width: '340px', maxWidth: '90vw', boxShadow: '0 12px 40px rgba(0,0,0,0.25)' }}
          >
            <div style={{ fontSize: '15px', fontWeight: '800', color: '#111827', marginBottom: '4px' }}>
              Transfer {transferSource.table_number}
            </div>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '14px' }}>
              Move this order to an available table
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
              {tables.filter(t => t.status === 'available' && t.id !== transferSource.id).map(t => (
                <button
                  key={t.id}
                  onClick={() => handleTransferTable(t)}
                  style={{
                    padding: '14px 8px', borderRadius: '10px', border: '1.5px solid #e5e7eb',
                    background: '#f9fafb', fontSize: '14px', fontWeight: '700', color: '#111827',
                    cursor: 'pointer', transition: 'all 0.15s',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = '#eff6ff'; e.currentTarget.style.borderColor = '#3b82f6' }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = '#f9fafb'; e.currentTarget.style.borderColor = '#e5e7eb' }}
                >
                  {t.table_number}
                </button>
              ))}
              {tables.filter(t => t.status === 'available' && t.id !== transferSource.id).length === 0 && (
                <div style={{ gridColumn: '1/-1', textAlign: 'center', color: '#9ca3af', fontSize: '13px', padding: '20px 0' }}>
                  No available tables
                </div>
              )}
            </div>
            <button
              onClick={() => setTransferSource(null)}
              style={{ marginTop: '14px', width: '100%', padding: '10px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#fff', fontSize: '13px', fontWeight: '600', color: '#374151', cursor: 'pointer' }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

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
