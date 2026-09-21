import React, { useState, useEffect, useMemo } from 'react'
import { ReportShell, DateRangeBar, ReportTable, Td, fmtC, defaultRange } from './ReportShell'
import { reportDoc, reportDocMulti } from '../../utils/reportDoc'
import { useSettingsStore } from '../../store/settingsStore'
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

  const doc = reportDoc({
    title: 'Daily Sales', subtitle: 'Day-by-day revenue, bills, GST and discounts',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Date' }, { label: 'Bills', right: true }, { label: 'Discount', right: true }, { label: 'GST', right: true }, { label: 'Total', right: true }],
    rows: rows.map((r) => [fmtDate(r.date), r.bill_count, fmtC(r.discount_total, currency), fmtC(r.gst_total, currency), fmtC(r.total, currency)]),
    foot: [['Total', totals.bills, fmtC(totals.disc, currency), fmtC(totals.gst, currency), fmtC(totals.total, currency)]],
  })

  return (
    <ReportShell title="Daily Sales" description="Day-by-day revenue, bills, GST and discounts"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Total', value: fmtC(totals.total, currency) },
        { label: 'Bills', value: totals.bills },
        { label: 'GST', value: fmtC(totals.gst, currency) },
        { label: 'Discount', value: fmtC(totals.disc, currency) },
      ]}
      emptyText="No sales in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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

  const doc = reportDoc({
    title: 'Item-wise Sales', subtitle: 'Items ranked by revenue for the period',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: '#' }, { label: 'Item' }, { label: 'Qty Sold', right: true }, { label: 'Avg Rate', right: true }, { label: 'Revenue', right: true }],
    rows: rows.map((r, i) => [i + 1, r.item_name, r.qty_sold, fmtC(r.qty_sold ? r.revenue / r.qty_sold : 0, currency), fmtC(r.revenue, currency)]),
  })

  return (
    <ReportShell title="Item-wise Sales" description="Items ranked by revenue for the period"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Items', value: rows.length },
        { label: 'Qty Sold', value: rows.reduce((s, r) => s + (r.qty_sold || 0), 0) },
        { label: 'Revenue', value: fmtC(rows.reduce((s, r) => s + (r.revenue || 0), 0), currency) },
      ]}
      emptyText="No items sold in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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

  const doc = reportDoc({
    title: 'Payment-wise Sales', subtitle: 'Collection split by payment mode',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Payment Mode' }, { label: 'Bills', right: true }, { label: 'Amount', right: true }, { label: 'Share', right: true }],
    rows: rows.map((r) => [r.payment_method, r.count, fmtC(r.total, currency), grand ? `${(r.total / grand * 100).toFixed(1)}%` : '—']),
    foot: [['Total', rows.reduce((s, r) => s + r.count, 0), fmtC(grand, currency), '100%']],
  })

  return (
    <ReportShell title="Payment-wise Sales" description="Collection split by payment mode"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Collected', value: fmtC(grand, currency) },
        { label: 'Bills', value: rows.reduce((s, r) => s + r.count, 0) },
        { label: 'Modes', value: rows.length },
      ]}
      emptyText="No payments in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.billing.getByDateRange(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []

  const doc = reportDoc({
    title: 'Bill-wise Sales', subtitle: 'Every bill in the period',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    landscape: true,
    head: [{ label: 'Date' }, { label: 'Bill No' }, { label: 'Table' }, { label: 'Customer' }, { label: 'Payment' }, { label: 'Discount', right: true }, { label: 'GST', right: true }, { label: 'Total', right: true }],
    rows: rows.map((r) => [fmtDateTime(r.paid_at), r.bill_number, r.table_number ? `T-${r.table_number}` : 'Quick bill', r.customer_name || '—', r.payment_method, fmtC(r.discount_amount, currency), fmtC(r.gst_amount, currency), fmtC(r.grand_total, currency)]),
    foot: [['Total', '', '', '', '', fmtC(rows.reduce((s, r) => s + (r.discount_amount || 0), 0), currency), fmtC(rows.reduce((s, r) => s + (r.gst_amount || 0), 0), currency), fmtC(rows.reduce((s, r) => s + (r.grand_total || 0), 0), currency)]],
  })

  return (
    <ReportShell title="Bill-wise Sales" description="Every bill in the period"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Bills', value: rows.length },
        { label: 'Total', value: fmtC(rows.reduce((s, r) => s + (r.grand_total || 0), 0), currency) },
        { label: 'Avg Bill', value: fmtC(rows.length ? rows.reduce((s, r) => s + (r.grand_total || 0), 0) / rows.length : 0, currency) },
      ]}
      emptyText="No bills in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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

  const doc = reportDoc({
    title: 'Table-wise Sales', subtitle: 'Sales grouped by table; quick bills kept separate',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Table' }, { label: 'Bills', right: true }, { label: 'Total', right: true }],
    rows: groups.map((g) => [g.table, g.bills, fmtC(g.total, currency)]),
    foot: [['Grand Total', groups.reduce((s, g) => s + g.bills, 0), fmtC(groups.reduce((s, g) => s + g.total, 0), currency)]],
  })

  return (
    <ReportShell title="Table-wise Sales" description="Sales grouped by table; quick bills kept separate"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Tables', value: groups.length },
        { label: 'Bills', value: groups.reduce((s, g) => s + g.bills, 0) },
        { label: 'Total', value: fmtC(groups.reduce((s, g) => s + g.total, 0), currency) },
      ]}
      emptyText="No bills in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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

  const doc = reportDocMulti({
    title: 'Shift-wise Sales', subtitle: 'Shifts with sales and payment breakdown',
    tables: [
      {
        head: [{ label: 'Shift' }, { label: 'Opened' }, { label: 'Closed' }],
        rows: shifts.map((s) => [s.shift_name || `Shift #${s.id}`, fmtDateTime(s.opening_time), s.closing_time ? fmtDateTime(s.closing_time) : 'Open']),
      },
      ...(stats ? [{
        head: [{ label: `Selected: ${selected?.shift_name || `Shift #${selected?.id}`}` }, { label: 'Value', right: true }],
        rows: [
          ['Bills', stats.bill_count],
          ['Total Sales', fmtC(stats.total_sales, currency)],
          ['Food Sales', fmtC(stats.food_sales, currency)],
          ['Liquor Sales', fmtC(stats.liquor_sales, currency)],
          ['Cash Sales', fmtC(stats.cash_sales, currency)],
          ['Opening Cash', fmtC(stats.opening_cash, currency)],
          ...(stats.payment_breakdown || []).map((p) => [`${p.payment_method} (${p.count})`, fmtC(p.total, currency)]),
        ],
      }] : []),
    ],
  })

  return (
    <ReportShell title="Shift-wise Sales" description="Select a shift to see its sales and payment breakdown"
      onBack={onBack} loading={loading} error={error} isEmpty={shifts.length === 0}
      emptyText="No shifts recorded"
      doc={doc}>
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

  const doc = reportDoc({
    title: 'Liquor Margin', subtitle: 'Per-item liquor revenue, cost and margin',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Item' }, { label: 'Brand' }, { label: 'Units Sold', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }],
    rows: rows.map((r) => [r.item_name, r.brand_name || '—', r.units_sold, fmtC(r.revenue, currency), fmtC(r.total_cost, currency), fmtC(r.total_margin, currency)]),
  })

  return (
    <ReportShell title="Liquor Margin" description="Per-item liquor revenue, cost and margin. Margin = revenue − estimated pour cost."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Revenue', value: fmtC(rows.reduce((s, r) => s + (r.revenue || 0), 0), currency) },
        { label: 'Cost', value: fmtC(rows.reduce((s, r) => s + (r.total_cost || 0), 0), currency) },
        { label: 'Margin', value: fmtC(rows.reduce((s, r) => s + (r.total_margin || 0), 0), currency), tone: rows.reduce((s, r) => s + (r.total_margin || 0), 0) >= 0 ? 'good' : 'bad' },
      ]}
      emptyText="No liquor sales in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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

  const doc = reportDoc({
    title: 'Brand-wise Sales', subtitle: 'Liquor sales grouped by brand',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Brand' }, { label: 'Units Sold', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }],
    rows: groups.map((g) => [g.brand, g.units, fmtC(g.revenue, currency), fmtC(g.cost, currency), fmtC(g.margin, currency)]),
    foot: [['Total', groups.reduce((s, g) => s + g.units, 0), fmtC(groups.reduce((s, g) => s + g.revenue, 0), currency), fmtC(groups.reduce((s, g) => s + g.cost, 0), currency), fmtC(groups.reduce((s, g) => s + g.margin, 0), currency)]],
  })

  return (
    <ReportShell title="Brand-wise Sales" description="Liquor sales grouped by brand"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Brands', value: groups.length },
        { label: 'Units', value: groups.reduce((s, g) => s + g.units, 0) },
        { label: 'Revenue', value: fmtC(groups.reduce((s, g) => s + g.revenue, 0), currency) },
      ]}
      emptyText="No liquor sales in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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
  const { data, loading, error } = useReport(() => window.api.reports.inventoryValue(), [])
  const items = data?.items || []

  const doc = reportDoc({
    title: 'Inventory Value', subtitle: 'Current stock valuation at cost price',
    meta: [['As on', fmtDate(new Date().toISOString().split('T')[0])]],
    head: [{ label: 'Item' }, { label: 'Stock', right: true }, { label: 'Unit' }, { label: 'Cost/Unit', right: true }, { label: 'Value', right: true }],
    rows: items.map((r) => [r.name, r.current_stock, r.unit, fmtC(r.cost_per_unit, currency), fmtC((r.current_stock || 0) * (r.cost_per_unit || 0), currency)]),
    foot: [['Total Inventory Value', '', '', '', fmtC(data?.totalValue, currency)]],
  })

  return (
    <ReportShell title="Inventory Value" description="Current stock valuation at cost price"
      onBack={onBack} loading={loading} error={error} isEmpty={items.length === 0}
      stats={[
        { label: 'Items', value: items.length },
        { label: 'Total Value', value: fmtC(data?.totalValue, currency) },
      ]}
      emptyText="No inventory items"
      doc={doc} dateTag={format(new Date(), 'yyyy-MM-dd')}>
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

  const doc = reportDoc({
    title: 'Supplier-wise Purchase', subtitle: 'Purchases grouped by supplier',
    head: [{ label: 'Supplier' }, { label: 'Invoices', right: true }, { label: 'Confirmed', right: true }, { label: 'Total', right: true }],
    rows: groups.map((g) => [g.supplier, g.invoices, g.confirmed, fmtC(g.total, currency)]),
    foot: [['Grand Total', groups.reduce((s, g) => s + g.invoices, 0), groups.reduce((s, g) => s + g.confirmed, 0), fmtC(groups.reduce((s, g) => s + g.total, 0), currency)]],
  })

  return (
    <ReportShell title="Supplier-wise Purchase" description="Purchases grouped by supplier"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Suppliers', value: groups.length },
        { label: 'Invoices', value: groups.reduce((s, g) => s + g.invoices, 0) },
        { label: 'Total', value: fmtC(groups.reduce((s, g) => s + g.total, 0), currency) },
      ]}
      emptyText="No purchases recorded"
      doc={doc}>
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

// ---------- Direct Purchases (No TP) ----------
// excise_exempt=1 purchases: stock is updated and resulting sales appear in
// sales reports, but the receipt stays out of the excise register's
// Receipt/TP columns (exemptIn bucket). This panel lists them separately.
export function DirectPurchasesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(() => window.api.purchases.getAll(), [])

  const rows = useMemo(() => (Array.isArray(data) ? data : [])
    .filter(p => p.excise_exempt)
    .filter(p => {
      const d = p.invoice_date || p.tp_date || (p.created_at || '').slice(0, 10)
      return (!range.start || d >= range.start) && (!range.end || d <= range.end)
    })
    .sort((a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || ''))),
  [data, range])

  const total = rows.reduce((s, p) => s + (p.total_amount || 0), 0)
  const totalItems = rows.reduce((s, p) => s + (p.item_count || 0), 0)

  const doc = reportDoc({
    title: 'Direct Purchases (No TP)', subtitle: 'Excise-exempt purchases — stock added without a Transport Pass',
    meta: [['Period', `${range.start} to ${range.end}`]],
    head: [{ label: 'Date' }, { label: 'Supplier' }, { label: 'Invoice' }, { label: 'Items', right: true }, { label: 'Status' }, { label: 'Total', right: true }],
    rows: rows.map((p) => [fmtDate(p.invoice_date || p.tp_date), p.supplier_name || '—', p.invoice_number || '—', p.item_count ?? '—', p.status, fmtC(p.total_amount, currency)]),
    foot: [['Grand Total', '', '', totalItems, '', fmtC(total, currency)]],
  })

  return (
    <ReportShell title="Direct Purchases (No TP)" description="Excise-exempt purchases — stock added without a Transport Pass; excluded from excise receipts"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      stats={[
        { label: 'Purchases', value: rows.length },
        { label: 'Items', value: totalItems },
        { label: 'Total', value: fmtC(total, currency) },
      ]}
      emptyText="No direct (no-TP) purchases in this period"
      doc={doc} dateTag={`${range.start}_${range.end}`}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Supplier' }, { label: 'Invoice' }, { label: 'Items', right: true }, { label: 'Status' }, { label: 'Total', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Grand Total</Td>
              <Td /><Td />
              <Td right bold>{totalItems}</Td>
              <Td />
              <Td right bold>{fmtC(total, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((p) => (
          <tr key={p.id} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDate(p.invoice_date || p.tp_date)}</Td>
            <Td>{p.supplier_name || '—'}</Td>
            <Td>{p.invoice_number || '—'}</Td>
            <Td right>{p.item_count ?? '—'}</Td>
            <Td>{p.status}</Td>
            <Td right bold>{fmtC(p.total_amount, currency)}</Td>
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

  const doc = reportDoc({
    title: 'Discount Summary', subtitle: 'Discounts given per day',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Date' }, { label: 'Bills', right: true }, { label: 'Sales', right: true }, { label: 'Discount', right: true }, { label: 'Disc %', right: true }],
    rows: rows.map((r) => [fmtDate(r.date), r.bill_count, fmtC(r.total, currency), fmtC(r.discount_total, currency), r.total ? `${(r.discount_total / r.total * 100).toFixed(1)}%` : '—']),
    foot: [['Total', rows.reduce((s, r) => s + r.bill_count, 0), fmtC(totalSales, currency), fmtC(totalDisc, currency), totalSales ? `${(totalDisc / totalSales * 100).toFixed(1)}%` : '—']],
  })

  return (
    <ReportShell title="Discount Summary" description="Discounts given per day"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Discount', value: fmtC(totalDisc, currency), tone: 'bad' },
        { label: 'On Sales', value: fmtC(totalSales, currency) },
        { label: 'Disc %', value: totalSales ? `${(totalDisc / totalSales * 100).toFixed(1)}%` : '—' },
      ]}
      emptyText="No discounts given in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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
