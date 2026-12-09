import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import { formatDistanceToNow, parseISO } from 'date-fns'
import { Grid3X3, ArrowLeft, Plus } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { PinConfirmModal } from '../components/PinConfirmModal'
import { Button } from '../components/shared/Button'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { paymentSummaryLine } from '../utils/billShare'
import { MenuBrowser } from '../components/pos/MenuBrowser'
import { QuickEditMenu } from '../components/menu/QuickEditMenu'
import { CartPanel } from '../components/pos/CartPanel'
import { ContextSwitcher } from '../components/pos/ContextSwitcher'
import { CustomerModal } from '../components/pos/CustomerModal'
import { LiquorVariationModal } from '../components/pos/LiquorVariationModal'
import { HeldOrdersModal } from '../components/pos/HeldOrdersModal'
import { EBillModal } from '../components/pos/EBillModal'
import { TableBillsModal } from '../components/pos/TableBillsModal'
import { SplitUpiQr } from '../components/pos/SplitUpiQr'
import { RoomChargeModal } from '../components/pos/RoomChargeModal'
import { ClampedMenu } from '../components/ClampedMenu'
import { fmtBtlMl } from '../utils/stockFmt'
import { matches } from '../utils/search'
import {
  fmtPrice, normalizeLiquorFamily, chargePrice,
  foodGroupCatIds, barGroupCatIds, isBarExtraCat, groupByBrand, mlLadderSort,
} from '../components/pos/posUtils'
import {
  _cartsByTable, _cartStartTime, _sentQtyByCart,
  getActiveCartTables, setActiveCartTables as setActiveCartTablesRegistry,
  _billedToastShown, _resumeCustomerForm,
  orderCartKey, quickOrderKey, rekeyCart,
} from '../store/posCartRegistry'

// PosScreen — order-taking screen for a single context:
//   /pos/table/:tableId  → dine-in on that table
//   /pos/quick/:type     → 'takeaway' | 'delivery' (table-less)
// All cart state lives in posCartRegistry so it survives navigation to
// TablesScreen and back. Business logic is ported verbatim from TablesPOS.

// Station routing for a menu item — resolved from its CATEGORY's print flags
// (v104): {kot} → KOT ticket, {bar} → BOT ticket, both → fires at both
// stations, neither → billed only (no station ticket). Items with no
// category fall back to the pre-v104 rule (is_liquor → bar).
function routeOf(allMenuItems, categories, menuItemId) {
  const mi = allMenuItems.find(m => m.id === menuItemId)
  const cat = mi && categories.find(c => Number(c.id) === Number(mi.category_id))
  if (cat && (cat.print_kot != null || cat.print_bar != null)) {
    return { kot: cat.print_kot === 1 || cat.print_kot === true, bar: cat.print_bar === 1 || cat.print_bar === true }
  }
  const liq = !!(mi && (mi.is_liquor === 1 || mi.is_liquor === true || mi.peg_size_ml))
  return { kot: !liq, bar: liq }
}

// Seed the per-line sent map from the server's AGGREGATE per-item totals.
// The server tracks sent quantities by menu_item_id and cannot tell duplicate
// cart lines (same item, different notes/peg) apart, so its total is allocated
// across same-item lines in cart order — earlier lines count as sent first.
// serverSent=null means the whole order is already fired (billed); lines
// without a menu_item_id are custom lines the server cannot track → treat as
// sent so a reopen never re-fires them. Existing entries win via Math.max so
// a re-seed can never un-send a line.
function seedSentQty(cart, serverSent, existing) {
  const map = { ...(existing || {}) }
  const pools = {}
  for (const i of cart) {
    const k = i.line_key ?? i.menu_item_id ?? i.item_name
    const mi = i.menu_item_id
    if (!(mi in pools)) {
      pools[mi] = (!serverSent || mi == null) ? Infinity : (Number(serverSent[mi]) || 0)
    }
    const s = Math.min(Number(i.quantity) || 0, pools[mi])
    pools[mi] -= s
    map[k] = Math.max(map[k] || 0, s)
  }
  return map
}

// Stock bucket cell — tiny muted label + bold value, colour-coded to the pool
// it belongs to so TP reads indigo and NTP reads rose at a glance. A zero
// bucket collapses to a muted '—' so live stock stands out from the noise.
function StockCell({ label, sizeMl, qty, cls }) {
  const n = Number(qty) || 0
  return (
    <span className="inline-flex items-baseline gap-0.5 whitespace-nowrap">
      <span className="text-[8.5px] font-extrabold uppercase tracking-wide text-gray-400">{label}</span>
      <span className={`text-[11px] font-extrabold tabular-nums ${n > 0 ? cls : 'text-gray-300'}`}>
        {n > 0 ? fmtBtlMl(sizeMl, n) : '—'}
      </span>
    </span>
  )
}

// One bottle-size row inside the brand popover — size on the left, then the
// four buckets as fixed cells so rows line up vertically across SKUs.
function SkuStockLine({ sizeMl, name, ctr, gdn, tp, ntp }) {
  const sz = Number(sizeMl) || 0
  return (
    <div className="flex items-center gap-2.5 leading-snug">
      <span className="w-12 shrink-0 font-extrabold text-gray-800 tabular-nums text-[11px] truncate">
        {sz ? `${sz}ml` : (name || '—')}
      </span>
      <StockCell label="CTR" sizeMl={sz} qty={ctr} cls="text-gray-900" />
      <StockCell label="GDN" sizeMl={sz} qty={gdn} cls="text-gray-700" />
      <StockCell label="TP" sizeMl={sz} qty={tp} cls="text-indigo-700" />
      <StockCell label="NTP" sizeMl={sz} qty={ntp} cls="text-rose-700" />
    </div>
  )
}

export function PosScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const { tableId, quickType } = useParams()
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  // Permanent menu changes (peg rows, menu price) are manager+ territory;
  // staff keep the per-bill temp override.
  const canEditMenu = ['owner', 'manager', 'admin'].includes(user?.role)
  const { foodGst, liquorGst, currency, settings } = useSettingsStore(s => ({
    foodGst: s.foodGst(), liquorGst: s.liquorGst(), currency: s.currency(), settings: s.settings
  }))
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())
  // Owner's NTP-visibility gate — when non-TP figures are hidden, the
  // TP/NTP switch must not leak pool existence on the POS screen either.
  const hideNonTp = settings?.hide_non_tp === true || settings?.hide_non_tp === 'true' || settings?.hide_non_tp === '1'

  // Cart column ~34% (clamp 400–560px) — locked layout, no drag-resize.
  // Compact register rows need less width; the rest goes to the grid.
  const CART_WIDTH = 'clamp(400px, 34%, 560px)'

  // Data
  const [tables, setTables] = useState([])
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState([])
  const [allMenuItems, setAllMenuItems] = useState([])
  // 'Most added' ranking — 30d paid-sale qty per item + local tap counts.
  // Taps persist in localStorage and fold into the rank on menu LOAD, so the
  // grid learns across sessions without tiles shuffling mid-shift.
  const [salesRank, setSalesRank] = useState({}) // menu_item_id → score
  const tapCounts = useRef(null)
  const tapWriteTimer = useRef(null)
  const bumpTap = (itemId) => {
    if (!tapCounts.current) {
      try { tapCounts.current = JSON.parse(localStorage.getItem('pos_item_taps') || '{}') } catch { tapCounts.current = {} }
    }
    tapCounts.current[itemId] = (tapCounts.current[itemId] || 0) + 1
    // A synchronous localStorage write on every tap blocks the main thread
    // on slow machines — coalesce to one write ~250ms after the last add.
    clearTimeout(tapWriteTimer.current)
    tapWriteTimer.current = setTimeout(() => {
      try { localStorage.setItem('pos_item_taps', JSON.stringify(tapCounts.current)) } catch {}
    }, 250)
  }
  // Recipe availability: menuItemId -> servings makeable (null = not recipe-bound)
  const [preparableMap, setPreparableMap] = useState({})
  const [selectedTable, setSelectedTable] = useState(null)
  const [activeCat, setActiveCat] = useState('all')
  const [activeCartTables, setActiveCartTables] = useState(new Set(getActiveCartTables()))
  const [search, setSearch] = useState('')
  // NO deferred copy on purpose: the 60-item cap keeps the filter sub-ms,
  // and deferred results raced Enter — a fast Enter could hit the stale
  // browse-mode list and add the wrong (first) item.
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
  // Quick bill (takeaway/delivery) — table-less order context. Derived from
  // the route (NOT state): /pos/quick/* and /pos/table/* share this component,
  // so param changes don't remount — a state copy could stay 'takeaway' for a
  // render on the table route and parcel-price table lines.
  const quickBill = (!tableId && (quickType === 'takeaway' || quickType === 'delivery')) ? quickType : null // 'takeaway' | 'delivery' | null
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [customerForm, setCustomerForm] = useState({ customer_id: null, customer_name: '', customer_phone: '', delivery_address: '', permit_holder: false, permit_number: '', group_id: null, group_name: null })
  const [customerSearch, setCustomerSearch] = useState('')
  const [customerResults, setCustomerResults] = useState([])
  const [customerHistory, setCustomerHistory] = useState(null) // read-only bill history for selected customer
  const [customerGroups, setCustomerGroups] = useState([]) // active khata groups for the picker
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
      group_id: c.group_id ?? null,
      group_name: c.group_name ?? null,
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

  // Active khata groups for the customer-modal picker — loaded once.
  useEffect(() => {
    window.api.customerGroups?.listActive?.()
      .then(r => setCustomerGroups(Array.isArray(r) ? r : (r?.groups || [])))
      .catch(() => setCustomerGroups([]))
  }, [])

  // Sync the linked customer's group when the modal opens — covers held-order
  // resumes and group changes made elsewhere since selection.
  useEffect(() => {
    if (!(showCustomerModal && customerForm.customer_id)) return
    let cancelled = false
    window.api.customers.getById(customerForm.customer_id)
      .then(c => {
        if (cancelled || !c) return
        setCustomerForm(f => f.customer_id === c.id
          ? { ...f, group_id: c.group_id ?? null, group_name: c.group_name ?? null }
          : f)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [showCustomerModal, customerForm.customer_id])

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

  // Typed name isn't a saved customer — persist it and link, so the khata
  // ledger groups by a real person and the name is reusable.
  const createKhataCustomer = async () => {
    const name = khataCustomerName.trim()
    if (name.length < 2) return
    try {
      const res = await window.api.customers.create({ name })
      if (res?.success && res.customer) {
        selectKhataCustomer(res.customer)
        toast.success(`Customer "${name}" saved`)
      } else {
        toast.error(res?.error || 'Could not save customer')
      }
    } catch (_) {
      toast.error('Could not save customer')
    }
  }

  const [variationModal, setVariationModal] = useState(null) // { brandName, family, items }

  const handlePaymentMethodChange = async (method) => {
    paymentMethodRef.current = method
    setPaymentMethod(method)
    // Partial tile — prefill the inline amount with the remaining balance
    // so the cashier just types the split and hits Record.
    if (method === 'partial') {
      const rem = billPayments ? billPayments.remaining : grandTotal
      setPayAmount(rem > 0 ? String(Number(rem.toFixed(2))) : '')
    }
    if (method === 'khata' && selectedTable?.id) {
      try {
        const existing = await window.api.billing.getTableKhata(selectedTable.id)
        if (existing && existing.pendingCount > 0) {
          toast.warning(
            `⚠️ ${t('pos.khataPending1')}${existing.pendingCount}${t('pos.khataPending2')}₹${existing.totalPending.toFixed(0)}${t('pos.khataPending3')}`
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
  const [currentOrderId, setCurrentOrderId] = useState(null)
  const [generatedBillId, setGeneratedBillId] = useState(null)
  const [generatedBillNumber, setGeneratedBillNumber] = useState(null) // display no. (BILL-0012) — billId alone can't render it
  // Dead-order guard — set when the persisted order under this cart went
  // cancelled/paid/billed elsewhere (a bill void kills the order). The cart
  // shows a banner + one-click re-bill instead of erroring on Generate Bill.
  const [deadOrder, setDeadOrder] = useState(null) // { orderId, status } | null
  const [editingRateIdx, setEditingRateIdx] = useState(null)
  const [editingRateValue, setEditingRateValue] = useState('')
  const [editingQtyIdx, setEditingQtyIdx] = useState(null)
  const [editingQtyValue, setEditingQtyValue] = useState('')
  const [showPayModal, setShowPayModal] = useState(false)
  // Pay-modal bill verify — persisted bill items fetched on modal open so
  // the cashier can eyeball the bill before tapping Complete.
  const [payVerifyItems, setPayVerifyItems] = useState([])
  const [showBillVerify, setShowBillVerify] = useState(false)
  // Partial/split payment state — derived from the payments ledger via
  // billing:getBill. billPayments = {paid_amount, remaining, payments[],
  // payment_state}; payAmount = the amount being recorded now (defaults to
  // remaining, directly editable).
  const [billPayments, setBillPayments] = useState(null)
  const [payAmount, setPayAmount] = useState('')
  // Tender for the inline Partial tile — the real method the amount is
  // recorded under ('partial' itself is UI-only, never sent to the backend).
  const [partialTender, setPartialTender] = useState('cash')
  // Split-tender state — the pay modal edits a list of {method, amount} rows;
  // each row becomes one payments row on confirm.
  const [splits, setSplits] = useState([])
  const [splitKhataMode, setSplitKhataMode] = useState(false)
  const [processingSplits, setProcessingSplits] = useState(false)
  const [payModalMode, setPayModalMode] = useState('single') // 'single' | 'split'
  const [roomChargeOpen, setRoomChargeOpen] = useState(false)
  // Room tender tile only exists when this PC is linked to a lodging app
  // (Settings → LAN). Server-side link state — renderer never sees the URL.
  const [lodgingLinked, setLodgingLinked] = useState(false)
  useEffect(() => {
    window.api?.lodgingLink?.status?.().then((s) => setLodgingLinked(!!s?.linked)).catch(() => {})
  }, [])
  // Pay-time discount — fixed ₹ off the persisted bill (no PIN). Input only;
  // applied via billing:applyBillDiscount, then remaining re-derives.
  const [payDiscount, setPayDiscount] = useState('')
  const [payDiscountMode, setPayDiscountMode] = useState('fixed') // 'fixed' ₹ | 'percent' %
  const [payDiscountBusy, setPayDiscountBusy] = useState(false)
  const [eBillId, setEBillId] = useState(null) // bill id for the read-only eBill preview
  const [billPreviewOpen, setBillPreviewOpen] = useState(false) // pre-bill draft preview open
  // Multi-order picker — when a table has >1 active order/bill the cashier
  // must explicitly choose one (or '+ New Order').
  const [tableOrdersList, setTableOrdersList] = useState([])
  const [quickOrdersList, setQuickOrdersList] = useState([]) // counter's parallel bills
  const [showTableBills, setShowTableBills] = useState(false)
  const newOrderIntentRef = useRef(false) // explicit '+ New Order' intent → allow_additional
  // 'New Bill (2nd party)' from TablesScreen arrives as location.state.newOrder.
  // Consumed ONCE into a ref (state persists on the history entry — the seen
  // ref stops re-arming on every render, replaceState clears it for remounts).
  const newOrderNavRef = useRef(false)
  const newOrderNavSeenRef = useRef(false)
  const [secondBill, setSecondBill] = useState(false) // '2nd bill' header chip
  // F3 context switcher — slide-down table picker over the cart column,
  // swaps bill context without leaving POS (ported from prince-bar).
  const [ctxSwitcherOpen, setCtxSwitcherOpen] = useState(false)
  if (location.state?.newOrder && !newOrderNavSeenRef.current) {
    newOrderNavSeenRef.current = true
    newOrderNavRef.current = true
    setSecondBill(true)
    try { window.history.replaceState({ ...window.history.state, usr: { ...(window.history.state?.usr || {}), newOrder: false } }, '') } catch (e) {}
  }
  const [taxResult, setTaxResult] = useState(null) // {total, food, liquor} from tax:compute
  const [todayStats, setTodayStats] = useState({ total_amount: 0, bill_count: 0 })
  const [lastUpdated, setLastUpdated] = useState(Date.now())
  const [confirmRemoveId, setConfirmRemoveId] = useState(null)
  const searchInputRef = useRef(null)
  const [highlightedIdx, setHighlightedIdx] = useState(-1) // keyboard grid nav
  const kbRef = useRef({}) // mirrors state for the once-registered key listener
  const [localCart, setLocalCart] = useState([])
  const [menuTiers, setMenuTiers] = useState({}) // {menu_item_id: {tier: price}}
  // Billing policy — 'mrp' charges sealed-bottle lines at their MRP tier.
  const mrpMode = settings.price_display_mode === 'mrp'
  // Effective table for pricing/cart/order writes — null on quick routes.
  // selectedTable only clears inside an effect, so on a quick route reached
  // from a table it is stale for one render; tableCtx can never be.
  const tableCtx = quickType ? null : selectedTable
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
  // Duplicate-bill guard: in-flight lock kills double-click/F10 races;
  // stable idempotency key lets the backend catch a retried submission.
  const billingInFlightRef = useRef(false)
  const billIdemKeyRef = useRef(null)
  // Pay lock — Enter + click (or double-Enter) while a payment commits must
  // not post a second payments row. payIdemKeyRef gives the backend a stable
  // retry identity so a re-tapped confirm replays, never double-posts.
  const payInFlightRef = useRef(false)
  const payIdemKeyRef = useRef(null)
  // KOT/BOT send keys — a retried send (toast lost, double-fire) replays the
  // backend's stored ticket result instead of a duplicate ticket + re-pour.
  // Keyed per cartKey: a table switch mid-attempt must not replay another
  // order's ticket identity.
  const sendIdemKeyRef = useRef({})
  // orders.revision per orderId — the host's optimistic-write check on
  // replaceItems. Seeded on order create/restore; advanced on each response.
  const orderRevRef = useRef({})
  // Armed remove-confirm timer — stored so a second line's arm can't be
  // killed early by a pending timer from the previous line.
  const confirmRemoveTimerRef = useRef(null)

  const [pulsedItem, setPulsedItem] = useState(null)
  const [lastAdded, setLastAdded] = useState(null) // {key, n} — cart line flash + scroll-into-view
  const [showHeldModal, setShowHeldModal] = useState(false)
  const [heldOrders, setHeldOrders] = useState([])
  const [showShortcuts, setShowShortcuts] = useState(false)
  // Shift status dot — open/settle happens on the End of Day panel.
  const [currentShift, setCurrentShift] = useState(null)
  const loadShift = useCallback(async () => {
    try {
      const s = await window.api.shifts.getCurrent()
      setCurrentShift(s?.id ? s : null)
    } catch { setCurrentShift(null) }
  }, [])
  useEffect(() => {
    loadShift()
    window.addEventListener('shift-changed', loadShift)
    return () => window.removeEventListener('shift-changed', loadShift)
  }, [loadShift])
  const [confirmRegenerateBill, setConfirmRegenerateBill] = useState(false)
  const [regenBusy, setRegenBusy] = useState(false)
  const [regenPinErr, setRegenPinErr] = useState('')
  // Right-click → temporary price override popup: { item, x, y } | null
  const [priceOverride, setPriceOverride] = useState(null)
  const [priceOverrideValue, setPriceOverrideValue] = useState('')
  const [tileMenu, setTileMenu] = useState(null) // { group, single, x, y } — brand-tile right-click options
  // TP/NTP sell-order switch (liquor right-click): inventory_item_id →
  // { tp, non_tp, priority } + the house default, lazily loaded when a
  // liquor menu opens. Same getStockPools IPC as Bar Stock/TP/NTP screens.
  const [posPools, setPosPools] = useState({})
  const [poolDefault, setPoolDefault] = useState('ntp')
  const [poolBusy, setPoolBusy] = useState(false)
  // Right-click → ⚡ Quick Edit: the daily-touch popup shared with Menu Items.
  // Inventory list is fetched lazily on open (POS doesn't keep it loaded).
  const [quickEdit, setQuickEdit] = useState(null)
  const [quickInv, setQuickInv] = useState(null)
  const openQuickEdit = (item) => {
    if (!item) return
    window.api.inventory.getAll()
      .then(inv => { setQuickInv(Array.isArray(inv) ? inv : []); setQuickEdit(item) })
      .catch(() => { setQuickInv([]); setQuickEdit(item) })
  }
  // Right-click ANY item surface (tile, search row, dropdown, variation row)
  // → item context menu. Liquor rows build their brand group on the fly so
  // they get the bar menu too; `item` stays the exact thing clicked.
  const handleItemRightClick = (item, x, y) => {
    if (item.is_liquor || item.peg_size_ml) {
      const g = groupByBrand(displayedItems.filter(i => i.is_liquor || i.peg_size_ml))
        .find(gr => gr.items.some(i => i.id === item.id))
      if (g) { setTileMenu({ item, group: g, x, y }); return }
    }
    setTileMenu({ food: item, x, y })
  }
  const [cartLineMenu, setCartLineMenu] = useState(null) // { item, idx, x, y } — cart-line right-click menu
  const [moveLineModal, setMoveLineModal] = useState(null) // { item, idx } — move-line table picker
  const [addPegModal, setAddPegModal] = useState(null) // { group, x, y } — quick add-peg popup
  const [addPegMl, setAddPegMl] = useState('')
  const [addPegPrice, setAddPegPrice] = useState('')
  const [addPegBottleId, setAddPegBottleId] = useState(null)

  const intervalRef = useRef(null)

  // Load data
  const loadTables = useCallback(async () => {
    const t = await window.api.tables.getAll()
    setTables(t)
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
    // Show every category that actually has menu items. Liquor-family-named
    // cats (Whisky/Vodka/...) must stay — the bar group buttons resolve to
    // their ids via barGroupCatIds; hiding them starves the groups.
    const catsWithItems = new Set(items.map(i => i.category_id))
    const mainCategories = uniqueCategories.filter(cat =>
      catsWithItems.has(cat.id)
    )
    setCategories(mainCategories)
    setAllMenuItems(items)
    setMenuTiers(tiers && typeof tiers === 'object' ? tiers : {})
    checkPreparable(items)
    // Popularity rank — paid-sale history is the base; this machine's tap
    // counts ride on top so repeat orders surface even before they settle.
    try {
      const top = await window.api.menu.topItems?.(30) || []
      const rank = {}
      for (const r of top) rank[r.menu_item_id] = Number(r.qty) || 0
      if (!tapCounts.current) {
        try { tapCounts.current = JSON.parse(localStorage.getItem('pos_item_taps') || '{}') } catch { tapCounts.current = {} }
      }
      for (const [id, n] of Object.entries(tapCounts.current)) {
        const k = Number(id)
        if (k) rank[k] = (rank[k] || 0) + n
      }
      setSalesRank(rank)
    } catch { setSalesRank({}) }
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

  const syncAll = useCallback(async () => {
    await Promise.all([loadTables(), loadMenuData(), loadTodayStats()])
    setLastUpdated(Date.now())
  }, [loadTables, loadMenuData, loadTodayStats])

  // Initial load
  useEffect(() => {
    const init = async () => {
      await Promise.all([loadTables(), loadMenuData(), loadTodayStats()])
      setLoading(false)
    }
    init()
  }, [loadTables, loadMenuData, loadTodayStats])

  // Load bartenders once — for assigning bar orders
  useEffect(() => {
    window.api.bar.getBartenders().then(list => {
      const arr = Array.isArray(list) ? list : []
      setBartenders(arr)
      if (user?.id && arr.some(b => b.id === user.id)) setSelectedBartender(user.id)
      else if (arr.length > 0) setSelectedBartender(arr[0].id)
    }).catch(() => {})
  }, [user?.id])

  // Resolve the POS context from route params. selectedTable keeps its object
  // reference across `tables` refreshes so the hydration effect below does NOT
  // re-run on every 15s sync (same semantics as the old combined screen).
  useEffect(() => {
    if (quickType) {
      if (quickType !== 'takeaway' && quickType !== 'delivery') {
        navigate('/tables', { replace: true })
        return
      }
      setSelectedTable(null)
      return
    }
    if (!tableId) return
    const id = Number(tableId)
    // Merged member — the combined order lives on the host table.
    const row = tables.find(t => t.id === id)
    if (row?.merged_into) {
      navigate(`/pos/table/${row.merged_into}`, { replace: true })
      return
    }
    setSelectedTable(prev => {
      if (prev?.id === id) return prev
      return row || prev
    })
  }, [tableId, quickType, tables, navigate])

  // Cart storage key — order-scoped slot for dine-in (each bill gets its
  // own cart so switching bills never clobbers a draft), order type for
  // quick bills.
  const cartKey = tableCtx ? orderCartKey(tableCtx.id, currentOrderId) : (quickBill ? quickOrderKey(quickBill, currentOrderId) : null)

  // Live merged-group label ("G5 + G6") — read from the refreshed tables list
  // since selectedTable keeps a stable reference across syncs.
  const liveTableRow = selectedTable ? tables.find(t => t.id === selectedTable.id) : null
  const mergedMembers = liveTableRow?.merged_members || []
  const tableLabel = selectedTable
    ? [selectedTable.table_number, ...mergedMembers.map(m => m.table_number)].join(' + ')
    : null

  // Load persisted order state when table or quick-bill context selected
  useEffect(() => {
    let cancelled = false

    const restoreTableState = async () => {
      if (!tableCtx && !quickBill) {
        setLocalCart([])
        setGeneratedBillId(null)
        setGeneratedBillNumber(null)
        setCurrentOrderId(null)
        setCustomerForm({ customer_name: '', customer_phone: '', delivery_address: '', group_id: null, group_name: null })
        return
      }

      hydratingOrderRef.current = true
      // Context (re)load — any previous '+ New Order' intent no longer
      // applies. startNewOrder re-sets it explicitly when needed.
      newOrderIntentRef.current = false
      setSecondBill(false)

      // '#new' is this table's unsaved-draft slot — read it first so a
      // mid-sync draft survives; it folds into the order slot below.
      const key = tableCtx ? orderCartKey(tableCtx.id, null) : quickOrderKey(quickBill, null)
      let restoredCart = cartsByTable.current[key] || []
      let restoredBillId = null
      let restoredBillNumber = null
      let restoredOrderId = null

      // '+ New Bill' intent from TablesScreen — skip restoring the existing
      // order/bill and open a fresh cart. The cart sync creates a second
      // order via allow_additional; the old bill stays untouched.
      if (selectedTable && newOrderNavRef.current) {
        newOrderNavRef.current = false
        newOrderIntentRef.current = true
        setSecondBill(true)
        cartsByTable.current[key] = []
        delete sentQtyByCart.current[key]
        setCurrentOrderId(null)
        setGeneratedBillId(null)
        setGeneratedBillNumber(null)
        setLocalCart([])
        hydratingOrderRef.current = false
        return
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
                restoredCart = (bill.items || []).map(item => item.id != null ? { ...item, line_key: 'bi' + item.id } : item)
                if (!billedToastShownRef.current.has(bill.id)) {
                  billedToastShownRef.current.add(bill.id)
                  toast.info(`Bill ${bill.bill_number} — ${t('pos.billFoundPay')}`)
                }
              }
            } else {
              restoredOrderId = quickOrder.id
              restoredCart = (quickOrder.items || []).map(item => ({
                menu_item_id: item.menu_item_id,
                line_key: item.id != null ? 'oi' + item.id : undefined,
                item_name: item.item_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
              }))
              if (!cartStartTime.current[key]) {
                cartStartTime.current[key] = quickOrder.created_at || new Date().toISOString()
              }
            }
          }
        } catch (e) {
          // Ignore recovery errors
        }
        // Held-order resume stashed a customer form for this context — apply it
        // (held orders are not "active" so the block above can't see them).
        if (!cancelled && _resumeCustomerForm[key]) {
          setCustomerForm(_resumeCustomerForm[key])
          delete _resumeCustomerForm[key]
        }
      } else {
        // Multi-order check FIRST — when a table has more than one active
        // order/bill the cashier must pick explicitly. Never silently choose
        // the latest. Single-order tables fall through to the existing
        // restore path unchanged.
        try {
          const activeOrders = await window.api.orders.getTableOrders(selectedTable.id)
          if (!cancelled && activeOrders && activeOrders.length > 1) {
            setTableOrdersList(activeOrders)
            setShowTableBills(true)
            hydratingOrderRef.current = false
            return
          }
        } catch (e) {
          // Non-blocking — fall back to the single-order restore below.
        }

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
              restoredCart = (bill.items || []).map(item => item.id != null ? { ...item, line_key: 'bi' + item.id } : item)
              if (!billedToastShownRef.current.has(bill.id)) {
                billedToastShownRef.current.add(bill.id)
                toast.info(
                  `Bill ${bill.bill_number} — ${t('pos.billFoundPay')}`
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
              orderRevRef.current[openOrder.id] = openOrder.revision ?? 0
              restoredCart = (openOrder.items || []).map(item => ({
                menu_item_id: item.menu_item_id,
                line_key: item.id != null ? 'oi' + item.id : undefined,
                item_name: item.item_name,
                quantity: item.quantity,
                unit_price: item.unit_price,
              }))
              const oKey = orderCartKey(selectedTable.id, openOrder.id)
              if (!cartStartTime.current[oKey]) {
                cartStartTime.current[oKey] = openOrder.created_at || new Date().toISOString()
              }
            }
          } catch (e) {
            // Ignore recovery errors
          }
        }
      }

      if (cancelled) return

      // Persisted orders own 'T<id>#<orderId>'; an orderless table stays on
      // '#new'. rekeyCart folds any '#new' draft lines into the order slot.
      const slotKey = restoredOrderId
        ? (tableCtx ? orderCartKey(tableCtx.id, restoredOrderId) : quickBill ? quickOrderKey(quickBill, restoredOrderId) : key)
        : key
      cartsByTable.current[slotKey] = restoredCart
      rekeyCart(key, slotKey)
      const finalCart = cartsByTable.current[slotKey] || restoredCart
      // Merge the persisted order's sent quantities into the sent map so Send
      // doesn't duplicate what already fired (billed = everything fired).
      if (restoredOrderId) {
        // Seed from the server's aggregate sent totals — a billed order is
        // fully fired; an open one uses KOT/BOT truth so lines added but
        // never sent still dispatch on reopen. An empty map on fetch
        // failure marks all unsent — the station-side clamp dedupes.
        let srv = null
        if (!restoredBillId) {
          srv = {}
          try { srv = await window.api.orders.getSentQuantities(restoredOrderId) || {} } catch (_) {}
        }
        sentQtyByCart.current[slotKey] = seedSentQty(restoredCart, srv, sentQtyByCart.current[slotKey])
      }
      setCurrentOrderId(restoredOrderId)
      setGeneratedBillId(restoredBillId)
      setGeneratedBillNumber(restoredBillNumber)
      setLocalCart(finalCart)
      // Partially paid bills reopened from the table show their progress.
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

  // Bill-switcher strip — keep the live order/bill list for this table
  // current as orders are created (currentOrderId flips) or bills generate.
  useEffect(() => {
    if (!selectedTable?.id) { setTableOrdersList([]); return }
    let dead = false
    window.api.orders.getTableOrders(selectedTable.id)
      .then(list => { if (!dead) setTableOrdersList(list || []) })
      .catch(() => {})
    return () => { dead = true }
  }, [selectedTable?.id, currentOrderId, generatedBillId])

  // Same strip for the counter — parallel takeaway/delivery bills.
  useEffect(() => {
    if (!quickBill) { setQuickOrdersList([]); return }
    let dead = false
    window.api.orders.getActiveQuickOrders(quickBill)
      .then(list => { if (!dead) setQuickOrdersList(list || []) })
      .catch(() => {})
    return () => { dead = true }
  }, [quickBill, currentOrderId, generatedBillId])

  // Reload menu data when window regains focus (e.g., after adding menu items)
  useEffect(() => {
    const handleFocus = () => {
      loadMenuData()
    }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [loadMenuData])

  // Instant refresh when any screen writes menu data (Bar Stock sell-as
  // ladder, Menu Items editor) — dispatched as 'menu-changed'.
  useEffect(() => {
    const refresh = () => loadMenuData()
    window.addEventListener('menu-changed', refresh)
    return () => window.removeEventListener('menu-changed', refresh)
  }, [loadMenuData])

  // Same refresh on the main-process ping — this is the path that reaches
  // LAN client desktops (SSE) and other renderer windows (ipcRenderer).
  useEffect(() => {
    const off = window.api.menu?.onChanged?.(loadMenuData)
    return () => { if (typeof off === 'function') off() }
  }, [loadMenuData])

  // Private-register toggle — the table list must re-load immediately so the
  // Cabin tables appear/disappear without waiting for the 15s poll. DOM event
  // covers this window; the settings push covers LAN clients.
  useEffect(() => {
    const refresh = () => loadTables()
    window.addEventListener('ledger-changed', refresh)
    const off = window.api.settings?.onLedgerChanged?.(refresh)
    return () => { window.removeEventListener('ledger-changed', refresh); if (typeof off === 'function') off() }
  }, [loadTables])

  // Sales/issues/tags elsewhere shift pool counts — refresh the TP/NTP
  // numbers the tile popovers and badges read from (debounced push).
  useServiceChanged(() => loadPosPools())

  // Instant refresh on ANY order/bill/table mutation from other screens —
  // transfer/merge/void on TablesScreen reaches the floor strip now, not in 15s.
  useEffect(() => {
    const off = window.api.tables?.onChanged?.(loadTables)
    return () => { if (typeof off === 'function') off() }
  }, [loadTables])

  // Dead-order liveness — a bill voided while this cart is open leaves the
  // order 'cancelled' underneath it (items still render — that was the
  // 2026-11-14 H2 incident). Poll the real status whenever the host mutates
  // and flip the cart into the dead banner instead of letting Generate Bill
  // throw 'Invalid order state transition'.
  useEffect(() => {
    const check = async () => {
      if (!currentOrderId || generatedBillId) { setDeadOrder(null); return }
      try {
        const o = await window.api.orders.statusOf(currentOrderId)
        if (!o || !o.id) { setDeadOrder(null); return }
        if (['open', 'held', 'kot_sent', 'bar_sent'].includes(o.status)) {
          setDeadOrder(null)
          if (o.revision != null) orderRevRef.current[o.id] = o.revision
        } else {
          setDeadOrder({ orderId: currentOrderId, status: o.status })
        }
      } catch (_) { /* status check is advisory — never break the cart */ }
    }
    check()
    const off = window.api.tables?.onChanged?.(check)
    return () => { if (typeof off === 'function') off() }
  }, [currentOrderId, generatedBillId])

  // Detach the dead order — items stay; the next Generate Bill mints a fresh
  // order via _findOrCreateOrder and the new bill links the voided one via
  // bills.replaces_bill_id automatically.
  const handleDeadOrderRebill = () => {
    if (tableCtx && deadOrder?.orderId != null) {
      const newKey = orderCartKey(tableCtx.id, null)
      rekeyCart(orderCartKey(tableCtx.id, deadOrder.orderId), newKey)
      cartsByTable.current[newKey] = localCart
      delete sentQtyByCart.current[newKey]
    }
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

  // Real-time sync every 15 seconds
  useEffect(() => {
    const sync = async () => {
      await Promise.all([loadTables(), loadTodayStats()])
      setLastUpdated(Date.now())
    }
    intervalRef.current = setInterval(() => { if (document.visibilityState === 'visible') sync() }, 15000)
    const onVisible = () => { if (document.visibilityState === 'visible') sync() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(intervalRef.current); document.removeEventListener('visibilitychange', onVisible) }
  }, [loadTables, loadTodayStats])

  // Escape key handler for custom overlays
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key !== 'Escape') return
      if (showPayModal) return
      // Context menus are custom overlays (not <Modal>) — close them too so
      // Esc is consistent across every popup on the screen.
      if (tileMenu) { setTileMenu(null); return }
      if (cartLineMenu) { setCartLineMenu(null); return }
      if (moveLineModal) { setMoveLineModal(null); return }
      if (addPegModal) { setAddPegModal(null); return }
      if (priceOverride) { setPriceOverride(null); return }
      if (ctxSwitcherOpen) { setCtxSwitcherOpen(false); return }
      if (showHeldModal) { setShowHeldModal(false); return }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [showHeldModal, showPayModal, ctxSwitcherOpen, tileMenu, cartLineMenu, moveLineModal, addPegModal, priceOverride])

  // Keep a ref in sync with latest state so the barcode listener (registered once) always reads fresh values
  useEffect(() => {
    scannerStateRef.current = { selectedTable, quickBill, localCart, showPayModal, generatedBillId, allMenuItems, menuTiers, mrpMode: settings.price_display_mode === 'mrp', barcodeEnabled: settings.barcode_scanner_enabled !== 'false',
      modalOpen: !!(eBillId || billPreviewOpen || showTableBills || showHeldModal || confirmRegenerateBill || showCustomerModal || variationModal || showShortcuts || tileMenu || cartLineMenu || moveLineModal || addPegModal || priceOverride || stockAct),
      clearSearch: () => { setSearch(''); setHighlightedIdx(-1) } }
  })

  // Barcode scanner listener (HID keyboard emulation) — registered ONCE, reads state via refs
  useEffect(() => {
    const handleKeyDown = async (e) => {
      const { showPayModal, selectedTable, quickBill, localCart, generatedBillId, allMenuItems, menuTiers, mrpMode, barcodeEnabled, modalOpen } = scannerStateRef.current
      if (!barcodeEnabled) return

      // Skip if any modal is open — keys belong to the picker/pay popup,
      // not the scanner buffer (Enter inside would retrigger a lookup)
      if (showPayModal || modalOpen) return

      const inInput = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT'

      // A barcode + Enter arrives one of two ways:
      //  1. Hardware gun with no field focused → chars land in the buffer
      //  2. The search field already holds a full numeric code — a real gun
      //     typing into it, or a code typed/pasted by hand to preview the
      //     scan flow. Either way Enter resolves the SEALED SKU directly —
      //     never the top suggestion. Other fields keep their normal Enter.
      if (e.key === 'Enter') {
        const fieldCode = e.target === searchInputRef.current ? (e.target.value || '').trim() : ''
        const buf = barcodeBufferRef.current.trim()
        const barcode = /^\d{6,}$/.test(fieldCode) ? fieldCode : (!inInput && buf.length >= 3 ? buf : null)
        barcodeBufferRef.current = ''
        if (barcode) {
          e.preventDefault()
          e.stopImmediatePropagation() // keep Enter away from the kb grid listener
          setScannerActive(true)
          if (inInput) scannerStateRef.current.clearSearch?.()

          try {
            const item = await window.api.menu.findByBarcode(barcode)
            if (item) {
              // Add item to cart
              if (!selectedTable && !quickBill) {
                toast.error(t('pos.selectTableFirst'))
                setScannerActive(false)
                return
              }

              if (generatedBillId) {
                toast.error(
                  t('pos.billAlreadyGeneratedPay')
                )
                setScannerActive(false)
                return
              }

              // Scan = pick from the family. The EAN is shared by the whole
              // pour family, so the scan pops the size picker listing EVERY
              // row — pegs + the sealed bottle — and the cashier clicks or
              // arrows+Enter to choose. A family of one adds straight away.
              const famItems = allMenuItems.filter(i => i.barcode && String(i.barcode) === String(item.barcode))
              const avail = famItems.filter(i => i.is_available)
              if (!avail.length) {
                toast.error(`${item.name} — ${t('menu.unavailable')}`)
                setScannerActive(false)
                return
              }
              let target = avail[0]
              if (avail.length > 1) {
                const groups = groupByBrand(avail)
                const g = groups.find(gr => gr.items.some(i => i.id === item.id)) || groups[0]
                if (g) {
                  setVariationModal({ brandName: g.label, items: g.items, bottles: g.bottles, scan: true })
                  toast.success(`${g.label} — ${t('pos.scannedPickSize')}`)
                  if (inInput) searchInputRef.current?.blur() // arrows belong to the modal now
                  setScannerActive(false)
                  return
                }
              }
              if (!target.is_available) {
                toast.error(`${target.name} — ${t('menu.unavailable')}`)
                setScannerActive(false)
                return
              }
              const existingItem = localCart.find(ci => ci.menu_item_id === target.id)
              if (existingItem) {
                setLocalCart(prev => prev.map(ci =>
                  ci.menu_item_id === target.id
                    ? { ...ci, quantity: ci.quantity + 1 }
                    : ci
                ))
              } else {
                setLocalCart(prev => [...prev, {
                  menu_item_id: target.id,
                  item_name: target.name,
                  quantity: 1,
                  unit_price: chargePrice(target, menuTiers, mrpMode),
                }])
              }
              setLastAdded({ key: target.id, n: Date.now() })
              toast.success(t('pos.addedPrefix') + target.name)
            } else {
              toast.error(t('pos.barcodeNotFound') + barcode)
            }
          } catch (err) {
            toast.error(t('pos.barcodeLookupFailed') + err.message)
          }

          setScannerActive(false)
        }
      } else if (e.key.length === 1 && !inInput) {
        // Buffered char (no field focused) — scanner typing into thin air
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

    window.addEventListener('keydown', handleKeyDown, true) // capture: see keys before inputs
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      clearTimeout(barcodeTimeoutRef.current)
    }
  }, []) // Registered once — state is read via scannerStateRef

  // Mirror the state + handlers the keyboard listener needs (registered once below)
  useEffect(() => {
    kbRef.current = {
      displayedItems, brandGroups, flatItems, searchGroups, searchRows, expandedGroup, sizePickStyle, localCart, highlightedIdx, selectedTable, quickBill, showPayModal, generatedBillId, lastAdded, search,
      handleAddToCart, handleUpdateQty, handleSendToKitchenBar, handleGenerateBill, handleCompletePayment, handleHoldOrder,
      setVariationModal, toggleExpand,
      ctxSwitcherOpen, setCtxSwitcherOpen,
      // Any modal/overlay open → grid keys stay out (Enter during the
      // bill-complete popup would otherwise add the first search result).
      modalOpen: !!(eBillId || billPreviewOpen || showTableBills || showHeldModal || confirmRegenerateBill || showCustomerModal || variationModal || showShortcuts || tileMenu || cartLineMenu || moveLineModal || addPegModal || priceOverride || stockAct),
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

      // Context switcher drawer owns its keys in capture phase — anything
      // that leaks through must not reach the menu grid handlers. F3 still
      // toggles it closed.
      if (s.ctxSwitcherOpen && e.key !== 'F3') return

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
        // F3 drawer toggle works from anywhere — F-keys never type into a field.
        if (e.key !== 'F3') {
          const navInSearch = e.target === searchInputRef.current &&
            (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Enter' || e.key === 'Tab')
          if (!navInSearch) return
        }
      }

      switch (e.key) {
        case 'F3':
          e.preventDefault(); s.setCtxSwitcherOpen(v => !v); break
        case 'F2':
          e.preventDefault(); searchInputRef.current?.focus(); searchInputRef.current?.select?.(); break
        case '/':
          e.preventDefault(); searchInputRef.current?.focus(); break
        case 'ArrowDown': {
          e.preventDefault()
          const cols = getMenuColumnCount()
          const len = s.brandGroups ? s.brandGroups.length + s.flatItems.length : (s.searchRows ? s.searchRows.length : s.displayedItems.length)
          // Inside the search box, row 0 is already the armed Enter target —
          // first Down advances past it. Elsewhere, first Down selects row 0.
          setHighlightedIdx(i => {
            const cur = i < 0 ? (e.target === searchInputRef.current ? 0 : -1) : i
            return cur < 0 ? 0 : Math.min(cur + cols, len - 1)
          })
          break
        }
        case 'ArrowUp': {
          e.preventDefault()
          const cols = getMenuColumnCount()
          setHighlightedIdx(i => Math.max(i - cols, 0))
          break
        }
        case 'ArrowRight': {
          e.preventDefault()
          const len = s.brandGroups ? s.brandGroups.length + s.flatItems.length : (s.searchRows ? s.searchRows.length : s.displayedItems.length)
          setHighlightedIdx(i => {
            const cur = i < 0 ? (e.target === searchInputRef.current ? 0 : -1) : i
            return cur < 0 ? 0 : Math.min(cur + 1, len - 1)
          })
          break
        }
        case 'ArrowLeft':
          e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)); break
        case 'Tab': {
          // Search → Tab jumps into the highlighted (or first) row's qty box
          // so the operator can type a count and hit Enter — no mouse.
          if (e.target === searchInputRef.current && !s.brandGroups) {
            const idx = s.highlightedIdx < 0 ? 0 : s.highlightedIdx
            // Multi-size brand rows have no qty box — Tab is a no-op there.
            const g = s.searchRows?.[idx]
            if (!g || g.items.length === 1) {
              const box = document.querySelector(`input[data-qty-idx="${idx}"]`)
              if (box) { e.preventDefault(); box.focus(); box.select() }
            }
          }
          break
        }
        case 'Enter': {
          // Add highlighted item / open highlighted brand — skip if a
          // barcode scan is mid-buffer. Inside the search box, Enter with
          // no highlight targets the first result.
          // "First result" needs an actual search term — Enter on an empty
          // box must not open the #1 browse brand's size picker. An explicit
          // arrow-highlight (idx >= 0) still works with an empty box.
          const idx = s.highlightedIdx < 0
            ? (e.target === searchInputRef.current && s.search?.trim() ? 0 : -1)
            : s.highlightedIdx
          if (idx < 0 || barcodeBufferRef.current.length > 0) {
            // Focused tile/button + Enter would re-fire its native click —
            // an invisible repeat-add. Route focus back to search instead.
            if (idx < 0 && e.target !== searchInputRef.current && !typing) {
              e.preventDefault(); searchInputRef.current?.focus()
            }
            break
          }
          if (s.brandGroups) {
            e.preventDefault()
            if (idx < s.brandGroups.length) {
              const g = s.brandGroups[idx]
              if (g.items.length === 1) s.handleAddToCart(g.items[0])
              else s.setVariationModal({ brandName: g.label, items: g.items, bottles: g.bottles })
            } else {
              const item = s.flatItems[idx - s.brandGroups.length]
              if (item) s.handleAddToCart(item)
            }
          } else {
            const g = s.searchRows ? s.searchRows[idx] : null
            if (g && g.isSizeRow) {
              // Inline size child — Enter arms its qty box like a normal
              // single-item row; no box (unpriced) adds straight away.
              e.preventDefault()
              const box = document.querySelector(`input[data-qty-idx="${idx}"]`)
              if (box) { box.focus(); box.select() } else s.handleAddToCart(g.item)
            } else if (g && g.items.length > 1) {
              e.preventDefault()
              if (s.sizePickStyle === 'inline') {
                s.toggleExpand(g.key)
              } else {
                s.setVariationModal({ brandName: g.label, items: g.items, bottles: g.bottles })
              }
            } else {
              const item = g ? g.items[0] : s.displayedItems[idx]
              if (item) {
                e.preventDefault()
                // Enter on a result arms its qty box first (default 1, text
                // selected); the box's own Enter adds. No-qty-box rows (no
                // price) fall back to the normal add path for the toast.
                const box = document.querySelector(`input[data-qty-idx="${idx}"]`)
                if (box) { box.focus(); box.select() } else s.handleAddToCart(item)
              }
            }
          }
          break
        }
        case '+': case '=': {
          // Bump the LAST-ADDED line, not blindly the bottom row — its flash
          // in the bill panel shows the operator which line moved.
          const last = s.localCart.find(i => (i.line_key || i.menu_item_id) === s.lastAdded?.key)
            || s.localCart[s.localCart.length - 1]
          if (last) { e.preventDefault(); s.handleUpdateQty(last, 1) }
          break
        }
        case '-': case '_': {
          const last = s.localCart.find(i => (i.line_key || i.menu_item_id) === s.lastAdded?.key)
            || s.localCart[s.localCart.length - 1]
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
        case 'F9': e.preventDefault(); if (s.localCart.length > 0 || s.generatedBillId) openPayModal(); break
        case 'F10': e.preventDefault(); s.handleGenerateBill(); break
        case 'F1': e.preventDefault(); setShowShortcuts(v => !v); break
        case '?': e.preventDefault(); setShowShortcuts(v => !v); break
        default:
          if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            const k = e.key.toLowerCase()
            if (k === 't') { e.preventDefault(); navigate('/pos/quick/takeaway') }
            else if (k === 'd') { e.preventDefault(); navigate('/pos/quick/delivery') }
          } else if (e.key.length === 1) {
            // Any other printable char (incl. barcode input) clears the grid highlight
            if (s.highlightedIdx >= 0) setHighlightedIdx(-1)
          }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Column count for arrow-nav — reads the live grid template columns.
  const getMenuColumnCount = () => {
    const grid = document.querySelector('[data-menu-grid]')
    if (!grid) return 3
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
    return cols > 0 ? cols : 3
  }

  // Scroll the highlighted tile into view
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-item-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  // Hydrate the payments ledger whenever the pay modal opens — paid/remaining/
  // history are derived from payments rows, never stored.
  useEffect(() => {
    if (showPayModal && generatedBillId) {
      refreshBillPayments(generatedBillId)
      window.api.billing.getBill(generatedBillId)
        .then(b => setPayVerifyItems(b?.items || []))
        .catch(() => setPayVerifyItems([]))
    } else { setPayVerifyItems([]); setShowBillVerify(false) }
  }, [showPayModal, generatedBillId])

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

  // Save cart to cartsByTable on every localCart change. Guarded by
  // hydratingOrderRef: during context hydration the transient empty cart
  // must not clobber a cart another screen just wrote (e.g. the merged
  // cart from TablesScreen) before restoreTableState reads it.
  useEffect(() => {
    if (cartKey && !hydratingOrderRef.current) {
      cartsByTable.current[cartKey] =
        localCart
    }
  }, [localCart, cartKey])

  // Post-bill edits DO persist — replaceItems preserves 'billed' status
  // (orders.js), so order_items always mirror the live cart and every
  // billed-context reload (bill.items reads) sees the real items. Only the
  // empty-cart auto-cancel stays gated: clearing a cart must never cancel
  // an order that already has a bill.
  useEffect(() => {
    if ((!selectedTable && !quickBill) || hydratingOrderRef.current) {
      return
    }

    const timer = setTimeout(async () => {
      // Hydration may have started after this timer was scheduled — never
      // cancel/create on transient empty-cart states during a restore.
      if (hydratingOrderRef.current) return
      const items = localCart.map(item => ({
        menu_item_id: item.menu_item_id,
        name: item.item_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        original_price: item.original_price ?? null,
        price_overridden: item.price_overridden ?? 0,
      }))

      if (localCart.length === 0) {
        if (currentOrderId && !generatedBillId) {
          const cancelRes = await window.api.orders.cancel(currentOrderId)
          if (cancelRes?.success) {
            setCurrentOrderId(null)
            delete sentQtyByCart.current[cartKey]
            await loadTables()
          }
        }
        return
      }

      if (!currentOrderId) {
        if (creatingOrderRef.current) return

        creatingOrderRef.current = true
        const createRes = await window.api.orders.create({
          table_id: tableCtx?.id || null,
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
          // '#new' draft slot → the real order id so multi-bill carts stay split.
          if (tableCtx) rekeyCart(orderCartKey(tableCtx.id, null), orderCartKey(tableCtx.id, createRes.orderId))
          else if (quickBill) rekeyCart(quickOrderKey(quickBill, null), quickOrderKey(quickBill, createRes.orderId))
          orderRevRef.current[createRes.orderId] = createRes.revision ?? 0
          setCurrentOrderId(createRes.orderId)
          await loadTables()
        }
        return
      }

      // expectedRev = what we last knew; the host bumps revision on every
      // mutation, so a stale revision means the order changed underneath us
      // (KOT send, status flip, another edit). On conflict we reload the
      // authoritative order and let the next debounce resync cleanly.
      // Lazy seed — billed-order restores fetch the bill, not the order row.
      if (orderRevRef.current[currentOrderId] == null) {
        try {
          const o = await window.api.orders.getById(currentOrderId)
          if (o?.id && o.revision != null) orderRevRef.current[currentOrderId] = o.revision
        } catch (_) {}
      }
      const expectedRev = orderRevRef.current[currentOrderId]
      const riRes = await window.api.orders.replaceItems(currentOrderId, items, expectedRev)
      if (riRes && riRes.success === false && riRes.code === 'ORDER_REVISION_CONFLICT') {
        try {
          const fresh = await window.api.orders.getById(currentOrderId)
          if (fresh?.id) {
            orderRevRef.current[currentOrderId] = fresh.revision ?? riRes.revision ?? 0
            // Server state wins — the cart mirrors the real order again.
            const serverCart = (fresh.items || []).map(i => ({
              menu_item_id: i.menu_item_id,
              line_key: i.id != null ? 'oi' + i.id : undefined,
              item_name: i.item_name,
              quantity: i.quantity,
              unit_price: i.unit_price,
              notes: i.notes,
            }))
            cartsByTable.current[cartKey] = serverCart
            setLocalCart(serverCart)
            // Same sent-baseline rule as hydration: billed = all sent
            // (pours already claimed), open = server's aggregate totals
            // allocated across duplicate lines in cart order.
            let serverSent = null
            if (!generatedBillId && currentOrderId) {
              serverSent = {}
              try { serverSent = await window.api.orders.getSentQuantities(currentOrderId) || {} } catch (_) {}
            }
            sentQtyByCart.current[cartKey] = seedSentQty(serverCart, serverSent, sentQtyByCart.current[cartKey])
          }
        } catch (_) {}
        return
      }
      if (riRes && riRes.success === false) {
        console.error('Order sync failed:', riRes.error)
        toast.error(t('pos.orderSyncFailed') + riRes.error)
      } else {
        if (riRes && riRes.success && riRes.revision != null) {
          orderRevRef.current[currentOrderId] = riRes.revision
        }
        if (generatedBillId) {
          // Billed-order edits resync the bill server-side — pull the fresh
          // remaining so the status chip/pay modal never show the old total.
          refreshBillPayments(generatedBillId)
        }
      }
    }, 150)

    return () => clearTimeout(timer)
  }, [selectedTable, quickBill, localCart, generatedBillId, currentOrderId, user?.id, loadTables, customerForm])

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

  // Draft bill for the live 'View Bill' preview — cart-shaped estimate in
  // the same shape billing:getBill returns; recomputes as items are added
  // so the customer-facing modal stays live before a bill exists.
  const eBillDraft = useMemo(() => {
    if (!billPreviewOpen || generatedBillId || localCart.length === 0) return null
    return {
      bill_number: 'DRAFT',
      table_number: selectedTable ? selectedTable.table_number : null,
      order_type: quickBill || (selectedTable ? 'dine_in' : null),
      customer_name: customerForm.customer_name || khataCustomerName || null,
      created_at: new Date().toISOString(),
      items: localCart.map(i => ({
        item_name: i.item_name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        total: i.unit_price * i.quantity,
      })),
      subtotal,
      food_subtotal: foodSubtotal,
      liquor_subtotal: liquorSubtotal,
      food_gst_amount: foodTax,
      food_gst_percent: foodGst,
      liquor_excise_amount: liquorTax,
      liquor_excise_percent: liquorGst,
      discount_amount: discountAmount,
      grand_total: grandTotal,
      paid_amount: 0,
      remaining: grandTotal,
      payment_state: 'unpaid',
      payments: [],
      payment_method: null,
    }
  }, [billPreviewOpen, generatedBillId, localCart, selectedTable, quickBill,
      customerForm, khataCustomerName, subtotal, foodSubtotal, liquorSubtotal,
      foodTax, liquorTax, foodGst, liquorGst, discountAmount, grandTotal])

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

  // Bar-side cats: every cat holding liquor items + the legacy 'Liquor' cat
  // + any cat explicitly typed 'bar' (covers empty/new bar categories).
  const liquorCatIds = useMemo(() => {
    const ids = new Set(
      allMenuItems.filter(i => i.is_available && i.is_liquor).map(i => i.category_id)
    )
    categories.forEach(c => { if (c.item_type === 'bar') ids.add(c.id) })
    const liqId = categories.find(c => c.name === 'Liquor')?.id
    if (liqId) ids.add(liqId)
    return ids
  }, [categories, allMenuItems])

  // Virtual groups — 'grp:<key>' resolves to member category ids.
  // Food: name-derived. Bar: excise_class-driven. CIGARETTES/BEVERAGES are
  // name-matched out of food into the bar groups.
  const foodGroupIds = useMemo(() =>
    foodGroupCatIds(categories.filter(c => !liquorCatIds.has(c.id) && !isBarExtraCat(c.name)))
  , [categories, liquorCatIds])

  const barGroupIds = useMemo(() =>
    barGroupCatIds(categories, liquorCatIds, allMenuItems)
  , [categories, liquorCatIds, allMenuItems])

  const groupIds = useMemo(() => ({ ...foodGroupIds, ...barGroupIds }), [foodGroupIds, barGroupIds])

  // Get liquor category ID
  const liquorCatId = useMemo(() =>
    categories.find(c => c.name === 'Liquor')?.id
  , [categories])

  // Liquor browsing view = legacy Liquor cat, the Hard Liquor group (kept
  // for any saved grp: state), or ANY real bar-side category id — the rail
  // now emits real cat ids and liquor cats must keep the brand-tile view.
  const isLiquorCategoryActive = activeCat === liquorCatId || activeCat === 'grp:hard'
    || (typeof activeCat === 'number' && liquorCatIds.has(activeCat))

  // Items in the liquor scope BEFORE the family pill filter — family counts
  // must be computed over the full scope, not the filtered result.
  const liquorScopeItems = useMemo(() => {
    if (!isLiquorCategoryActive) return []
    if (activeCat === 'grp:hard') {
      const ids = barGroupIds.hard
      return ids ? allMenuItems.filter(i => i.is_available && ids.has(i.category_id)) : []
    }
    // Numeric scope covers the legacy Liquor cat and any real bar category.
    const scopeId = typeof activeCat === 'number' ? activeCat : liquorCatId
    return allMenuItems.filter(i => i.is_available && i.category_id === scopeId)
  }, [allMenuItems, isLiquorCategoryActive, activeCat, barGroupIds, liquorCatId])

  const liquorFamilyCounts = useMemo(() => {
    const counts = {}
    liquorScopeItems.forEach(item => {
      const family = normalizeLiquorFamily(item.liquor_family || item.category_name || item.name)
      counts[family] = (counts[family] || 0) + 1
    })
    return counts
  }, [liquorScopeItems])

  // Displayed items based on search and category filter
  const displayedItems = useMemo(() => {
    let items
    if (search.trim()) {
      const searchTerm = search.trim().toLowerCase()
      items = allMenuItems.filter(i =>
        i.is_available && (
          // Text fields match anywhere — "stag" finds "Royal Stag".
          matches(searchTerm, i.name, i.category_name, i.liquor_family) ||
          // Codes stay prefix-typed — "bp" arms Blenders Pride, a
          // pasted EAN prefix lands the whole pour family.
          i.short_code?.toLowerCase().startsWith(searchTerm) ||
          String(i.barcode || '').startsWith(searchTerm)
        )
      )
      // Ladder order — same-brand pours read 30 → 60 → 90 → 180 ml.
      items = mlLadderSort(items)
      // Code-first ranking — an exact/prefix short_code or barcode (then
      // name-prefix) hit outranks plain substrings, so "bp" + Enter lands
      // Blenders Pride and a scanned/typed EAN lands its family first.
      // Stable sort: ties keep the ladder order set above.
      const codeOf = i => (i.short_code || '').toLowerCase()
      const bcOf = i => String(i.barcode || '')
      const rank = i => (codeOf(i) === searchTerm || bcOf(i) === searchTerm) ? 0
        : ((codeOf(i) && codeOf(i).startsWith(searchTerm)) || (bcOf(i) && bcOf(i).startsWith(searchTerm))) ? 1
        : i.name.toLowerCase().startsWith(searchTerm) ? 2 : 3
      items = items.slice().sort((a, b) => rank(a) - rank(b))
      // Cap the result DOM — a vague term can match hundreds of rows each
      // carrying a qty input; the operator is after one item and typing
      // further narrows it anyway.
      items = items.slice(0, 60)
    } else if (activeCat === 'all') {
      items = allMenuItems.filter(i => i.is_available)
    } else if (typeof activeCat === 'string' && activeCat.startsWith('grp:')) {
      // Virtual group — every item whose category belongs to the group.
      const ids = groupIds[activeCat.slice(4)]
      items = ids ? allMenuItems.filter(i => i.is_available && ids.has(i.category_id)) : []
    } else {
      items = allMenuItems.filter(i => i.category_id === activeCat && i.is_available)
    }
    // Family pill filter — liquor views render the same tile grid as
    // everything else; the pills just narrow it.
    if (isLiquorCategoryActive && activeLiquorFamily !== 'all') {
      items = items.filter(i =>
        normalizeLiquorFamily(i.liquor_family || i.category_name || i.name) === activeLiquorFamily
      )
    }
    // Alt-register tables are liquor-only (peg pours OR bottle SKUs).
    // Mirrors the server's ALT_LIQUOR_ONLY check in generateBill.
    if (Number(liveTableRow?.ledger) === 1) {
      items = items.filter(i => i.is_liquor || i.peg_size_ml)
    }
    // Show the price this context actually charges — MRP view swaps the
    // base rate for the sealed-bottle tier.
    if (mrpMode) {
      items = items.map(i => ({ ...i, price: chargePrice(i, menuTiers, mrpMode) }))
    }
    return items
  }, [allMenuItems, activeCat, search, groupIds, isLiquorCategoryActive, activeLiquorFamily, liveTableRow, menuTiers, mrpMode])

  // Brand tiles — liquor browse view AND the All view (no search). One
  // tile per brand; multi-size brands open the variation popup. In 'all'
  // only liquor/peg items group — everything else stays as flat tiles.
  // Brand popularity — group score = sum of member items' 30d qty + taps.
  // Stable sort: never-sold brands keep their existing first-seen order.
  const brandScore = (g) => g.items.reduce((s, i) => s + (salesRank[i.id] || 0), 0)
  // Counter order — the client's brand sequence (xlsx) lives on the linked
  // inventory item's counter_sort; a brand group takes its earliest member's
  // slot. Unmapped brands (MAX) fall through to popularity, then first-seen.
  const counterOrder = (g) => Math.min(
    ...g.items.map((i) => (i.counter_sort != null && i.counter_sort !== 0)
      ? i.counter_sort : Number.MAX_SAFE_INTEGER))
  const brandGroups = useMemo(() => {
    if (search.trim()) return null
    let groups = null
    if (isLiquorCategoryActive) groups = groupByBrand(displayedItems)
    else if (activeCat === 'all')
      groups = groupByBrand(displayedItems.filter(i => i.is_liquor || i.peg_size_ml))
    if (!groups) return null
    return groups
      .map((g, i) => [g, i])
      .sort((a, b) => counterOrder(a[0]) - counterOrder(b[0])
        || brandScore(b[0]) - brandScore(a[0]) || a[1] - b[1])
      .map(([g]) => g)
  }, [isLiquorCategoryActive, search, displayedItems, activeCat, salesRank])

  // Top-8 scored brands get a HOT tag so the reorder reads as intentional.
  const hotBrandKeys = useMemo(
    () => new Set((brandGroups || []).filter(g => brandScore(g) > 0).slice(0, 8).map(g => g.key)),
    [brandGroups, salesRank]
  )

  // Flat tiles = displayed items not consumed by the brand grid (mirrors
  // MenuBrowser's render split — keyboard nav indexes across both).
  const flatItems = useMemo(() => {
    if (!brandGroups) return displayedItems
    const grouped = new Set(brandGroups.flatMap(g => g.items.map(i => i.id)))
    return displayedItems.filter(i => !grouped.has(i.id))
  }, [brandGroups, displayedItems])

  // Search rows fold by brand — same keying as the browse board. A brand
  // hit shows ONE row; multi-size rows open the variation popup instead of
  // a qty box. Single-item groups pass through unchanged.
  const searchGroups = useMemo(() => {
    if (!search.trim()) return null
    return groupByBrand(displayedItems)
  }, [search, displayedItems])

  // Multi-size pick style — cashier chooses per machine in the search
  // options gear: 'inline' expands the brand row inside the results;
  // 'popup' opens the size-picker modal. Barcode scans are locked to the
  // popup regardless (a scan is a deliberate pick, not browse speed).
  const [sizePickStyle, setSizePickStyle] = useState(() => {
    try { return localStorage.getItem('pos_size_pick_style') === 'popup' ? 'popup' : 'inline' } catch { return 'inline' }
  })
  const pickSizeStyle = (v) => {
    try { localStorage.setItem('pos_size_pick_style', v) } catch {}
    setSizePickStyle(v)
  }

  // The brand whose sizes are expanded inline right now (one at a time).
  const [expandedGroup, setExpandedGroup] = useState(null)
  const toggleExpand = (key) => {
    setExpandedGroup(k => {
      const next = k === key ? null : key
      const gIdx = searchGroups ? searchGroups.findIndex(g => g.key === key) : -1
      if (gIdx < 0) return next
      if (next) {
        // Arm the 180ml row by default — the workhorse pour. No 180ml →
        // biggest size wins (same rule the size-picker popup uses).
        const items = searchGroups[gIdx].items
        let child = items.findIndex(i => Number(i.peg_size_ml) === 180)
        if (child < 0) {
          child = items.reduce((best, i, ix) =>
            Number(i.peg_size_ml || i.bottle_size_ml || 0) >
            Number(items[best].peg_size_ml || items[best].bottle_size_ml || 0) ? ix : best, 0)
        }
        setHighlightedIdx(gIdx + 1 + child)
      } else {
        setHighlightedIdx(gIdx)
      }
      return next
    })
  }
  useEffect(() => setExpandedGroup(null), [search, brandGroups])

  // Flat render/nav order — when a brand is expanded its size rows are
  // spliced in right under it, so arrows + Enter walk them like rows.
  const searchRows = useMemo(() => {
    if (!searchGroups) return null
    if (!expandedGroup) return searchGroups
    return searchGroups.flatMap(g =>
      g.key === expandedGroup && g.items.length > 1
        ? [g, ...g.items.map(item => ({ key: `size-${item.id}`, isSizeRow: true, parent: g, item, items: [item] }))]
        : [g])
  }, [searchGroups, expandedGroup])

  useEffect(() => {
    if (!isLiquorCategoryActive && activeLiquorFamily !== 'all') {
      setActiveLiquorFamily('all')
    }
  }, [isLiquorCategoryActive, activeLiquorFamily])

  // Actions
  const handleAddToCart = useCallback((item, qty = 1) => {
    if (!selectedTable && !quickBill) {
      toast.error(t('pos.selectTableFirst'))
      return
    }
    const linePrice = chargePrice(item, menuTiers, mrpMode)
    if (!linePrice || linePrice <= 0) {
      toast.error(`"${item.name}" ${t('pos.noPriceSetMenu')}`)
      return
    }
    const q = Math.max(1, Math.round(Number(qty) || 1))
    bumpTap(item.id)

    const key = cartKey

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

    // Flash the affected line in the bill panel — fires on both new lines
    // and qty+1 of an existing line (the common "can't see it" case).
    setLastAdded({ key: item.id, n: Date.now() })

    // Clear + refocus search so the next item can be typed immediately —
    // the filtered list collapses instead of lingering after every add.
    setSearch('')
    setHighlightedIdx(-1)
    searchInputRef.current?.focus()
  }, [selectedTable, quickBill, toast, t, menuTiers, mrpMode])

  // Custom line — '+ Custom' in the bill header inserts a blank line and
  // opens inline name edit; rate is set by tapping the price on the line.
  const [editingNameIdx, setEditingNameIdx] = useState(null)
  const [editingNameValue, setEditingNameValue] = useState('')

  const handleAddCustomLine = () => {
    if (!selectedTable && !quickBill) {
      toast.error(t('pos.selectTableFirst'))
      return
    }
    const lineKey = `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setLocalCart(prev => {
      const next = [...prev, {
        menu_item_id: null,
        line_key: lineKey,
        item_name: '',
        quantity: 1,
        unit_price: 0,
      }]
      setEditingNameIdx(next.length - 1)
      setEditingNameValue('')
      return next
    })
    setLastAdded({ key: lineKey, n: Date.now() })
    updateActiveCartTables(prev => new Set([...prev, cartKey]))
    if (!cartsByTable.current[cartKey] || cartsByTable.current[cartKey].length === 0) {
      cartStartTime.current[cartKey] = new Date().toISOString()
    }
  }

  // Commit an inline name edit on a custom line. Empty name removes the
  // line — no orphan blanks left in the bill.
  const commitNameEdit = (idx) => {
    const name = editingNameValue.trim()
    setLocalCart(prev => {
      const item = prev[idx]
      if (!item || !item.line_key) return prev
      if (!name) return prev.filter((_, n) => n !== idx)
      return prev.map((i, n) => n === idx ? { ...i, item_name: name } : i)
    })
    setEditingNameIdx(null)
    setEditingNameValue('')
  }

  const searchPlaceholder = isLiquorCategoryActive
    ? 'Search whisky, rum, beer, brand...'
    : 'Search items — matki fry, dal tadka, royal stag...'

  const handleUpdateQty = (orderItem, delta) => {
    // Billed lines are frozen on the printed bill — reducing/removing needs
    // Regenerate (PIN). Adding qty stays free; it becomes unsent stock the
    // next bill/regenerate picks up.
    if (delta < 0 && generatedBillId) {
      toast.error('Bill generated — use Regenerate to reduce or remove')
      return
    }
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
      setLastAdded({ key: lineId, n: Date.now() })
    }
  }

  // Commit an inline rate edit on a cart line (tap price → type → Enter/blur).
  const commitRateEdit = (idx) => {
    if (generatedBillId) {
      toast.error('Bill generated — use Regenerate to change price')
      setEditingRateIdx(null); setEditingRateValue('')
      return
    }
    const val = parseFloat(editingRateValue)
    if (Number.isFinite(val) && val >= 0) {
      setLocalCart(prev => prev.map((i, n) => n === idx ? { ...i, unit_price: val } : i))
    }
    setEditingRateIdx(null)
    setEditingRateValue('')
  }

  // Commit an inline quantity edit on a cart line (tap qty → type → Enter/blur).
  // Integer only. 0/negative reuses the existing remove-confirm semantics (same
  // as stepping down to 0); invalid/empty/non-integer restores the previous
  // quantity — never corrupts the cart or creates a duplicate line.
  const commitQtyEdit = (idx) => {
    const item = localCart[idx]
    const raw = editingQtyValue.trim()
    const num = raw === '' ? NaN : Number(raw)
    if (item && Number.isInteger(num) && generatedBillId && num < item.quantity) {
      toast.error('Bill generated — use Regenerate to reduce or remove')
      setEditingQtyIdx(null); setEditingQtyValue('')
      return
    }
    if (item && Number.isInteger(num)) {
      const lineId = item.line_key || item.menu_item_id
      if (num <= 0) {
        if (confirmRemoveId === lineId) {
          // Second 0-entry confirms removal (same as clicking the armed '-').
          setLocalCart(prev => prev.filter(i => (i.line_key || i.menu_item_id) !== lineId))
          clearTimeout(confirmRemoveTimerRef.current)
          setConfirmRemoveId(null)
        } else {
          // Pin qty to 1 + arm the remove-confirm — the exact pre-removal state
          // the stepper produces, so the armed '-'/'?' removes via handleUpdateQty.
          setLocalCart(prev => prev.map((i, n) => n === idx ? { ...i, quantity: 1 } : i))
          setConfirmRemoveId(lineId)
          clearTimeout(confirmRemoveTimerRef.current)
          confirmRemoveTimerRef.current = setTimeout(() => setConfirmRemoveId(null), 3000)
        }
      } else {
        setLocalCart(prev => prev.map((i, n) => n === idx ? { ...i, quantity: num } : i))
      }
    }
    setEditingQtyIdx(null)
    setEditingQtyValue('')
  }

  // Lazy-load pool data the first time a liquor context menu opens —
  // same getStockPools + pool_default_priority as TpStock/NtpStock.
  const loadPosPools = () => {
    if (!window.api.inventory?.getStockPools) return
    Promise.all([
      window.api.inventory.getStockPools().catch(() => []),
      window.api.settings?.get ? window.api.settings.get('pool_default_priority').catch(() => null) : Promise.resolve(null),
    ]).then(([list, def]) => {
      const map = {}
      ;(Array.isArray(list) ? list : []).forEach(p => { map[Number(p.inventory_item_id)] = p })
      setPosPools(map)
      if (def != null) setPoolDefault(def === 'tp' ? 'tp' : 'ntp')
    }).catch(() => {})
  }
  useEffect(() => {
    if (tileMenu || cartLineMenu) loadPosPools()
  }, [tileMenu?.group?.label, tileMenu?.x, tileMenu?.y, cartLineMenu?.idx, cartLineMenu?.x, cartLineMenu?.y]) // eslint-disable-line react-hooks/exhaustive-deps

  const priorityOfInv = (invId) => posPools[Number(invId)]?.priority || poolDefault

  // Switch the sell-order pool (Option A: which stock drains first).
  // Writes a forward-only marker per inventory item — the excise pool
  // replay picks it up in place, history never rewrites. Only linked,
  // non-shell items can take a marker (setPoolPriority rejects shells).
  const applyPoolMode = async (invIds, label, mode) => {
    const ids = [...new Set(invIds.map(Number).filter(Boolean))]
    if (!ids.length || poolBusy) return
    setPoolBusy(true)
    try {
      for (const id of ids) {
        const r = await window.api.inventory.setPoolPriority(id, mode, user?.id)
        if (!r?.success) { toast.error(r?.error || t('tp.failed')); return }
      }
      toast.success(`${label || ''} sales will use ${mode === 'tp' ? 'TP' : 'non-TP'} stock first`.trim())
      window.dispatchEvent(new Event('menu-changed'))
      loadPosPools()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setPoolBusy(false)
    }
  }

  // Brand-tile stock actions — one modal does Issue-to-counter (physical,
  // existing IPC) and TP/NTP re-tag (inventory:markPool — pool-only, no
  // physical move). qty strings live per-SKU; apply skips empty/zero rows.
  const [stockAct, setStockAct] = useState(null) // { mode:'issue'|'ntp'|'tp', label, rows:[{invId,name,sizeMl,avail,qty}] }
  const openStockAct = (mode, group) => {
    if (!group) return
    const rows = []
    for (const b of group.bottles || []) {
      const invId = Number(b.id)
      // 'none-*' buckets hold menu items with no linked bottle; shell
      // buckets aggregate children — pool/issue ops live on real SKUs only.
      if (!invId || b.items.some(i => i.is_parent_brand)) continue
      const p = posPools[invId]
      rows.push({
        invId,
        name: b.name || p?.name || `#${invId}`,
        sizeMl: Number(b.sizeMl) || Number(p?.bottle_size_ml) || 0,
        ctr: Number(b.stock) || 0,
        godown: Math.floor(Number(b.store) || 0),
        qty: '',
      })
    }
    if (!rows.length) { toast.error('No linked bottle SKUs on this brand'); return }
    setStockAct({ mode, label: group.label, rows })
  }
  const stockActAvailLabel = (m) => m === 'issue' ? 'godown' : m === 'ntp' ? 'TP' : 'NTP'
  // Availability is computed LIVE from posPools (marks) so a modal opened
  // before the lazy pool load resolves never shows a stale zero.
  const stockActAvail = (act, r) => act.mode === 'issue'
    ? r.godown
    : act.mode === 'ntp'
      ? Math.max(0, (Number(posPools[r.invId]?.physical) || 0) - (Number(posPools[r.invId]?.non_tp) || 0))
      : Math.max(0, Number(posPools[r.invId]?.non_tp) || 0)
  const applyStockAct = async () => {
    const act = stockAct
    if (!act || poolBusy) return
    const work = act.rows.filter(r => parseFloat(r.qty) > 0)
    if (!work.length) { toast.error('Enter a quantity on at least one size'); return }
    for (const r of work) {
      const q = parseFloat(r.qty)
      const avail = stockActAvail(act, r)
      if (q > avail + 1e-9) {
        toast.error(`${r.name}: only ${avail} ${stockActAvailLabel(act.mode)} available`)
        return
      }
    }
    setPoolBusy(true)
    try {
      for (const r of work) {
        const q = parseFloat(r.qty)
        const res = act.mode === 'issue'
          ? await window.api.inventory.issueToCounter({
              inventory_item_id: r.invId, quantity: q,
              notes: 'Issued to counter — POS', created_by: user?.id })
          : await window.api.inventory.markPool({
              inventory_item_id: r.invId, quantity: q,
              direction: act.mode, created_by: user?.id })
        if (!res?.success) { toast.error(res?.error || 'Failed'); return }
      }
      toast.success(
        act.mode === 'issue' ? `${act.label} issued to counter`
        : `${act.label} marked ${act.mode === 'ntp' ? 'non-TP' : 'TP'}`)
      setStockAct(null)
      window.dispatchEvent(new Event('menu-changed'))
      loadPosPools()
      loadMenuData()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setPoolBusy(false)
    }
  }

  // Move ONE cart line to another table — the per-item "send it to T5".
  // Order-backed lines go through the atomic host move (order_items rehome,
  // pours re-tag/re-consume, bills resync); a '#new' draft has no order rows
  // anywhere, so it moves inside the cart registry only.
  const moveLineToTable = async (item, idx, targetTable) => {
    setMoveLineModal(null)
    if (generatedBillId) {
      toast.error('Bill generated — use Regenerate to move items')
      return
    }
    const lineKey = item.line_key || item.menu_item_id
    if (currentOrderId) {
      const res = await window.api.orders.moveLines(currentOrderId, targetTable.id, [{
        menu_item_id: item.menu_item_id ?? null,
        item_name: item.item_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
      }])
      if (!res?.success) { toast.error(res?.error || 'Move failed'); return }
      // Host bumped the source order's revision — re-seed so the debounced
      // replaceItems resync doesn't trip ORDER_REVISION_CONFLICT.
      if (res.sourceRevision != null) orderRevRef.current[currentOrderId] = res.sourceRevision
      if (sentQtyByCart.current[cartKey]) delete sentQtyByCart.current[cartKey][lineKey]
      setLocalCart(prev => prev.filter((_, i) => i !== idx))
      await loadTables()
      toast.success(`${item.item_name || 'Item'} → ${targetTable.table_number}`)
      return
    }
    // Unsent draft — move the registry slot; the target's '#new' cart picks
    // the line up when that table opens.
    const tgtKey = orderCartKey(targetTable.id, null)
    const target = cartsByTable.current[tgtKey] || []
    const ex = target.findIndex(x => (x.line_key || x.menu_item_id) === lineKey)
    if (ex >= 0) target[ex] = { ...target[ex], quantity: target[ex].quantity + item.quantity }
    else target.push({ ...item })
    cartsByTable.current[tgtKey] = target
    if (!cartStartTime.current[tgtKey]) cartStartTime.current[tgtKey] = new Date().toISOString()
    const act = new Set(getActiveCartTables()); act.add(tgtKey); setActiveCartTablesRegistry(act)
    if (sentQtyByCart.current[cartKey]) delete sentQtyByCart.current[cartKey][lineKey]
    setLocalCart(prev => prev.filter((_, i) => i !== idx))
    toast.success(`${item.item_name || 'Item'} → ${targetTable.table_number}`)
  }

  // Right-click a menu tile → open the temporary price popup at the cursor.
  // Works on any item (incl. no-price ones — the override supplies the price).
  const openPriceOverride = (item, x, y, group) => {
    // Always open — 'Set Menu Price' (permanent) works without a table;
    // the temporary 'Apply' path guards itself inside applyPriceOverride.
    // `group` (optional) → popup gets a size picker for multi-size brands.
    setPriceOverride({ item, group, x, y })
    setPriceOverrideValue(item.price > 0 ? String(item.price) : '')
  }

  // Apply the temporary price: update the existing cart line's unit_price, or
  // add the item at the custom price if it isn't in the cart yet. The override
  // lives on the cart line's unit_price → flows to order_items → bill → tax →
  // reports automatically; menu_items.price is never touched (temporary).
  const applyPriceOverride = () => {
    const item = priceOverride?.item
    const price = parseFloat(priceOverrideValue)
    if (!item) { setPriceOverride(null); return }
    if (!Number.isFinite(price) || price <= 0) {
      toast.error(t('pos.enterValidPrice'))
      return
    }
    if (!selectedTable && !quickBill) {
      toast.error(t('pos.selectTableFirst'))
      return
    }
    const key = cartKey
    updateActiveCartTables(prev => new Set([...prev, key]))
    if (!cartsByTable.current[key] || cartsByTable.current[key].length === 0) {
      cartStartTime.current[key] = new Date().toISOString()
    }
    if (generatedBillId && localCart.some(i => i.menu_item_id === item.id)) {
      // Billed line — a price change here would desync the printed bill.
      // Not-in-cart stays allowed: that's an ADD at a custom price.
      toast.error('Bill generated — use Regenerate to change price')
      setPriceOverride(null); setPriceOverrideValue('')
      return
    }
    setLocalCart(prev => {
      const existing = prev.find(i => i.menu_item_id === item.id)
      if (existing) {
        return prev.map(i => i.menu_item_id === item.id ? { ...i, unit_price: price } : i)
      }
      return [...prev, {
        menu_item_id: item.id,
        item_name: item.name,
        unit_price: price,
        quantity: 1,
        category_name: item.category_name,
      }]
    })
    setPulsedItem(item.id)
    setTimeout(() => setPulsedItem(null), 200)
    setLastAdded({ key: item.id, n: Date.now() })
    toast.success(`${item.name} @ ${fmtPrice(price, currency)}`)
    setPriceOverride(null)
    setPriceOverrideValue('')
  }

  // Permanent: write the new price to menu_items so every future bill uses
  // it, refresh the menu tiles, and also apply it to the open cart line.
  const applyMenuPrice = async () => {
    const item = priceOverride?.item
    const price = parseFloat(priceOverrideValue)
    if (!item) { setPriceOverride(null); return }
    if (!Number.isFinite(price) || price <= 0) {
      toast.error(t('pos.enterValidPrice'))
      return
    }
    const r = await window.api.menu.setPrice(item.id, price)
    if (!r?.success) {
      toast.error(r?.error || t('pos.failedUpdatePrice'))
      return
    }
    // Apply to the open cart line as well — only when an order is open.
    const key = cartKey
    if (key) {
      updateActiveCartTables(prev => new Set([...prev, key]))
      if (!cartsByTable.current[key] || cartsByTable.current[key].length === 0) {
        cartStartTime.current[key] = new Date().toISOString()
      }
      setLocalCart(prev => {
        const existing = prev.find(i => i.menu_item_id === item.id)
        if (existing) {
          return prev.map(i => i.menu_item_id === item.id ? { ...i, unit_price: price } : i)
        }
        return [...prev, {
          menu_item_id: item.id,
          item_name: item.name,
          unit_price: price,
          quantity: 1,
          category_name: item.category_name,
        }]
      })
      setPulsedItem(item.id)
      setTimeout(() => setPulsedItem(null), 200)
      setLastAdded({ key: item.id, n: Date.now() })
    }
    toast.success(`${item.name} ${t('pos.menuPriceSet')} ${fmtPrice(price, currency)}`)
    setPriceOverride(null)
    setPriceOverrideValue('')
    loadMenuData()
  }

  // Quick add-peg popup — pick bottle (all brand SKUs, not just bottles
  // already on the menu), enter ml, price auto-suggested from the
  // bottle's cost via menu:calculatePrice.
  const openAddPeg = (group, x, y) => {
    // Open instantly with the bottles already on the menu; hydrate the
    // rest of the brand's SKUs async — no popup lag on right-click.
    const bottles = (group.bottles || []).map(b => ({ id: b.id, name: b.name, sizeMl: b.sizeMl, items: b.items }))
    const largest = bottles.slice().sort((a, b) => (b.sizeMl || 0) - (a.sizeMl || 0))[0]
    setAddPegModal({ group, x, y, bottles })
    setAddPegBottleId(largest?.id ?? null)
    setAddPegMl('')
    setAddPegPrice('')

    window.api.inventory.getAll('liquor').then(inv => {
      if (!Array.isArray(inv) || !inv.length) return
      const cleanN = s => String(s || '').toLowerCase()
        .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ').trim()
      const bKey = cleanN(group.label)
      setAddPegModal(prev => {
        if (!prev || prev.group !== group) return prev
        const have = new Set((prev.bottles || []).map(b => b.id))
        const extra = inv.filter(i => {
          const n = cleanN(i.name)
          return bKey && n && !have.has(i.id) &&
            (n === bKey || n.startsWith(bKey) || bKey.startsWith(n) || n.includes(bKey))
        }).map(i => ({ id: i.id, name: i.display_name || i.name, sizeMl: Number(i.bottle_size_ml) || 0, items: [] }))
        if (!extra.length) return prev
        return { ...prev, bottles: [...(prev.bottles || []), ...extra].sort((a, b) => (b.sizeMl || 0) - (a.sizeMl || 0)) }
      })
    }).catch(() => {})
  }
  const suggestAddPegPrice = async (mlVal) => {
    const ml = parseInt(mlVal, 10)
    if (!Number.isFinite(ml) || ml <= 0) return
    // Auto-pick the smallest bottle that can pour this ml (never a bottle
    // smaller than the peg).
    const bottles = addPegModal?.bottles || addPegModal?.group?.bottles || []
    const fit = bottles.filter(b => !b.sizeMl || b.sizeMl >= ml).sort((a, b) => (a.sizeMl || 0) - (b.sizeMl || 0))[0]
    const bid = fit?.id ?? addPegBottleId
    if (fit && fit.id !== addPegBottleId) setAddPegBottleId(fit.id)
    if (!bid) return
    const r = await window.api.menu.calculatePrice({ inventory_item_id: bid, peg_size_ml: ml })
    if (r?.success && r.price > 0) setAddPegPrice(String(Math.round(r.price)))
  }
  const submitAddPeg = async () => {
    const group = addPegModal?.group
    const ml = parseInt(addPegMl, 10)
    const price = parseFloat(addPegPrice)
    if (!group) { setAddPegModal(null); return }
    if (!Number.isFinite(ml) || ml <= 0 || !Number.isFinite(price) || price <= 0) {
      toast.error(t('pos.enterValidMlPrice'))
      return
    }
    const bottleList = addPegModal?.bottles || group.bottles || []
    const bottle = bottleList.find(b => b.id === addPegBottleId) || bottleList[0]
    if (bottle?.sizeMl && ml > bottle.sizeMl) {
      toast.error(`${ml}${t('pos.pegTooBigForBottle')} ${bottle.sizeMl}ml bottle`)
      return
    }
    const sibling = bottle?.items?.[0] || group.items[0]
    // Don't mint a twin — a peg row with this name+size in this category may
    // already exist (addItem would now reject it anyway).
    const wanted = `${group.label} ${ml}ml`
    const normPegName = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const existing = allMenuItems.find(i =>
      i.peg_size_ml === ml &&
      i.category_id === (sibling?.category_id ?? null) &&
      normPegName(i.name) === normPegName(wanted))
    if (existing) {
      toast.info(`${wanted} ${t('pos.alreadyExists')}`)
      setAddPegModal(null)
      return
    }
    const r = await window.api.menu.addItem({
      category_id: sibling?.category_id ?? null,
      name: `${group.label} ${ml}ml`,
      price,
      is_available: 1,
      inventory_item_id: bottle?.id ?? sibling?.inventory_item_id ?? null,
      peg_size_ml: ml,
    })
    if (!r?.success) { toast.error(r?.error || t('pos.failedAddPeg')); return }
    toast.success(`${group.label} ${ml}ml ${t('pos.addedWord')}`)
    setAddPegModal(null)
    loadMenuData()
  }



  // Send unsent items to kitchen (food) and bar (liquor). The send IS the
  // pour — stock consumes here via the order-linked movements; billing later
  // claims them instead of re-consuming. Only the delta since the last send
  // is dispatched so repeat sends don't duplicate tickets (or double-pour).
  const handleSendToKitchenBar = async () => {
    if (!currentOrderId) {
      toast.info(t('pos.orderSyncing'))
      return
    }
    const sentMap = sentQtyByCart.current[cartKey] || {}
    const delta = localCart
      .map(i => ({ ...i, sendQty: i.quantity - (sentMap[i.line_key || i.menu_item_id] || 0) }))
      .filter(i => i.sendQty > 0)
    if (delta.length === 0) {
      toast.info(t('pos.nothingNewToSend'))
      return
    }
    const foodDelta = delta.filter(i => routeOf(allMenuItems, categories, i.menu_item_id).kot)
    const liquorDelta = delta.filter(i => routeOf(allMenuItems, categories, i.menu_item_id).bar)

    // One send-attempt identity PER STATION — kot and bar must not share a key:
    // the server scopes idempotency by key alone, so a shared key collides as
    // "key reused with a different request". Armed lazily so a retried send
    // after an ambiguous result replays the ticket instead of duplicating it.
    // Scoped per cartKey — a send on table B can never reuse table A's key.
    const sendKeys = ((sendIdemKeyRef.current ||= {})[cartKey] ||= { kot: crypto.randomUUID(), bar: crypto.randomUUID() })
    const results = []
    if (foodDelta.length > 0) {
      const res = await window.api.kot.create({
        order_id: currentOrderId,
        table_id: tableCtx?.id || null,
        items: foodDelta.map(i => ({ menu_item_id: i.menu_item_id, name: i.item_name, quantity: i.sendQty, unit_price: i.unit_price, original_price: i.original_price ?? null })),
        idempotency_key: sendKeys.kot,
      })
      results.push({ type: 'KOT', res })
    }
    if (liquorDelta.length > 0) {
      const res = await window.api.bar.create({
        order_id: currentOrderId,
        table_id: tableCtx?.id || null,
        bartender_id: selectedBartender || null,
        items: liquorDelta.map(i => {
          const mi = allMenuItems.find(m => m.id === i.menu_item_id)
          return {
            menu_item_id: i.menu_item_id,
            name: i.item_name,
            quantity: i.sendQty,
            peg_size: mi?.peg_size_ml ? `${mi.peg_size_ml}ml` : '',
            unit_price: i.unit_price,
            notes: i.notes || '',
          }
        }),
        idempotency_key: sendKeys.bar,
      })
      results.push({ type: 'Bar', res })
    }

    const failed = results.filter(r => !r.res?.success)
    if (failed.length > 0) {
      // Validation rejections are definitive — clear the key so the NEXT tap
      // starts a fresh attempt. A key whose send actually landed replays.
      delete sendIdemKeyRef.current[cartKey]
      toast.error(failed.map(r => `${r.type}: ${r.res?.error || 'failed'}`).join(' · '))
      return
    }
    delete sendIdemKeyRef.current[cartKey]

    // Mark sent quantities
    const next = { ...(sentQtyByCart.current[cartKey] || {}) }
    for (const i of delta) next[i.line_key || i.menu_item_id] = i.quantity
    sentQtyByCart.current[cartKey] = next
    setSentTick(t => t + 1)

    // The server may have trimmed lines already fired from another device —
    // surface that instead of pretending the whole batch just printed.
    const clampedLines = results.flatMap(r => r.res?.clamped || [])
    const allSkipped = results.length > 0 && results.every(r => r.res?.skippedAll)
    if (allSkipped) {
      toast.info('Already sent from another device — nothing new for the stations')
    } else {
      const parts = results
        .filter(r => !r.res?.skippedAll)
        .map(r => r.type === 'KOT' ? `KOT ${r.res.ticketNumber || ''}`.trim() : 'Bar order')
      toast.success(`${t('pos.sentPrefix')}${parts.join(' + ')}`)
      if (clampedLines.length) {
        toast.info(`${clampedLines.map(c => c.name || `#${c.menu_item_id}`).join(', ')} — already sent, skipped`)
      }
    }
    // Self-heal the local sent map when the server trimmed this send — lines
    // were fired from another device, so our map was stale. Re-seeding from
    // the authoritative count stops every later send re-clamping the same
    // lines.
    if (clampedLines.length || allSkipped) {
      try {
        const srv = await window.api.orders.getSentQuantities(currentOrderId) || {}
        sentQtyByCart.current[cartKey] = seedSentQty(localCart, srv, sentQtyByCart.current[cartKey])
        setSentTick(t => t + 1)
      } catch (_) { /* keep the just-marked map — next send re-clamps at worst */ }
    }
    // Ticket printed? Warn when a station printer didn't fire — the ticket
    // is still live on the Service Board, just not on paper.
    for (const r of results) {
      if (r.res?.printWarning) toast.error(r.res.printWarning)
    }
    // Back to the table layout immediately — the dispatched order lives in
    // posCartRegistry and the table tile reflects the active order there.
    // (client-upgrade behavior: counter staff send and move to the next table.)
    navigate('/tables')
  }

  // Items in cart not yet sent to kitchen/bar
  const unsentCount = useMemo(() => {
    const sentMap = sentQtyByCart.current[cartKey] || {}
    return localCart.reduce((s, i) =>
      s + Math.max(0, i.quantity - (sentMap[i.line_key || i.menu_item_id] || 0)), 0)
  }, [localCart, cartKey, sentTick])

  // Any bar-routed items in the cart → show the bartender selector
  const hasLiquorInCart = useMemo(() =>
    localCart.some(i => routeOf(allMenuItems, categories, i.menu_item_id).bar),
    [localCart, allMenuItems, categories])

  // Line keys of liquor items — CartPanel uses this for the indigo rail.
  const liquorLineKeys = useMemo(() => new Set(
    localCart
      .filter(i => allMenuItems.find(m => m.id === i.menu_item_id)?.is_liquor)
      .map(i => i.line_key || i.menu_item_id)
  ), [localCart, allMenuItems])

  const handleGenerateBill = async () => {
    await handleBillGeneration(true)
  }

  // eBill — saves the bill (no print) then opens the read-only preview of
  // the REAL persisted bill. Cashier closes the preview and lands on the
  // post-bill UI with Complete Payment ready.
  const handleSaveBill = async () => {
    const billId = await handleBillGeneration(false)
    if (billId) setEBillId(billId)
  }

  // View Bill — persisted bill once billed; live cart draft before that.
  const openBillPreview = () => {
    if (generatedBillId) { setEBillId(generatedBillId); return }
    if (localCart.length === 0) return
    setBillPreviewOpen(true)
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

    if (generatedBillId) {
      toast.error(t('pos.billAlreadyGenerated'))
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
        category_id: menuItem?.category_id ?? null,
        inventory_item_id: menuItem?.inventory_item_id ?? null,
        peg_size_ml: menuItem?.peg_size_ml ?? null,
      }
    })

    if (itemsWithInventory.length === 0) {
      toast.error(t('pos.noItems'))
      return
    }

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
      toast.success(`${t('pos.billGeneratedToast')} ${billRes.billNumber}`)
      setGeneratedBillId(billRes.billId)
      setGeneratedBillNumber(billRes.billNumber)
      setCurrentOrderId(billRes.orderId)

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
        toast.warning(`${t('pos.lowCounterStock')}${billRes.lowCounterItems.join(', ')}`)
      }

      // Handle print result
      if (print) {
        if (billRes.printResult?.success) {
          toast.success(t('pos.receiptPrinted'))
        } else if (billRes.printResult?.error) {
          toast.warning(t('pos.billGenPrintFailed') + billRes.printResult.error)
        }
      } else {
        // Show print button in toast for saved bills
        toast.info(t('pos.tapToPrint'), {
          action: {
            label: 'Print',
            onClick: () => window.api.billing.printBill(billRes.billId)
              .then(r => { if (!r.success) toast.warning(t('pos.printFailed') + r.error) })
              .catch(err => toast.warning(t('pos.printFailed') + err.message))
          },
          duration: 8000,
        })
      }
      return billRes.billId
    } else {
      // Voided/paid-underneath errors get the dead banner, not jargon —
      // 'Invalid order state transition' tells the cashier nothing.
      if (currentOrderId && /cancelled|paid|billed|settled|closed/i.test(billRes.error || '')) {
        setDeadOrder({ orderId: currentOrderId, status: 'cancelled' })
        toast.error('This order was voided — its bill is dead. Use “New bill with same items”.')
      } else {
        toast.error(billRes.error)
      }
      return null
    }
  }

  // Fetch the payments ledger for a bill — paid/remaining/history are all
  // derived from payments rows, never stored. Defaults the pay-amount input
  // to the current remaining, but PRESERVES a valid amount the cashier
  // already typed (e.g. Partial → UPI opens the modal with the split amount
  // prefilled — resetting it here would record the full bill instead).
  const refreshBillPayments = async (billId) => {
    if (!billId) { setBillPayments(null); return }
    try {
      const b = await window.api.billing.getBill(billId)
      if (b?.id) {
        setBillPayments({
          grand_total: Number(b.grand_total ?? 0),
          paid_amount: Number(b.paid_amount || 0),
          remaining: Number(b.remaining ?? b.grand_total ?? 0),
          payments: b.payments || [],
          payment_state: b.payment_state || 'unpaid',
        })
        const rem = Number(b.remaining ?? b.grand_total ?? 0)
        setPayAmount(prev => {
          const n = Number(prev)
          if (Number.isFinite(n) && n > 0 && n <= rem + 0.001) return prev
          return rem > 0 ? String(Number(rem.toFixed(2))) : ''
        })
      }
    } catch (e) {
      // Non-blocking — payment progress is a display aid only.
    }
  }

  // Multi-order picker — open the chosen order/bill. Each order restores
  // independently; nothing about the other orders is touched.
  const openTableOrder = async (o) => {
    setShowTableBills(false)
    newOrderIntentRef.current = false
    const key = orderCartKey(selectedTable.id, o.order_id)
    if (o.order_status === 'billed' && o.bill_id) {
      try {
        const bill = await window.api.billing.getBillByOrder(o.order_id)
        if (bill?.id) {
          const cart = (bill.items || []).map(item => item.id != null ? { ...item, line_key: 'bi' + item.id } : item)
          cartsByTable.current[key] = cart
          // Billed = fully fired; mark every line sent.
          sentQtyByCart.current[key] = seedSentQty(cart, null, sentQtyByCart.current[key])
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
            line_key: item.id != null ? 'oi' + item.id : undefined,
            item_name: item.item_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
            original_price: item.original_price ?? null,
            price_overridden: item.price_overridden ?? 0,
          }))
          cartsByTable.current[key] = cart
          // Open order — seed the server's real sent totals so lines added
          // but never fired still dispatch; the station clamp dedupes when
          // the fetch failed (empty map = everything unsent).
          let srv = {}
          try { srv = await window.api.orders.getSentQuantities(order.id) || {} } catch (_) {}
          sentQtyByCart.current[key] = seedSentQty(cart, srv, sentQtyByCart.current[key])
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
  // order on an occupied table. Sets the flag the cart sync passes as
  // allow_additional; the order is created fresh and stays independent.
  const startNewOrder = () => {
    setShowTableBills(false)
    newOrderIntentRef.current = true
    setSecondBill(true)
    // Only the unsaved-draft slot resets — the open bill's own slot is
    // untouched, so nothing is ever discarded when hopping bills.
    const key = orderCartKey(selectedTable?.id, null)
    cartsByTable.current[key] = []
    delete sentQtyByCart.current[key]
    setCurrentOrderId(null)
    setGeneratedBillId(null)
    setGeneratedBillNumber(null)
    setBillPayments(null)
    setLocalCart([])
  }

  // Quick-order multi-bill — same mechanics as tables but keyed
  // 'Q<type>#<orderId>' so parallel counter bills never share a cart slot.
  const openQuickOrder = async (o) => {
    newOrderIntentRef.current = false
    const key = quickOrderKey(quickBill, o.order_id)
    // Picked order's customer comes along — don't leak the previous bill's.
    setCustomerForm({
      customer_name: o.customer_name || '',
      customer_phone: '',
      delivery_address: '',
    })
    if (o.order_status === 'billed' && o.bill_id) {
      try {
        const bill = await window.api.billing.getBillByOrder(o.order_id)
        if (bill?.id) {
          const cart = (bill.items || []).map(item => item.id != null ? { ...item, line_key: 'bi' + item.id } : item)
          cartsByTable.current[key] = cart
          sentQtyByCart.current[key] = seedSentQty(cart, null, sentQtyByCart.current[key])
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
            line_key: item.id != null ? 'oi' + item.id : undefined,
            item_name: item.item_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
            original_price: item.original_price ?? null,
            price_overridden: item.price_overridden ?? 0,
          }))
          cartsByTable.current[key] = cart
          let srv = {}
          try { srv = await window.api.orders.getSentQuantities(order.id) || {} } catch (_) {}
          sentQtyByCart.current[key] = seedSentQty(cart, srv, sentQtyByCart.current[key])
          setCurrentOrderId(order.id)
          setGeneratedBillId(null)
          setGeneratedBillNumber(null)
          setBillPayments(null)
          setLocalCart(cart)
          // getById carries the full customer — upgrade the name-only seed.
          setCustomerForm({
            customer_name: order.customer_name || '',
            customer_phone: order.customer_phone || '',
            delivery_address: order.delivery_address || '',
          })
        }
      } catch (e) { toast.error(e.message) }
    }
  }

  const startNewQuickOrder = () => {
    newOrderIntentRef.current = true
    setSecondBill(true)
    const key = quickOrderKey(quickBill, null)
    cartsByTable.current[key] = []
    delete sentQtyByCart.current[key]
    setCurrentOrderId(null)
    setGeneratedBillId(null)
    setGeneratedBillNumber(null)
    setBillPayments(null)
    setLocalCart([])
    // Fresh counter bill = fresh customer — never inherit the last bill's.
    setCustomerForm({ customer_name: '', customer_phone: '', delivery_address: '' })
  }

  // methodOverride/amountOverride let the inline Partial tile record
  // directly through this exact same flow — no duplicated post-payment logic.
  const handleCompletePayment = async (methodOverride = null, amountOverride = null) => {
    if (payInFlightRef.current) return
    payInFlightRef.current = true
    try {
      return await _runCompletePayment(methodOverride, amountOverride)
    } finally {
      payInFlightRef.current = false
    }
  }

  // Fast counter lane — unbilled quick order: generate the bill (no print)
  // and pay it in one chain. Cash/card collect instantly; UPI/Khata still
  // need the modal (QR confirm / customer name).
  const handleQuickPay = async (method = null) => {
    if (!quickBill || generatedBillId || localCart.length === 0 || payInFlightRef.current) return
    payInFlightRef.current = true // double-tap must not mint a second bill
    try {
      const m = ['cash', 'upi', 'card', 'khata'].includes(method) ? method
        : (['cash', 'upi', 'card', 'khata'].includes(paymentMethodRef.current) ? paymentMethodRef.current : 'cash')
      const billId = await handleBillGeneration(false)
      if (!billId) return
      if (m === 'cash' || m === 'card') {
        await _runCompletePayment(m, null, billId)
      } else {
        openPayModal(m)
      }
    } finally {
      payInFlightRef.current = false
    }
  }

  const _runCompletePayment = async (methodOverride = null, amountOverride = null, billIdOverride = null) => {
    const billId = billIdOverride || generatedBillId
    if (!billId) {
      toast.error(t('pos.generateBillFirst'))
      return
    }

    // Use ref value to guarantee the selected payment method is available.
    // methodOverride must be a real method string — the modal's onClick passes
    // the click event here, which is truthy but not a valid method.
    const actualPaymentMethod = (typeof methodOverride === 'string' ? methodOverride : null) || paymentMethodRef.current || 'cash'

    // 'room' isn't a tender — it posts the bill to a lodging folio first.
    // The stay picker owns the charge; a successful post settles the bill.
    if (actualPaymentMethod === 'room') { setRoomChargeOpen(true); return }

    const actualKhataCustomerName = customerForm.customer_name || khataCustomerName || null
    const actualKhataCustomerId = customerForm.customer_id || khataCustomerId || null

    // Pending discount typed in the modal — the Record tap applies it too,
    // no separate APPLY click. Writes to the persisted bill first (server
    // caps/validates), then remaining re-derives from the lowered total
    // before the payment amount is checked.
    const dRaw = Number(payDiscount) || 0
    let remaining = billPayments ? billPayments.remaining : grandTotal
    if (dRaw > 0) {
      if (payDiscountMode === 'percent' && dRaw > 100) { toast.error('Discount % can\'t exceed 100'); return }
      const dAmt = payDiscountMode === 'percent' ? Number((remaining * dRaw / 100).toFixed(2)) : dRaw
      const dRes = await window.api.billing.applyBillDiscount(billId, dAmt).catch(() => null)
      if (!dRes?.success) { toast.error(dRes?.error || 'Discount failed'); return }
      setPayDiscount(''); setPayDiscountMode('fixed')
      remaining = Number(dRes.remaining)
      refreshBillPayments(billId)
    }

    // Amount being recorded — khata is whole-bill (no amount); other methods
    // use the editable input which defaults to the remaining balance. The
    // service stays authoritative; this is only cashier assistance.
    const isKhata = actualPaymentMethod === 'khata'
    const amount = isKhata ? null : (amountOverride !== null ? Number(amountOverride) : Number(payAmount))
    if (!isKhata) {
      if (!Number.isFinite(amount) || amount <= 0) {
        toast.error(t('pos.enterValidPayAmount'))
        return
      }
      if (amount > remaining + 0.001) {
        toast.error(`${t('pos.amountExceedsRemaining')}${fmtPrice(remaining, currency)}`)
        return
      }
    }

    const payRes = await window.api.billing.completePayment(
      billId, actualPaymentMethod, actualKhataCustomerName, actualKhataCustomerId, amount,
      (payIdemKeyRef.current ||= crypto.randomUUID())
    )

    if (payRes.success) {
      // Settled (full or partial) — the next payment is a different attempt.
      payIdemKeyRef.current = null
    }

    if (payRes.success && payRes.partiallyPaid) {
      // PARTIAL — payment row recorded, bill stays open. Refresh the ledger,
      // close the modal, and drop back to the inline partial box so the next
      // split is one click away.
      await refreshBillPayments(billId)
      setShowPayModal(false)
      paymentMethodRef.current = 'partial'
      setPaymentMethod('partial')
      // Prefill the next amount with the new remaining so the cashier can
      // immediately enter the next split.
      setPayAmount(String(Number(payRes.remaining.toFixed(2))))
      toast.success(`${t('pos.recordedWord')} ${fmtPrice(amount, currency)} — ${fmtPrice(payRes.remaining, currency)} ${t('pos.remainingWord')}`)
      return
    }

    if (payRes.success) {
      await handleBillFullyPaid(payRes, actualPaymentMethod, billId)
    } else {
      toast.error(payRes.error)
    }
  }

  // Full-settlement tail — shared by single-method payment and split-tender
  // confirm. methodLabel lands on the completed-bill share panel
  // ('cash', 'upi', 'cash+upi', 'khata', ...).
  const handleBillFullyPaid = async (payRes, methodLabel, billIdOverride = null) => {
    const paidBillId = billIdOverride || generatedBillId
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
    billedToastShownRef.current.delete(paidBillId)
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
    setBillPayments(null)
    setPayAmount('')
    setSplits([])
    setSplitKhataMode(false)
    setPayModalMode('single')
    setPayDiscount(''); setPayDiscountMode('fixed')
    setKhataCustomerName('')
    setKhataCustomerId(null)
    setKhataCustResults([])
    setTableKhataInfo(null)
    setCustomerForm({ customer_name: '', customer_phone: '', delivery_address: '' })

    // 4. Refresh tables and stats after payment to ensure state sync
    await syncAll()
    await loadTodayStats()

    // 4b. Settled-bill ledger — share panel + eBill must show the real
    // paid/pending split, not a single-method label (e.g. 1500 cash + 585
    // khata must not print "Paid via KHATA 2085").
    let settledBill = null
    try { settledBill = await window.api.billing.getBill(paidBillId) } catch (_) {}
    const payLine = paymentSummaryLine({
      payments: settledBill?.payments,
      paidAmount: settledBill?.paid_amount,
      remaining: settledBill?.remaining,
      paymentMethod: methodLabel,
      total: grandTotal,
    })

    // 5. eBill — WhatsApp the bill to the customer (quick orders with phone)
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
          `${payLine || `Paid via ${String(methodLabel).toUpperCase()}`}\nThank you!`
        )
        window.api.app?.openExternal?.(`https://wa.me/${waPhone}?text=${text}`)
      } catch (e) {
        // eBill is best-effort — never block payment completion
      }
    }

    // 6. No success popup — table bills land back on Tables with the table
    //    flashed (same as the old popup's Done); takeaway already just
    //    toasts + clears. Print/share stays available via eBill when needed.
    if (!quickBill) {
      navigate('/tables', { state: { flashTable: paidTableId || null } })
    }

    // 7. Toast — reflect what actually settled: a khata-charged remainder
    // is still pending, so "payment complete" would mislead the cashier.
    const leftover = Number(settledBill?.remaining || 0)
    if (leftover > 0.005) {
      toast.success(
        `Paid ${fmtPrice(Number(settledBill?.paid_amount || 0), currency)} — ` +
        `${fmtPrice(leftover, currency)} pending${methodLabel.includes('khata') ? ' (Khata)' : ''}`
      )
    } else if (methodLabel === 'khata') {
      toast.success(
        `Khata added — ₹${grandTotal.toFixed(0)} pending` +
        (khataCustomerName ? ` for ${khataCustomerName}` : '')
      )
    } else {
      toast.success(`${t('pos.paymentCompleteToast')} ${fmtPrice(grandTotal, currency)}`)
    }
  }

  // --- Split tender -------------------------------------------------------
  // The pay modal edits `splits` rows; each confirmed row becomes one
  // payments row via billing:completePayment. Sum < remaining keeps the bill
  // open; sum = remaining settles it.
  // Billed takeaway — cash/card settle in one tap off the tender tile, no
  // pay modal. UPI keeps the modal (QR confirm), khata needs a customer,
  // partial needs the amount box. Pulls the bill's real remaining first so
  // a partially-paid bill records the balance, not the full total.
  const settleBillDirect = async () => {
    const m = paymentMethodRef.current
    if (!['cash', 'card'].includes(m) || !generatedBillId) { openPayModal(); return }
    const b = await window.api.billing.getBill(generatedBillId).catch(() => null)
    const rem = Number(b?.remaining ?? billPayments?.remaining ?? grandTotal)
    await handleCompletePayment(m, rem)
  }

  const openPayModal = (method = null, amount = null, mode = 'single') => {
    const rem = billPayments ? billPayments.remaining : grandTotal
    // Inherit the cart's method — khata carries into the modal so its chip
    // lands pre-selected ("Move to Khata"); partial means split mode seeded
    // with the tender picked in the cart footer.
    const src = method || paymentMethodRef.current
    const amt = amount !== null ? String(amount) : String(Number(rem.toFixed(2)))
    if (src === 'partial') {
      const tender = ['cash', 'upi', 'card'].includes(partialTender) ? partialTender : 'cash'
      paymentMethodRef.current = tender
      setPaymentMethod(tender)
      setPayAmount(amt)
      setSplits([{ method: tender, amount: amt }])
      setPayModalMode('split')
      setSplitKhataMode(false)
      setPayDiscount(''); setPayDiscountMode('fixed')
      setShowPayModal(true)
      return
    }
    const m = ['cash', 'upi', 'card', 'khata'].includes(src) ? src : 'cash'
    paymentMethodRef.current = m
    setPaymentMethod(m)
    setPayAmount(amt)
    setSplits([{ method: m === 'khata' ? 'cash' : m, amount: amt }])
    setPayModalMode(mode === 'split' ? 'split' : 'single')
    setSplitKhataMode(false)
    setPayDiscount(''); setPayDiscountMode('fixed')
    setShowPayModal(true)
  }
  // Split mode is only reachable from the partial box's "Split across
  // methods…" link — seed the first row from the single-mode selection.
  const switchToSingleMode = () => {
    const first = splits[0]
    const m = ['cash', 'upi', 'card'].includes(first?.method) ? first.method : 'cash'
    const rem = billPayments ? billPayments.remaining : grandTotal
    paymentMethodRef.current = m
    setPaymentMethod(m)
    setPayAmount(Number(first?.amount) > 0 ? String(first.amount) : String(Number(rem.toFixed(2))))
    setSplitKhataMode(false)
    setPayModalMode('single')
  }
  const updateSplit = (i, key, val) => setSplits(prev => prev.map((r, idx) => idx === i ? { ...r, [key]: val } : r))
  const addSplitRow = () => {
    const rem = billPayments ? billPayments.remaining : grandTotal
    const used = splits.reduce((a, r) => a + (Number(r.amount) || 0), 0)
    const left = Math.max(0, rem - used)
    setSplits(prev => [...prev, { method: 'cash', amount: left > 0 ? String(Number(left.toFixed(2))) : '' }])
  }
  const removeSplit = (i) => setSplits(prev => prev.filter((_, idx) => idx !== i))

  const handleConfirmSplits = async () => {
    if (!generatedBillId || processingSplits) return
    // Pending discount — apply before the split sum is validated (same
    // rule as single-tender: Record applies it, no separate APPLY tap) so
    // legs are checked against the post-discount remaining.
    const dRaw = Number(payDiscount) || 0
    let rem = billPayments ? billPayments.remaining : grandTotal
    if (dRaw > 0) {
      if (payDiscountMode === 'percent' && dRaw > 100) { toast.error('Discount % can\'t exceed 100'); return }
      const dAmt = payDiscountMode === 'percent' ? Number((rem * dRaw / 100).toFixed(2)) : dRaw
      const dRes = await window.api.billing.applyBillDiscount(generatedBillId, dAmt).catch(() => null)
      if (!dRes?.success) { toast.error(dRes?.error || 'Discount failed'); return }
      setPayDiscount(''); setPayDiscountMode('fixed')
      rem = Number(dRes.remaining)
      refreshBillPayments(generatedBillId)
    }
    const rows = splits
      .map(r => ({ method: r.method, amount: Number(r.amount) }))
      .filter(r => Number.isFinite(r.amount) && r.amount > 0)
    const sum = rows.reduce((a, r) => a + r.amount, 0)
    if (rows.length === 0 || sum <= 0) { toast.error(t('pos.enterSplitAmounts')); return }
    if (sum > rem + 0.001) { toast.error(`${t('pos.splitsExceedRemaining')}${fmtPrice(rem, currency)}`); return }

    setProcessingSplits(true)
    try {
      let lastRes = null
      for (const row of rows) {
        const res = await window.api.billing.completePayment(generatedBillId, row.method, null, null, row.amount)
        if (!res || !res.success) { toast.error(res?.error || t('pos.paymentFailed')); break }
        lastRes = res
        if (!res.partiallyPaid) break // bill covered — stop recording
      }
      if (!lastRes) return
      if (lastRes.partiallyPaid) {
        await refreshBillPayments(generatedBillId)
        setShowPayModal(false)
        paymentMethodRef.current = 'partial'
        setPaymentMethod('partial')
        setPayAmount(String(Number(lastRes.remaining.toFixed(2))))
        toast.success(`${t('pos.recordedWord')} ${fmtPrice(sum, currency)} — ${fmtPrice(lastRes.remaining, currency)} ${t('pos.remainingWord')}`)
      } else {
        await handleBillFullyPaid(lastRes, rows.map(r => r.method).join('+'))
      }
    } finally {
      setProcessingSplits(false)
    }
  }

  // Inline Partial tile — cash/card record directly through
  // handleCompletePayment (no modal). UPI still needs the QR, so it routes
  // through the pay modal with the amount prefilled.
  const handleRecordPartial = (amount, tender) => {
    if (!generatedBillId) return
    if (tender === 'upi') {
      openPayModal('upi', amount)
      return
    }
    handleCompletePayment(tender, amount)
  }

  // Post-payment share lives in eBill (bill preview has print/PDF/share) —
  // the success popup was removed so payment lands straight back on Tables.

  // Pay-time discount — fixed ₹ only, no PIN. Applies to the persisted bill
  // (incl. partially paid); the server caps it below the remaining balance,
  // then the modal's Bill Total/remaining re-derive from the lowered total.
  const handleApplyPayDiscount = async () => {
    if (!generatedBillId || payDiscountBusy) return
    const rem = billPayments ? billPayments.remaining : grandTotal
    const raw = Number(payDiscount)
    if (!Number.isFinite(raw) || raw <= 0) { toast.error('Enter a valid discount'); return }
    if (payDiscountMode === 'percent' && raw > 100) { toast.error('Discount % can\'t exceed 100'); return }
    // % converts client-side to a fixed ₹ amount — same applyBillDiscount IPC.
    const amt = payDiscountMode === 'percent' ? Number((rem * raw / 100).toFixed(2)) : raw
    setPayDiscountBusy(true)
    try {
      const res = await window.api.billing.applyBillDiscount(generatedBillId, amt)
      if (!res?.success) { toast.error(res?.error || 'Discount failed'); return }
      setPayDiscount(''); setPayDiscountMode('fixed')
      await refreshBillPayments(generatedBillId)
      toast.success(`Discount ${fmtPrice(amt, currency)} applied — new total ${fmtPrice(res.grand_total, currency)}`)
    } catch (e) { toast.error(e.message) }
    finally { setPayDiscountBusy(false) }
  }

  const handleRegenerateBill = async (pin) => {
    if (!generatedBillId) return
    setRegenBusy(true)
    let cancelRes
    try {
      cancelRes = await window.api.billing.cancelBill(generatedBillId, { pin, regenerate: true, reason: 'regenerate bill' })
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
    billIdemKeyRef.current = null // voided — the next bill is a new attempt

    // Re-anchor IMMEDIATELY: create the replacement order with the live cart
    // before clearing generatedBillId/currentOrderId. Without this the 150ms
    // debounced sync races a fast Generate click — _findOrCreateOrder mints a
    // second open order while the sync's create lands a third.
    const oldKey = selectedTable ? orderCartKey(selectedTable.id, currentOrderId) : quickOrderKey(quickBill, currentOrderId)
    const items = localCart.map(item => ({
      menu_item_id: item.menu_item_id,
      name: item.item_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }))
    const createRes = items.length ? await window.api.orders.create({
      table_id: selectedTable?.id || null,
      user_id: user?.id,
      items,
      order_type: quickBill || 'dine_in',
      customer_name: customerForm.customer_name || null,
      customer_phone: customerForm.customer_phone || null,
      delivery_address: customerForm.delivery_address || null,
    }) : null
    if (createRes?.success) {
      const toKey = selectedTable ? orderCartKey(selectedTable.id, createRes.orderId) : quickOrderKey(quickBill, createRes.orderId)
      rekeyCart(oldKey, toKey)
    }
    setCurrentOrderId(createRes?.orderId || null)
    setGeneratedBillId(null)
    setGeneratedBillNumber(null)
    await loadTables()
    toast.success(t('pos.prevBillVoided'))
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
        inventory_item_id: menuItem?.inventory_item_id ?? null,
        peg_size_ml: menuItem?.peg_size_ml ?? null,
      }
    })

    try {
      const res = await window.api.orders.create({
        table_id: tableCtx?.id || null,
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
        toast.error(holdRes.error || t('pos.couldNotHold'))
        return
      }

      // Clear cart
      setLocalCart([])
      delete cartsByTable.current[cartKey]
      delete sentQtyByCart.current[cartKey]

      toast.success(t('pos.orderHeldSuccess'))
      navigate('/tables')
    } catch (e) {
      toast.error(t('pos.holdOrderFailed') + e.message)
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

    // Add items to cart
    const cartItems = full.items.map(item => ({
      menu_item_id: item.menu_item_id,
      item_name: item.item_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }))

    // Save to cartsByTable using the context key directly (not state)
    const resumeKey = table ? table.id : heldQuickType
    if (resumeKey) {
      cartsByTable.current[resumeKey] = cartItems
    }

    const sameContext = table
      ? selectedTable?.id === table.id
      : heldQuickType && quickBill === heldQuickType

    if (sameContext) {
      // Already on this context — push items straight into the live cart
      setLocalCart(cartItems)
      if (heldQuickType) {
        setCustomerForm({
          customer_id: full.customer_id || null,
          customer_name: full.customer_name || '',
          customer_phone: full.customer_phone || '',
          delivery_address: full.delivery_address || '',
          group_id: null,
          group_name: null,
        })
      }
    } else if (table) {
      navigate(`/pos/table/${table.id}`)
    } else if (heldQuickType) {
      // Stash the customer form — hydration applies it after the (empty)
      // active-order lookup since held orders are not "active".
      _resumeCustomerForm[heldQuickType] = {
        customer_id: full.customer_id || null,
        customer_name: full.customer_name || '',
        customer_phone: full.customer_phone || '',
        delivery_address: full.delivery_address || '',
        group_id: null,
        group_name: null,
      }
      navigate(`/pos/quick/${heldQuickType}`)
    }

    setShowHeldModal(false)
    toast.success(`${t('pos.resumedOrderFor')}${full.table_number || (heldQuickType === 'delivery' ? 'Delivery' : 'Takeaway')}`)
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
          group_id: customerForm.group_id ?? null,
        })
        if (created?.success) customerId = created.id
      } catch { /* non-fatal — order still saves free-text fields */ }
    } else if (customerId) {
      // Group may have been changed in the modal — customers.update writes
      // every column, so merge onto the fetched record to avoid blanks.
      try {
        const cur = await window.api.customers.getById(customerId)
        if (cur && (cur.group_id ?? null) !== (customerForm.group_id ?? null)) {
          await window.api.customers.update(customerId, { ...cur, group_id: customerForm.group_id ?? null })
        }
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
        toast.error(res?.error || t('pos.failedSaveCustomer'))
        return
      }
    }
    setCustomerForm(f => ({ ...f, customer_id: customerId }))
    // If no order exists yet, customerForm rides along on orders:create
    setShowCustomerModal(false)
    toast.success(t('pos.customerDetailsSaved'))
  }

  const hasContext = !!(selectedTable || quickBill)
  const contextMissing = !loading && !hasContext

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Compact POS header */}
      <div className="bg-white border-b border-gray-200 px-4 h-12 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/tables')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-[12px] font-bold hover:bg-amber-100 hover:border-amber-300 transition-colors shadow-sm"
          >
            <ArrowLeft size={14} strokeWidth={2.5} />
            Tables
          </button>
          <div>
            <div className="text-[15px] font-bold text-gray-900 leading-none flex items-center gap-1.5">
              {selectedTable
                ? tableLabel
                : quickBill === 'delivery' ? 'Delivery' : quickBill === 'takeaway' ? 'Takeaway' : 'POS'}
              {Number(liveTableRow?.ledger) === 1 && (
                <span className="w-2 h-2 rounded-full bg-violet-500 inline-block" title="" />
              )}
              {secondBill && (
                <span className="text-[10px] font-extrabold text-white bg-violet-600 rounded px-1.5 py-0.5 tracking-wide">
                  2ND BILL — SEPARATE
                </span>
              )}
              {mergedMembers.length > 0 && (
                <span className="text-[10px] font-extrabold text-white bg-teal-700 rounded px-1.5 py-0.5 tracking-wide">
                  MERGED · ONE BILL
                </span>
              )}
            </div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              {selectedTable
                ? `${selectedTable.floor_name} · ${selectedTable.capacity} ${t('tables.seats')}`
                : quickBill
                  ? (customerForm.customer_name
                      ? `${customerForm.customer_name}${customerForm.customer_phone ? ' · ' + customerForm.customer_phone : ''}`
                      : 'Quick bill')
                  : 'HotelBarDost Bar & Restaurant'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Rush-flow table switcher — F3 swaps bill context without
              leaving POS (ported from prince-bar). */}
          <button
            onClick={() => setCtxSwitcherOpen(o => !o)}
            title="Switch table — pick any table, bill follows instantly"
            className={`flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded-lg font-bold whitespace-nowrap border transition-colors ${ctxSwitcherOpen ? 'bg-amber-200 text-amber-900 border-amber-400' : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100 hover:border-amber-300'}`}
          >
            <Grid3X3 size={13} strokeWidth={2.5} />
            Tables
            <kbd className="text-[9px] font-black bg-white/70 text-amber-700 border border-amber-200 rounded px-1 leading-4">F3</kbd>
          </button>
          {liveTableRow?.waiter_name && (
            <div className="text-[11px] text-blue-800 bg-blue-100 border border-blue-200 px-2.5 py-1.5 rounded-lg font-bold whitespace-nowrap">
              {liveTableRow.waiter_name}
            </div>
          )}
          {selectedTable?.order_created_at && (
            <div className="text-[11px] text-amber-800 bg-amber-100 border border-amber-200 px-2.5 py-1.5 rounded-lg font-bold whitespace-nowrap">
              {formatDistanceToNow(parseISO(selectedTable.order_created_at), { addSuffix: true })}
            </div>
          )}
          {/* Shift — End of Day holds the whole cash ritual (float → drawer → settle) */}
          {shiftsOn && (
          <button
            onClick={() => navigate('/reports', { state: { report: 'eod' } })}
            title={currentShift ? `End of Day — settle cash (shift started ${String(currentShift.opening_time || '').slice(11, 16)})` : 'End of Day — start a shift'}
            className={`flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded-lg font-bold whitespace-nowrap border transition-colors ${currentShift ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100' : 'bg-gray-50 border-gray-200 text-gray-500 hover:border-amber-300 hover:text-amber-700'}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${currentShift ? 'bg-emerald-500' : 'bg-gray-400'}`} />
            {currentShift ? 'Shift' : 'Open Shift'}
          </button>
          )}
          <button
            onClick={() => setShowShortcuts(v => !v)}
            title="Keyboard shortcuts (F1)"
            className="text-[11px] text-gray-500 bg-gray-50 border border-gray-200 px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap hover:border-amber-300 hover:text-amber-700 transition-colors"
          >
            F1 Help
          </button>
          <div className="text-[11px] text-gray-500 bg-gray-50 border border-gray-200 px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap">
            {t('pos.staff')}: {user?.name}
          </div>
        </div>
      </div>

      {/* Main content — menu + cart */}
      <div className="flex-1 flex overflow-hidden">
        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
          </div>
        ) : contextMissing ? (
          <div className="flex-1 flex items-center justify-center">
            <EmptyState
              icon={Grid3X3}
              title="Table not found"
              description="This table may have been removed. Pick another table to start an order."
              action={() => navigate('/tables')}
              actionLabel="Back to Tables"
              actionIcon={ArrowLeft}
            />
          </div>
        ) : (
          <>
            {/* MENU COLUMN */}
            <div className="flex-1 flex flex-col overflow-hidden bg-gray-50 min-w-[300px]">
              <MenuBrowser
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder={searchPlaceholder}
                searchInputRef={searchInputRef}
                scannerActive={scannerActive}
                categories={categories}
                activeCat={activeCat}
                onCategoryChange={setActiveCat}
                categoryCounts={categoryCounts}
                allMenuItems={allMenuItems}
                isLiquorCategoryActive={isLiquorCategoryActive}
                activeLiquorFamily={activeLiquorFamily}
                onLiquorFamilyChange={setActiveLiquorFamily}
                liquorFamilyCounts={liquorFamilyCounts}
                displayedItems={displayedItems}
                brandGroups={brandGroups}
                searchGroups={searchGroups}
                searchRows={searchRows}
                expandedGroup={expandedGroup}
                onToggleExpand={toggleExpand}
                sizePickStyle={sizePickStyle}
                onSizePickStyle={pickSizeStyle}
                hotBrandKeys={hotBrandKeys}
                onOpenVariation={setVariationModal}
                localCart={localCart}
                preparableMap={preparableMap}
                highlightedIdx={highlightedIdx}
                pulsedItem={pulsedItem}
                onAddToCart={handleAddToCart}
                onItemRightClick={handleItemRightClick}
                onBrandRightClick={(g, single, x, y) => setTileMenu({ item: single, group: g, x, y })}
                currency={currency}
                navigate={navigate}
                t={t}
              />
            </div>

            {/* CART COLUMN — ~50% width (clamp 520–680px), no resize.
                Gray-50 tint separates the bill workspace from the white menu. */}
            <div style={{ width: CART_WIDTH, minWidth: CART_WIDTH, maxWidth: CART_WIDTH }} className="relative flex flex-col min-h-0 overflow-hidden bg-gray-50 border-l-2 border-gray-300">
              {/* Multi-bill strip — one chip per live order/bill on this table.
                  Switching is instant: each bill keeps its own cart slot. */}
              {selectedTable && (tableOrdersList.length > 0 || secondBill) && (
                <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="flex items-center gap-1.5 px-3 pt-2 pb-1 overflow-x-auto flex-shrink-0">
                  {tableOrdersList.map((o, i) => {
                    const isCurrent = o.order_id === currentOrderId
                    const amount = o.bill_id ? o.grand_total : o.order_total
                    const st = o.order_status === 'billed'
                      ? (o.payment_state === 'paid' ? ['PAID', 'text-emerald-600'] : o.payment_state === 'partially_paid' ? ['PART', 'text-amber-600'] : ['UNPAID', 'text-red-600'])
                      : o.order_status === 'held' ? ['HELD', 'text-indigo-600'] : ['OPEN', 'text-blue-600']
                    return (
                      <button
                        key={o.order_id}
                        onClick={() => { if (!isCurrent) openTableOrder(o) }}
                        className={`flex items-center gap-1.5 rounded-lg border-2 px-2 py-1 text-left flex-shrink-0 transition-colors ${
                          isCurrent ? 'border-amber-500 bg-amber-50' : 'border-gray-200 bg-white hover:border-amber-300'
                        }`}
                        title={o.customer_name || undefined}
                      >
                        <span className="text-[11px] font-extrabold text-gray-900 whitespace-nowrap">{o.bill_number || `Bill ${i + 1}`}</span>
                        {Number(amount) > 0 && <span className="text-[11px] font-bold text-gray-500 tabular-nums">{fmtPrice(amount, currency)}</span>}
                        <span className={`text-[9px] font-black tracking-wide ${st[1]}`}>{st[0]}</span>
                      </button>
                    )
                  })}
                  <button
                    onClick={startNewOrder}
                    className="flex items-center gap-1 rounded-lg border-2 border-dashed border-gray-300 px-2 py-1 text-[11px] font-extrabold text-gray-500 hover:border-amber-400 hover:text-amber-700 hover:bg-amber-50 flex-shrink-0 transition-colors"
                    title="Start another bill on this table"
                  >
                    <Plus className="w-3 h-3" /> Bill
                  </button>
                </div>
              )}
              {/* Multi-bill strip — counter edition: parallel takeaway/delivery
                  bills. Same chip mechanics as tables, 'Q<type>#<orderId>' slots. */}
              {quickBill && (quickOrdersList.length > 0 || secondBill) && (
                <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="flex items-center gap-1.5 px-3 pt-2 pb-1 overflow-x-auto flex-shrink-0">
                  {quickOrdersList.map((o, i) => {
                    const isCurrent = o.order_id === currentOrderId
                    const amount = o.bill_id ? o.grand_total : o.order_total
                    const st = o.order_status === 'billed'
                      ? (o.payment_state === 'paid' ? ['PAID', 'text-emerald-600'] : o.payment_state === 'partially_paid' ? ['PART', 'text-amber-600'] : ['UNPAID', 'text-red-600'])
                      : o.order_status === 'held' ? ['HELD', 'text-indigo-600'] : ['OPEN', 'text-blue-600']
                    return (
                      <button
                        key={o.order_id}
                        onClick={() => { if (!isCurrent) openQuickOrder(o) }}
                        className={`flex items-center gap-1.5 rounded-lg border-2 px-2 py-1 text-left flex-shrink-0 transition-colors ${
                          isCurrent ? 'border-amber-500 bg-amber-50' : 'border-gray-200 bg-white hover:border-amber-300'
                        }`}
                        title={o.customer_name || undefined}
                      >
                        <span className="text-[11px] font-extrabold text-gray-900 whitespace-nowrap">{o.bill_number || `Bill ${i + 1}`}</span>
                        {Number(amount) > 0 && <span className="text-[11px] font-bold text-gray-500 tabular-nums">{fmtPrice(amount, currency)}</span>}
                        <span className={`text-[9px] font-black tracking-wide ${st[1]}`}>{st[0]}</span>
                      </button>
                    )
                  })}
                  <button
                    onClick={startNewQuickOrder}
                    className="flex items-center gap-1 rounded-lg border-2 border-dashed border-gray-300 px-2 py-1 text-[11px] font-extrabold text-gray-500 hover:border-amber-400 hover:text-amber-700 hover:bg-amber-50 flex-shrink-0 transition-colors"
                    title="Start another counter bill"
                  >
                    <Plus className="w-3 h-3" /> Bill
                  </button>
                </div>
              )}
              {/* Slide-down table switcher — absolute overlay inside the
                  cart column, never reflows the bill. */}
              <ContextSwitcher
                open={ctxSwitcherOpen}
                onClose={() => setCtxSwitcherOpen(false)}
                tables={tables}
                selectedTable={selectedTable}
                activeCartTables={activeCartTables}
                onSwitch={navigate}
              />
              {deadOrder && (
                <div className="mb-2 rounded-xl border-2 border-rose-300 bg-rose-50 px-3 py-2.5 flex-shrink-0">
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
              <CartPanel
                hasContext={hasContext}
                selectedTable={selectedTable}
                tableLabel={tableLabel}
                quickBill={quickBill}
                customerForm={customerForm}
                onOpenCustomerModal={() => setShowCustomerModal(true)}
                localCart={localCart}
                flashLine={lastAdded}
                liquorKeys={liquorLineKeys}
                sentMap={sentQtyByCart.current[cartKey] || {}}
                onUpdateQty={handleUpdateQty}
                confirmRemoveId={confirmRemoveId}
                editingRateIdx={editingRateIdx}
                editingRateValue={editingRateValue}
                onRateEditStart={(idx, val) => { setEditingQtyIdx(null); setEditingQtyValue(''); setEditingRateIdx(idx); setEditingRateValue(val) }}
                onRateEditChange={setEditingRateValue}
                onRateEditCommit={commitRateEdit}
                onRateEditCancel={() => { setEditingRateIdx(null); setEditingRateValue('') }}
                editingQtyIdx={editingQtyIdx}
                editingQtyValue={editingQtyValue}
                onQtyEditStart={(idx, val) => { setEditingRateIdx(null); setEditingRateValue(''); setEditingQtyIdx(idx); setEditingQtyValue(val) }}
                onQtyEditChange={setEditingQtyValue}
                onQtyEditCommit={commitQtyEdit}
                onQtyEditCancel={() => { setEditingQtyIdx(null); setEditingQtyValue('') }}
                onAddCustom={handleAddCustomLine}
                editingNameIdx={editingNameIdx}
                editingNameValue={editingNameValue}
                onNameEditStart={(idx, val) => { setEditingRateIdx(null); setEditingRateValue(''); setEditingQtyIdx(null); setEditingQtyValue(''); setEditingNameIdx(idx); setEditingNameValue(val) }}
                onNameEditChange={setEditingNameValue}
                onNameEditCommit={commitNameEdit}
                onNameEditCancel={() => { setEditingNameIdx(null); setEditingNameValue('') }}
                onLineContextMenu={(item, idx, x, y) => setCartLineMenu({ item, idx, x, y })}
                discountType={discountType}
                discountValue={discountValue}
                onDiscountTypeChange={(v) => { setDiscountType(v); setDiscountValue('') }}
                onDiscountValueChange={setDiscountValue}
                subtotal={subtotal}
                foodSubtotal={foodSubtotal}
                liquorSubtotal={liquorSubtotal}
                discountAmount={discountAmount}
                foodTax={foodTax}
                liquorTax={liquorTax}
                foodGst={foodGst}
                liquorGst={liquorGst}
                grandTotal={grandTotal}
                generatedBillId={generatedBillId}
                tableKhataInfo={tableKhataInfo}
                paymentMethod={paymentMethod}
                onPaymentMethodChange={handlePaymentMethodChange}
                lodgingLinked={lodgingLinked}
                khataCustomerName={khataCustomerName}
                khataCustResults={khataCustResults}
                khataCustomerId={khataCustomerId}
                onKhataSearch={searchKhataCustomers}
                onKhataSelect={selectKhataCustomer}
                onKhataCreate={createKhataCustomer}
                hasLiquorInCart={hasLiquorInCart}
                bartenders={bartenders}
                selectedBartender={selectedBartender}
                onBartenderChange={setSelectedBartender}
                unsentCount={unsentCount}
                onSendToKitchenBar={handleSendToKitchenBar}
                onSaveBill={handleSaveBill}
                onShowHeldOrders={loadHeldOrders}
                onGenerateBill={handleGenerateBill}
                onQuickPay={handleQuickPay}
                onRegenerateBill={() => setConfirmRegenerateBill(true)}
                onOpenPayModal={(mode) => {
                  if (mode === 'split') { openPayModal(null, null, mode); return }
                  // Fast lane for tables too — cash/card settle in one tap;
                  // upi/khata/room/partial fall through to the modal inside.
                  settleBillDirect()
                }}
                onOpenPayModalManual={() => openPayModal()}
                onOpenEBill={() => generatedBillId && setEBillId(generatedBillId)}
                onViewBill={openBillPreview}
                billPayments={billPayments}
                partialTender={partialTender}
                onPartialTenderChange={setPartialTender}
                partialAmount={payAmount}
                onPartialAmountChange={setPayAmount}
                onRecordPartial={handleRecordPartial}
                billRemaining={billPayments ? billPayments.remaining : grandTotal}
                currency={currency}
                t={t}
              />
            </div>
          </>
        )}
      </div>

      {/* Payment modal — partial/split aware. Amount defaults to the
          remaining balance and is directly editable; each Record creates one
          payments row. Bill completes only when total paid covers the total. */}
      <Modal
        isOpen={showPayModal} onClose={() => setShowPayModal(false)}
        title={generatedBillNumber ? `Record Payment — ${generatedBillNumber}` : 'Record Payment'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowPayModal(false)}>
              {billPayments && billPayments.paid_amount > 0 ? 'Close' : t('common.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (splitKhataMode) return handleCompletePayment('khata')
                if (payModalMode === 'split') return handleConfirmSplits()
                return handleCompletePayment()
              }}
              disabled={processingSplits || (!splitKhataMode && (() => {
                const rem = billPayments ? billPayments.remaining : grandTotal
                if (payModalMode === 'split') {
                  const sum = splits.reduce((a, r) => a + (Number(r.amount) || 0), 0)
                  return sum <= 0 || sum > rem + 0.001
                }
                return paymentMethod !== 'khata' && (!Number.isFinite(Number(payAmount)) || Number(payAmount) <= 0 || Number(payAmount) > rem + 0.001)
              })())}
            >
              {processingSplits ? 'Recording…' : (() => {
                const rem = billPayments ? billPayments.remaining : grandTotal
                if (splitKhataMode || (payModalMode === 'single' && paymentMethod === 'khata')) return 'Move to Khata'
                if (payModalMode === 'split') {
                  const sum = splits.reduce((a, r) => a + (Number(r.amount) || 0), 0)
                  return sum >= rem - 0.001
                    ? `Complete Payment ${fmtPrice(sum, currency)}`
                    : `Record ${fmtPrice(sum, currency)} — ${fmtPrice(rem - sum, currency)} left`
                }
                if (paymentMethod === 'upi') return 'Confirm UPI Payment Received'
                const amt = Number(payAmount) || 0
                return amt >= rem - 0.001
                  ? `Complete Payment ${fmtPrice(amt, currency)}`
                  : `Record ${fmtPrice(amt, currency)} — ${fmtPrice(rem - amt, currency)} left`
              })()}
            </Button>
          </>
        }
      >
        <div className="py-2">
          {/* Bill summary — total / paid / remaining */}
          <div className="bg-gray-50 rounded-xl p-3.5 text-sm space-y-1.5">
            <div className="flex justify-between">
              <span className="text-gray-500">Bill Total</span>
              <span className="font-bold text-gray-900">{fmtPrice(billPayments?.grand_total ?? grandTotal, currency)}</span>
            </div>
            {billPayments && billPayments.paid_amount > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-500">Paid</span>
                <span className="font-semibold text-emerald-600">{fmtPrice(billPayments.paid_amount, currency)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 border-t border-gray-200">
              <span className="font-semibold text-gray-700">Remaining</span>
              <span className="font-extrabold text-amber-600 text-base">
                {fmtPrice(billPayments ? billPayments.remaining : grandTotal, currency)}
              </span>
            </div>
            {/* Live settle preview — remaining after a pending (un-applied)
                discount and/or the typed payment amount. */}
            {(() => {
              const rem = billPayments ? billPayments.remaining : grandTotal
              const dRaw = Number(payDiscount) || 0
              const dAmt = dRaw > 0
                ? (payDiscountMode === 'percent' ? rem * dRaw / 100 : dRaw)
                : 0
              const pAmt = payModalMode === 'single' && paymentMethod !== 'khata'
                ? (Number(payAmount) || 0)
                : 0
              if (!(dAmt > 0 || pAmt > 0)) return null
              const after = rem - Math.min(dAmt, rem) - pAmt
              return (
                <div className="flex justify-between text-[11px] font-extrabold">
                  <span className="text-gray-500">After {dAmt > 0 ? 'discount + ' : ''}this payment</span>
                  <span className="text-emerald-600">
                    {after > 0.001 ? `→ ${fmtPrice(after, currency)} left` : '→ fully covered'}
                  </span>
                </div>
              )
            })()}
          </div>

          {/* Single mode — one method + one amount. Typing less than the
              remaining records a partial; khata is a whole-bill method chip. */}
          {payModalMode === 'single' ? (
            <div className="mt-3">
              {/* Amount first — reads top-down: total → amount → method → confirm.
                  Hidden for khata (whole-bill credit). */}
              {paymentMethod !== 'khata' && (
                <div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-lg font-extrabold text-gray-400 select-none">₹</span>
                    <input
                      type="number" min="0" step="0.01"
                      value={payAmount}
                      onChange={e => setPayAmount(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleCompletePayment() } }}
                      className="w-full pl-7 pr-3 py-2.5 text-lg font-bold text-gray-900 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 text-center no-spin"
                      autoFocus
                    />
                  </div>
                  {/* Quick amounts — one-tap fills; only fills the input. */}
                  {(() => {
                    const rem = billPayments ? billPayments.remaining : grandTotal
                    const chips = [
                      { label: 'Exact', val: rem },
                      ...[100, 200, 500, 1000, 2000].filter(v => v < rem - 0.001).map(v => ({ label: `+${fmtPrice(v, currency)}`, val: v })),
                    ]
                    return chips.length > 1 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {chips.map(c => (
                          <button
                            key={c.label}
                            type="button"
                            onClick={() => setPayAmount(String(Number(c.val.toFixed(2))))}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border transition-colors ${
                              Number(payAmount) === c.val
                                ? 'bg-amber-500 text-white border-amber-500'
                                : 'bg-white text-gray-600 border-gray-200 hover:bg-amber-50 hover:border-amber-300'
                            }`}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                    )
                  })()}
                </div>
              )}
              <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5 mt-3">{t('pos.paymentVia')}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {[
                  { id: 'cash', label: 'Cash', sel: 'bg-emerald-500 text-white border-emerald-500', un: 'bg-emerald-50/70 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
                  { id: 'upi', label: 'UPI', sel: 'bg-indigo-500 text-white border-indigo-500', un: 'bg-indigo-50/70 text-indigo-700 border-indigo-200 hover:bg-indigo-100' },
                  { id: 'card', label: 'Card', sel: 'bg-sky-500 text-white border-sky-500', un: 'bg-sky-50/70 text-sky-700 border-sky-200 hover:bg-sky-100' },
                  { id: 'khata', label: 'Khata', sel: 'bg-amber-500 text-white border-amber-500', un: 'bg-amber-50/70 text-amber-700 border-amber-200 hover:bg-amber-100' },
                  { id: 'room', label: 'Room', sel: 'bg-violet-500 text-white border-violet-500', un: 'bg-violet-50/70 text-violet-700 border-violet-200 hover:bg-violet-100' },
                ].filter(m => m.id !== 'room' || lodgingLinked).map(m => (
                  <button
                    key={m.id}
                    onClick={() => { setPaymentMethod(m.id); paymentMethodRef.current = m.id }}
                    className={`py-1.5 rounded-lg text-[11px] font-extrabold uppercase border-2 transition-colors ${paymentMethod === m.id ? m.sel : m.un}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {paymentMethod === 'upi' && (
                <SplitUpiQr billId={generatedBillId} amount={payAmount} currency={currency} />
              )}
              {paymentMethod === 'khata' && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-center">
                  <div className="text-[12px] font-bold text-amber-800">Khata — whole remaining on credit</div>
                  <div className="text-xl font-extrabold text-gray-900 mt-0.5">{fmtPrice(billPayments ? billPayments.remaining : grandTotal, currency)}</div>
                </div>
              )}
              {paymentMethod !== 'khata' && (
                <button
                  type="button"
                  onClick={() => {
                    const rem = billPayments ? billPayments.remaining : grandTotal
                    const amt = Number(payAmount) > 0 ? String(payAmount) : String(Number(rem.toFixed(2)))
                    setSplits([{ method: ['cash', 'upi', 'card'].includes(paymentMethod) ? paymentMethod : 'cash', amount: amt }])
                    setPayModalMode('split')
                  }}
                  className="mt-2 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 underline underline-offset-2"
                >
                  Split across methods →
                </button>
              )}
            </div>
          ) : !splitKhataMode ? (
            /* Split editor — each row is one payment: method + amount. Rows are
               recorded in order on confirm; the bill closes when the splits
               cover the remaining balance. */
            <div className="mt-3">
              <div className="flex items-center justify-between mb-1.5">
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Split Payment</div>
                <button
                  onClick={addSplitRow}
                  disabled={splits.length >= 4}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 disabled:text-gray-300"
                >
                  + Add split
                </button>
              </div>
              {splits.map((row, i) => (
                <div key={i} className="mb-1.5">
                  <div className="flex items-center gap-1.5">
                    <div className="flex gap-1">
                      {[
                        { id: 'cash', label: 'Cash', on: 'bg-emerald-500 text-white border-emerald-500', off: 'bg-emerald-50/70 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
                        { id: 'upi', label: 'UPI', on: 'bg-indigo-500 text-white border-indigo-500', off: 'bg-indigo-50/70 text-indigo-700 border-indigo-200 hover:bg-indigo-100' },
                        { id: 'card', label: 'Card', on: 'bg-sky-500 text-white border-sky-500', off: 'bg-sky-50/70 text-sky-700 border-sky-200 hover:bg-sky-100' },
                      ].map(m => (
                        <button
                          key={m.id}
                          onClick={() => updateSplit(i, 'method', m.id)}
                          className={`px-2 py-1.5 rounded-lg text-[11px] font-extrabold uppercase border ${row.method === m.id ? m.on : m.off}`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="number" min="0" step="0.01"
                      value={row.amount}
                      onChange={e => updateSplit(i, 'amount', e.target.value)}
                      placeholder="0.00"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-sm font-bold text-gray-900 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-right no-spin"
                    />
                    {splits.length > 1 && (
                      <button onClick={() => removeSplit(i)} className="w-6 h-6 shrink-0 rounded-md text-gray-400 hover:text-red-500 hover:bg-red-50 font-bold">×</button>
                    )}
                  </div>
                  {row.method === 'upi' && <SplitUpiQr billId={generatedBillId} amount={row.amount} currency={currency} />}
                </div>
              ))}
              {/* Allocation bar — live sum vs remaining */}
              {(() => {
                const rem = billPayments ? billPayments.remaining : grandTotal
                const sum = splits.reduce((a, r) => a + (Number(r.amount) || 0), 0)
                const left = rem - sum
                const over = left < -0.001
                return (
                  <div className={`mt-1 rounded-lg px-3 py-2 text-[12px] font-bold text-center ${
                    sum <= 0 ? 'bg-gray-50 text-gray-500'
                    : over ? 'bg-red-50 text-red-700 border border-red-200'
                    : left > 0.001 ? 'bg-amber-50 text-amber-800 border border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}>
                    {sum <= 0 ? 'Enter split amounts'
                      : over ? `Over by ${fmtPrice(-left, currency)} — max ${fmtPrice(rem, currency)}`
                      : left > 0.001 ? `${fmtPrice(sum, currency)} allocated — ${fmtPrice(left, currency)} will remain`
                      : `${fmtPrice(sum, currency)} — fully covers the bill`}
                  </div>
                )
              })()}
              <div className="mt-2 flex items-center justify-between">
                <button
                  onClick={switchToSingleMode}
                  className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 underline underline-offset-2"
                >
                  ← Single payment
                </button>
                <button
                  onClick={() => setSplitKhataMode(true)}
                  className="text-[11px] font-semibold text-amber-700 hover:text-amber-900 underline underline-offset-2"
                >
                  Move whole bill to Khata instead
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-center">
              <div className="text-[12px] font-bold text-amber-800">Khata — whole bill on credit</div>
              <div className="text-2xl font-extrabold text-gray-900 mt-0.5">{fmtPrice(billPayments ? billPayments.remaining : grandTotal, currency)}</div>
              <div className="text-[11px] text-amber-700 mt-1">Khata can't be split — it always covers the full remaining balance.</div>
              <button
                onClick={() => setSplitKhataMode(false)}
                className="mt-2 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 underline underline-offset-2"
              >
                ← Back to split payment
              </button>
            </div>
          )}

          {/* Bill verify — persisted items; names stay visible in the strip
              so the cashier eyeballs what they're collecting, expand for full. */}
          {generatedBillId && payVerifyItems.length > 0 && (
            <div className="mt-3 rounded-xl border border-gray-200 overflow-hidden">
              <button type="button" onClick={() => setShowBillVerify(v => !v)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-gray-100 text-[12px] font-bold text-gray-700">
                <span className="min-w-0 truncate">Verify bill ({payVerifyItems.length}) — {payVerifyItems.map(it => `${it.item_name} ×${it.quantity}`).join(', ')}</span>
                <span className="shrink-0 text-gray-400">{showBillVerify ? '▲' : '▼'}</span>
              </button>
              {showBillVerify && (
                <div className="max-h-44 overflow-y-auto">
                  {payVerifyItems.map((it, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-2 px-3 py-1.5 border-t border-gray-100 text-[13px]">
                      <span className="min-w-0 truncate font-semibold text-gray-800">{it.item_name} <span className="text-gray-400 font-normal">×{it.quantity}</span></span>
                      <span className="shrink-0 text-gray-400 text-[11px]">@{fmtPrice(it.unit_price, currency)}</span>
                      <span className="shrink-0 font-extrabold text-gray-900">{fmtPrice(it.quantity * it.unit_price, currency)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between px-3 py-2 border-t-2 border-gray-200 bg-gray-50 text-[13px] font-extrabold text-gray-900">
                    <span>Bill total</span>
                    <span>{fmtPrice(billPayments?.grand_total ?? grandTotal, currency)}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Pay-time discount — fixed ₹ off the bill total, no PIN. Applies
              to the persisted bill (partially paid OK); remaining re-derives
              from the lowered grand_total. */}
          {generatedBillId && (billPayments ? billPayments.remaining : grandTotal) > 0.001 && (
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider shrink-0">Discount</span>
              {/* ₹ / % — % converts to a fixed ₹ amount on Apply (same IPC). */}
              <div className="flex rounded-lg border border-gray-300 overflow-hidden shrink-0">
                {['fixed', 'percent'].map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPayDiscountMode(m)}
                    className={`px-2 py-1.5 text-[11px] font-extrabold transition-colors ${payDiscountMode === m ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                  >
                    {m === 'fixed' ? '₹' : '%'}
                  </button>
                ))}
              </div>
              <input
                type="number" min="0" step="0.01"
                value={payDiscount}
                onChange={e => setPayDiscount(e.target.value)}
                placeholder={payDiscountMode === 'percent' ? '%' : '0.00'}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-sm font-bold text-gray-900 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-right no-spin"
              />
              {/* Live — what remaining becomes if this discount is applied. */}
              {(() => {
                const rem = billPayments ? billPayments.remaining : grandTotal
                const dRaw = Number(payDiscount) || 0
                if (!(dRaw > 0)) return null
                const dAmt = payDiscountMode === 'percent' ? rem * dRaw / 100 : dRaw
                return (
                  <span className="shrink-0 text-[11px] font-extrabold text-emerald-600">
                    −{fmtPrice(dAmt, currency)} → {fmtPrice(Math.max(0, rem - dAmt), currency)}
                  </span>
                )
              })()}
              <button
                type="button"
                disabled={payDiscountBusy || !(Number(payDiscount) > 0)}
                onClick={handleApplyPayDiscount}
                className="px-3 py-1.5 rounded-lg text-[11px] font-extrabold uppercase bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {payDiscountBusy ? 'Applying…' : 'Apply'}
              </button>
            </div>
          )}

          {/* Payments received — the ledger so far */}
          {billPayments && billPayments.payments.length > 0 && (
            <div className="mt-3">
              <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1.5">Payments Received</div>
              <div className="rounded-lg border border-gray-200 divide-y divide-gray-100 text-xs">
                {billPayments.payments.filter(p => p.status === 'completed').map(p => (
                  <div key={p.id} className="flex justify-between px-3 py-1.5">
                    <span className="text-gray-600 uppercase font-semibold">{p.method}</span>
                    <span className="font-bold text-gray-900">{fmtPrice(p.amount, currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Charge-to-room — posts the bill to a lodging folio (method='room'
          settles only after lodging:postPosCharge confirms). */}
      <RoomChargeModal
        isOpen={roomChargeOpen}
        onClose={() => setRoomChargeOpen(false)}
        billId={generatedBillId}
        amount={billPayments ? billPayments.remaining : grandTotal}
        currency={currency}
        onCharged={async (res) => { setRoomChargeOpen(false); await handleBillFullyPaid(res, 'room') }}
      />

      {/* Customer details modal (quick bill + khata) */}
      <CustomerModal
        isOpen={showCustomerModal}
        onClose={() => setShowCustomerModal(false)}
        quickBill={quickBill}
        paymentMethod={paymentMethod}
        customerForm={customerForm}
        onFormChange={setCustomerForm}
        customerSearch={customerSearch}
        customerResults={customerResults}
        onSearchCustomers={searchCustomers}
        onSelectCustomer={selectCustomer}
        customerHistory={customerHistory}
        historyLoading={historyLoading}
        onSave={saveCustomer}
        customerGroups={customerGroups}
        currency={currency}
        t={t}
      />

      {/* Brand variation modal — pick size, shows counter stock left */}
      <LiquorVariationModal
        variationModal={variationModal}
        onClose={() => setVariationModal(null)}
        onItemRightClick={handleItemRightClick}
        localCart={localCart}
        onAddToCart={handleAddToCart}
        onDataChanged={loadMenuData}
        currency={currency}
      />

      {/* Right-click tile → options menu: price override per size + edit pegs (bar) */}
      {tileMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setTileMenu(null)} onWheel={() => setTileMenu(null)} onContextMenu={(e) => { e.preventDefault(); setTileMenu(null) }} />
          <ClampedMenu
            x={tileMenu.x} y={tileMenu.y}
            className="bg-white border border-gray-200 rounded-xl shadow-2xl py-1.5 w-60 max-h-72 overflow-y-auto"
          >
            <div className="px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-gray-400 truncate">
              {tileMenu.food ? tileMenu.food.name : tileMenu.item ? tileMenu.item.name : tileMenu.group.label}
            </div>
            {/* Liquor right-click → TP/NTP sell-order switch (replaces the old
                Change price slot): applies to every linked, non-shell SKU of
                the brand so the whole brand drains one pool. Forward-only
                marker per item — same setPoolPriority as Bar Stock. */}
            {tileMenu.group && !hideNonTp && (() => {
              const g = tileMenu.group
              const invIds = [...new Set(
                [...(g.items || []), ...(g.bottles || [])]
                  .filter(i => i.inventory_item_id && !i.is_parent_brand)
                  .map(i => Number(i.inventory_item_id))
              )]
              if (!invIds.length) return null
              const cur = priorityOfInv(invIds[0])
              const btn = (mode, label, on, off) => (
                <button
                  key={mode}
                  disabled={poolBusy}
                  onClick={() => applyPoolMode(invIds, g.label, mode)}
                  className={`flex-1 px-2 py-1.5 text-[11.5px] font-extrabold transition-colors ${cur === mode ? on : off}`}
                >{label}</button>
              )
              return (
                <div className="px-3 py-2">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 mb-1">
                    Sell stock first
                  </div>
                  <div className="flex rounded-lg border border-gray-300 overflow-hidden">
                    {btn('tp', 'TP', 'bg-indigo-600 text-white', 'text-indigo-700 hover:bg-indigo-50')}
                    {btn('ntp', 'NTP', 'bg-rose-600 text-white border-l border-gray-300', 'text-rose-700 hover:bg-rose-50 border-l border-gray-300')}
                  </div>
                  {/* Per-SKU counts — "6 + 60ml" style; sums across sizes can't
                      express a single open bottle, so each size gets a line. */}
                  {/* Per-SKU stock — CTR/GDN physical + TP/NTP pool so the
                      operator sees both sides before touching a button. */}
                  <div className="mt-1.5 space-y-1 max-h-24 overflow-y-auto">
                    {(g.bottles || []).filter(b => Number(b.id) && !b.items.some(i => i.is_parent_brand)).map(b => {
                      const id = Number(b.id)
                      const p = posPools[id]
                      const sz = Number(b.sizeMl) || Number(p?.bottle_size_ml) || 0
                      return (
                        <SkuStockLine key={id}
                          sizeMl={sz} name={b.name}
                          ctr={Number(b.stock) || 0} gdn={Number(b.store) || 0}
                          tp={Number(p?.tp) || 0} ntp={Number(p?.non_tp) || 0} />
                      )
                    })}
                  </div>
                  {/* Stock actions — Issue moves physical bottles godown→counter;
                      Tag re-counts on-hand qty between pools (no physical move). */}
                  {(() => {
                    const anyGdn = (g.bottles || []).some(b => Number(b.id) && !b.items.some(i => i.is_parent_brand) && (Number(b.store) || 0) > 0)
                    const anyTp = invIds.some(id => {
                      const p = posPools[id]
                      return (Number(p?.physical) || 0) - (Number(p?.non_tp) || 0) > 0
                    })
                    const anyNtp = invIds.some(id => (Number(posPools[id]?.non_tp) || 0) > 0)
                    return (
                      <div className="mt-2 space-y-1">
                        <button
                          disabled={!anyGdn}
                          title={anyGdn ? 'Move sealed bottles godown → counter' : 'No godown stock'}
                          onClick={() => { setTileMenu(null); openStockAct('issue', g) }}
                          className="w-full px-2 py-1.5 text-[11.5px] font-extrabold rounded-lg border border-sky-300 text-sky-700 bg-sky-50 hover:bg-sky-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          ⇣ Issue to counter
                        </button>
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">Tag stock as</div>
                        <div className="flex gap-1">
                          <button
                            disabled={!anyTp}
                            title={anyTp ? 'Re-count TP stock as non-TP' : 'No TP stock to re-tag'}
                            onClick={() => { setTileMenu(null); openStockAct('ntp', g) }}
                            className="flex-1 px-2 py-1.5 text-[11.5px] font-extrabold rounded-lg border border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            NTP
                          </button>
                          <button
                            disabled={!anyNtp}
                            title={anyNtp ? 'Re-count non-TP stock as TP' : 'No non-TP stock to re-tag'}
                            onClick={() => { setTileMenu(null); openStockAct('tp', g) }}
                            className="flex-1 px-2 py-1.5 text-[11.5px] font-extrabold rounded-lg border border-indigo-300 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            TP
                          </button>
                        </div>
                      </div>
                    )
                  })()}
                </div>
              )
            })()}
            {/* Change price — the popup locks to the exact row/chip clicked;
                only a tile-level right-click (no specific item) gets the
                size picker inside the popup. Works on liquor AND food —
                the TP/NTP pool switch above is unrelated. */}
            {(tileMenu.food || tileMenu.item || tileMenu.group) && (
              <button
                onClick={() => {
                  const g = tileMenu.group
                  const specific = tileMenu.food || tileMenu.item
                  const it = specific || g?.items?.[0]
                  if (it) openPriceOverride(it, tileMenu.x, tileMenu.y, specific ? undefined : g)
                  setTileMenu(null)
                }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors"
              >
                ₹ Change price
              </button>
            )}
            {canEditMenu && (
              <button
                onClick={() => {
                  const it = tileMenu.food || tileMenu.item || tileMenu.group?.items?.[0]
                  setTileMenu(null)
                  openQuickEdit(it)
                }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors"
              >
                ⚡ Quick edit
              </button>
            )}
            {tileMenu.group && canEditMenu && (
              <button
                onClick={() => { openAddPeg(tileMenu.group, tileMenu.x, tileMenu.y); setTileMenu(null) }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors border-t border-gray-100"
              >
                ➕ Add peg ml
              </button>
            )}
            {tileMenu.group && canEditMenu && (
              <button
                onClick={() => {
                  setVariationModal({ brandName: tileMenu.group.label, items: tileMenu.group.items, bottles: tileMenu.group.bottles, edit: true })
                  setTileMenu(null)
                }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors"
              >
                ✏️ Edit sizes &amp; pegs
              </button>
            )}
            {/* Sub-brand brands (is_parent_brand shell behind the tile) get a
                straight shot into Bar Stock → pre-linked Add sub-brand form. */}
            {tileMenu.group && canEditMenu && tileMenu.group.items.some(i => i.is_parent_brand) && (
              <button
                onClick={() => {
                  const shellItem = tileMenu.group.items.find(i => i.is_parent_brand)
                  setTileMenu(null)
                  navigate('/bar-stock', { state: { addSubBrandFor: shellItem.inventory_item_id } })
                }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors"
              >
                🧩 Add sub-brand
              </button>
            )}
            {tileMenu.food && (
              <button
                onClick={() => { setTileMenu(null); navigate('/menu') }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors border-t border-gray-100"
              >
                ✏️ Edit in Menu Items
              </button>
            )}
          </ClampedMenu>
        </>
      )}

      {/* Stock action modal — per-SKU qty rows. Issue = physical
          godown→counter; Mark = pool re-tag (no physical move). */}
      {stockAct && (
        <Modal
          isOpen
          size="sm"
          onClose={() => setStockAct(null)}
          title={stockAct.mode === 'issue' ? `Issue to counter — ${stockAct.label}`
               : stockAct.mode === 'ntp' ? `Mark non-TP — ${stockAct.label}`
               : `Mark TP — ${stockAct.label}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setStockAct(null)}>Cancel</Button>
              <Button onClick={applyStockAct} disabled={poolBusy}>
                {poolBusy ? 'Saving…' : 'Apply'}
              </Button>
            </>
          }
        >
          <div className="space-y-2">
            {stockAct.rows.map((r, i) => {
              const avail = stockActAvail(stockAct, r)
              const p = posPools[r.invId]
              const setQty = (v) => setStockAct(s => s ? {
                ...s,
                rows: s.rows.map((x, xi) => xi === i ? { ...x, qty: String(v) } : x),
              } : s)
              return (
              <div key={r.invId} className="border border-gray-100 rounded-lg px-2 py-1.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-bold text-gray-800 truncate">
                      {r.name}{r.sizeMl && !new RegExp(`${r.sizeMl}\\s*ml`, 'i').test(r.name) ? ` · ${r.sizeMl}ml` : ''}
                    </div>
                    {/* Same bucket cells as the popover — issue reads CTR/GDN,
                        tags read TP/NTP, so the operator sees both sides of
                        the move before Apply. */}
                    <div className="flex items-center gap-2.5 mt-0.5">
                      {stockAct.mode === 'issue' ? (
                        <>
                          <StockCell label="CTR" sizeMl={r.sizeMl} qty={r.ctr ?? 0} cls="text-gray-900" />
                          <StockCell label="GDN" sizeMl={r.sizeMl} qty={r.godown} cls="text-gray-700" />
                          <StockCell label="TP" sizeMl={r.sizeMl} qty={Number(p?.tp) || 0} cls="text-indigo-700" />
                          <StockCell label="NTP" sizeMl={r.sizeMl} qty={Number(p?.non_tp) || 0} cls="text-rose-700" />
                        </>
                      ) : (
                        <>
                          <StockCell label="TP" sizeMl={r.sizeMl} qty={Math.max(0, (Number(p?.physical) || 0) - (Number(p?.non_tp) || 0))} cls="text-indigo-700" />
                          <StockCell label="NTP" sizeMl={r.sizeMl} qty={Number(p?.non_tp) || 0} cls="text-rose-700" />
                        </>
                      )}
                      <span className="text-[9.5px] font-semibold text-gray-500">can move {avail}</span>
                    </div>
                  </div>
                  <input
                    type="number" min="0" max={avail} step="0.5"
                    value={r.qty}
                    placeholder="0"
                    onChange={e => setQty(e.target.value)}
                    className={`w-20 px-2 py-1.5 border-[1.5px] rounded-lg text-sm text-right tabular-nums outline-none ${
                      parseFloat(r.qty) > avail ? 'border-red-400' : 'border-gray-200 focus:border-amber-400'
                    }`}
                    autoFocus={i === 0}
                  />
                </div>
                {avail > 0 && (
                  <div className="flex gap-1 mt-1">
                    {[1, 2, 4].map(n => (
                      <button key={n} disabled={n > avail} onClick={() => setQty(Math.min(n, avail))}
                        className="px-2 py-0.5 text-[10px] font-bold rounded border border-gray-200 text-gray-500 hover:border-amber-400 hover:text-amber-700 disabled:opacity-30 transition-colors"
                      >{n}</button>
                    ))}
                    <button onClick={() => setQty(avail)}
                      className="px-2 py-0.5 text-[10px] font-bold rounded border border-gray-200 text-gray-500 hover:border-amber-400 hover:text-amber-700 transition-colors"
                    >All {avail}</button>
                  </div>
                )}
              </div>
              )
            })}
            <div className="text-[10.5px] text-gray-400 leading-snug">
              {stockAct.mode === 'issue'
                ? 'Moves sealed bottles godown → counter. Pool tag is unchanged.'
                : 'Re-counts on-hand stock only — no bottles physically move.'}
            </div>
          </div>
        </Modal>
      )}

      {/* Quick Edit modal — same daily-touch popup as Menu Items.
          onSaved just dispatches 'menu-changed': PosScreen already listens
          and reloads menu data; Bar Stock/Menu Items refresh too. */}
      {quickEdit && (
        <QuickEditMenu
          item={quickEdit}
          categories={categories}
          inventoryItems={quickInv || []}
          onClose={() => setQuickEdit(null)}
          onSaved={() => { setQuickEdit(null); window.dispatchEvent(new Event('menu-changed')) }}
        />
      )}

      {/* Right-click a cart line → Change price opens the same inline rate
          editor as tapping the rate text (commitRateEdit path — unit_price on
          the cart line flows to order_items → bill → tax → reports). */}
      {cartLineMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setCartLineMenu(null)} onWheel={() => setCartLineMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCartLineMenu(null) }} />
          <ClampedMenu
            x={cartLineMenu.x} y={cartLineMenu.y}
            className="bg-white border border-gray-200 rounded-xl shadow-2xl py-1.5 w-56"
          >
            <div className="px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-gray-400 truncate">
              {cartLineMenu.item.item_name || 'Custom line'}
            </div>
            {/* Liquor cart line → per-item TP/NTP sell-order switch; other
                lines keep the inline rate editor. */}
            {(() => {
              const mi = allMenuItems.find(m => m.id === cartLineMenu.item.menu_item_id)
              const invId = mi ? Number(mi.inventory_item_id) : null
              const liquor = mi && (mi.is_liquor || mi.peg_size_ml)
              if (liquor && invId && !hideNonTp) {
                const cur = priorityOfInv(invId)
                const btn = (mode, label, on, off) => (
                  <button
                    key={mode}
                    disabled={poolBusy}
                    onClick={() => { applyPoolMode([invId], mi.name, mode); setCartLineMenu(null) }}
                    className={`flex-1 px-2 py-1.5 text-[11.5px] font-extrabold transition-colors ${cur === mode ? on : off}`}
                  >{label}</button>
                )
                return (
                  <div className="px-3 py-2">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400 mb-1">
                      Sell stock first
                    </div>
                    <div className="flex rounded-lg border border-gray-300 overflow-hidden">
                      {btn('tp', 'TP', 'bg-indigo-600 text-white', 'text-indigo-700 hover:bg-indigo-50')}
                      {btn('ntp', 'NTP', 'bg-rose-600 text-white border-l border-gray-300', 'text-rose-700 hover:bg-rose-50 border-l border-gray-300')}
                    </div>
                    <div className="flex items-center gap-2.5 mt-1.5">
                      <StockCell label="TP" sizeMl={posPools[invId]?.bottle_size_ml} qty={Number(posPools[invId]?.tp) || 0} cls="text-indigo-700" />
                      <StockCell label="NTP" sizeMl={posPools[invId]?.bottle_size_ml} qty={Number(posPools[invId]?.non_tp) || 0} cls="text-rose-700" />
                      <span className="text-[9px] font-bold uppercase text-gray-400">in stock</span>
                    </div>
                  </div>
                )
              }
              return (
                <button
                  onClick={() => {
                    const { item, idx } = cartLineMenu
                    setEditingQtyIdx(null); setEditingQtyValue('')
                    setEditingRateIdx(idx); setEditingRateValue(String(item.unit_price ?? ''))
                    setCartLineMenu(null)
                  }}
                  className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors"
                >
                  ₹ Change price
                </button>
              )
            })()}
            {/* Dine-in only — quick/parcel lines have no table to move to.
                Billed lines can't move (bill is printed — Regenerate first). */}
            {tableCtx && !generatedBillId && (
              <button
                onClick={() => { setMoveLineModal({ item: cartLineMenu.item, idx: cartLineMenu.idx }); setCartLineMenu(null) }}
                className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-gray-700 hover:bg-sky-50 hover:text-sky-700 transition-colors border-t border-gray-100"
              >
                ⇄ Move to table
              </button>
            )}
          </ClampedMenu>
        </>
      )}

      {/* Move-to-table picker — every table except the current merged group. */}
      {moveLineModal && tableCtx && (
        <Modal isOpen size="sm" title={`Move to table — ${moveLineModal.item.item_name || 'Item'}`} onClose={() => setMoveLineModal(null)}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[5] overflow-y-auto">
            {tables
              .filter(tb => tb.id !== tableCtx.id && !(liveTableRow?.merged_members || []).some(m => m.id === tb.id))
              .sort((a, b) => String(a.table_number).localeCompare(String(b.table_number), undefined, { numeric: true }))
              .map(tb => (
                <button
                  key={tb.id}
                  onClick={() => moveLineToTable(moveLineModal.item, moveLineModal.idx, tb)}
                  className={`px-2 py-2.5 rounded-lg border text-[12px] font-extrabold transition-colors ${
                    tb.status === 'available'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : tb.status === 'billing'
                        ? 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
                        : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'}`}
                >
                  {tb.table_number}
                  <span className="block text-[9px] font-bold uppercase opacity-70">
                    {tb.status === 'available' ? 'free' : tb.status}
                  </span>
                </button>
              ))}
          </div>
        </Modal>
      )}

      {/* Right-click → Add peg ml popup (bottle picker + auto price) */}
      {addPegModal && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAddPegModal(null)} onWheel={() => setAddPegModal(null)} onContextMenu={(e) => { e.preventDefault(); setAddPegModal(null) }} />
          <ClampedMenu
            x={addPegModal.x} y={addPegModal.y}
            className="bg-white border border-gray-200 rounded-xl shadow-2xl p-3 w-64"
          >
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-gray-400 truncate mb-2">
              Add peg — {addPegModal.group.label}
            </div>
            {((addPegModal.bottles || addPegModal.group.bottles) || []).length > 1 && (
              <select
                value={addPegBottleId ?? ''}
                onChange={e => setAddPegBottleId(Number(e.target.value))}
                className="w-full mb-2 px-2 py-1.5 text-xs font-semibold border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400"
              >
                {((addPegModal.bottles || addPegModal.group.bottles) || []).map(b => (
                  <option key={b.id} value={b.id}>{b.name}{b.sizeMl ? ` ${b.sizeMl}ml` : ''}</option>
                ))}
              </select>
            )}
            <div className="flex items-center gap-1.5 mb-2">
              <input
                type="number" min="1" autoFocus
                value={addPegMl}
                onChange={e => setAddPegMl(e.target.value)}
                onBlur={e => { if (!addPegPrice) suggestAddPegPrice(e.target.value) }}
                onKeyDown={e => { if (e.key === 'Enter') suggestAddPegPrice(addPegMl) }}
                placeholder="ml"
                className="w-20 px-2 py-1.5 text-xs font-bold border border-gray-300 rounded-lg text-center focus:outline-none focus:ring-1 focus:ring-amber-400"
              />
              <span className="text-[11px] font-bold text-gray-400">ml</span>
              <input
                type="number" min="0" step="0.01"
                value={addPegPrice}
                onChange={e => setAddPegPrice(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') submitAddPeg() }}
                placeholder="price"
                className="flex-1 min-w-0 px-2 py-1.5 text-xs font-bold border border-gray-300 rounded-lg text-right focus:outline-none focus:ring-1 focus:ring-amber-400"
              />
            </div>
            <button
              onClick={submitAddPeg}
              className="w-full py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold transition-colors"
            >
              Add {addPegMl ? `${addPegMl}ml` : 'peg'}
            </button>
          </ClampedMenu>
        </>
      )}

      {/* Right-click → temporary price override popup */}
      {priceOverride && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setPriceOverride(null)} onWheel={() => setPriceOverride(null)} onContextMenu={(e) => { e.preventDefault(); setPriceOverride(null) }} />
          <ClampedMenu
            x={priceOverride.x} y={priceOverride.y}
            className="bg-white border border-gray-200 rounded-xl shadow-2xl p-3 w-64"
          >
            <div className="text-xs font-bold text-gray-900 leading-tight mb-0.5 line-clamp-2">{priceOverride.item.name}</div>
            <div className="text-[11px] text-gray-500 mb-2">
              Menu price: {priceOverride.item.price > 0 ? fmtPrice(priceOverride.item.price, currency) : '—'}
            </div>
            {/* Multi-size brand → pick which size this price change hits */}
            {priceOverride.group?.items?.length > 1 && (
              <select
                value={priceOverride.item.id}
                onChange={e => {
                  const it = priceOverride.group.items.find(i => i.id === Number(e.target.value))
                  if (it) {
                    setPriceOverride(prev => ({ ...prev, item: it }))
                    setPriceOverrideValue(it.price > 0 ? String(it.price) : '')
                  }
                }}
                className="w-full mb-2 px-2 py-1.5 text-xs font-semibold border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400"
              >
                {priceOverride.group.items.slice().sort((a, b) => (a.peg_size_ml || 0) - (b.peg_size_ml || 0)).map(i => (
                  <option key={i.id} value={i.id}>
                    {i.peg_size_ml ? `${i.peg_size_ml}ml` : i.name} — {fmtPrice(i.price, currency)}
                  </option>
                ))}
              </select>
            )}
            <input
              autoFocus
              type="number"
              min="0"
              step="0.01"
              value={priceOverrideValue}
              onChange={e => setPriceOverrideValue(e.target.value)}
              onFocus={e => e.target.select()}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); applyPriceOverride() }
                else if (e.key === 'Escape') { e.preventDefault(); setPriceOverride(null) }
              }}
              placeholder="New price"
              className="w-full px-2.5 py-1.5 text-sm font-bold border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 mb-2"
            />
            <div className="flex gap-1.5">
              <button
                onClick={applyPriceOverride}
                className="flex-1 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold py-1.5 rounded-lg transition-colors"
                title="This bill only"
              >
                Apply
              </button>
              {canEditMenu && (
                <button
                  onClick={applyMenuPrice}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-1.5 rounded-lg transition-colors"
                  title="Update menu price permanently"
                >
                  Set Menu Price
                </button>
              )}
              <button
                onClick={() => setPriceOverride(null)}
                className="px-3 bg-gray-100 hover:bg-gray-200 text-gray-600 text-xs font-bold py-1.5 rounded-lg transition-colors"
              >
                Esc
              </button>
            </div>
            <div className="text-[10px] text-gray-400 mt-1.5 text-center">
              {canEditMenu ? 'Apply = this bill · Set Menu Price = permanent' : 'Apply = this bill only'}
            </div>
          </ClampedMenu>
        </>
      )}


      {/* Held Orders Modal */}
      <HeldOrdersModal
        isOpen={showHeldModal}
        onClose={() => setShowHeldModal(false)}
        heldOrders={heldOrders}
        onResume={resumeHeldOrder}
        currency={currency}
        t={t}
      />

      {/* Regenerate Bill — voids the current bill, so it needs the owner
          PIN like TablesPOS. PinConfirmModal collects it; a plain confirm
          sent pin=undefined and failed silently behind the closed dialog. */}
      <PinConfirmModal
        isOpen={confirmRegenerateBill}
        onClose={() => { setConfirmRegenerateBill(false); setRegenPinErr('') }}
        onSubmit={handleRegenerateBill}
        busy={regenBusy}
        error={regenPinErr}
        title="Regenerate Bill?"
        message="This will void the current bill and let you create a new one with all current items."
        confirmLabel="Regenerate"
        approval={generatedBillId ? { kind: 'bill_regenerate', payload: { billId: generatedBillId, reason: 'regenerate bill' } } : null}
      />

      {/* Bill complete — share actions (post-commit, non-blocking) */}
      {/* eBill — local, read-only bill preview (no network, no mutation) */}
      <EBillModal
        billId={eBillId}
        draftBill={eBillDraft}
        onClose={() => { setEBillId(null); setBillPreviewOpen(false) }}
        currency={currency}
      />

      {/* Multi-bill/order picker — shown when a table has >1 active order */}
      <TableBillsModal
        isOpen={showTableBills}
        onClose={() => setShowTableBills(false)}
        tableNumber={selectedTable?.table_number}
        orders={tableOrdersList}
        onOpenOrder={openTableOrder}
        onNewOrder={startNewOrder}
        currency={currency}
      />


      {/* Keyboard shortcuts help — F1 or ? */}
      <Modal
        isOpen={showShortcuts}
        onClose={() => setShowShortcuts(false)}
        title="Keyboard Shortcuts"
        size="sm"
      >
        <div className="space-y-1.5 text-sm">
          {[
            ['F2 or /', 'Focus item search'],
            ['F3', 'Table switcher — arrows / type number / Enter'],
            ['↑ ↓ ← →', 'Navigate menu grid'],
            ['Enter', 'Add highlighted item'],
            ['+ / −', 'Qty of last cart line'],
            ['Del / Backspace', 'Remove last cart line'],
            ['F4', 'Send to Kitchen / Bar'],
            ['F8', 'Hold order'],
            ['F9', 'Pay'],
            ['F10', 'Generate bill'],
            ['Ctrl+T', 'Quick bill — Takeaway'],
            ['Ctrl+D', 'Quick bill — Delivery'],
            ['Esc', 'Close modal / dialog'],
            ['F1 or ?', 'This help'],
          ].map(([k, d]) => (
            <div key={k} className="flex items-center justify-between py-1 border-b border-gray-50 last:border-0">
              <span className="text-gray-600">{d}</span>
              <kbd className="text-[11px] font-bold text-gray-700 bg-gray-100 border border-gray-200 rounded px-1.5 py-0.5 font-mono">{k}</kbd>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  )
}
