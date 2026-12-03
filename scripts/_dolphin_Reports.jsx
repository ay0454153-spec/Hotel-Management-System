import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  BarChart2, Grid3X3, UtensilsCrossed, Receipt, IndianRupee, Clock,
  Wine, Box, History, ShoppingCart, Users, BookOpen, ChefHat, FileText,
  ChevronRight, CalendarDays, Percent, Wallet, ArrowUpRight,
  AlertTriangle, Landmark, TrendingUp
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { useT } from '../hooks/useT'
import { useSettingsStore } from '../store/settingsStore'
import { fmtC } from '../components/reports/ReportShell'
import {
  DailySalesPanel, ItemSalesPanel, PaymentSalesPanel, BillSalesPanel,
  TableSalesPanel, ShiftSalesPanel, LiquorMarginPanel, BrandSalesPanel,
  InventoryValuePanel, SupplierPurchasePanel, DiscountPanel, DirectPurchasesPanel,
  ExpensesPanel, TransfersPanel, PurchaseRegisterPanel, RateChangesPanel,
  AreaSalesPanel, PnlPanel, VatPanel, TpSalesPanel, WaiterPerformancePanel, RecipeConsumptionPanel,
  ProjectedMarginPanel, FoodMarginPanel,
  GstPanel, VoidedBillsPanel, WastagePanel, KitchenConsumptionPanel,
} from '../components/reports/panels'
import { CategorySalesPanel } from '../components/reports/CategorySalesPanel'
import { EodPanel } from '../components/reports/EodPanel'

// In-screen report panels — all backed by existing IPC, no new endpoints.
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
  recipecons: RecipeConsumptionPanel,
  invval: InventoryValuePanel,
  purchreg: PurchaseRegisterPanel,
  supplier: SupplierPurchasePanel,
  discount: DiscountPanel,
  ratechanges: RateChangesPanel,
  expenses: ExpensesPanel,
  directpurchases: DirectPurchasesPanel,
  pnl: PnlPanel,
  vat: VatPanel,
  tpsales: TpSalesPanel,
  waiterperf: WaiterPerformancePanel,
  gst: GstPanel,
  voided: VoidedBillsPanel,
  wastage: WastagePanel,
  kitchencons: KitchenConsumptionPanel,
}

// Reports Centre information architecture.
// `key` → renders inside /reports · `to` → navigates to an existing screen.
const GROUPS = [
  { title: 'Sales', gk: 'gSales', items: [
    { key: 'daily', tk: 'cardDaily', icon: BarChart2 },
    { key: 'category', tk: 'cardCategory', icon: Grid3X3 },
    { key: 'items', tk: 'cardItems', icon: UtensilsCrossed },
    { key: 'foodmargin', tk: 'cardFoodMargin', icon: UtensilsCrossed },
    { key: 'bills', tk: 'cardBills', icon: Receipt },
    { key: 'tables', tk: 'cardTables', icon: Grid3X3 },
    { key: 'area', tk: 'cardArea', icon: Grid3X3 },
    { key: 'payment', tk: 'cardPayment', icon: Wallet },
    { key: 'shift', tk: 'cardShift', icon: Clock },
    { key: 'eod', tk: 'cardEod', icon: CalendarDays },
    { key: 'discount', tk: 'cardDiscount', icon: Percent },
    { key: 'ratechanges', tk: 'cardRateChanges', icon: IndianRupee },
    { key: 'kitchencons', tk: 'cardKitchenCons', icon: ChefHat },
    { key: 'voided', tk: 'cardVoided', icon: AlertTriangle },
  ]},
  { title: 'Liquor', gk: 'gLiquor', side: 'bar', items: [
    { key: 'margin', tk: 'cardMargin', icon: Wine },
    { key: 'projmargin', tk: 'cardProjMargin', icon: TrendingUp },
    { key: 'brand', tk: 'cardBrand', icon: Wine },
    { key: 'vat', tk: 'cardVat', icon: Landmark },
    { key: 'tpsales', tk: 'cardTpSales', nonTp: true, icon: Wine },
    { key: 'recipecons', tk: 'cardRecipeCons', icon: Wine },
  ]},
  { title: 'Stock', gk: 'gStock', items: [
    { to: '/bar-stock', tk: 'cardBarStock', side: 'bar', icon: Box },
    { to: '/kitchen-stock', tk: 'cardKitchenStock', side: 'kitchen', icon: UtensilsCrossed },
    { to: '/bar-stock', tk: 'cardCounterStock', side: 'bar', icon: Box },
    { to: '/bar-stock', tk: 'cardStockMovement', side: 'bar', icon: History },
    { key: 'transfers', tk: 'cardTransfers', side: 'bar', icon: ArrowUpRight },
    { key: 'invval', tk: 'cardInvVal', icon: IndianRupee },
    { key: 'wastage', tk: 'cardWastage', side: 'bar', icon: AlertTriangle },
  ]},
  { title: 'Purchase', gk: 'gPurchase', items: [
    { key: 'purchreg', tk: 'cardPurchReg', icon: ShoppingCart },
    { key: 'supplier', tk: 'cardSupplier', icon: Users },
    { to: '/purchases', tk: 'cardPurchDetails', icon: FileText },
    { key: 'directpurchases', tk: 'cardDirectPurchases', nonTp: true, side: 'bar', icon: ShoppingCart },
  ]},
  { title: 'Customer & Khata', gk: 'gKhata', items: [
    { to: '/khata', tk: 'cardOutstanding', icon: BookOpen },
    { to: '/khata', tk: 'cardCollections', icon: IndianRupee },
    { to: '/khata', tk: 'cardCustHistory', icon: Users },
  ]},
  { title: 'Operations', gk: 'gOps', items: [
    { to: '/kitchen', tk: 'cardLiveKitchen', side: 'kitchen', icon: ChefHat },
    { to: '/bar', tk: 'cardLiveBar', side: 'bar', icon: Wine },
    { to: '/history', tk: 'cardHistory', icon: History },
    { key: 'shift', tk: 'cardShiftHistory', icon: Clock },
    { key: 'waiterperf', tk: 'cardWaiterPerf', icon: Users },
  ]},
  { title: 'Financial', gk: 'gFinancial', items: [
    { key: 'pnl', tk: 'cardPnl', icon: Landmark },
    { key: 'expenses', tk: 'cardExpenseReg', icon: Wallet },
    { key: 'eod', tk: 'cardDailyCollection', icon: IndianRupee },
    { key: 'discount', tk: 'cardDiscount', icon: Percent },
    { key: 'ratechanges', tk: 'cardRateChanges', icon: IndianRupee },
    { key: 'gst', tk: 'cardGst', icon: Landmark },
  ]},
  { title: 'Excise / Regulatory', gk: 'gExcise', side: 'bar', items: [
    { to: '/excise', state: { tab: 'daily' }, tk: 'cardExciseDaily', icon: FileText, badge: 'FL-3A' },
    { to: '/excise', state: { tab: 'monthly' }, tk: 'cardExciseMonthly', icon: FileText, badge: 'FLR-4' },
    { to: '/excise', state: { tab: 'chatai' }, tk: 'cardChatai', icon: FileText, badge: 'FL-3' },
    { to: '/excise', state: { tab: 'flr4' }, tk: 'cardFlr4', icon: FileText, badge: 'FLR-4' },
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
  const t = useT()
  const stats = [
    { icon: IndianRupee, label: t('reports.glanceToday'), value: fmtC(data?.todaySales, currency), accent: 'text-amber-300' },
    { icon: Receipt, label: t('reports.glanceBills'), value: data?.todayOrders ?? '—', accent: 'text-sky-300' },
    { icon: UtensilsCrossed, label: t('reports.glanceTables'), value: data?.activeTables ?? '—', accent: 'text-emerald-300' },
    { icon: AlertTriangle, label: t('reports.glanceLowStock'), value: data?.lowStock ?? '—', accent: data?.lowStock > 0 ? 'text-red-300' : 'text-emerald-300' },
    { icon: Landmark, label: t('reports.glanceKhata'), value: fmtC(data?.khataPending, currency), accent: 'text-rose-300' },
  ]
  const week = (data?.weeklyRevenue || []).map(d => Number(d.total) || 0)
  const max = Math.max(...week, 1)
  return (
    <div className="rounded-2xl bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 text-white p-5 shadow-md">
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="text-sm font-extrabold tracking-wide">{t('reports.glanceTitle')}</div>
          <div className="text-[11px] text-gray-400">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        </div>
        {week.length > 0 && (
          <div className="flex items-end gap-1 h-9" title={t('reports.glance7d')}>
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
  // Business mode — hide the dead side's groups and tiles. A group with
  // every item filtered out collapses entirely.
  const bizMode = useSettingsStore(s => s.businessMode())
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())
  const sideOk = (side) => !side || (side === 'bar' ? bizMode !== 'restaurant' : bizMode !== 'bar')
  const visibleGroups = GROUPS
    .filter(g => sideOk(g.side))
    .map(g => ({ ...g, items: g.items.filter(i => sideOk(i.side) && !(i.nonTp && hideNonTp) && !(i.key === 'shift' && !shiftsOn)) }))
    .filter(g => g.items.length > 0)
  const [activeReport, setActiveReport] = useState(null)
  const [glance, setGlance] = useState(null)
  // Deep links (location.state.report / TopBar shift chip) must respect the
  // mode too — a hidden-side key falls back to the hub.
  const BAR_PANEL_KEYS = new Set(['margin','brand','vat','tpsales','recipecons','directpurchases','transfers'])
  const Panel = activeReport && !(hideNonTp && activeReport === 'directpurchases')
    && !(bizMode === 'restaurant' && BAR_PANEL_KEYS.has(activeReport))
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
  useEffect(() => {
    const key = location.state?.report
    if (key && PANELS[key] && !(key === 'shift' && !shiftsOn)) setActiveReport(key)
  }, [location.state, shiftsOn])

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title={t('reports.title')} subtitle={t('reports.hubSub')} />

      <div className="flex-1 overflow-y-auto p-6">
        {Panel ? (
          <Panel onBack={() => setActiveReport(null)} />
        ) : (
          <div className="space-y-6">
            <GlanceStrip data={glance && {
              ...glance,
              lowStock: bizMode === 'restaurant' ? glance.kitchenLowStock
                : bizMode === 'bar' ? glance.barLowStock : glance.lowStock,
            }} currency={currency} />
            {visibleGroups.map(group => {
              const c = GROUP_COLORS[group.title] || GROUP_COLORS['Sales']
              return (
                <section key={group.title}>
                  <div className="flex items-center gap-2 mb-2.5">
                    <span className={`w-1 h-4 rounded-full ${c.bar}`} />
                    <h3 className="text-xs font-bold text-gray-600 uppercase tracking-widest">{t(`reports.${group.gk}`)}</h3>
                    <span className="text-[11px] font-semibold text-gray-400">{group.items.length}</span>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                    {group.items.map(item => (
                      <ReportCard
                        key={item.tk}
                        icon={item.icon}
                        label={t(`reports.${item.tk}`)}
                        desc={t(`reports.${item.tk}Desc`)}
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
