import React, { useState, useEffect, useMemo } from 'react'
import { ReportShell, DateRangeBar, PrintButton, CsvButton, ReportTable, Td, fmtC, defaultRange } from './ReportShell'
import { useSettingsStore } from '../../store/settingsStore'
import { useToast } from '../Toast'
import { format, parseISO } from 'date-fns'

const fmtDate = (v) => { try { return format(parseISO(v), 'd MMM yyyy') } catch { return v || '—' } }
const fmtDateTime = (v) => { try { return format(parseISO(v), 'd MMM, h:mm a') } catch { return v || '—' } }

function useReport(load, deps) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  useEffect(() => {
    let live = true
    setLoading(true); setError(false)
    Promise.resolve(load())
      .then(d => { if (live) { setData(d); setLoading(false) } })
      .catch(() => { if (live) { setError(true); setLoading(false) } })
    return () => { live = false }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, loading, error }
}

// ---------- Daily Sales ----------
export function DailySalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.salesByDate(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []
  const totals = rows.reduce((a, r) => ({
    bills: a.bills + r.bill_count, total: a.total + r.total,
    gst: a.gst + (r.gst_total || 0), disc: a.disc + (r.discount_total || 0),
  }), { bills: 0, total: 0, gst: 0, disc: 0 })

  return (
    <ReportShell title="Daily Sales" description="Day-by-day revenue, bills, GST and discounts"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      emptyText="No sales in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Bills', right: true }, { label: 'Discount', right: true }, { label: 'GST', right: true }, { label: 'Total', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200 text-sm">
              <Td bold>Total</Td>
              <Td right bold>{totals.bills}</Td>
              <Td right bold>{fmtC(totals.disc, currency)}</Td>
              <Td right bold>{fmtC(totals.gst, currency)}</Td>
              <Td right bold>{fmtC(totals.total, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDate(r.date)}</Td>
            <Td right>{r.bill_count}</Td>
            <Td right>{fmtC(r.discount_total, currency)}</Td>
            <Td right>{fmtC(r.gst_total, currency)}</Td>
            <Td right bold>{fmtC(r.total, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Item-wise Sales ----------
export function ItemSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.topProducts(range.start, range.end, 200), [range])
  const rows = Array.isArray(data) ? data : []

  return (
    <ReportShell title="Item-wise Sales" description="Items ranked by revenue for the period"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      emptyText="No items sold in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: '#' }, { label: 'Item' }, { label: 'Qty Sold', right: true }, { label: 'Avg Rate', right: true }, { label: 'Revenue', right: true }]}>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{i + 1}</Td>
            <Td>{r.item_name}</Td>
            <Td right>{r.qty_sold}</Td>
            <Td right>{fmtC(r.qty_sold ? r.revenue / r.qty_sold : 0, currency)}</Td>
            <Td right bold>{fmtC(r.revenue, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Payment-wise Sales ----------
export function PaymentSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.paymentMethods(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []
  const grand = rows.reduce((s, r) => s + r.total, 0)

  return (
    <ReportShell title="Payment-wise Sales" description="Collection split by payment mode"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      emptyText="No payments in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Payment Mode' }, { label: 'Bills', right: true }, { label: 'Amount', right: true }, { label: 'Share', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td><Td right bold>{rows.reduce((s, r) => s + r.count, 0)}</Td>
              <Td right bold>{fmtC(grand, currency)}</Td><Td right bold>100%</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td className="capitalize">{r.payment_method}</Td>
            <Td right>{r.count}</Td>
            <Td right bold>{fmtC(r.total, currency)}</Td>
            <Td right>{grand ? `${(r.total / grand * 100).toFixed(1)}%` : '—'}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Bill-wise Sales ----------
export function BillSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.billing.getByDateRange(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []

  const exportCsv = async () => {
    const csv = await window.api.reports.exportCSV('sales', range.start, range.end)
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `hotelbardost-bills-${range.start}-${range.end}.csv`; a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV exported')
  }

  return (
    <ReportShell title="Bill-wise Sales" description="Every bill in the period"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      emptyText="No bills in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<><CsvButton onClick={exportCsv} /><PrintButton /></>}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Bill No' }, { label: 'Table' }, { label: 'Customer' }, { label: 'Payment' }, { label: 'Discount', right: true }, { label: 'GST', right: true }, { label: 'Total', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td><Td /><Td /><Td /><Td />
              <Td right bold>{fmtC(rows.reduce((s, r) => s + (r.discount_amount || 0), 0), currency)}</Td>
              <Td right bold>{fmtC(rows.reduce((s, r) => s + (r.gst_amount || 0), 0), currency)}</Td>
              <Td right bold>{fmtC(rows.reduce((s, r) => s + (r.grand_total || 0), 0), currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDateTime(r.paid_at)}</Td>
            <Td className="font-mono">{r.bill_number}</Td>
            <Td>{r.table_number ? `T-${r.table_number}` : 'Quick bill'}</Td>
            <Td>{r.customer_name || '—'}</Td>
            <Td className="capitalize">{r.payment_method}</Td>
            <Td right>{fmtC(r.discount_amount, currency)}</Td>
            <Td right>{fmtC(r.gst_amount, currency)}</Td>
            <Td right bold>{fmtC(r.grand_total, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Table-wise Sales ----------
export function TableSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.billing.getByDateRange(range.start, range.end), [range])

  const groups = useMemo(() => {
    const map = new Map()
    for (const b of data || []) {
      const key = b.table_number ? `Table ${b.table_number}` : 'Quick Bill (Takeaway/Delivery)'
      const g = map.get(key) || { table: key, bills: 0, total: 0 }
      g.bills += 1; g.total += b.grand_total || 0
      map.set(key, g)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [data])

  return (
    <ReportShell title="Table-wise Sales" description="Sales grouped by table; quick bills kept separate"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      emptyText="No bills in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Table' }, { label: 'Bills', right: true }, { label: 'Total', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Grand Total</Td>
              <Td right bold>{groups.reduce((s, g) => s + g.bills, 0)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.total, 0), currency)}</Td>
            </tr>
          </tfoot>
        }>
        {groups.map((g, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{g.table}</Td>
            <Td right>{g.bills}</Td>
            <Td right bold>{fmtC(g.total, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Shift-wise Sales ----------
export function ShiftSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const { data, loading, error } = useReport(() => window.api.shifts.getHistory(), [])
  const shifts = Array.isArray(data) ? data : []
  const [selected, setSelected] = useState(null)
  const [stats, setStats] = useState(null)
  const [statsLoading, setStatsLoading] = useState(false)

  const pick = async (shift) => {
    setSelected(shift); setStatsLoading(true); setStats(null)
    try { setStats(await window.api.shifts.getStats(shift.id)) } catch { setStats(null) }
    setStatsLoading(false)
  }

  return (
    <ReportShell title="Shift-wise Sales" description="Select a shift to see its sales and payment breakdown"
      onBack={onBack} loading={loading} error={error} isEmpty={shifts.length === 0}
      emptyText="No shifts recorded"
      actions={<PrintButton />}>
      <div className="grid grid-cols-2 gap-5">
        <div>
          <ReportTable head={[{ label: 'Shift' }, { label: 'Opened' }, { label: 'Closed' }]}>
            {shifts.map((s, i) => (
              <tr key={i}
                onClick={() => pick(s)}
                className={`border-b border-gray-100 last:border-0 cursor-pointer transition-colors ${selected?.id === s.id ? 'bg-amber-50' : 'hover:bg-gray-50'}`}>
                <Td bold>{s.shift_name || `Shift #${s.id}`}</Td>
                <Td>{fmtDateTime(s.opening_time)}<div className="text-[11px] text-gray-400">{s.opened_by_name || ''}</div></Td>
                <Td>{s.closing_time ? fmtDateTime(s.closing_time) : <span className="text-emerald-600 font-semibold text-xs">Open</span>}</Td>
              </tr>
            ))}
          </ReportTable>
        </div>
        <div>
          {statsLoading ? (
            <div className="flex items-center justify-center h-40"><div className="w-5 h-5 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
          ) : stats ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {[
                  ['Bills', stats.bill_count],
                  ['Total Sales', fmtC(stats.total_sales, currency)],
                  ['Food Sales', fmtC(stats.food_sales, currency)],
                  ['Liquor Sales', fmtC(stats.liquor_sales, currency)],
                  ['Cash Sales', fmtC(stats.cash_sales, currency)],
                  ['Opening Cash', fmtC(stats.opening_cash, currency)],
                ].map(([l, v]) => (
                  <div key={l} className="bg-gray-50 rounded-lg p-3">
                    <div className="text-[11px] text-gray-500">{l}</div>
                    <div className="text-base font-bold text-gray-900">{v}</div>
                  </div>
                ))}
              </div>
              {stats.payment_breakdown?.length > 0 && (
                <div className="border-t border-gray-100 pt-3">
                  <div className="text-xs font-bold text-gray-700 mb-2">Payment Breakdown</div>
                  {stats.payment_breakdown.map((p, i) => (
                    <div key={i} className="flex justify-between text-sm py-1">
                      <span className="capitalize text-gray-600">{p.payment_method}</span>
                      <span className="font-semibold text-gray-900">{fmtC(p.total, currency)} ({p.count})</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="h-40 flex items-center justify-center text-xs text-gray-400">Select a shift to view stats</div>
          )}
        </div>
      </div>
    </ReportShell>
  )
}

// ---------- Liquor Margin ----------
export function LiquorMarginPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.liquorMargin(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []

  return (
    <ReportShell title="Liquor Margin" description="Per-item liquor revenue, cost and margin. Margin = revenue − estimated pour cost."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      emptyText="No liquor sales in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Item' }, { label: 'Brand' }, { label: 'Units Sold', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }]}>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{r.item_name}</Td>
            <Td className="text-gray-500">{r.brand_name || '—'}</Td>
            <Td right>{r.units_sold}</Td>
            <Td right>{fmtC(r.revenue, currency)}</Td>
            <Td right>{fmtC(r.total_cost, currency)}</Td>
            <Td right className={`font-bold ${Number(r.total_margin) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{fmtC(r.total_margin, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Brand-wise Sales ----------
export function BrandSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.liquorMargin(range.start, range.end), [range])

  const groups = useMemo(() => {
    const map = new Map()
    for (const r of data || []) {
      const key = r.brand_name || 'Other'
      const g = map.get(key) || { brand: key, units: 0, revenue: 0, cost: 0, margin: 0 }
      g.units += r.units_sold || 0; g.revenue += r.revenue || 0
      g.cost += r.total_cost || 0; g.margin += r.total_margin || 0
      map.set(key, g)
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue)
  }, [data])

  return (
    <ReportShell title="Brand-wise Sales" description="Liquor sales grouped by brand"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      emptyText="No liquor sales in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Brand' }, { label: 'Units Sold', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td>
              <Td right bold>{groups.reduce((s, g) => s + g.units, 0)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.revenue, 0), currency)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.cost, 0), currency)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.margin, 0), currency)}</Td>
            </tr>
          </tfoot>
        }>
        {groups.map((g, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{g.brand}</Td>
            <Td right>{g.units}</Td>
            <Td right bold>{fmtC(g.revenue, currency)}</Td>
            <Td right>{fmtC(g.cost, currency)}</Td>
            <Td right className={`font-bold ${g.margin >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{fmtC(g.margin, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Inventory Value ----------
export function InventoryValuePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const { data, loading, error } = useReport(() => window.api.reports.inventoryValue(), [])
  const items = data?.items || []

  const exportCsv = async () => {
    const csv = await window.api.reports.exportCSV('inventory')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `hotelbardost-inventory-${format(new Date(), 'yyyy-MM-dd')}.csv`; a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV exported')
  }

  return (
    <ReportShell title="Inventory Value" description="Current stock valuation at cost price"
      onBack={onBack} loading={loading} error={error} isEmpty={items.length === 0}
      emptyText="No inventory items"
      actions={<><CsvButton onClick={exportCsv} /><PrintButton /></>}>
      <div className="mb-3 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 inline-block">
        <span className="text-xs text-amber-700 font-semibold">Total Inventory Value: </span>
        <span className="text-base font-extrabold text-amber-800">{fmtC(data?.totalValue, currency)}</span>
      </div>
      <ReportTable
        head={[{ label: 'Item' }, { label: 'Stock', right: true }, { label: 'Unit' }, { label: 'Cost/Unit', right: true }, { label: 'Value', right: true }]}>
        {items.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{r.name}</Td>
            <Td right>{r.current_stock}</Td>
            <Td className="text-gray-500">{r.unit}</Td>
            <Td right>{fmtC(r.cost_per_unit, currency)}</Td>
            <Td right bold>{fmtC((r.current_stock || 0) * (r.cost_per_unit || 0), currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Supplier-wise Purchase ----------
export function SupplierPurchasePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const { data, loading, error } = useReport(() => window.api.purchases.getAll(), [])

  const groups = useMemo(() => {
    const map = new Map()
    for (const p of data || []) {
      const key = p.supplier_name || 'Unknown Supplier'
      const g = map.get(key) || { supplier: key, invoices: 0, total: 0, confirmed: 0 }
      g.invoices += 1; g.total += p.total_amount || 0
      if (p.status === 'confirmed') g.confirmed += 1
      map.set(key, g)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [data])

  return (
    <ReportShell title="Supplier-wise Purchase" description="Purchases grouped by supplier"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      emptyText="No purchases recorded"
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Supplier' }, { label: 'Invoices', right: true }, { label: 'Confirmed', right: true }, { label: 'Total', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Grand Total</Td>
              <Td right bold>{groups.reduce((s, g) => s + g.invoices, 0)}</Td>
              <Td right bold>{groups.reduce((s, g) => s + g.confirmed, 0)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.total, 0), currency)}</Td>
            </tr>
          </tfoot>
        }>
        {groups.map((g, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{g.supplier}</Td>
            <Td right>{g.invoices}</Td>
            <Td right>{g.confirmed}</Td>
            <Td right bold>{fmtC(g.total, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Discount Summary ----------
export function DiscountPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.salesByDate(range.start, range.end), [range])
  const rows = (Array.isArray(data) ? data : []).filter(r => (r.discount_total || 0) > 0)
  const totalDisc = rows.reduce((s, r) => s + r.discount_total, 0)
  const totalSales = rows.reduce((s, r) => s + r.total, 0)

  return (
    <ReportShell title="Discount Summary" description="Discounts given per day"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      emptyText="No discounts given in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      actions={<PrintButton />}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Bills', right: true }, { label: 'Sales', right: true }, { label: 'Discount', right: true }, { label: 'Disc %', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td>
              <Td right bold>{rows.reduce((s, r) => s + r.bill_count, 0)}</Td>
              <Td right bold>{fmtC(totalSales, currency)}</Td>
              <Td right bold>{fmtC(totalDisc, currency)}</Td>
              <Td right bold>{totalSales ? `${(totalDisc / totalSales * 100).toFixed(1)}%` : '—'}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDate(r.date)}</Td>
            <Td right>{r.bill_count}</Td>
            <Td right>{fmtC(r.total, currency)}</Td>
            <Td right bold>{fmtC(r.discount_total, currency)}</Td>
            <Td right>{r.total ? `${(r.discount_total / r.total * 100).toFixed(1)}%` : '—'}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}
