import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Minus, Trash2, CreditCard, Banknote, Smartphone, Tag, Search, Pause, Printer, Grid3X3, RefreshCw, Users, Clock, GripVertical, Settings, BookOpen, Play, Square, X, AlertTriangle, CheckCircle, Calculator, ArrowLeftRight, TrendingUp, Wine, Save, List, ShoppingBag, Bike, User, Send, History } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { PinConfirmModal } from '../components/PinConfirmModal'
import { TableBillsModal } from '../components/pos/TableBillsModal'
import { Button } from '../components/shared/Button'
import { useCartStore } from '../store/cartStore'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useLangStore } from '../store/langStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { formatDistanceToNow, parseISO } from 'date-fns'
import { normalizeIndianPhone, buildBillShareText, paymentSummaryLine, waMeUrl, smsUrl } from '../utils/billShare'
import { mlLadderSort, chargePrice } from '../components/pos/posUtils'
import { TILE_BAND } from '../utils/rowNav'
import { matches } from '../utils/search'
import {
  _cartsByTable, _cartStartTime, _sentQtyByCart,
  getActiveCartTables, setActiveCartTables as setActiveCartTablesRegistry, _billedToastShown,
  tableIdOfKey,
} from '../store/posCartRegistry'

function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

const LIQUOR_FAMILY_ORDER = ['Whisky', 'Rum', 'Beer', 'Vodka', 'Wine', 'Brandy', 'Gin', 'Other']

const LIQUOR_FAMILY_META = {
  Whisky: { chip: 'bg-amber-100 text-amber-800 border-amber-200', accent: 'text-amber-700' },
  Rum: { chip: 'bg-rose-100 text-rose-800 border-rose-200', accent: 'text-rose-700' },
  Beer: { chip: 'bg-emerald-100 text-emerald-800 border-emerald-200', accent: 'text-emerald-700' },
  Vodka: { chip: 'bg-sky-100 text-sky-800 border-sky-200', accent: 'text-sky-700' },
  Wine: { chip: 'bg-purple-100 text-purple-800 border-purple-200', accent: 'text-purple-700' },
  Brandy: { chip: 'bg-orange-100 text-orange-800 border-orange-200', accent: 'text-orange-700' },
  Gin: { chip: 'bg-teal-100 text-teal-800 border-teal-200', accent: 'text-teal-700' },
  Other: { chip: 'bg-gray-100 text-gray-700 border-gray-200', accent: 'text-gray-600' },
}

// Units left on the counter for a variation. counter_stock is tracked in
// bottle units; peg sales consume (qty * peg_ml / bottle_ml) bottles, so
// pegs-left = counter_stock * bottle_ml / peg_ml. Full-bottle items (no
// peg_size_ml) consume whole bottles.
const getVariationStockLeft = (item) => {
  if (item.counter_stock == null) return null
  const counter = Number(item.counter_stock)
  if (!Number.isFinite(counter)) return null
  if (item.peg_size_ml && item.bottle_size_ml) {
    return Math.floor((counter * Number(item.bottle_size_ml)) / Number(item.peg_size_ml))
  }
  return Math.floor(counter)
}

const normalizeLiquorFamily = (value) => {
  const text = String(value || '').toLowerCase().trim()
  if (!text) return 'Other'
  if (text.includes('whisky') || text.includes('scotch') || text.includes('bourbon')) return 'Whisky'
  if (text.includes('rum')) return 'Rum'
  if (text.includes('beer')) return 'Beer'
  if (text.includes('vodka')) return 'Vodka'
  if (text.includes('wine')) return 'Wine'
  if (text.includes('brandy')) return 'Brandy'
  if (text.includes('gin')) return 'Gin'
  return 'Other'
}

// Cart state persistence lives in src/store/posCartRegistry.js — shared
// across TablesScreen and PosScreen so carts survive navigation.

const TABLE_STATUS_COLORS = {
  available: 'bg-white border-2 border-gray-200',
  occupied: 'bg-emerald-600 border-2 border-emerald-800',
  billing: 'bg-red-600 border-2 border-red-800',
  reserved: 'bg-blue-600 border-2 border-blue-800',
  inactive: 'bg-gray-100 border-2 border-dashed border-gray-300 opacity-50',
}

const TABLE_STATUS_TEXT = {
  available: { color: '#111827', bg: '#f3f4f6' },
  occupied: { color: '#ffffff', bg: 'rgba(255,255,255,0.2)' },
  billing: { color: '#ffffff', bg: 'rgba(255,255,255,0.2)' },
  reserved: { color: '#ffffff', bg: 'rgba(255,255,255,0.2)' },
  inactive: { color: '#6b7280', bg: '#e5e7eb' },
}

export function TablesPOS() {
  const navigate = useNavigate()
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const { foodGst, liquorGst, currency, settings } = useSettingsStore(s => ({
    foodGst: s.foodGst(), liquorGst: s.liquorGst(), currency: s.currency(), settings: s.settings
  }))
  const { lang, toggleLang } = useLangStore()
  const cart = useCartStore()

  // Column widths (resizable). Saved widths are clamped to the live
  // viewport — a layout widened on a bigger monitor must leave the middle
  // column >= 360px on a smaller/zoomed screen, else panels clip off-edge.
  const clampColWidths = (w) => {
    const minMid = 360
    const room = Math.max(420, (window.innerWidth || 1440) - minMid)
    let left = Math.min(Math.max(w.left || 240, 220), 320)
    let right = Math.min(Math.max(w.right || 240, 200), 380)
    if (left + right > room) {
      const shrink = (left + right - room) / 2
      left = Math.max(220, left - shrink)
      right = Math.max(200, right - shrink)
    }
    return { left, right }
  }
  const [colWidths, setColWidths] = useState(() => {
    const saved = localStorage.getItem('samindra_col_widths')
    if (saved) {
      try {
        return clampColWidths(JSON.parse(saved))
      } catch (e) {
        return { left: 240, right: 240 }
      }
    }
    return { left: 240, right: 240 }
  })

  const saveColWidths = (widths) => {
    setColWidths(widths)
    localStorage.setItem('samindra_col_widths', JSON.stringify(widths))
  }

  // Data
  const [tables, setTables] = useState([])
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem('samindra_pos_view_mode') || 'tiles' } catch { return 'tiles' }
  })
  const [categories, setCategories] = useState([])
  const [allMenuItems, setAllMenuItems] = useState([])
  // Recipe availability: menuItemId -> servings makeable (null = not recipe-bound)
  const [preparableMap, setPreparableMap] = useState({})
  const [selectedTable, setSelectedTable] = useState(null)
  const [activeCat, setActiveCat] = useState('all')
  const [activeCartTables, setActiveCartTables] = useState(new Set(getActiveCartTables()))
  const [search, setSearch] = useState('')
  const [activeLiquorFamily, setActiveLiquorFamily] = useState('all')
  const [discountType, setDiscountType] = useState('none')
  const [discountValue, setDiscountValue] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const paymentMethodRef = useRef('cash')
  const [khataCustomerName, setKhataCustomerName] = useState('')
  // Bartender assignment for bar orders
  const [bartenders, setBartenders] = useState([])
  const [selectedBartender, setSelectedBartender] = useState(null)
  const [khataCustomerId, setKhataCustomerId] = useState(null)
  const [khataCustResults, setKhataCustResults] = useState([])
  const [tableKhataInfo, setTableKhataInfo] = useState(null)
  // Quick bill (takeaway/delivery) — table-less order context
  const [quickBill, setQuickBill] = useState(null) // 'takeaway' | 'delivery' | null
  const [quickOrders, setQuickOrders] = useState({ takeaway: null, delivery: null })
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [customerForm, setCustomerForm] = useState({ customer_id: null, customer_name: '', customer_phone: '', delivery_address: '', permit_holder: false, permit_number: '' })
  const [customerSearch, setCustomerSearch] = useState('')
  const [customerResults, setCustomerResults] = useState([])
  const [customerHistory, setCustomerHistory] = useState(null) // read-only bill history for selected customer
  const [historyLoading, setHistoryLoading] = useState(false)

  // Customer picker — search saved customers, select to autofill + link.
  const searchCustomers = async (q) => {
    setCustomerSearch(q)
    if (!q || q.trim().length < 2) { setCustomerResults([]); return }
    try {
      const res = await window.api.customers.search(q.trim())
      setCustomerResults(Array.isArray(res) ? res : [])
    } catch { setCustomerResults([]) }
  }

  const selectCustomer = (c) => {
    setCustomerForm(f => ({
      ...f,
      customer_id: c.id,
      customer_name: c.name,
      customer_phone: c.phone || '',
      delivery_address: c.address || f.delivery_address,
      permit_holder: !!c.permit_holder,
      permit_number: c.permit_number || '',
    }))
    setCustomerResults([])
    setCustomerSearch('')
    loadCustomerHistory(c.id)
  }

  // Read-only bill history for the selected saved customer (existing IPC).
  const loadCustomerHistory = async (customerId) => {
    if (!customerId) { setCustomerHistory(null); return }
    setHistoryLoading(true)
    try {
      const res = await window.api.customers.history(customerId)
      setCustomerHistory(Array.isArray(res) ? res : (res?.bills || []))
    } catch { setCustomerHistory([]) }
    finally { setHistoryLoading(false) }
  }

  // Khata customer picker — search saved customers, link the bill to them.
  const searchKhataCustomers = async (q) => {
    setKhataCustomerName(q)
    setKhataCustomerId(null) // typing a new name unlinks any prior selection
    if (!q || q.trim().length < 2) { setKhataCustResults([]); return }
    try {
      const res = await window.api.customers.search(q.trim())
      setKhataCustResults(Array.isArray(res) ? res : [])
    } catch { setKhataCustResults([]) }
  }

  const selectKhataCustomer = (c) => {
    setKhataCustomerName(c.name)
    setKhataCustomerId(c.id)
    setKhataCustResults([])
  }

  const [variationModal, setVariationModal] = useState(null) // { brandName, family, items }

  const handlePaymentMethodChange = async (method) => {
    const logMsg = `=== PAYMENT METHOD CHANGE ===\nButton clicked: ${method}\nBefore update - paymentMethod: ${paymentMethod}\nBefore update - paymentMethodRef.current: ${paymentMethodRef.current}`
    console.log(logMsg)
    window.api?.debug?.log?.(logMsg)
    paymentMethodRef.current = method
    setPaymentMethod(method)
    const logMsg2 = `After update - paymentMethod: ${paymentMethod}\nAfter update - paymentMethodRef.current: ${paymentMethodRef.current}\n=============================`
    console.log(logMsg2)
    window.api?.debug?.log?.(logMsg2)
    if (method === 'khata' && selectedTable?.id) {
      try {
        const existing = await window.api.billing.getTableKhata(selectedTable.id)
        if (existing && existing.pendingCount > 0) {
          toast.warning(
            `⚠️ This table has ${existing.pendingCount} pending khata bill(s) totalling ₹${existing.totalPending.toFixed(0)}. Collect before adding more.`
          )
        }
      } catch (e) {
        // Ignore check errors
      }
    }
    // Khata is a credit sale — capture the customer's name/phone/address up front
    if (method === 'khata') setShowCustomerModal(true)
  }

  const updateActiveCartTables = (updater) => {
    setActiveCartTables(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      setActiveCartTablesRegistry(next)
      return next
    })
  }

  // Hydrate the payments ledger for a bill — paid-so-far and balance-due
  // are derived from payments rows server-side, never stored locally.
  const refreshBillPayments = async (billId) => {
    if (!billId) { setBillPayments(null); return }
    try {
      const b = await window.api.billing.getBill(billId)
      if (b?.id) {
        setBillPayments({
          paid_amount: Number(b.paid_amount || 0),
          remaining: Number(b.remaining ?? b.grand_total ?? 0),
          payments: b.payments || [],
          payment_state: b.payment_state || null,
        })
      }
    } catch { /* ledger unavailable — totals still render */ }
  }
  const [currentOrderId, setCurrentOrderId] = useState(null)
  const [generatedBillId, setGeneratedBillId] = useState(null)
  const [generatedBillNumber, setGeneratedBillNumber] = useState(null) // display no. (BILL-0012) — billId alone can't render it
  // Dead-order guard — the persisted order under this cart went
  // cancelled/paid/billed elsewhere (a bill void kills the order). Banner +
  // one-click re-bill instead of 'Invalid order state transition'.
  const [deadOrder, setDeadOrder] = useState(null) // { orderId, status } | null
  // Payments ledger for the open bill — {paid_amount, remaining, payments[]}
  // derived server-side via billing:getBill (same source PosScreen uses).
  const [billPayments, setBillPayments] = useState(null)
  const [completedBill, setCompletedBill] = useState(null)
  // Enter dismisses the post-payment share popup like clicking Done —
  // capture phase so it beats the grid keyboard handler (modalOpen guards it too).
  useEffect(() => {
    if (!completedBill) return
    const onEnter = (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault(); e.stopPropagation()
      setCompletedBill(null)
    }
    window.addEventListener('keydown', onEnter, true)
    return () => window.removeEventListener('keydown', onEnter, true)
  }, [completedBill])
  const [editingRateIdx, setEditingRateIdx] = useState(null)
  const [editingRateValue, setEditingRateValue] = useState('')
  const [showPayModal, setShowPayModal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [taxResult, setTaxResult] = useState(null) // {total, food, liquor} from tax:compute
  const [todayStats, setTodayStats] = useState({ total_amount: 0, bill_count: 0 })
  const [lastUpdated, setLastUpdated] = useState(Date.now())
  const [confirmRemoveId, setConfirmRemoveId] = useState(null)
  const [lowStockCounts, setLowStockCounts] = useState({ bar: 0, kitchen: 0 })
  const [lowCounterCount, setLowCounterCount] = useState(0)
  const searchInputRef = useRef(null)
  const [highlightedIdx, setHighlightedIdx] = useState(-1) // keyboard grid nav
  const kbRef = useRef({}) // mirrors state for the once-registered key listener
  const [localCart, setLocalCart] = useState([])
  const [menuTiers, setMenuTiers] = useState({}) // {menu_item_id: {tier: price}}
  // Billing policy — 'mrp' charges sealed-bottle lines at their MRP tier.
  const mrpMode = settings.price_display_mode === 'mrp'
  const [sentTick, setSentTick] = useState(0) // re-render tick after sending items to kitchen/bar
  const cartsByTable = useRef(_cartsByTable)
  const cartStartTime = useRef(_cartStartTime)
  const sentQtyByCart = useRef(_sentQtyByCart)
  const barcodeBufferRef = useRef('')
  const barcodeTimeoutRef = useRef(null)
  const [scannerActive, setScannerActive] = useState(false)
  const scannerStateRef = useRef({})
  const hydratingOrderRef = useRef(false)
  const creatingOrderRef = useRef(false)
  const billedToastShownRef = useRef(_billedToastShown)

  // Duplicate-bill guard — same in-flight lock + stable idempotency key
  // PosScreen uses; F10/double-click can no longer mint two bills.
  const billingInFlightRef = useRef(false)
  const billIdemKeyRef = useRef(null)
  const payInFlightRef = useRef(false)
  // Per-bill payment idempotency — { billId, key }. A retry after a lost
  // response replays the stored result instead of double-recording.
  const payIdemKeyRef = useRef(null)
  const mergeIdemKeyRef = useRef(null)
  // Armed remove-confirm timer — stored so a second arm isn't killed early
  // by a pending timer from the previous line.
  const confirmRemoveTimerRef = useRef(null)

  // TopBar state variables
  const [time, setTime] = useState(new Date())
  const [currentShift, setCurrentShift] = useState(null)
  const [showShiftCloseModal, setShowShiftCloseModal] = useState(false)
  const [showShiftHistory, setShowShiftHistory] = useState(false)
  const [shiftHistory, setShiftHistory] = useState([])
  const [shiftHistoryLoading, setShiftHistoryLoading] = useState(false)
  const [shiftStats, setShiftStats] = useState(null)
  const [actualClosingCash, setActualClosingCash] = useState('')
  const [shiftNotes, setShiftNotes] = useState('')
  const [loadingShiftStats, setLoadingShiftStats] = useState(false)
  const [activeUtil, setActiveUtil] = useState(null)
  const utilRef = useRef(null)
  const [calcDisplay, setCalcDisplay] = useState('0')
  const [calcPrev, setCalcPrev] = useState(null)
  const [calcOp, setCalcOp] = useState(null)
  const [calcNewNum, setCalcNewNum] = useState(true)
  const [billAmt, setBillAmt] = useState('')
  const [givenAmt, setGivenAmt] = useState('')
  const [bottleSize, setBottleSize] = useState('750')
  const [pegSize, setPegSize] = useState('90')
  const [bottleCount, setBottleCount] = useState('1')
  const [quickStats, setQuickStats] = useState(null)
  const [statsLoading, setStatsLoading] = useState(false)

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
  const [pulsedItem, setPulsedItem] = useState(null)
  const [hoveredTable, setHoveredTable] = useState(null)
  const [flashTable, setFlashTable] = useState(null)
  const [showHeldModal, setShowHeldModal] = useState(false)
  const [heldOrders, setHeldOrders] = useState([])
  const [contextMenu, setContextMenu] = useState(null)
  const [confirmDeleteTable, setConfirmDeleteTable] = useState(null)
  const [confirmResetTable, setConfirmResetTable] = useState(null)
  const [resetPinTable, setResetPinTable] = useState(null) // paid bills → owner-PIN retry
  const [resetPin, setResetPin] = useState('')
  const [resetPinErr, setResetPinErr] = useState('')
  const [transferSource, setTransferSource] = useState(null) // table being moved
  const [mergeSource, setMergeSource] = useState(null) // table whose bill merges into another
  // Multi-bill picker — a table with >1 active order/bill makes the
  // cashier explicitly choose one (or '+ New Order').
  const [tableOrdersList, setTableOrdersList] = useState([])
  const [showTableBills, setShowTableBills] = useState(false)
  const newOrderIntentRef = useRef(false) // explicit '+ New Order' intent → allow_additional
  const newOrderForTableRef = useRef(null) // table id a '+ New Bill' intent was issued for (survives restore)
  const [confirmRegenerateBill, setConfirmRegenerateBill] = useState(false)
  const [regenBusy, setRegenBusy] = useState(false)
  const [regenPinErr, setRegenPinErr] = useState('')
  const [deletingTable, setDeletingTable] = useState(false)
  const [delPinErr, setDelPinErr] = useState('')
  const [mergePinTarget, setMergePinTarget] = useState(null) // table — merge pin modal
  const [mergePinErr, setMergePinErr] = useState('')
  const [mergePinBusy, setMergePinBusy] = useState(false)
  const [resettingTable, setResettingTable] = useState(false)

  // Resizing state
  const [resizing, setResizing] = useState(null) // 'left' or 'right'
  const startX = useRef(0)
  const startWidths = useRef({})

  const intervalRef = useRef(null)

  // Load data
  const loadTables = useCallback(async () => {
    const t = await window.api.tables.getAll()
    setTables(t)
    // Prune stale cart pins — a table with no live order must not stay
    // 'occupied' just because a local cart entry lingers (e.g. its order
    // was cancelled/voided from another screen or device). Carts that
    // still contain unsent items are kept so in-progress drafts survive.
    const liveIds = new Set(
      t.filter(x => x.order_status || x.active_order_count > 0).map(x => x.id)
    )
    updateActiveCartTables(prev => {
      let changed = false
      const next = new Set()
      for (const k of prev) {
        // Quick-bill keys are strings — not tied to the tables list.
        if (typeof k !== 'number' || liveIds.has(k)) { next.add(k); continue }
        const items = cartsByTable.current[k] || []
        const sentMap = sentQtyByCart.current[k] || {}
        const hasUnsent = items.some(i =>
          i.quantity > (sentMap[i.line_key || i.menu_item_id] || 0))
        if (hasUnsent) { next.add(k); continue }
        changed = true
        // Order is gone — drop the orphaned cart so its items can't be
        // resurrected into a new order when the table is re-selected.
        delete cartsByTable.current[k]
        delete cartStartTime.current[k]
        delete sentQtyByCart.current[k]
      }
      return changed ? next : prev
    })
  }, [])

  const loadMenuData = useCallback(async () => {
    const [cats, items, tiers] = await Promise.all([
      window.api.menu.getCategories(),
      window.api.menu.getItems(),
      window.api.menu.getAllTiers?.() || {},
    ])
    const uniqueCategories = Array.from(
      new Map(cats.map(cat => [cat.id, cat])).values()
    )
    // Show every category that actually has menu items, except the vestigial
    // liquor-family categories (Whisky/Rum/Beer/Vodka/Wine/Brandy/Gin/Other) —
    // liquor is browsed via the single "Liquor" tab + family sub-nav. This
    // surfaces the imported client food categories without hardcoding names.
    const catsWithItems = new Set(items.map(i => i.category_id))
    const mainCategories = uniqueCategories.filter(cat =>
      catsWithItems.has(cat.id) && !LIQUOR_FAMILY_ORDER.includes(cat.name)
    )
    setCategories(mainCategories)
    setAllMenuItems(items)
    setMenuTiers(tiers && typeof tiers === 'object' ? tiers : {})
    checkPreparable(items)
  }, [])

  // Check recipe availability for food items in the background — non-blocking.
  // preparable===0 means recipe-bound but unmakeable -> grey out + NO STOCK.
  const checkPreparable = async (items) => {
    const map = {}
    const foodItems = items.filter(i => i.is_available && !i.is_liquor)
    await Promise.all(foodItems.map(async i => {
      try {
        const res = await window.api.recipes.preparable(i.id)
        map[i.id] = res?.preparable ?? null
      } catch { map[i.id] = null }
    }))
    setPreparableMap(map)
  }

  const loadTodayStats = useCallback(async () => {
    const stats = await window.api.billing.getTodayStats()
    setTodayStats(stats)
  }, [])

  const loadLowStockCounts = useCallback(async () => {
    const barLow = await window.api.inventory.getAll('liquor').then(items => items.filter(i => i.current_stock <= i.min_stock_level).length)
    const kitchenLow = await window.api.inventory.getAll('kitchen').then(items => items.filter(i => i.current_stock <= i.min_stock_level).length)
    setLowStockCounts({ bar: barLow, kitchen: kitchenLow })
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

  const syncAll = useCallback(async () => {
    await Promise.all([loadTables(), loadMenuData(), loadTodayStats(), loadLowStockCounts(), loadLowCounterCount(), loadQuickOrders()])
    setLastUpdated(Date.now())
  }, [loadTables, loadMenuData, loadTodayStats, loadLowStockCounts, loadLowCounterCount, loadQuickOrders])

  // Initial load
  useEffect(() => {
    const init = async () => {
      await Promise.all([loadTables(), loadMenuData(), loadTodayStats()])
    }
    init()
  }, [loadTables, loadMenuData, loadTodayStats])

  // Instant refresh on ANY order/bill/table mutation — polling is the
  // fallback, not the primary path (was why settled tiles looked stuck).
  useEffect(() => {
    const off = window.api.tables?.onChanged?.(loadTables)
    return () => { if (typeof off === 'function') off() }
  }, [loadTables])

  // Dead-order liveness — a bill voided while this cart is open leaves the
  // order 'cancelled' underneath it (items still render). Poll the real
  // status whenever the host mutates and show the dead banner instead of
  // letting Generate Bill throw.
  useEffect(() => {
    const check = async () => {
      if (!currentOrderId || generatedBillId) { setDeadOrder(null); return }
      try {
        const o = await window.api.orders.statusOf(currentOrderId)
        if (!o || !o.id) { setDeadOrder(null); return }
        if (['open', 'held', 'kot_sent', 'bar_sent'].includes(o.status)) {
          setDeadOrder(null)
        } else {
          setDeadOrder({ orderId: currentOrderId, status: o.status })
        }
      } catch (_) { /* advisory — never break the cart */ }
    }
    check()
    const off = window.api.tables?.onChanged?.(check)
    return () => { if (typeof off === 'function') off() }
  }, [currentOrderId, generatedBillId])

  // Detach the dead order — the table-keyed cart stays; the next Generate
  // Bill mints a fresh order that links the voided bill automatically.
  const handleDeadOrderRebill = () => {
    if (cartKey) delete sentQtyByCart.current[cartKey]
    setCurrentOrderId(null)
    setDeadOrder(null)
  }
  const handleDeadOrderClear = () => {
    setLocalCart([])
    if (cartKey) {
      cartsByTable.current[cartKey] = []
      delete sentQtyByCart.current[cartKey]
    }
    setCurrentOrderId(null)
    setDeadOrder(null)
  }

  // Load bartenders once — for assigning bar orders
  useEffect(() => {
    window.api.bar.getBartenders().then(list => {
      const arr = Array.isArray(list) ? list : []
      setBartenders(arr)
      if (user?.id && arr.some(b => b.id === user.id)) setSelectedBartender(user.id)
      else if (arr.length > 0) setSelectedBartender(arr[0].id)
    }).catch(() => {})
  }, [user?.id])

  // Cart storage key — table id for dine-in, order type for quick bills
  const cartKey = selectedTable ? selectedTable.id : quickBill

  // Load persisted order state when table or quick-bill context selected
  useEffect(() => {
    let cancelled = false

    const restoreTableState = async () => {
      if (!selectedTable && !quickBill) {
        setLocalCart([])
        setGeneratedBillId(null)
        setGeneratedBillNumber(null)
        setCurrentOrderId(null)
        setCustomerForm({ customer_name: '', customer_phone: '', delivery_address: '' })
        setBillPayments(null)
        return
      }

      hydratingOrderRef.current = true
      // Context (re)load — any previous '+ New Order' intent no longer
      // applies. startNewOrder re-sets it explicitly when needed.
      newOrderIntentRef.current = false

      const key = selectedTable ? selectedTable.id : quickBill
      let restoredCart = cartsByTable.current[key] || []
      let restoredBillId = null
      let restoredBillNumber = null
      let restoredOrderId = null

      // '+ New Bill' intent issued for this table (right-click → New Bill):
      // skip restoring the existing order and open a fresh cart. The cart
      // sync then creates a second order via allow_additional.
      if (selectedTable && newOrderForTableRef.current === selectedTable.id) {
        newOrderForTableRef.current = null
        newOrderIntentRef.current = true
        cartsByTable.current[key] = []
        delete sentQtyByCart.current[key]
        setCurrentOrderId(null)
        setGeneratedBillId(null)
        setGeneratedBillNumber(null)
        setBillPayments(null)
        setLocalCart([])
        hydratingOrderRef.current = false
        return
      }

      // Multi-bill table — more than one active order/bill means the
      // cashier must explicitly pick which one to open (or start a new
      // order for a second party at the same table).
      if (selectedTable) {
        try {
          const activeOrders = await window.api.orders.getTableOrders(selectedTable.id)
          if (!cancelled && activeOrders && activeOrders.length > 1) {
            // Clean slate before showing the picker — cart/order refs from
            // the previously-selected context must never sync into this
            // table's orders (dismissing the picker used to leave them
            // bound to the wrong cartKey and could even cancel the wrong
            // order via the sync debounce).
            cartsByTable.current[key] = []
            delete sentQtyByCart.current[key]
            setLocalCart([])
            setCurrentOrderId(null)
            setGeneratedBillId(null)
            setGeneratedBillNumber(null)
            setBillPayments(null)
            setTableOrdersList(activeOrders)
            setShowTableBills(true)
            hydratingOrderRef.current = false
            return
          }
        } catch (e) {
          // Fall through to the single-order restore path
        }
      }

      if (quickBill) {
        // Table-less quick order: hydrate from latest active quick order
        try {
          const quickOrder = await window.api.orders.getActiveQuickBill(quickBill)
          if (!cancelled && quickOrder?.id) {
            setCustomerForm({
              customer_name: quickOrder.customer_name || '',
              customer_phone: quickOrder.customer_phone || '',
              delivery_address: quickOrder.delivery_address || '',
            })
            if (quickOrder.status === 'billed') {
              const bill = await window.api.billing.getBillByOrder(quickOrder.id)
              if (!cancelled && bill?.id) {
                restoredBillId = bill.id
                restoredBillNumber = bill.bill_number
                restoredOrderId = bill.order_id
                restoredCart = bill.items || []
                if (!billedToastShownRef.current.has(bill.id)) {
                  billedToastShownRef.current.add(bill.id)
                  toast.info(`Bill ${bill.bill_number} found - select payment to complete`)
                }
              }
            } else {
              restoredOrderId = quickOrder.id
              restoredCart = (quickOrder.items || []).map(item => ({
                menu_item_id: item.menu_item_id,
                item_name: item.item_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
                original_price: item.original_price ?? null,
                price_overridden: item.price_overridden ?? 0,
              }))
              if (!cartStartTime.current[key]) {
                cartStartTime.current[key] = quickOrder.created_at || new Date().toISOString()
              }
            }
          }
        } catch (e) {
          // Ignore recovery errors
        }
      } else {
        const selectedTableStatus = selectedTable.order_status
          ? selectedTable.order_status === 'billed' ? 'billing' : 'occupied'
          : selectedTable.status

        if (selectedTableStatus === 'billing') {
          try {
            const bill = await window.api.billing.getBilledOrder(selectedTable.id)
            if (!cancelled && bill?.id) {
              restoredBillId = bill.id
              restoredBillNumber = bill.bill_number
              restoredOrderId = bill.order_id
              restoredCart = bill.items || []
              if (!billedToastShownRef.current.has(bill.id)) {
                billedToastShownRef.current.add(bill.id)
                toast.info(
                  `Bill ${bill.bill_number} found - select payment to complete`
                )
              }
            }
          } catch (e) {
            // Ignore recovery errors
          }
        } else {
          try {
            const openOrder = await window.api.orders.getActiveByTable(selectedTable.id)
            if (!cancelled && openOrder?.id) {
              restoredOrderId = openOrder.id
              restoredCart = (openOrder.items || []).map(item => ({
                menu_item_id: item.menu_item_id,
                item_name: item.item_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
                original_price: item.original_price ?? null,
                price_overridden: item.price_overridden ?? 0,
              }))
              if (!cartStartTime.current[key]) {
                cartStartTime.current[key] = openOrder.created_at || new Date().toISOString()
              }
            }
          } catch (e) {
            // Ignore recovery errors
          }
        }
      }

      if (cancelled) return

      cartsByTable.current[key] = restoredCart
      // Items restored from a persisted order were already dispatched (or are
      // being billed) — merge into the sent map so Send doesn't duplicate them.
      if (restoredOrderId) {
        const sentMap = sentQtyByCart.current[key] || {}
        for (const i of restoredCart) {
          const k = i.line_key || i.menu_item_id
          sentMap[k] = Math.max(sentMap[k] || 0, i.quantity)
        }
        sentQtyByCart.current[key] = sentMap
      }
      setCurrentOrderId(restoredOrderId)
      setGeneratedBillId(restoredBillId)
      setGeneratedBillNumber(restoredBillNumber)
      setLocalCart(restoredCart)
      // Partially paid bills reopened here show their payment progress.
      if (restoredBillId) refreshBillPayments(restoredBillId)
      else setBillPayments(null)

      hydratingOrderRef.current = false
      setTimeout(() => searchInputRef.current?.focus(), 100)
    }

    restoreTableState().finally(() => {
      if (!cancelled) {
        hydratingOrderRef.current = false
      }
    })

    return () => {
      cancelled = true
    }
  }, [selectedTable, quickBill])

  // Reload menu data when window regains focus (e.g., after adding menu items)
  useEffect(() => {
    const handleFocus = () => {
      loadMenuData()
    }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [loadMenuData])

  // Real-time sync every 15 seconds
  useEffect(() => {
    const sync = async () => {
      await Promise.all([loadTables(), loadTodayStats(), loadLowStockCounts(), loadLowCounterCount()])
      setLastUpdated(Date.now())
    }
    sync()
    intervalRef.current = setInterval(() => { if (document.visibilityState === 'visible') sync() }, 15000)
    const onVisible = () => { if (document.visibilityState === 'visible') sync() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(intervalRef.current); document.removeEventListener('visibilitychange', onVisible) }
  }, [loadTables, loadTodayStats, loadLowStockCounts, loadLowCounterCount])

  // TopBar: Clock update every minute
  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 60000)
    return () => clearInterval(interval)
  }, [])

  // TopBar: Load current shift on mount
  useEffect(() => {
    const loadCurrentShift = async () => {
      try {
        const shift = await window.api.shifts.getCurrent()
        setCurrentShift(shift)
      } catch (e) {
        console.error('Error loading shift:', e)
      }
    }
    loadCurrentShift()
  }, [])

  // TopBar: Click outside to close utility tools
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (utilRef.current && !utilRef.current.contains(e.target)) {
        setActiveUtil(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Escape key handler for all custom (non-Modal) overlays
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key !== 'Escape') return
      if (showPayModal) return
      if (contextMenu) { setContextMenu(null); return }
      if (showHeldModal) { setShowHeldModal(false); return }
      if (showShiftCloseModal) { setShowShiftCloseModal(false); return }
      if (showEditTableModal) { setShowEditTableModal(false); return }
      if (showAddTableModal) { setShowAddTableModal(false); return }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [contextMenu, showHeldModal, showShiftCloseModal, showEditTableModal, showAddTableModal, showPayModal])

  // TopBar: Fetch quick stats when stats panel opens
  useEffect(() => {
    if (activeUtil === 'stats') {
      setStatsLoading(true)
      Promise.all([
        window.api.billing.getTodayStats(),
        window.api.reports.dashboard(),
      ]).then(([ts, dash]) => {
        setQuickStats({ todayStats: ts, dashData: dash })
        setStatsLoading(false)
      }).catch(() => setStatsLoading(false))
    }
  }, [activeUtil])

  // Keep a ref in sync with latest state so the barcode listener (registered once) always reads fresh values
  useEffect(() => {
    scannerStateRef.current = { selectedTable, quickBill, localCart, showPayModal, generatedBillId, allMenuItems, menuTiers, mrpMode, barcodeEnabled: settings.barcode_scanner_enabled !== 'false' }
  })

  // Barcode scanner listener (HID keyboard emulation) — registered ONCE, reads state via refs
  useEffect(() => {
    const handleKeyDown = async (e) => {
      const { showPayModal, selectedTable, quickBill, localCart, generatedBillId, allMenuItems, menuTiers, mrpMode, barcodeEnabled } = scannerStateRef.current
      if (!barcodeEnabled) return

      // Skip if any modal is open
      if (showPayModal) return

      // Ignore if user is typing in an input field
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return

      // Barcode scanners send rapid keystrokes ending with Enter
      if (e.key === 'Enter') {
        if (barcodeBufferRef.current.length >= 3) {
          // Process barcode
          const barcode = barcodeBufferRef.current.trim()
          barcodeBufferRef.current = ''
          setScannerActive(true)

          try {
            const item = await window.api.menu.findByBarcode(barcode)
            if (item) {
              // Add item to cart
              if (!selectedTable && !quickBill) {
                toast.error('Please select a table first')
                setScannerActive(false)
                return
              }

              if (generatedBillId) {
                toast.error(
                  'Bill already generated. Complete payment first.'
                )
                setScannerActive(false)
                return
              }

              // A bottle EAN is shared by every pour variant in the family —
              // scanning it opens the size picker instead of silently adding
              // the 750ml bottle (the bartender almost always wants a peg).
              const famItems = (allMenuItems || []).filter(i => i.is_available && i.barcode && String(i.barcode) === String(item.barcode))
              if (famItems.length > 1) {
                const sorted = [...famItems].sort((a, b) => (a.peg_size_ml || 0) - (b.peg_size_ml || 0))
                setVariationModal({ brandName: getBrandName(item.name), family: item.liquor_family || item.category_name, items: sorted })
                toast.success(`Scanned ${getBrandName(item.name)} — pick a size`)
                setScannerActive(false)
                return
              }
              const existingItem = localCart.find(ci => ci.menu_item_id === item.id)
              if (existingItem) {
                setLocalCart(prev => prev.map(ci =>
                  ci.menu_item_id === item.id
                    ? { ...ci, quantity: ci.quantity + 1 }
                    : ci
                ))
              } else {
                setLocalCart(prev => [...prev, {
                  menu_item_id: item.id,
                  item_name: item.name,
                  quantity: 1,
                  unit_price: chargePrice(item, menuTiers, mrpMode),
                }])
              }
              toast.success(`Added: ${item.name}`)
            } else {
              toast.error('Item not found for barcode: ' + barcode)
            }
          } catch (err) {
            toast.error('Barcode lookup failed: ' + err.message)
          }

          setScannerActive(false)
        } else {
          barcodeBufferRef.current = ''
        }
      } else if (e.key.length === 1) {
        // Regular character - add to buffer
        barcodeBufferRef.current += e.key
        setScannerActive(true)

        // Clear buffer after 100ms of no input (scanner timeout)
        clearTimeout(barcodeTimeoutRef.current)
        barcodeTimeoutRef.current = setTimeout(() => {
          barcodeBufferRef.current = ''
          setScannerActive(false)
        }, 100)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      clearTimeout(barcodeTimeoutRef.current)
    }
  }, []) // Registered once — state is read via scannerStateRef

  // Mirror the state + handlers the keyboard listener needs (registered once below)
  useEffect(() => {
    kbRef.current = {
      displayedItems, localCart, highlightedIdx, selectedTable, quickBill, showPayModal, generatedBillId,
      handleAddToCart, handleUpdateQty, handleSendToKitchenBar, handleGenerateBill, handleCompletePayment, handleHoldOrder,
      // Any modal/overlay open → grid keys stay out (Enter during the
      // bill-complete popup would otherwise add the first search result).
      modalOpen: !!(completedBill || showTableBills || showCustomerModal || variationModal || confirmRegenerateBill || confirmDeleteTable || confirmResetTable || resetPinTable || showHeldModal || showShiftCloseModal || showEditTableModal || showAddTableModal || contextMenu),
    }
  })

  // Cashier keyboard shortcuts — registered once, reads state via kbRef.
  // F2// search · arrows navigate grid · Enter add · +/- qty · Del remove line ·
  // F4 send KOT · F8 hold · F9 pay · F10 bill · Ctrl+T/D quick bill.
  useEffect(() => {
    const onKey = (e) => {
      const s = kbRef.current
      const tag = (e.target?.tagName || '').toLowerCase()
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable

      if (e.key === 'Escape') return // handled by the existing Escape handler

      // Pay modal open → Enter confirms payment (unless typing in a field)
      if (s.showPayModal) {
        if (e.key === 'Enter' && !typing) { e.preventDefault(); s.handleCompletePayment() }
        return
      }

      // Another modal/overlay owns the keys — never reach the menu grid.
      if (s.modalOpen) return

      // While typing in a field, only F2 (refocus search) is allowed through —
      // EXCEPT in the menu search box, where arrows move the grid highlight
      // and Enter adds the highlighted/first result.
      if (typing) {
        if (e.key === 'F2') { e.preventDefault(); searchInputRef.current?.focus(); searchInputRef.current?.select?.(); return }
        const navInSearch = e.target === searchInputRef.current &&
          (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Enter')
        if (!navInSearch) return
      }

      switch (e.key) {
        case 'F2':
          e.preventDefault(); searchInputRef.current?.focus(); searchInputRef.current?.select?.(); break
        case '/':
          e.preventDefault(); searchInputRef.current?.focus(); break
        case 'ArrowDown':
          e.preventDefault(); setHighlightedIdx(i => Math.min((i < 0 ? 0 : i + 3), s.displayedItems.length - 1)); break
        case 'ArrowUp':
          e.preventDefault(); setHighlightedIdx(i => Math.max(i - 3, 0)); break
        case 'ArrowRight':
          e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, s.displayedItems.length - 1)); break
        case 'ArrowLeft':
          e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)); break
        case 'Enter': {
          // Add highlighted item — skip if a barcode scan is mid-buffer.
          // Inside the search box, Enter with no highlight targets result 0.
          const idx = s.highlightedIdx < 0
            ? (e.target === searchInputRef.current ? 0 : -1)
            : s.highlightedIdx
          const item = idx >= 0 ? s.displayedItems[idx] : null
          if (item && barcodeBufferRef.current.length === 0) {
            e.preventDefault(); s.handleAddToCart(item)
          }
          break
        }
        case '+': case '=': {
          const last = s.localCart[s.localCart.length - 1]
          if (last) { e.preventDefault(); s.handleUpdateQty(last, 1) }
          break
        }
        case '-': case '_': {
          const last = s.localCart[s.localCart.length - 1]
          if (last) { e.preventDefault(); s.handleUpdateQty(last, -1) }
          break
        }
        case 'Delete': case 'Backspace': {
          const last = s.localCart[s.localCart.length - 1]
          if (last) {
            e.preventDefault()
            const lid = last.line_key || last.menu_item_id
            setLocalCart(prev => prev.filter(i => (i.line_key || i.menu_item_id) !== lid))
          }
          break
        }
        case 'F4': e.preventDefault(); s.handleSendToKitchenBar(); break
        case 'F8': e.preventDefault(); s.handleHoldOrder(); break
        case 'F9': e.preventDefault(); if (s.localCart.length > 0 || s.generatedBillId) setShowPayModal(true); break
        case 'F10': e.preventDefault(); s.handleGenerateBill(); break
        default:
          if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            const k = e.key.toLowerCase()
            if (k === 't') { e.preventDefault(); setSelectedTable(null); setQuickBill('takeaway') }
            else if (k === 'd') { e.preventDefault(); setSelectedTable(null); setQuickBill('delivery') }
          } else if (e.key.length === 1) {
            // Any other printable char (incl. barcode input) clears the grid highlight
            if (s.highlightedIdx >= 0) setHighlightedIdx(-1)
          }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, []) // Registered once — state via kbRef

  // Reset grid highlight when the item list changes (search/category switch)
  useEffect(() => { setHighlightedIdx(-1) }, [activeCat, search])

  // Scroll the highlighted tile into view
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-item-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  // Table restore is handled by the persisted-order effect above.

  // Update activeCartTables when table/quick-bill is selected based on saved cart
  useEffect(() => {
    if (cartKey) {
      const savedCart =
        cartsByTable.current[cartKey] || []

      // Update activeCartTables based on
      // whether table has items in its cart
      if (savedCart.length > 0) {
        updateActiveCartTables(prev =>
          new Set([...prev, cartKey])
        )
      }
      // If no items — leave activeCartTables as is
      // (other tables keep their RED status)
    }
  }, [cartKey])

  // Save cart to cartsByTable on every localCart change
  useEffect(() => {
    if (cartKey) {
      cartsByTable.current[cartKey] =
        localCart
    }
  }, [localCart, cartKey])

  // Hydrate the payments ledger whenever the pay modal opens so the
  // confirm amount always reflects the true remaining balance.
  useEffect(() => {
    if (showPayModal && generatedBillId) refreshBillPayments(generatedBillId)
  }, [showPayModal, generatedBillId])

  useEffect(() => {
    if ((!selectedTable && !quickBill) || hydratingOrderRef.current || generatedBillId) {
      return
    }

    const timer = setTimeout(async () => {
      const items = localCart.map(item => ({
        menu_item_id: item.menu_item_id,
        name: item.item_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        original_price: item.original_price ?? null,
        price_overridden: item.price_overridden ?? 0,
      }))

      if (localCart.length === 0) {
        if (currentOrderId) {
          const cancelRes = await window.api.orders.cancel(currentOrderId)
          if (cancelRes?.success) {
            setCurrentOrderId(null)
            delete sentQtyByCart.current[cartKey]
            await loadTables()
            await loadQuickOrders()
          }
        }
        return
      }

      if (!currentOrderId) {
        if (creatingOrderRef.current) return

        creatingOrderRef.current = true
        const createRes = await window.api.orders.create({
          table_id: selectedTable?.id || null,
          user_id: user?.id,
          items,
          order_type: quickBill || 'dine_in',
          allow_additional: newOrderIntentRef.current,
          customer_name: customerForm.customer_name || null,
          customer_phone: customerForm.customer_phone || null,
          delivery_address: customerForm.delivery_address || null,
        })
        creatingOrderRef.current = false

        if (createRes?.success) {
          setCurrentOrderId(createRes.orderId)
          await loadTables()
          await loadQuickOrders()
        }
        return
      }

      const riRes = await window.api.orders.replaceItems(currentOrderId, items)
      if (riRes && riRes.success === false) {
        console.error('Order sync failed:', riRes.error)
        toast.error(`Order sync failed: ${riRes.error}`)
      }
    }, 150)

    return () => clearTimeout(timer)
  }, [selectedTable, quickBill, localCart, generatedBillId, currentOrderId, user?.id, loadTables, loadQuickOrders, customerForm])

  // Update activeCartTables when cart becomes empty or has items
  useEffect(() => {
    if (cartKey) {
      if (localCart.length === 0) {
        updateActiveCartTables(prev => {
          const next = new Set(prev)
          next.delete(cartKey)
          return next
        })
      } else {
        updateActiveCartTables(prev =>
          new Set([...prev, cartKey])
        )
      }
    }
  }, [localCart, cartKey])

  // Calculations - use localCart only
  const allOrderItems = localCart

  const subtotal = localCart.reduce((s, i) => s + (i.unit_price * i.quantity), 0)
  
  // Calculate food and liquor subtotals
  const foodItems = localCart.filter(i => {
    const menuItem = allMenuItems.find(m => m.id === i.menu_item_id)
    return menuItem && (menuItem.is_liquor !== 1 && menuItem.is_liquor !== true)
  })
  
  const liquorItems = localCart.filter(i => {
    const menuItem = allMenuItems.find(m => m.id === i.menu_item_id)
    return menuItem && (menuItem.is_liquor === 1 || menuItem.is_liquor === true)
  })
  
  const foodSubtotal = foodItems.reduce((sum, i) => sum + (i.unit_price * i.quantity), 0)
  const liquorSubtotal = liquorItems.reduce((sum, i) => sum + (i.unit_price * i.quantity), 0)
  
  const discountAmount = discountType === 'percent'
    ? subtotal * (parseFloat(discountValue) || 0) / 100
    : discountType === 'fixed' ? Math.min(parseFloat(discountValue) || 0, subtotal) : 0
  const taxableAmount = subtotal - discountAmount

  // Synchronous flat-rate estimate — exact when no category tax profile is
  // mapped. Liquor is charged the configured liquor rate, NOT food GST.
  const discountRatio = subtotal > 0 ? Math.max(0, taxableAmount / subtotal) : 1
  const flatFoodTax = foodSubtotal * discountRatio * foodGst / 100
  const flatLiquorTax = liquorSubtotal * discountRatio * liquorGst / 100

  // Authoritative tax split via the same tax:compute engine the backend uses.
  // Keeps POS total = stored bill total = receipt total (incl. tax profiles).
  useEffect(() => {
    const items = localCart.map(i => {
      const mi = allMenuItems.find(m => m.id === i.menu_item_id)
      return {
        quantity: i.quantity,
        unit_price: i.unit_price,
        category_id: mi?.category_id || null,
        is_liquor: mi?.is_liquor === 1 || mi?.is_liquor === true,
      }
    })
    if (!items.length) { setTaxResult(null); return }
    let live = true
    Promise.resolve(window.api.tax?.compute?.(items, { discountAmount }))
      .then(r => { if (live && r && !r.error) setTaxResult({ total: r.total || 0, food: r.food || 0, liquor: r.liquor || 0 }) })
      .catch(() => {})
    return () => { live = false }
  }, [localCart, discountAmount, allMenuItems])

  const foodTax = taxResult ? taxResult.food : flatFoodTax
  const liquorTax = taxResult ? taxResult.liquor : flatLiquorTax
  const totalTax = taxResult ? taxResult.total : (flatFoodTax + flatLiquorTax)
  const grandTotal = taxableAmount + totalTax

  // Amount still owed on the open bill — partial collections reduce it;
  // falls back to the cart total when no ledger data is loaded yet.
  const billDue = billPayments ? billPayments.remaining : grandTotal

  // Category counts for pills
  const categoryCounts = useMemo(() => {
    const counts = {}
    allMenuItems.forEach(item => {
      if (item.is_available) {
        counts[item.category_id] = (counts[item.category_id] || 0) + 1
      }
    })
    return counts
  }, [allMenuItems])

  // Displayed items based on search and category filter
  const displayedItems = useMemo(() => {
    if (search.trim()) {
      const searchTerm = search.trim().toLowerCase()
      // Ladder order — same-brand pours read 30 → 60 → 90 → 180 ml.
      let items = mlLadderSort(allMenuItems.filter(i =>
        i.is_available && (
          matches(searchTerm, i.name, i.category_name, i.liquor_family, i.short_code) ||
          // Typed/pasted EAN lands the whole pour family (variants share
          // one barcode).
          String(i.barcode || '').startsWith(searchTerm)
        )
      ))
      // Search must price like browse — the MRP view shows the same rate
      // whether the tile was found by typing or by rail.
      if (mrpMode) {
        items = items.map(i => ({ ...i, price: chargePrice(i, menuTiers, mrpMode) }))
      }
      return items.slice(0, 60)
    }
    let items
    if (activeCat === 'all') {
      items = allMenuItems.filter(i => i.is_available)
    } else {
      items = allMenuItems.filter(i => i.category_id === activeCat && i.is_available)
    }
    // Show the price this context actually charges — MRP view swaps the
    // base rate for the sealed-bottle tier.
    if (mrpMode) {
      items = items.map(i => ({ ...i, price: chargePrice(i, menuTiers, mrpMode) }))
    }
    return items
  }, [allMenuItems, activeCat, search, menuTiers, mrpMode])

  // Get liquor category ID
  const liquorCatId = useMemo(() =>
    categories.find(c => c.name === 'Liquor')?.id
  , [categories])

  const isLiquorCategoryActive = activeCat === liquorCatId

  // Extract brand name from item name (strip size suffix)
  const getBrandName = (itemName) =>
    itemName
      .replace(' 60ml', '')
      .replace(' 90ml', '')
      .replace(' 180ml', '')
      .replace(' 330ml', '')
      .replace(' 375ml', '')
      .replace(' 500ml', '')
      .replace(' 650ml', '')
      .replace(' 750ml', '')
      .replace(' 1000ml', '')
      .trim()

  const liquorFamilyCounts = useMemo(() => {
    if (!isLiquorCategoryActive) return {}
    const counts = {}
    allMenuItems.forEach(item => {
      if (!item.is_available || item.category_id !== liquorCatId) return
      const family = normalizeLiquorFamily(item.liquor_family || item.category_name || item.name)
      counts[family] = (counts[family] || 0) + 1
    })
    return counts
  }, [allMenuItems, isLiquorCategoryActive, liquorCatId])

  const liquorItemsForDisplay = useMemo(() => {
    if (!isLiquorCategoryActive) return []
    return displayedItems.filter(item => {
      if (item.category_id !== liquorCatId) return false
      if (activeLiquorFamily === 'all') return true
      return normalizeLiquorFamily(item.liquor_family || item.category_name || item.name) === activeLiquorFamily
    })
  }, [displayedItems, isLiquorCategoryActive, liquorCatId, activeLiquorFamily])

  const groupedLiquorByFamily = useMemo(() => {
    if (!isLiquorCategoryActive) return null
    const groups = {}
    liquorItemsForDisplay.forEach(item => {
      const family = normalizeLiquorFamily(item.liquor_family || item.category_name || item.name)
      if (!groups[family]) groups[family] = {}
      const brand = getBrandName(item.name)
      if (!groups[family][brand]) groups[family][brand] = []
      groups[family][brand].push(item)
    })
    return groups
  }, [liquorItemsForDisplay, isLiquorCategoryActive])

  useEffect(() => {
    if (activeCat !== liquorCatId && activeLiquorFamily !== 'all') {
      setActiveLiquorFamily('all')
    }
  }, [activeCat, liquorCatId, activeLiquorFamily])

  // Resizing handlers
  const handleResizeStart = (e, side) => {
    setResizing(side)
    startX.current = e.clientX
    startWidths.current = { ...colWidths }
    e.preventDefault()
  }

  const handleResizeMove = useCallback((e) => {
    if (!resizing) return
    const delta = e.clientX - startX.current
    const newWidths = { ...startWidths.current }
    
    if (resizing === 'left') {
      newWidths.left = Math.max(220, Math.min(320, startWidths.current.left + delta))
    } else if (resizing === 'right') {
      newWidths.right = Math.max(200, Math.min(380, startWidths.current.right - delta))
    }
    
    saveColWidths(newWidths)
  }, [resizing, saveColWidths])

  const handleResizeEnd = () => {
    setResizing(null)
  }

  useEffect(() => {
    if (resizing) {
      window.addEventListener('mousemove', handleResizeMove)
      window.addEventListener('mouseup', handleResizeEnd)
      return () => {
        window.removeEventListener('mousemove', handleResizeMove)
        window.removeEventListener('mouseup', handleResizeEnd)
      }
    }
  }, [resizing, handleResizeMove])

  // Actions
  const handleAddToCart = useCallback((item, qty = 1) => {
    if (!selectedTable && !quickBill) {
      toast.error(t('pos.selectTableFirst'))
      return
    }
    const linePrice = chargePrice(item, menuTiers, mrpMode)
    if (!linePrice || linePrice <= 0) {
      toast.error(`"${item.name}" has no price — set it in Menu Items first`)
      return
    }
    const q = Math.max(1, Math.round(Number(qty) || 1))

    const key = selectedTable ? selectedTable.id : quickBill

    // Trigger pulse animation
    setPulsedItem(item.id)
    setTimeout(() => setPulsedItem(null), 200)

    // Add table to active cart tables
    updateActiveCartTables(prev => new Set([...prev, key]))

    // Set cart start time if this is the first item
    if (!cartsByTable.current[key] ||
        cartsByTable.current[key].length === 0) {
      cartStartTime.current[key] = new Date().toISOString()
    }

    // Immediately update local cart - no async, no waiting
    setLocalCart(prev => {
      const existing = prev.find(i => i.menu_item_id === item.id)
      if (existing) {
        return prev.map(i =>
          i.menu_item_id === item.id
            ? { ...i, quantity: i.quantity + q }
            : i
        )
      }
      return [...prev, {
        menu_item_id: item.id,
        item_name: item.name,
        unit_price: linePrice,
        quantity: q,
        category_name: item.category_name,
      }]
    })
  }, [selectedTable, quickBill, toast, t, menuTiers, mrpMode])

  // Quick Add — ad-hoc bill line. The rate applies to this bill line only;
  // nothing is written back to the menu master.
  const [quickAddForm, setQuickAddForm] = useState({ name: '', rate: '' })
  const quickAddNameRef = useRef(null)
  const quickAddRateRef = useRef(null)

  const handleQuickAdd = () => {
    if (!selectedTable && !quickBill) {
      toast.error(t('pos.selectTableFirst'))
      return
    }
    const name = quickAddForm.name.trim()
    const rate = parseFloat(quickAddForm.rate)
    if (!name) {
      toast.error('Enter item name')
      quickAddNameRef.current?.focus()
      return
    }
    if (!Number.isFinite(rate) || rate <= 0) {
      toast.error('Enter a valid rate')
      quickAddRateRef.current?.focus()
      return
    }
    const lineKey = `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setLocalCart(prev => [...prev, {
      menu_item_id: null,
      line_key: lineKey,
      item_name: name,
      quantity: 1,
      unit_price: rate,
    }])
    updateActiveCartTables(prev => new Set([...prev, cartKey]))
    if (!cartsByTable.current[cartKey] || cartsByTable.current[cartKey].length === 0) {
      cartStartTime.current[cartKey] = new Date().toISOString()
    }
    setQuickAddForm({ name: '', rate: '' })
    quickAddNameRef.current?.focus()
  }

  const searchPlaceholder = isLiquorCategoryActive
    ? 'Search whisky, rum, beer, brand...' 
    : 'Search items — matki fry, dal tadka, royal stag...'

  const handleUpdateQty = (orderItem, delta) => {
    const lineId = orderItem.line_key || orderItem.menu_item_id
    const newQty = orderItem.quantity + delta
    if (newQty <= 0) {
      if (confirmRemoveId === lineId) {
        setLocalCart(prev => prev.filter(i => (i.line_key || i.menu_item_id) !== lineId))
        clearTimeout(confirmRemoveTimerRef.current)
        setConfirmRemoveId(null)
      } else {
        setConfirmRemoveId(lineId)
        clearTimeout(confirmRemoveTimerRef.current)
        confirmRemoveTimerRef.current = setTimeout(() => setConfirmRemoveId(null), 3000)
      }
    } else {
      setLocalCart(prev => prev.map(i =>
        (i.line_key || i.menu_item_id) === lineId
          ? { ...i, quantity: newQty }
          : i
      ))
    }
  }

  // Commit an inline rate edit on a cart line (tap price → type → Enter/blur).
  // Stamps the override marker: original = the list rate the line was added
  // at (first edit only), flag set whenever the charged rate diverges.
  const commitRateEdit = (idx) => {
    const val = parseFloat(editingRateValue)
    if (Number.isFinite(val) && val >= 0) {
      setLocalCart(prev => prev.map((i, n) => {
        if (n !== idx) return i
        const orig = i.original_price ?? i.unit_price
        return { ...i, unit_price: val, original_price: orig, price_overridden: val !== orig ? 1 : 0 }
      }))
    }
    setEditingRateIdx(null)
    setEditingRateValue('')
  }



  // Send unsent items to kitchen (food) and bar (liquor). Operational only —
  // stock is consumed at billing, never here. Only the delta since the last
  // send is dispatched so repeat sends don't duplicate tickets.
  const handleSendToKitchenBar = async () => {
    if (!currentOrderId) {
      toast.info('Order is syncing — try again in a moment')
      return
    }
    const sentMap = sentQtyByCart.current[cartKey] || {}
    const delta = localCart
      .map(i => ({ ...i, sendQty: i.quantity - (sentMap[i.line_key || i.menu_item_id] || 0) }))
      .filter(i => i.sendQty > 0)
    if (delta.length === 0) {
      toast.info('Nothing new to send')
      return
    }
    const isLiquorItem = (i) => {
      const mi = allMenuItems.find(m => m.id === i.menu_item_id)
      return mi && (mi.is_liquor === 1 || mi.is_liquor === true)
    }
    const foodDelta = delta.filter(i => !isLiquorItem(i))
    const liquorDelta = delta.filter(i => isLiquorItem(i))

    const results = []
    if (foodDelta.length > 0) {
      const res = await window.api.kot.create({
        order_id: currentOrderId,
        table_id: selectedTable?.id || null,
        items: foodDelta.map(i => ({ menu_item_id: i.menu_item_id, name: i.item_name, quantity: i.sendQty })),
      })
      results.push({ type: 'KOT', res })
    }
    if (liquorDelta.length > 0) {
      const res = await window.api.bar.create({
        order_id: currentOrderId,
        table_id: selectedTable?.id || null,
        bartender_id: selectedBartender || null,
        items: liquorDelta.map(i => {
          const mi = allMenuItems.find(m => m.id === i.menu_item_id)
          return {
            menu_item_id: i.menu_item_id,
            name: i.item_name,
            quantity: i.sendQty,
            peg_size: mi?.peg_size_ml ? `${mi.peg_size_ml}ml` : '',
            unit_price: i.unit_price,
            original_price: i.original_price ?? null,
          }
        }),
      })
      results.push({ type: 'Bar', res })
    }

    const failed = results.filter(r => !r.res?.success)
    if (failed.length > 0) {
      toast.error(failed.map(r => `${r.type}: ${r.res?.error || 'failed'}`).join(' · '))
      return
    }

    // Mark sent quantities
    const next = { ...(sentQtyByCart.current[cartKey] || {}) }
    for (const i of delta) next[i.line_key || i.menu_item_id] = i.quantity
    sentQtyByCart.current[cartKey] = next
    setSentTick(t => t + 1)

    const parts = results.map(r => r.type === 'KOT' ? `KOT ${r.res.ticketNumber || ''}`.trim() : 'Bar order')
    toast.success(`Sent: ${parts.join(' + ')}`)
  }

  // Items in cart not yet sent to kitchen/bar
  const unsentCount = useMemo(() => {
    const sentMap = sentQtyByCart.current[cartKey] || {}
    return localCart.reduce((s, i) =>
      s + Math.max(0, i.quantity - (sentMap[i.line_key || i.menu_item_id] || 0)), 0)
  }, [localCart, cartKey, sentTick])

  // Any liquor items in the cart → show the bartender selector
  const hasLiquorInCart = useMemo(() =>
    localCart.some(i => allMenuItems.find(m => m.id === i.menu_item_id)?.is_liquor),
    [localCart, allMenuItems])

  const handleGenerateBill = async () => {
    await handleBillGeneration(true)
  }

  const handleSaveBill = async () => {
    await handleBillGeneration(false)
  }

  const handleBillGeneration = async (print) => {
    // In-flight lock: a second call while one is running is a duplicate.
    if (billingInFlightRef.current) return null
    billingInFlightRef.current = true
    try {
      return await _runBillGeneration(print)
    } finally {
      billingInFlightRef.current = false
    }
  }

  const _runBillGeneration = async (print) => {
    if (localCart.length === 0) {
      toast.error(t('pos.noItems'))
      return
    }

    // generatedBillId stays set until success below — clearing it on a
    // failed generate would orphan the on-screen handle to the DB bill
    // (Regenerate/Pay would disappear while the bill still exists).

    // Prepare items with inventory data
    const itemsWithInventory = localCart.map(item => {
      const menuItem = allMenuItems.find(m => m.id === item.menu_item_id)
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

    const billRes = await window.api.billing.generateBill({
      order_id: currentOrderId,
      table_id: selectedTable?.id || null,
      user_id: user?.id,
      items: itemsWithInventory,
      subtotal,
      food_subtotal: foodSubtotal,
      liquor_subtotal: liquorSubtotal,
      gst_percent: foodGst,
      gst_amount: foodTax,
      food_gst_percent: foodGst,
      food_gst_amount: foodTax,
      liquor_excise_percent: liquorGst,
      liquor_excise_amount: liquorTax,
      discount_type: discountType,
      discount_value: parseFloat(discountValue) || 0,
      discount_amount: discountAmount,
      grand_total: grandTotal,
      payment_method: paymentMethod,
      khata_customer_name: customerForm.customer_name || khataCustomerName,
      created_by: user?.id,
      // Stable key per bill attempt — a retried submission hits the
      // backend's assertUnique instead of minting a second bill.
      idempotency_key: (billIdemKeyRef.current ||= crypto.randomUUID()),
    }, print)

    if (billRes.success) {
      billIdemKeyRef.current = null // bill done — next attempt gets a fresh key
      toast.success(`Bill ${billRes.billNumber} generated!`)
      setGeneratedBillId(billRes.billId)
      setGeneratedBillNumber(billRes.billNumber)
      setCurrentOrderId(billRes.orderId)
      refreshBillPayments(billRes.billId)

      // Load khata info for this table (dine-in only)
      if (selectedTable?.id) {
        window.api.billing.getTableKhata(selectedTable.id)
          .then(info => setTableKhataInfo(info))
          .catch(() => {})
      }

      // Optimistically turn table yellow immediately (dine-in only)
      if (selectedTable?.id) {
        setTables(prev => prev.map(t =>
          t.id === selectedTable.id
            ? { ...t, status: 'billing' }
            : t
        ))
      }

      // Remove from activeCartTables since cart is now billed
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(cartKey)
        return next
      })

      await syncAll()
      if (billRes.lowCounterWarning) {
        toast.warning(`Low counter stock: ${billRes.lowCounterItems.join(', ')}`)
      }

      // Handle print result
      if (print) {
        if (billRes.printResult?.success) {
          toast.success('Receipt printed!')
        } else if (billRes.printResult?.error) {
          toast.warning('Bill generated but print failed: ' + billRes.printResult.error)
        }
      } else {
        // Show print button in toast for saved bills
        toast.info('Tap to print receipt', {
          action: {
            label: 'Print',
            onClick: () => window.api.billing.printBill(billRes.billId)
              .then(r => { if (!r.success) toast.warning('Print failed: ' + r.error) })
              .catch(err => toast.warning('Print failed: ' + err.message))
          },
          duration: 8000,
        })
      }
    } else {
      // Voided/paid-underneath errors get the dead banner, not jargon.
      if (currentOrderId && /cancelled|paid|billed|settled|closed/i.test(billRes.error || '')) {
        setDeadOrder({ orderId: currentOrderId, status: 'cancelled' })
        toast.error('This order was voided — its bill is dead. Use "New bill with same items".')
      } else {
        toast.error(billRes.error)
      }
    }
  }

  const handleCompletePayment = async () => {
    // In-flight lock — Enter + click (or double-Enter) while a payment is
    // committing must not post a second payments row.
    if (payInFlightRef.current) return
    payInFlightRef.current = true
    try {
      return await _runCompletePayment()
    } finally {
      payInFlightRef.current = false
    }
  }

  const _runCompletePayment = async () => {
    if (!generatedBillId) {
      toast.error('Please generate a bill first')
      return
    }

    const logMsg = `handleCompletePayment: State values - paymentMethod: ${paymentMethod}, paymentMethodRef.current: ${paymentMethodRef.current}, khataCustomerName: ${khataCustomerName}`
    console.log(logMsg)
    window.api?.debug?.log?.(logMsg)

    // Use ref value to guarantee the selected payment method is available
    const actualPaymentMethod = paymentMethodRef.current || 'cash'
    const actualKhataCustomerName = customerForm.customer_name || khataCustomerName || null
    const actualKhataCustomerId = customerForm.customer_id || khataCustomerId || null

    const logMsg2 = `handleCompletePayment: Sending to backend - actualPaymentMethod: ${actualPaymentMethod}, actualKhataCustomerName: ${actualKhataCustomerName}`
    console.log(logMsg2)
    window.api?.debug?.log?.(logMsg2)

    // Per-bill idempotency key — a retry after a lost response replays
    // the stored result instead of double-recording the payment.
    if (payIdemKeyRef.current?.billId !== generatedBillId) {
      payIdemKeyRef.current = { billId: generatedBillId, key: crypto.randomUUID() }
    }
    const payRes = await window.api.billing.completePayment(generatedBillId, actualPaymentMethod, actualKhataCustomerName, actualKhataCustomerId, null, payIdemKeyRef.current.key)

    if (payRes.success) {
      const paidTableId = selectedTable?.id
      const paidKey = cartKey

      // 1. Update table from backend response (reliable, no race condition)
      if (payRes.table) {
        setTables(prev => prev.map(t =>
          t.id === payRes.table.id ? payRes.table : t
        ))
      }

      // 2. Clear cart state
      setLocalCart([])
      billedToastShownRef.current.delete(generatedBillId)
      payIdemKeyRef.current = null
      setBillPayments(null)
      setGeneratedBillId(null)
      setGeneratedBillNumber(null)
      setCurrentOrderId(null)
      if (paidKey) {
        delete cartsByTable.current[paidKey]
        delete cartStartTime.current[paidKey]
        delete sentQtyByCart.current[paidKey]
      }
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(paidKey)
        return next
      })

      // 3. Close modal and clear fields
      setShowPayModal(false)
      setKhataCustomerName('')
      setKhataCustomerId(null)
      setKhataCustResults([])
      setTableKhataInfo(null)
      setCustomerForm({ customer_name: '', customer_phone: '', delivery_address: '' })

      // 4. Refresh tables and stats after payment to ensure state sync
      await syncAll()
      await loadTodayStats()

      // 4b. Settled-bill ledger — share panel + eBill must show the real
      // paid/pending split, not a single-method label.
      let settledBill = null
      try { settledBill = await window.api.billing.getBill(generatedBillId) } catch (_) {}
      const payLine = paymentSummaryLine({
        payments: settledBill?.payments,
        paidAmount: settledBill?.paid_amount,
        remaining: settledBill?.remaining,
        paymentMethod: actualPaymentMethod,
        total: grandTotal,
      })

      // 5. Deselect table/quick-bill LAST
      setSelectedTable(null)
      setQuickBill(null)

      // 6. Flash animation
      setFlashTable(paidTableId)
      setTimeout(() => setFlashTable(null), 700)

      // 7. eBill — WhatsApp the bill to the customer (quick orders with phone)
      if (quickBill && customerForm.customer_phone) {
        try {
          const digits = customerForm.customer_phone.replace(/\D/g, '')
          const waPhone = digits.length === 10 ? `91${digits}` : digits
          const lines = localCart
            .map(i => `${i.item_name} x${i.quantity} - Rs.${(i.unit_price * i.quantity).toFixed(0)}`)
            .join('\n')
          const text = encodeURIComponent(
            `${settings?.restaurant_name || 'HotelBarDost'} - Bill\n` +
            (generatedBillNumber ? `Bill ${generatedBillNumber}\n` : '') +
            `${lines}\n` +
            `Total: Rs.${grandTotal.toFixed(2)}\n` +
            `${payLine || `Paid via ${String(paymentMethod).toUpperCase()}`}\nThank you!`
          )
          window.api.app?.openExternal?.(`https://wa.me/${waPhone}?text=${text}`)
        } catch (e) {
          // eBill is best-effort — never block payment completion
        }
      }

      // 7b. Capture the completed bill for the post-payment share panel.
      setCompletedBill({
        billId: generatedBillId,
        billNumber: generatedBillNumber || null,
        grandTotal,
        paymentMethod: actualPaymentMethod,
        payments: settledBill?.payments || [],
        paidAmount: settledBill?.paid_amount ?? null,
        remaining: settledBill?.remaining ?? null,
        customerPhone: customerForm.customer_phone || null,
        customerName: customerForm.customer_name || khataCustomerName || null,
      })

      // 8. Toast
      if (paymentMethod === 'khata') {
        toast.success(
          `Khata added — ₹${grandTotal.toFixed(0)} pending` +
          (khataCustomerName ? ` for ${khataCustomerName}` : '')
        )
      } else {
        toast.success(`Payment complete! ${fmtPrice(billDue, currency)}`)
      }
    } else {
      toast.error(payRes.error)
    }
  }

  // Post-payment share actions — all post-commit and non-blocking. A share
  // failure never affects the completed bill.
  const shareText = () => buildBillShareText({
    restaurantName: settings?.restaurant_name,
    billNumber: completedBill?.billNumber || null,
    date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    total: completedBill?.grandTotal,
    paymentMethod: completedBill?.paymentMethod,
    payments: completedBill?.payments,
    paidAmount: completedBill?.paidAmount,
    remaining: completedBill?.remaining,
  })

  const sharePrint = async () => {
    if (!completedBill?.billId) return
    try { await window.api.billing.printBill(completedBill.billId) } catch (e) { toast.error(e.message) }
  }
  const shareWhatsApp = () => {
    const url = waMeUrl(completedBill?.customerPhone, shareText())
    if (!url) { toast.error('No valid customer phone for WhatsApp'); return }
    window.api.app?.openExternal?.(url)
  }
  const shareSms = () => {
    const url = smsUrl(completedBill?.customerPhone, shareText())
    if (!url) { toast.error('No valid customer phone for SMS'); return }
    window.api.app?.openExternal?.(url)
  }
  const sharePdf = async () => {
    if (!completedBill?.billId) return
    try {
      const r = await window.api.billing.toPDF(completedBill.billId)
      if (r?.success) toast.success('Bill PDF saved')
      else if (!r?.cancelled) toast.error(r?.error || 'PDF failed')
    } catch (e) { toast.error(e.message) }
  }

  const handleRegenerateBill = async (pin) => {
    if (!generatedBillId) return
    setRegenBusy(true)
    let cancelRes
    try {
      cancelRes = await window.api.billing.cancelBill(generatedBillId, { pin, reason: 'regenerate bill' })
    } catch (e) {
      cancelRes = { success: false, error: 'Void failed: ' + (e?.message || e) }
    }
    setRegenBusy(false)
    if (!cancelRes?.success) {
      setRegenPinErr(cancelRes?.error || 'Failed to void existing bill')
      return
    }
    setRegenPinErr('')
    setConfirmRegenerateBill(false)

    billedToastShownRef.current.delete(generatedBillId)
    setGeneratedBillId(null)
    setGeneratedBillNumber(null)
    setBillPayments(null)
    setCurrentOrderId(null)
    await loadTables()
    toast.success('Previous bill voided. You can generate a new bill now.')
  }

  const handleHoldOrder = async () => {
    if (localCart.length === 0) {
      toast.error(t('pos.noItems'))
      return
    }

    // Prepare items with inventory data
    const itemsWithInventory = localCart.map(item => {
      const menuItem = allMenuItems.find(m => m.id === item.menu_item_id)
      return {
        menu_item_id: item.menu_item_id,
        name: item.item_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        is_liquor: menuItem?.is_liquor === 1 || menuItem?.is_liquor === true,
        inventory_item_id: menuItem?.inventory_item_id,
        peg_size_ml: menuItem?.peg_size_ml,
      }
    })

    try {
      const res = await window.api.orders.create({
        table_id: selectedTable?.id || null,
        user_id: user?.id,
        items: itemsWithInventory,
        status: 'held',
        order_type: quickBill || 'dine_in',
        allow_additional: newOrderIntentRef.current,
        customer_name: customerForm.customer_name || null,
        customer_phone: customerForm.customer_phone || null,
        delivery_address: customerForm.delivery_address || null,
        customer_id: customerForm.customer_id || null,
      })

      if (!res.success) {
        toast.error(res.error)
        return
      }
      // Hold the order — only clear the cart once the server confirms the
      // parked state; a failed hold would otherwise orphan a live order.
      const holdRes = await window.api.orders.hold(res.orderId)
      if (holdRes && holdRes.success === false) {
        toast.error(holdRes.error || 'Could not hold order — it is still open on the table')
        return
      }

      // Clear cart
      setLocalCart([])
      delete cartsByTable.current[cartKey]
      delete sentQtyByCart.current[cartKey]
      if (quickBill) setQuickBill(null)

      toast.success('Order held successfully')
      await loadTables()
      await loadQuickOrders()
    } catch (e) {
      toast.error('Failed to hold order: ' + e.message)
    }
  }

  const loadHeldOrders = async () => {
    const held = await window.api.orders.getHeld()
    setHeldOrders(held)
    setShowHeldModal(true)
  }

  const resumeHeldOrder = async (order) => {
    const full = await window.api.orders.getById(order.id)

    // Get table object if exists
    const table = full.table_id ? tables.find(t => t.id === full.table_id) : null
    const heldQuickType = !table && ['takeaway', 'delivery'].includes(full.order_type)
      ? full.order_type
      : null

    // Clear current cart
    setLocalCart([])

    // Set selected table or quick-bill context
    if (table) {
      setQuickBill(null)
      setSelectedTable(table)
    } else if (heldQuickType) {
      setSelectedTable(null)
      setQuickBill(heldQuickType)
      setCustomerForm({
        customer_name: full.customer_name || '',
        customer_phone: full.customer_phone || '',
        delivery_address: full.delivery_address || '',
      })
    }

    // Add items to cart
    const cartItems = full.items.map(item => ({
      menu_item_id: item.menu_item_id,
      item_name: item.item_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      original_price: item.original_price ?? null,
      price_overridden: item.price_overridden ?? 0,
    }))
    setLocalCart(cartItems)

    // Save to cartsByTable using the context key directly (not state)
    const resumeKey = table ? table.id : heldQuickType
    if (resumeKey) {
      cartsByTable.current[resumeKey] = cartItems
    }

    setShowHeldModal(false)
    toast.success(`Resumed order for ${full.table_number || (heldQuickType === 'delivery' ? 'Delivery' : 'Takeaway')}`)
  }

  // Select a quick-bill context (takeaway/delivery) — mutually exclusive with tables
  const selectQuickBill = (type) => {
    setSelectedTable(null)
    setQuickBill(type)
  }

  // Save customer/delivery details onto the active quick order
  const saveCustomer = async () => {
    let customerId = customerForm.customer_id || null
    // Persist a new customer record when the operator typed details but
    // didn't pick a saved one — keeps the customers table the single source.
    if (!customerId && customerForm.customer_name.trim()) {
      try {
        const created = await window.api.customers.create({
          name: customerForm.customer_name.trim(),
          phone: customerForm.customer_phone || '',
          address: customerForm.delivery_address || '',
          permit_holder: customerForm.permit_holder,
          permit_number: customerForm.permit_number || null,
        })
        if (created?.success) customerId = created.id
      } catch { /* non-fatal — order still saves free-text fields */ }
    }
    if (currentOrderId) {
      const res = await window.api.orders.updateCustomer(currentOrderId, {
        customer_name: customerForm.customer_name || null,
        customer_phone: customerForm.customer_phone || null,
        delivery_address: customerForm.delivery_address || null,
        customer_id: customerId,
      })
      if (!res?.success) {
        toast.error(res?.error || 'Failed to save customer')
        return
      }
    }
    setCustomerForm(f => ({ ...f, customer_id: customerId }))
    // If no order exists yet, customerForm rides along on orders:create
    setShowCustomerModal(false)
    toast.success('Customer details saved')
  }


  // TopBar: Shift handler functions
  // Shift history — list past shifts with opened/closed-by
  const openShiftHistory = async () => {
    setShowShiftHistory(true); setShiftHistoryLoading(true); setShiftHistory([])
    try {
      const res = await window.api.shifts.getHistory()
      setShiftHistory(Array.isArray(res) ? res : [])
    } catch { setShiftHistory([]) }
    setShiftHistoryLoading(false)
  }

  const handleOpenShift = async () => {
    try {
      const result = await window.api.shifts.open({
        opened_by: user?.id,
        shift_name: 'Day Shift',
        opening_cash: 0,
        notes: ''
      })
      if (result.success) {
        const shift = await window.api.shifts.getCurrent()
        setCurrentShift(shift)
        toast.success('Shift opened')
      }
    } catch (e) {
      toast.error('Failed to open shift')
    }
  }

  const handleCloseShiftClick = async () => {
    if (!currentShift) return
    setLoadingShiftStats(true)
    setShowShiftCloseModal(true)
    try {
      const stats = await window.api.shifts.getStats(currentShift.id)
      setShiftStats(stats)
    } catch (e) {
      console.error('Error loading shift stats:', e)
    }
    setLoadingShiftStats(false)
  }

  const handleCloseShift = async () => {
    if (!currentShift) return
    const actualCash = parseFloat(actualClosingCash) || 0
    // Re-fetch at confirm — the modal's stats snapshot can be minutes old
    // while billing continued behind it, and cash_carried freezes into the
    // next shift's float.
    let stats = shiftStats
    try { stats = await window.api.shifts.getStats(currentShift.id) } catch (_) {}
    const expectedCash = stats
      ? (currentShift.opening_cash || 0) + (stats.cash_sales || 0) - (stats.cash_expenses || 0)
      : actualCash // Use actual as expected when stats unavailable
    const variance = stats ? actualCash - expectedCash : 0

    try {
      const result = await window.api.shifts.close(currentShift.id, {
        closed_by: user?.id,
        closing_cash: actualCash,
        expected_closing_cash: expectedCash,
        cash_variance: variance,
        cash_withdrawn: 0,
        // Carry the whole counted drawer forward — otherwise shifts:close
        // auto-resumes the next shift with a ₹0 float.
        cash_carried: actualCash,
        shift_notes: shiftNotes,
      })
      if (result.success) {
        setCurrentShift(null)
        setShowShiftCloseModal(false)
        setActualClosingCash('')
        setShiftNotes('')
        setShiftStats(null)
        toast.success('Shift closed')
      } else {
        toast.error(result.error || 'Failed to close shift')
      }
    } catch (e) {
      toast.error('Failed to close shift')
    }
  }

  // TopBar: Calculator logic functions
  const calcInput = (val) => {
    if (calcNewNum) {
      setCalcDisplay(String(val))
      setCalcNewNum(false)
    } else {
      setCalcDisplay(prev => prev === '0' ? String(val) : prev + val)
    }
  }

  const calcDecimal = () => {
    if (calcNewNum) {
      setCalcDisplay('0.')
      setCalcNewNum(false)
      return
    }
    if (!calcDisplay.includes('.')) {
      setCalcDisplay(prev => prev + '.')
    }
  }

  const calcOperation = (op) => {
    setCalcPrev(parseFloat(calcDisplay))
    setCalcOp(op)
    setCalcNewNum(true)
  }

  const calcEquals = () => {
    if (calcOp === null || calcPrev === null) return
    const curr = parseFloat(calcDisplay)
    let result
    switch (calcOp) {
      case '+': result = calcPrev + curr; break
      case '-': result = calcPrev - curr; break
      case '×': result = calcPrev * curr; break
      case '÷': result = curr !== 0 ? calcPrev / curr : 'Error'; break
      default: return
    }
    const resultStr = typeof result === 'number' ? parseFloat(result.toFixed(6)).toString() : result
    setCalcDisplay(resultStr)
    setCalcPrev(null)
    setCalcOp(null)
    setCalcNewNum(true)
  }

  const calcClear = () => {
    setCalcDisplay('0')
    setCalcPrev(null)
    setCalcOp(null)
    setCalcNewNum(true)
  }

  const calcBackspace = () => {
    if (calcDisplay.length === 1 || calcDisplay === 'Error') {
      setCalcDisplay('0')
      setCalcNewNum(true)
    } else {
      setCalcDisplay(prev => prev.slice(0, -1))
    }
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
      delete cartsByTable.current[table.id]
      delete cartStartTime.current[table.id]
      delete sentQtyByCart.current[table.id]
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(table.id)
        return next
      })
      if (selectedTable?.id === table.id) {
        setSelectedTable(null)
        setLocalCart([])
        setGeneratedBillId(null)
        setGeneratedBillNumber(null)
        setBillPayments(null)
        setCurrentOrderId(null)
      }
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
      // Move EVERY active order/bill — billed orders included (transferAll
      // covers the multi-bill case; single-order transfer used to strand them).
      const r = await window.api.orders.transferAll(src.id, targetTable.id)
      if (!r?.success) {
        if (r?.error !== 'No active orders on source table') {
          toast.error(r?.error || 'Transfer failed'); return
        }
        // Cart-only table — no persisted orders; the moved carts below drive
        // the tile (occupied/billing are order-derived, not settable).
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
      if (selectedTable?.id === src.id) setSelectedTable(targetTable)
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
  const handleMergeTable = async (targetTable, pin) => {
    const src = mergeSource
    if (!src || !targetTable) return
    if (targetTable.id === src.id) { setMergeSource(null); return }
    // Bills voided so far — restored automatically if the merge aborts
    // partway, so a failed merge never leaves a party bill-less.
    const voidedBills = []
    const restoreVoids = async () => {
      for (const id of voidedBills) {
        try { await window.api.billing.unvoidBill(id, pin, 'merge aborted — restore bill') } catch {}
      }
      await loadTables()
    }
    try {
      const srcBill = await window.api.billing.getBilledOrder(src.id)
      const tgtBill = await window.api.billing.getBilledOrder(targetTable.id)
      if (!srcBill?.id) { toast.error(`${src.table_number} has no generated bill to merge`); return }
      if (!tgtBill?.id) { toast.error(`${targetTable.table_number} has no generated bill`); return }
      // Merge voids BOTH bills — owner PIN collected once via PinConfirmModal,
      // passed to each cancelBill so both voids land on the audit feed.
      if (!pin) { setMergePinTarget(targetTable); return }
      setMergePinTarget(null); setMergePinErr('')
      const c1 = await window.api.billing.cancelBill(srcBill.id, { pin, reason: `merge → ${targetTable.table_number}` })
      if (!c1?.success) { setMergePinErr(c1?.error || `Could not void ${src.table_number} bill`); setMergePinTarget(targetTable); return }
      voidedBills.push(srcBill.id)
      const c2 = await window.api.billing.cancelBill(tgtBill.id, { pin, reason: `merge ← ${src.table_number}` })
      if (!c2?.success) {
        await restoreVoids()
        toast.error(c2?.error || `Could not void ${targetTable.table_number} bill`)
        return
      }
      voidedBills.push(tgtBill.id)

      const mergedItems = [...(tgtBill.items || []), ...(srcBill.items || [])]
      const itemsWithInventory = mergedItems.map(item => {
        const menuItem = allMenuItems.find(m => m.id === item.menu_item_id)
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
        .filter(i => { const m = allMenuItems.find(x => x.id === i.menu_item_id); return m && !(m.is_liquor === 1 || m.is_liquor === true) })
        .reduce((s, i) => s + i.unit_price * i.quantity, 0)
      const mLiq = mSub - mFood
      const taxItems = mergedItems.map(i => {
        const mi = allMenuItems.find(m => m.id === i.menu_item_id)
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
        idempotency_key: (mergeIdemKeyRef.current ||= crypto.randomUUID()),
      }, false)
      if (!billRes?.success) {
        await restoreVoids()
        toast.error((billRes?.error || 'Merged bill failed to generate') + ' — original bills restored')
        return
      }

      // Clear stale cart state for both tables — the target restores from
      // the new bill on selection.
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
      mergeIdemKeyRef.current = null // merge bill done — next merge gets a fresh key
      toast.success(`Merged ${src.table_number} → ${targetTable.table_number} · Bill ${billRes.billNumber}`)
      await loadTables()
      // Navigate to the merged bill — fresh object ref forces the restore
      // effect even if the target was already selected.
      setSelectedTable({ ...targetTable })
    } catch (e) {
      await restoreVoids()
      toast.error('Merge failed: ' + e.message)
    }
  }

  // Multi-order picker — open the chosen order/bill. Each order restores
  // independently; nothing about the other orders is touched.
  const openTableOrder = async (o) => {
    setShowTableBills(false)
    newOrderIntentRef.current = false
    const key = selectedTable?.id
    if (o.order_status === 'billed' && o.bill_id) {
      try {
        const bill = await window.api.billing.getBillByOrder(o.order_id)
        if (bill?.id) {
          const cart = bill.items || []
          cartsByTable.current[key] = cart
          const sentMap = sentQtyByCart.current[key] || {}
          for (const i of cart) { const k = i.line_key || i.menu_item_id; sentMap[k] = Math.max(sentMap[k] || 0, i.quantity) }
          sentQtyByCart.current[key] = sentMap
          setCurrentOrderId(bill.order_id)
          setGeneratedBillId(bill.id)
          setGeneratedBillNumber(bill.bill_number || null)
          setLocalCart(cart)
          refreshBillPayments(bill.id)
        }
      } catch (e) { toast.error(e.message) }
    } else {
      try {
        const order = await window.api.orders.getById(o.order_id)
        if (order?.id) {
          const cart = (order.items || []).map(item => ({
            menu_item_id: item.menu_item_id,
            item_name: item.item_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
            original_price: item.original_price ?? null,
            price_overridden: item.price_overridden ?? 0,
          }))
          cartsByTable.current[key] = cart
          const sentMap = sentQtyByCart.current[key] || {}
          for (const i of cart) { const k = i.line_key || i.menu_item_id; sentMap[k] = Math.max(sentMap[k] || 0, i.quantity) }
          sentQtyByCart.current[key] = sentMap
          setCurrentOrderId(order.id)
          setGeneratedBillId(null)
          setGeneratedBillNumber(null)
          setBillPayments(null)
          setLocalCart(cart)
        }
      } catch (e) { toast.error(e.message) }
    }
  }

  // Explicit '+ New Order' intent — the ONLY path that may create a second
  // order on an occupied table (separate bill for a different party).
  const startNewOrder = () => {
    setShowTableBills(false)
    newOrderIntentRef.current = true
    const key = selectedTable?.id
    cartsByTable.current[key] = []
    delete sentQtyByCart.current[key]
    setCurrentOrderId(null)
    setGeneratedBillId(null)
    setGeneratedBillNumber(null)
    setBillPayments(null)
    setLocalCart([])
  }

  const tableStats = {
    available: tables.filter(t => t.status === 'available').length,
    occupied: tables.filter(t => t.status === 'occupied').length,
    billing: tables.filter(t => t.status === 'billing').length,
    reserved: tables.filter(t => t.status === 'reserved').length,
  }

  const liveOrderValue = tables.reduce((sum, t) => sum + (t.current_bill || 0), 0)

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
    return Object.values(groups)
  }, [tables])

  const handleViewMode = (mode) => {
    setViewMode(mode)
    try { localStorage.setItem('samindra_pos_view_mode', mode) } catch {}
  }

  // Shared per-table display state used by both tile and list renderers
  const getTableDisplay = (table) => {
    const isSelected = selectedTable?.id === table.id
    const hasLocalCart = activeCartTables.has(table.id)
    const derivedStatus = table.order_status
      ? table.order_status === 'billed' ? 'billing' : 'occupied'
      : table.status
    const localStatus = hasLocalCart && derivedStatus !== 'billing'
      ? 'occupied'
      : derivedStatus
    return {
      isSelected,
      derivedStatus,
      localStatus,
      statusStyle: TABLE_STATUS_COLORS[localStatus] || TABLE_STATUS_COLORS.available,
      textStyle: TABLE_STATUS_TEXT[localStatus] || TABLE_STATUS_TEXT.available,
    }
  }

  const openTableContextMenu = (e, table) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, table })
  }

  const renderTableTile = (table) => {
    const { isSelected, derivedStatus, localStatus, statusStyle, textStyle } = getTableDisplay(table)
    const itemCount = Number(table.item_count || 0)
    return (
      <div
        key={table.id}
        onClick={() => { setQuickBill(null); setSelectedTable(table) }}
        onContextMenu={(e) => openTableContextMenu(e, table)}
        onMouseEnter={() => setHoveredTable(table.id)}
        onMouseLeave={() => setHoveredTable(null)}
        className={`${statusStyle} ${isSelected ? 'shadow-[0_0_0_3px_#fff,0_0_0_5px_#111827]' : ''} ${flashTable === table.id ? 'success-flash' : ''} rounded-xl p-2 cursor-pointer transition-all relative`}
        style={{
          minHeight: '80px',
          transition: 'transform 0.15s ease, box-shadow 0.15s ease',
          transform: hoveredTable === table.id && !isSelected ? 'translateY(-2px)' : 'translateY(0)',
          boxShadow: hoveredTable === table.id && !isSelected
            ? '0 6px 16px rgba(0,0,0,0.12)'
            : isSelected
              ? '0 0 0 3px #fff, 0 0 0 5px #111827'
              : '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <div
          onContextMenu={(e) => openTableContextMenu(e, table)}
          style={{ width: '100%', height: '100%' }}
        >
          <div className="font-bold" style={{ color: textStyle.color, fontSize: '14px' }}>{table.table_number}</div>
          <div className="h-px my-1" style={{ backgroundColor: localStatus === 'available' ? '#e5e7eb' : 'rgba(255,255,255,0.3)' }}></div>
          <div className="font-semibold" style={{ color: textStyle.color, fontSize: '11px' }}>
            {itemCount > 0
              ? `${itemCount} ITEM${itemCount !== 1 ? 'S' : ''}`
              : `${table.capacity} seats · ${localStatus}`}
          </div>
          {derivedStatus === 'billing' && (
            <span style={{
              display: 'inline-block',
              background: 'rgba(255,255,255,0.25)',
              color: '#fff',
              fontSize: '9px',
              fontWeight: '800',
              padding: '2px 6px',
              borderRadius: '4px',
              marginTop: '2px',
              letterSpacing: '0.05em',
              border: '1px solid rgba(255,255,255,0.4)',
            }}>
              BILL READY
            </span>
          )}
          {table.current_bill > 0 && (
            <div style={{
              fontWeight: '700',
              fontSize: '13px',
              color: localStatus === 'available' ? '#111827' : '#fff',
              marginTop: '2px',
            }}>
              {fmtPrice(table.current_bill, currency)}
            </div>
          )}
          {localStatus === 'occupied' && cartStartTime.current[table.id] && (
            <div style={{
              fontSize: '10px',
              color: 'rgba(255,255,255,0.85)',
              marginTop: '2px',
            }}>
              {formatDistanceToNow(
                parseISO(cartStartTime.current[table.id]),
                { addSuffix: true }
              )}
            </div>
          )}
          {derivedStatus === 'billing' && table.order_created_at && (
            <div style={{
              fontSize: '10px',
              color: 'rgba(255,255,255,0.85)',
              marginTop: '2px',
            }}>
              {formatDistanceToNow(
                parseISO(table.order_created_at),
                { addSuffix: true }
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  const renderTableRow = (table) => {
    const { isSelected, derivedStatus, localStatus, textStyle } = getTableDisplay(table)
    const itemCount = Number(table.item_count || 0)
    const statusDot = {
      available: '#9ca3af', occupied: '#059669', billing: '#dc2626',
      reserved: '#2563eb', inactive: '#d1d5db',
    }[localStatus] || '#9ca3af'
    return (
      <div
        key={table.id}
        onClick={() => { setQuickBill(null); setSelectedTable(table) }}
        onContextMenu={(e) => openTableContextMenu(e, table)}
        className={`flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer border transition-colors ${
          isSelected ? 'bg-amber-50 border-amber-400' : 'bg-white border-gray-200 hover:border-amber-300'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: statusDot, flexShrink: 0 }} />
          <span className="font-bold text-sm text-gray-900">{table.table_number}</span>
          <span className="text-[11px] text-gray-500 uppercase">{localStatus}</span>
          {derivedStatus === 'billing' && (
            <span className="text-[10px] font-extrabold text-red-700 bg-red-100 border border-red-300 rounded px-1">BILL</span>
          )}
          {table.bill_requested ? (
            <span className="text-[10px] font-extrabold text-amber-800 bg-amber-200 border border-amber-400 rounded px-1">BILL ASKED</span>
          ) : null}
        </div>
        <div className="text-right flex-shrink-0">
          {itemCount > 0 ? (
            <>
              <div className="text-[11px] font-semibold text-gray-500">{itemCount} ITEM{itemCount !== 1 ? 'S' : ''}</div>
              <div className="text-xs font-bold text-gray-900">{fmtPrice(table.current_bill, currency)}</div>
            </>
          ) : (
            <span className="text-[11px] font-bold text-emerald-600">FREE</span>
          )}
        </div>
      </div>
    )
  }

  // TopBar: Computed time values
  const timeFmt = time.toLocaleTimeString('en-IN', {
    hour: '2-digit', minute: '2-digit', hour12: true
  })
  const dateFmt = time.toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short'
  })

  // TopBar: Computed values for shift modal — must mirror handleCloseShift's
  // recorded formula (opening + cash sales − cash expenses), or the cashier
  // counts against an inflated expectation.
  const expectedClosingCash = (currentShift?.opening_cash || 0) + (shiftStats?.cash_sales || 0) - (shiftStats?.cash_expenses || 0)
  const actualCash = parseFloat(actualClosingCash) || 0
  const variance = actualCash - expectedClosingCash
  const isShortfall = variance < 0
  const isLargeShortfall = isShortfall && Math.abs(variance) > 100

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Header with TopBar features */}
      <div style={{
        background: '#fff',
        borderBottom: '1px solid #e5e7eb',
        padding: '0 16px',
        height: '56px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexShrink: 0,
      }}>
        {/* Left — Title */}
        <div>
          <h1 style={{
            fontSize: '15px',
            fontWeight: '700',
            color: '#111827',
            lineHeight: 1,
          }}>
            {t('nav.tablesPos')}
          </h1>
          <div style={{
            fontSize: '11px',
            color: '#6b7280',
            marginTop: '2px',
          }}>
            HotelBarDost Bar & Restaurant
          </div>
        </div>

        {/* Right — All controls */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}>

          {/* Refresh button */}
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

          {/* Shift button */}
          {currentShift ? (
            <button
              onClick={handleCloseShiftClick}
              style={{
                display: 'flex', alignItems: 'center',
                gap: '5px', padding: '6px 10px',
                borderRadius: '8px',
                border: '1.5px solid #bbf7d0',
                background: '#f0fdf4', color: '#15803d',
                fontSize: '12px', fontWeight: '700',
                cursor: 'pointer',
              }}
            >
              <div style={{
                width: '6px', height: '6px',
                borderRadius: '50%',
                background: '#16a34a',
              }} />
              {currentShift.shift_name || 'Shift Open'}
              <Square size={11} />
            </button>
          ) : (
            <button
              onClick={handleOpenShift}
              style={{
                display: 'flex', alignItems: 'center',
                gap: '5px', padding: '6px 10px',
                borderRadius: '8px',
                border: '1.5px solid #fde68a',
                background: '#fef9c3', color: '#92400e',
                fontSize: '12px', fontWeight: '700',
                cursor: 'pointer',
              }}
            >
              <Play size={11} />
              Open Shift
            </button>
          )}

          {/* Shift history */}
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

          {/* Language toggle */}
          <button
            onClick={toggleLang}
            style={{
              display: 'flex', alignItems: 'center',
              borderRadius: '8px', overflow: 'hidden',
              border: '1.5px solid #e5e7eb',
              background: '#f9fafb', cursor: 'pointer',
              fontSize: '11px', fontWeight: '700',
            }}
          >
            <span style={{
              padding: '5px 8px',
              background: lang === 'en'
                ? '#f59e0b' : 'transparent',
              color: lang === 'en' ? '#fff' : '#6b7280',
            }}>EN</span>
            <span style={{
              padding: '5px 8px',
              background: lang === 'mr'
                ? '#f59e0b' : 'transparent',
              color: lang === 'mr' ? '#fff' : '#6b7280',
            }}>मर</span>
          </button>

          {/* Utility tools */}
          <div ref={utilRef} style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}>
            {/* 4 tool buttons */}
            {[
              { key: 'calculator', Icon: Calculator, title: 'Calculator' },
              { key: 'change', Icon: ArrowLeftRight, title: 'Change Calculator' },
              { key: 'pegs', Icon: Wine, title: 'Pegs Calculator' },
              { key: 'stats', Icon: TrendingUp, title: 'Quick Stats' },
            ].map(({ key, Icon, title }) => (
              <button
                key={key}
                onClick={() => setActiveUtil(activeUtil === key ? null : key)}
                title={title}
                style={{
                  width: '40px', height: '40px',
                  borderRadius: '9px',
                  border: '1.5px solid',
                  borderColor: activeUtil === key
                    ? '#f59e0b' : '#e5e7eb',
                  background: activeUtil === key
                    ? '#fef3c7' : '#f9fafb',
                  color: activeUtil === key
                    ? '#92400e' : '#6b7280',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon size={13} />
              </button>
            ))}

            {/* Calculator panel */}
            {activeUtil === 'calculator' && (
              <div style={{
                position: 'absolute', top: '40px', right: '0', width: '280px',
                background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
              }}>
                <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Calculator</div>
                <div style={{ background: '#111827', borderRadius: '8px', padding: '10px 14px', textAlign: 'right', marginBottom: '10px', minHeight: '52px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  {calcOp && <div style={{ fontSize: '11px', color: '#6b7280' }}>{calcPrev} {calcOp}</div>}
                  <div style={{ fontSize: calcDisplay.length > 10 ? '16px' : '22px', fontWeight: '700', color: '#fff', fontFamily: 'monospace', wordBreak: 'break-all' }}>{calcDisplay}</div>
                </div>
                {[
                  ['C', '⌫', '%', '÷'],
                  ['7', '8', '9', '×'],
                  ['4', '5', '6', '-'],
                  ['1', '2', '3', '+'],
                  ['00', '0', '.', '='],
                ].map((row, ri) => (
                  <div key={ri} style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '6px', marginBottom: '6px' }}>
                    {row.map(btn => {
                      const isOp = ['÷','×','-','+'].includes(btn)
                      const isEq = btn === '='
                      const isClear = btn === 'C'
                      const isBack = btn === '⌫'
                      return (
                        <button
                          key={btn}
                          onClick={() => {
                            if (btn === 'C') calcClear()
                            else if (btn === '⌫') calcBackspace()
                            else if (btn === '=') calcEquals()
                            else if (isOp) calcOperation(btn)
                            else if (btn === '.') calcDecimal()
                            else if (btn === '%') setCalcDisplay(prev => String(parseFloat(prev) / 100))
                            else calcInput(btn)
                          }}
                          style={{
                            padding: '10px 0', borderRadius: '8px', border: 'none', fontSize: '14px', fontWeight: '600', cursor: 'pointer',
                            background: isEq ? '#f59e0b' : isClear ? '#fee2e2' : isBack ? '#f3f4f6' : isOp ? '#fef3c7' : '#f9fafb',
                            color: isEq ? '#000' : isClear ? '#dc2626' : '#111827',
                          }}
                        >{btn}</button>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}

            {/* Change Calculator panel */}
            {activeUtil === 'change' && (
              <div style={{
                position: 'absolute', top: '40px', right: '0', width: '280px',
                background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
              }}>
                <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Change Calculator</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Bill Amount (₹)</label>
                    <input
                      type="number" placeholder="0" value={billAmt}
                      onChange={e => setBillAmt(e.target.value)}
                      style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '16px', fontWeight: '700', fontFamily: 'monospace', outline: 'none', boxSizing: 'border-box' }}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Customer Gave (₹)</label>
                    <input
                      type="number" placeholder="0" value={givenAmt}
                      onChange={e => setGivenAmt(e.target.value)}
                      style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '16px', fontWeight: '700', fontFamily: 'monospace', outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>
                  <div style={{
                    background: (() => {
                      const bill = parseFloat(billAmt)
                      const given = parseFloat(givenAmt)
                      if (!isNaN(bill) && !isNaN(given) &&
                          bill > 0 && given > 0) {
                        const change = given - bill
                        return change < 0 ? '#fee2e2' : '#f0fdf4'
                      }
                      return '#f9fafb'
                    })(),
                    border: '1.5px solid', borderColor: (() => {
                      const bill = parseFloat(billAmt)
                      const given = parseFloat(givenAmt)
                      if (!isNaN(bill) && !isNaN(given) &&
                          bill > 0 && given > 0) {
                        const change = given - bill
                        return change < 0 ? '#dc2626' : '#16a34a'
                      }
                      return '#e5e7eb'
                    })(),
                    borderRadius: '10px', padding: '14px', textAlign: 'center', marginTop: '4px',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', marginBottom: '4px' }}>
                      {(() => {
                        const bill = parseFloat(billAmt)
                        const given = parseFloat(givenAmt)
                        if (!isNaN(bill) && !isNaN(given) &&
                            bill > 0 && given > 0) {
                          const change = given - bill
                          return change < 0 ? 'Short by' : 'Return Change'
                        }
                        return 'Enter amounts above'
                      })()}
                    </div>
                    <div style={{ fontSize: '28px', fontWeight: '700', fontFamily: 'monospace', color: (() => {
                      const bill = parseFloat(billAmt)
                      const given = parseFloat(givenAmt)
                      if (!isNaN(bill) && !isNaN(given) &&
                          bill > 0 && given > 0) {
                        const change = given - bill
                        return change < 0 ? '#dc2626' : '#15803d'
                      }
                      return '#9ca3af'
                    })() }}>
                      {(() => {
                        const bill = parseFloat(billAmt)
                        const given = parseFloat(givenAmt)
                        if (!isNaN(bill) && !isNaN(given) &&
                            bill > 0 && given > 0) {
                          const change = given - bill
                          return `₹ ${Math.abs(change).toFixed(2)}`
                        }
                        return '₹ —'
                      })()}
                    </div>
                  </div>
                  <button
                    onClick={() => { setBillAmt(''); setGivenAmt('') }}
                    style={{ padding: '7px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', color: '#6b7280', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}
                  >Clear</button>
                </div>
              </div>
            )}

            {/* Pegs Calculator panel */}
            {activeUtil === 'pegs' && (
              <div style={{
                position: 'absolute', top: '40px', right: '0', width: '280px',
                background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
              }}>
                <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pegs Calculator</div>
                <div style={{ marginBottom: '10px' }}>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Bottle Size (ml)</label>
                  <div style={{ display: 'flex', gap: '6px', marginBottom: '6px', flexWrap: 'wrap' }}>
                    {['60','90','180','275','330','375','500','650','750','1000','2000'].map(size => (
                      <button
                        key={size}
                        onClick={() => setBottleSize(size)}
                        style={{
                          flex: '0 0 auto', padding: '6px 8px', borderRadius: '7px', border: '1.5px solid',
                          borderColor: bottleSize === size ? '#f59e0b' : '#e5e7eb',
                          background: bottleSize === size ? '#fef3c7' : '#f9fafb',
                          color: bottleSize === size ? '#92400e' : '#6b7280',
                          fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                        }}
                      >{size}</button>
                    ))}
                  </div>
                </div>
                <div style={{ marginBottom: '10px' }}>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Peg Size (ml)</label>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {['60','90','180','275','330','375','500','650','750','1000','2000'].map(size => (
                      <button
                        key={size}
                        onClick={() => setPegSize(size)}
                        style={{
                          flex: '0 0 auto', padding: '6px 8px', borderRadius: '7px', border: '1.5px solid',
                          borderColor: pegSize === size ? '#f59e0b' : '#e5e7eb',
                          background: pegSize === size ? '#fef3c7' : '#f9fafb',
                          color: pegSize === size ? '#92400e' : '#6b7280',
                          fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                        }}
                      >{size}</button>
                    ))}
                  </div>
                </div>
                <div style={{ marginBottom: '12px' }}>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Number of Bottles</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      onClick={() => setBottleCount(prev => String(Math.max(1, parseInt(prev) - 1)))}
                      style={{ width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', fontSize: '18px', fontWeight: '700', cursor: 'pointer', color: '#374151', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    >−</button>
                    <input
                      type="number" min="1" value={bottleCount}
                      onChange={e => setBottleCount(e.target.value)}
                      style={{ flex: '1', padding: '7px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '16px', fontWeight: '700', fontFamily: 'monospace', textAlign: 'center', outline: 'none' }}
                    />
                    <button
                      onClick={() => setBottleCount(prev => String(parseInt(prev) + 1))}
                      style={{ width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', fontSize: '18px', fontWeight: '700', cursor: 'pointer', color: '#374151', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    >+</button>
                  </div>
                </div>
                <div style={{ background: '#111827', borderRadius: '10px', padding: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontSize: '11px', color: '#9ca3af' }}>Pegs per bottle</span>
                    <span style={{ fontSize: '13px', fontWeight: '700', color: '#fff', fontFamily: 'monospace' }}>{(bottleSize && pegSize ? (parseFloat(bottleSize) / parseFloat(pegSize)) : 0).toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px solid #371512' }}>
                    <span style={{ fontSize: '12px', color: '#d1d5db', fontWeight: '600' }}>Total pegs ({bottleCount} bottle{parseInt(bottleCount) > 1 ? 's' : ''})</span>
                    <span style={{ fontSize: '20px', fontWeight: '700', color: '#f59e0b', fontFamily: 'monospace' }}>{((bottleSize && pegSize ? (parseFloat(bottleSize) / parseFloat(pegSize)) : 0) && bottleCount) ? ((parseFloat(bottleSize) / parseFloat(pegSize)) * parseFloat(bottleCount)).toFixed(1) : 0}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Quick Stats panel */}
            {activeUtil === 'stats' && (
              <div style={{
                position: 'absolute', top: '40px', right: '0', width: '280px',
                background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Today's Summary</div>
                  <button
                    onClick={() => {
                      setStatsLoading(true)
                      Promise.all([
                        window.api.billing.getTodayStats(),
                        window.api.reports.dashboard(),
                      ]).then(([todayStats, dashData]) => {
                        setQuickStats({ todayStats, dashData })
                        setStatsLoading(false)
                      }).catch(() => setStatsLoading(false))
                    }}
                    style={{ padding: '3px 8px', borderRadius: '6px', border: '1.5px solid #e5e7eb', background: '#f9fafb', fontSize: '10px', fontWeight: '600', color: '#6b7280', cursor: 'pointer' }}
                  >↻ Refresh</button>
                </div>
                {statsLoading ? (
                  <div style={{ textAlign: 'center', padding: '20px', color: '#9ca3af', fontSize: '12px' }}>Loading...</div>
                ) : quickStats ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ background: '#f0fdf4', border: '1.5px solid #bbf7d0', borderRadius: '10px', padding: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>Total Sales</div>
                        <div style={{ fontSize: '20px', fontWeight: '700', color: '#15803d', fontFamily: 'monospace' }}>₹{Number(quickStats.todayStats?.total_amount || 0).toLocaleString('en-IN')}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>Bills</div>
                        <div style={{ fontSize: '20px', fontWeight: '700', color: '#15803d' }}>{quickStats.todayStats?.bill_count || 0}</div>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                      <div style={{ background: '#eff6ff', border: '1.5px solid #bfdbfe', borderRadius: '8px', padding: '10px' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600', marginBottom: '3px' }}>Cash Received</div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#1d4ed8', fontFamily: 'monospace' }}>₹{Number(quickStats.todayStats?.cash_amount || 0).toLocaleString('en-IN')}</div>
                      </div>
                      <div style={{ background: '#fef9c3', border: '1.5px solid #fde047', borderRadius: '8px', padding: '10px' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600', marginBottom: '3px' }}>Khata Pending</div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#ca8a04', fontFamily: 'monospace' }}>₹{Number(quickStats.todayStats?.khata_amount || 0).toLocaleString('en-IN')}</div>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '6px' }}>
                      {[
                        { label: 'Active Tables', value: quickStats.dashData?.activeTables || 0, color: '#dc2626', bg: '#fee2e2', border: '#fca5a5' },
                      ].map(stat => (
                        <div key={stat.label} style={{ background: stat.bg, border: `1.5px solid ${stat.border}`, borderRadius: '8px', padding: '8px', textAlign: 'center' }}>
                          <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600', marginBottom: '2px' }}>{stat.label}</div>
                          <div style={{ fontSize: '18px', fontWeight: '700', color: stat.color }}>{stat.value}</div>
                        </div>
                      ))}
                    </div>
                    {quickStats.dashData?.khataPending > 0 && (
                      <div style={{ background: '#fff7ed', border: '1.5px solid #fed7aa', borderRadius: '8px', padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '11px', fontWeight: '600', color: '#9a3412' }}>Total Khata Outstanding</span>
                        <span style={{ fontSize: '13px', fontWeight: '700', color: '#c2410c', fontFamily: 'monospace' }}>₹{Number(quickStats.dashData.khataPending).toLocaleString('en-IN')}</span>
                      </div>
                    )}
                    <div style={{ fontSize: '10px', color: '#9ca3af', textAlign: 'center', marginTop: '2px' }}>Live data — click refresh to update</div>
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', padding: '20px', color: '#9ca3af', fontSize: '12px' }}>Click refresh to load stats</div>
                )}
              </div>
            )}
          </div>

          {/* Date and time */}
          <div style={{
            fontSize: '11px', color: '#6b7280',
            background: '#f9fafb',
            border: '1.5px solid #e5e7eb',
            padding: '5px 10px',
            borderRadius: '8px',
            fontWeight: '600',
            whiteSpace: 'nowrap',
          }}>
            {dateFmt} · {timeFmt}
          </div>

          {/* User avatar */}
          <div style={{
            width: '32px', height: '32px',
            borderRadius: '50%',
            background: '#f59e0b',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '11px',
            fontWeight: '700',
            color: '#fff',
            flexShrink: 0,
          }}>
            {user?.name?.slice(0, 2).toUpperCase() || 'AD'}
          </div>

        </div>
      </div>

      {/* Main content - 3 columns */}
      <div className="flex-1 flex overflow-hidden">
        {/* LEFT COLUMN - Table Grid */}
        <div style={{ width: colWidths.left, minWidth: 220, maxWidth: 320 }} className="flex flex-col bg-white border-r border-gray-200">
          {/* Summary stats */}
          <div className="p-3 border-b border-gray-100 bg-gray-50" style={{ fontSize: '11px' }}>
            <div className="font-bold text-gray-900">Today {fmtPrice(todayStats.total_amount, currency)} · {todayStats.bill_count} bills</div>
            <div className="text-gray-600 mt-1 flex items-center gap-2">
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-300" />{tableStats.available} free</span>
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />{tableStats.occupied} busy</span>
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500" />{tableStats.billing} bill</span>
            </div>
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

          {/* Add table button + view toggle */}
          <div className="p-2 border-b border-gray-100 flex items-center gap-1.5">
            <button onClick={() => {
              setNewTableForm({
                table_number: '',
                capacity: '4',
                floor_name: 'Ground Floor',
              })
              setShowAddTableModal(true)
            }} className="flex-1 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-colors">
              <Plus className="w-3.5 h-3.5" /> {t('tables.addTable')}
            </button>
            <div className="flex border border-gray-200 rounded-lg overflow-hidden flex-shrink-0">
              <button
                onClick={() => handleViewMode('tiles')}
                title="Tiles"
                className={`px-2 py-2 transition-colors ${viewMode === 'tiles' ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
              >
                <Grid3X3 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => handleViewMode('list')}
                title="List"
                className={`px-2 py-2 transition-colors ${viewMode === 'list' ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Table grid */}
          <div className="flex-1 overflow-y-auto p-2">
            {/* QUICK BILL — takeaway / delivery (table-less orders) */}
            <div className="mb-3">
              <div className="flex items-center justify-between px-1 pb-1.5">
                <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wider">Quick Bill</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { type: 'takeaway', label: 'Takeaway', Icon: ShoppingBag },
                  { type: 'delivery', label: 'Delivery', Icon: Bike },
                ].map(({ type, label, Icon }) => {
                  const qo = quickOrders[type]
                  const isActive = quickBill === type
                  const running = !!qo
                  const qoTotal = (qo?.items || []).reduce((s, i) => s + (i.quantity * i.unit_price), 0)
                  const qoCount = (qo?.items || []).reduce((s, i) => s + i.quantity, 0)
                  return (
                    <button
                      key={type}
                      onClick={() => selectQuickBill(type)}
                      className={`rounded-xl p-2.5 text-left border transition-all ${
                        isActive
                          ? 'bg-amber-500 border-amber-600 text-white shadow-md'
                          : running
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : 'bg-white border-gray-200 text-gray-700 hover:border-amber-300'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Icon className="w-4 h-4" />
                        <span className="text-xs font-bold">{label}</span>
                      </div>
                      <div className={`text-[11px] mt-1 font-semibold ${isActive || running ? 'text-white/85' : 'text-gray-400'}`}>
                        {running
                          ? `${qoCount} item${qoCount !== 1 ? 's' : ''} · ${fmtPrice(qoTotal, currency)}`
                          : 'New order'}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
            {loading ? (
              <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
            ) : tables.length === 0 ? (
              <EmptyState icon={Grid3X3} title={t('tables.noTables')} description={t('tables.noTablesDesc')} action={() => {
                setNewTableForm({
                  table_number: '',
                  capacity: '4',
                  floor_name: 'Ground Floor',
                })
                setShowAddTableModal(true)
              }} actionLabel={t('tables.addTable')} actionIcon={Plus} />
            ) : (
              <div>
                {areaGroups.map(area => (
                  <div key={area.name} className="mb-3">
                    {/* Area summary header */}
                    <div className="flex items-center justify-between px-1 pb-1.5">
                      <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wider">{area.name}</span>
                      <span className="text-[11px] text-gray-400">
                        {area.tables.length} tables
                        {area.running > 0 && ` · ${area.running} running ${fmtPrice(area.runningValue, currency)}`}
                      </span>
                    </div>
                    {viewMode === 'tiles' ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {area.tables.map(renderTableTile)}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {area.tables.map(renderTableRow)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Left resize handle */}
        <div
          className="w-1 bg-gray-200 cursor-col-resize hover:bg-amber-400 transition-colors flex-shrink-0"
          onMouseDown={(e) => handleResizeStart(e, 'left')}
        >
          <GripVertical className="w-4 h-4 mx-auto text-gray-400" />
        </div>

        {/* MIDDLE COLUMN - Menu/POS */}
        <div className="flex-1 flex flex-col overflow-hidden bg-gray-50 min-w-[300px]">
          {!selectedTable && !quickBill ? (
            <div className="flex-1 flex items-center justify-center">
              <EmptyState icon={Grid3X3} title={t('pos.selectTable')} description={t('pos.selectTableDesc')} />
            </div>
          ) : (
            <>
              {/* Table / quick-bill header */}
              <div className="bg-white border-b border-gray-200 px-4 py-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-lg font-bold text-gray-900">
                      {selectedTable
                        ? selectedTable.table_number
                        : quickBill === 'delivery' ? 'Delivery' : 'Takeaway'}
                    </div>
                    <div className="text-xs text-gray-500">
                      {selectedTable
                        ? `${selectedTable.floor_name} · ${selectedTable.capacity} ${t('tables.seats')}`
                        : customerForm.customer_name
                          ? `${customerForm.customer_name}${customerForm.customer_phone ? ' · ' + customerForm.customer_phone : ''}`
                          : 'Quick bill'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-gray-500">{t('pos.staff')}: {user?.name}</div>
                  </div>
                </div>
              </div>

              {/* Search bar */}
              <div className="p-3 bg-white border-b border-gray-200">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    ref={searchInputRef}
                    className="w-full pl-10 pr-10 py-3 text-sm font-medium bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
                    placeholder={searchPlaceholder}
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    style={{ height: '44px', fontSize: '14px' }}
                  />
                  {search && (
                    <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {/* Quick Add — ad-hoc line, rate is a bill-line override */}
                <div className="flex items-center gap-2 mt-2">
                  <input
                    ref={quickAddNameRef}
                    type="text"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs font-medium bg-gray-50 border border-dashed border-gray-300 rounded-lg focus:border-amber-500 outline-none"
                    placeholder="Quick add item…"
                    value={quickAddForm.name}
                    onChange={e => setQuickAddForm(f => ({ ...f, name: e.target.value }))}
                    onKeyDown={e => { if (e.key === 'Enter') quickAddRateRef.current?.focus() }}
                  />
                  <input
                    ref={quickAddRateRef}
                    type="number"
                    min="0"
                    className="w-20 px-2 py-1.5 text-xs font-medium bg-gray-50 border border-dashed border-gray-300 rounded-lg focus:border-amber-500 outline-none"
                    placeholder="Rate"
                    value={quickAddForm.rate}
                    onChange={e => setQuickAddForm(f => ({ ...f, rate: e.target.value }))}
                    onKeyDown={e => { if (e.key === 'Enter') handleQuickAdd() }}
                  />
                  <button
                    onClick={handleQuickAdd}
                    className="px-2.5 py-1.5 text-xs font-bold text-amber-700 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors flex items-center gap-1"
                    title="Add custom line (rate applies to this bill only)"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
                {/* Barcode scanner indicator */}
                {scannerActive && (
                  <div className="mt-2 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <div className="w-2 h-2 bg-amber-500 rounded-full animate-pulse" />
                    <span className="text-xs font-semibold text-amber-700">Barcode scanner active</span>
                  </div>
                )}
              </div>

              {/* Category pills */}
              <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="px-3 py-2 bg-white border-b border-gray-200 overflow-x-auto" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch', scrollSnapType: 'x mandatory' }}>
                <div className="flex gap-2" style={{ gap: '6px' }}>
                  <button
                    onClick={() => setActiveCat('all')}
                    className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                      activeCat === 'all' ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 border border-gray-200'
                    }`}
                    style={{ minHeight: '34px', fontSize: '12px', fontWeight: 700, scrollSnapAlign: 'start' }}
                  >
                    All ({allMenuItems.filter(i => i.is_available).length})
                  </button>
                  {categories.map(cat => (
                    <button
                      key={cat.id}
                      onClick={() => setActiveCat(cat.id)}
                      className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                        activeCat === cat.id ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 border border-gray-200'
                    }`}
                      style={{ minHeight: '34px', fontSize: '12px', fontWeight: 700, scrollSnapAlign: 'start' }}
                    >
                      {cat.icon} {cat.name} ({categoryCounts[cat.id] || 0})
                    </button>
                  ))}
                </div>
              </div>

              {isLiquorCategoryActive && (
                <div className="px-3 py-3 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 border-b border-gray-200">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-[11px] font-black uppercase tracking-[0.18em] text-gray-500">Liquor families</div>
                      <div className="text-[12px] text-gray-600">Pick whisky, rum, beer, or another family first</div>
                    </div>
                  </div>
                  <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="flex gap-2 overflow-x-auto pb-1" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch' }}>
                    <button
                      onClick={() => setActiveLiquorFamily('all')}
                      className={`px-3 py-2 rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${activeLiquorFamily === 'all' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}
                      style={{ minHeight: '32px' }}
                    >
                      All ({Object.values(liquorFamilyCounts).reduce((sum, count) => sum + count, 0)})
                    </button>
                    {LIQUOR_FAMILY_ORDER.map(family => {
                      if (family !== 'Other' && !liquorFamilyCounts[family]) return null
                      const meta = LIQUOR_FAMILY_META[family] || LIQUOR_FAMILY_META.Other
                      return (
                        <button
                          key={family}
                          onClick={() => setActiveLiquorFamily(family)}
                          className={`px-3 py-2 rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${activeLiquorFamily === family ? 'bg-gray-900 text-white border-gray-900' : `${meta.chip}`}`}
                          style={{ minHeight: '32px' }}
                        >
                          {family} ({liquorFamilyCounts[family] || 0})
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Menu items grid */}
              <div className="flex-1 overflow-y-auto p-3">
                {categories.length === 0 ? (
                  <EmptyState 
                    icon={Grid3X3} 
                    title="No menu categories found" 
                    description="Go to Settings to add categories first"
                    action={() => navigate('/settings')}
                    actionLabel="Go to Settings"
                    actionIcon={Settings}
                  />
                ) : displayedItems.length === 0 ? (
                  search ? (
                    <EmptyState 
                      icon={Search} 
                      title={`No items found for '${search}'`}
                      description={isLiquorCategoryActive ? 'Try searching by brand, family, or item name' : 'Try searching by category name or item name'}
                      action={() => setSearch('')}
                      actionLabel="Clear search"
                      actionIcon={Trash2}
                    />
                  ) : (
                    <EmptyState 
                      icon={Grid3X3} 
                      title={`No items in ${categories.find(c => c.id === activeCat)?.name || 'this category'} yet`}
                      description="Go to Menu Items screen to add items"
                      action={() => navigate('/menu')}
                      actionLabel="Add Menu Items"
                      actionIcon={Plus}
                    />
                  )
                ) : (
                  groupedLiquorByFamily ? (
                    <div className="space-y-4">
                      {LIQUOR_FAMILY_ORDER.map(family => {
                        const familyGroups = groupedLiquorByFamily[family]
                        if (!familyGroups) return null
                        const familyMeta = LIQUOR_FAMILY_META[family] || LIQUOR_FAMILY_META.Other
                        const brands = Object.entries(familyGroups).sort((a, b) => a[0].localeCompare(b[0]))
                        return (
                          <div key={family} className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
                            <div className="flex items-center justify-between mb-3">
                              <div>
                                <div className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-black uppercase tracking-[0.12em] border ${familyMeta.chip}`}>{family}</div>
                                <div className="text-[11px] text-gray-500 mt-1">{familyGroups ? Object.values(familyGroups).reduce((sum, items) => sum + items.length, 0) : 0} size options</div>
                              </div>
                            </div>
                            <div className="space-y-2">
                              {brands.map(([brandName, items]) => {
                                const sortedItems = [...items].sort((a, b) => (a.peg_size_ml || 0) - (b.peg_size_ml || 0))
                                const inOrderCount = sortedItems.reduce((s, it) => {
                                  const ci = localCart.find(i => i.menu_item_id === it.id)
                                  return s + (ci?.quantity || 0)
                                }, 0)
                                const minPrice = Math.min(...sortedItems.map(i => i.price))
                                return (
                                  <button
                                    key={brandName}
                                    onClick={() => setVariationModal({ brandName, family, items: sortedItems })}
                                    className="w-full text-left bg-gray-50 hover:bg-amber-50 border border-gray-200 hover:border-amber-300 rounded-xl px-3 py-2.5 transition-all flex items-center justify-between"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-gray-900 truncate" style={{ fontSize: '13px' }}>{brandName}</div>
                                      <div className="text-[11px] text-gray-500 mt-0.5">
                                        {sortedItems.length} size{sortedItems.length !== 1 ? 's' : ''} · from {fmtPrice(minPrice, currency)}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                      {inOrderCount > 0 && (
                                        <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white">
                                          {inOrderCount}
                                        </span>
                                      )}
                                      <Plus className="w-4 h-4 text-gray-400" />
                                    </div>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    // Normal grid for other categories or search
                    <div
                      key={`${activeCat}-${search ? 'search' : 'browse'}`}
                      className="grid grid-cols-2 sm:grid-cols-3 gap-3 menu-grid-fade"
                    >
                      {displayedItems.map((item, idx) => {
                        const inOrder = localCart.find(i => i.menu_item_id === item.id)
                        const noPrice = !item.price || Number(item.price) <= 0
                        const noStock = preparableMap[item.id] === 0
                        const disabled = noPrice || noStock
                        const highlighted = idx === highlightedIdx
                        return (
                          <div
                            key={item.id}
                            data-item-idx={idx}
                            onClick={() => !disabled && handleAddToCart(item)}
                            className={`bg-white border rounded-xl p-3 text-left transition-all group relative ${
                              disabled
                                ? 'opacity-50 cursor-not-allowed border-gray-200'
                                : `cursor-pointer hover:shadow-md hover:-translate-y-0.5 ${inOrder ? 'border-l-4 border-l-emerald-500 border-gray-200' : 'border-gray-200 hover:border-amber-300'}`
                            } ${highlighted ? TILE_BAND : ''}`}
                          >
                            {inOrder && (
                              <div className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center text-xs font-bold text-white">
                                {inOrder.quantity}
                              </div>
                            )}
                            {noPrice && (
                              <div className="absolute top-2 right-2 bg-gray-700 text-white rounded px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide">
                                NO PRICE
                              </div>
                            )}
                            {noStock && !noPrice && (
                              <div className="absolute top-2 right-2 bg-red-600 text-white rounded px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide">
                                NO STOCK
                              </div>
                            )}
                            <div className="text-2xl mb-2">{item.category_icon || '🍽️'}</div>
                            <div className="text-sm font-bold text-gray-900 leading-tight mb-1 line-clamp-2" style={{ fontSize: '13px' }}>{item.name}</div>
                            {search && (
                              <div className="text-[11px] text-gray-500 mb-1">{item.category_name}</div>
                            )}
                            {item.peg_size_ml && (
                              <span style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>
                                {item.peg_size_ml}ml
                              </span>
                            )}
                            <div className={`text-[15px] font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</div>
                            {!noPrice && (
                              <button className={`absolute bottom-2 right-2 bg-amber-500 rounded-full flex items-center justify-center text-white hover:bg-amber-600 transition-colors ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`} style={{ width: '40px', height: '40px', minWidth: '40px', minHeight: '40px' }}>
                                <Plus className="w-5 h-5" style={{ fontSize: '20px' }} />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )
                )}
              </div>
            </>
          )}
        </div>

        {/* Right resize handle */}
        <div
          className="w-1 bg-gray-200 cursor-col-resize hover:bg-amber-400 transition-colors flex-shrink-0"
          onMouseDown={(e) => handleResizeStart(e, 'right')}
        >
          <GripVertical className="w-4 h-4 mx-auto text-gray-400" />
        </div>

        {/* RIGHT COLUMN - Live Order Panel */}
        <div style={{ width: colWidths.right, minWidth: 200, maxWidth: 380 }} className="flex flex-col bg-white border-l border-gray-200">
          {!selectedTable && !quickBill ? (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              padding: '40px 20px',
              textAlign: 'center',
            }}>
              <div style={{
                width: '64px',
                height: '64px',
                borderRadius: '18px',
                background: '#f3f4f6',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '28px',
                marginBottom: '14px',
              }}>
                🪑
              </div>
              <div style={{
                fontSize: '14px',
                fontWeight: '700',
                color: '#374151',
                marginBottom: '6px',
              }}>
                Select a table
              </div>
              <div style={{
                fontSize: '12px',
                color: '#9ca3af',
                lineHeight: '1.5',
                maxWidth: '160px',
              }}>
                Choose a table from the left panel to
                start taking orders
              </div>
            </div>
          ) : (
            <>
              {/* Order items */}
              <div className="flex-1 overflow-y-auto p-3">
                {deadOrder && (
                  <div className="mb-2 rounded-xl border-2 border-rose-300 bg-rose-50 px-3 py-2.5">
                    <div className="text-xs font-extrabold text-rose-700">
                      {deadOrder.status === 'billed'
                        ? `Order #${deadOrder.orderId} was already billed — this cart can no longer be billed.`
                        : `Order #${deadOrder.orderId} was voided — its bill is dead.`}
                    </div>
                    <div className="text-[11px] text-rose-600 mt-0.5">
                      Your items are still below. Start a fresh bill with them — the voided bill stays in history linked to the new one.
                    </div>
                    <div className="flex gap-2 mt-2">
                      <button
                        onClick={handleDeadOrderRebill}
                        className="flex-1 px-2.5 py-2 rounded-lg bg-amber-500 text-white text-xs font-extrabold hover:bg-amber-600 transition-colors"
                      >New bill with same items</button>
                      <button
                        onClick={handleDeadOrderClear}
                        className="px-2.5 py-2 rounded-lg border border-rose-300 text-rose-700 text-xs font-bold hover:bg-rose-100 transition-colors"
                      >Clear cart</button>
                    </div>
                  </div>
                )}
                {localCart.length === 0 ? (
                  <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flex: 1,
                    padding: '24px 16px',
                    textAlign: 'center',
                  }}>
                    <div style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '16px',
                      background: '#fef9c3',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '26px',
                      marginBottom: '12px',
                    }}>
                      🍽️
                    </div>
                    <div style={{
                      fontSize: '13px',
                      fontWeight: '700',
                      color: '#111827',
                      marginBottom: '5px',
                    }}>
                      No items added yet
                    </div>
                    <div style={{
                      fontSize: '11px',
                      color: '#9ca3af',
                      lineHeight: '1.5',
                      maxWidth: '140px',
                    }}>
                      Tap + on any item from the menu to add it
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {localCart.map((item, idx) => (
                      <div key={`local-${idx}`} className="flex items-center gap-2 p-2.5 bg-gray-50 border border-gray-100 rounded-xl">
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] font-semibold text-gray-900 truncate">
                            {item.item_name}
                            {item.line_key && <span className="ml-1 text-[10px] font-bold text-amber-600 bg-amber-50 border border-amber-200 rounded px-1 align-middle">custom</span>}
                          </div>
                          {editingRateIdx === idx ? (
                            <input
                              autoFocus
                              type="number"
                              min="0"
                              step="0.01"
                              className="w-20 text-[13px] bg-white border border-amber-400 rounded px-1.5 py-0.5 outline-none"
                              value={editingRateValue}
                              onChange={e => setEditingRateValue(e.target.value)}
                              onBlur={() => commitRateEdit(idx)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') commitRateEdit(idx)
                                if (e.key === 'Escape') { setEditingRateIdx(null); setEditingRateValue('') }
                              }}
                            />
                          ) : (
                            <div
                              className={`text-[13px] cursor-pointer tabular-nums ${item.price_overridden ? 'text-rose-600 font-bold hover:text-rose-700' : 'text-gray-500 hover:text-amber-600'}`}
                              title={item.price_overridden ? `Rate overridden — was ${fmtPrice(item.original_price ?? item.unit_price, currency)}` : 'Tap to edit rate'}
                              onClick={() => { setEditingRateIdx(idx); setEditingRateValue(String(item.unit_price)) }}
                            >
                              {item.price_overridden && item.original_price != null && (
                                <span className="line-through opacity-60 mr-1 text-[11px]">{fmtPrice(item.original_price, currency)}</span>
                              )}
                              {item.price_overridden ? '→ ' : ''}{fmtPrice(item.unit_price, currency)}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            onClick={() => handleUpdateQty(item, -1)}
                            className={`w-9 h-9 flex items-center justify-center rounded-lg transition-colors ${
                              confirmRemoveId === item.id
                                ? 'bg-red-500 hover:bg-red-600 text-white'
                                : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                            }`}
                          >
                            {confirmRemoveId === item.id ? <span className="text-[11px] font-bold">?</span> : <Minus className="w-4 h-4" />}
                          </button>
                          <span className="text-[13px] font-bold w-6 text-center">{item.quantity}</span>
                          <button onClick={() => handleUpdateQty(item, 1)} className="w-9 h-9 flex items-center justify-center rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-700 transition-colors">
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="text-[13px] font-bold text-gray-900 w-16 text-right">{fmtPrice(item.unit_price * item.quantity, currency)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bill summary */}
              {localCart.length > 0 && (
                <div className="border-t border-gray-200 p-4 space-y-3 bg-gray-50">
                  {/* Customer details (quick bill only) */}
                  {quickBill && (
                    <button
                      onClick={() => setShowCustomerModal(true)}
                      className="w-full flex items-center justify-between px-2.5 py-2 text-xs font-semibold bg-white border border-dashed border-amber-400 rounded-lg text-amber-700 hover:bg-amber-50 transition-colors"
                    >
                      <span className="flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5" />
                        {customerForm.customer_name || '+ Add Customer'}
                      </span>
                      {customerForm.customer_phone && (
                        <span className="text-gray-500">{customerForm.customer_phone}</span>
                      )}
                    </button>
                  )}
                  {/* Discount */}
                  <div className="flex items-center gap-2">
                    <Tag className="w-3.5 h-3.5 text-gray-400" />
                    <select className="text-xs bg-white border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" value={discountType} onChange={e => { setDiscountType(e.target.value); setDiscountValue('') }}>
                      <option value="none">{t('pos.noDiscount')}</option>
                      <option value="percent">{t('pos.discount')} %</option>
                      <option value="fixed">{t('pos.fixedAmount')}</option>
                    </select>
                    {discountType !== 'none' && (
                      <input
                        type="number" min="0" placeholder={discountType === 'percent' ? '%' : currency}
                        className="w-20 text-xs bg-white border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none"
                        value={discountValue} onChange={e => setDiscountValue(e.target.value)}
                      />
                    )}
                  </div>

                  {/* Totals */}
                  <div className="space-y-1.5 text-xs">
                    {/* Show split only if both food and liquor exist */}
                    {foodSubtotal > 0 && liquorSubtotal > 0 ? (
                      <>
                        <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151' }}>
                          <span className="font-semibold text-emerald-700">🍛 Food</span>
                          <span className="font-semibold text-emerald-700">{fmtPrice(foodSubtotal, currency)}</span>
                        </div>
                        <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151' }}>
                          <span className="font-semibold text-purple-700">🥃 Liquor</span>
                          <span className="font-semibold text-purple-700">{fmtPrice(liquorSubtotal, currency)}</span>
                        </div>
                        <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151', borderTop:'1px solid #e5e7eb', paddingTop:'4px', marginTop:'2px' }}>
                          <span className="font-semibold">{t('pos.subtotal')}</span>
                          <span className="font-bold">{fmtPrice(subtotal, currency)}</span>
                        </div>
                      </>
                    ) : (
                      <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151' }}>
                        <span className="font-semibold">{t('pos.subtotal')}</span>
                        <span className="font-semibold">{fmtPrice(subtotal, currency)}</span>
                      </div>
                    )}
                    {discountAmount > 0 && <div className="flex justify-between text-emerald-600"><span>{t('pos.discount')}</span><span className="font-semibold">−{fmtPrice(discountAmount, currency)}</span></div>}
                    {foodTax > 0 && <div className="flex justify-between text-gray-700"><span>Food GST ({foodGst}%)</span><span className="font-semibold">{fmtPrice(foodTax, currency)}</span></div>}
                    {liquorTax > 0 && <div className="flex justify-between text-gray-700"><span>Excise ({liquorGst}%)</span><span className="font-semibold">{fmtPrice(liquorTax, currency)}</span></div>}
                    <div className="flex justify-between text-base font-extrabold text-gray-900 pt-2 border-t-2 border-gray-200 bg-amber-50 px-2 py-1 rounded-lg">
                      <span>{t('pos.grandTotal')}</span><span className="text-amber-600" style={{ fontSize: '16px' }}>{fmtPrice(grandTotal, currency)}</span>
                    </div>
                    {billPayments && billPayments.paid_amount > 0 && (
                      <>
                        <div className="flex justify-between text-sm text-emerald-700 px-2"><span>Paid so far</span><span className="font-semibold">{fmtPrice(billPayments.paid_amount, currency)}</span></div>
                        <div className="flex justify-between text-sm font-bold text-red-600 px-2"><span>Balance due</span><span>{fmtPrice(billPayments.remaining, currency)}</span></div>
                      </>
                    )}
                  </div>

                  {/* Payment method */}
                  {generatedBillId && (
                    <>
                      <div style={{
                        background: '#f0fdf4',
                        border: '1.5px solid #bbf7d0',
                        borderRadius: '10px',
                        padding: '12px',
                        marginBottom: '10px',
                      }}>
                        <div style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}>
                          <span style={{
                            fontSize: '12px',
                            fontWeight: '600',
                            color: '#15803d',
                          }}>
                            Bill Generated ✓
                          </span>
                          <span style={{
                            fontSize: '16px',
                            fontWeight: '700',
                            color: '#15803d',
                            fontFamily: 'monospace',
                          }}>
                            ₹{grandTotal?.toFixed(2) || '0.00'}
                          </span>
                        </div>
                        <div style={{
                          fontSize: '11px',
                          color: '#6b7280',
                          marginTop: '4px',
                        }}>
                          Select payment method and complete payment
                        </div>
                      </div>
                      {tableKhataInfo?.pendingCount > 0 && (
                        <div style={{
                          background: '#fff7ed',
                          border: '1.5px solid #fed7aa',
                          borderRadius: '8px',
                          padding: '8px 12px',
                          marginBottom: '8px',
                          fontSize: '11px',
                          color: '#92400e',
                        }}>
                          ⚠️ {tableKhataInfo.pendingCount} pending khata bill(s) — ₹{tableKhataInfo.totalPending.toFixed(0)} unpaid
                        </div>
                      )}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                        {[
                          { value: 'cash', icon: Banknote, label: t('pos.cash') },
                          { value: 'upi', icon: Smartphone, label: t('pos.upi') },
                          { value: 'card', icon: CreditCard, label: t('pos.card') },
                          { value: 'khata', icon: BookOpen, label: t('pos.khata') || 'Khata' },
                        ].map(pm => (
                          <button key={pm.value} onClick={() => handlePaymentMethodChange(pm.value)}
                            className={`flex flex-col items-center gap-1 py-2 rounded-lg text-sm font-bold border transition-all ${paymentMethod === pm.value ? 'bg-amber-50 border-amber-400 text-amber-700' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}
                          >
                            <pm.icon className="w-4 h-4" />
                            {pm.label}
                          </button>
                        ))}
                      </div>

                      {/* Customer name input - show for all payment methods */}
                      <div style={{
                        marginTop: '12px',
                        padding: '10px',
                        background: '#f3f4f6',
                        border: '1px solid #d1d5db',
                        borderRadius: '8px',
                      }}>
                        <input
                          type="text"
                          placeholder="Customer name (optional)"
                          value={khataCustomerName}
                          onChange={e => searchKhataCustomers(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '8px 12px',
                            border: '1px solid #d1d5db',
                            borderRadius: '6px',
                            fontSize: '13px',
                            fontFamily: 'inherit',
                            outline: 'none',
                            background: '#fff',
                          }}
                        />
                        {khataCustResults.length > 0 && (
                          <div style={{ marginTop: '4px', border: '1px solid #e5e7eb', borderRadius: '6px', background: '#fff', maxHeight: '140px', overflowY: 'auto' }}>
                            {khataCustResults.map(c => (
                              <button key={c.id} onClick={() => selectKhataCustomer(c)}
                                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', fontSize: '12px', border: 'none', background: 'none', cursor: 'pointer' }}
                                onMouseEnter={e => e.currentTarget.style.background = '#fef3c7'}
                                onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                                {c.name}{c.phone ? ` · ${c.phone}` : ''}
                              </button>
                            ))}
                          </div>
                        )}
                        {khataCustomerId && <div style={{ fontSize: '11px', color: '#059669', marginTop: '4px' }}>Linked to saved customer #{khataCustomerId}</div>}
                        {paymentMethod === 'khata' && (
                          <div style={{
                            fontSize: '10px',
                            color: '#ca8a04',
                            marginTop: '6px',
                          }}>
                            🪙 Khata — Bill will be saved as pending. Table will be freed.
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* Action buttons */}
                  <div className="space-y-2">
                    {!generatedBillId && (
                      <>
                        {hasLiquorInCart && bartenders.length > 0 && (
                          <div className="flex items-center gap-2 px-1">
                            <span className="text-[11px] font-semibold text-gray-500 whitespace-nowrap">Bartender:</span>
                            <select
                              value={selectedBartender || ''}
                              onChange={e => setSelectedBartender(Number(e.target.value))}
                              className="flex-1 px-2 py-1.5 text-xs border border-gray-200 rounded-lg bg-white outline-none focus:border-indigo-400"
                            >
                              {bartenders.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                            </select>
                          </div>
                        )}
                        <button
                          onClick={handleSendToKitchenBar}
                          disabled={unsentCount === 0}
                          className={`w-full py-2 text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-colors ${
                            unsentCount > 0
                              ? 'bg-indigo-500 hover:bg-indigo-600 text-white'
                              : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                          }`}
                          title="Send new items to kitchen (food) and bar (liquor)"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Send to Kitchen / Bar{unsentCount > 0 ? ` (${unsentCount})` : ''}
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={handleSaveBill}
                            className="flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-white bg-green-600 hover:bg-green-700 rounded-lg transition-colors"
                          >
                            <Save className="w-3.5 h-3.5" /> {t('pos.saveBill')}
                          </button>
                          <button
                            onClick={loadHeldOrders}
                            className="flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
                            title={t('users.tooltipHeldOrders')}
                          >
                            <Users className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          onClick={handleGenerateBill}
                          className="w-full py-3 bg-yellow-500 hover:bg-yellow-600 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 transition-colors"
                        >
                          <Tag className="w-4 h-4" /> {t('pos.generateBill')}
                        </button>
                      </>
                    )}
                    {generatedBillId && (
                      <>
                        <button
                          onClick={() => setConfirmRegenerateBill(true)}
                          className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm shadow-blue-200"
                        >
                          <RefreshCw className="w-4 h-4" /> Regenerate Bill
                        </button>
                        <button
                          onClick={() => {
                            const logMsg = `=== PAYMENT MODAL OPENING ===\npaymentMethod state: ${paymentMethod}\npaymentMethodRef.current: ${paymentMethodRef.current}\nkhataCustomerName: ${khataCustomerName}\n============================`
                            console.log(logMsg)
                            window.api?.debug?.log?.(logMsg)
                            setShowPayModal(true)
                          }}
                          className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm shadow-amber-200"
                        >
                          <CreditCard className="w-4 h-4" /> {t('pos.completePayment')} · {fmtPrice(billDue, currency)}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Last updated */}
              <div className="px-3 py-2 border-t border-gray-200 text-xs text-gray-400 text-center">
                {t('pos.lastUpdated')} {Math.floor((Date.now() - lastUpdated) / 1000)}s
              </div>
            </>
          )}
        </div>
      </div>

      {/* Payment confirmation modal */}
      <Modal
        isOpen={showPayModal} onClose={() => setShowPayModal(false)}
        title={generatedBillNumber ? `${t('pos.confirmPayment')} — ${generatedBillNumber}` : t('pos.confirmPayment')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowPayModal(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleCompletePayment}>
              {t('common.confirm')} {fmtPrice(billDue, currency)}
            </Button>
          </>
        }
      >
        <div className="text-center py-4">
          <div className="text-4xl font-extrabold text-amber-600 mb-1">{fmtPrice(billDue, currency)}</div>
          <div className="text-sm text-gray-500 mb-4">
            {selectedTable?.table_number
              || (quickBill === 'delivery' ? 'Delivery' : t('pos.takeaway'))}
            {quickBill && customerForm.customer_name ? ` — ${customerForm.customer_name}` : ''}
          </div>
          <div className="bg-gray-50 rounded-xl p-4 text-sm space-y-2">
            <div className="flex justify-between"><span className="text-gray-500">{t('pos.items')}</span><span className="font-semibold">{localCart.length}</span></div>
            {/* Food section */}
            {foodSubtotal > 0 && (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#6b7280' }}>🍛 Food Subtotal</span>
                  <span style={{ fontWeight:'600' }}>{fmtPrice(foodSubtotal, currency)}</span>
                </div>
                {foodTax > 0 && (
                  <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                    <span style={{ color:'#6b7280' }}>Food GST ({foodGst}%)</span>
                    <span style={{ fontWeight:'600' }}>{fmtPrice(foodTax, currency)}</span>
                  </div>
                )}
              </>
            )}
            {/* Liquor section */}
            {liquorSubtotal > 0 && (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#6b7280' }}>🥃 Liquor Subtotal</span>
                  <span style={{ fontWeight:'600' }}>{fmtPrice(liquorSubtotal, currency)}</span>
                </div>
                {liquorTax > 0 && (
                  <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                    <span style={{ color:'#6b7280' }}>Excise ({liquorGst}%)</span>
                    <span style={{ fontWeight:'600' }}>{fmtPrice(liquorTax, currency)}</span>
                  </div>
                )}
              </>
            )}
            {/* Discount if any */}
            {discountAmount > 0 && (
              <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                <span style={{ color:'#6b7280' }}>{t('pos.discount')}</span>
                <span style={{ fontWeight:'600', color:'#16a34a' }}>−{fmtPrice(discountAmount, currency)}</span>
              </div>
            )}
            {/* Grand total */}
            <div style={{ display:'flex', justifyContent:'space-between', fontWeight:'800', fontSize:'15px', paddingTop:'8px', borderTop:'1.5px solid #e5e7eb', marginTop:'4px' }}>
              <span>{t('pos.total')}</span>
              <span style={{ color:'#d97706' }}>{fmtPrice(grandTotal, currency)}</span>
            </div>
            {billPayments && billPayments.paid_amount > 0 && (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#16a34a' }}>Paid so far</span>
                  <span style={{ fontWeight:'600', color:'#16a34a' }}>{fmtPrice(billPayments.paid_amount, currency)}</span>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', fontWeight:'700', fontSize:'13px' }}>
                  <span style={{ color:'#dc2626' }}>Balance due</span>
                  <span style={{ color:'#dc2626' }}>{fmtPrice(billPayments.remaining, currency)}</span>
                </div>
              </>
            )}
          </div>
          <div className="mt-4 text-sm font-semibold text-gray-700 capitalize">{t('pos.paymentVia')}: {paymentMethod}</div>
        </div>
      </Modal>

      {/* Customer details modal (quick bill) */}
      <Modal
        isOpen={showCustomerModal}
        onClose={() => setShowCustomerModal(false)}
        title={quickBill === 'delivery' ? 'Delivery Customer' : 'Customer Details'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowCustomerModal(false)}>{t('common.cancel')}</Button>
            <Button onClick={saveCustomer}>Save</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          {/* Saved-customer picker */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Find saved customer</label>
            <input
              type="text"
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
              placeholder="Search by name or phone…"
              value={customerSearch}
              onChange={e => searchCustomers(e.target.value)}
            />
            {customerResults.length > 0 && (
              <div className="mt-1 border border-gray-200 rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                {customerResults.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectCustomer(c)}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-amber-50 border-b border-gray-100 last:border-0"
                  >
                    <span className="font-semibold text-gray-900">{c.name}</span>
                    {c.phone && <span className="ml-2 text-xs text-gray-500">{c.phone}</span>}
                  </button>
                ))}
              </div>
            )}
            {customerForm.customer_id && (
              <div className="mt-1 text-[11px] text-emerald-600 font-semibold">Linked to saved customer #{customerForm.customer_id}</div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Name</label>
            <input
              type="text"
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
              placeholder="Customer name"
              value={customerForm.customer_name}
              onChange={e => setCustomerForm(f => ({ ...f, customer_name: e.target.value, customer_id: f.customer_id }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Phone</label>
            <input
              type="tel"
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
              placeholder="Phone number"
              value={customerForm.customer_phone}
              onChange={e => setCustomerForm(f => ({ ...f, customer_phone: e.target.value }))}
            />
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 accent-amber-600"
                checked={customerForm.permit_holder}
                onChange={e => setCustomerForm(f => ({ ...f, permit_holder: e.target.checked, permit_number: e.target.checked ? f.permit_number : '' }))}
              />
              Permit Holder
            </label>
            {customerForm.permit_holder && (
              <input
                type="text"
                className="flex-1 px-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
                placeholder="Permit number"
                value={customerForm.permit_number}
                onChange={e => setCustomerForm(f => ({ ...f, permit_number: e.target.value }))}
              />
            )}
          </div>
          {(quickBill === 'delivery' || paymentMethod === 'khata') && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">{quickBill === 'delivery' ? 'Delivery Address' : 'Address'}</label>
              <textarea
                rows={2}
                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none resize-none"
                placeholder="Delivery address"
                value={customerForm.delivery_address}
                onChange={e => setCustomerForm(f => ({ ...f, delivery_address: e.target.value }))}
              />
            </div>
          )}

          {/* Read-only bill history for the linked saved customer */}
          {customerForm.customer_id && (
            <div className="pt-2 border-t border-gray-100">
              <div className="text-xs font-bold text-gray-600 mb-1.5">Recent bills</div>
              {historyLoading ? (
                <div className="text-xs text-gray-400 py-1">Loading…</div>
              ) : (customerHistory && customerHistory.length > 0) ? (
                <div className="max-h-40 overflow-y-auto divide-y divide-gray-50">
                  {customerHistory.map(b => (
                    <div key={b.id || b.bill_id} className="flex items-center justify-between py-1.5 text-xs">
                      <span className="font-semibold text-gray-800">{b.bill_number || `#${b.id || b.bill_id}`}</span>
                      <span className="text-gray-400">{b.paid_at ? String(b.paid_at).slice(0, 10) : (b.created_at ? String(b.created_at).slice(0, 10) : '')}</span>
                      <span className="font-bold text-gray-900">{fmtPrice(b.grand_total ?? b.outstanding ?? 0, currency)}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${b.khata_status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        {b.khata_status === 'pending' ? 'KHATA' : (b.payment_method || 'paid').toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-gray-400 py-1">No past bills</div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Brand variation modal — pick size, shows counter stock left */}
      <Modal
        isOpen={!!variationModal}
        onClose={() => setVariationModal(null)}
        title={variationModal?.brandName || ''}
        size="sm"
      >
        <div className="space-y-2 py-1">
          {(variationModal?.items || []).map(item => {
            const inOrder = localCart.find(i => i.menu_item_id === item.id)
            const left = getVariationStockLeft(item)
            const outOfStock = left !== null && left <= 0
            const noPrice = !item.price || Number(item.price) <= 0
            const disabled = outOfStock || noPrice
            return (
              <button
                key={item.id}
                disabled={disabled}
                onClick={() => handleAddToCart(item)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg border transition-all ${
                  disabled
                    ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                    : inOrder
                      ? 'bg-emerald-50 border-emerald-400 hover:bg-emerald-100'
                      : 'bg-white border-gray-200 hover:border-amber-300 hover:bg-amber-50'
                }`}
              >
                <div className="text-left">
                  <div className="text-sm font-bold text-gray-900">
                    {item.peg_size_ml ? `${item.peg_size_ml}ml` : 'Bottle'}
                  </div>
                  {noPrice ? (
                    <div className="text-[11px] font-bold mt-0.5 text-gray-500">NO PRICE</div>
                  ) : left !== null && (
                    <div className={`text-[11px] font-bold mt-0.5 ${outOfStock ? 'text-red-600' : left <= 5 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {outOfStock ? 'OUT OF STOCK' : `${left} LEFT`}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</span>
                  {inOrder && (
                    <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white">
                      {inOrder.quantity}
                    </span>
                  )}
                  <Plus className="w-4 h-4 text-gray-400" />
                </div>
              </button>
            )
          })}
        </div>
      </Modal>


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
                  borderRadius: '9px',
                  border: '1.5px solid #e5e7eb',
                  background: '#f9fafb', color: '#6b7280',
                  fontSize: '13px', fontWeight: '600',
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

      {/* Close Shift Modal */}
      {showShiftCloseModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[9] flex flex-col" role="dialog" aria-modal="true">
            <div className="p-6 border-b border-gray-200 flex items-center justify-between flex-shrink-0">
              <h2 className="text-lg font-bold text-gray-900">Close Shift</h2>
              <button onClick={() => setShowShiftCloseModal(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            <div className="p-6 space-y-6 flex-1 overflow-y-auto">
              {loadingShiftStats ? (
                <div className="flex items-center justify-center py-8">
                  <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
                </div>
              ) : shiftStats ? (
                <>
                  {/* Shift Summary */}
                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Shift Started:</span>
                      <span className="text-gray-900 font-medium">{new Date(currentShift.opening_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Total Bills:</span>
                      <span className="text-gray-900 font-medium">{shiftStats.bill_count}</span>
                    </div>
                  </div>

                  {/* Sales Summary */}
                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Total Sales:</span>
                      <span className="text-gray-900 font-bold">₹{Number(shiftStats.total_sales).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Food Sales:</span>
                      <span className="text-gray-900">₹{Number(shiftStats.food_sales).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Liquor Sales:</span>
                      <span className="text-gray-900">₹{Number(shiftStats.liquor_sales).toLocaleString('en-IN')}</span>
                    </div>
                  </div>

                  {/* Payment Breakdown */}
                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="text-sm font-semibold text-gray-900 mb-2">Payment Breakdown</div>
                    {shiftStats.payment_breakdown?.map((p, i) => (
                      <div key={i} className="flex justify-between text-sm">
                        <span className="text-gray-600 capitalize">{p.payment_method}:</span>
                        <span className="text-gray-900">₹{Number(p.total).toLocaleString('en-IN')} ({p.count})</span>
                      </div>
                    ))}
                  </div>

                  {/* Cash Reconciliation */}
                  <div className="border border-gray-200 rounded-lg p-4 space-y-3">
                    <div className="text-sm font-semibold text-gray-900">Cash Reconciliation</div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Opening Cash:</span>
                      <span className="text-gray-900 font-medium">₹{Number(shiftStats.opening_cash).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Cash Sales Today:</span>
                      <span className="text-gray-900 font-medium">₹{Number(shiftStats.cash_sales).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="border-t border-gray-200 pt-2 flex justify-between text-sm">
                      <span className="text-gray-600 font-semibold">Expected Closing Cash:</span>
                      <span className="text-gray-900 font-bold">₹{Number(expectedClosingCash).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="space-y-1">
                      <label className="text-sm text-gray-600">Actual Closing Cash:</label>
                      <input
                        type="number"
                        value={actualClosingCash}
                        onChange={e => setActualClosingCash(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium focus:border-amber-500 outline-none"
                        placeholder="Enter actual cash amount"
                      />
                    </div>
                    {actualClosingCash && (
                      <div className={`flex items-center justify-between text-sm font-semibold ${isShortfall ? 'text-red-600' : 'text-green-600'}`}>
                        <span>{isShortfall ? 'Shortfall:' : 'Excess:'}</span>
                        <span className="flex items-center gap-1">
                          {isShortfall ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
                          ₹{Math.abs(variance).toLocaleString('en-IN')}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Notes */}
                  <div className="space-y-1">
                    <label className="text-sm text-gray-600">Notes (optional):</label>
                    <textarea
                      value={shiftNotes}
                      onChange={e => setShiftNotes(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none resize-none"
                      rows={2}
                      placeholder="Any notes about this shift..."
                    />
                  </div>

                  {isLargeShortfall && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2">
                      <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                      <p className="text-sm text-red-700">Large shortfall detected. Please verify cash count before closing.</p>
                    </div>
                  )}
                </>
              ) : (
                /* Fallback when shiftStats fails to load */
                <>
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-2">
                    <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                    <div className="text-sm text-amber-800">
                      <p className="font-semibold mb-1">Unable to load shift statistics</p>
                      <p className="text-amber-700">You can still close the shift manually. Enter the actual cash amount below.</p>
                    </div>
                  </div>

                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Shift Started:</span>
                      <span className="text-gray-900 font-medium">{new Date(currentShift.opening_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Opening Cash:</span>
                      <span className="text-gray-900 font-medium">₹{Number(currentShift.opening_cash || 0).toLocaleString('en-IN')}</span>
                    </div>
                  </div>

                  <div className="border border-gray-200 rounded-lg p-4 space-y-3">
                    <div className="text-sm font-semibold text-gray-900">Manual Cash Entry</div>
                    <div className="space-y-1">
                      <label className="text-sm text-gray-600">Actual Closing Cash:</label>
                      <input
                        type="number"
                        value={actualClosingCash}
                        onChange={e => setActualClosingCash(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium focus:border-amber-500 outline-none"
                        placeholder="Enter actual cash amount"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-sm text-gray-600">Notes (optional):</label>
                    <textarea
                      value={shiftNotes}
                      onChange={e => setShiftNotes(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none resize-none"
                      rows={2}
                      placeholder="Any notes about this shift..."
                    />
                  </div>
                </>
              )}
            </div>

            <div className="p-6 border-t border-gray-200 flex justify-end gap-3 flex-shrink-0">
              <button
                onClick={() => setShowShiftCloseModal(false)}
                className="px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleCloseShift}
                disabled={!actualClosingCash}
                className={`px-4 py-2 text-sm font-semibold rounded-lg transition-colors ${
                  !actualClosingCash
                    ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                    : 'bg-amber-500 text-white hover:bg-amber-600'
                }`}
              >
                Confirm Close Shift
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shift History Modal */}
      {showShiftHistory && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[9] overflow-y-auto">
            <div className="p-6 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">Shift History</h2>
              <button onClick={() => setShowShiftHistory(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>
            <div className="p-4">
              {shiftHistoryLoading ? (
                <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
              ) : shiftHistory.length === 0 ? (
                <div className="text-center text-gray-400 text-sm py-8">No past shifts</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {shiftHistory.map(s => (
                    <div key={s.id} className="py-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-gray-800">{s.shift_name || 'Shift'}</span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${s.status === 'open' ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{s.status || 'closed'}</span>
                      </div>
                      <div className="text-xs text-gray-500 mt-1">
                        Opened {s.opening_time ? String(s.opening_time).slice(0, 16) : '—'}{s.opened_by_name ? ` by ${s.opened_by_name}` : ''}
                      </div>
                      {s.closing_time && (
                        <div className="text-xs text-gray-500">
                          Closed {String(s.closing_time).slice(0, 16)}{s.closed_by_name ? ` by ${s.closed_by_name}` : ''}
                        </div>
                      )}
                      {(s.opening_cash != null || s.closing_cash != null) && (
                        <div className="text-xs text-gray-400 mt-0.5">
                          Opening ₹{Number(s.opening_cash || 0).toFixed(0)}{s.closing_cash != null ? ` · Closing ₹${Number(s.closing_cash).toFixed(0)}` : ''}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Held Orders Modal */}
      {showHeldModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[9] overflow-y-auto">
            <div className="p-6 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">{t('pos.heldOrders')}</h2>
              <button onClick={() => setShowHeldModal(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            <div className="p-6">
              {heldOrders.length === 0 ? (
                <EmptyState icon={Pause} title={t('pos.noHeldOrders')} description={t('pos.noHeldOrdersDesc')} />
              ) : (
                <div className="space-y-2">
                  {heldOrders.map(order => (
                    <div key={order.id} className="flex items-center justify-between p-4 border border-gray-200 rounded-xl hover:border-amber-300 transition-colors">
                      <div>
                        <div className="text-sm font-bold text-gray-900">Order #{order.id} — {order.table_number || t('pos.takeaway')}</div>
                        <div className="text-xs text-gray-500">{order.created_at} · {currency}{Number(order.total || 0).toFixed(2)}</div>
                      </div>
                      <Button size="sm" onClick={() => resumeHeldOrder(order)}>{t('pos.resume')}</Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-6 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => setShowHeldModal(false)}
                className="px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
              >
                {t('common.close')}
              </button>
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
            {(contextMenu.table.status === 'occupied' || contextMenu.table.status === 'billing' || contextMenu.table.order_status) && (
              <div
                onClick={() => {
                  const t = contextMenu.table
                  newOrderForTableRef.current = t.id
                  setContextMenu(null)
                  setSelectedTable({ ...t })
                  toast.info(`New bill started on ${t.table_number} — existing bill kept separate`)
                }}
                style={{
                  padding: '10px 16px',
                  fontSize: '13px',
                  color: '#7c3aed',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'background 0.15s',
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = '#f5f3ff'}
                onMouseLeave={(e) => e.currentTarget.style.background = '#fff'}
              >
                ➕ New Bill (2nd party)
              </div>
            )}
            {(contextMenu.table.status === 'billing' || contextMenu.table.order_status === 'billed') && (
              <div
                onClick={() => {
                  setMergeSource(contextMenu.table)
                  setContextMenu(null)
                }}
                style={{
                  padding: '10px 16px',
                  fontSize: '13px',
                  color: '#047857',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'background 0.15s',
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = '#ecfdf5'}
                onMouseLeave={(e) => e.currentTarget.style.background = '#fff'}
              >
                🧾 Merge Into Table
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

      {/* Merge Bill picker — pick the table that absorbs this bill */}
      {mergeSource && (
        <div
          onClick={() => setMergeSource(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: '14px', padding: '20px', width: '340px', maxWidth: '90vw', boxShadow: '0 12px 40px rgba(0,0,0,0.25)' }}
          >
            <div style={{ fontSize: '15px', fontWeight: '800', color: '#111827', marginBottom: '4px' }}>
              Merge {mergeSource.table_number} into…
            </div>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '14px' }}>
              Both bills are voided and one merged bill is generated on the chosen table; {mergeSource.table_number} becomes available
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
              {tables.filter(t => t.id !== mergeSource.id && (t.status === 'billing' || t.order_status === 'billed')).map(t => (
                <button
                  key={t.id}
                  onClick={() => handleMergeTable(t)}
                  style={{
                    padding: '10px 8px', borderRadius: '10px', border: '2px solid #a16207',
                    background: '#eab308', cursor: 'pointer', transition: 'all 0.15s',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px',
                  }}
                >
                  <span style={{ fontSize: '14px', fontWeight: '800', color: '#fff' }}>{t.table_number}</span>
                  <span style={{ fontSize: '11px', fontWeight: '700', color: 'rgba(255,255,255,0.9)' }}>
                    {fmtPrice(t.current_bill || 0, currency)}
                  </span>
                  <span style={{
                    fontSize: '8px', fontWeight: '800', color: '#713f12',
                    background: 'rgba(255,255,255,0.85)', borderRadius: '4px', padding: '1px 5px',
                  }}>BILL</span>
                </button>
              ))}
              {tables.filter(t => t.id !== mergeSource.id && (t.status === 'billing' || t.order_status === 'billed')).length === 0 && (
                <div style={{ gridColumn: '1/-1', textAlign: 'center', color: '#9ca3af', fontSize: '13px', padding: '20px 0' }}>
                  No other bill-ready tables
                </div>
              )}
            </div>
            <button
              onClick={() => setMergeSource(null)}
              style={{ marginTop: '14px', width: '100%', padding: '10px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#fff', fontSize: '13px', fontWeight: '600', color: '#374151', cursor: 'pointer' }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Multi-bill picker — table has >1 active order/bill */}
      <TableBillsModal
        isOpen={showTableBills}
        onClose={() => setShowTableBills(false)}
        tableNumber={selectedTable?.table_number}
        orders={tableOrdersList}
        onOpenOrder={openTableOrder}
        onNewOrder={startNewOrder}
        currency={currency}
      />

      {/* Owner PIN — regen voids the bill */}
      <PinConfirmModal
        isOpen={confirmRegenerateBill}
        onClose={() => { setConfirmRegenerateBill(false); setRegenPinErr('') }}
        onSubmit={handleRegenerateBill}
        busy={regenBusy}
        error={regenPinErr}
        title="Regenerate Bill?"
        message="This will void the current bill — logged with your PIN — and let you create a new one with all current items."
        confirmLabel="Void & Regenerate"
      />

      {/* Confirm: Delete Table — owner PIN */}
      <PinConfirmModal
        isOpen={!!confirmDeleteTable}
        onClose={() => { setConfirmDeleteTable(null); setDelPinErr('') }}
        onSubmit={handleDeleteTable}
        busy={deletingTable}
        error={delPinErr}
        title={`Delete ${confirmDeleteTable?.table_number}?`}
        message="This action cannot be undone — it is logged with your PIN."
        confirmLabel="Delete Table"
      />

      {/* Owner PIN — merge voids both bills */}
      <PinConfirmModal
        isOpen={!!mergePinTarget}
        onClose={() => { setMergePinTarget(null); setMergePinErr('') }}
        onSubmit={async (p) => { setMergePinBusy(true); await handleMergeTable(mergePinTarget, p); setMergePinBusy(false) }}
        busy={mergePinBusy}
        error={mergePinErr}
        title="Merge tables with bills?"
        message="Merging voids the bills on both tables — each void is logged with your PIN — then creates one combined bill."
        confirmLabel="Void Bills & Merge"
      />

      {/* Bill complete — share actions (post-commit, non-blocking) */}
      <Modal
        isOpen={!!completedBill}
        onClose={() => setCompletedBill(null)}
        title="Bill Complete"
        size="sm"
      >
        <div className="space-y-3 py-2">
          <div className="text-center">
            {completedBill?.billNumber && (
              <div className="text-xs font-bold text-amber-600 tracking-wide mb-1">{completedBill.billNumber}</div>
            )}
            <div className="text-2xl font-bold text-gray-900">{fmtPrice(completedBill?.grandTotal, currency)}</div>
            <div className="text-xs text-gray-500 mt-1">
              {paymentSummaryLine({
                payments: completedBill?.payments,
                paidAmount: completedBill?.paidAmount,
                remaining: completedBill?.remaining,
                paymentMethod: completedBill?.paymentMethod,
                total: completedBill?.grandTotal,
              }) || (completedBill?.paymentMethod === 'khata' ? 'Added to Khata' : `Paid via ${String(completedBill?.paymentMethod || '').toUpperCase()}`)}
              {completedBill?.customerName ? ` · ${completedBill.customerName}` : ''}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" icon={Printer} onClick={sharePrint}>Print</Button>
            <Button variant="secondary" icon={Send} onClick={sharePdf}>Share Bill</Button>
            <Button
              variant="secondary" icon={Smartphone} onClick={shareWhatsApp}
              disabled={!normalizeIndianPhone(completedBill?.customerPhone)}
              title={normalizeIndianPhone(completedBill?.customerPhone) ? 'Open WhatsApp with bill' : 'No customer phone'}
            >WhatsApp</Button>
            <Button
              variant="secondary" icon={Smartphone} onClick={shareSms}
              disabled={!normalizeIndianPhone(completedBill?.customerPhone)}
              title={normalizeIndianPhone(completedBill?.customerPhone) ? 'Open SMS with bill' : 'No customer phone'}
            >SMS</Button>
          </div>
          {!normalizeIndianPhone(completedBill?.customerPhone) && (
            <p className="text-[11px] text-gray-400 text-center">Add a customer phone to enable WhatsApp/SMS.</p>
          )}
          <Button className="w-full" onClick={() => setCompletedBill(null)}>Done</Button>
        </div>
      </Modal>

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
    </div>
  )
}
