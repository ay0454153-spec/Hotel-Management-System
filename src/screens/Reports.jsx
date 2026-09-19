import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart2, Grid3X3, UtensilsCrossed, Receipt, IndianRupee, Clock,
  Wine, Box, History, ShoppingCart, Users, BookOpen, ChefHat, FileText,
  ChevronRight, CalendarDays, Percent, Wallet
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { useT } from '../hooks/useT'
import {
  DailySalesPanel, ItemSalesPanel, PaymentSalesPanel, BillSalesPanel,
  TableSalesPanel, ShiftSalesPanel, LiquorMarginPanel, BrandSalesPanel,
  InventoryValuePanel, SupplierPurchasePanel, DiscountPanel,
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
  payment: PaymentSalesPanel,
  shift: ShiftSalesPanel,
  eod: EodPanel,
  margin: LiquorMarginPanel,
  brand: BrandSalesPanel,
  invval: InventoryValuePanel,
  supplier: SupplierPurchasePanel,
  discount: DiscountPanel,
}

// Reports Centre information architecture.
// `key` → renders inside /reports · `to` → navigates to an existing screen.
const GROUPS = [
  { title: 'Sales', items: [
    { key: 'daily', icon: BarChart2, label: 'Daily Sales', desc: 'Day-by-day revenue, bills, GST & discounts' },
    { key: 'category', icon: Grid3X3, label: 'Category-wise Sales', desc: 'Sales by category — summary or item detail' },
    { key: 'items', icon: UtensilsCrossed, label: 'Item-wise Sales', desc: 'Items ranked by qty & revenue' },
    { key: 'bills', icon: Receipt, label: 'Bill-wise Sales', desc: 'Every bill in the period + CSV' },
    { key: 'tables', icon: Grid3X3, label: 'Table-wise Sales', desc: 'Sales grouped by table' },
    { key: 'payment', icon: Wallet, label: 'Payment-wise Sales', desc: 'Cash / UPI / Card / Khata split' },
    { key: 'shift', icon: Clock, label: 'Shift-wise Sales', desc: 'Sales & payments per shift' },
    { key: 'eod', icon: CalendarDays, label: 'End of Day', desc: 'Daily collection summary' },
  ]},
  { title: 'Liquor', items: [
    { key: 'margin', icon: Wine, label: 'Liquor Margin', desc: 'Revenue, cost & margin per item' },
    { key: 'brand', icon: Wine, label: 'Brand-wise Sales', desc: 'Liquor sales grouped by brand' },
  ]},
  { title: 'Stock', items: [
    { to: '/bar-stock', icon: Box, label: 'Bar Stock', desc: 'Liquor store & counter stock' },
    { to: '/kitchen-stock', icon: UtensilsCrossed, label: 'Kitchen Stock', desc: 'Food & ingredient stock' },
    { to: '/bar-stock', icon: Box, label: 'Counter Stock', desc: 'Items low at the bar counter' },
    { to: '/bar-stock', icon: History, label: 'Stock Movement', desc: 'Per-item stock audit log' },
    { key: 'invval', icon: IndianRupee, label: 'Inventory Value', desc: 'Stock valuation + CSV export' },
  ]},
  { title: 'Purchase', items: [
    { to: '/purchases', icon: ShoppingCart, label: 'Purchase Register', desc: 'All supplier invoices & TP' },
    { key: 'supplier', icon: Users, label: 'Supplier-wise Purchase', desc: 'Purchases grouped by supplier' },
    { to: '/purchases', icon: FileText, label: 'Purchase / TP Details', desc: 'Invoice & transport permit details' },
  ]},
  { title: 'Customer & Khata', items: [
    { to: '/khata', icon: BookOpen, label: 'Customer Outstanding', desc: 'Pending khata balances' },
    { to: '/khata', icon: IndianRupee, label: 'Khata Collections', desc: 'Collect pending payments' },
    { to: '/khata', icon: Users, label: 'Customer History', desc: 'Per-customer bill history' },
  ]},
  { title: 'Operations', items: [
    { to: '/kitchen', icon: ChefHat, label: 'Live Kitchen', desc: 'Active kitchen order queue' },
    { to: '/bar', icon: Wine, label: 'Live Bar', desc: 'Active bar order queue' },
    { to: '/history', icon: History, label: 'Kitchen & Bar History', desc: 'Past bills with item details' },
    { key: 'shift', icon: Clock, label: 'Shift History', desc: 'Past shifts & cash variance' },
  ]},
  { title: 'Financial', items: [
    { key: 'eod', icon: IndianRupee, label: 'Daily Collection', desc: 'End-of-day totals & payments' },
    { key: 'payment', icon: Wallet, label: 'Payment-wise Summary', desc: 'Collection by payment mode' },
    { key: 'discount', icon: Percent, label: 'Discount Summary', desc: 'Discounts given per day' },
  ]},
  { title: 'Excise / Regulatory', items: [
    { to: '/excise', state: { tab: 'daily' }, icon: FileText, label: 'Excise Daily Register', desc: 'FLR-1/A daily liquor register' },
    { to: '/excise', state: { tab: 'monthly' }, icon: FileText, label: 'Excise Monthly Statement', desc: 'Monthly excise statement' },
    { to: '/excise', state: { tab: 'chatai' }, icon: FileText, label: 'FL-3 Chatai', desc: 'Chatai register for a date range' },
    { to: '/excise', state: { tab: 'flr4' }, icon: FileText, label: 'FLR-4', desc: 'FLR-4 compliance matrix' },
  ]},
]

function ReportCard({ icon: Icon, label, desc, onClick }) {
  return (
    <button
      onClick={onClick}
      className="bg-white border border-gray-200 rounded-xl p-4 text-left shadow-sm hover:border-amber-300 hover:shadow-md transition-all group"
    >
      <div className="flex items-start justify-between mb-3">
        <div className="w-9 h-9 bg-amber-50 rounded-lg flex items-center justify-center group-hover:bg-amber-100 transition-colors">
          <Icon className="w-4 h-4 text-amber-600" />
        </div>
        <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-amber-500 transition-colors" />
      </div>
      <div className="text-sm font-bold text-gray-900">{label}</div>
      <div className="text-xs text-gray-500 mt-0.5 leading-snug">{desc}</div>
    </button>
  )
}

export function Reports() {
  const t = useT()
  const navigate = useNavigate()
  const [activeReport, setActiveReport] = useState(null)
  const Panel = activeReport ? PANELS[activeReport] : null

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <style>{`
        @media print {
          .sidebar, .topbar, .no-print { display: none !important; }
          .print-only { display: block !important; }
          body { font-size: 11px; }
          .page-break { page-break-before: always; }
        }
      `}</style>
      <TopBar title={t('reports.title')} subtitle="Reporting & business insights" />

      <div className="flex-1 overflow-y-auto p-6">
        {Panel ? (
          <Panel onBack={() => setActiveReport(null)} />
        ) : (
          <div className="space-y-6">
            {GROUPS.map(group => (
              <section key={group.title}>
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2.5">{group.title}</h3>
                <div className="grid grid-cols-4 gap-3">
                  {group.items.map(item => (
                    <ReportCard
                      key={item.label}
                      icon={item.icon}
                      label={item.label}
                      desc={item.desc}
                      onClick={() => item.key
                        ? setActiveReport(item.key)
                        : navigate(item.to, item.state ? { state: item.state } : undefined)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
