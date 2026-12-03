import React, { useState, useEffect, useMemo } from 'react'
import { ReportShell, DateRangeBar, ReportTable, Td, fmtC, defaultRange, SortBar, useReportSort } from './ReportShell'
import { reportDoc, reportDocMulti } from '../../utils/reportDoc'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { useToast } from '../Toast'
import { ConfirmDialog } from '../Modal'
import { brandRowsSort, mlFromName, foldBrands, sizesText } from '../pos/posUtils'
import { ChartCard, ChartEmpty, TrendChart, BarsChart, HBarChart, MixDonut, StackedBars, timeSeries, timeStack, keyTotals, PALETTE } from './charts'
import { CostWorksheetModal } from './CostWorksheetModal'
import { format, parseISO } from 'date-fns'

const fmtDate = (v) => { try { return format(parseISO(v), 'd MMM yyyy') } catch { return v || '—' } }
const fmtDateTime = (v) => { try { return format(parseISO(v), 'd MMM, h:mm a') } catch { return v || '—' } }
const ordinal = (d) => (d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th')
const fmtMonth = (ym) => { try { return format(parseISO(`${ym}-01`), 'MMMM yyyy') } catch { return ym || '—' } }

function useReport(load, deps) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  useEffect(() => {
    let live = true
    setLoading(true); setError(false)
    Promise.resolve(load())
      // Carry the whole deny shape — ReportShell renders 'no access' for
      // FORBIDDEN/NOT_AUTHENTICATED vs the generic load-failure for real errors.
      .then(d => { if (live) { d && d.success === false ? setError(d) : setData(d); setLoading(false) } })
      .catch((e) => { if (live) { setError({ code: 'ERROR', error: e?.message }); setLoading(false) } })
    return () => { live = false }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, loading, error }
}

// Bottle-equivalent qty for folded brand rows: each row's ml_sold ÷ its
// linked bottle size, plus any non-volume lines at face value — the
// register book reads bottles, not pour counts. Rows without a linked
// bottle (food, cigarettes, unsized SKUs) keep the plain line count.
const btlEffQ = (b) => (b.btlEq || 0) > 0 ? b.btlEq + (b.qty - (b.mlQty || 0)) : b.qty
const fmtQ = (v) => Number.isInteger(v) ? String(v) : (Math.round(v * 100) / 100).toFixed(2)
const accBtl = (b, r, qtyKey = 'qty_sold') => {
  const bs = Number(r.bottle_size_ml) || 0
  if (bs > 0 && Number(r.ml_sold) > 0) {
    b.btlEq = (b.btlEq || 0) + r.ml_sold / bs
    b.mlQty = (b.mlQty || 0) + (Number(r[qtyKey]) || 0)
  }
}
const btlQtyCell = (b) => {
  const q = btlEffQ(b)
  return q !== b.qty
    ? <span title={`${b.qty} pours/bottles sold`}>{q.toFixed(2)} <span className="text-[9px] font-bold uppercase text-gray-400">btl</span></span>
    : <span>{b.qty}</span>
}
const btlQtyText = (b) => {
  const q = btlEffQ(b)
  return q !== b.qty ? `${q.toFixed(2)} btl (${b.qty})` : `${b.qty}`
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
      charts={
        <div className="space-y-4">
          <ChartCard title="Sales by Day" desc="Total billed revenue per day">
            <TrendChart data={timeSeries(rows, { date: r => r.date, value: r => r.total, start: range.start, end: range.end })} money={currency} />
          </ChartCard>
          <ChartCard title="Bills per Day" desc="Number of bills per day">
            <BarsChart data={timeSeries(rows, { date: r => r.date, value: r => r.bill_count, start: range.start, end: range.end })} color="#0EA5E9" />
          </ChartCard>
        </div>
      }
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
const ITEM_SORTS = [
  { key: 'revenue', label: 'Revenue ↓' },
  { key: 'qty', label: 'Qty Sold ↓' },
  { key: 'cat', label: 'Category' },
  { key: 'name', label: 'Name A–Z' },
]

export function ItemSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('items', ITEM_SORTS, 'revenue')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.topProducts(range.start, range.end, 5000), [range])
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(r => !q || (r.item_name || '').toLowerCase().includes(q))
    // Fold same-brand size variants into ONE row — 'Classic Gold' carries a
    // '30×1 · 90×2' sizes series instead of three separate lines.
    const brands = foldBrands(list, {
      extra: (b, r) => { if (!b.cats) b.cats = new Set(); if (r.category) b.cats.add(r.category); accBtl(b, r) },
    })
    brands.forEach(b => { b.category = b.cats ? [...b.cats].join(' / ') : '' })
    const CMP = {
      name: (a, b) => a.label.localeCompare(b.label),
      cat: (a, b) => (a.category || '').localeCompare(b.category || '') || (b.revenue || 0) - (a.revenue || 0),
      qty: (a, b) => btlEffQ(b) - btlEffQ(a),
      revenue: (a, b) => b.revenue - a.revenue,
    }
    return brands.sort(CMP[sort] || CMP.revenue)
  }, [data, sort, search])

  const totQty = rows.reduce((s, r) => s + btlEffQ(r), 0)
  const totRev = rows.reduce((s, r) => s + (r.revenue || 0), 0)
  const capped = Array.isArray(data) && data.length >= 5000

  const doc = reportDoc({
    title: 'Item-wise Sales', subtitle: 'Items ranked by revenue for the period',
    landscape: true,
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: '#' }, { label: 'Brand' }, { label: 'Category' }, { label: 'Sizes (ml×qty)' }, { label: 'Qty Sold', right: true }, { label: 'Avg Rate', right: true }, { label: 'Revenue', right: true }],
    rows: rows.map((r, i) => [i + 1, r.label, r.category || '—', sizesText(r), btlQtyText(r), fmtC(r.qty ? r.revenue / r.qty : 0, currency), fmtC(r.revenue, currency)]),
    foot: [['', 'Grand Total', '', '', fmtQ(totQty), '', fmtC(totRev, currency)]],
  })

  return (
    <ReportShell title="Item-wise Sales" description="Brands ranked by revenue — sizes folded into one row per brand"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Brands', value: rows.length },
        { label: 'Qty Sold', value: fmtQ(rows.reduce((s, r) => s + btlEffQ(r), 0)) },
        { label: 'Revenue', value: fmtC(rows.reduce((s, r) => s + (r.revenue || 0), 0), currency) },
      ]}
      emptyText="No items sold in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Revenue Mix" desc="Top brands by share of revenue">
            <MixDonut data={keyTotals(rows, { key: r => r.label, value: r => r.revenue, top: 8 })} money={currency} />
          </ChartCard>
          <ChartCard title="Top Brands" desc="Highest revenue brands">
            <HBarChart data={keyTotals(rows, { key: r => r.label, value: r => r.revenue, top: 12 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={ITEM_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search item…" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      {capped && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          Showing the top <span className="font-bold">5,000</span> items by revenue — narrow the date range for the full tail.
        </div>
      )}
      <ReportTable
        head={[{ label: '#' }, { label: 'Brand' }, { label: 'Category' }, { label: 'Sizes (ml×qty)' }, { label: 'Qty Sold', right: true }, { label: 'Avg Rate', right: true }, { label: 'Revenue', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-300 bg-gray-50">
              <Td /><Td bold>Grand Total</Td><Td /><Td />
              <Td right bold>{fmtQ(totQty)}</Td>
              <Td />
              <Td right bold>{fmtC(totRev, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{i + 1}</Td>
            <Td bold>{r.label}</Td>
            <Td>
              <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 text-[11px] font-bold uppercase tracking-wide whitespace-nowrap">
                {r.category || '—'}
              </span>
            </Td>
            <Td><span className="text-gray-500 text-[11px]">{sizesText(r)}</span></Td>
            <Td right>{btlQtyCell(r)}</Td>
            <Td right>{fmtC(r.qty ? r.revenue / r.qty : 0, currency)}</Td>
            <Td right bold>{fmtC(r.revenue, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Payment-wise Sales ----------
const partBadge = (r) => r.part_count > 0 && (
  <span title={`${fmtC(r.part_total)} collected via split/partial payments`}
    className="ml-1.5 align-middle inline-block text-[9px] font-bold uppercase tracking-wide text-red-700 bg-red-50 border border-red-200 rounded px-1 py-px">
    part ×{r.part_count}
  </span>
)

export function PaymentSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [mode, setMode] = useState('summary') // summary | details
  const [pmSel, setPmSel] = useState('all')   // payment-mode filter chip
  const { data, loading, error } = useReport(
    () => Promise.all([
      window.api.reports.paymentMethods(range.start, range.end),
      window.api.billing.getByDateRange(range.start, range.end),
    ]), [range])
  const rows = Array.isArray(data?.[0]) ? data[0] : []
  const billRows = Array.isArray(data?.[1]) ? data[1] : []
  const grand = rows.reduce((s, r) => s + r.total, 0)
  const collected = rows.filter(r => r.payment_method !== 'khata').reduce((s, r) => s + r.total, 0)
  const credit = rows.find(r => r.payment_method === 'khata')?.total || 0

  const pmLabel = (m) => m === 'khata' ? 'Khata (credit)' : (m || 'unknown')

  // Mode chips — canonical order first, any extra methods the data adds last.
  const pmMethods = useMemo(() => {
    const have = new Set(billRows.map(b => b.payment_method || 'unknown'))
    const canon = ['cash', 'upi', 'card', 'khata'].filter(m => have.has(m))
    const rest = [...have].filter(m => !canon.includes(m)).sort()
    return [...canon, ...rest]
  }, [billRows])

  // Details — bills grouped by payment mode (part-paid keeps its stored method).
  const pmGroups = useMemo(() => {
    const map = new Map()
    for (const b of billRows) {
      const m = b.payment_method || 'unknown'
      if (pmSel !== 'all' && m !== pmSel) continue
      const g = map.get(m) || { method: m, rows: [], total: 0 }
      g.rows.push(b); g.total += b.grand_total || 0
      map.set(m, g)
    }
    const list = [...map.values()]
    list.forEach(g => g.rows.sort((x, y) => String(y.paid_at || y.created_at || '').localeCompare(String(x.paid_at || x.created_at || ''))))
    return list
  }, [billRows, pmSel])

  const billTime = (b) => String(b.paid_at || b.created_at || '').slice(0, 16) || '—'
  const billCust = (b) => b.customer_name || b.khata_customer_name || '—'

  const doc = mode === 'details'
    ? reportDocMulti({
        title: 'Payment-wise Sales — Details', subtitle: 'Bill-level collection by payment mode',
        meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['Mode', pmSel === 'all' ? 'All' : pmLabel(pmSel)]],
        tables: pmGroups.map((g) => ({
          head: [{ label: pmLabel(g.method) }, { label: 'Time' }, { label: 'Table' }, { label: 'Customer' }, { label: 'Amount', right: true }],
          rows: g.rows.map((b) => [
            `${b.bill_number || '—'}${b.is_voided ? ' (void)' : ''}`,
            billTime(b),
            b.table_number ? `Table ${b.table_number}` : 'Quick',
            billCust(b),
            fmtC(b.grand_total, currency),
          ]),
          foot: [[`${pmLabel(g.method)} — Subtotal`, `${g.rows.length} bill${g.rows.length !== 1 ? 's' : ''}`, '', '', fmtC(g.total, currency)]],
        })).concat([{
          head: [{ label: 'Grand Total' }, { label: '', right: true }],
          rows: [[`${pmGroups.reduce((s, g) => s + g.rows.length, 0)} bills`, fmtC(pmGroups.reduce((s, g) => s + g.total, 0), currency)]],
        }]),
      })
    : reportDoc({
        title: 'Payment-wise Sales', subtitle: 'Collection split by payment mode',
        meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
        head: [{ label: 'Payment Mode' }, { label: 'Bills', right: true }, { label: 'Amount', right: true }, { label: 'Share', right: true }],
        rows: rows.map((r) => [`${r.payment_method === 'khata' ? 'Khata (credit)' : r.payment_method}${r.part_count ? ` — part ×${r.part_count}` : ''}`, r.count, fmtC(r.total, currency), grand ? `${(r.total / grand * 100).toFixed(1)}%` : '—']),
        foot: [['Total', rows.reduce((s, r) => s + r.count, 0), fmtC(grand, currency), '100%']],
      })

  return (
    <ReportShell title="Payment-wise Sales" description="Collection split by payment mode — splits counted per leg, part-paid bills flagged"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Collected', value: fmtC(collected, currency) },
        { label: 'Khata Credit', value: fmtC(credit, currency) },
        { label: 'Bills', value: rows.reduce((s, r) => s + r.count, 0) },
      ]}
      emptyText="No payments in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Collection Mix" desc="Share of total by payment mode">
            <MixDonut data={rows.map(r => ({ name: r.payment_method, value: r.total }))} money={currency} />
          </ChartCard>
          <ChartCard title="Amount per Mode" desc="Collected total per payment mode">
            <BarsChart data={rows.map(r => ({ x: r.payment_method, y: r.total }))} money={currency} color="#0EA5E9" />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>

      {/* Mode toggle + payment-mode chips — drill into one mode's bills */}
      <div className="flex gap-2 mb-2 no-print">
        {[['summary', 'Summary'], ['details', 'Details']].map(([k, label]) => (
          <button key={k} onClick={() => setMode(k)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${mode === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
            {label}
          </button>
        ))}
      </div>
      {mode === 'details' && (
        <div className="flex flex-wrap items-center gap-1.5 mb-4 no-print">
          {[['all', '✓ All'], ...pmMethods.map(m => [m, pmLabel(m)])].map(([k, label]) => (
            <button key={k} onClick={() => setPmSel(k)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize border transition-colors ${pmSel === k ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      {mode === 'summary' ? (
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
              <Td className="capitalize">{r.payment_method === 'khata' ? 'Khata (credit)' : r.payment_method}{partBadge(r)}</Td>
              <Td right>{r.count}</Td>
              <Td right bold>{fmtC(r.total, currency)}</Td>
              <Td right>{grand ? `${(r.total / grand * 100).toFixed(1)}%` : '—'}</Td>
            </tr>
          ))}
        </ReportTable>
      ) : (
        <div className="space-y-5">
          {pmGroups.map((g) => (
            <div key={g.method}>
              <div className="text-xs font-bold text-gray-700 uppercase tracking-wide mb-1.5 capitalize">
                {pmLabel(g.method)}
                <span className="ml-2 font-normal normal-case text-gray-400">· {g.rows.length} bill{g.rows.length !== 1 ? 's' : ''} · {fmtC(g.total, currency)}</span>
              </div>
              <ReportTable
                head={[{ label: 'Bill' }, { label: 'Time' }, { label: 'Table' }, { label: 'Customer' }, { label: 'Amount', right: true }]}
                footer={
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-gray-50">
                      <Td bold>{pmLabel(g.method)} — Subtotal</Td>
                      <Td /><Td /><Td />
                      <Td right bold>{fmtC(g.total, currency)}</Td>
                    </tr>
                  </tfoot>
                }>
                {g.rows.map((b, i) => (
                  <tr key={i} className={`border-b border-gray-100 last:border-0 ${b.is_voided ? 'opacity-50' : ''}`}>
                    <Td><span className="font-mono text-xs font-semibold text-gray-700">{b.bill_number || '—'}{b.is_voided ? ' (void)' : ''}</span></Td>
                    <Td><span className="text-xs text-gray-500">{billTime(b)}</span></Td>
                    <Td><span className="text-xs text-gray-600">{b.table_number ? `Table ${b.table_number}` : 'Quick'}</span></Td>
                    <Td><span className="text-xs text-gray-600">{billCust(b)}</span></Td>
                    <Td right bold>{fmtC(b.grand_total, currency)}</Td>
                  </tr>
                ))}
              </ReportTable>
            </div>
          ))}
          <div className="border-t-2 border-gray-300 pt-3 flex justify-between text-base font-extrabold text-gray-900">
            <span>Grand Total</span>
            <span>{pmGroups.reduce((s, g) => s + g.rows.length, 0)} bills · {fmtC(pmGroups.reduce((s, g) => s + g.total, 0), currency)}</span>
          </div>
        </div>
      )}
    </ReportShell>
  )
}

// ---------- Bill-wise Sales ----------
const BILL_SORTS = [
  { key: 'latest', label: 'Latest First' },
  { key: 'amount', label: 'Amount ↓' },
  { key: 'billno', label: 'Bill No A–Z' },
]

export function BillSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('bills', BILL_SORTS, 'latest')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.billing.getByDateRange(range.start, range.end), [range])
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(r => !q || `${r.bill_number} ${r.table_number || ''} ${r.customer_name || ''}`.toLowerCase().includes(q))
    if (sort === 'amount') list.sort((a, b) => (b.grand_total || 0) - (a.grand_total || 0))
    else if (sort === 'billno') list.sort((a, b) => (a.bill_number || '').localeCompare(b.bill_number || '', undefined, { numeric: true }))
    else list.sort((a, b) => String(b.paid_at || '').localeCompare(String(a.paid_at || '')))
    return list
  }, [data, sort, search])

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
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={BILL_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search bill / table…" />
        </div>
      }
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Sales by Day" desc="Bill totals per day">
            <TrendChart data={timeSeries(rows, { date: r => r.paid_at, value: r => r.grand_total, start: range.start, end: range.end })} money={currency} />
          </ChartCard>
          <ChartCard title="Payment Mix" desc="Share of billed total by mode">
            <MixDonut data={keyTotals(rows, { key: r => r.payment_method || 'other', value: r => r.grand_total, top: 6 })} money={currency} />
          </ChartCard>
        </div>
      }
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
const TABLE_SORTS = [
  { key: 'total', label: 'Total ↓' },
  { key: 'name', label: 'Table A–Z' },
]

export function TableSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('tables', TABLE_SORTS, 'total')
  const [search, setSearch] = useState('')
  const [mode, setMode] = useState('summary') // summary | details (bill list per table)
  const { data, loading, error } = useReport(
    () => window.api.billing.getByDateRange(range.start, range.end), [range])

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const map = new Map()
    for (const b of data || []) {
      const key = b.table_number ? `Table ${b.table_number}` : 'Quick Bill (Takeaway/Delivery)'
      if (q && !key.toLowerCase().includes(q)) continue
      const g = map.get(key) || { table: key, bills: 0, total: 0, rows: [] }
      g.bills += 1; g.total += b.grand_total || 0
      g.rows.push(b)
      map.set(key, g)
    }
    const list = [...map.values()]
    if (sort === 'name') list.sort((a, b) => a.table.localeCompare(b.table, undefined, { numeric: true }))
    else list.sort((a, b) => b.total - a.total)
    // Bill rows newest-first inside each table.
    list.forEach(g => g.rows.sort((x, y) => String(y.paid_at || y.created_at || '').localeCompare(String(x.paid_at || x.created_at || ''))))
    return list
  }, [data, sort, search])

  const billTime = (b) => String(b.paid_at || b.created_at || '').slice(0, 16) || '—'
  const billCust = (b) => b.customer_name || b.khata_customer_name || '—'

  const doc = mode === 'details'
    ? reportDocMulti({
        title: 'Table-wise Sales — Details', subtitle: 'Bill-level sales grouped by table',
        meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
        tables: groups.map((g) => ({
          head: [{ label: g.table }, { label: 'Time' }, { label: 'Customer' }, { label: 'Method' }, { label: 'Amount', right: true }],
          rows: g.rows.map((b) => [
            `${b.bill_number || '—'}${b.is_voided ? ' (void)' : ''}`,
            billTime(b), billCust(b), b.payment_method || '—',
            fmtC(b.grand_total, currency),
          ]),
          foot: [[`${g.table} — Subtotal`, `${g.bills} bill${g.bills !== 1 ? 's' : ''}`, '', '', fmtC(g.total, currency)]],
        })).concat([{
          head: [{ label: 'Grand Total' }, { label: '', right: true }],
          rows: [[`${groups.reduce((s, g) => s + g.bills, 0)} bills`, fmtC(groups.reduce((s, g) => s + g.total, 0), currency)]],
        }]),
      })
    : reportDoc({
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
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={TABLE_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search table…" />
        </div>
      }
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Revenue Mix" desc="Share of sales by table">
            <MixDonut data={keyTotals(groups, { key: g => g.table, value: g => g.total, top: 8 })} money={currency} />
          </ChartCard>
          <ChartCard title="Top Tables" desc="Highest revenue tables">
            <HBarChart data={keyTotals(groups, { key: g => g.table, value: g => g.total, top: 12 })} money={currency} />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>

      {/* Mode toggle — per-table totals vs the bill list under each table */}
      <div className="flex gap-2 mb-4 no-print">
        {[['summary', 'Summary'], ['details', 'Details']].map(([k, label]) => (
          <button key={k} onClick={() => setMode(k)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${mode === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
            {label}
          </button>
        ))}
      </div>

      {mode === 'summary' ? (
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
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <div key={g.table}>
              <div className="text-xs font-bold text-gray-700 uppercase tracking-wide mb-1.5">
                {g.table}
                <span className="ml-2 font-normal normal-case text-gray-400">· {g.bills} bill{g.bills !== 1 ? 's' : ''} · {fmtC(g.total, currency)}</span>
              </div>
              <ReportTable
                head={[{ label: 'Bill' }, { label: 'Time' }, { label: 'Customer' }, { label: 'Method' }, { label: 'Amount', right: true }]}
                footer={
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-gray-50">
                      <Td bold>{g.table} — Subtotal</Td>
                      <Td /><Td /><Td />
                      <Td right bold>{fmtC(g.total, currency)}</Td>
                    </tr>
                  </tfoot>
                }>
                {g.rows.map((b, i) => (
                  <tr key={i} className={`border-b border-gray-100 last:border-0 ${b.is_voided ? 'opacity-50' : ''}`}>
                    <Td><span className="font-mono text-xs font-semibold text-gray-700">{b.bill_number || '—'}{b.is_voided ? ' (void)' : ''}</span></Td>
                    <Td><span className="text-xs text-gray-500">{billTime(b)}</span></Td>
                    <Td><span className="text-xs text-gray-600">{billCust(b)}</span></Td>
                    <Td><span className="text-xs font-semibold uppercase text-gray-500">{b.payment_method || '—'}</span></Td>
                    <Td right bold>{fmtC(b.grand_total, currency)}</Td>
                  </tr>
                ))}
              </ReportTable>
            </div>
          ))}
          <div className="border-t-2 border-gray-300 pt-3 flex justify-between text-base font-extrabold text-gray-900">
            <span>Grand Total</span>
            <span>{groups.reduce((s, g) => s + g.bills, 0)} bills · {fmtC(groups.reduce((s, g) => s + g.total, 0), currency)}</span>
          </div>
        </div>
      )}
    </ReportShell>
  )
}

// ---------- Area-wise Sales (floor segment) ----------
const AREA_SORTS = [
  { key: 'total', label: 'Total ↓' },
  { key: 'name', label: 'Area A–Z' },
]

export function AreaSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('area', AREA_SORTS, 'total')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.billing.getByDateRange(range.start, range.end), [range])

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const map = new Map()
    for (const b of data || []) {
      // Bills on a table take its floor; counter/quick bills (no table)
      // collect under one bucket — same split as the table report.
      const key = b.floor_name || 'Counter / Quick'
      if (q && !key.toLowerCase().includes(q)) continue
      const g = map.get(key) || { area: key, bills: 0, total: 0 }
      g.bills += 1; g.total += b.grand_total || 0
      map.set(key, g)
    }
    const list = [...map.values()]
    if (sort === 'name') list.sort((a, b) => a.area.localeCompare(b.area, undefined, { numeric: true }))
    else list.sort((a, b) => b.total - a.total)
    return list
  }, [data, sort, search])

  const doc = reportDoc({
    title: 'Area-wise Sales', subtitle: 'Sales grouped by floor/area; counter bills kept separate',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Area' }, { label: 'Bills', right: true }, { label: 'Total', right: true }],
    rows: groups.map((g) => [g.area, g.bills, fmtC(g.total, currency)]),
    foot: [['Grand Total', groups.reduce((s, g) => s + g.bills, 0), fmtC(groups.reduce((s, g) => s + g.total, 0), currency)]],
  })

  return (
    <ReportShell title="Area-wise Sales" description="Sales grouped by floor/area; counter bills kept separate"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Areas', value: groups.length },
        { label: 'Bills', value: groups.reduce((s, g) => s + g.bills, 0) },
        { label: 'Total', value: fmtC(groups.reduce((s, g) => s + g.total, 0), currency) },
      ]}
      emptyText="No bills in this range"
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={AREA_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search area…" />
        </div>
      }
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Revenue Mix" desc="Share of sales by area">
            <MixDonut data={keyTotals(groups, { key: g => g.area, value: g => g.total, top: 8 })} money={currency} />
          </ChartCard>
          <ChartCard title="Area Totals" desc="Sales per floor / area">
            <HBarChart data={keyTotals(groups, { key: g => g.area, value: g => g.total, top: 10 })} money={currency} />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Area' }, { label: 'Bills', right: true }, { label: 'Total', right: true }]}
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
            <Td>{g.area}</Td>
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
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(() => window.api.shifts.getHistory(), [])
  const shifts = (Array.isArray(data) ? data : []).filter(s => {
    const d = String(s.opening_time || '').slice(0, 10)
    return (!range.start || d >= range.start) && (!range.end || d <= range.end)
  })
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
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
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
      emptyText="No shifts recorded in this range"
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Shifts per Day" desc="Shifts opened per day">
            <BarsChart data={timeSeries(shifts, { date: s => s.opening_time, value: () => 1, start: range.start, end: range.end })} color="#8B5CF6" />
          </ChartCard>
          <ChartCard title="Selected Shift — Payment Mix" desc={selected ? `Payment split for ${selected.shift_name || `Shift #${selected.id}`}` : 'Pick a shift in the table to fill this'}>
            {stats?.payment_breakdown?.length
              ? <MixDonut data={stats.payment_breakdown.map(p => ({ name: p.payment_method, value: Number(p.total) || 0 }))} money={currency} />
              : <ChartEmpty text="Pick a shift row to see its payment mix" />}
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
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
const MARGIN_SORTS = [
  { key: 'margin', label: 'Margin ↓' },
  { key: 'revenue', label: 'Revenue ↓' },
  { key: 'brand', label: 'Brand A–Z' },
  { key: 'size', label: 'Size (ml) ↑' },
  { key: 'units', label: 'Units Sold ↓' },
]

export function LiquorMarginPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('margin', MARGIN_SORTS, 'margin')
  const [search, setSearch] = useState('')
  // TP/NTP channel filter — same pool semantics as Brand-wise Sales.
  const [chan, setChan] = useState('all')
  const [costSheet, setCostSheet] = useState(false)
  // Bumping tick re-runs the report — cost saves reprice sales going forward.
  const [tick, setTick] = useState(0)
  const { data, loading, error } = useReport(
    () => window.api.reports.liquorMargin(range.start, range.end), [range, tick])
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(r => !q || (r.item_name || '').toLowerCase().includes(q) || (r.brand_name || '').toLowerCase().includes(q))
      .filter(r => chan === 'all' || r.channel === chan)
    // Fold within each channel separately — TP and NTP stock of the same
    // brand can cost differently, so their margins must never blend. Each
    // folded brand carries its channel through as a row tag.
    const foldCfg = {
      name: r => r.item_name,
      ml: r => Number(r.bottle_size_ml) || mlFromName(r.item_name),
      qty: r => r.units_sold,
      amt: r => r.revenue,
      extra: (b, r) => {
        b.cost = (b.cost || 0) + (r.total_cost || 0)
        b.margin = (b.margin || 0) + (r.total_margin || 0)
        b.mrpTotal = (b.mrpTotal || 0) + (r.total_mrp || 0)
        b.mrpMargin = (b.mrpMargin || 0) + (r.mrp_margin || 0)
        b.costKnown = b.costKnown || !!r.costKnown
        b.ml = (b.ml || 0) + (r.ml_sold || 0)
        // NOTE: accBtl itself accumulates ml_sold/bottle_size into b.btlEq —
        // do not add it here as well or every per-bottle rate halves.
        accBtl(b, r, 'units_sold')
      },
    }
    const parts = new Map()
    for (const r of list) {
      const c = r.channel || ''
      if (!parts.has(c)) parts.set(c, [])
      parts.get(c).push(r)
    }
    const brands = []
    for (const [c, rowsC] of parts) {
      for (const b of foldBrands(rowsC, foldCfg)) {
        b.channel = c || null
        brands.push(b)
      }
    }
    const minMl = (b) => b.sizes.length ? Math.min(...b.sizes.map(s => s.ml)) : Number.MAX_SAFE_INTEGER
    const CMP = {
      brand: (a, b) => a.label.localeCompare(b.label) || String(a.channel).localeCompare(String(b.channel)),
      size: (a, b) => minMl(a) - minMl(b) || a.label.localeCompare(b.label),
      revenue: (a, b) => b.revenue - a.revenue,
      units: (a, b) => btlEffQ(b) - btlEffQ(a),
      margin: (a, b) => (b.margin || 0) - (a.margin || 0),
    }
    return brands.sort(CMP[sort] || CMP.margin)
  }, [data, sort, search, chan])

  // Per-bottle-equivalent rates — weighted across the brand's size mix.
  const buyBtl = (r) => r.costKnown && r.btlEq > 0 ? r.cost / r.btlEq : null
  const mrpBtl = (r) => r.btlEq > 0 ? r.mrpTotal / r.btlEq : null
  const saleBtl = (r) => r.btlEq > 0 ? r.revenue / r.btlEq : null
  const mgnPct = (r) => r.costKnown && r.revenue > 0 ? (r.margin / r.revenue) * 100 : null
  const chanTag = (r) => r.channel ? ` (${r.channel.toUpperCase()})` : ''

  const doc = reportDoc({
    title: 'Liquor Margin', subtitle: 'Per-item liquor revenue, cost, MRP and margin — cost/MRP as-of sale date',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Brand' }, { label: 'Sizes (ml×units)' }, { label: 'Qty (btl)', right: true }, { label: 'Buy/btl', right: true }, { label: 'MRP/btl', right: true }, { label: 'Sale/btl', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }, { label: 'Mgn %', right: true }],
    rows: rows.map((r) => [r.label + chanTag(r), sizesText(r), btlQtyText(r),
      buyBtl(r) != null ? fmtC(buyBtl(r), currency) : '—',
      mrpBtl(r) != null ? fmtC(mrpBtl(r), currency) : '—',
      saleBtl(r) != null ? fmtC(saleBtl(r), currency) : '—',
      fmtC(r.revenue, currency),
      r.costKnown ? fmtC(r.cost, currency) : '—',
      r.costKnown ? fmtC(r.margin, currency) : '—',
      mgnPct(r) != null ? `${mgnPct(r).toFixed(1)}%` : '—']),
  })

  return (
    <ReportShell title="Liquor Margin" description="Per-brand liquor revenue, cost, MRP and margin — sizes folded. Cost/MRP resolved as-of each sale date; edits never reprice past sales."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Revenue', value: fmtC(rows.reduce((s, r) => s + (r.revenue || 0), 0), currency) },
        { label: 'Cost', value: fmtC(rows.reduce((s, r) => s + (r.cost || 0), 0), currency) },
        { label: 'Margin', value: fmtC(rows.reduce((s, r) => s + (r.margin || 0), 0), currency), tone: rows.reduce((s, r) => s + (r.margin || 0), 0) >= 0 ? 'good' : 'bad' },
        { label: 'MRP − Sale', value: fmtC(rows.reduce((s, r) => s + (r.mrpMargin || 0), 0), currency), tone: rows.reduce((s, r) => s + (r.mrpMargin || 0), 0) >= 0 ? 'good' : 'bad' },
      ]}
      emptyText="No liquor sales in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Margin by Brand" desc="Top brands by margin earned">
            <HBarChart data={keyTotals(rows, { key: r => r.label, value: r => r.margin, top: 12 })} money={currency} color="#10B981" />
          </ChartCard>
          <ChartCard title="Revenue Mix" desc="Share of liquor revenue by brand">
            <MixDonut data={keyTotals(rows, { key: r => r.label, value: r => r.revenue, top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          {/* Channel filter — TP/NTP margins never blend across pools. */}
          <div className="flex rounded-lg border border-gray-200 overflow-hidden">
            {[['all', 'All'], ['tp', 'TP'], ['ntp', 'NTP']].map(([v, lbl]) => (
              <button key={v} type="button" onClick={() => setChan(v)}
                title={v === 'all' ? 'Both channels, split per row' : `Only ${lbl}-sourced sales — unattributed rows hidden`}
                className={`px-2.5 py-1.5 text-[11px] font-extrabold tracking-wide transition-colors ${
                  chan === v
                    ? v === 'tp' ? 'bg-amber-500 text-white' : v === 'ntp' ? 'bg-violet-500 text-white' : 'bg-slate-600 text-white'
                    : 'text-gray-500 hover:bg-gray-50'
                }`}>{lbl}</button>
            ))}
          </div>
          <SortBar options={MARGIN_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search item / brand…" />
          <button type="button" onClick={() => setCostSheet(true)}
            title="Bulk-enter purchase costs for every liquor brand in one grid — closes the NO COST gaps"
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold hover:bg-emerald-700">
            Fix costs
          </button>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <CostWorksheetModal isOpen={costSheet} onClose={() => setCostSheet(false)} onSaved={() => setTick(t => t + 1)} />
      <ReportTable
        head={[{ label: 'Brand' }, { label: 'Sizes (ml×units)' }, { label: 'Qty (btl)', right: true }, { label: 'Buy/btl', right: true }, { label: 'MRP/btl', right: true }, { label: 'Sale/btl', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }, { label: 'Mgn %', right: true }]}>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>
              <span className="flex items-center gap-1.5">
                {r.label}
                {r.channel === 'tp' && <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[9px] font-extrabold uppercase" title="Sold from excise-tracked (TP) stock — costed at TP purchase rates">TP</span>}
                {r.channel === 'ntp' && <span className="px-1 py-0.5 rounded bg-violet-100 text-violet-700 text-[9px] font-extrabold uppercase" title="Sold from non-TP (exempt) stock — costed at NTP purchase rates">NTP</span>}
                {!r.costKnown && <span className="px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-bold uppercase" title="No cost rate anywhere for this brand — enter it via the cost worksheet or a purchase">No cost</span>}
              </span>
            </Td>
            <Td><span className="text-gray-500 text-[11px]">{sizesText(r)}</span></Td>
            <Td right>{btlQtyCell(r)}</Td>
            <Td right className="text-gray-600">{buyBtl(r) != null ? fmtC(buyBtl(r), currency) : <span className="text-gray-300">—</span>}</Td>
            <Td right className="text-gray-500">{mrpBtl(r) != null ? fmtC(mrpBtl(r), currency) : '—'}</Td>
            <Td right className="text-gray-600">{saleBtl(r) != null ? fmtC(saleBtl(r), currency) : '—'}</Td>
            <Td right>{fmtC(r.revenue, currency)}</Td>
            <Td right>{r.costKnown ? fmtC(r.cost, currency) : <span className="text-gray-300" title="No purchase cost recorded for this item">—</span>}</Td>
            <Td right className={`font-bold ${Number(r.margin) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{r.costKnown ? fmtC(r.margin, currency) : <span className="text-gray-300">—</span>}</Td>
            <Td right className={`font-bold ${(mgnPct(r) ?? 0) >= 20 ? 'text-emerald-600' : (mgnPct(r) ?? 0) >= 0 ? 'text-amber-600' : 'text-red-600'}`}>{mgnPct(r) != null ? `${mgnPct(r).toFixed(1)}%` : <span className="text-gray-300">—</span>}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Stock Profit Projection ----------
// Sealed bottles only. "If today's bar stock sells out, what do we earn?"
// One Sell column — resolves menu price → last billed → MRP, always carrying
// its source badge so nothing substitutes silently. Backend ships raw inputs.
const PROJ_SORTS = [
  { key: 'margin', label: 'Proj. Margin ↓' },
  { key: 'monthly', label: 'Monthly ₹ ↓' },
  { key: 'brand', label: 'Brand A–Z' },
  { key: 'stock', label: 'Stock ↓' },
  { key: 'days', label: 'Clears soonest' },
]

export function ProjectedMarginPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const [lb, setLb] = useState(30)
  const [showEmpty, setShowEmpty] = useState(false)
  const [sort, setSort] = useReportSort('projmargin', PROJ_SORTS, 'margin')
  const [search, setSearch] = useState('')
  // priceOv[item_id] = { mrp?, cost? } — operator-entered rates applied live;
  // also written to inventory_items via inventory:update so they persist.
  const [priceOv, setPriceOv] = useState({})
  const [edit, setEdit] = useState(null)  // { id, field: 'mrp'|'cost' }
  const [editVal, setEditVal] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.projectedMargin(lb), [lb])

  const saveRate = async (itemId, field, v) => {
    if (!(v > 0) || !itemId) return
    try {
      const r = await window.api.inventory.update(itemId, field === 'mrp' ? { mrp: v } : { cost_per_unit: v })
      if (r?.success) {
        toast.success(field === 'mrp' ? 'MRP saved to stock' : 'Cost rate saved to stock')
        setPriceOv(o => ({ ...o, [itemId]: { ...o[itemId], [field]: v } }))
      } else toast.error(r?.error || 'Save failed')
    } catch (e) { toast.error(e.message) }
  }

  const rows = useMemo(() => {
    const items = data?.items || []
    const out = items.map((r) => {
      // Sell price — MRP first per client rule: the legal/recorded MRP prices
      // the projection, then configured menu/tier price, then last billed.
      const mrpO = priceOv[r.item_id]?.mrp
      const mrp = mrpO != null ? mrpO : Number(r.mrp) || 0
      const sell = mrp > 0 ? { v: mrp, src: 'MRP' }
        : Number(r.mrp_tier_price) > 0 ? { v: Number(r.mrp_tier_price), src: 'MRP' }
        : Number(r.sell_price_menu) > 0 ? { v: Number(r.sell_price_menu), src: 'menu' }
        : Number(r.last_sold) > 0 ? { v: Number(r.last_sold), src: 'sold' } : null
      const priced = !!sell
      const costO = priceOv[r.item_id]?.cost
      const costCpu = costO != null ? costO : Number(r.cost_per_unit) || 0
      const buyRate = Number(r.last_buy_rate) > 0 ? Number(r.last_buy_rate)
        : costCpu > 0 ? costCpu : null
      const buySrc = Number(r.last_buy_rate) > 0 ? 'purchase' : buyRate != null ? 'cost' : 'none'
      const stock = Number(r.stock) || 0
      const stockCost = buyRate != null ? stock * buyRate : null
      const projRev = priced ? stock * sell.v : null
      const margin = priced && stockCost != null ? projRev - stockCost : null
      const pct = projRev > 0 && margin != null ? (margin / projRev) * 100 : null
      const perDay = (Number(r.units_lb) || 0) / (data?.lookbackDays || lb)
      const daysToClear = perDay > 0 ? stock / perDay : stock > 0 ? Infinity : 0
      const monthlyProfit = priced && buyRate != null
        ? Math.min(stock, perDay * 30) * (sell.v - buyRate) : null
      return { ...r, sell, priced, buyRate, buySrc, stock, stockCost, projRev, margin, pct, daysToClear, monthlyProfit, mrpEff: mrp }
    })
    const q = search.trim().toLowerCase()
    const list = out.filter(r =>
      (showEmpty || r.stock >= 0.05) && (!q || (r.name || '').toLowerCase().includes(q)))
    const CMP = {
      margin: (a, b) => (b.margin ?? -Infinity) - (a.margin ?? -Infinity),
      monthly: (a, b) => (b.monthlyProfit ?? -Infinity) - (a.monthlyProfit ?? -Infinity),
      brand: (a, b) => (a.name || '').localeCompare(b.name || ''),
      stock: (a, b) => b.stock - a.stock,
      days: (a, b) => a.daysToClear - b.daysToClear,
    }
    return list.sort(CMP[sort] || CMP.margin)
  }, [data, lb, showEmpty, search, sort, priceOv])

  // Fractional stock → whole bottles + open-bottle ml (pegs already poured).
  const stockCell = (r) => {
    const sizeMl = Number(r.bottle_size_ml) || 0
    const whole = Math.floor(r.stock + 1e-9)
    const openMl = sizeMl > 0 ? Math.round((r.stock - whole) * sizeMl) : 0
    return openMl >= 1 ? `${whole} + ${openMl}ml` : (r.stock % 1 === 0 ? String(r.stock) : r.stock.toFixed(1))
  }
  const rateEdit = (r, field) => (
    <span className="flex items-center justify-end gap-1">
      <input autoFocus type="number" min="0" step="0.01" value={editVal}
        onChange={(e) => setEditVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { setEdit(null); saveRate(r.item_id, field, parseFloat(editVal)) } if (e.key === 'Escape') setEdit(null) }}
        placeholder={field === 'mrp' ? 'MRP' : 'Cost'}
        className="w-20 px-1.5 py-0.5 text-right border border-amber-400 rounded text-[11px] font-bold outline-none" />
      <button onClick={() => { setEdit(null); saveRate(r.item_id, field, parseFloat(editVal)) }}
        className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold hover:bg-amber-600">Save</button>
    </span>
  )

  const tot = rows.reduce((a, r) => ({
    cost: a.cost + (r.stockCost || 0), rev: a.rev + (r.projRev || 0),
    margin: a.margin + (r.margin || 0), unpriced: a.unpriced + (r.priced ? 0 : 1),
  }), { cost: 0, rev: 0, margin: 0, unpriced: 0 })
  const sellCell = (r) => r.priced ? `${fmtC(r.sell.v, currency)} ${r.sell.src}` : 'NOT PRICED'

  const doc = reportDoc({
    title: 'Stock Profit Projection', subtitle: `Sealed bottles — projected revenue & margin if today's stock sells out. Pace: last ${data?.lookbackDays || lb} days.`,
    landscape: true,
    meta: [['As of', fmtDate(new Date().toISOString())], ['Pace', `${data?.lookbackDays || lb} days`]],
    head: [{ label: 'Brand' }, { label: 'Stock', right: true }, { label: 'Buy ₹', right: true }, { label: 'Stock Cost', right: true }, { label: 'Sell ₹', right: true }, { label: 'Proj. Revenue', right: true }, { label: 'Proj. Margin', right: true }, { label: 'Monthly ₹', right: true }],
    rows: rows.map((r) => [r.name, stockCell(r),
      r.buyRate != null ? `${fmtC(r.buyRate, currency)}${r.buySrc === 'cost' ? ' (cost)' : ''}` : 'NO COST',
      r.stockCost != null ? fmtC(r.stockCost, currency) : '—',
      sellCell(r),
      r.projRev != null ? fmtC(r.projRev, currency) : '—',
      r.margin != null ? `${fmtC(r.margin, currency)}${r.pct != null ? ` · ${r.pct.toFixed(0)}%` : ''}` : '—',
      r.monthlyProfit != null ? fmtC(r.monthlyProfit, currency) : '—']),
    foot: [['Grand Total', '', '', fmtC(tot.cost, currency), '', fmtC(tot.rev, currency), fmtC(tot.margin, currency), '']],
  })

  return (
    <ReportShell title="Stock Profit Projection"
      description="If today's sealed bar stock sells out — projected revenue, margin & monthly earn-out per brand. Sell price source is tagged in the cell."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Stock Cost', value: fmtC(tot.cost, currency) },
        { label: 'Proj. Revenue', value: fmtC(tot.rev, currency) },
        { label: 'Proj. Margin', value: fmtC(tot.margin, currency), tone: tot.margin >= 0 ? 'good' : 'bad' },
        ...(tot.unpriced ? [{ label: 'Not Priced', value: tot.unpriced, tone: 'warn' }] : []),
      ]}
      emptyText="No liquor stock to project — check Show empty or Bar Stock"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Projected Revenue" desc="If today's stock sells out — top brands">
            <HBarChart data={keyTotals(rows.filter(r => r.projRev != null), { key: r => r.name, value: r => r.projRev, top: 12 })} money={currency} />
          </ChartCard>
          <ChartCard title="Projected Margin" desc="Sell-out margin per brand">
            <HBarChart data={keyTotals(rows.filter(r => r.margin != null), { key: r => r.name, value: r => r.margin, top: 12 })} money={currency} color="#10B981" />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-lg border border-gray-200 overflow-hidden">
            {[30, 60, 90].map(d => (
              <button key={d} onClick={() => setLb(d)}
                className={`px-3 py-1.5 text-xs font-semibold ${lb === d ? 'bg-gray-800 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                {d}d
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 cursor-pointer select-none">
            <input type="checkbox" checked={showEmpty} onChange={e => setShowEmpty(e.target.checked)} className="rounded" />
            Show empty
          </label>
          <SortBar options={PROJ_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search brand…" />
        </div>
      }
      doc={doc} dateTag={`proj_${lb}d`}>
      <ReportTable
        head={[{ label: 'Brand' }, { label: 'Stock', right: true }, { label: 'Buy ₹', right: true }, { label: 'Stock Cost', right: true }, { label: 'Sell ₹', right: true }, { label: 'Proj. Revenue', right: true }, { label: 'Proj. Margin', right: true }, { label: `Pace ${lb}d`, right: true }, { label: 'Monthly ₹', right: true }]}
        footer={<tfoot><tr className="border-t-2 border-gray-200 bg-gray-50">
          <td colSpan={3} className="py-2 pr-3 font-bold text-gray-900">Grand Total</td>
          <td className="py-2 pr-3 text-right font-bold text-gray-900">{fmtC(tot.cost, currency)}</td>
          <td className="py-2 pr-3" />
          <td className="py-2 pr-3 text-right font-bold text-gray-900">{fmtC(tot.rev, currency)}</td>
          <td className="py-2 pr-3 text-right font-bold text-gray-900">{fmtC(tot.margin, currency)}</td>
          <td colSpan={2} className="py-2 pr-3" />
        </tr></tfoot>}>
        {rows.map((r) => (
          <tr key={r.item_id} className="border-b border-gray-100 last:border-0">
            <Td>
              <span className="flex items-center gap-1.5">
                {r.name}
                {!r.priced && <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase" title="No menu price, no billed rate, no MRP — link a bottle on the menu or set an MRP">Not priced</span>}
                {r.buySrc === 'none' && <span className="px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase" title="No purchase rate and no cost/unit — margin unknown">No cost</span>}
              </span>
            </Td>
            <Td right>{stockCell(r)}</Td>
            <Td right className="text-gray-500">
              {edit?.id === r.item_id && edit?.field === 'cost' ? rateEdit(r, 'cost')
                : r.buyRate != null ? (
                  <button onClick={() => { setEdit({ id: r.item_id, field: 'cost' }); setEditVal(String(r.buyRate)) }}
                    className="hover:text-amber-700" title="Buy rate — click to correct">
                    {fmtC(r.buyRate, currency)}{r.buySrc === 'cost' && <span className="text-[9px] text-gray-400"> cost</span>}
                  </button>
                ) : (
                  <button onClick={() => { setEdit({ id: r.item_id, field: 'cost' }); setEditVal('') }}
                    className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase hover:bg-rose-200"
                    title="No purchase rate and no cost/unit — click to enter the bottle cost">+Cost</button>
                )}
            </Td>
            <Td right className="text-gray-500">{r.stockCost != null ? fmtC(r.stockCost, currency) : '—'}</Td>
            <Td right>
              {edit?.id === r.item_id && edit?.field === 'mrp' ? rateEdit(r, 'mrp')
                : r.priced ? (
                  <span className="inline-flex flex-col items-end leading-tight">
                    <button onClick={() => { setEdit({ id: r.item_id, field: 'mrp' }); setEditVal(r.mrpEff > 0 ? String(r.mrpEff) : '') }}
                      className="hover:text-amber-700" title="Sell price — click to set the bottle MRP">
                      {fmtC(r.sell.v, currency)} <span className="text-[9px] font-bold uppercase text-gray-400">{r.sell.src}</span>
                    </button>
                    {r.mrpEff <= 0 && <span className="text-[10px] text-gray-400">no MRP set</span>}
                  </span>
                ) : (
                  <button onClick={() => { setEdit({ id: r.item_id, field: 'mrp' }); setEditVal('') }}
                    className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase hover:bg-amber-200"
                    title="No price found — click to enter the bottle MRP">+MRP</button>
                )}
            </Td>
            <Td right>{r.projRev != null ? fmtC(r.projRev, currency) : '—'}</Td>
            <Td right>
              {r.margin != null ? (
                <span className={`font-bold ${r.margin >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  {fmtC(r.margin, currency)}{r.pct != null && <span className="text-[10px] font-semibold text-gray-400"> · {r.pct.toFixed(0)}%</span>}
                </span>
              ) : '—'}
            </Td>
            <Td right className="text-gray-500">
              {(r.units_lb || 0) > 0
                ? <span>{r.units_lb % 1 === 0 ? r.units_lb : Number(r.units_lb).toFixed(1)} sold{r.stock > 0 ? ` · ${r.daysToClear === Infinity ? '∞' : `${Math.ceil(r.daysToClear)}d left`}` : ''}</span>
                : r.stock > 0 ? <span className="text-gray-400">no sales · ∞</span> : '—'}
            </Td>
            <Td right className={`font-semibold ${r.monthlyProfit == null ? 'text-gray-400' : r.monthlyProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{r.monthlyProfit != null ? fmtC(r.monthlyProfit, currency) : '—'}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Brand-wise Sales ----------
// 'register' = excise-register layout: size segment (180/375/750…) → brand
// A–Z inside each segment — matches how the client reads stock registers.
const BRAND_SORTS = [
  { key: 'register', label: 'Register (Size → Brand)' },
  { key: 'revenue', label: 'Revenue ↓' },
  { key: 'brand', label: 'Brand A–Z' },
  { key: 'units', label: 'Units ↓' },
]

export function BrandSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('brand', BRAND_SORTS, 'register')
  const [search, setSearch] = useState('')
  // TP/NTP channel filter — rows are channel-split by the backend (excise
  // pool replay); unattributed drift rows only show in the 'all' view.
  const [chan, setChan] = useState('all')
  // ov[invId] = { mrp?, cost? } — operator-entered rates, applied live and
  // persisted to inventory_items via inventory:update.
  const [ov, setOv] = useState({})
  const [edit, setEdit] = useState(null)  // { id, field: 'mrp'|'cost' }
  const [editVal, setEditVal] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.liquorMargin(range.start, range.end), [range])

  const saveRate = async (invId, field, v) => {
    if (!(v > 0) || !invId) return
    try {
      const r = await window.api.inventory.update(invId, field === 'mrp' ? { mrp: v } : { cost_per_unit: v })
      if (r?.success) {
        toast.success(field === 'mrp' ? 'MRP saved to stock' : 'Cost rate saved to stock')
        setOv(o => ({ ...o, [invId]: { ...o[invId], [field]: v } }))
      } else toast.error(r?.error || 'Save failed')
    } catch (e) { toast.error(e.message) }
  }

  // Group by brand + bottle size + channel — TP and NTP purchases of the
  // same brand can cost differently, so their margins never blend.
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const map = new Map()
    for (const r of data || []) {
      if (q && !(r.brand_name || '').toLowerCase().includes(q)) continue
      if (chan !== 'all' && r.channel !== chan) continue
      const key = `${r.brand_name || 'Other'}|${r.bottle_size_ml || 0}|${r.channel || ''}`
      const g = map.get(key) || { brand: r.brand_name || 'Other', size: r.bottle_size_ml || 0, channel: r.channel || null, units: 0, ml: 0, revenue: 0, cost: 0, margin: 0, mrp: 0, invId: null, noCost: true }
      g.units += r.units_sold || 0; g.ml += r.ml_sold || 0
      g.revenue += r.revenue || 0
      g.cost += r.total_cost || 0; g.margin += r.total_margin || 0
      if (Number(r.mrp) > 0) g.mrp = Number(r.mrp)
      g.invId = g.invId || r.inventory_item_id
      if (Number(r.cost_per_unit) > 0 || Number(r.buy_rate) > 0) g.noCost = false
      map.set(key, g)
    }
    const list = [...map.values()]
    // Operator-entered rates apply on top: cost re-prices the whole group
    // at cpu × ml / bottle ml (matches the backend cost formula exactly).
    for (const g of list) {
      const o = g.invId != null ? ov[g.invId] : null
      if (!o) continue
      if (o.mrp > 0) g.mrp = o.mrp
      if (o.cost > 0 && g.size > 0) { g.cost = (g.ml / g.size) * o.cost; g.margin = g.revenue - g.cost; g.noCost = false }
    }
    if (sort === 'brand') list.sort((a, b) => a.brand.localeCompare(b.brand) || a.size - b.size)
    else if (sort === 'units') list.sort((a, b) => b.units - a.units)
    else if (sort === 'register') list.sort((a, b) => a.size - b.size || a.brand.localeCompare(b.brand) || String(a.channel).localeCompare(String(b.channel)))
    else list.sort((a, b) => b.revenue - a.revenue)
    return list
  }, [data, sort, search, ov, chan])

  // Bottle-equivalents: peg ml sold ÷ bottle size — the register reads
  // bottles, not peg counts. Whole-bottle groups keep the raw count.
  const unitsCell = (g) => {
    const btlEq = g.size > 0 ? g.ml / g.size : g.units
    return btlEq !== g.units
      ? <span title={`${g.units} pours/bottles sold`}>{btlEq.toFixed(2)} <span className="text-[9px] font-bold uppercase text-gray-400">btl</span></span>
      : <span>{g.units}</span>
  }
  const rateEdit = (g, field) => (
    <span className="flex items-center justify-end gap-1">
      <input autoFocus type="number" min="0" step="0.01" value={editVal}
        onChange={(e) => setEditVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { setEdit(null); saveRate(g.invId, field, parseFloat(editVal)) } if (e.key === 'Escape') setEdit(null) }}
        placeholder={field === 'mrp' ? 'MRP' : 'Cost'}
        className="w-20 px-1.5 py-0.5 text-right border border-amber-400 rounded text-[11px] font-bold outline-none" />
      <button onClick={() => { setEdit(null); saveRate(g.invId, field, parseFloat(editVal)) }}
        className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold hover:bg-amber-600">Save</button>
    </span>
  )

  const doc = reportDoc({
    title: 'Brand-wise Sales', subtitle: 'Liquor sales grouped by brand',
    landscape: true,
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Brand' }, { label: 'Size', right: true }, { label: 'MRP', right: true }, { label: 'Units Sold', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }],
    rows: groups.map((g) => {
      const btlEq = g.size > 0 ? g.ml / g.size : g.units
      return [g.channel ? `${g.brand} (${g.channel.toUpperCase()})` : g.brand, g.size ? `${g.size}ml` : '—', g.mrp > 0 ? fmtC(g.mrp, currency) : '—',
        btlEq !== g.units ? `${btlEq.toFixed(2)} btl (${g.units})` : g.units,
        fmtC(g.revenue, currency), fmtC(g.cost, currency), fmtC(g.margin, currency)]
    }),
    foot: [['Total', '', '', groups.reduce((s, g) => s + g.units, 0), fmtC(groups.reduce((s, g) => s + g.revenue, 0), currency), fmtC(groups.reduce((s, g) => s + g.cost, 0), currency), fmtC(groups.reduce((s, g) => s + g.margin, 0), currency)]],
  })

  return (
    <ReportShell title="Brand-wise Sales" description="Liquor sales grouped by brand"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Brands', value: new Set(groups.map(g => g.brand)).size },
        { label: 'Units', value: groups.reduce((s, g) => s + g.units, 0) },
        { label: 'Revenue', value: fmtC(groups.reduce((s, g) => s + g.revenue, 0), currency) },
      ]}
      emptyText="No liquor sales in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Revenue Mix" desc="Share of liquor revenue by brand">
            <MixDonut data={keyTotals(groups, { key: g => g.brand, value: g => g.revenue, top: 8 })} money={currency} />
          </ChartCard>
          <ChartCard title="Top Brands" desc="Highest revenue brands">
            <HBarChart data={keyTotals(groups, { key: g => g.brand, value: g => g.revenue, top: 12 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          {/* Channel filter — TP/NTP stock of the same brand can carry
              different purchase prices; margins never blend across pools. */}
          <div className="flex rounded-lg border border-gray-200 overflow-hidden">
            {[['all', 'All'], ['tp', 'TP'], ['ntp', 'NTP']].map(([v, lbl]) => (
              <button key={v} type="button" onClick={() => setChan(v)}
                title={v === 'all' ? 'Both channels, split per row' : `Only ${lbl}-sourced sales — unattributed rows hidden`}
                className={`px-2.5 py-1.5 text-[11px] font-extrabold tracking-wide transition-colors ${
                  chan === v
                    ? v === 'tp' ? 'bg-amber-500 text-white' : v === 'ntp' ? 'bg-violet-500 text-white' : 'bg-slate-600 text-white'
                    : 'text-gray-500 hover:bg-gray-50'
                }`}>{lbl}</button>
            ))}
          </div>
          <SortBar options={BRAND_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search brand…" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Brand' }, { label: 'Size', right: true }, { label: 'MRP', right: true }, { label: 'Units Sold', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td>
              <Td />
              <Td />
              <Td right bold>{groups.reduce((s, g) => s + g.units, 0)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.revenue, 0), currency)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.cost, 0), currency)}</Td>
              <Td right bold>{fmtC(groups.reduce((s, g) => s + g.margin, 0), currency)}</Td>
            </tr>
          </tfoot>
        }>
        {groups.map((g, i) => {
          // Register view: section header row when the size segment changes
          const showSeg = sort === 'register' && (i === 0 || groups[i - 1].size !== g.size)
          return (
            <React.Fragment key={i}>
              {showSeg && (
                <tr className="bg-violet-50/60">
                  <td colSpan={7} className="py-1.5 pr-3 text-[11px] font-extrabold uppercase tracking-widest text-violet-700">
                    {g.size ? `${g.size} ml` : 'Other size'}
                  </td>
                </tr>
              )}
              <tr className="border-b border-gray-100 last:border-0">
                <Td>
                  <span className="flex items-center gap-1.5">
                    {g.brand}
                    {g.channel === 'tp' && <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[9px] font-extrabold uppercase" title="Sold from excise-tracked (TP) stock — costed at TP purchase rates">TP</span>}
                    {g.channel === 'ntp' && <span className="px-1 py-0.5 rounded bg-violet-100 text-violet-700 text-[9px] font-extrabold uppercase" title="Sold from non-TP (exempt) stock — costed at NTP purchase rates">NTP</span>}
                    {g.noCost && <span className="px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase" title="No cost rate on this SKU — margin is overstated">No cost</span>}
                  </span>
                </Td>
                <Td right className="text-gray-500">{g.size ? `${g.size}ml` : '—'}</Td>
                <Td right className="text-gray-500">
                  {edit?.id === g.invId && edit?.field === 'mrp' ? rateEdit(g, 'mrp')
                    : g.mrp > 0 ? (
                      <button onClick={() => { setEdit({ id: g.invId, field: 'mrp' }); setEditVal(String(g.mrp)) }}
                        className="hover:text-amber-700" title="Bottle MRP — click to correct">{fmtC(g.mrp, currency)}</button>
                    ) : g.invId != null ? (
                      <button onClick={() => { setEdit({ id: g.invId, field: 'mrp' }); setEditVal('') }}
                        className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase hover:bg-amber-200"
                        title="No MRP on this SKU — click to set the bottle MRP">+MRP</button>
                    ) : '—'}
                </Td>
                <Td right>{unitsCell(g)}</Td>
                <Td right bold>{fmtC(g.revenue, currency)}</Td>
                <Td right>
                  {edit?.id === g.invId && edit?.field === 'cost' ? rateEdit(g, 'cost')
                    : g.noCost && g.invId != null ? (
                      <button onClick={() => { setEdit({ id: g.invId, field: 'cost' }); setEditVal('') }}
                        className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase hover:bg-rose-200"
                        title="No cost rate on this SKU — click to enter the bottle cost">+Cost</button>
                    ) : fmtC(g.cost, currency)}
                </Td>
                <Td right className={`font-bold ${g.margin >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{fmtC(g.margin, currency)}</Td>
              </tr>
            </React.Fragment>
          )
        })}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Food Margin ----------
// Kitchen sales costed like the bill consumes them — recipe first, direct
// stock link for packaged goods, purchase rate as buy-history fallback.
const FOODM_SORTS = [
  { key: 'margin', label: 'Margin ↓' },
  { key: 'revenue', label: 'Revenue ↓' },
  { key: 'name', label: 'Name A–Z' },
  { key: 'units', label: 'Units ↓' },
]

export function FoodMarginPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('foodmargin', FOODM_SORTS, 'margin')
  const [search, setSearch] = useState('')
  // ov[invId] = cost — operator-entered rate applied live and persisted.
  const [ov, setOv] = useState({})
  const [edit, setEdit] = useState(null)  // { id }
  const [editVal, setEditVal] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.foodMargin(range.start, range.end), [range])

  const saveCost = async (invId, v) => {
    if (!(v > 0) || !invId) return
    try {
      const r = await window.api.inventory.update(invId, { cost_per_unit: v })
      if (r?.success) { toast.success('Cost rate saved to stock'); setOv(o => ({ ...o, [invId]: v })) }
      else toast.error(r?.error || 'Save failed')
    } catch (e) { toast.error(e.message) }
  }

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const out = (data || []).filter(r => !q || (r.item_name || '').toLowerCase().includes(q))
      .map((r) => {
        const o = r.inventory_item_id != null ? ov[r.inventory_item_id] : null
        if (o > 0) {
          const totalCost = o * r.units_sold
          return { ...r, unit_cost: o, cost_src: 'stock', cost_incomplete: false, total_cost: totalCost, total_margin: r.revenue - totalCost }
        }
        return r
      })
    const CMP = {
      margin: (a, b) => (b.total_margin ?? -Infinity) - (a.total_margin ?? -Infinity),
      revenue: (a, b) => b.revenue - a.revenue,
      name: (a, b) => (a.item_name || '').localeCompare(b.item_name || ''),
      units: (a, b) => b.units_sold - a.units_sold,
    }
    return out.sort(CMP[sort] || CMP.margin)
  }, [data, sort, search, ov])

  const tot = rows.reduce((a, r) => ({
    rev: a.rev + r.revenue, cost: a.cost + (r.total_cost || 0), margin: a.margin + (r.total_margin || 0),
    uncosted: a.uncosted + (r.total_cost == null ? 1 : 0),
  }), { rev: 0, cost: 0, margin: 0, uncosted: 0 })

  const SRC = { recipe: 'recipe', stock: 'stock', purchase: 'purchase' }
  const costCell = (r) => r.unit_cost != null
    ? `${fmtC(r.unit_cost, currency)} ${SRC[r.cost_src] || ''}`
    : 'no cost'

  const doc = reportDoc({
    title: 'Food Margin', subtitle: 'Kitchen sales — cost from recipes / linked stock / purchase rate',
    landscape: true,
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Item' }, { label: 'Qty', right: true }, { label: 'Sell ₹', right: true }, { label: 'Unit Cost', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }],
    rows: rows.map((r) => [r.item_name, r.units_sold, r.menu_price != null ? fmtC(r.menu_price, currency) : '—',
      costCell(r), fmtC(r.revenue, currency), r.total_cost != null ? fmtC(r.total_cost, currency) : '—',
      r.total_margin != null ? fmtC(r.total_margin, currency) : '—']),
    foot: [['Total', '', '', '', fmtC(tot.rev, currency), fmtC(tot.cost, currency), fmtC(tot.margin, currency)]],
  })

  return (
    <ReportShell title="Food Margin"
      description="Kitchen dishes costed via their recipe — a dish with a partial recipe prices only its costed ingredients and is flagged."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Items', value: rows.length },
        { label: 'Revenue', value: fmtC(tot.rev, currency) },
        { label: 'Cost', value: fmtC(tot.cost, currency) },
        { label: 'Margin', value: fmtC(tot.margin, currency), tone: tot.margin >= 0 ? 'good' : 'bad' },
        ...(tot.uncosted ? [{ label: 'Uncosted', value: tot.uncosted, tone: 'warn' }] : []),
      ]}
      emptyText="No food sales in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Margin by Dish" desc="Top dishes by margin earned">
            <HBarChart data={keyTotals(rows.filter(r => r.total_margin != null), { key: r => r.item_name, value: r => r.total_margin, top: 12 })} money={currency} color="#10B981" />
          </ChartCard>
          <ChartCard title="Revenue Mix" desc="Share of kitchen revenue">
            <MixDonut data={keyTotals(rows, { key: r => r.item_name, value: r => r.revenue, top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={FOODM_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search item…" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Item' }, { label: 'Qty', right: true }, { label: 'Sell ₹', right: true }, { label: 'Unit Cost', right: true }, { label: 'Revenue', right: true }, { label: 'Cost', right: true }, { label: 'Margin', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td>
              <Td /><Td /><Td />
              <Td right bold>{fmtC(tot.rev, currency)}</Td>
              <Td right bold>{fmtC(tot.cost, currency)}</Td>
              <Td right bold>{fmtC(tot.margin, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r) => (
          <tr key={r.menu_item_id} className="border-b border-gray-100 last:border-0">
            <Td>
              <span className="flex items-center gap-1.5">
                {r.item_name}
                {r.cost_incomplete && <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase" title="Recipe has ingredients with no cost rate — margin is overstated">Partial cost</span>}
                {r.total_cost == null && !r.cost_incomplete && <span className="px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase" title="No recipe, no linked stock item, no purchase rate — margin unknown">No cost</span>}
              </span>
            </Td>
            <Td right>{r.units_sold}</Td>
            <Td right className="text-gray-500">{r.menu_price != null ? fmtC(r.menu_price, currency) : '—'}</Td>
            <Td right className="text-gray-500">
              {edit?.id === r.inventory_item_id ? (
                <span className="flex items-center justify-end gap-1">
                  <input autoFocus type="number" min="0" step="0.01" value={editVal}
                    onChange={(e) => setEditVal(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { setEdit(null); saveCost(r.inventory_item_id, parseFloat(editVal)) } if (e.key === 'Escape') setEdit(null) }}
                    placeholder="Cost"
                    className="w-20 px-1.5 py-0.5 text-right border border-amber-400 rounded text-[11px] font-bold outline-none" />
                  <button onClick={() => { setEdit(null); saveCost(r.inventory_item_id, parseFloat(editVal)) }}
                    className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold hover:bg-amber-600">Save</button>
                </span>
              ) : r.unit_cost != null ? (
                <span>{fmtC(r.unit_cost, currency)} <span className="text-[9px] font-bold uppercase text-gray-400">{SRC[r.cost_src] || ''}</span></span>
              ) : r.inventory_item_id != null ? (
                <button onClick={() => { setEdit({ id: r.inventory_item_id }); setEditVal('') }}
                  className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase hover:bg-rose-200"
                  title="No cost rate on the linked item — click to enter it">+Cost</button>
              ) : '—'}
            </Td>
            <Td right bold>{fmtC(r.revenue, currency)}</Td>
            <Td right>{r.total_cost != null ? fmtC(r.total_cost, currency) : '—'}</Td>
            <Td right className={`font-bold ${(r.total_margin ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
              {r.total_margin != null ? fmtC(r.total_margin, currency) : '—'}
            </Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Inventory Value ----------
const INV_SORTS = [
  { key: 'name', label: 'Name A–Z' },
  { key: 'value', label: 'Value ↓' },
  { key: 'stock', label: 'Stock ↓' },
]

export function InventoryValuePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [sort, setSort] = useReportSort('invval', INV_SORTS, 'name')
  const [search, setSearch] = useState('')
  // As-of date — blank means today (live stock × latest cost). A past date
  // backward-replays stock through movements and resolves cost at that date.
  const [asOf, setAsOf] = useState('')
  const { data, loading, error } = useReport(() => window.api.reports.inventoryValue(asOf || undefined), [asOf])
  const items = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (data?.items || [])
      .filter(r => !q || (r.name || '').toLowerCase().includes(q))
    if (sort === 'value') list.sort((a, b) => (b.current_stock || 0) * (b.cost_per_unit || 0) - (a.current_stock || 0) * (a.cost_per_unit || 0))
    else if (sort === 'stock') list.sort((a, b) => (b.current_stock || 0) - (a.current_stock || 0))
    else list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    return list
  }, [data, sort, search])

  const asOfLabel = asOf || format(new Date(), 'yyyy-MM-dd')
  const doc = reportDoc({
    title: 'Inventory Value', subtitle: asOf ? `Stock valuation as of ${fmtDate(asOf)} — replayed stock × as-of cost` : 'Current stock valuation at cost price',
    meta: [['As on', fmtDate(asOfLabel)]],
    head: [{ label: 'Item' }, { label: 'Stock', right: true }, { label: 'Unit' }, { label: 'Cost/Unit', right: true }, { label: 'Value', right: true }],
    rows: items.map((r) => [r.name, r.current_stock, r.unit, fmtC(r.cost_per_unit, currency), fmtC((r.current_stock || 0) * (r.cost_per_unit || 0), currency)]),
    foot: [['Total Inventory Value', '', '', '', fmtC(data?.totalValue, currency)]],
  })

  return (
    <ReportShell title="Inventory Value" description="Stock valuation at cost — pick a past date for an as-of valuation (stock replayed through movements, cost at that date)"
      onBack={onBack} loading={loading} error={error} isEmpty={items.length === 0}
      stats={[
        { label: 'Items', value: items.length },
        { label: 'Total Value', value: fmtC(data?.totalValue, currency) },
      ]}
      emptyText="No inventory items"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Value by Item" desc="Stock value at cost — top items">
            <HBarChart data={keyTotals(items, { key: r => r.name, value: r => (r.current_stock || 0) * (r.cost_per_unit || 0), top: 12 })} money={currency} />
          </ChartCard>
          <ChartCard title="Value Mix" desc="Share of stock value">
            <MixDonut data={keyTotals(items, { key: r => r.name, value: r => (r.current_stock || 0) * (r.cost_per_unit || 0), top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-600">
            As of
            <input type="date" value={asOf} max={format(new Date(), 'yyyy-MM-dd')} onChange={e => setAsOf(e.target.value)}
              className="px-2 py-1.5 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500" />
            {asOf && <button type="button" onClick={() => setAsOf('')} className="text-[11px] font-bold text-gray-400 hover:text-red-500">✕ today</button>}
          </label>
          <SortBar options={INV_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search item…" />
        </div>
      }
      doc={doc} dateTag={asOfLabel}>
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

// ---------- Purchase Register (bill history) ----------
const PREG_SORTS = [
  { key: 'date', label: 'Latest ↓' },
  { key: 'total', label: 'Total ↓' },
  { key: 'supplier', label: 'Supplier A–Z' },
]

const PREG_STATUS_STYLE = {
  draft: 'bg-gray-100 text-gray-600',
  confirmed: 'bg-sky-100 text-sky-700',
  paid: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-rose-100 text-rose-600 line-through',
}

export function PurchaseRegisterPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('purchreg', PREG_SORTS, 'date')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(() => window.api.purchases.getAll(range.start, range.end), [range])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(p => {
        const d = String(p.invoice_date || p.tp_date || '').slice(0, 10)
        if (d) {
          if (range.start && d < range.start) return false
          if (range.end && d > range.end) return false
        }
        return !q
          || (p.supplier_name || '').toLowerCase().includes(q)
          || (p.invoice_number || '').toLowerCase().includes(q)
          || (p.tp_number || '').toLowerCase().includes(q)
      })
    if (sort === 'supplier') list.sort((a, b) => (a.supplier_name || '').localeCompare(b.supplier_name || ''))
    else if (sort === 'total') list.sort((a, b) => (b.total_amount || 0) - (a.total_amount || 0))
    else list.sort((a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')) || (b.id || 0) - (a.id || 0))
    return list
  }, [data, sort, search, range])

  // Cancelled bills stay visible but never touch the money totals.
  const live = rows.filter(p => p.status !== 'cancelled')
  const totAmount = live.reduce((s, p) => s + (p.total_amount || 0), 0)
  const totPaid = live.reduce((s, p) => s + (p.paid_amount || 0), 0)
  const totBalance = Math.max(0, totAmount - totPaid)

  const doc = reportDoc({
    title: 'Purchase Register', subtitle: 'All supplier purchase bills for the period',
    landscape: true,
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Date' }, { label: 'Invoice' }, { label: 'TP No' }, { label: 'Supplier' }, { label: 'Items', right: true }, { label: 'Status' }, { label: 'Total', right: true }, { label: 'Paid', right: true }, { label: 'Balance', right: true }],
    rows: rows.map(p => [
      fmtDate(p.invoice_date || p.tp_date),
      p.invoice_number || '—',
      p.tp_number || '—',
      p.supplier_name || '—',
      p.item_count ?? '—',
      p.status,
      fmtC(p.total_amount, currency),
      fmtC(p.paid_amount, currency),
      p.status === 'cancelled' ? '—' : fmtC(Math.max(0, (p.total_amount || 0) - (p.paid_amount || 0)), currency),
    ]),
    foot: [['Grand Total', '', '', '', live.reduce((s, p) => s + (p.item_count || 0), 0), '', fmtC(totAmount, currency), fmtC(totPaid, currency), fmtC(totBalance, currency)]],
  })

  return (
    <ReportShell title="Purchase Register" description="All supplier purchase bills — invoice, TP, payment status and balance"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Bills', value: rows.length },
        { label: 'Purchase Total', value: fmtC(totAmount, currency) },
        { label: 'Paid', value: fmtC(totPaid, currency), tone: 'good' },
        { label: 'Balance Due', value: fmtC(totBalance, currency), tone: totBalance > 0 ? 'bad' : 'good' },
      ]}
      emptyText="No purchase bills in this period"
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={PREG_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search supplier / invoice / TP…" />
        </div>
      }
      charts={
        <div className="space-y-4">
          <ChartCard title="Purchases by Day" desc="Invoice totals per day — cancelled bills excluded">
            <TrendChart data={timeSeries(live, { date: r => String(r.invoice_date || r.tp_date || '').slice(0, 10), value: r => r.total_amount, start: range.start, end: range.end })} money={currency} color="#0EA5E9" />
          </ChartCard>
          <ChartCard title="Top Suppliers" desc="Purchase value per supplier">
            <HBarChart data={keyTotals(live, { key: r => r.supplier_name || '—', value: r => r.total_amount, top: 8 })} money={currency} color="#0EA5E9" />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Invoice' }, { label: 'TP No' }, { label: 'Supplier' }, { label: 'Items', right: true }, { label: 'Status' }, { label: 'Total', right: true }, { label: 'Paid', right: true }, { label: 'Balance', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-300 bg-gray-50">
              <Td bold>Grand Total</Td>
              <Td /><Td /><Td />
              <Td right bold>{live.reduce((s, p) => s + (p.item_count || 0), 0)}</Td>
              <Td />
              <Td right bold>{fmtC(totAmount, currency)}</Td>
              <Td right bold>{fmtC(totPaid, currency)}</Td>
              <Td right bold className={totBalance > 0 ? 'text-rose-600' : 'text-emerald-600'}>{fmtC(totBalance, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map(p => {
          const balance = Math.max(0, (p.total_amount || 0) - (p.paid_amount || 0))
          const cancelled = p.status === 'cancelled'
          return (
            <tr key={p.id} className={`border-b border-gray-100 last:border-0 ${cancelled ? 'opacity-50' : ''}`}>
              <Td>{fmtDate(p.invoice_date || p.tp_date)}</Td>
              <Td>{p.invoice_number || '—'}</Td>
              <Td>
                {p.tp_number
                  ? <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[11px] font-bold whitespace-nowrap">{p.tp_number}</span>
                  : '—'}
              </Td>
              <Td>{p.supplier_name || '—'}</Td>
              <Td right>{p.item_count ?? '—'}</Td>
              <Td>
                <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide whitespace-nowrap ${PREG_STATUS_STYLE[p.status] || 'bg-gray-100 text-gray-600'}`}>
                  {p.status}
                </span>
              </Td>
              <Td right bold>{fmtC(p.total_amount, currency)}</Td>
              <Td right>{cancelled ? '—' : fmtC(p.paid_amount, currency)}</Td>
              <Td right className={!cancelled && balance > 0 ? 'text-rose-600 font-semibold' : ''}>
                {cancelled ? '—' : fmtC(balance, currency)}
              </Td>
            </tr>
          )
        })}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Supplier-wise Purchase ----------
const SUPPLIER_SORTS = [
  { key: 'total', label: 'Total ↓' },
  { key: 'name', label: 'Supplier A–Z' },
]

export function SupplierPurchasePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [sort, setSort] = useReportSort('supplier', SUPPLIER_SORTS, 'total')
  const [search, setSearch] = useState('')
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(() => window.api.purchases.getAll(range.start, range.end), [range])

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const map = new Map()
    for (const p of data || []) {
      const d = p.invoice_date || p.tp_date || (p.created_at || '').slice(0, 10)
      if (range.start && d < range.start) continue
      if (range.end && d > range.end) continue
      const key = p.supplier_name || 'Unknown Supplier'
      if (q && !key.toLowerCase().includes(q)) continue
      const g = map.get(key) || { supplier: key, invoices: 0, total: 0, confirmed: 0 }
      g.invoices += 1; g.total += p.total_amount || 0
      if (p.status === 'confirmed') g.confirmed += 1
      map.set(key, g)
    }
    const list = [...map.values()]
    if (sort === 'name') list.sort((a, b) => a.supplier.localeCompare(b.supplier))
    else list.sort((a, b) => b.total - a.total)
    return list
  }, [data, sort, search, range])

  const doc = reportDoc({
    title: 'Supplier-wise Purchase', subtitle: 'Purchases grouped by supplier',
    meta: [['Period', `${range.start} to ${range.end}`]],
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
      emptyText="No purchases in this period"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Purchase Mix" desc="Share of spend by supplier">
            <MixDonut data={keyTotals(groups, { key: g => g.supplier, value: g => g.total, top: 8 })} money={currency} />
          </ChartCard>
          <ChartCard title="Top Suppliers" desc="Purchase value per supplier">
            <HBarChart data={keyTotals(groups, { key: g => g.supplier, value: g => g.total, top: 10 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={<>
        <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
        <SortBar options={SUPPLIER_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search supplier…" />
      </>}
      doc={doc} dateTag={`${range.start}_${range.end}`}>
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
  const { data, loading, error } = useReport(() => window.api.purchases.getAll(range.start, range.end), [range])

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
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Purchases by Day" desc="Exempt invoice totals per day">
            <TrendChart data={timeSeries(rows, { date: r => r.invoice_date || r.tp_date || r.created_at, value: r => r.total_amount, start: range.start, end: range.end })} money={currency} color="#0EA5E9" />
          </ChartCard>
          <ChartCard title="By Supplier" desc="Exempt purchase value per supplier">
            <HBarChart data={keyTotals(rows, { key: r => r.supplier_name || '—', value: r => r.total_amount, top: 10 })} money={currency} color="#0EA5E9" />
          </ChartCard>
        </div>
      }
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
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Discount by Day" desc="Discounts given per day">
            <TrendChart data={timeSeries(rows, { date: r => r.date, value: r => r.discount_total, start: range.start, end: range.end })} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Discounted Bills per Day" desc="Count of days' discounted bills">
            <BarsChart data={timeSeries(rows, { date: r => r.date, value: r => r.bill_count, start: range.start, end: range.end })} color="#F43F5E" />
          </ChartCard>
        </div>
      }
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

// ---------- Rate Changes (price overrides) ----------
export function RateChangesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.rateChanges(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []
  // diff > 0 = charged above list, < 0 = charged below list (hand discount)
  const totalDiff = rows.reduce((s, r) => s + (Number(r.line_diff) || 0), 0)
  const below = rows.filter(r => Number(r.line_diff) < 0)
  const belowDiff = below.reduce((s, r) => s + Math.abs(Number(r.line_diff) || 0), 0)

  const doc = reportDoc({
    title: 'Rate Changes', subtitle: 'Lines charged at a rate different from list price',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Date' }, { label: 'Bill' }, { label: 'Table' }, { label: 'Item' },
      { label: 'Qty', right: true }, { label: 'List ₹', right: true }, { label: 'Charged ₹', right: true },
      { label: 'Diff ₹', right: true }, { label: 'By' }],
    rows: rows.map((r) => [
      fmtDate(r.paid_at), r.bill_number, r.table_number || '—', r.item_name, r.quantity,
      fmtC(r.original_price, currency), fmtC(r.unit_price, currency),
      `${Number(r.line_diff) >= 0 ? '+' : ''}${fmtC(r.line_diff, currency)}`,
      r.billed_by || '—',
    ]),
    foot: [['Total', '', '', '', '', '', '', `${totalDiff >= 0 ? '+' : ''}${fmtC(totalDiff, currency)}`, '']],
  })

  return (
    <ReportShell title="Rate Changes" description="Lines charged at a rate different from list price"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Changed lines', value: rows.length },
        { label: 'Net diff', value: `${totalDiff >= 0 ? '+' : ''}${fmtC(totalDiff, currency)}`, tone: totalDiff < 0 ? 'bad' : 'good' },
        { label: 'Below-list total', value: `-${fmtC(belowDiff, currency)}`, tone: 'bad' },
      ]}
      emptyText="No rate changes in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Top Changed Items" desc="Largest absolute rate difference by item">
            <HBarChart data={keyTotals(rows, { key: r => r.item_name || '—', value: r => Math.abs(Number(r.line_diff) || 0), top: 10 })} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Changes per Day" desc="Lines charged off list price per day">
            <BarsChart data={timeSeries(rows, { date: r => r.paid_at, value: () => 1, start: range.start, end: range.end })} color="#F43F5E" />
          </ChartCard>
        </div>
      }
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Bill' }, { label: 'Table' }, { label: 'Item' },
          { label: 'Qty', right: true }, { label: 'List', right: true }, { label: 'Charged', right: true },
          { label: 'Diff', right: true }, { label: 'By' }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td><Td /><Td /><Td /><Td /><Td /><Td />
              <Td right bold>{`${totalDiff >= 0 ? '+' : ''}${fmtC(totalDiff, currency)}`}</Td><Td />
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDate(r.paid_at)}</Td>
            <Td>{r.bill_number}</Td>
            <Td>{r.table_number || '—'}</Td>
            <Td>{r.item_name}</Td>
            <Td right>{r.quantity}</Td>
            <Td right>{fmtC(r.original_price, currency)}</Td>
            <Td right bold>{fmtC(r.unit_price, currency)}</Td>
            <Td right><span className={Number(r.line_diff) < 0 ? 'text-red-600 font-bold' : 'text-green-600 font-bold'}>
              {`${Number(r.line_diff) >= 0 ? '+' : ''}${fmtC(r.line_diff, currency)}`}
            </span></Td>
            <Td>{r.billed_by || '—'}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Inter-hotel Stock Transfers ----------
export function TransfersPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const { user } = useAuthStore()
  const [range, setRange] = useState(defaultRange())
  const [receiverId, setReceiverId] = useState('')
  const [receivers, setReceivers] = useState([])
  const [open, setOpen] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const [tick, setTick] = useState(0)
  const { data, loading, error } = useReport(
    () => window.api.transfers.report({ start: range.start, end: range.end, receiver_id: receiverId || undefined }),
    [range, receiverId, tick])

  useEffect(() => {
    let live = true
    window.api.transfers.listReceivers().then(r => { if (live) setReceivers(Array.isArray(r) ? r : []) }).catch(() => {})
    return () => { live = false }
  }, [])

  const printChallan = async (t) => {
    const d = await window.api.transfers.detail(t.id)
    if (!d) { toast.error('Could not load transfer'); return }
    const qty = (d.items || []).reduce((s, i) => s + (Number(i.qty) || 0), 0)
    window.api.docs.print(reportDoc({
      title: `Stock Transfer Challan — ${d.transfer_no}`,
      subtitle: `To: ${d.receiver_name}`,
      meta: [
        ['Transfer No', d.transfer_no], ['Date', fmtDate(d.transfer_date)],
        ['To Hotel', `${d.receiver_name}${d.receiver_phone ? ` · ${d.receiver_phone}` : ''}`],
        ['Address', d.receiver_address || '—'],
        ['Payment', (d.payment_method || '').toUpperCase()], ['Status', d.status],
        ...(d.notes ? [['Notes', d.notes]] : []),
      ],
      head: [{ label: 'Item' }, { label: 'SCM Code' }, { label: 'Qty', right: true },
        { label: 'Rate', right: true }, { label: 'Amount', right: true }],
      rows: (d.items || []).map(i => [
        `${i.item_name}${i.bottle_size_ml ? ` (${i.bottle_size_ml}ml)` : ''}`,
        i.scm_item_code || '—', i.qty, fmtC(i.rate, currency), fmtC(i.amount, currency)]),
      foot: [['Total', '', qty, '', fmtC(d.total_amount, currency)]],
    }))
  }
  const doCancel = async () => {
    setCancelling(true)
    try {
      const res = await window.api.transfers.cancel(cancelTarget.id, user?.id)
      if (res?.success) { toast.success(`${cancelTarget.transfer_no} cancelled — stock returned`); setCancelTarget(null); setTick(x => x + 1) }
      else toast.error(res?.error || 'Cancel failed')
    } catch (e) { toast.error(e.message) } finally { setCancelling(false) }
  }

  const transfers = data?.transfers || []
  const items = data?.items || []
  const byReceiver = data?.byReceiver || []
  const liveTransfers = transfers.filter(t => t.status !== 'cancelled')
  const totalQty = liveTransfers.reduce((s, t) => s + (Number(t.total_qty) || 0), 0)
  const totalAmt = liveTransfers.reduce((s, t) => s + (Number(t.total_amount) || 0), 0)

  const doc = reportDocMulti({
    title: 'Stock Transfers — Inter-hotel',
    subtitle: `Internal sale orders to other hotels — ${range.start} to ${range.end}`,
    meta: [['Period', `${range.start} to ${range.end}`], ['Transfers', liveTransfers.length],
      ['Total Qty', totalQty], ['Total Value', fmtC(totalAmt, currency)]],
    landscape: true,
    tables: [
      {
        head: [{ label: 'Receiver' }, { label: 'Transfers', right: true }, { label: 'Qty (btl)', right: true }, { label: 'Value', right: true }],
        rows: byReceiver.map(r => [r.receiver_name, r.transfers, r.total_qty, fmtC(r.total_amount, currency)]),
        foot: [['Grand Total', transfers.length, totalQty, fmtC(totalAmt, currency)]],
      },
      {
        head: [{ label: 'TRF #' }, { label: 'Date' }, { label: 'To Hotel' }, { label: 'Lines', right: true },
          { label: 'Qty (btl)', right: true }, { label: 'Payment' }, { label: 'Status' }, { label: 'Amount', right: true }],
        rows: transfers.map(t => [t.transfer_no, fmtDate(t.transfer_date), t.receiver_name, t.item_count,
          t.total_qty, (t.payment_method || '').toUpperCase(), t.status, fmtC(t.total_amount, currency)]),
        foot: [['Grand Total', '', '', '', totalQty, '', '', fmtC(totalAmt, currency)]],
      },
      {
        head: [{ label: 'TRF #' }, { label: 'Item' }, { label: 'SCM Code' }, { label: 'To Hotel' },
          { label: 'Qty', right: true }, { label: 'Rate', right: true }, { label: 'Amount', right: true }],
        rows: items.map(i => [i.transfer_no, i.item_name, i.scm_item_code || '—', i.receiver_name,
          i.qty, fmtC(i.rate, currency), fmtC(i.amount, currency)]),
      },
    ],
  })

  return (
    <ReportShell title="Stock Transfers" description="NTP stock moved to other hotels — internal sale orders with per-line rates."
      onBack={onBack} loading={loading} error={error} isEmpty={transfers.length === 0}
      filters={
        <div className="flex items-center gap-3 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <select value={receiverId} onChange={e => setReceiverId(e.target.value)}
            className="text-xs font-semibold border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white text-gray-700">
            <option value="">All receivers</option>
            {receivers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>}
      stats={[
        { label: 'Transfers', value: transfers.length },
        { label: 'Bottles Moved', value: totalQty },
        { label: 'Value Moved', value: fmtC(totalAmt, currency) },
      ]}
      emptyText="No transfers in this period"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Transfers by Day" desc="Transfer value per day — cancelled excluded">
            <TrendChart data={timeSeries(liveTransfers, { date: t => t.transfer_date, value: t => t.total_amount, start: range.start, end: range.end })} money={currency} color="#0EA5E9" />
          </ChartCard>
          <ChartCard title="By Receiver" desc="Transfer value per receiving hotel">
            <HBarChart data={keyTotals(liveTransfers, { key: t => t.receiver_name || '—', value: t => t.total_amount, top: 10 })} money={currency} color="#0EA5E9" />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_${range.end}`}>

      {/* Per-receiver summary */}
      {byReceiver.length > 0 && (
        <div className="mb-5">
          <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-2">By receiver hotel</div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2">
            {byReceiver.map(r => (
              <div key={r.receiver_name} className="border border-violet-200 bg-violet-50/60 rounded-lg px-3 py-2">
                <div className="text-[11px] font-bold text-violet-600 uppercase tracking-wide truncate">{r.receiver_name}</div>
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-extrabold text-gray-900 tabular-nums">{fmtC(r.total_amount, currency)}</span>
                  <span className="text-[11px] font-bold text-gray-400">{r.transfers} trf · {r.total_qty} btl</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ReportTable
        head={[
          { label: 'TRF #' }, { label: 'Date' }, { label: 'To Hotel' }, { label: 'Lines', right: true },
          { label: 'Qty (btl)', right: true }, { label: 'Payment' }, { label: 'Status' }, { label: 'Amount', right: true },
        ]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Grand Total</Td>
              <Td /><Td /><Td />
              <Td right bold>{totalQty}</Td>
              <Td /><Td />
              <Td right bold>{fmtC(totalAmt, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {transfers.map(t => (
          <React.Fragment key={t.id}>
            <tr onClick={() => setOpen(open === t.id ? null : t.id)}
              className="border-b border-gray-100 last:border-0 cursor-pointer hover:bg-violet-50/40">
              <Td><span className="font-mono text-[11px] font-bold text-violet-700">{t.transfer_no}</span></Td>
              <Td>{fmtDate(t.transfer_date)}</Td>
              <Td>{t.receiver_name}</Td>
              <Td right>{t.item_count}</Td>
              <Td right>{t.total_qty}</Td>
              <Td>{(t.payment_method || '').toUpperCase()}</Td>
              <Td>
                <span className={`text-[11px] font-extrabold px-1.5 py-0.5 rounded ${t.status === 'cancelled' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}`}>
                  {t.status}
                </span>
              </Td>
              <Td right bold>{fmtC(t.total_amount, currency)}</Td>
            </tr>
            {open === t.id && (
              <tr className="bg-violet-50/40 border-b border-gray-100">
                <td colSpan={8} className="px-4 py-2">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="text-gray-400 uppercase text-[10px] tracking-wider">
                        <th className="text-left py-1">Item</th><th className="text-left">SCM</th>
                        <th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.filter(i => i.transfer_no === t.transfer_no).map(i => (
                        <tr key={i.id} className="border-t border-violet-100">
                          <td className="py-1 font-semibold text-gray-800">{i.item_name}{i.bottle_size_ml ? ` · ${i.bottle_size_ml}ml` : ''}</td>
                          <td className="font-mono text-gray-400">{i.scm_item_code || '—'}</td>
                          <td className="text-right tabular-nums">{i.qty}</td>
                          <td className="text-right tabular-nums">{fmtC(i.rate, currency)}</td>
                          <td className="text-right tabular-nums font-bold">{fmtC(i.amount, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="flex justify-end gap-2 pt-2">
                    <button onClick={(e) => { e.stopPropagation(); printChallan(t) }}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg border border-violet-200 text-violet-700 hover:bg-violet-100">
                      Print challan
                    </button>
                    {t.status !== 'cancelled' && (
                      <button onClick={(e) => { e.stopPropagation(); setCancelTarget(t) }}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg border border-red-200 text-red-600 hover:bg-red-50">
                        Cancel transfer
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </React.Fragment>
        ))}
      </ReportTable>

      <ConfirmDialog isOpen={!!cancelTarget} onClose={() => setCancelTarget(null)} onConfirm={doCancel} loading={cancelling}
        title={`Cancel ${cancelTarget?.transfer_no || 'transfer'}`} confirmLabel="Cancel Transfer"
        message="Stock moves back via reversal entries and the transfer is marked cancelled. This cannot be undone."
      />
    </ReportShell>
  )
}

// ---------- Expense Register ----------
// Money-out report: date range → category-wise totals + every entry.
// Void rows are dropped entirely (they never moved money).
export function ExpensesPanel({ onBack, initialTab = 'register', initialStaffId = null }) {
  const currency = useSettingsStore(s => s.currency())
  const user = useAuthStore(s => s.user)
  const toast = useToast()
  const [range, setRange] = useState(defaultRange())
  const [tab, setTab] = useState(initialTab)
  const [tick, setTick] = useState(0) // bump to refetch after posting from the ledger
  const { data, loading, error } = useReport(() => window.api.expenses.getAll(range.start, range.end), [tick, range])
  const { data: staffRows } = useReport(() => (window.api.staff?.list?.() || Promise.resolve([])), [tick])
  const { data: attRows } = useReport(() => (window.api.staff?.attendance?.(range.start, range.end) || Promise.resolve([])), [range.start, range.end, tick])
  const { data: catRows } = useReport(() => (window.api.expenses?.getCategories?.() || Promise.resolve([])), [])
  const { data: salaryDay } = useReport(() => (window.api.staff?.getSalaryDay?.() || Promise.resolve(1)), [tick])

  // ---- staff ledger state ----
  const [ledgerStaff, setLedgerStaff] = useState('')        // staff id | 'unlinked' | ''
  const [payForm, setPayForm] = useState(null)              // { kind:'advance'|'salary', amount, method }
  const [linkSel, setLinkSel] = useState({})                // expenseId → staffId pick
  const [payBusy, setPayBusy] = useState(false)

  useEffect(() => {
    if (initialStaffId) { setTab('ledger'); setLedgerStaff(String(initialStaffId)) }
  }, [initialStaffId])

  const openLedger = (sid) => { setTab('ledger'); setLedgerStaff(sid ? String(sid) : 'unlinked') }

  const rows = useMemo(() => (Array.isArray(data) ? data : [])
    .filter(e => e.status !== 'void')
    .filter(e => (!range.start || e.expense_date >= range.start) && (!range.end || e.expense_date <= range.end))
    .sort((a, b) => String(b.expense_date || '').localeCompare(String(a.expense_date || '')) || b.id - a.id),
  [data, range])

  const total = rows.reduce((s, e) => s + (Number(e.amount) || 0), 0)

  const byCategory = useMemo(() => {
    const m = new Map()
    for (const e of rows) {
      const k = e.category_name || 'Uncategorised'
      m.set(k, (m.get(k) || 0) + (Number(e.amount) || 0))
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [rows])

  // ---- per-tab groupings (all client-side over the same rows) ----
  const byDay = useMemo(() => {
    const m = new Map()
    for (const e of rows) {
      const k = e.expense_date || '—'
      const cur = m.get(k) || { count: 0, total: 0 }
      cur.count++; cur.total += Number(e.amount) || 0
      m.set(k, cur)
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [rows])

  const GROUPS = ['staff', 'kitchen', 'premises', 'admin', 'finance']
  const byMonthGrp = useMemo(() => {
    // month → grp → total matrix for the accountant pivot
    const months = new Set(); const m = new Map()
    for (const e of rows) {
      const month = String(e.expense_date || '').slice(0, 7) || '—'
      const grp = e.category_grp || 'admin'
      months.add(month)
      if (!m.has(grp)) m.set(grp, new Map())
      const g = m.get(grp)
      g.set(month, (g.get(month) || 0) + (Number(e.amount) || 0))
    }
    const monthList = [...months].sort()
    return { monthList, matrix: m }
  }, [rows])

  // Salary sheet + payouts — pay type comes from category/template so the
  // owner can tell a salary payout from an advance at a glance.
  const payType = (e) => {
    if (e.template_id || e.category_name === 'Staff Salary') return 'salary'
    if (e.category_name === 'Staff Advance') return 'advance'
    return 'other'
  }

  // Days-worked marks inside the range — daily-wage staff earn rate × days.
  const daysByStaff = useMemo(() => {
    const m = new Map()
    for (const a of attRows || []) m.set(a.staff_id, (m.get(a.staff_id) || 0) + 1)
    return m
  }, [attRows])

  // Monthly day-wise accrual — the range is split into month segments and
  // earns salary × eligible-days/days-in-month. joined_on prorates the first
  // month; a running month stops accruing at today; past months earn in full.
  const accrueMonthly = (salary, joinedOn, from, to) => {
    if (!(salary > 0)) return { earned: 0, days: 0 }
    const todayStr = new Date().toLocaleDateString('en-CA')
    const start = new Date(from), end = new Date(to > todayStr ? todayStr : to)
    const join = joinedOn ? new Date(joinedOn) : null
    let earned = 0, days = 0
    for (const cur = new Date(start.getFullYear(), start.getMonth(), 1); cur <= end; cur.setMonth(cur.getMonth() + 1)) {
      const segStart = new Date(cur.getFullYear(), cur.getMonth(), 1)
      const segEnd = new Date(cur.getFullYear(), cur.getMonth() + 1, 0)
      const lo = new Date(Math.max(segStart, start, join || segStart))
      const hi = new Date(Math.min(segEnd, end))
      if (hi >= lo) {
        const elig = Math.round((hi - lo) / 86400000) + 1
        days += elig
        earned += salary * elig / segEnd.getDate()
      }
    }
    return { earned: Math.round(earned), days }
  }

  // Payroll sheet — every staff member appears (due shows even with zero
  // payouts) + unlinked staff-group payees as extra rows.
  const payrollRows = useMemo(() => {
    const staffById = new Map((staffRows || []).map(s => [s.id, s]))
    const paid = new Map()
    const unlinked = new Map()
    for (const e of rows) {
      if (!(e.staff_id || e.category_grp === 'staff')) continue
      const amt = Number(e.amount) || 0
      const t = payType(e)
      if (e.staff_id) {
        const cur = paid.get(e.staff_id) || { salary: 0, advance: 0, other: 0, entries: 0 }
        cur[t] += amt; cur.entries++
        paid.set(e.staff_id, cur)
      } else {
        const k = e.payee || 'Unlinked'
        const cur = unlinked.get(k) || { salary: 0, advance: 0, other: 0, entries: 0 }
        cur[t] += amt; cur.entries++
        unlinked.set(k, cur)
      }
    }
    const build = (sid, s, p) => {
      const isDaily = s?.pay_type === 'daily'
      const accr = isDaily
        ? { earned: (Number(s?.daily_rate) || 0) * (daysByStaff.get(sid) || 0), days: daysByStaff.get(sid) || 0 }
        : accrueMonthly(Number(s?.monthly_salary) || 0, s?.joined_on, range.start, range.end)
      return {
        id: sid, name: s?.name || `Staff #${sid}`, role: s?.role_label || '',
        isDaily, rate: Number(s?.daily_rate) || 0,
        monthly: Number(s?.monthly_salary) || 0,
        days: accr.days, earned: accr.earned,
        ...p, linked: true,
      }
    }
    const out = []
    for (const [sid, p] of paid) out.push(build(sid, staffById.get(sid), p))
    for (const s of (staffRows || [])) {
      // Salaried, daily-rate, or active staff with zero payouts still belong.
      if (!paid.has(s.id) && (Number(s.monthly_salary) > 0 || Number(s.daily_rate) > 0 || s.is_active)) {
        out.push(build(s.id, s, { salary: 0, advance: 0, other: 0, entries: 0 }))
      }
    }
    for (const [k, p] of unlinked) out.push({ id: null, name: k, role: '', isDaily: false, rate: 0, monthly: 0, days: 0, earned: 0, ...p, linked: false })
    const dueOf = (r) => Math.max(0, r.earned - r.salary - r.advance)
    return out.sort((a, b) => dueOf(b) - dueOf(a) || b.earned - a.earned)
  }, [rows, staffRows, daysByStaff, range])

  // Daily staff payout ledger — date-grouped, newest first.
  const payoutsByDay = useMemo(() => {
    const m = new Map()
    for (const e of rows) {
      if (!(e.staff_id || e.category_grp === 'staff')) continue
      const k = e.expense_date || '—'
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(e)
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([d, list]) => ({
      d, list: list.sort((a, b) => b.id - a.id),
      total: list.reduce((s, e) => s + (Number(e.amount) || 0), 0),
    }))
  }, [rows])

  // ---- staff ledger — one person, every rupee, month-grouped ----
  // Unlinked = staff-group expenses with a payee but no staff_id — the
  // "ganesh" / "KISHOR CHALAK" rows that rot in the sheet if hidden.
  const unlinkedRows = useMemo(
    () => rows.filter(e => !e.staff_id && e.category_grp === 'staff'),
  [rows])

  const selStaff = useMemo(
    () => (staffRows || []).find(s => String(s.id) === String(ledgerStaff)) || null,
  [staffRows, ledgerStaff])

  // Rows for the picked person — staff_id match OR payee-text match
  // fallback (same rule the Salary tab uses) so mistyped-but-readable
  // payouts still land on the right ledger.
  const ledgerRows = useMemo(() => {
    if (ledgerStaff === 'unlinked') return unlinkedRows
    if (!selStaff) return []
    const nameLc = String(selStaff.name || '').toLowerCase()
    return rows.filter(e => e.staff_id === selStaff.id
      || (!e.staff_id && e.category_grp === 'staff' && nameLc && String(e.payee || '').toLowerCase() === nameLc))
  }, [rows, selStaff, ledgerStaff, unlinkedRows])

  // Newest month first; inside a month, oldest → newest like a khata book.
  const ledgerByMonth = useMemo(() => {
    const m = new Map()
    for (const e of ledgerRows) {
      const k = String(e.expense_date || '').slice(0, 7) || '—'
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(e)
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([k, list]) => ({
      k,
      list: list.sort((a, b) => String(a.expense_date || '').localeCompare(String(b.expense_date || '')) || a.id - b.id),
      total: list.reduce((s, e) => s + (Number(e.amount) || 0), 0),
    }))
  }, [ledgerRows])

  // Header stats in client language: Salary → Given → To pay.
  // "Given" counts ALL non-void payouts to the person (salary + advance +
  // other) — matches how they read the physical register.
  const ledgerStats = useMemo(() => {
    if (!selStaff) return null
    const isDaily = selStaff.pay_type === 'daily'
    const accr = isDaily
      ? { earned: (Number(selStaff.daily_rate) || 0) * (daysByStaff.get(selStaff.id) || 0), days: daysByStaff.get(selStaff.id) || 0 }
      : accrueMonthly(Number(selStaff.monthly_salary) || 0, selStaff.joined_on, range.start, range.end)
    const given = ledgerRows.reduce((s, e) => s + (Number(e.amount) || 0), 0)
    const adv = ledgerRows.filter(e => payType(e) === 'advance').reduce((s, e) => s + (Number(e.amount) || 0), 0)
    const sal = ledgerRows.filter(e => payType(e) === 'salary').reduce((s, e) => s + (Number(e.amount) || 0), 0)
    const due = Math.max(0, accr.earned - sal - adv)
    return { isDaily, earned: accr.earned, days: accr.days, given, adv, sal, due }
  }, [selStaff, ledgerRows, daysByStaff, range])

  // Staff Advance / Staff Salary category ids for quick-post — resolved by
  // seeded name once so a renamed category can't double-post elsewhere.
  const catIdOf = (name) => (catRows || []).find(c => String(c.name).toLowerCase() === name)?.id || null

  const postPayout = async () => {
    if (!payForm || !selStaff) return
    const amt = Math.round((parseFloat(payForm.amount) || 0) * 100) / 100
    if (!(amt > 0)) { toast.error('Enter an amount'); return }
    setPayBusy(true)
    const isAdv = payForm.kind === 'advance'
    const r = await window.api.expenses.create({
      category_id: catIdOf(isAdv ? 'staff advance' : 'staff salary'),
      staff_id: selStaff.id,
      payee: selStaff.name,
      amount: amt,
      payment_method: payForm.method || 'cash',
      status: 'paid',
      notes: payForm.notes || '',
      created_by: user?.id,
    })
    setPayBusy(false)
    if (!r.success) { toast.error(r.error || 'Save failed'); return }
    toast.success(`${r.expense_number} — ${selStaff.name} ${isAdv ? 'advance' : 'salary'} ${currency}${amt}`)
    setPayForm(null)
    setTick(t => t + 1)
  }

  const linkPayout = async (expenseId) => {
    const sid = linkSel[expenseId]
    if (!sid) { toast.error('Pick a staff member first'); return }
    const r = await window.api.staff.linkExpense(expenseId, Number(sid))
    if (!r.success) { toast.error(r.error || 'Link failed'); return }
    toast.success('Linked')
    setTick(t => t + 1)
  }

  const kitchenRows = useMemo(() => rows.filter(e => (e.category_grp || '') === 'kitchen'), [rows])
  const kitchenTotal = kitchenRows.reduce((s, e) => s + (Number(e.amount) || 0), 0)

  const entryHead = [
    { label: 'EXP #' }, { label: 'Date' }, { label: 'Paid On' }, { label: 'Category' }, { label: 'Payee' },
    { label: 'Bill Ref' }, { label: 'Txn / UTR' }, { label: 'Method' }, { label: 'Status' }, { label: 'Amount', right: true },
  ]
  const entryRows = (list) => list.map(e => [
    e.expense_number, fmtDate(e.expense_date), e.status === 'paid' ? fmtDate(e.paid_date) : '—', e.category_name || '—',
    e.payee || e.staff_name || e.supplier_name || '—', e.bill_ref || '—', e.txn_ref || '—',
    (e.payment_method || '').toUpperCase(), e.status, fmtC(e.amount, currency),
  ])

  // Export doc follows the active tab so PDF/CSV/80mm print match the screen.
  const doc = useMemo(() => {
    const meta = [['Period', `${range.start} to ${range.end}`], ['Entries', rows.length], ['Total', fmtC(total, currency)]]
    if (tab === 'daily') return reportDocMulti({
      title: 'Daily Expenses', subtitle: `${range.start} to ${range.end}`, meta,
      tables: [{
        head: [{ label: 'Date' }, { label: 'Entries', right: true }, { label: 'Total', right: true }],
        rows: byDay.map(([d, v]) => [fmtDate(d), v.count, fmtC(v.total, currency)]),
        foot: [['Grand Total', rows.length, fmtC(total, currency)]],
      }],
    })
    if (tab === 'monthly') return reportDocMulti({
      title: 'Monthly Expense Pivot', subtitle: `month × group — ${range.start} to ${range.end}`, meta, landscape: true,
      tables: [{
        head: [{ label: 'Group' }, ...byMonthGrp.monthList.map(mo => ({ label: mo, right: true })), { label: 'Total', right: true }],
        rows: GROUPS.filter(g => byMonthGrp.matrix.has(g)).map(g => {
          const mo = byMonthGrp.matrix.get(g)
          const gTotal = byMonthGrp.monthList.reduce((s, m2) => s + (mo.get(m2) || 0), 0)
          return [g.charAt(0).toUpperCase() + g.slice(1), ...byMonthGrp.monthList.map(m2 => mo.get(m2) ? fmtC(mo.get(m2), currency) : '—'), fmtC(gTotal, currency)]
        }),
      }],
    })
    if (tab === 'salary') return reportDocMulti({
      title: 'Staff Salary Sheet', subtitle: `salary, advances & due — ${range.start} to ${range.end}`, meta, landscape: true,
      tables: [{
        head: [{ label: 'Staff' }, { label: 'Role' }, { label: 'Days', right: true }, { label: 'Salary/Rate', right: true }, { label: 'Earned', right: true }, { label: 'Salary Paid', right: true }, { label: 'Advances', right: true }, { label: 'Other', right: true }, { label: 'Total Paid', right: true }, { label: 'Due', right: true }],
        rows: payrollRows.map(r => [
          r.name + (r.linked ? '' : ' (unlinked)'), r.role || '—', r.days || '—',
          r.isDaily ? `${fmtC(r.rate, currency)}/d` : r.monthly ? fmtC(r.monthly, currency) : '—',
          r.earned ? fmtC(r.earned, currency) : '—',
          fmtC(r.salary, currency), fmtC(r.advance, currency), fmtC(r.other, currency),
          fmtC(r.salary + r.advance + r.other, currency),
          r.earned ? fmtC(Math.max(0, r.earned - r.salary - r.advance), currency) : '—',
        ]),
        foot: [['Total', '', '', '', fmtC(payrollRows.reduce((s, r) => s + r.earned, 0), currency),
          fmtC(payrollRows.reduce((s, r) => s + r.salary, 0), currency),
          fmtC(payrollRows.reduce((s, r) => s + r.advance, 0), currency),
          fmtC(payrollRows.reduce((s, r) => s + r.other, 0), currency),
          fmtC(payrollRows.reduce((s, r) => s + r.salary + r.advance + r.other, 0), currency),
          fmtC(payrollRows.reduce((s, r) => s + Math.max(0, r.earned - r.salary - r.advance), 0), currency)]],
      }],
    })
    if (tab === 'payouts') return reportDocMulti({
      title: 'Staff Payouts', subtitle: `daily ledger — ${range.start} to ${range.end}`, meta,
      tables: [{
        head: [{ label: 'Date' }, { label: 'EXP #' }, { label: 'Staff' }, { label: 'Type' }, { label: 'Category' }, { label: 'Amount', right: true }],
        rows: payoutsByDay.flatMap(g => g.list.map(e => [
          fmtDate(g.d), e.expense_number, e.staff_name || e.payee || '—',
          payType(e), e.category_name || '—', fmtC(e.amount, currency),
        ])),
        foot: [['Total', '', '', '', '', fmtC(payoutsByDay.reduce((s, g) => s + g.total, 0), currency)]],
      }],
    })
    if (tab === 'kitchen') return reportDocMulti({
      title: 'Kitchen Expenses', subtitle: `${range.start} to ${range.end}`,
      meta: [...meta, ['Kitchen Total', fmtC(kitchenTotal, currency)]], landscape: true,
      tables: [{
        head: entryHead,
        rows: entryRows(kitchenRows),
        foot: [['Grand Total', '', '', '', '', '', '', fmtC(kitchenTotal, currency)]],
      }],
    })
    return reportDocMulti({
      title: 'Expense Register',
      subtitle: `Category summary + entries — ${range.start} to ${range.end}`,
      meta, landscape: true,
      tables: [
        {
          head: [{ label: 'Category' }, { label: 'Total', right: true }, { label: 'Share', right: true }],
          rows: byCategory.map(([name, amt]) => [name, fmtC(amt, currency), total ? `${(amt / total * 100).toFixed(1)}%` : '—']),
          foot: [['Grand Total', fmtC(total, currency), '']],
        },
        {
          head: entryHead,
          rows: entryRows(rows),
          foot: [['Grand Total', '', '', '', '', '', '', fmtC(total, currency)]],
        },
      ],
    })
  }, [tab, rows, total, byCategory, byDay, byMonthGrp, payrollRows, payoutsByDay, kitchenRows, kitchenTotal, range, currency,
      ledgerStaff, selStaff, ledgerStats, ledgerByMonth, salaryDay])

  return (
    <ReportShell title="Expense Register" description="Every rupee out — category split + per-entry list. Void entries excluded."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      stats={[
        { label: 'Entries', value: rows.length },
        { label: 'Total Spent', value: fmtC(total, currency) },
        { label: 'Top Category', value: byCategory[0]?.[0] || '—' },
      ]}
      emptyText="No expenses in this period"
      charts={['register', 'daily'].includes(tab) ? (
        <div className="space-y-4">
          <ChartCard title="Spend by Day" desc="Total expenses per day">
            <TrendChart data={timeSeries(rows, { date: r => r.expense_date, value: r => r.amount, start: range.start, end: range.end })} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Spend by Category" desc="Expense totals per category">
            <HBarChart data={keyTotals(rows, { key: r => r.category_name || 'Uncategorised', value: r => r.amount, top: 10 })} money={currency} color="#F43F5E" />
          </ChartCard>
        </div>
      ) : undefined}
      doc={doc} dateTag={`${range.start}_${range.end}`}>

      {/* Sub-tabs — same data, different cut. Export follows the active tab. */}
      <div className="flex gap-1.5 mb-4">
        {[['register', 'Register'], ['daily', 'Daily'], ['monthly', 'Monthly'], ['salary', 'Salary'], ['ledger', 'Staff Ledger'], ['payouts', 'Staff Payouts'], ['kitchen', 'Kitchen-wise']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold transition-colors ${
              tab === k ? 'bg-rose-600 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
            {l}
          </button>
        ))}
      </div>

      {tab === 'register' && (<>
        {/* Category summary */}
        <div className="mb-5">
          <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-2">Category-wise</div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2">
            {byCategory.map(([name, amt]) => (
              <div key={name} className="border border-rose-200 bg-rose-50/60 rounded-lg px-3 py-2">
                <div className="text-[11px] font-bold text-rose-600 uppercase tracking-wide truncate">{name}</div>
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-extrabold text-gray-900 tabular-nums">{fmtC(amt, currency)}</span>
                  <span className="text-[11px] font-bold text-gray-400">{total ? `${(amt / total * 100).toFixed(0)}%` : ''}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <ReportTable head={entryHead}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Grand Total</Td>
                <Td /><Td /><Td /><Td /><Td /><Td />
                <Td right bold>{fmtC(total, currency)}</Td>
              </tr>
            </tfoot>
          }>
          {rows.map(e => (
            <tr key={e.id} className="border-b border-gray-100 last:border-0">
              <Td><span className="font-mono text-[11px] font-bold text-rose-700">{e.expense_number}</span></Td>
              <Td>{fmtDate(e.expense_date)}</Td>
              <Td>{e.category_name || '—'}</Td>
              <Td>{e.payee || e.staff_name || e.supplier_name || '—'}</Td>
              <Td>{e.bill_ref || '—'}</Td>
              <Td>{(e.payment_method || '').toUpperCase()}</Td>
              <Td>{e.status}</Td>
              <Td right bold>{fmtC(e.amount, currency)}</Td>
            </tr>
          ))}
        </ReportTable>
      </>)}

      {tab === 'daily' && (
        <ReportTable
          head={[{ label: 'Date' }, { label: 'Entries', right: true }, { label: 'Total', right: true }]}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Grand Total</Td><Td right bold>{rows.length}</Td><Td right bold>{fmtC(total, currency)}</Td>
              </tr>
            </tfoot>
          }>
          {byDay.map(([d, v]) => (
            <tr key={d} className="border-b border-gray-100 last:border-0">
              <Td bold>{fmtDate(d)}</Td>
              <Td right>{v.count}</Td>
              <Td right bold>{fmtC(v.total, currency)}</Td>
            </tr>
          ))}
        </ReportTable>
      )}

      {tab === 'monthly' && (
        <ReportTable
          head={[{ label: 'Group' }, ...byMonthGrp.monthList.map(mo => ({ label: mo, right: true })), { label: 'Total', right: true }]}>
          {GROUPS.filter(g => byMonthGrp.matrix.has(g)).map(g => {
            const mo = byMonthGrp.matrix.get(g)
            const gTotal = byMonthGrp.monthList.reduce((s, m2) => s + (mo.get(m2) || 0), 0)
            return (
              <tr key={g} className="border-b border-gray-100 last:border-0">
                <Td bold>{g.charAt(0).toUpperCase() + g.slice(1)}</Td>
                {byMonthGrp.monthList.map(m2 => <Td key={m2} right>{mo.get(m2) ? fmtC(mo.get(m2), currency) : '—'}</Td>)}
                <Td right bold>{fmtC(gTotal, currency)}</Td>
              </tr>
            )
          })}
          <tr className="border-t-2 border-gray-200">
            <Td bold>Total</Td>
            {byMonthGrp.monthList.map(m2 => {
              const mTotal = GROUPS.reduce((s, g) => s + (byMonthGrp.matrix.get(g)?.get(m2) || 0), 0)
              return <Td key={m2} right bold>{fmtC(mTotal, currency)}</Td>
            })}
            <Td right bold>{fmtC(total, currency)}</Td>
          </tr>
        </ReportTable>
      )}

      {tab === 'salary' && (
        <ReportTable
          head={[{ label: 'Staff' }, { label: 'Role' }, { label: 'Days', right: true },
            { label: 'Salary/Rate', right: true }, { label: 'Earned', right: true },
            { label: 'Salary Paid', right: true }, { label: 'Advances', right: true },
            { label: 'Other', right: true }, { label: 'Total Paid', right: true },
            { label: 'Due', right: true }]}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Total</Td><Td /><Td /><Td />
                <Td right bold>{fmtC(payrollRows.reduce((s, r) => s + r.earned, 0), currency)}</Td>
                <Td right bold>{fmtC(payrollRows.reduce((s, r) => s + r.salary, 0), currency)}</Td>
                <Td right bold>{fmtC(payrollRows.reduce((s, r) => s + r.advance, 0), currency)}</Td>
                <Td right bold>{fmtC(payrollRows.reduce((s, r) => s + r.other, 0), currency)}</Td>
                <Td right bold>{fmtC(payrollRows.reduce((s, r) => s + r.salary + r.advance + r.other, 0), currency)}</Td>
                <Td right bold>{fmtC(payrollRows.reduce((s, r) => s + Math.max(0, r.earned - r.salary - r.advance), 0), currency)}</Td>
              </tr>
            </tfoot>
          }>
          {payrollRows.map(r => {
            const totalPaid = r.salary + r.advance + r.other
            const due = Math.max(0, r.earned - r.salary - r.advance)
            return (
              <tr key={r.id ?? r.name} className="border-b border-gray-100 last:border-0">
                <Td bold>{r.name}{!r.linked && <span className="ml-1 text-[10px] font-bold text-gray-400 uppercase">unlinked</span>}{r.isDaily && <span className="ml-1 text-[10px] font-black text-sky-500 uppercase">daily</span>}</Td>
                <Td>{r.role || '—'}</Td>
                <Td right>{r.days || '—'}</Td>
                <Td right>{r.isDaily ? `${fmtC(r.rate, currency)}/d` : r.monthly ? fmtC(r.monthly, currency) : '—'}</Td>
                <Td right bold>{r.earned ? fmtC(r.earned, currency) : '—'}</Td>
                <Td right bold>{fmtC(r.salary, currency)}</Td>
                <Td right>{r.advance ? fmtC(r.advance, currency) : '—'}</Td>
                <Td right>{r.other ? fmtC(r.other, currency) : '—'}</Td>
                <Td right bold>{fmtC(totalPaid, currency)}</Td>
                <Td right><span className={due > 0 ? 'text-rose-600 font-extrabold' : r.earned ? 'text-emerald-600 font-bold' : 'text-gray-300'}>{r.earned ? (due > 0 ? fmtC(due, currency) : 'paid') : '—'}</span></Td>
              </tr>
            )
          })}
          {payrollRows.length === 0 && (
            <tr><Td>No staff yet — add people on the Expenses screen's Staff strip.</Td></tr>
          )}
        </ReportTable>
      )}

      {tab === 'payouts' && (
        <ReportTable
          head={[{ label: 'Date' }, { label: 'EXP #' }, { label: 'Staff' }, { label: 'Type' }, { label: 'Category' }, { label: 'Amount', right: true }]}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Total</Td><Td /><Td /><Td /><Td />
                <Td right bold>{fmtC(payoutsByDay.reduce((s, g) => s + g.total, 0), currency)}</Td>
              </tr>
            </tfoot>
          }>
          {payoutsByDay.map(g => (<React.Fragment key={g.d}>
            <tr className="bg-rose-50/60">
              <Td bold>{fmtDate(g.d)}</Td>
              <Td /><Td /><Td />
              <Td><span className="text-[10px] font-extrabold text-rose-500 uppercase">{g.list.length} payout{g.list.length === 1 ? '' : 's'}</span></Td>
              <Td right bold>{fmtC(g.total, currency)}</Td>
            </tr>
            {g.list.map(e => (
              <tr key={e.id} onClick={() => openLedger(e.staff_id)}
                className="border-b border-gray-100 last:border-0 cursor-pointer hover:bg-rose-50/50 transition-colors">
                <Td />
                <Td><span className="font-mono text-[11px] font-bold text-rose-700">{e.expense_number}</span></Td>
                <Td bold>{e.staff_name || e.payee || '—'}{e.staff_role ? <span className="ml-1 text-[10px] font-bold text-gray-400">{e.staff_role}</span> : null}</Td>
                <Td><span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase ${payType(e) === 'salary' ? 'bg-violet-100 text-violet-700' : payType(e) === 'advance' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}`}>{payType(e)}</span></Td>
                <Td>{e.category_name || '—'}</Td>
                <Td right bold>{fmtC(e.amount, currency)}</Td>
              </tr>
            ))}
          </React.Fragment>))}
          {payoutsByDay.length === 0 && (
            <tr><Td>No staff payouts in this period.</Td></tr>
          )}
        </ReportTable>
      )}

      {tab === 'ledger' && (<div className="space-y-4">
        {/* Picker — all staff + Unlinked bucket for payee-only payouts */}
        <div className="flex items-center gap-2 flex-wrap">
          <select value={ledgerStaff} onChange={e => setLedgerStaff(e.target.value)}
            className="text-sm font-semibold border border-gray-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-rose-300 min-w-[220px]">
            <option value="">Pick a person…</option>
            {(staffRows || []).filter(s => s.is_active).map(s => (
              <option key={s.id} value={String(s.id)}>{s.name}{s.role_label ? ` — ${s.role_label}` : ''}</option>
            ))}
            {(staffRows || []).filter(s => !s.is_active).map(s => (
              <option key={s.id} value={String(s.id)}>{s.name} (inactive)</option>
            ))}
            {unlinkedRows.length > 0 && (
              <option value="unlinked">⚠ Unlinked payouts ({unlinkedRows.length})</option>
            )}
          </select>
          {selStaff && (
            <div className="flex gap-2">
              <button onClick={() => setPayForm({ kind: 'advance', amount: '', method: 'cash', notes: '' })}
                className="px-3 py-2 rounded-lg text-xs font-extrabold bg-amber-100 text-amber-700 border border-amber-200 hover:bg-amber-200 transition-colors">
                + Advance
              </button>
              {ledgerStats?.due > 0 && (
                <button onClick={() => setPayForm({ kind: 'salary', amount: String(ledgerStats.due), method: 'cash', notes: '' })}
                  className="px-3 py-2 rounded-lg text-xs font-extrabold bg-violet-600 text-white hover:bg-violet-700 transition-colors">
                  Pay remaining {fmtC(ledgerStats.due, currency)}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Header card — Salary / Given / To pay, the khata-book view */}
        {selStaff && ledgerStats && (
          <div className="border border-rose-200 bg-rose-50/50 rounded-xl px-4 py-3">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
              <div>
                <span className="text-sm font-extrabold text-gray-900">{selStaff.name}</span>
                <span className="ml-2 text-[11px] font-semibold text-gray-500">
                  {selStaff.role_label || '—'} · {ledgerStats.isDaily ? `${fmtC(selStaff.daily_rate, currency)}/day` : `${fmtC(selStaff.monthly_salary, currency)}/month`}
                  {selStaff.joined_on ? ` · joined ${fmtDate(selStaff.joined_on)}` : ''} · pay day: {salaryDay || 1}{ordinal(salaryDay || 1)}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                ['Salary', ledgerStats.isDaily ? `${fmtC(selStaff.daily_rate, currency)}/d × ${ledgerStats.days || 0}d` : fmtC(ledgerStats.earned, currency), 'text-gray-900'],
                ['Given', fmtC(ledgerStats.given, currency), 'text-amber-700'],
                ['To pay', ledgerStats.due > 0 ? fmtC(ledgerStats.due, currency) : 'settled', ledgerStats.due > 0 ? 'text-rose-600' : 'text-emerald-600'],
              ].map(([l, v, c]) => (
                <div key={l} className="px-3 py-1.5 bg-white border border-gray-200 rounded-lg min-w-[110px]">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">{l}</div>
                  <div className={`text-sm font-extrabold tabular-nums ${c}`}>{v}</div>
                </div>
              ))}
              {ledgerStats.adv > 0 && (
                <div className="px-3 py-1.5 bg-white border border-gray-200 rounded-lg">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">of which advances</div>
                  <div className="text-sm font-bold text-amber-600 tabular-nums">{fmtC(ledgerStats.adv, currency)}</div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Unlinked relink table */}
        {ledgerStaff === 'unlinked' && (
          unlinkedRows.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-400">No unlinked staff payouts in this period.</div>
          ) : (
            <ReportTable
              head={[{ label: 'Date' }, { label: 'EXP #' }, { label: 'Payee' }, { label: 'Category' }, { label: 'Amount', right: true }, { label: 'Link to' }, { label: '' }]}>
              {unlinkedRows.map(e => (
                <tr key={e.id} className="border-b border-gray-100 last:border-0">
                  <Td>{fmtDate(e.expense_date)}</Td>
                  <Td><span className="font-mono text-[11px] font-bold text-rose-700">{e.expense_number}</span></Td>
                  <Td bold>{e.payee || '—'}</Td>
                  <Td>{e.category_name || '—'}</Td>
                  <Td right bold>{fmtC(e.amount, currency)}</Td>
                  <Td>
                    <select value={linkSel[e.id] || ''} onChange={ev => setLinkSel(m => ({ ...m, [e.id]: ev.target.value }))}
                      className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-rose-300 max-w-[160px]">
                      <option value="">Pick staff…</option>
                      {(staffRows || []).map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                    </select>
                  </Td>
                  <Td right>
                    <button onClick={() => linkPayout(e.id)} disabled={!linkSel[e.id]}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40">
                      Link
                    </button>
                  </Td>
                </tr>
              ))}
            </ReportTable>
          )
        )}

        {/* Month-grouped payout list */}
        {selStaff && (
          ledgerByMonth.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-400">No payouts to {selStaff.name} in this period.</div>
          ) : ledgerByMonth.map(g => (
            <div key={g.k}>
              <div className="flex items-baseline justify-between mb-1.5">
                <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider">{fmtMonth(g.k)}</div>
                <div className="text-[11px] font-bold text-gray-500">given {fmtC(g.total, currency)}</div>
              </div>
              <ReportTable
                head={[{ label: 'Date' }, { label: 'Type' }, { label: 'EXP #' }, { label: 'Paid via' }, { label: 'Ref' }, { label: 'Notes' }, { label: 'Amount', right: true }]}
                footer={
                  <tfoot>
                    <tr className="border-t-2 border-gray-200">
                      <Td bold>{fmtMonth(g.k)} total</Td><Td /><Td /><Td /><Td /><Td />
                      <Td right bold>{fmtC(g.total, currency)}</Td>
                    </tr>
                  </tfoot>
                }>
                {g.list.map(e => (
                  <tr key={e.id} className={`border-b border-gray-100 last:border-0 ${e.status === 'pending' ? 'opacity-70' : ''}`}>
                    <Td bold>{fmtDate(e.expense_date)}{e.paid_date && e.paid_date !== e.expense_date && <div className="text-[10px] font-semibold text-gray-400">paid {fmtDate(e.paid_date)}</div>}</Td>
                    <Td><span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase ${payType(e) === 'salary' ? 'bg-violet-100 text-violet-700' : payType(e) === 'advance' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}`}>{payType(e)}</span>{e.status === 'pending' && <span className="ml-1 text-[10px] font-bold text-amber-600 uppercase">pending</span>}</Td>
                    <Td><span className="font-mono text-[11px] font-bold text-rose-700">{e.expense_number}</span></Td>
                    <Td>{(e.payment_method || '').toUpperCase() || '—'}</Td>
                    <Td>{e.txn_ref || e.bill_ref || '—'}</Td>
                    <Td className="text-gray-500">{e.notes || '—'}</Td>
                    <Td right bold>{fmtC(e.amount, currency)}</Td>
                  </tr>
                ))}
              </ReportTable>
            </div>
          ))
        )}

        {!selStaff && ledgerStaff !== 'unlinked' && (
          <div className="py-12 text-center text-sm text-gray-400">Pick a person to see their payout history.</div>
        )}
      </div>)}

      {/* Pay modal — +Advance or Pay remaining. Salary posts land under
          'Staff Salary' so month splits stay honest; amount prefills the
          due so a post-advance settlement can never double-pay. */}
      {payForm && selStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => !payBusy && setPayForm(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="text-sm font-extrabold text-gray-900">
              {payForm.kind === 'advance' ? `Advance to ${selStaff.name}` : `Pay ${selStaff.name}`}
            </div>
            {ledgerStats && (
              <div className="text-[11px] font-semibold text-gray-500">
                {payForm.kind === 'salary'
                  ? `Salary ${fmtC(ledgerStats.earned, currency)} − given ${fmtC(ledgerStats.given, currency)} = ${fmtC(ledgerStats.due, currency)} to pay`
                  : `Given so far ${fmtC(ledgerStats.given, currency)} · salary ${fmtC(ledgerStats.earned, currency)}`}
              </div>
            )}
            <input type="number" min="0" step="1" autoFocus value={payForm.amount}
              onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))}
              placeholder="Amount" className="w-full text-lg font-extrabold border border-gray-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-rose-300" />
            <input type="text" value={payForm.notes} onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))}
              placeholder="Note (optional)" className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-rose-300" />
            <div className="flex gap-1.5">
              {['cash', 'upi', 'card', 'bank'].map(m => (
                <button key={m} onClick={() => setPayForm(f => ({ ...f, method: m }))}
                  className={`flex-1 py-2 rounded-lg text-xs font-extrabold capitalize border transition-colors ${payForm.method === m ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-gray-600 border-gray-200 hover:border-rose-300'}`}>
                  {m}
                </button>
              ))}
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setPayForm(null)} disabled={payBusy}
                className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-700">Cancel</button>
              <button onClick={postPayout} disabled={payBusy}
                className={`px-5 py-2 rounded-lg text-xs font-extrabold text-white transition-colors ${payForm.kind === 'advance' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-violet-600 hover:bg-violet-700'} disabled:opacity-50`}>
                {payBusy ? 'Saving…' : payForm.kind === 'advance' ? 'Give advance' : 'Pay'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'kitchen' && (
        <ReportTable head={entryHead}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Grand Total</Td>
                <Td /><Td /><Td /><Td /><Td /><Td />
                <Td right bold>{fmtC(kitchenTotal, currency)}</Td>
              </tr>
            </tfoot>
          }>
          {kitchenRows.map(e => (
            <tr key={e.id} className="border-b border-gray-100 last:border-0">
              <Td><span className="font-mono text-[11px] font-bold text-rose-700">{e.expense_number}</span></Td>
              <Td>{fmtDate(e.expense_date)}</Td>
              <Td>{e.category_name || '—'}</Td>
              <Td>{e.payee || e.staff_name || e.supplier_name || '—'}</Td>
              <Td>{e.bill_ref || '—'}</Td>
              <Td>{(e.payment_method || '').toUpperCase()}</Td>
              <Td>{e.status}</Td>
              <Td right bold>{fmtC(e.amount, currency)}</Td>
            </tr>
          ))}
          {kitchenRows.length === 0 && (
            <tr><Td>No kitchen-group expenses in this period.</Td></tr>
          )}
        </ReportTable>
      )}
    </ReportShell>
  )
}

// ---------- Customer Outstanding (Khata) ----------
export function KhataOutstandingPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const { data, loading, error } = useReport(() => window.api.billing.getKhataSummary(), [])
  const [search, setSearch] = useState('')

  const groups = useMemo(() => {
    const list = (data?.byCustomer || []).map(g => ({ ...g }))
    if (!search.trim()) return list
    const q = search.trim().toLowerCase()
    return list.filter(g => (g.customer || '').toLowerCase().includes(q) || (g.group_name || '').toLowerCase().includes(q))
  }, [data, search])

  const grandOut = groups.reduce((s, g) => s + g.total_amount, 0)
  const doc = reportDoc({
    title: 'Customer Outstanding', subtitle: 'Pending khata balances by customer',
    meta: [['Customers', groups.length], ['Pending bills', data?.pendingCount ?? 0], ['Total outstanding', fmtC(grandOut, currency)]],
    head: [{ label: 'Customer' }, { label: 'Group' }, { label: 'Bills', right: true }, { label: 'Oldest Bill' }, { label: 'Outstanding', right: true }],
    rows: groups.map(g => [g.customer, g.group_name || '—', g.bill_count, g.oldest_bill ? fmtDate(g.oldest_bill) : '—', fmtC(g.total_amount, currency)]),
    foot: [['Total', '', groups.reduce((s, g) => s + g.bill_count, 0), '', fmtC(grandOut, currency)]],
  })

  return (
    <ReportShell title="Customer Outstanding" description="Pending khata balances — who owes what since when"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Customers', value: groups.length },
        { label: 'Pending Bills', value: groups.reduce((s, g) => s + g.bill_count, 0) },
        { label: 'Outstanding', value: fmtC(grandOut, currency) },
      ]}
      emptyText="No khata balance pending"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Top Debtors" desc="Highest outstanding khata balances">
            <HBarChart data={keyTotals(groups, { key: g => g.customer, value: g => g.total_amount, top: 12 })} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Outstanding Mix" desc="Share of outstanding by customer">
            <MixDonut data={keyTotals(groups, { key: g => g.customer, value: g => g.total_amount, top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search customer…"
          className="px-3 py-2 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500 w-44" />
      }
      doc={doc} dateTag="khata-outstanding">
      <ReportTable
        head={[{ label: 'Customer' }, { label: 'Group' }, { label: 'Bills', right: true }, { label: 'Oldest Bill' }, { label: 'Outstanding', right: true }]}
        footer={
          <tfoot><tr className="border-t-2 border-gray-300 bg-gray-50">
            <Td bold>Total</Td><Td /><Td right bold>{groups.reduce((s, g) => s + g.bill_count, 0)}</Td><Td /><Td right bold>{fmtC(grandOut, currency)}</Td>
          </tr></tfoot>
        }>
        {groups.map((g, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>{g.customer}{!g.linked && <span className="ml-1.5 text-[10px] font-bold text-gray-400 uppercase">name only</span>}</Td>
            <Td>{g.group_name || '—'}</Td>
            <Td right>{g.bill_count}</Td>
            <Td>{g.oldest_bill ? fmtDate(g.oldest_bill) : '—'}</Td>
            <Td right bold className="text-rose-600">{fmtC(g.total_amount, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Khata Collections ----------
export function KhataCollectionsPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(() => window.api.billing.getKhataCollections(range.start, range.end), [range])
  const [search, setSearch] = useState('')

  const rows = useMemo(() => {
    const list = Array.isArray(data) ? data : []
    if (!search.trim()) return list
    const q = search.trim().toLowerCase()
    return list.filter(p => (p.cust_name || p.khata_customer_name || '').toLowerCase().includes(q) || String(p.bill_number).includes(q))
  }, [data, search])

  const total = rows.reduce((s, p) => s + (Number(p.amount) || 0), 0)
  const doc = reportDoc({
    title: 'Khata Collections', subtitle: 'Credit-bill payments received',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['Collected', fmtC(total, currency)]],
    head: [{ label: 'Date' }, { label: 'Bill' }, { label: 'Customer' }, { label: 'Method' }, { label: 'Collected By' }, { label: 'Amount', right: true }],
    rows: rows.map(p => [fmtDateTime(p.completed_at), p.bill_number, p.cust_name || p.khata_customer_name || '—', (p.method || '').toUpperCase(), p.collected_by_name || '—', fmtC(p.amount, currency)]),
    foot: [['Total', '', '', '', '', fmtC(total, currency)]],
  })

  return (
    <ReportShell title="Khata Collections" description="Payments received against khata (credit) bills"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Collections', value: rows.length },
        { label: 'Collected', value: fmtC(total, currency) },
      ]}
      emptyText="No collections in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Collections by Day" desc="Khata payments received per day">
            <TrendChart data={timeSeries(rows, { date: r => r.completed_at, value: r => r.amount, start: range.start, end: range.end })} money={currency} color="#14B8A6" />
          </ChartCard>
          <ChartCard title="Method Mix" desc="Share of collections by payment method">
            <MixDonut data={keyTotals(rows, { key: r => r.method || 'other', value: r => r.amount, top: 6 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Customer / bill…"
            className="px-3 py-2 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500 w-40" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Bill' }, { label: 'Customer' }, { label: 'Method' }, { label: 'Collected By' }, { label: 'Amount', right: true }]}
        footer={
          <tfoot><tr className="border-t-2 border-gray-300 bg-gray-50">
            <Td bold>Total</Td><Td /><Td /><Td /><Td /><Td right bold>{fmtC(total, currency)}</Td>
          </tr></tfoot>
        }>
        {rows.map((p, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDateTime(p.completed_at)}</Td>
            <Td>{p.bill_number}</Td>
            <Td bold>{p.cust_name || p.khata_customer_name || '—'}</Td>
            <Td><span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 text-[11px] font-bold uppercase">{(p.method || '—').toUpperCase()}</span></Td>
            <Td>{p.collected_by_name || '—'}</Td>
            <Td right bold>{fmtC(p.amount, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Customer History ----------
export function CustomerHistoryPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const { data: customers, loading: cLoading } = useReport(() => window.api.customers.list(), [])
  const [custId, setCustId] = useState('')
  const { data: hist, loading: hLoading } = useReport(
    () => custId ? window.api.customers.history(custId) : Promise.resolve(null),
    [custId])

  const bills = hist?.success ? (hist.bills || []) : []
  const picked = (customers || []).find(c => String(c.id) === String(custId))
  const totBilled = bills.reduce((s, b) => s + (Number(b.grand_total) || 0), 0)
  const totOut = bills.reduce((s, b) => s + (Number(b.outstanding) || 0), 0)

  const doc = reportDoc({
    title: 'Customer History', subtitle: picked ? `${picked.name} — all bills` : 'Per-customer bill history',
    meta: [['Customer', picked?.name || '—'], ['Bills', bills.length], ['Billed', fmtC(totBilled, currency)], ['Outstanding', fmtC(totOut, currency)]],
    head: [{ label: 'Bill' }, { label: 'Date' }, { label: 'Method' }, { label: 'Status' }, { label: 'Total', right: true }, { label: 'Paid', right: true }, { label: 'Due', right: true }],
    rows: bills.map(b => [b.bill_number, fmtDate(b.paid_at), (b.payment_method || '—').toUpperCase(), b.is_voided ? 'VOID' : (b.khata_status === 'pending' ? 'KHATA' : 'PAID'), fmtC(b.grand_total, currency), fmtC(b.collected, currency), b.outstanding > 0 ? fmtC(b.outstanding, currency) : '—']),
    foot: [['Total', '', '', '', fmtC(totBilled, currency), '', fmtC(totOut, currency)]],
  })

  return (
    <ReportShell title="Customer History" description="Pick a customer — every bill, payment and pending due"
      onBack={onBack} loading={cLoading || (custId && hLoading)} error={false}
      isEmpty={custId && bills.length === 0} emptyText="No bills for this customer"
      charts={custId ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Money Position" desc="Billed vs collected vs outstanding">
            <BarsChart data={[
              { x: 'Billed', y: totBilled },
              { x: 'Collected', y: bills.reduce((s, b) => s + (Number(b.collected) || 0), 0) },
              { x: 'Outstanding', y: totOut },
            ]} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Billed by Method" desc="Share of this customer's billed total">
            <MixDonut data={keyTotals(bills.filter(b => !b.is_voided), { key: b => b.payment_method || 'other', value: b => b.grand_total, top: 6 })} money={currency} />
          </ChartCard>
        </div>
      ) : undefined}
      stats={[
        { label: 'Bills', value: bills.length },
        { label: 'Billed', value: fmtC(totBilled, currency) },
        { label: 'Outstanding', value: fmtC(totOut, currency) },
      ]}
      filters={
        <select value={custId} onChange={e => setCustId(e.target.value)}
          className="text-sm font-semibold border border-gray-200 rounded-lg px-3 py-1.5 bg-white outline-none focus:border-amber-500 min-w-56">
          <option value="">— pick a customer —</option>
          {(customers || []).map(c => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
        </select>
      }
      doc={custId ? doc : undefined} dateTag="customer-history">
      {!custId ? (
        <div className="text-center text-sm text-gray-400 py-16">Pick a customer above to see their full bill history</div>
      ) : (
        <ReportTable
          head={[{ label: 'Bill' }, { label: 'Date' }, { label: 'Method' }, { label: 'Status' }, { label: 'Total', right: true }, { label: 'Paid', right: true }, { label: 'Due', right: true }]}>
          {bills.map(b => (
            <tr key={b.id} className={`border-b border-gray-100 last:border-0 ${b.is_voided ? 'opacity-50 line-through' : ''}`}>
              <Td bold>{b.bill_number}</Td>
              <Td>{fmtDate(b.paid_at)}</Td>
              <Td>{(b.payment_method || '—').toUpperCase()}</Td>
              <Td>{b.is_voided ? 'VOID' : b.khata_status === 'pending' ? <span className="text-rose-600 font-bold">KHATA</span> : 'PAID'}</Td>
              <Td right>{fmtC(b.grand_total, currency)}</Td>
              <Td right>{fmtC(b.collected, currency)}</Td>
              <Td right bold className={b.outstanding > 0 ? 'text-rose-600' : ''}>{b.outstanding > 0 ? fmtC(b.outstanding, currency) : '—'}</Td>
            </tr>
          ))}
        </ReportTable>
      )}
    </ReportShell>
  )
}

// ---------- Stock Snapshot ----------
export function StockSnapshotPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const { data, loading, error } = useReport(() => window.api.inventory.getAll(), [])
  const [scope, setScope] = useState('liquor')
  const [search, setSearch] = useState('')

  const items = useMemo(() => {
    let list = (Array.isArray(data) ? data : []).filter(i => !i.is_parent_brand)
    list = list.filter(i => scope === 'all' ? true : scope === 'liquor' ? i.is_liquor : !i.is_liquor)
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      list = list.filter(i => (i.display_name || i.name || '').toLowerCase().includes(q))
    }
    return list
  }, [data, scope, search])

  const totVal = items.reduce((s, i) => s + (Number(i.current_stock) || 0) * (Number(i.cost_per_unit) || 0), 0)
  const doc = reportDoc({
    title: 'Stock Snapshot', subtitle: 'Current godown + counter stock at cost',
    meta: [['Scope', scope.toUpperCase()], ['Items', items.length], ['Value', fmtC(totVal, currency)]],
    head: [{ label: 'Item' }, { label: 'Category' }, { label: 'Godown', right: true }, { label: 'Counter', right: true }, { label: 'Total', right: true }, { label: 'Cost', right: true }, { label: 'Value', right: true }],
    rows: items.map(i => [i.display_name || i.name, i.category || '—', +(i.store_stock || 0), +(i.counter_stock || 0), +(i.current_stock || 0), fmtC(i.cost_per_unit, currency), fmtC((i.current_stock || 0) * (i.cost_per_unit || 0), currency)]),
    foot: [['Total', '', items.reduce((s, i) => s + (+i.store_stock || 0), 0), items.reduce((s, i) => s + (+i.counter_stock || 0), 0), items.reduce((s, i) => s + (+i.current_stock || 0), 0), '', fmtC(totVal, currency)]],
  })

  return (
    <ReportShell title="Stock Snapshot" description="Live godown + counter stock per item, valued at cost"
      onBack={onBack} loading={loading} error={error} isEmpty={items.length === 0}
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Value by Item" desc="Stock value at cost — top items">
            <HBarChart data={keyTotals(items, { key: i => i.display_name || i.name, value: i => (Number(i.current_stock) || 0) * (Number(i.cost_per_unit) || 0), top: 12 })} money={currency} />
          </ChartCard>
          <ChartCard title="Value by Category" desc="Share of stock value by category">
            <MixDonut data={keyTotals(items, { key: i => i.category || 'Uncategorised', value: i => (Number(i.current_stock) || 0) * (Number(i.cost_per_unit) || 0), top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      stats={[
        { label: 'Items', value: items.length },
        { label: 'Godown Units', value: items.reduce((s, i) => s + (+i.store_stock || 0), 0) },
        { label: 'Counter Units', value: items.reduce((s, i) => s + (+i.counter_stock || 0), 0) },
        { label: 'Value', value: fmtC(totVal, currency) },
      ]}
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-lg overflow-hidden border border-gray-200">
            {[['liquor', 'Bar'], ['kitchen', 'Kitchen'], ['all', 'All']].map(([k, l]) => (
              <button key={k} onClick={() => setScope(k)}
                className={`px-3 py-1.5 text-xs font-bold ${scope === k ? 'bg-sky-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>{l}</button>
            ))}
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search item…"
            className="px-3 py-2 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500 w-40" />
        </div>
      }
      doc={doc} dateTag={`stock-${scope}`}>
      <ReportTable
        head={[{ label: 'Item' }, { label: 'Category' }, { label: 'Godown', right: true }, { label: 'Counter', right: true }, { label: 'Total', right: true }, { label: 'Cost', right: true }, { label: 'Value', right: true }]}
        footer={
          <tfoot><tr className="border-t-2 border-gray-300 bg-gray-50">
            <Td bold>Total</Td><Td />
            <Td right bold>{items.reduce((s, i) => s + (+i.store_stock || 0), 0)}</Td>
            <Td right bold>{items.reduce((s, i) => s + (+i.counter_stock || 0), 0)}</Td>
            <Td right bold>{items.reduce((s, i) => s + (+i.current_stock || 0), 0)}</Td>
            <Td /><Td right bold>{fmtC(totVal, currency)}</Td>
          </tr></tfoot>
        }>
        {items.map(i => (
          <tr key={i.id} className="border-b border-gray-100 last:border-0">
            <Td bold>{i.display_name || i.name}</Td>
            <Td>{i.category || '—'}</Td>
            <Td right>{+(i.store_stock || 0)}</Td>
            <Td right>{+(i.counter_stock || 0)}</Td>
            <Td right bold className={(i.current_stock || 0) <= 0 ? 'text-red-600' : ''}>{+(i.current_stock || 0)}</Td>
            <Td right>{fmtC(i.cost_per_unit, currency)}</Td>
            <Td right>{fmtC((i.current_stock || 0) * (i.cost_per_unit || 0), currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Stock Summary ----------
// Range stock book per liquor item, category-grouped with subtotals:
//   Opening (= previous day's closing — chains with the daily register)
//   + Receipts + Returns − Sales − Breakage − Other Out ± Adjustments
//   = Closing.
// The Adjustments column is the honest balancing residual — everything the
// known buckets can't explain lands there instead of breaking the math.
const fmtQty = (v) => {
  const n = Number(v) || 0
  return n === 0 ? '—' : (Math.abs(n % 1) < 0.001 ? String(Math.round(n)) : n.toFixed(2))
}
export function StockSummaryPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [search, setSearch] = useState('')
  const [scope, setScope] = useState('bar')
  const { data, loading, error } = useReport(
    () => window.api.reports.stockSummary(range.start, range.end, scope), [range, scope])

  // Category-grouped rows: [header row] items… [subtotal row] — flat list
  // with row-type tags so the SAME structure drives screen + print/Excel.
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(r => !q || (r.item_name || '').toLowerCase().includes(q))
    const byCat = new Map()
    for (const r of list) {
      const cat = r.category || 'Other'
      if (!byCat.has(cat)) byCat.set(cat, [])
      byCat.get(cat).push(r)
    }
    const sumCat = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0)
    return [...byCat.entries()].map(([cat, rows]) => ({
      cat, rows,
      sub: {
        opening: sumCat(rows, 'opening'), receipts: sumCat(rows, 'receipts'),
        returns: sumCat(rows, 'returns'), sales: sumCat(rows, 'sales'),
        breakage: sumCat(rows, 'breakage'), other_out: sumCat(rows, 'other_out'),
        adjustments: sumCat(rows, 'adjustments'), closing: sumCat(rows, 'closing'),
      },
    }))
  }, [data, search])

  const totals = useMemo(() => groups.reduce((t, g) => ({
    opening: t.opening + g.sub.opening, receipts: t.receipts + g.sub.receipts,
    returns: t.returns + g.sub.returns, sales: t.sales + g.sub.sales,
    breakage: t.breakage + g.sub.breakage, other_out: t.other_out + g.sub.other_out,
    adjustments: t.adjustments + g.sub.adjustments, closing: t.closing + g.sub.closing,
  }), { opening: 0, receipts: 0, returns: 0, sales: 0, breakage: 0, other_out: 0, adjustments: 0, closing: 0 }), [groups])

  const HEAD = [{ label: 'Item' }, { label: scope === 'kitchen' ? 'Unit' : 'Size', right: true }, { label: 'Opening', right: true }, { label: 'Receipts', right: true }, { label: 'Returns', right: true }, { label: 'Sales', right: true }, { label: 'Breakage', right: true }, { label: 'Other Out', right: true }, { label: 'Adjust ±', right: true }, { label: 'Closing', right: true }]
  const sizeOf = (r) => scope === 'kitchen' ? (r.unit || '—') : (r.bottle_size_ml ? `${r.bottle_size_ml}` : '—')
  const rowCells = (r) => [r.item_name, sizeOf(r), fmtQty(r.opening), fmtQty(r.receipts), fmtQty(r.returns), fmtQty(r.sales), fmtQty(r.breakage), fmtQty(r.other_out), fmtQty(r.adjustments), fmtQty(r.closing)]
  const subCells = (label, s) => [label, '', fmtQty(s.opening), fmtQty(s.receipts), fmtQty(s.returns), fmtQty(s.sales), fmtQty(s.breakage), fmtQty(s.other_out), fmtQty(s.adjustments), fmtQty(s.closing)]

  const doc = reportDoc({
    title: scope === 'kitchen' ? 'Stock Summary — Kitchen' : 'Stock Summary — Bar', subtitle: 'Opening + receipts − sales ± adjustments = closing — chains with the daily register',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['Scope', scope.toUpperCase()]],
    head: HEAD,
    rows: groups.flatMap(g => [
      [`▸ ${g.cat}`, '', '', '', '', '', '', '', '', ''],
      ...g.rows.map(rowCells),
      subCells(`${g.cat} — subtotal`, g.sub),
    ]),
    foot: [subCells('GRAND TOTAL', totals)],
  })

  return (
    <ReportShell title="Stock Summary" description="Per-item stock book for the range — opening chains from the previous day's closing; adjustments are the balancing residual"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: `Opening${scope === 'bar' ? ' (btl)' : ''}`, value: fmtQty(totals.opening) },
        { label: 'Receipts', value: fmtQty(totals.receipts) },
        { label: 'Sales', value: fmtQty(totals.sales) },
        { label: `Closing${scope === 'bar' ? ' (btl)' : ''}`, value: fmtQty(totals.closing) },
      ]}
      emptyText={scope === 'kitchen' ? 'No kitchen stock activity in this range' : 'No liquor stock activity in this range'}
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-lg overflow-hidden border border-gray-200">
            {[['bar', 'Bar'], ['kitchen', 'Kitchen']].map(([k, l]) => (
              <button key={k} onClick={() => setScope(k)}
                className={`px-3 py-1.5 text-xs font-bold ${scope === k ? 'bg-sky-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>{l}</button>
            ))}
          </div>
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search item…"
            className="px-3 py-2 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500 w-40" />
        </div>
      }
      doc={doc} dateTag={`${scope}-${range.start}_to_${range.end}`}>
      <ReportTable head={HEAD}
        footer={
          <tfoot><tr className="border-t-2 border-gray-400 bg-gray-100">
            <Td bold>GRAND TOTAL</Td><Td />
            <Td right bold>{fmtQty(totals.opening)}</Td>
            <Td right bold>{fmtQty(totals.receipts)}</Td>
            <Td right bold>{fmtQty(totals.returns)}</Td>
            <Td right bold>{fmtQty(totals.sales)}</Td>
            <Td right bold>{fmtQty(totals.breakage)}</Td>
            <Td right bold>{fmtQty(totals.other_out)}</Td>
            <Td right bold>{fmtQty(totals.adjustments)}</Td>
            <Td right bold>{fmtQty(totals.closing)}</Td>
          </tr></tfoot>
        }>
        {groups.map(g => (
          <React.Fragment key={g.cat}>
            <tr className="bg-sky-50/70 border-b border-sky-100">
              <Td bold className="text-sky-800 uppercase tracking-wide text-[11px]">{g.cat}</Td>
              <Td /><Td /><Td /><Td /><Td /><Td /><Td /><Td /><Td />
            </tr>
            {g.rows.map((r, i) => (
              <tr key={i} className="border-b border-gray-100">
                <Td bold>{r.item_name}</Td>
                <Td right><span className="text-gray-400 text-[11px]">{sizeOf(r)}</span></Td>
                <Td right>{fmtQty(r.opening)}</Td>
                <Td right className="text-emerald-700">{fmtQty(r.receipts)}</Td>
                <Td right>{fmtQty(r.returns)}</Td>
                <Td right className="text-rose-700">{fmtQty(r.sales)}</Td>
                <Td right>{fmtQty(r.breakage)}</Td>
                <Td right>{fmtQty(r.other_out)}</Td>
                <Td right className={Number(r.adjustments) !== 0 ? 'text-amber-700 font-bold' : ''}>{fmtQty(r.adjustments)}</Td>
                <Td right bold>{fmtQty(r.closing)}</Td>
              </tr>
            ))}
            <tr className="border-b-2 border-gray-300 bg-gray-50">
              <Td bold className="text-gray-600">{g.cat} — subtotal</Td>
              <Td />
              <Td right bold>{fmtQty(g.sub.opening)}</Td>
              <Td right bold>{fmtQty(g.sub.receipts)}</Td>
              <Td right bold>{fmtQty(g.sub.returns)}</Td>
              <Td right bold>{fmtQty(g.sub.sales)}</Td>
              <Td right bold>{fmtQty(g.sub.breakage)}</Td>
              <Td right bold>{fmtQty(g.sub.other_out)}</Td>
              <Td right bold>{fmtQty(g.sub.adjustments)}</Td>
              <Td right bold>{fmtQty(g.sub.closing)}</Td>
            </tr>
          </React.Fragment>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Stock Movement ----------
const MV_LABEL = { in: 'In', out: 'Out', adjustment: 'Adjust', issue_to_counter: 'To Counter', return_to_store: 'To Godown' }
export function StockMovementPanel({ onBack }) {
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(() => window.api.inventory.getMovements(null, 2000, range.start, range.end), [range])
  const [search, setSearch] = useState('')
  const [dir, setDir] = useState('all')

  const rows = useMemo(() => {
    let list = Array.isArray(data) ? data : []
    if (dir !== 'all') list = list.filter(m => m.movement_type === dir)
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      list = list.filter(m => (m.item_name || '').toLowerCase().includes(q) || (m.reason || '').toLowerCase().includes(q))
    }
    return list
  }, [data, dir, search])

  const capped = Array.isArray(data) && data.length >= 2000

  const doc = reportDoc({
    title: 'Stock Movement', subtitle: 'Stock audit log across all items',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['Entries', rows.length], ['Filter', dir === 'all' ? 'All types' : (MV_LABEL[dir] || dir)]],
    head: [{ label: 'Date' }, { label: 'Item' }, { label: 'Type' }, { label: 'Qty', right: true }, { label: 'Reason' }, { label: 'By' }],
    rows: rows.map(m => [fmtDateTime(m.created_at), m.item_name || `#${m.inventory_item_id}`, MV_LABEL[m.movement_type] || m.movement_type, +m.quantity, m.reason || '—', m.created_by_name || '—']),
  })

  return (
    <ReportShell title="Stock Movement" description="Every stock change — purchases, sales, issues, adjustments"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Entries', value: rows.length },
        { label: 'Items Touched', value: new Set(rows.map(m => m.inventory_item_id)).size },
      ]}
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <div className="flex rounded-lg overflow-hidden border border-gray-200">
            {[['all', 'All'], ['in', 'In'], ['out', 'Out'], ['issue_to_counter', 'To Counter'], ['adjustment', 'Adjust']].map(([k, l]) => (
              <button key={k} onClick={() => setDir(k)}
                className={`px-2.5 py-1.5 text-[11px] font-bold ${dir === k ? 'bg-sky-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>{l}</button>
            ))}
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Item / reason…"
            className="px-3 py-2 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500 w-40" />
        </div>
      }
      charts={
        <div className="space-y-4">
          <ChartCard title="Movements by Day" desc="Entries per day, split by movement type">
            {(() => {
              const st = timeStack(rows, { date: r => r.created_at, key: r => MV_LABEL[r.movement_type] || r.movement_type, start: range.start, end: range.end })
              const C = { In: '#10B981', Out: '#F43F5E', 'To Counter': '#F59E0B', Adjust: '#8B5CF6', 'To Godown': '#0EA5E9' }
              return <StackedBars data={st.data} series={st.keys.map(k => ({ key: k, label: k, color: C[k] || '#94A3B8' }))} />
            })()}
          </ChartCard>
          <ChartCard title="Entries by Type" desc="Movement count per type in this range">
            <BarsChart data={keyTotals(rows, { key: r => MV_LABEL[r.movement_type] || r.movement_type, value: () => 1 }).map(t => ({ x: t.name, y: t.value }))} color="#6366F1" />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      {capped && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          Showing the latest <span className="font-bold">2,000</span> movements in this range — narrow the dates for the full log.
        </div>
      )}
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Item' }, { label: 'Type' }, { label: 'Qty', right: true }, { label: 'Reason' }, { label: 'By' }]}>
        {rows.map((m, i) => {
          const out = m.movement_type === 'out' || m.movement_type === 'issue_to_counter'
          return (
            <tr key={i} className="border-b border-gray-100 last:border-0">
              <Td className="whitespace-nowrap">{fmtDateTime(m.created_at)}</Td>
              <Td bold>{m.item_name || `#${m.inventory_item_id}`}</Td>
              <Td><span className={`px-1.5 py-0.5 rounded text-[11px] font-bold uppercase ${out ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}`}>{MV_LABEL[m.movement_type] || m.movement_type}</span></Td>
              <Td right bold className={out ? 'text-red-600' : 'text-emerald-700'}>{out ? '−' : '+'}{+m.quantity}</Td>
              <Td className="text-gray-500">{m.reason || '—'}</Td>
              <Td>{m.created_by_name || '—'}</Td>
            </tr>
          )
        })}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- VAT Report (Maharashtra MVAT Schedule D) ----------
// Liquor sits outside GST — VAT applies on the sale price, which is
// tax-inclusive: foreign liquor (IMFL/beer/mild) 50%, wine 40%, country
// liquor 50%. Billed basis = price actually charged; MRP basis = sealed
// bottles recomputed at MRP(+₹10 permitted markup on IMFL/country),
// beer/mild/wine at flat MRP. Pours always report on billed price —
// no statutory MRP basis exists for loose sales. Only TP-sourced stock
// counts (exempt-pool attribution) — non-TP sales stay out of VAT.
// Pricing runs client-side on raw billed rows — every basis switch or price
// edit recomputes instantly, no re-query. Basis: 'billed' = actual charged
// price; 'mrp' = flat MRP on sealed bottles; 'mrpplus' = MRP + user-set ₹
// add-on (the permitted markup — ₹10 by default, type any number). Pours
// and rows without MRP always price at billed — no MRP basis for loose sales.
const VAT_BASIS_OPTS = [
  { key: 'mrp', label: 'MRP' },
  { key: 'mrpplus', label: 'MRP +' },
  { key: 'billed', label: 'Billed' },
  { key: 'billedplus', label: 'Billed +' },
]

export function VatPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const [range, setRange] = useState(defaultRange())
  const [basis, setBasis] = useState('mrpplus')
  const [addonStr, setAddonStr] = useState('10')
  const [overrides, setOverrides] = useState({})
  const [rateOverrides, setRateOverrides] = useState({})   // vat_class -> raw typed rate (string; '' = back to default)
  const [editKey, setEditKey] = useState(null)
  const [editVal, setEditVal] = useState('')
  const [mrpEdit, setMrpEdit] = useState(null)
  const [mrpVal, setMrpVal] = useState('')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.vat(range.start, range.end, 'billed'), [range])
  const warn = data?.warnings || {}

  // One row per brand (item × bottle/pour): TP qty sums, billed sale sums for
  // the billed-unit fallback, and the latest sale's MRP wins — the report
  // prices today's bottles, so a mid-range MRP change uses the newest tag.
  const rows = useMemo(() => {
    const map = new Map()
    for (const r of (data?.rows || [])) {
      const key = `${r.inventory_item_id || r.brand_name}`
      let g = map.get(key)
      if (!g) {
        g = { key, inventory_item_id: r.inventory_item_id || null,
              item_name: r.item_name, brand_name: r.brand_name, scm_item_code: r.scm_item_code,
              vat_class: r.vat_class, vat_rate: r.vat_rate, sealed: r.sealed,
              peg_ml: null, bottle_ml: null,
              mrp: 0, qty: 0, billed: 0, partial: 0, unclassified: 0, mrp_missing: 0 }
        map.set(key, g)
      }
      if (r.peg_size_ml != null) g.peg_ml = Number(r.peg_size_ml)
      if (r.bottle_size_ml != null) g.bottle_ml = Number(r.bottle_size_ml)
      g.qty += Number(r.qty) || 0
      g.billed += Number(r.sale_price) || 0
      if (r.partial) g.partial = 1
      if (r.unclassified) g.unclassified = 1
      if (r.mrp_missing) g.mrp_missing = 1
      const at = r.sold_at || ''
      if (Number(r.mrp) > 0 && at >= (g.mrpAt || '')) { g.mrp = Number(r.mrp); g.mrpAt = at }
    }
    return [...map.values()].sort((a, b) =>
      (a.vat_class || '').localeCompare(b.vat_class || '')
      || (a.brand_name || '').localeCompare(b.brand_name || ''))
  }, [data])

  const addon = Math.max(0, Number(addonStr) || 0)
  // Resolved price per brand: explicit edit > MRP basis > billed (MRP rows
  // only). No-MRP rows stay unpriced until a price is entered — sale,
  // taxable and VAT all flow from unit × TP qty.
  const priced = useMemo(() => rows.map((g) => {
    const billedUnit = g.qty > 0 ? g.billed / g.qty : 0
    // No billed-price fallback — a missing MRP reports the bottle as sold
    // but unpriced until the operator enters a price. Substituting the
    // billed amount silently would misstate the vend filing.
    let unit = 0, src = 'unpriced'
    // Add-on applies only where the markup is permitted — IMFL and Country
    // Liquor (backend VAT_MRP_MARKUP: spirits/country). Beer/wine stay flat MRP.
    const markupOk = g.vat_class === 'IMFL' || g.vat_class === 'Country Liquor'
    if (g.mrp > 0) {
      if (basis === 'billed') { unit = billedUnit; src = 'billed' }
      else {
        const base = basis === 'mrp' ? g.mrp : g.mrp + (markupOk ? addon : 0)
        unit = base
        src = basis === 'mrp' || !markupOk ? 'MRP' : `MRP+₹${addon}`
      }
    }
    const ov = overrides[g.key]
    if (ov != null && ov > 0) { unit = ov; src = 'edited' }
    // Per-class rate override wins — Schedule D defaults are a starting point,
    // not law for every filing year. Overrides are raw strings: '' or an
    // out-of-range value falls back to the default rather than zero.
    const rawRate = rateOverrides[g.vat_class]
    const numRate = rawRate === '' || rawRate == null ? NaN : Number(rawRate)
    const rate = Number.isFinite(numRate) && numRate >= 0 && numRate < 100 ? numRate : g.vat_rate
    const sale = unit * g.qty
    const vat = sale * rate / (100 + rate)
    return { ...g, unit, src, sale, taxable: sale - vat, vat_amount: vat, vat_rate: rate }
  }), [rows, basis, addon, overrides, rateOverrides])

  const q = search.trim().toLowerCase()
  const filtered = useMemo(() => !q ? priced : priced.filter((r) =>
    (r.brand_name || '').toLowerCase().includes(q)
    || (r.scm_item_code || '').toLowerCase().includes(q)
    || (r.vat_class || '').toLowerCase().includes(q)
  ), [priced, q])

  const commitPrice = (key) => {
    const v = parseFloat(editVal)
    setOverrides((o) => {
      const n = { ...o }
      if (v > 0) n[key] = v; else delete n[key]
      return n
    })
    setEditKey(null)
  }

  // Explicit save — writes the entered price to inventory_items.mrp through
  // the menu.price-gated inventory:update AND applies it to this report.
  // Plain Enter/blur commits stay report-local; this is the opt-in stock fix.
  const saveMrp = async (row, v) => {
    if (!(v > 0) || !row?.inventory_item_id) return
    try {
      const r = await window.api.inventory.update(row.inventory_item_id, { mrp: v })
      if (r?.success) {
        toast.success(`MRP saved to stock — ${row.brand_name}`)
        setOverrides((o) => ({ ...o, [row.key]: v }))
      }
      else toast.error(r?.error || 'Stock MRP update failed — report price kept')
    } catch (e) {
      toast.error(e?.message || 'Stock MRP update failed')
    }
  }

  const commitMrp = (row) => {
    const v = parseFloat(mrpVal)
    setMrpEdit(null)
    if (v > 0) saveMrp(row, v)
  }

  // Filter-bar rate chips — store the raw typed string verbatim so the box
  // can be cleared mid-edit; pricing falls back to the default while empty.
  const setRateChip = (cls, raw) => {
    setRateOverrides((o) => ({ ...o, [cls]: raw }))
  }

  const groups = useMemo(() => {
    const map = new Map()
    for (const r of filtered) {
      const g = map.get(r.vat_class) || { cls: r.vat_class, rate: r.vat_rate, qty: 0, sale: 0, taxable: 0, vat: 0, missing: 0 }
      g.qty += Number(r.qty) || 0
      g.sale += r.sale || 0
      g.taxable += r.taxable || 0
      g.vat += r.vat_amount || 0
      if (r.sealed === 1 && !(r.mrp > 0)) g.missing += 1
      map.set(r.vat_class, g)
    }
    return [...map.values()].sort((a, b) => b.sale - a.sale)
  }, [filtered])

  const tot = groups.reduce((a, g) => ({
    sale: a.sale + g.sale, taxable: a.taxable + g.taxable,
    vat: a.vat + g.vat, missing: a.missing + g.missing,
  }), { sale: 0, taxable: 0, vat: 0, missing: 0 })
  const editedCount = Object.keys(overrides).length
  const rateEdited = Object.keys(rateOverrides).filter(c => {
    const v = Number(rateOverrides[c])
    return rateOverrides[c] !== '' && Number.isFinite(v) && v >= 0 && v < 100
  })


  const HEAD = [{ label: 'Item' }, { label: 'SCM Code' }, { label: 'VAT Class' }, { label: 'TP Qty', right: true }, { label: 'MRP', right: true }, { label: 'Sale Price', right: true }, { label: 'Sale Value', right: true }, { label: 'Rate', right: true }, { label: 'Taxable', right: true }, { label: 'VAT', right: true }]

  const doc = reportDoc({
    title: 'VAT Report', subtitle: 'Maharashtra MVAT — VAT on TP stock sold, tax-inclusive sale price',
    meta: [
      ['From', fmtDate(range.start)], ['To', fmtDate(range.end)],
      ['Basis', basis === 'mrp' ? 'MRP' : basis === 'mrpplus' ? `MRP + ₹${addon}` : basis === 'billedplus' ? `Billed + ₹${addon}` : 'Billed price'],
      ...(editedCount ? [['Edited prices', `${editedCount} brand${editedCount > 1 ? 's' : ''} — marked *`]] : []),
      ...(rateEdited.length ? [['VAT rates', rateEdited.map(c => `${c} ${rateOverrides[c]}%`).join(', ')]] : []),
    ],
    head: HEAD,
    rows: filtered.map((r) => [
      r.brand_name + (r.src === 'edited' ? ' *' : ''),
      r.scm_item_code || '—',
      r.vat_class, r.qty,
      r.mrp > 0 ? fmtC(r.mrp, currency) : '—',
      r.src === 'unpriced' ? 'NOT PRICED' : fmtC(r.unit, currency),
      r.src === 'unpriced' ? '—' : fmtC(r.sale, currency),
      `${r.vat_rate}%`,
      r.src === 'unpriced' ? '—' : fmtC(r.taxable, currency),
      r.src === 'unpriced' ? '—' : fmtC(r.vat_amount, currency),
    ]),
    foot: [['Total', '', '', '', '', '', fmtC(tot.sale, currency), '', fmtC(tot.taxable, currency), fmtC(tot.vat, currency)]],
  })

  return (
    <ReportShell title="VAT Report" description="Maharashtra MVAT on TP stock sold — VAT backed out of tax-inclusive price. MRP is fetched automatically; set an add-on or click any price to edit it for this report."
      onBack={onBack} loading={loading} error={error} isEmpty={priced.length === 0}
      stats={[
        { label: 'Sale Value', value: fmtC(tot.sale, currency) },
        { label: 'Taxable', value: fmtC(tot.taxable, currency) },
        { label: 'VAT', value: fmtC(tot.vat, currency) },
        { label: 'No MRP', value: tot.missing, tone: tot.missing > 0 ? 'bad' : undefined },
      ]}
      emptyText="No TP-stock liquor sales in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="VAT by Class" desc="Share of VAT collected per excise class">
            <MixDonut data={groups.map(g => ({ name: g.cls, value: Number(g.vat) || 0 }))} money={currency} />
          </ChartCard>
          <ChartCard title="VAT by Brand" desc="Top brands by VAT amount">
            <HBarChart data={keyTotals(filtered, { key: r => r.brand_name || '—', value: r => r.vat_amount, top: 10 })} money={currency} color="#8B5CF6" />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <input type="search" placeholder="Search item / SCM…" value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-gray-300 text-[11px] font-semibold w-36 outline-none focus:border-amber-500 placeholder:text-gray-400" />
          <div className="flex items-stretch rounded-lg border border-gray-300 overflow-hidden text-[11px] font-bold">
            {VAT_BASIS_OPTS.map((o) => (
              <button key={o.key} onClick={() => setBasis(o.key)}
                className={`px-3 py-1.5 transition-colors ${basis === o.key ? 'bg-amber-500 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                {o.label}
              </button>
            ))}
            <span className={`flex items-center gap-0.5 px-2 border-l ${basis === 'mrpplus' || basis === 'billedplus' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-gray-100 text-gray-400 border-gray-200'}`}>
              ₹
              <input type="number" min="0" step="1" value={addonStr}
                onChange={(e) => setAddonStr(e.target.value)}
                disabled={basis !== 'mrpplus' && basis !== 'billedplus'}
                title={basis === 'mrpplus' ? 'Per-bottle add-on over MRP — ₹10 permitted markup by default' : basis === 'billedplus' ? 'Flat add-on over billed price — applied to every row' : 'Add-on amount — applies when MRP+ or Billed+ is selected'}
                className="w-12 py-1 bg-transparent outline-none font-bold text-amber-900 disabled:text-gray-400" />
            </span>
          </div>
          {/* Editable VAT % per class — Schedule-D defaults are a starting
              point; type a new rate and the whole report reprices. */}
          {groups.map((g) => (
            <span key={g.cls} className="flex items-center gap-1.5 rounded-lg border-2 border-amber-500 bg-white px-2.5 py-1 shadow-sm" title={`VAT rate for ${g.cls} — clear the box to restore ${g.rate}%`}>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">VAT {g.cls}</span>
              <input type="number" min="0" max="99" step="0.5" value={rateOverrides[g.cls] ?? g.rate}
                onChange={(e) => setRateChip(g.cls, e.target.value)}
                title={`VAT rate for ${g.cls} — clear the box to restore ${g.rate}%`}
                className="w-14 px-1 rounded border border-amber-300 bg-amber-50 text-right text-[13px] font-extrabold text-amber-900 outline-none focus:border-amber-600" />
              <span className="text-[12px] font-extrabold text-amber-800">%</span>
            </span>
          ))}
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}_${basis}`}>
      <div className="space-y-4">
        {(warn.ntp_lines > 0 || warn.unattributed > 0 || warn.pour_lines > 0 || warn.unclassified > 0) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 space-y-0.5">
            {(warn.ntp_lines > 0 || warn.unattributed > 0 || warn.pour_lines > 0) && (
              <div>
                Excluded from VAT:
                {warn.ntp_lines > 0 && <span className="font-bold"> {warn.ntp_lines} non-TP sale line{warn.ntp_lines > 1 ? 's' : ''}</span>}
                {warn.ntp_lines > 0 && (warn.unattributed > 0 || warn.pour_lines > 0) && ' ·'}
                {warn.unattributed > 0 && <span className="font-bold"> {warn.unattributed} line{warn.unattributed > 1 ? 's' : ''} with no stock movement (source unknown)</span>}
                {warn.unattributed > 0 && warn.pour_lines > 0 && ' ·'}
                {warn.pour_lines > 0 && <span className="font-bold"> {warn.pour_lines} pour line{warn.pour_lines > 1 ? 's' : ''} (pegs have no MRP basis)</span>}
              </div>
            )}
            {warn.unclassified > 0 && (
              <div>
                <span className="font-bold">{warn.unclassified} unclassified item{warn.unclassified > 1 ? 's' : ''}</span> included at 50% — set excise class in Bar Stock
              </div>
            )}
          </div>
        )}
        {groups.length > 0 && (
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(groups.length, 4)}, minmax(0, 1fr))` }}>
            {groups.map((g) => (
              <div key={g.cls} className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-700">{g.cls}</span>
                  <span className="text-[11px] font-bold text-amber-600">{g.rate}%</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between text-[11px] text-gray-500">
                  <span>Taxable</span><span className="font-semibold text-gray-700">{fmtC(g.taxable, currency)}</span>
                </div>
                <div className="flex items-baseline justify-between text-[11px] text-gray-500">
                  <span>VAT</span><span className="font-bold text-gray-900">{fmtC(g.vat, currency)}</span>
                </div>
                {g.missing > 0 && (
                  <div className="mt-1 text-[11px] font-bold text-amber-600">{g.missing} line{g.missing > 1 ? 's' : ''} missing MRP</div>
                )}
              </div>
            ))}
          </div>
        )}
        <ReportTable
          head={HEAD}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Total</Td>
                <Td /><Td /><Td /><Td /><Td />
                <Td right bold>{fmtC(tot.sale, currency)}</Td>
                <Td />
                <Td right bold>{fmtC(tot.taxable, currency)}</Td>
                <Td right bold>{fmtC(tot.vat, currency)}</Td>
              </tr>
            </tfoot>
          }>
          {filtered.map((r) => (
            <tr key={r.key} className="border-b border-gray-100 last:border-0">
              <Td>
                <span className="flex items-center gap-1.5">
                  {r.brand_name}
                  {r.mrp_missing === 1 && (
                    <button onClick={() => { setMrpEdit(r.key); setMrpVal('') }}
                      className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase hover:bg-amber-200"
                      title="No MRP on SKU — row is unpriced. Click to set the bottle MRP">No MRP</button>
                  )}
                  {r.partial === 1 && (
                    <span className="px-1 py-0.5 rounded bg-sky-100 text-sky-700 text-[10px] font-bold uppercase" title="Line was partly sold from non-TP stock — only the TP share counts">TP share</span>
                  )}
                  {r.unclassified === 1 && (
                    <span className="px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase" title="No excise class on SKU — reported at 50%; set class in Bar Stock">No Class</span>
                  )}
                </span>
              </Td>
              <Td className="text-gray-500 font-mono text-[11px]">{r.scm_item_code || '—'}</Td>
              <Td className="text-gray-500">{r.vat_class}</Td>
              <Td right>{r.qty}</Td>
              <Td right className="text-gray-500">
                {mrpEdit === r.key ? (
                  <span className="flex items-center justify-end gap-1">
                    <input autoFocus type="number" min="0" step="0.01" value={mrpVal}
                      onChange={(e) => setMrpVal(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') commitMrp(r); if (e.key === 'Escape') setMrpEdit(null) }}
                      placeholder="MRP"
                      className="w-20 px-1.5 py-0.5 text-right border border-amber-400 rounded text-[11px] font-bold outline-none" />
                    <button onClick={() => commitMrp(r)}
                      className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold hover:bg-amber-600">Save</button>
                  </span>
                ) : r.mrp > 0 ? (
                  <button onClick={() => { if (r.inventory_item_id) { setMrpEdit(r.key); setMrpVal(String(r.mrp)) } }}
                    className={`text-right ${r.inventory_item_id ? 'hover:text-amber-700' : 'cursor-default'}`}
                    title={r.inventory_item_id ? 'SKU MRP — click to edit in stock' : undefined}>
                    {fmtC(r.mrp, currency)}
                  </button>
                ) : (
                  r.inventory_item_id ? (
                    <button onClick={() => { setMrpEdit(r.key); setMrpVal('') }}
                      className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase hover:bg-amber-200"
                      title="No MRP on this SKU — click to set the bottle MRP">+MRP</button>
                  ) : '—'
                )}
              </Td>
              <Td right>
                {editKey === r.key ? (
                  <span className="flex items-center justify-end gap-1">
                    <input autoFocus type="number" min="0" step="0.01" value={editVal}
                      onChange={(e) => setEditVal(e.target.value)}
                      onBlur={() => commitPrice(r.key)}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditKey(null) }}
                      className="w-24 px-1.5 py-0.5 text-right border border-amber-400 rounded text-[11px] font-bold outline-none" />
                  </span>
                ) : (
                  <span className="flex items-center justify-end gap-1">
                    <button onClick={() => { setEditKey(r.key); setEditVal(r.unit > 0 ? r.unit.toFixed(2) : '') }}
                      title={r.src === 'edited' ? 'Edited price — click to change' : r.src === 'unpriced' ? 'No price on this SKU — click to enter the bottle price' : `Priced at ${r.src} — click to override`}
                      className="text-right leading-tight hover:text-amber-700">
                      {r.src === 'unpriced'
                        ? <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold uppercase">Set price</span>
                        : <span className={r.src === 'edited' ? 'font-bold text-amber-700' : 'font-semibold'}>{fmtC(r.unit, currency)}</span>}
                    </button>
                    {r.src === 'edited' && (
                      <button onClick={() => setOverrides((o) => { const n = { ...o }; delete n[r.key]; return n })}
                        title="Back to report price"
                        className="text-amber-500 hover:text-amber-700 text-[10px] font-bold px-0.5">↺</button>
                    )}
                  </span>
                )}
              </Td>
              <Td right bold={r.src === 'edited'}>{r.src === 'unpriced' ? '—' : fmtC(r.sale, currency)}</Td>
              <Td right className="text-gray-500">{r.vat_rate}%</Td>
              <Td right>{r.src === 'unpriced' ? '—' : fmtC(r.taxable, currency)}</Td>
              <Td right bold>{r.src === 'unpriced' ? '—' : fmtC(r.vat_amount, currency)}</Td>
            </tr>
          ))}
        </ReportTable>
      </div>
    </ReportShell>
  )
}

// ---------- TP vs Non-TP Sales ----------
// Every liquor sale split by stock source — same exempt-pool ledger the
// excise registers use (non-TP stock consumed first unless TP-first /
// sale markers say otherwise). Unknown = sale line with no stock movement.
const TPS_VIEWS = [
  { key: 'all', label: 'All' },
  { key: 'tp', label: 'TP' },
  { key: 'ntp', label: 'Non-TP' },
]

export function TpSalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [view, setView] = useState('all')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.tpSales(range.start, range.end), [range])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(r => view === 'all' || (view === 'tp' ? r.tp_qty > 0 : r.ntp_qty > 0))
      .filter(r => !q || (r.item_name || '').toLowerCase().includes(q)
        || (r.brand_name || '').toLowerCase().includes(q)
        || (r.scm_item_code || '').toLowerCase().includes(q))
    // Fold same-brand size variants into ONE brand row — sizes[] keeps each
    // variant's TP/NTP split; scm codes dedupe into a list.
    return foldBrands(list, {
      ml: r => Number(r.bottle_size_ml) || mlFromName(r.item_name),
      qty: () => 0, amt: () => 0,
      extra: (b, r) => {
        b.tp_qty = (b.tp_qty || 0) + (r.tp_qty || 0)
        b.tp_bottles = (b.tp_bottles || 0) + (r.tp_bottles || 0)
        b.tp_value = (b.tp_value || 0) + (r.tp_value || 0)
        b.ntp_qty = (b.ntp_qty || 0) + (r.ntp_qty || 0)
        b.ntp_bottles = (b.ntp_bottles || 0) + (r.ntp_bottles || 0)
        b.ntp_value = (b.ntp_value || 0) + (r.ntp_value || 0)
        b.unk_value = (b.unk_value || 0) + (r.unk_value || 0)
        if (!b.scms) b.scms = new Set()
        if (r.scm_item_code) b.scms.add(r.scm_item_code)
      },
    }).map(b => ({ ...b, scm_item_code: b.scms ? [...b.scms].join(' / ') : '' }))
      .sort((a, b) => (b.tp_value + b.ntp_value + b.unk_value) - (a.tp_value + a.ntp_value + a.unk_value))
  }, [data, view, search])

  const tot = rows.reduce((a, r) => ({
    tpQ: a.tpQ + r.tp_qty, ntpQ: a.ntpQ + r.ntp_qty,
    tpV: a.tpV + r.tp_value, ntpV: a.ntpV + r.ntp_value, unkV: a.unkV + r.unk_value,
    tpB: a.tpB + r.tp_bottles, ntpB: a.ntpB + r.ntp_bottles,
  }), { tpQ: 0, ntpQ: 0, tpV: 0, ntpV: 0, unkV: 0, tpB: 0, ntpB: 0 })
  const q3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000

  const HEAD = [{ label: 'Brand' }, { label: 'SCM Code' }, { label: 'Sizes' }, { label: 'TP Qty', right: true }, { label: 'TP Bottles', right: true }, { label: 'TP Value', right: true }, { label: 'Non-TP Qty', right: true }, { label: 'Non-TP Bottles', right: true }, { label: 'Non-TP Value', right: true }]

  const doc = reportDoc({
    title: 'TP vs Non-TP Sales', subtitle: 'Liquor sales split by stock source (TP / non-TP pool)',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['View', TPS_VIEWS.find(v => v.key === view)?.label || 'All']],
    head: HEAD,
    rows: rows.map((r) => [
      r.label, r.scm_item_code || '—', sizesText(r),
      q3(r.tp_qty), q3(r.tp_bottles), fmtC(r.tp_value, currency),
      q3(r.ntp_qty), q3(r.ntp_bottles), fmtC(r.ntp_value, currency),
    ]),
    foot: [['Total', '', '', q3(tot.tpQ), q3(tot.tpB), fmtC(tot.tpV, currency), q3(tot.ntpQ), q3(tot.ntpB), fmtC(tot.ntpV, currency)]],
  })

  return (
    <ReportShell title="TP vs Non-TP Sales" description="Liquor sales split by stock source — TP (Transport Pass) stock vs non-TP stock, per the excise pool ledger."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'TP Sales', value: fmtC(tot.tpV, currency), tone: 'good' },
        { label: 'Non-TP Sales', value: fmtC(tot.ntpV, currency) },
        { label: 'TP Bottles', value: q3(tot.tpB) },
        ...(tot.unkV > 0 ? [{ label: 'Unknown Source', value: fmtC(tot.unkV, currency), tone: 'bad' }] : []),
      ]}
      emptyText="No liquor sales in this range"
      charts={
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartCard title="TP vs Non-TP Mix" desc="Share of liquor sale value by stock source">
              <MixDonut data={[
                { name: 'TP', value: tot.tpV },
                { name: 'Non-TP', value: tot.ntpV },
                ...(tot.unkV > 0 ? [{ name: 'Unknown', value: tot.unkV }] : []),
              ]} money={currency} />
            </ChartCard>
            <ChartCard title="TP / Non-TP per Brand" desc="Top brands — stacked by source value">
              <StackedBars
                data={rows.slice(0, 10).map(r => ({ x: r.label, tp: r.tp_value, ntp: r.ntp_value }))}
                series={[{ key: 'tp', label: 'TP', color: '#10B981' }, { key: 'ntp', label: 'Non-TP', color: '#F43F5E' }]} money={currency} />
            </ChartCard>
          </div>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <div className="flex rounded-lg border border-gray-300 overflow-hidden text-[11px] font-bold">
            {TPS_VIEWS.map((o) => (
              <button key={o.key} onClick={() => setView(o.key)}
                className={`px-3 py-1.5 transition-colors ${view === o.key ? 'bg-amber-500 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                {o.label}
              </button>
            ))}
          </div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item / SCM code…"
            className="px-2.5 py-1.5 text-xs border border-gray-300 rounded-lg focus:outline-none focus:border-amber-500" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}_${view}`}>
      <ReportTable
        head={HEAD}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td>
              <Td />
              <Td />
              <Td right bold>{q3(tot.tpQ)}</Td>
              <Td right bold>{q3(tot.tpB)}</Td>
              <Td right bold className="text-emerald-700">{fmtC(tot.tpV, currency)}</Td>
              <Td right bold>{q3(tot.ntpQ)}</Td>
              <Td right bold>{q3(tot.ntpB)}</Td>
              <Td right bold className="text-rose-700">{fmtC(tot.ntpV, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>
              <span className="flex items-center gap-1.5">
                {r.label}
                {r.unk_value > 0 && (
                  <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold uppercase" title="Sale lines with no stock movement — source unknown">Unknown</span>
                )}
              </span>
            </Td>
            <Td className="text-gray-500 font-mono text-[11px]">{r.scm_item_code || '—'}</Td>
            <Td><span className="text-gray-500 text-[11px]">{sizesText(r)}</span></Td>
            <Td right>{q3(r.tp_qty)}</Td>
            <Td right className="text-gray-500">{q3(r.tp_bottles)}</Td>
            <Td right bold className="text-emerald-700">{fmtC(r.tp_value, currency)}</Td>
            <Td right>{q3(r.ntp_qty)}</Td>
            <Td right className="text-gray-500">{q3(r.ntp_bottles)}</Td>
            <Td right bold className="text-rose-700">{fmtC(r.ntp_value, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Waiter Performance ----------
function fmtWaiterPay(r, currency) {
  if (r.pay_type === 'daily' && r.daily_rate) return `${fmtC(r.daily_rate, currency)}/day`
  if (r.monthly_salary) return `${fmtC(r.monthly_salary, currency)}/mo`
  return '—'
}

export function WaiterPerformancePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [waiterFilter, setWaiterFilter] = useState('')
  const [waiterOptions, setWaiterOptions] = useState([])
  // Keep full waiter list for the filter dropdown even after filtering rows.
  useEffect(() => {
    let live = true
    window.api.reports.waiterPayments(range.start, range.end, null)
      .then(d => {
        if (!live) return
        const opts = (Array.isArray(d) ? d : [])
          .filter(r => r.waiter_id)
          .map(r => ({ id: r.waiter_id, name: r.waiter_name || '—' }))
        setWaiterOptions(opts)
      })
      .catch(() => { if (live) setWaiterOptions([]) })
    return () => { live = false }
  }, [range])
  const { data, loading, error } = useReport(
    () => window.api.reports.waiterPayments(range.start, range.end, waiterFilter || null),
    [range, waiterFilter])
  const rows = Array.isArray(data) ? data : []

  const tot = rows.reduce((a, r) => ({
    orders: a.orders + (r.order_count || 0),
    tables: a.tables + (r.tables_served || 0),
    sales: a.sales + (r.total_sales || 0),
  }), { orders: 0, tables: 0, sales: 0 })

  // Waiter × table section breakdown — same range/filter as the summary.
  const { data: tableData } = useReport(
    () => window.api.reports.waiterTables(range.start, range.end, waiterFilter || null),
    [range, waiterFilter])
  const tableRows = Array.isArray(tableData) ? tableData : []
  const tTot = tableRows.reduce((a, r) => ({
    bills: a.bills + (r.bill_count || 0),
    items: a.items + (Number(r.items_qty) || 0),
    sales: a.sales + (r.total_sales || 0),
  }), { bills: 0, items: 0, sales: 0 })
  const tableHead = [
    { label: 'Waiter' },
    { label: 'Table' },
    { label: 'Bills', right: true },
    { label: 'Orders', right: true },
    { label: 'Items', right: true },
    { label: 'Sales', right: true },
  ]

  const head = [
    { label: 'Waiter' },
    { label: 'Orders', right: true },
    { label: 'Tables Served', right: true },
    { label: 'Avg Order Value', right: true },
    { label: 'Total Sales', right: true },
    { label: 'Pay rate', right: true },
  ]

  const doc = reportDocMulti({
    title: 'Waiter Performance', subtitle: 'Billed sales by waiter + table-wise breakdown (bill date).',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    tables: [
      {
        head,
        rows: rows.map((r) => [
          r.waiter_name || '—',
          r.order_count,
          r.tables_served,
          fmtC(r.avg_order_value, currency),
          fmtC(r.total_sales, currency),
          fmtWaiterPay(r, currency),
        ]),
        foot: [['Total', tot.orders, tot.tables, '', fmtC(tot.sales, currency), '']],
      },
      {
        head: tableHead,
        rows: tableRows.map((r) => [
          r.waiter_name || '—',
          r.table_number || '—',
          r.bill_count,
          r.order_count,
          r.items_qty,
          fmtC(r.total_sales, currency),
        ]),
        foot: [['Total', '', tTot.bills, '', tTot.items, fmtC(tTot.sales, currency)]],
      },
    ],
  })

  return (
    <ReportShell title="Waiter Performance" description="Billed sales attributed to each waiter (by bill date). Pay rate is configured salary, not period payouts."
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Total Sales', value: fmtC(tot.sales, currency) },
        { label: 'Total Orders', value: tot.orders },
        { label: 'Tables Served', value: tot.tables },
      ]}
      emptyText="No waiter sales data in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Sales by Waiter" desc="Billed sales attributed to each waiter">
            <BarsChart data={rows.map(r => ({ x: r.waiter_name || '—', y: r.total_sales }))} money={currency} color="#8B5CF6" />
          </ChartCard>
          <ChartCard title="Sales Mix" desc="Share of waiter-attributed sales">
            <MixDonut data={keyTotals(rows, { key: r => r.waiter_name || '—', value: r => r.total_sales, top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex flex-wrap gap-2 items-center">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <select
            value={waiterFilter}
            onChange={e => setWaiterFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg bg-white"
          >
            <option value="">All Waiters</option>
            {waiterOptions.map(r => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={head}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td>
              <Td right bold>{tot.orders}</Td>
              <Td right bold>{tot.tables}</Td>
              <Td />
              <Td right bold>{fmtC(tot.sales, currency)}</Td>
              <Td />
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>{r.waiter_name || '—'}</Td>
            <Td right>{r.order_count}</Td>
            <Td right>{r.tables_served}</Td>
            <Td right>{fmtC(r.avg_order_value, currency)}</Td>
            <Td right bold>{fmtC(r.total_sales, currency)}</Td>
            <Td right>{fmtWaiterPay(r, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
      {tableRows.length > 0 && (
        <>
          <div className="mt-6 mb-2 text-xs font-bold text-gray-500 uppercase tracking-wide">Table-wise</div>
          <ReportTable
            head={tableHead}
            footer={
              <tfoot>
                <tr className="border-t-2 border-gray-200">
                  <Td bold>Total</Td>
                  <Td />
                  <Td right bold>{tTot.bills}</Td>
                  <Td />
                  <Td right bold>{tTot.items}</Td>
                  <Td right bold>{fmtC(tTot.sales, currency)}</Td>
                </tr>
              </tfoot>
            }>
            {tableRows.map((r, i) => (
              <tr key={i} className="border-b border-gray-100 last:border-0">
                <Td bold>{r.waiter_name || '—'}</Td>
                <Td>{r.table_number || '—'}</Td>
                <Td right>{r.bill_count}</Td>
                <Td right>{r.order_count}</Td>
                <Td right>{r.items_qty}</Td>
                <Td right bold>{fmtC(r.total_sales, currency)}</Td>
              </tr>
            ))}
          </ReportTable>
        </>
      )}
    </ReportShell>
  )
}

// ---------- Task Completion ----------
export function TaskCompletionPanel({ onBack }) {
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.waiterTasks.list(null, null, range.start, range.end),
    [range])
  const tasks = Array.isArray(data) ? data : []

  const byWaiter = tasks.reduce((acc, t) => {
    const key = t.waiter_id || t.waiter_name || 'unknown'
    if (!acc[key]) acc[key] = { name: t.waiter_name || '—', total: 0, completed: 0, pending: 0, cancelled: 0 }
    acc[key].total++
    if (t.status === 'completed') acc[key].completed++
    else if (t.status === 'cancelled') acc[key].cancelled++
    else if (t.status === 'pending' || t.status === 'in_progress') acc[key].pending++
    return acc
  }, {})
  const rows = Object.values(byWaiter)
  // Completion rate excludes cancelled from the denominator.
  const rateOf = (w) => {
    const denom = w.total - (w.cancelled || 0)
    return denom > 0 ? Math.round(w.completed / denom * 100) : 0
  }

  const doc = reportDoc({
    title: 'Task Completion', subtitle: 'Task completion by waiter',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Waiter' }, { label: 'Total', right: true }, { label: 'Completed', right: true }, { label: 'Open', right: true }, { label: 'Rate', right: true }],
    rows: rows.map(w => [w.name, w.total, w.completed, w.pending, `${rateOf(w)}%`]),
  })

  return (
    <ReportShell title="Task Completion" description="Task completion by waiter"
      onBack={onBack} loading={loading} error={error} isEmpty={tasks.length === 0}
      stats={[
        { label: 'Total Tasks', value: tasks.length },
        { label: 'Completed', value: tasks.filter(t => t.status === 'completed').length },
        { label: 'Open', value: tasks.filter(t => t.status === 'pending' || t.status === 'in_progress').length },
      ]}
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      emptyText="No tasks in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Tasks per Waiter" desc="Completed vs open vs cancelled">
            <StackedBars
              data={rows.map(w => ({ x: w.name, done: w.completed, open: w.pending, cancelled: w.cancelled }))}
              series={[{ key: 'done', label: 'Completed', color: '#10B981' }, { key: 'open', label: 'Open', color: '#F59E0B' }, { key: 'cancelled', label: 'Cancelled', color: '#94A3B8' }]} />
          </ChartCard>
          <ChartCard title="Status Mix" desc="All tasks in this range by status">
            <MixDonut data={keyTotals(tasks, { key: t => t.status === 'in_progress' ? 'pending' : t.status || 'pending', value: () => 1, top: 6 })} />
          </ChartCard>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Waiter' }, { label: 'Total', right: true }, { label: 'Completed', right: true }, { label: 'Open', right: true }, { label: 'Rate', right: true }]}>
        {rows.map((w, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>{w.name}</Td>
            <Td right>{w.total}</Td>
            <Td right>{w.completed}</Td>
            <Td right>{w.pending}</Td>
            <Td right>{rateOf(w)}%</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Item Recipe Sale (Consumption) ----------
// Petpooja recipe-report equivalent: every sold menu item grouped under
// the stock SKU it deducted from. Pour lines show peg ml × qty; sealed
// lines deduct the whole bottle; piece goods show units only.
const CONS_SORTS = [
  { key: 'consumed', label: 'Consumed ↓' },
  { key: 'revenue', label: 'Revenue ↓' },
  { key: 'sku', label: 'Stock Item A–Z' },
  { key: 'register', label: 'Register (size)' },
]

const mlCell = (ml) => ml > 0 ? `${Math.round(ml * 10) / 10} ml` : '—'

export function RecipeConsumptionPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('recipecons', CONS_SORTS, 'consumed')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.recipeConsumption(range.start, range.end), [range])

  // One section per SKU; rows = menu items that deducted from it.
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const map = new Map()
    for (const r of data || []) {
      if (q && !(r.brand_name || '').toLowerCase().includes(q) && !(r.item_name || '').toLowerCase().includes(q)) continue
      const g = map.get(r.inventory_item_id) || {
        sku: r.brand_name || 'Unknown', size: r.bottle_size_ml || 0, unit: r.unit || '',
        isLiquor: !!r.is_liquor, qty: 0, ml: 0, bottles: 0, revenue: 0, rows: [],
      }
      g.qty += r.qty || 0; g.ml += r.consumed_ml || 0
      g.bottles += r.bottles_equiv || 0; g.revenue += r.revenue || 0
      g.rows.push(r)
      map.set(r.inventory_item_id, g)
    }
    const list = [...map.values()]
    list.forEach(g => g.rows.sort((a, b) => (a.peg_size_ml || 999999) - (b.peg_size_ml || 999999)))
    if (sort === 'revenue') list.sort((a, b) => b.revenue - a.revenue)
    else if (sort === 'sku') list.sort((a, b) => a.sku.localeCompare(b.sku))
    else if (sort === 'register') list.sort((a, b) => a.size - b.size || a.sku.localeCompare(b.sku))
    else list.sort((a, b) => b.ml - a.ml || b.revenue - a.revenue)
    return list
  }, [data, sort, search])

  const totMl = groups.reduce((s, g) => s + g.ml, 0)
  const totBtl = groups.reduce((s, g) => s + g.bottles, 0)
  const totRev = groups.reduce((s, g) => s + g.revenue, 0)

  const doc = reportDoc({
    title: 'Item Recipe Sale', subtitle: 'Stock deducted per sold item (pour / sealed / piece)',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Menu Item' }, { label: 'Stock Item' }, { label: 'Peg', right: true }, { label: 'Qty', right: true }, { label: 'Consumed', right: true }, { label: 'Bottles', right: true }, { label: 'Revenue', right: true }],
    rows: groups.flatMap(g => g.rows.map(r => [
      r.item_name, g.sku + (g.size ? ` ${g.size}ml` : ''),
      r.peg_size_ml ? `${r.peg_size_ml}ml` : (r.bottles_equiv ? 'sealed' : '—'),
      r.qty, mlCell(r.consumed_ml),
      r.bottles_equiv != null ? r.bottles_equiv : '—',
      fmtC(r.revenue, currency),
    ])),
    foot: [['Total', '', '', groups.reduce((s, g) => s + g.qty, 0), mlCell(totMl), Math.round(totBtl * 1000) / 1000, fmtC(totRev, currency)]],
  })

  return (
    <ReportShell title="Item Recipe Sale" description="Which stock item each sale deducted from — pegs as ml, bottles as units"
      onBack={onBack} loading={loading} error={error} isEmpty={groups.length === 0}
      stats={[
        { label: 'Stock Items', value: groups.length },
        { label: 'Poured (ml)', value: Math.round(totMl) },
        { label: 'Bottle Equiv', value: Math.round(totBtl * 100) / 100 },
        { label: 'Revenue', value: fmtC(totRev, currency) },
      ]}
      emptyText="No linked-item sales in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Revenue by Stock Item" desc="Top SKUs by linked-item revenue">
            <HBarChart data={keyTotals(groups, { key: g => g.sku, value: g => g.revenue, top: 12 })} money={currency} />
          </ChartCard>
          <ChartCard title="Consumption Mix" desc="Share of revenue by stock item">
            <MixDonut data={keyTotals(groups, { key: g => g.sku, value: g => g.revenue, top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={CONS_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search item or bottle…" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Menu Item' }, { label: 'Peg', right: true }, { label: 'Qty', right: true }, { label: 'Consumed', right: true }, { label: 'Bottles', right: true }, { label: 'Revenue', right: true }]}>
        {groups.map((g) => (
          <React.Fragment key={g.sku + g.size}>
            <tr className="bg-violet-50/60">
              <td colSpan={6} className="py-1.5 pr-3 text-[11px] font-extrabold uppercase tracking-widest text-violet-700">
                {g.sku}{g.size ? ` · ${g.size}ml` : ''}{g.bottles ? ` · ${Math.round(g.bottles * 100) / 100} btl` : ''}
                <span className="float-right">{mlCell(g.ml)} · {fmtC(g.revenue, currency)}</span>
              </td>
            </tr>
            {g.rows.map((r, i) => (
              <tr key={i} className="border-b border-gray-100 last:border-0">
                <Td>{r.item_name}</Td>
                <Td right className="text-gray-500">{r.peg_size_ml ? `${r.peg_size_ml}ml` : (r.bottles_equiv ? 'sealed' : '—')}</Td>
                <Td right>{r.qty}</Td>
                <Td right bold>{mlCell(r.consumed_ml)}</Td>
                <Td right>{r.bottles_equiv != null ? r.bottles_equiv : '—'}</Td>
                <Td right>{fmtC(r.revenue, currency)}</Td>
              </tr>
            ))}
          </React.Fragment>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Bill & Money Audit (owner) ----------
// One chronological ledger for every money-editing event: voids (with the
// re-bill lineage), returns, discounts, per-line rate overrides, restores,
// order reopens and menu rate changes. Audit events add the actor for
// restores/reopens/menu-rate rows; structured tables carry the amounts.
const AUDIT_KIND = {
  'Void':          'bg-rose-100 text-rose-700',
  'Return':        'bg-orange-100 text-orange-700',
  'Discount':      'bg-sky-100 text-sky-700',
  'Rate override': 'bg-violet-100 text-violet-700',
  'Restore':       'bg-emerald-100 text-emerald-700',
  'Re-open':       'bg-emerald-100 text-emerald-700',
  'Menu rate':     'bg-indigo-100 text-indigo-700',
}
export function BillAuditPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.billing.getAuditTrail({ from: range.start, to: range.end }),
    [range])

  const voids = data?.voids || []
  const returns = data?.returns || []
  const discounts = data?.discounts || []
  const overrides = data?.overrides || []
  const events = (data?.events || []).filter(e =>
    ['bill_unvoid', 'order_reopen', 'menu_price_change'].includes(e.action))
  const eventKind = { bill_unvoid: 'Restore', order_reopen: 'Re-open', menu_price_change: 'Menu rate' }

  const rows = useMemo(() => {
    const m = []
    for (const v of voids) m.push({
      when: v.voided_at, kind: 'Void', ref: v.bill_number, where: v.table_number,
      detail: [v.void_reason, v.replaced_by ? `re-billed as ${v.replaced_by}` : ''].filter(Boolean).join(' · '),
      amount: -(Number(v.grand_total) || 0), by: v.voided_by_name,
    })
    for (const r of returns) m.push({
      when: r.created_at, kind: 'Return', ref: r.return_number || `#${r.id}`, where: '',
      detail: `${r.items || 'items'} ← ${r.bill_number || 'bill #' + r.bill_id}${r.reason ? ' · ' + r.reason : ''}`,
      amount: -(Number(r.grand_total) || 0), by: '',
    })
    for (const d of discounts) m.push({
      when: d.billed_at, kind: 'Discount', ref: d.bill_number, where: d.table_number,
      detail: d.discount_type && d.discount_type !== 'none' ? d.discount_type : '',
      amount: -(Number(d.discount_amount) || 0), by: '',
    })
    for (const o of overrides) m.push({
      when: o.updated_at, kind: 'Rate override', ref: o.bill_number || `order ${o.order_id}`, where: o.table_number,
      detail: `${o.item_name} — ₹${o.original_price ?? '?'} → ₹${o.unit_price}`,
      amount: (Number(o.unit_price) - Number(o.original_price || o.unit_price)) * (Number(o.quantity) || 1), by: '',
    })
    for (const e of events) m.push({
      when: e.created_at, kind: eventKind[e.action] || e.action,
      ref: e.entity_label || '', where: '',
      detail: e.detail || '', amount: null, by: e.actor_name,
    })
    m.sort((a, b) => String(b.when || '').localeCompare(String(a.when || '')))
    return m
  }, [voids, returns, discounts, overrides, events])

  const voidTotal = voids.reduce((s, v) => s + (Number(v.grand_total) || 0), 0)
  const returnTotal = returns.reduce((s, r) => s + (Number(r.grand_total) || 0), 0)
  const discTotal = discounts.reduce((s, d) => s + (Number(d.discount_amount) || 0), 0)
  const reBilled = voids.filter(v => v.replaced_by).length

  const doc = reportDoc({
    title: 'Bill & Money Audit', subtitle: 'Every void, re-bill, return, discount, override and rate change',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    landscape: true,
    head: [{ label: 'When' }, { label: 'Event' }, { label: 'Ref' }, { label: 'Where' }, { label: 'Detail' }, { label: 'Amount', right: true }, { label: 'By' }],
    rows: rows.map((r) => [
      fmtDateTime(r.when), r.kind, r.ref, r.where || '—', r.detail || '—',
      r.amount == null ? '—' : `${r.amount < 0 ? '−' : '+'}${fmtC(Math.abs(r.amount), currency)}`,
      r.by || '—',
    ]),
    foot: [['', '', '', '', 'Voided value', `−${fmtC(voidTotal, currency)}`, ''],
           ['', '', '', '', 'Returns', `−${fmtC(returnTotal, currency)}`, ''],
           ['', '', '', '', 'Discounts', `−${fmtC(discTotal, currency)}`, '']],
  })

  return (
    <ReportShell title="Bill & Money Audit" description="Every void, re-bill, return, discount, override and rate change — one ledger"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Events', value: rows.length },
        { label: 'Voided', value: `${voids.length} · −${fmtC(voidTotal, currency)}`, tone: voids.length ? 'bad' : 'neutral' },
        { label: 'Re-billed', value: reBilled, tone: reBilled ? 'good' : 'neutral' },
        { label: 'Returns', value: `${returns.length} · −${fmtC(returnTotal, currency)}`, tone: returns.length ? 'bad' : 'neutral' },
        { label: 'Discounts', value: `−${fmtC(discTotal, currency)}`, tone: 'neutral' },
        { label: 'Rate overrides', value: overrides.length, tone: overrides.length ? 'bad' : 'neutral' },
      ]}
      emptyText="No money-editing events in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Events by Type" desc="Count of each audit event kind">
            <BarsChart data={keyTotals(rows, { key: r => r.kind, value: () => 1 }).map(t => ({ x: t.name, y: t.value }))} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="₹ Impact by Type" desc="Absolute money moved per event kind">
            <HBarChart data={keyTotals(rows.filter(r => r.amount != null), { key: r => r.kind, value: r => Math.abs(Number(r.amount) || 0), top: 8 })} money={currency} color="#F43F5E" />
          </ChartCard>
        </div>
      }
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'When' }, { label: 'Event' }, { label: 'Ref' }, { label: 'Where' }, { label: 'Detail' }, { label: 'Amount', right: true }, { label: 'By' }]}>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td className="whitespace-nowrap text-gray-500">{fmtDateTime(r.when)}</Td>
            <Td><span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-extrabold ${AUDIT_KIND[r.kind] || 'bg-gray-100 text-gray-600'}`}>{r.kind}</span></Td>
            <Td bold>{r.ref || '—'}</Td>
            <Td>{r.where || '—'}</Td>
            <Td className="text-gray-600">{r.detail || '—'}</Td>
            <Td right><span className={r.amount == null ? 'text-gray-400' : r.amount < 0 ? 'text-rose-600 font-bold' : 'text-emerald-600 font-bold'}>
              {r.amount == null ? '—' : `${r.amount < 0 ? '−' : '+'}${fmtC(Math.abs(r.amount), currency)}`}
            </span></Td>
            <Td>{r.by || '—'}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- GST Summary ----------
export function GstPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.gstSummary(range.start, range.end), [range])
  const days = data?.days || []
  const tot = data?.totals || { bills: 0, taxable: 0, gst_total: 0, total: 0 }

  const doc = reportDoc({
    title: 'GST Summary', subtitle: 'Taxable sales and GST collected per day',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Date' }, { label: 'Bills', right: true }, { label: 'Taxable', right: true }, { label: 'Food GST', right: true }, { label: 'Liquor GST', right: true }, { label: 'GST Total', right: true }, { label: 'Billed Total', right: true }],
    rows: days.map(d => [fmtDate(d.date), d.bills, fmtC(d.taxable, currency), fmtC(d.food_gst, currency), fmtC(d.liquor_gst, currency), fmtC(d.gst_total, currency), fmtC(d.total, currency)]),
    foot: [['Total', tot.bills, fmtC(tot.taxable, currency), '', '', fmtC(tot.gst_total, currency), fmtC(tot.total, currency)]],
  })

  return (
    <ReportShell title="GST Summary" description="Taxable sales and GST collected — food and liquor lanes split"
      onBack={onBack} loading={loading} error={error} isEmpty={days.length === 0}
      stats={[
        { label: 'Bills', value: tot.bills },
        { label: 'Taxable', value: fmtC(tot.taxable, currency) },
        { label: 'GST Collected', value: fmtC(tot.gst_total, currency) },
        { label: 'Billed Total', value: fmtC(tot.total, currency) },
      ]}
      emptyText="No billed sales in this range"
      charts={
        <div className="space-y-4">
          <ChartCard title="GST Collected by Day" desc="Total GST per day">
            <TrendChart data={timeSeries(days, { date: d => d.date, value: d => d.gst_total, start: range.start, end: range.end })} money={currency} color="#8B5CF6" />
          </ChartCard>
          <ChartCard title="Food vs Liquor GST" desc="GST lanes stacked per day">
            <StackedBars
              data={days.map(d => ({ x: d.date, food: Number(d.food_gst) || 0, liquor: Number(d.liquor_gst) || 0 }))}
              series={[{ key: 'food', label: 'Food GST', color: '#F59E0B' }, { key: 'liquor', label: 'Liquor GST', color: '#8B5CF6' }]} money={currency} />
          </ChartCard>
        </div>
      }
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Bills', right: true }, { label: 'Taxable', right: true }, { label: 'Food GST', right: true }, { label: 'Liquor GST', right: true }, { label: 'GST Total', right: true }, { label: 'Billed Total', right: true }]}
        footer={<tr className="border-t-2 border-gray-300 font-bold">
          <Td>Total</Td><Td right>{tot.bills}</Td><Td right>{fmtC(tot.taxable, currency)}</Td><Td></Td><Td></Td>
          <Td right>{fmtC(tot.gst_total, currency)}</Td><Td right>{fmtC(tot.total, currency)}</Td>
        </tr>}>
        {days.map(d => (
          <tr key={d.date} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDate(d.date)}</Td>
            <Td right>{d.bills}</Td>
            <Td right>{fmtC(d.taxable, currency)}</Td>
            <Td right>{fmtC(d.food_gst, currency)}</Td>
            <Td right>{fmtC(d.liquor_gst, currency)}</Td>
            <Td right bold>{fmtC(d.gst_total, currency)}</Td>
            <Td right>{fmtC(d.total, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}

// ---------- Voided Bills ----------
export function VoidedBillsPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.voidedBills(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []
  const totAmt = rows.reduce((s, r) => s + (Number(r.grand_total) || 0), 0)

  const doc = reportDoc({
    title: 'Voided Bills', subtitle: 'Cancelled bills — who voided, when, why',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Bill' }, { label: 'Amount', right: true }, { label: 'Paid At' }, { label: 'Voided At' }, { label: 'Voided By' }, { label: 'Reason' }],
    rows: rows.map(r => [r.bill_number || `#${r.id}`, fmtC(r.grand_total, currency), fmtDateTime(r.paid_at || r.billed_at), fmtDateTime(r.voided_at), r.voided_by, r.void_reason || '—']),
    foot: [['Total', rows.length + ' bills', fmtC(totAmt, currency), '', '', '', '']],
  })

  return (
    <ReportShell title="Voided Bills" description="Cancelled bills — audit trail of who voided, when and why"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Voided Bills', value: rows.length },
        { label: 'Amount Reversed', value: fmtC(totAmt, currency), tone: 'bad' },
      ]}
      emptyText="No voided bills in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Voided Value by Day" desc="Amount reversed per day">
            <TrendChart data={timeSeries(rows, { date: r => r.voided_at || r.paid_at || r.billed_at, value: r => r.grand_total, start: range.start, end: range.end })} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Voids by Operator" desc="Bills voided per operator">
            <HBarChart data={keyTotals(rows, { key: r => r.voided_by || '—', value: () => 1, top: 8 })} color="#F43F5E" />
          </ChartCard>
        </div>
      }
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Bill' }, { label: 'Amount', right: true }, { label: 'Paid At' }, { label: 'Voided At' }, { label: 'Voided By' }, { label: 'Reason' }]}>
        {rows.map(r => (
          <tr key={r.id} className="border-b border-gray-100 last:border-0">
            <Td bold>{r.bill_number || `#${r.id}`}</Td>
            <Td right>{fmtC(r.grand_total, currency)}</Td>
            <Td>{fmtDateTime(r.paid_at || r.billed_at)}</Td>
            <Td>{fmtDateTime(r.voided_at)}</Td>
            <Td>{r.voided_by}</Td>
            <Td className="text-gray-600">{r.void_reason || '—'}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}


// ---------- Wastage / Breakage ----------
export function WastagePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.reports.wastage(range.start, range.end), [range])
  const rows = Array.isArray(data) ? data : []
  const totLoss = rows.reduce((s, r) => s + (Number(r.loss_value) || 0), 0)
  const totQty = rows.reduce((s, r) => s + (Number(r.qty) || 0), 0)

  const doc = reportDoc({
    title: 'Wastage & Breakage', subtitle: 'Stock lost to breakage, wastage, uttage, damaged',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Date' }, { label: 'Item' }, { label: 'Type' }, { label: 'Reason' }, { label: 'Qty', right: true }, { label: 'Loss Value', right: true }],
    rows: rows.map(r => [fmtDate(r.date), r.item_name, r.is_liquor ? 'Liquor' : 'Kitchen', r.reason, r.qty, fmtC(r.loss_value, currency)]),
    foot: [['Total', '', '', '', Math.round(totQty * 1000) / 1000, fmtC(totLoss, currency)]],
  })

  return (
    <ReportShell title="Wastage & Breakage" description="Stock lost to breakage, wastage, uttage or damage — with cost impact"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Entries', value: rows.length },
        { label: 'Qty Lost', value: Math.round(totQty * 1000) / 1000 },
        { label: 'Loss Value', value: fmtC(totLoss, currency), tone: 'bad' },
      ]}
      emptyText="No wastage or breakage entries in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Loss by Day" desc="Loss value per day">
            <TrendChart data={timeSeries(rows, { date: r => r.date, value: r => r.loss_value, start: range.start, end: range.end })} money={currency} color="#F43F5E" />
          </ChartCard>
          <ChartCard title="Loss by Item" desc="Top items by loss value">
            <HBarChart data={keyTotals(rows, { key: r => r.item_name || '—', value: r => r.loss_value, top: 10 })} money={currency} color="#F43F5E" />
          </ChartCard>
        </div>
      }
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Date' }, { label: 'Item' }, { label: 'Type' }, { label: 'Reason' }, { label: 'Qty', right: true }, { label: 'Loss Value', right: true }]}>
        {rows.map(r => (
          <tr key={r.id} className="border-b border-gray-100 last:border-0">
            <Td>{fmtDate(r.date)}</Td>
            <Td bold>{r.item_name}</Td>
            <Td className={r.is_liquor ? 'text-violet-600' : 'text-amber-600'}>{r.is_liquor ? 'Liquor' : 'Kitchen'}</Td>
            <Td>{r.reason}</Td>
            <Td right>{r.qty}</Td>
            <Td right>{fmtC(r.loss_value, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}


// ---------- Kitchen Consumption ----------
const KCONS_SORTS = [
  { key: 'cost', label: 'Cost ↓' },
  { key: 'qty', label: 'Qty ↓' },
  { key: 'name', label: 'Ingredient A–Z' },
]

export function KitchenConsumptionPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('kitchencons', KCONS_SORTS, 'cost')
  const [search, setSearch] = useState('')
  const { data, loading, error } = useReport(
    () => window.api.reports.kitchenConsumption(range.start, range.end), [range])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (Array.isArray(data) ? data : [])
      .filter(r => !q
        || (r.item_name || '').toLowerCase().includes(q)
        || (r.menu_item_name || '').toLowerCase().includes(q))
    const CMP = {
      name: (a, b) => (a.item_name || '').localeCompare(b.item_name || ''),
      qty: (a, b) => b.consumed_qty - a.consumed_qty,
      cost: (a, b) => b.cost_value - a.cost_value,
    }
    list.sort(CMP[sort] || CMP.cost)
    return list
  }, [data, sort, search])

  const totQty = rows.reduce((s, r) => s + (r.consumed_qty || 0), 0)
  const totCost = rows.reduce((s, r) => s + (r.cost_value || 0), 0)
  const ingredients = new Set(rows.map(r => r.inventory_item_id)).size

  const doc = reportDoc({
    title: 'Kitchen Consumption', subtitle: 'What each sale deducted from kitchen stock — per ingredient',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Ingredient' }, { label: 'Menu Item' }, { label: 'Qty Used', right: true }, { label: 'Unit' }, { label: 'Bills', right: true }, { label: 'Cost', right: true }],
    rows: rows.map(r => [r.item_name, r.menu_item_name || '—', r.consumed_qty, r.unit || '', r.bill_count, fmtC(r.cost_value, currency)]),
    foot: [['Total', '', totQty, '', '', fmtC(totCost, currency)]],
  })

  return (
    <ReportShell title="Kitchen Consumption" description="What each sale deducted from kitchen stock — per ingredient"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Ingredients', value: ingredients },
        { label: 'Qty Used', value: totQty },
        { label: 'Cost', value: fmtC(totCost, currency) },
      ]}
      emptyText="No kitchen stock consumed in this range"
      charts={
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard title="Cost by Ingredient" desc="Top ingredients by consumption cost">
            <HBarChart data={keyTotals(rows, { key: r => r.item_name || '—', value: r => r.cost_value, top: 12 })} money={currency} />
          </ChartCard>
          <ChartCard title="Consumption Mix" desc="Share of consumption cost">
            <MixDonut data={keyTotals(rows, { key: r => r.item_name || '—', value: r => r.cost_value, top: 8 })} money={currency} />
          </ChartCard>
        </div>
      }
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={KCONS_SORTS} sort={sort} onSort={setSort} search={search} onSearch={setSearch} searchPlaceholder="Search ingredient / menu item…" />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Ingredient' }, { label: 'Menu Item' }, { label: 'Qty Used', right: true }, { label: 'Unit' }, { label: 'Bills', right: true }, { label: 'Cost', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200">
              <Td bold>Total</Td><Td />
              <Td right bold>{totQty}</Td><Td /><Td />
              <Td right bold>{fmtC(totCost, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>{r.item_name}</Td>
            <Td className="text-gray-600">{r.menu_item_name || '—'}</Td>
            <Td right>{r.consumed_qty}</Td>
            <Td>{r.unit || ''}</Td>
            <Td right>{r.bill_count}</Td>
            <Td right bold>{fmtC(r.cost_value, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}
