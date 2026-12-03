import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  BarChart2, Grid3X3, UtensilsCrossed, Receipt, IndianRupee, Clock,
  Wine, Box, History, ShoppingCart, Users, BookOpen, ChefHat, FileText,
  ChevronRight, CalendarDays, Percent, Wallet, ArrowUpRight,
  AlertTriangle, Landmark, CheckCircle, TrendingUp
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { useT } from '../hooks/useT'
import { useSettingsStore } from '../store/settingsStore'
import { useAuthStore } from '../store/authStore'
import { fmtC } from '../components/reports/ReportShell'
import {
  DailySalesPanel, ItemSalesPanel, PaymentSalesPanel, BillSalesPanel,
  TableSalesPanel, ShiftSalesPanel, LiquorMarginPanel, BrandSalesPanel,
  InventoryValuePanel, SupplierPurchasePanel, DiscountPanel, DirectPurchasesPanel,
  ExpensesPanel, TransfersPanel, PurchaseRegisterPanel, RateChangesPanel,
  AreaSalesPanel, KhataOutstandingPanel, KhataCollectionsPanel, CustomerHistoryPanel,
  StockSnapshotPanel, StockMovementPanel, VatPanel, TpSalesPanel, WaiterPerformancePanel, TaskCompletionPanel, RecipeConsumptionPanel,
  BillAuditPanel, ProjectedMarginPanel, FoodMarginPanel,
  GstPanel, VoidedBillsPanel, WastagePanel, KitchenConsumptionPanel, StockSummaryPanel,
} from '../components/reports/panels'
import { CategorySalesPanel } from '../components/reports/CategorySalesPanel'
import { EodPanel } from '../components/reports/EodPanel'

// In-screen report panels — every tile with a `key` stays inside /reports.
// Expense splits reuse ExpensesPanel with a preset tab so each report is
// its own discoverable tile.
const PANELS = {
  daily: DailySalesPanel,
  category: CategorySalesPanel,
  items: ItemSalesPanel,
  bills: BillSalesPanel,
  tables: TableSalesPanel,
  area: AreaSalesPanel,
  payment: PaymentSalesPanel,
  shift: ShiftSalesPanel,
  eod: EodPanel,
  margin: LiquorMarginPanel,
  foodmargin: FoodMarginPanel,
  projmargin: ProjectedMarginPanel,
  brand: BrandSalesPanel,
  vat: VatPanel,
  tpsales: TpSalesPanel,
  recipecons: RecipeConsumptionPanel,
  stocksummary: StockSummaryPanel,
  snapshot: StockSnapshotPanel,
  movement: StockMovementPanel,
  invval: InventoryValuePanel,
  transfers: TransfersPanel,
  purchreg: PurchaseRegisterPanel,
  supplier: SupplierPurchasePanel,
  discount: DiscountPanel,
  ratechanges: RateChangesPanel,
  khataout: KhataOutstandingPanel,
  khatacol: KhataCollectionsPanel,
  custhist: CustomerHistoryPanel,
  waiterperf: WaiterPerformancePanel,
  taskcompletion: TaskCompletionPanel,
  expenses: (p) => <ExpensesPanel {...p} initialTab="register" />,
  expdaily: (p) => <ExpensesPanel {...p} initialTab="daily" />,
  expmonthly: (p) => <ExpensesPanel {...p} initialTab="monthly" />,
  expsalary: (p) => <ExpensesPanel {...p} initialTab="salary" />,
  staffledger: (p) => <ExpensesPanel {...p} initialTab="ledger" />,
  exppayouts: (p) => <ExpensesPanel {...p} initialTab="payouts" />,
  expkitchen: (p) => <ExpensesPanel {...p} initialTab="kitchen" />,
  directpurchases: DirectPurchasesPanel,
  billaudit: BillAuditPanel,
  gst: GstPanel,
  voided: VoidedBillsPanel,
  wastage: WastagePanel,
  kitchencons: KitchenConsumptionPanel,
}

// Reports Centre information architecture.
// `key` → renders inside /reports · `to` → navigates to an existing screen.
const GROUPS = [
  { title: 'Sales', items: [
    { key: 'daily', icon: BarChart2, label: 'Daily Sales', desc: 'Day-by-day revenue, bills, GST & discounts' },
    { key: 'category', icon: Grid3X3, label: 'Category-wise Sales', desc: 'Sales by category — summary or item detail' },
    { key: 'items', icon: UtensilsCrossed, label: 'Item-wise Sales', desc: 'Items ranked by qty & revenue' },
    { key: 'foodmargin', perm: ['reports.financial'], icon: UtensilsCrossed, label: 'Food Margin', desc: 'Kitchen sales costed via recipes — margin per dish' },
    { key: 'kitchencons', icon: ChefHat, label: 'Kitchen Consumption', desc: 'Ingredient stock each sale deducted — incl. recipe items' },
    { key: 'bills', icon: Receipt, label: 'Bill-wise Sales', desc: 'Every bill in the period + CSV' },
    { key: 'tables', icon: Grid3X3, label: 'Table-wise Sales', desc: 'Sales grouped by table' },
    { key: 'area', icon: Grid3X3, label: 'Area-wise Sales', desc: 'Sales grouped by floor/area' },
    { key: 'payment', icon: Wallet, label: 'Payment-wise Sales', desc: 'Cash / UPI / Card / Khata split' },
    { key: 'shift', perm: ['pos.shift'], icon: Clock, label: 'Shift-wise Sales', desc: 'Sales & payments per shift' },
    { key: 'eod', icon: CalendarDays, label: 'End of Day', desc: 'Daily collection summary' },
    { key: 'discount', icon: Percent, label: 'Discount Summary', desc: 'Discounts given per day' },
    { key: 'ratechanges', perm: ['reports.financial'], icon: IndianRupee, label: 'Rate Changes', desc: 'Bill lines charged above/below list price' },
    { key: 'voided', perm: ['reports.financial'], icon: AlertTriangle, label: 'Voided Bills', desc: 'Cancelled bills — who voided, when, why' },
  ]},
  { title: 'Liquor', items: [
    { key: 'margin', perm: ['reports.financial'], icon: Wine, label: 'Liquor Margin', desc: 'Revenue, cost & margin per item' },
    { key: 'projmargin', perm: ['reports.financial'], icon: TrendingUp, label: 'Stock Profit Projection', desc: 'If today\'s sealed stock sells out — projected revenue, margin & days to clear per brand' },
    { key: 'brand', perm: ['reports.financial'], icon: Wine, label: 'Brand-wise Sales', desc: 'Liquor sales grouped by brand' },
    { key: 'vat', icon: Landmark, label: 'VAT Report', desc: 'MVAT on TP stock sold — billed, MRP, MRP+ or Billed+ basis, rates editable' },
    { key: 'tpsales', nonTp: true, icon: Wine, label: 'TP vs Non-TP Sales', desc: 'Liquor sales split by stock source — TP vs non-TP pool' },
    { key: 'recipecons', icon: Wine, label: 'Item Recipe Sale', desc: 'What each sale deducted — pegs as ml per bottle SKU (Petpooja recipe report)' },
  ]},
  { title: 'Stock', items: [
    { key: 'stocksummary', icon: Box, label: 'Stock Summary', desc: 'Opening + receipts − sales ± adjustments = closing, per item' },
    { key: 'snapshot', icon: Box, label: 'Stock Snapshot', desc: 'Live godown + counter stock per item' },
    { key: 'movement', icon: History, label: 'Stock Movement', desc: 'Every stock change — audit log' },
    { key: 'transfers', icon: ArrowUpRight, label: 'Stock Transfers', desc: 'NTP stock moved to other hotels — internal sale orders' },
    { key: 'invval', icon: IndianRupee, label: 'Inventory Value', desc: 'Stock valuation + CSV export' },
    { key: 'wastage', perm: ['reports.financial'], icon: AlertTriangle, label: 'Wastage & Breakage', desc: 'Stock loss entries — reason, qty, cost value' },
  ]},
  { title: 'Purchase', items: [
    { key: 'purchreg', perm: ['screen.purchases', 'screen.purchase_history', 'screen.suppliers'], icon: ShoppingCart, label: 'Purchase Register', desc: 'All supplier invoices & TP bills' },
    { key: 'supplier', perm: ['screen.purchases', 'screen.purchase_history', 'screen.suppliers'], icon: Users, label: 'Supplier-wise Purchase', desc: 'Purchases grouped by supplier' },
    { key: 'directpurchases', perm: ['screen.purchases', 'screen.purchase_history', 'screen.suppliers'], nonTp: true, icon: ShoppingCart, label: 'Direct Purchases (No TP)', desc: 'Excise-exempt stock added without a Transport Pass' },
  ]},
  { title: 'Customer & Khata', items: [
    { key: 'khataout', perm: ['pos.khata'], icon: BookOpen, label: 'Customer Outstanding', desc: 'Pending khata balances by customer' },
    { key: 'khatacol', perm: ['pos.khata'], icon: IndianRupee, label: 'Khata Collections', desc: 'Payments received against khata bills' },
    { key: 'custhist', perm: ['pos.khata'], icon: Users, label: 'Customer History', desc: 'Per-customer bills, payments & dues' },
  ]},
  { title: 'Operations', items: [
    { to: '/kitchen', icon: ChefHat, label: 'Live Kitchen', desc: 'Opens the live kitchen queue screen' },
    { to: '/bar', icon: Wine, label: 'Live Bar', desc: 'Opens the live bar queue screen' },
    { to: '/history', icon: History, label: 'Kitchen & Bar History', desc: 'Opens the order history screen' },
    { key: 'shift', perm: ['pos.shift'], icon: Clock, label: 'Shift History', desc: 'Past shifts, sales & cash variance' },
    { key: 'waiterperf', icon: Users, label: 'Waiter Performance', desc: 'Sales and order metrics by waiter' },
    { key: 'taskcompletion', icon: CheckCircle, label: 'Task Completion', desc: 'Waiter task completion rates' },
  ]},
  { title: 'Financial', items: [
    { key: 'eod', icon: IndianRupee, label: 'Daily Collection', desc: 'End-of-day totals & payments' },
    { key: 'expenses', perm: ['screen.expenses'], icon: Wallet, label: 'Expense Register', desc: 'Every money-out entry by date' },
    { key: 'expdaily', perm: ['screen.expenses'], icon: Wallet, label: 'Expenses · Daily', desc: 'Money out grouped by day' },
    { key: 'expmonthly', perm: ['screen.expenses'], icon: Wallet, label: 'Expenses · Monthly', desc: 'Month × category-group matrix' },
    { key: 'staffledger', perm: ['screen.expenses'], icon: Wallet, label: 'Staff Ledger', desc: 'One person — every advance & salary payout, due at a glance' },
    { key: 'expsalary', perm: ['screen.expenses'], icon: Wallet, label: 'Salary Sheet', desc: 'Earned vs paid per staff member' },
    { key: 'exppayouts', perm: ['screen.expenses'], icon: Wallet, label: 'Staff Payouts', desc: 'Salary / advance payouts given' },
    { key: 'expkitchen', perm: ['screen.expenses'], icon: Wallet, label: 'Expenses · Kitchen', desc: 'Kitchen-category spend split' },
    { key: 'discount', icon: Percent, label: 'Discount Summary', desc: 'Discounts given per day' },
    { key: 'ratechanges', perm: ['reports.financial'], icon: IndianRupee, label: 'Rate Changes', desc: 'Bill lines charged above/below list price' },
    { key: 'billaudit', icon: History, label: 'Bill & Money Audit', desc: 'Voids, re-bills, returns, discounts, overrides & rate changes — one ledger' },
    { key: 'gst', perm: ['reports.financial'], icon: Landmark, label: 'GST Summary', desc: 'Daily taxable & GST totals — food vs liquor split' },
  ]},
  { title: 'Excise / Regulatory', items: [
    { to: '/excise', state: { tab: 'daily' }, icon: FileText, label: 'Excise Daily Register', desc: 'FLR-1/A daily liquor register', badge: 'FL-3A' },
    { to: '/excise', state: { tab: 'monthly' }, icon: FileText, label: 'Excise Monthly Statement', desc: 'Monthly excise statement', badge: 'FLR-4' },
    { to: '/excise', state: { tab: 'chatai' }, icon: FileText, label: 'FL-3 Chatai', desc: 'Chatai register for a date range', badge: 'FL-3' },
    { to: '/excise', state: { tab: 'flr4' }, icon: FileText, label: 'FLR-4', desc: 'FLR-4 compliance matrix', badge: 'FLR-4' },
  ]},
]

// Group color identity — icon tile + accent bar per section so the hub
// scans by color, not by reading 30 identical cards.
const GROUP_COLORS = {
  'Sales':               { tile: 'bg-amber-50 text-amber-600 group-hover:bg-amber-100',   bar: 'bg-amber-400' },
  'Liquor':              { tile: 'bg-violet-50 text-violet-600 group-hover:bg-violet-100', bar: 'bg-violet-400' },
  'Stock':               { tile: 'bg-sky-50 text-sky-600 group-hover:bg-sky-100',         bar: 'bg-sky-400' },
  'Purchase':            { tile: 'bg-emerald-50 text-emerald-600 group-hover:bg-emerald-100', bar: 'bg-emerald-400' },
  'Customer & Khata':    { tile: 'bg-rose-50 text-rose-600 group-hover:bg-rose-100',      bar: 'bg-rose-400' },
  'Operations':          { tile: 'bg-orange-50 text-orange-600 group-hover:bg-orange-100', bar: 'bg-orange-400' },
  'Financial':           { tile: 'bg-teal-50 text-teal-600 group-hover:bg-teal-100',      bar: 'bg-teal-400' },
  'Excise / Regulatory': { tile: 'bg-slate-100 text-slate-600 group-hover:bg-slate-200',  bar: 'bg-slate-500' },
}

function ReportCard({ icon: Icon, label, desc, badge, external, color, onClick }) {
  const c = color || GROUP_COLORS['Sales']
  return (
    <button
      onClick={onClick}
      className="bg-white border border-gray-200 rounded-xl p-4 text-left shadow-sm hover:border-amber-300 hover:shadow-md hover:-translate-y-0.5 transition-all group"
    >
      <div className="flex items-start justify-between mb-3">
        <div className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${c.tile}`}>
          <Icon className="w-4 h-4" />
        </div>
        <div className="flex items-center gap-1.5">
          {badge && (
            <span className="text-[10px] font-extrabold font-mono text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">{badge}</span>
          )}
          {external
            ? <ArrowUpRight className="w-4 h-4 text-gray-300 group-hover:text-amber-500 transition-colors" />
            : <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-amber-500 transition-colors" />}
        </div>
      </div>
      <div className="text-sm font-bold text-gray-900">{label}</div>
      <div className="text-xs text-gray-500 mt-0.5 leading-snug">{desc}</div>
    </button>
  )
}

// Hero strip — the hub doubles as a mini-dashboard: today's headline
// numbers + 7-day revenue sparkline, one dashboard IPC call on mount.
function GlanceStrip({ data, currency }) {
  const stats = [
    { icon: IndianRupee, label: "Today's Collection", value: fmtC(data?.todaySales, currency), accent: 'text-amber-300' },
    { icon: Receipt, label: 'Bills Today', value: data?.todayOrders ?? '—', accent: 'text-sky-300' },
    { icon: UtensilsCrossed, label: 'Active Tables', value: data?.activeTables ?? '—', accent: 'text-emerald-300' },
    { icon: AlertTriangle, label: 'Low Stock', value: data?.lowStock ?? '—', accent: data?.lowStock > 0 ? 'text-red-300' : 'text-emerald-300' },
    { icon: Landmark, label: 'Khata Pending', value: fmtC(data?.khataPending, currency), accent: 'text-rose-300' },
  ]
  const week = (data?.weeklyRevenue || []).map(d => Number(d.total) || 0)
  const max = Math.max(...week, 1)
  return (
    <div className="rounded-2xl bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 text-white p-5 shadow-md">
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="text-sm font-extrabold tracking-wide">Today at a Glance</div>
          <div className="text-[11px] text-gray-400">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        </div>
        {week.length > 0 && (
          <div className="flex items-end gap-1 h-9" title="Last 7 days revenue">
            {week.map((v, i) => (
              <div key={i} className="w-2 rounded-sm bg-amber-400/70" style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />
            ))}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
        {stats.map(s => (
          <div key={s.label} className="bg-white/5 border border-white/10 rounded-xl px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-400">
              <s.icon className={`w-3 h-3 ${s.accent}`} /> {s.label}
            </div>
            <div className="text-lg font-extrabold mt-0.5">{s.value}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Reports() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const currency = useSettingsStore(s => s.currency())
  // Owner-only visibility mode — Direct Purchases tile/panel disappear.
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  // shift_enabled='false' hides the shift-wise tiles + panels everywhere.
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())
  const [activeReport, setActiveReport] = useState(null)
  const [glance, setGlance] = useState(null)
  const can = useAuthStore(s => s.can)
  // Tiles carrying a perm key render only when the actor holds one of them —
  // no point offering a report that will always open to an error.
  const tileAllowed = (item) => !item.perm || item.perm.some(p => can(p))
  const nonTpKeys = new Set(GROUPS.flatMap(g => g.items).filter(i => i.nonTp && i.key).map(i => i.key))
  const keyAllowed = (key) => { const it = GROUPS.flatMap(g => g.items).find(i => i.key === key); return !it || tileAllowed(it) }
  const Panel = activeReport && !(hideNonTp && nonTpKeys.has(activeReport)) && keyAllowed(activeReport)
    && !(activeReport === 'shift' && !shiftsOn) ? PANELS[activeReport] : null

  useEffect(() => {
    let live = true
    window.api.reports.dashboard()
      .then(d => { if (live) setGlance(d) })
      .catch(() => {})
    return () => { live = false }
  }, [])

  // Deep link — /reports with { report: '<panel key>' } opens that panel
  // directly (TopBar/POS shift buttons land on End of Day this way).
  // Optional { staffId } selects a person inside the staff ledger.
  const [deepStaffId, setDeepStaffId] = useState(null)
  useEffect(() => {
    const key = location.state?.report
    if (key && PANELS[key] && !(key === 'shift' && !shiftsOn)) {
      setActiveReport(key)
      setDeepStaffId(location.state?.staffId ?? null)
    }
  }, [location.state, shiftsOn])

  // Esc inside a report returns to the hub — matches modal behaviour.
  useEffect(() => {
    if (!activeReport) return
    const onKey = e => {
      if (e.key === 'Escape' && !e.target?.closest?.('input,textarea,select')) setActiveReport(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeReport])

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title={t('reports.title')} subtitle="Reporting & business insights" />

      <div className="flex-1 overflow-y-auto p-6">
        {Panel ? (
          <Panel onBack={() => setActiveReport(null)} initialStaffId={deepStaffId} />
        ) : (
          <div className="space-y-6">
            <GlanceStrip data={glance} currency={currency} />
            {GROUPS.map(group => {
              const c = GROUP_COLORS[group.title] || GROUP_COLORS['Sales']
              return (
                <section key={group.title}>
                  <div className="flex items-center gap-2 mb-2.5">
                    <span className={`w-1 h-4 rounded-full ${c.bar}`} />
                    <h3 className="text-xs font-bold text-gray-600 uppercase tracking-widest">{group.title}</h3>
                    <span className="text-[11px] font-semibold text-gray-400">{group.items.length}</span>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                    {group.items.filter(item => !(item.nonTp && hideNonTp) && tileAllowed(item) && !(item.key === 'shift' && !shiftsOn)).map(item => (
                      <ReportCard
                        key={item.label}
                        icon={item.icon}
                        label={item.label}
                        desc={item.desc}
                        badge={item.badge}
                        external={!item.key}
                        color={c}
                        onClick={() => item.key
                          ? setActiveReport(item.key)
                          : navigate(item.to, item.state ? { state: item.state } : undefined)}
                      />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
