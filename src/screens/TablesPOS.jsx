import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Minus, Trash2, CreditCard, Banknote, Smartphone, Tag, Search, Pause, Printer, Grid3X3, RefreshCw, Users, Clock, GripVertical, Settings, BookOpen, Play, Square, X, AlertTriangle, CheckCircle, Calculator, ArrowLeftRight, TrendingUp, Wine, Save } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Button } from '../components/shared/Button'
import { useCartStore } from '../store/cartStore'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useLangStore } from '../store/langStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { formatDistanceToNow, parseISO } from 'date-fns'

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

// Module-level persistence for cart state
let _cartsByTable = {}
let _cartStartTime = {}
let _activeCartTables = new Set()

const TABLE_STATUS_COLORS = {
  available: 'bg-white border-2 border-gray-200',
  occupied: 'bg-red-600 border-2 border-red-800',
  billing: 'bg-yellow-500 border-2 border-yellow-700',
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

  // Column widths (resizable)
  const [colWidths, setColWidths] = useState(() => {
    const saved = localStorage.getItem('samindra_col_widths')
    if (saved) {
      try {
        return JSON.parse(saved)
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
  const [categories, setCategories] = useState([])
  const [allMenuItems, setAllMenuItems] = useState([])
  const [selectedTable, setSelectedTable] = useState(null)
  const [activeCat, setActiveCat] = useState('all')
  const [activeCartTables, setActiveCartTables] = useState(new Set(_activeCartTables))
  const [search, setSearch] = useState('')
  const [activeLiquorFamily, setActiveLiquorFamily] = useState('all')
  const [discountType, setDiscountType] = useState('none')
  const [discountValue, setDiscountValue] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const paymentMethodRef = useRef('cash')
  const [khataCustomerName, setKhataCustomerName] = useState('')
  const [tableKhataInfo, setTableKhataInfo] = useState(null)

  const handlePaymentMethodChange = async (method) => {
    const logMsg = `=== PAYMENT METHOD CHANGE ===\nButton clicked: ${method}\nBefore update - paymentMethod: ${paymentMethod}\nBefore update - paymentMethodRef.current: ${paymentMethodRef.current}`
    console.log(logMsg)
    window.api?.debug?.log?.(logMsg)
    paymentMethodRef.current = method
    setPaymentMethod(method)
    const logMsg2 = `After update - paymentMethod: ${paymentMethod}\nAfter update - paymentMethodRef.current: ${paymentMethodRef.current}\n=============================`
    console.log(logMsg2)
    window.api?.debug?.log?.(logMsg2)
    if (method === 'khata') {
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
  }

  const updateActiveCartTables = (updater) => {
    setActiveCartTables(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      _activeCartTables = next
      return next
    })
  }
  const [currentOrderId, setCurrentOrderId] = useState(null)
  const [generatedBillId, setGeneratedBillId] = useState(null)
  const [showPayModal, setShowPayModal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [gstRate, setGstRate] = useState(foodGst)
  const [todayStats, setTodayStats] = useState({ total_amount: 0, bill_count: 0 })
  const [lastUpdated, setLastUpdated] = useState(Date.now())
  const [confirmRemoveId, setConfirmRemoveId] = useState(null)
  const [lowStockCounts, setLowStockCounts] = useState({ bar: 0, kitchen: 0 })
  const [lowCounterCount, setLowCounterCount] = useState(0)
  const searchInputRef = useRef(null)
  const [localCart, setLocalCart] = useState([])
  const cartsByTable = useRef(_cartsByTable)
  const cartStartTime = useRef(_cartStartTime)
  const barcodeBufferRef = useRef('')
  const barcodeTimeoutRef = useRef(null)
  const [scannerActive, setScannerActive] = useState(false)
  const scannerStateRef = useRef({})
  const hydratingOrderRef = useRef(false)
  const creatingOrderRef = useRef(false)
  const billedToastShownRef = useRef(new Set())

  // TopBar state variables
  const [time, setTime] = useState(new Date())
  const [currentShift, setCurrentShift] = useState(null)
  const [showShiftCloseModal, setShowShiftCloseModal] = useState(false)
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
  const [confirmRegenerateBill, setConfirmRegenerateBill] = useState(false)
  const [deletingTable, setDeletingTable] = useState(false)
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
  }, [])

  const loadMenuData = useCallback(async () => {
    const [cats, items] = await Promise.all([
      window.api.menu.getCategories(),
      window.api.menu.getItems(),
    ])
    const uniqueCategories = Array.from(
      new Map(cats.map(cat => [cat.id, cat])).values()
    )
    // Only show main categories: Starters, Main Course, Liquor
    const mainCategories = uniqueCategories.filter(cat => 
      ['Starters', 'Main Course', 'Liquor'].includes(cat.name)
    )
    setCategories(mainCategories)
    setAllMenuItems(items)
  }, [])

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

  const syncAll = useCallback(async () => {
    await Promise.all([loadTables(), loadMenuData(), loadTodayStats(), loadLowStockCounts(), loadLowCounterCount()])
    setLastUpdated(Date.now())
  }, [loadTables, loadMenuData, loadTodayStats, loadLowStockCounts, loadLowCounterCount])

  // Initial load
  useEffect(() => {
    const init = async () => {
      setLoading(true)
      await Promise.all([loadTables(), loadMenuData(), loadTodayStats()])
      setLoading(false)
    }
    init()
  }, [loadTables, loadMenuData, loadTodayStats])

  // Load persisted order state when table selected
  useEffect(() => {
    let cancelled = false

    const restoreTableState = async () => {
      if (!selectedTable) {
        setLocalCart([])
        setGeneratedBillId(null)
        setCurrentOrderId(null)
        return
      }

      hydratingOrderRef.current = true

      let restoredCart = cartsByTable.current[selectedTable.id] || []
      let restoredBillId = null
      let restoredOrderId = null

      const selectedTableStatus = selectedTable.order_status
        ? selectedTable.order_status === 'billed' ? 'billing' : 'occupied'
        : selectedTable.status

      if (selectedTableStatus === 'billing') {
        try {
          const bill = await window.api.billing.getBilledOrder(selectedTable.id)
          if (!cancelled && bill?.id) {
            restoredBillId = bill.id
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
            }))
            if (!cartStartTime.current[selectedTable.id]) {
              cartStartTime.current[selectedTable.id] = openOrder.created_at || new Date().toISOString()
            }
          }
        } catch (e) {
          // Ignore recovery errors
        }
      }

      if (cancelled) return

      cartsByTable.current[selectedTable.id] = restoredCart
      setCurrentOrderId(restoredOrderId)
      setGeneratedBillId(restoredBillId)
      setLocalCart(restoredCart)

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
  }, [selectedTable])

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
    intervalRef.current = setInterval(sync, 15000)
    return () => clearInterval(intervalRef.current)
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
    scannerStateRef.current = { selectedTable, localCart, showPayModal, generatedBillId }
  })

  // Barcode scanner listener (HID keyboard emulation) — registered ONCE, reads state via refs
  useEffect(() => {
    const handleKeyDown = async (e) => {
      const { showPayModal, selectedTable, localCart, generatedBillId } = scannerStateRef.current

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
              if (!selectedTable) {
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
                  unit_price: item.price,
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

  // Table restore is handled by the persisted-order effect above.

  // Update activeCartTables when table is selected based on saved cart
  useEffect(() => {
    if (selectedTable) {
      const savedCart =
        cartsByTable.current[selectedTable.id] || []

      // Update activeCartTables based on
      // whether table has items in its cart
      if (savedCart.length > 0) {
        updateActiveCartTables(prev =>
          new Set([...prev, selectedTable.id])
        )
      }
      // If no items — leave activeCartTables as is
      // (other tables keep their RED status)
    }
  }, [selectedTable])

  // Save cart to cartsByTable on every localCart change
  useEffect(() => {
    if (selectedTable) {
      cartsByTable.current[selectedTable.id] =
        localCart
    }
  }, [localCart, selectedTable])

  useEffect(() => {
    if (!selectedTable || hydratingOrderRef.current || generatedBillId) {
      return
    }

    const timer = setTimeout(async () => {
      const items = localCart.map(item => ({
        menu_item_id: item.menu_item_id,
        name: item.item_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
      }))

      if (localCart.length === 0) {
        if (currentOrderId) {
          const cancelRes = await window.api.orders.cancel(currentOrderId)
          if (cancelRes?.success) {
            setCurrentOrderId(null)
            await loadTables()
          }
        }
        return
      }

      if (!currentOrderId) {
        if (creatingOrderRef.current) return

        creatingOrderRef.current = true
        const createRes = await window.api.orders.create({
          table_id: selectedTable.id,
          user_id: user?.id,
          items,
        })
        creatingOrderRef.current = false

        if (createRes?.success) {
          setCurrentOrderId(createRes.orderId)
          await loadTables()
        }
        return
      }

      await window.api.orders.replaceItems(currentOrderId, items)
    }, 150)

    return () => clearTimeout(timer)
  }, [selectedTable, localCart, generatedBillId, currentOrderId, user?.id, loadTables])

  // Update activeCartTables when cart becomes empty or has items
  useEffect(() => {
    if (selectedTable) {
      if (localCart.length === 0) {
        updateActiveCartTables(prev => {
          const next = new Set(prev)
          next.delete(selectedTable.id)
          return next
        })
      } else {
        updateActiveCartTables(prev =>
          new Set([...prev, selectedTable.id])
        )
      }
    }
  }, [localCart, selectedTable])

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
  const gstAmount = taxableAmount * gstRate / 100
  const grandTotal = taxableAmount + gstAmount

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
      const searchTerm = search.toLowerCase()
      return allMenuItems.filter(i =>
        i.is_available && (
          i.name.toLowerCase().includes(searchTerm) ||
          i.category_name?.toLowerCase().includes(searchTerm) ||
          i.liquor_family?.toLowerCase().includes(searchTerm)
        )
      )
    }
    if (activeCat === 'all') {
      return allMenuItems.filter(i => i.is_available)
    }
    return allMenuItems.filter(i => i.category_id === activeCat && i.is_available)
  }, [allMenuItems, activeCat, search])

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
  const handleAddToCart = useCallback((item) => {
    if (!selectedTable) {
      toast.error(t('pos.selectTableFirst'))
      return
    }

    // Trigger pulse animation
    setPulsedItem(item.id)
    setTimeout(() => setPulsedItem(null), 200)

    // Add table to active cart tables
    updateActiveCartTables(prev => new Set([...prev, selectedTable.id]))

    // Set cart start time if this is the first item
    if (!cartsByTable.current[selectedTable.id] ||
        cartsByTable.current[selectedTable.id].length === 0) {
      cartStartTime.current[selectedTable.id] = new Date().toISOString()
    }

    // Immediately update local cart - no async, no waiting
    setLocalCart(prev => {
      const existing = prev.find(i => i.menu_item_id === item.id)
      if (existing) {
        return prev.map(i =>
          i.menu_item_id === item.id
            ? { ...i, quantity: i.quantity + 1 }
            : i
        )
      }
      return [...prev, {
        menu_item_id: item.id,
        item_name: item.name,
        unit_price: item.price,
        quantity: 1,
        category_name: item.category_name,
      }]
    })
  }, [selectedTable, toast, t])

  const searchPlaceholder = isLiquorCategoryActive
    ? 'Search whisky, rum, beer, brand...' 
    : 'Search items — matki fry, dal tadka, royal stag...'

  const handleUpdateQty = (orderItem, delta) => {
    const newQty = orderItem.quantity + delta
    if (newQty <= 0) {
      if (confirmRemoveId === orderItem.menu_item_id) {
        setLocalCart(prev => prev.filter(i => i.menu_item_id !== orderItem.menu_item_id))
        setConfirmRemoveId(null)
      } else {
        setConfirmRemoveId(orderItem.menu_item_id)
        setTimeout(() => setConfirmRemoveId(null), 2000)
      }
    } else {
      setLocalCart(prev => prev.map(i =>
        i.menu_item_id === orderItem.menu_item_id
          ? { ...i, quantity: newQty }
          : i
      ))
    }
  }



  const handleGenerateBill = async () => {
    await handleBillGeneration(true)
  }

  const handleSaveBill = async () => {
    await handleBillGeneration(false)
  }

  const handleBillGeneration = async (print) => {
    if (localCart.length === 0) {
      toast.error(t('pos.noItems'))
      return
    }

    if (generatedBillId) {
      setGeneratedBillId(null)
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

    const billRes = await window.api.billing.generateBill({
      order_id: currentOrderId,
      table_id: selectedTable.id,
      user_id: user?.id,
      items: itemsWithInventory,
      subtotal,
      food_subtotal: foodSubtotal,
      liquor_subtotal: liquorSubtotal,
      gst_percent: gstRate,
      gst_amount: gstAmount,
      food_gst_percent: foodGst,
      food_gst_amount: foodSubtotal * foodGst / 100,
      liquor_excise_percent: liquorGst,
      liquor_excise_amount: liquorSubtotal * liquorGst / 100,
      discount_type: discountType,
      discount_value: parseFloat(discountValue) || 0,
      discount_amount: discountAmount,
      grand_total: grandTotal,
      payment_method: paymentMethod,
      khata_customer_name: khataCustomerName,
      created_by: user?.id,
    }, print)

    if (billRes.success) {
      toast.success(`Bill ${billRes.billNumber} generated!`)
      setGeneratedBillId(billRes.billId)
      setCurrentOrderId(billRes.orderId)

      // Load khata info for this table
      window.api.billing.getTableKhata(selectedTable.id)
        .then(info => setTableKhataInfo(info))
        .catch(() => {})

      // Optimistically turn table yellow immediately
      setTables(prev => prev.map(t =>
        t.id === selectedTable.id
          ? { ...t, status: 'billing' }
          : t
      ))

      // Remove from activeCartTables since cart is now billed
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(selectedTable.id)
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
      toast.error(billRes.error)
    }
  }

  const handleCompletePayment = async () => {
    if (!generatedBillId) {
      toast.error('Please generate a bill first')
      return
    }

    const logMsg = `handleCompletePayment: State values - paymentMethod: ${paymentMethod}, paymentMethodRef.current: ${paymentMethodRef.current}, khataCustomerName: ${khataCustomerName}`
    console.log(logMsg)
    window.api?.debug?.log?.(logMsg)

    // Use ref value to guarantee the selected payment method is available
    const actualPaymentMethod = paymentMethodRef.current || 'cash'
    const actualKhataCustomerName = khataCustomerName || null

    const logMsg2 = `handleCompletePayment: Sending to backend - actualPaymentMethod: ${actualPaymentMethod}, actualKhataCustomerName: ${actualKhataCustomerName}`
    console.log(logMsg2)
    window.api?.debug?.log?.(logMsg2)

    const payRes = await window.api.billing.completePayment(generatedBillId, actualPaymentMethod, actualKhataCustomerName)

    if (payRes.success) {
      const paidTableId = selectedTable?.id

      // 1. Update table from backend response (reliable, no race condition)
      if (payRes.table) {
        setTables(prev => prev.map(t =>
          t.id === payRes.table.id ? payRes.table : t
        ))
      }

      // 2. Clear cart state
      setLocalCart([])
      billedToastShownRef.current.delete(generatedBillId)
      setGeneratedBillId(null)
      setCurrentOrderId(null)
      if (paidTableId) {
        delete cartsByTable.current[paidTableId]
        delete cartStartTime.current[paidTableId]
      }
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(paidTableId)
        return next
      })

      // 3. Close modal and clear fields
      setShowPayModal(false)
      setKhataCustomerName('')
      setTableKhataInfo(null)

      // 4. Refresh tables and stats after payment to ensure state sync
      await syncAll()
      await loadTodayStats()

      // 5. Deselect table LAST
      setSelectedTable(null)

      // 6. Flash animation
      setFlashTable(paidTableId)
      setTimeout(() => setFlashTable(null), 700)

      // 7. Toast
      if (paymentMethod === 'khata') {
        toast.success(
          `Khata added — ₹${grandTotal.toFixed(0)} pending` +
          (khataCustomerName ? ` for ${khataCustomerName}` : '')
        )
      } else {
        toast.success(`Payment complete! ${fmtPrice(grandTotal, currency)}`)
      }
    } else {
      toast.error(payRes.error)
    }
  }

  const handleRegenerateBill = async () => {
    if (!generatedBillId) return

    const cancelRes = await window.api.billing.cancelBill(generatedBillId)
    if (!cancelRes?.success) {
      toast.error(cancelRes?.error || 'Failed to void existing bill')
      return
    }

    billedToastShownRef.current.delete(generatedBillId)
    setGeneratedBillId(null)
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
      })

      if (!res.success) {
        toast.error(res.error)
        return
      }

      // Hold the order
      await window.api.orders.hold(res.orderId)

      // Clear cart
      setLocalCart([])
      delete cartsByTable.current[selectedTable?.id]

      toast.success('Order held successfully')
      await loadTables()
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
    
    // Clear current cart
    setLocalCart([])
    
    // Set selected table if exists
    if (table) {
      setSelectedTable(table)
    }

    // Add items to cart
    const cartItems = full.items.map(item => ({
      menu_item_id: item.menu_item_id,
      item_name: item.item_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }))
    setLocalCart(cartItems)

    // Save to cartsByTable using the table object directly (not state)
    if (table) {
      cartsByTable.current[table.id] = cartItems
    }

    setShowHeldModal(false)
    toast.success(`Resumed order for ${full.table_number || 'Takeaway'}`)
  }


  // TopBar: Shift handler functions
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
    const expectedCash = shiftStats 
      ? (currentShift.opening_cash || 0) + (shiftStats.cash_sales || 0)
      : actualCash // Use actual as expected when stats unavailable
    const variance = shiftStats ? actualCash - expectedCash : 0

    try {
      const result = await window.api.shifts.close(currentShift.id, {
        closed_by: user?.id,
        closing_cash: actualCash,
        expected_closing_cash: expectedCash,
        cash_variance: variance,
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
      updateActiveCartTables(prev => {
        const next = new Set(prev)
        next.delete(confirmResetTable.id)
        return next
      })
      if (selectedTable?.id === confirmResetTable.id) {
        setSelectedTable(null)
        setLocalCart([])
        setGeneratedBillId(null)
        setCurrentOrderId(null)
      }
      await loadTables()
    } else {
      toast.error(r.error || 'Reset failed')
    }
  }

  const tableStats = {
    available: tables.filter(t => t.status === 'available').length,
    occupied: tables.filter(t => t.status === 'occupied').length,
    billing: tables.filter(t => t.status === 'billing').length,
    reserved: tables.filter(t => t.status === 'reserved').length,
  }

  const liveOrderValue = tables.reduce((sum, t) => sum + (t.current_bill || 0), 0)

  // TopBar: Computed time values
  const timeFmt = time.toLocaleTimeString('en-IN', {
    hour: '2-digit', minute: '2-digit', hour12: true
  })
  const dateFmt = time.toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short'
  })

  // TopBar: Computed values for shift modal
  const expectedClosingCash = (currentShift?.opening_cash || 0) + (shiftStats?.cash_sales || 0)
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
            onClick={() => { loadTables(); loadTodayStats() }}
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
                  width: '30px', height: '30px',
                  borderRadius: '7px',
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

          {/* Add table button */}
          <div className="p-2 border-b border-gray-100">
            <button onClick={() => {
              setNewTableForm({
                table_number: '',
                capacity: '4',
                floor_name: 'Ground Floor',
              })
              setShowAddTableModal(true)
            }} className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-colors">
              <Plus className="w-3.5 h-3.5" /> {t('tables.addTable')}
            </button>
          </div>

          {/* Table grid */}
          <div className="flex-1 overflow-y-auto p-2">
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
              <div className="grid grid-cols-3 gap-2">
                {tables.map(table => {
                  const isSelected = selectedTable?.id === table.id
                  const hasLocalCart = activeCartTables.has(table.id)
                  const derivedStatus = table.order_status
                    ? table.order_status === 'billed' ? 'billing' : 'occupied'
                    : table.status
                  const localStatus = hasLocalCart && derivedStatus !== 'billing'
                    ? 'occupied'
                    : derivedStatus
                  const statusStyle = TABLE_STATUS_COLORS[localStatus] || TABLE_STATUS_COLORS.available
                  const textStyle = TABLE_STATUS_TEXT[localStatus] || TABLE_STATUS_TEXT.available
                  
                  return (
                    <div
                      key={table.id}
                      onClick={() => setSelectedTable(table)}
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
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            table
                          })
                        }}
                        style={{ width: '100%', height: '100%' }}
                      >
                        <div className="font-bold" style={{ color: textStyle.color, fontSize: '14px' }}>{table.table_number}</div>
                      <div className="h-px my-1" style={{ backgroundColor: localStatus === 'available' ? '#e5e7eb' : 'rgba(255,255,255,0.3)' }}></div>
                      <div className="font-semibold" style={{ color: textStyle.color, fontSize: '11px' }}>
                        {table.capacity} seats · {localStatus}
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
                      {derivedStatus === 'billing' && table.current_bill > 0 && (
                        <div style={{
                          fontWeight: '700',
                          fontSize: '13px',
                          color: '#fff',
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
                })}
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
          {!selectedTable ? (
            <div className="flex-1 flex items-center justify-center">
              <EmptyState icon={Grid3X3} title={t('pos.selectTable')} description={t('pos.selectTableDesc')} />
            </div>
          ) : (
            <>
              {/* Table header */}
              <div className="bg-white border-b border-gray-200 px-4 py-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-lg font-bold text-gray-900">{selectedTable.table_number}</div>
                    <div className="text-xs text-gray-500">{selectedTable.floor_name} · {selectedTable.capacity} {t('tables.seats')}</div>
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
                {/* Barcode scanner indicator */}
                {scannerActive && (
                  <div className="mt-2 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <div className="w-2 h-2 bg-amber-500 rounded-full animate-pulse" />
                    <span className="text-xs font-semibold text-amber-700">Barcode scanner active</span>
                  </div>
                )}
              </div>

              {/* Category pills */}
              <div className="px-3 py-2 bg-white border-b border-gray-200 overflow-x-auto" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch', scrollSnapType: 'x mandatory' }}>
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
                  <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch' }}>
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
                                <div className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-[0.12em] border ${familyMeta.chip}`}>{family}</div>
                                <div className="text-[11px] text-gray-500 mt-1">{familyGroups ? Object.values(familyGroups).reduce((sum, items) => sum + items.length, 0) : 0} size options</div>
                              </div>
                            </div>
                            <div className="space-y-3">
                              {brands.map(([brandName, items]) => {
                                const sortedItems = [...items].sort((a, b) => (a.peg_size_ml || 0) - (b.peg_size_ml || 0))
                                return (
                                  <div key={brandName} style={{ maxWidth: '600px' }}>
                                    <div className="flex items-center justify-between mb-2">
                                      <div className="font-bold text-gray-900" style={{ fontSize: '13px' }}>{brandName}</div>
                                      <div className={`text-[10px] font-bold ${familyMeta.accent}`}>{family}</div>
                                    </div>
                                    <div className="grid grid-cols-4 gap-2">
                                      {sortedItems.map(item => {
                                        const inOrder = localCart.find(i => i.menu_item_id === item.id)
                                        return (
                                          <button
                                            key={item.id}
                                            onClick={() => handleAddToCart(item)}
                                            className={`bg-white border rounded-lg p-2 text-left hover:shadow-md transition-all group relative cursor-pointer flex items-center gap-2 ${
                                              inOrder ? 'border-2 border-emerald-500' : 'border-gray-200 hover:border-amber-300'
                                            }`}
                                          >
                                            {inOrder && (
                                              <div className="absolute -top-2 -right-2 w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[10px] font-bold text-white">
                                                {inOrder.quantity}
                                              </div>
                                            )}
                                            <div className="flex-1">
                                              <div className="text-[11px] font-bold text-gray-700">{item.peg_size_ml}ml</div>
                                              <div className="text-[13px] font-extrabold text-amber-600">{fmtPrice(item.price, currency)}</div>
                                            </div>
                                            <Plus className="w-4 h-4 text-gray-400 group-hover:text-amber-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </div>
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
                      className="grid grid-cols-3 gap-3 menu-grid-fade"
                    >
                      {displayedItems.map(item => {
                        const inOrder = localCart.find(i => i.menu_item_id === item.id)
                        return (
                          <div
                            key={item.id}
                            onClick={() => handleAddToCart(item)}
                            className={`bg-white border rounded-xl p-3 text-left hover:shadow-md transition-all group relative cursor-pointer ${
                              inOrder ? 'border-l-4 border-l-emerald-500 border-gray-200' : 'border-gray-200 hover:border-amber-300'
                            } hover:-translate-y-0.5`}
                          >
                            {inOrder && (
                              <div className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center text-xs font-bold text-white">
                                {inOrder.quantity}
                              </div>
                            )}
                            <div className="text-2xl mb-2">{item.category_icon || '🍽️'}</div>
                            <div className="text-sm font-bold text-gray-900 leading-tight mb-1 line-clamp-2" style={{ fontSize: '13px' }}>{item.name}</div>
                            {search && (
                              <div className="text-[10px] text-gray-500 mb-1">{item.category_name}</div>
                            )}
                            {item.peg_size_ml && (
                              <span style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>
                                {item.peg_size_ml}ml
                              </span>
                            )}
                            <div className="text-[15px] font-extrabold text-amber-600">{fmtPrice(item.price, currency)}</div>
                            <button className={`absolute bottom-2 right-2 bg-amber-500 rounded-full flex items-center justify-center text-white hover:bg-amber-600 transition-colors ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`} style={{ width: '32px', height: '32px', minWidth: '32px', minHeight: '32px' }}>
                              <Plus className="w-5 h-5" style={{ fontSize: '20px' }} />
                            </button>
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
          {!selectedTable ? (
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
                          <div className="text-[13px] font-semibold text-gray-900 truncate">{item.item_name}</div>
                          <div className="text-[13px] text-gray-500">{fmtPrice(item.unit_price, currency)}</div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button 
                            onClick={() => handleUpdateQty(item, -1)} 
                            className={`w-7 h-7 flex items-center justify-center rounded-lg transition-colors ${
                              confirmRemoveId === item.id 
                                ? 'bg-red-500 hover:bg-red-600 text-white' 
                                : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                            }`}
                          >
                            {confirmRemoveId === item.id ? <span className="text-[10px] font-bold">?</span> : <Minus className="w-3.5 h-3.5" />}
                          </button>
                          <span className="text-[13px] font-bold w-6 text-center">{item.quantity}</span>
                          <button onClick={() => handleUpdateQty(item, 1)} className="w-7 h-7 flex items-center justify-center rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-700 transition-colors">
                            <Plus className="w-3.5 h-3.5" />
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
                    <div className="flex justify-between text-gray-700"><span>{t('pos.gst')} ({gstRate}%)</span><span className="font-semibold">{fmtPrice(gstAmount, currency)}</span></div>
                    <div className="flex justify-between text-base font-extrabold text-gray-900 pt-2 border-t-2 border-gray-200 bg-amber-50 px-2 py-1 rounded-lg">
                      <span>{t('pos.grandTotal')}</span><span className="text-amber-600" style={{ fontSize: '16px' }}>{fmtPrice(grandTotal, currency)}</span>
                    </div>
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
                      <div className="grid grid-cols-3 gap-1.5">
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
                          onChange={e => setKhataCustomerName(e.target.value)}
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
                          <CreditCard className="w-4 h-4" /> {t('pos.completePayment')} · {fmtPrice(grandTotal, currency)}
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
        title={t('pos.confirmPayment')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowPayModal(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleCompletePayment}>
              {t('common.confirm')} {fmtPrice(grandTotal, currency)}
            </Button>
          </>
        }
      >
        <div className="text-center py-4">
          <div className="text-4xl font-extrabold text-amber-600 mb-1">{fmtPrice(grandTotal, currency)}</div>
          <div className="text-sm text-gray-500 mb-4">{selectedTable?.table_number || t('pos.takeaway')}</div>
          <div className="bg-gray-50 rounded-xl p-4 text-sm space-y-2">
            <div className="flex justify-between"><span className="text-gray-500">{t('pos.items')}</span><span className="font-semibold">{localCart.length}</span></div>
            {/* Food section */}
            {foodSubtotal > 0 && (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#6b7280' }}>🍛 Food Subtotal</span>
                  <span style={{ fontWeight:'600' }}>{fmtPrice(foodSubtotal, currency)}</span>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#6b7280' }}>Food GST ({gstRate}%)</span>
                  <span style={{ fontWeight:'600' }}>{fmtPrice(foodSubtotal * gstRate / 100, currency)}</span>
                </div>
              </>
            )}
            {/* Liquor section */}
            {liquorSubtotal > 0 && (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#6b7280' }}>🥃 Liquor Subtotal</span>
                  <span style={{ fontWeight:'600' }}>{fmtPrice(liquorSubtotal, currency)}</span>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'12px' }}>
                  <span style={{ color:'#6b7280' }}>State Excise (0%)</span>
                  <span style={{ fontWeight:'600' }}>{fmtPrice(0, currency)}</span>
                </div>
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
          </div>
          <div className="mt-4 text-sm font-semibold text-gray-700 capitalize">{t('pos.paymentVia')}: {paymentMethod}</div>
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
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col" role="dialog" aria-modal="true">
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

      {/* Held Orders Modal */}
      {showHeldModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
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

      {/* Confirm: Regenerate Bill */}
      <ConfirmDialog
        isOpen={confirmRegenerateBill}
        onClose={() => setConfirmRegenerateBill(false)}
        onConfirm={async () => {
          setConfirmRegenerateBill(false)
          await handleRegenerateBill()
        }}
        title="Regenerate Bill?"
        message="This will void the current bill and let you create a new one with all current items."
        confirmLabel="Regenerate"
        confirmVariant="primary"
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
    </div>
  )
}
