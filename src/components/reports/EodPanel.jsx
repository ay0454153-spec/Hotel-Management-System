import React, { useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight, Share2 } from 'lucide-react'
import { ReportShell, fmtC } from './ReportShell'
import { reportDocMulti } from '../../utils/reportDoc'
import { Button } from '../shared/Button'
import { useSettingsStore } from '../../store/settingsStore'
import { useToast } from '../Toast'

// End of Day / Daily Collection — moved verbatim from the old Reports EOD tab.
export function EodPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const toast = useToast()
  const today = new Date().toISOString().split('T')[0]
  const [eodDate, setEodDate] = useState(today)
  const [eodData, setEodData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    let live = true
    setLoading(true); setError(false)
    window.api.reports.endOfDay(eodDate)
      .then(d => { if (live) { setEodData(d); setLoading(false) } })
      .catch(() => { if (live) { setError(true); setLoading(false) } })
    return () => { live = false }
  }, [eodDate])

  const navigateEodDate = (days) => {
    const date = new Date(eodDate)
    date.setDate(date.getDate() + days)
    setEodDate(date.toISOString().split('T')[0])
  }

  const handleShareText = () => {
    if (!eodData) return
    const d = eodData
    const text = `HOTELBARDOST BAR - ${new Date(d.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
Total Bills: ${d.totalSales.bill_count}
Food: ₹${Number(d.totalSales.food_total).toLocaleString('en-IN')} | Liquor: ₹${Number(d.totalSales.liquor_total).toLocaleString('en-IN')}
Total: ₹${Number(d.totalSales.grand_total).toLocaleString('en-IN')}
Cash: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'cash')?.total || 0).toLocaleString('en-IN')} | UPI: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'upi')?.total || 0).toLocaleString('en-IN')} | Card: ₹${Number(d.paymentBreakdown.find(p => p.payment_method === 'card')?.total || 0).toLocaleString('en-IN')}
Top item: ${d.topItems[0]?.item_name || 'N/A'} (${d.topItems[0]?.qty || 0} sold)
vs Yesterday: ${d.yesterdaySales.total > 0 ? ((d.totalSales.grand_total - d.yesterdaySales.total) / d.yesterdaySales.total * 100).toFixed(0) + '%' : 'N/A'}`
    navigator.clipboard.writeText(text)
    toast.success('Summary copied to clipboard')
  }

  return (
    <ReportShell
      title="Daily Collection (End of Day)" description="Full-day totals, payments, items, tables and shift"
      onBack={onBack} loading={loading} error={error} isEmpty={!eodData}
      emptyText="No data for this date"
      filters={
        <div className="flex items-center gap-3 no-print">
          <button onClick={() => navigateEodDate(-1)} className="p-1.5 hover:bg-gray-100 rounded-lg"><ChevronLeft className="w-4 h-4" /></button>
          <input type="date" value={eodDate} max={today} onChange={e => setEodDate(e.target.value)}
            className="px-3 py-1.5 border border-gray-200 rounded-lg text-sm font-medium" />
          <button onClick={() => navigateEodDate(1)} className="p-1.5 hover:bg-gray-100 rounded-lg"><ChevronRight className="w-4 h-4" /></button>
        </div>
      }
      actions={<Button variant="secondary" size="sm" icon={Share2} onClick={handleShareText}>Share as Text</Button>}
      doc={eodData ? reportDocMulti({
        title: 'Daily Collection (End of Day)',
        subtitle: 'Full-day totals, payments, items, tables and shift',
        meta: [['Date', new Date(eodData.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })]],
        tables: [
          {
            head: [{ label: 'Metric' }, { label: 'Value', right: true }],
            rows: [
              ['Total Bills', eodData.totalSales.bill_count],
              ['Food Sales', fmtC(eodData.totalSales.food_total, currency)],
              ['Liquor Sales', fmtC(eodData.totalSales.liquor_total, currency)],
              ['Discount Given', fmtC(eodData.totalSales.total_discount, currency)],
              ['Grand Total', fmtC(eodData.totalSales.grand_total, currency)],
              ['Yesterday Total', eodData.yesterdaySales.total > 0 ? fmtC(eodData.yesterdaySales.total, currency) : '—'],
            ],
          },
          {
            head: [{ label: 'Payment Mode' }, { label: 'Bills', right: true }, { label: 'Amount', right: true }],
            rows: eodData.paymentBreakdown.map((p) => [p.payment_method, p.count, fmtC(p.total, currency)]),
          },
          {
            head: [{ label: '#' }, { label: 'Top Items' }, { label: 'Qty', right: true }, { label: 'Revenue', right: true }],
            rows: eodData.topItems.map((it, i) => [i + 1, it.item_name, it.qty, fmtC(it.revenue, currency)]),
          },
          {
            head: [{ label: 'Hour' }, { label: 'Bills', right: true }, { label: 'Sales', right: true }],
            rows: eodData.hourlyBreakdown.map((h) => [`${h.hour}:00`, h.bill_count, fmtC(h.total, currency)]),
          },
          {
            head: [{ label: 'Table' }, { label: 'Bills', right: true }, { label: 'Total', right: true }],
            rows: eodData.tablesSummary.map((t) => [`T-${t.table_number}`, t.bill_count, fmtC(t.total, currency)]),
          },
          ...(eodData.shiftInfo?.id ? [{
            head: [{ label: 'Shift' }, { label: 'Detail', right: true }],
            rows: [
              ['Opened', `${eodData.shiftInfo.opened_by_name || ''} · ${new Date(eodData.shiftInfo.opening_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`],
              ...(eodData.shiftInfo.closing_time ? [['Closed', new Date(eodData.shiftInfo.closing_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })]] : []),
              ['Duration', `${Math.round((new Date(eodData.shiftInfo.closing_time || new Date()) - new Date(eodData.shiftInfo.opening_time)) / 3600000)} hours`],
            ],
          }] : []),
        ],
      }) : null}
      dateTag={eodDate}>

      {eodData && (
        <div className="space-y-5">
          {/* Summary Cards */}
          <div className="grid grid-cols-5 gap-4">
            {[
              ['Total Bills', eodData.totalSales.bill_count, 'border-t-amber-500'],
              ['Food Sales', fmtC(eodData.totalSales.food_total, currency), 'border-t-blue-500'],
              ['Liquor Sales', fmtC(eodData.totalSales.liquor_total, currency), 'border-t-emerald-500'],
              ['Grand Total', fmtC(eodData.totalSales.grand_total, currency), 'border-t-purple-500'],
              ['Discount Given', fmtC(eodData.totalSales.total_discount, currency), 'border-t-red-500'],
            ].map(([l, v, c]) => (
              <div key={l} className={`bg-gray-50 border border-gray-200 border-t-4 ${c} rounded-xl p-4`}>
                <div className="text-xs text-gray-500 font-medium mb-1.5">{l}</div>
                <div className="text-xl font-extrabold text-gray-900">{v}</div>
              </div>
            ))}
          </div>

          {/* VS Yesterday */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
            <div className="text-sm font-bold text-gray-900 mb-1.5">vs Yesterday</div>
            {eodData.yesterdaySales.total > 0 ? (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <span>Yesterday: {fmtC(eodData.yesterdaySales.total, currency)}</span><span>·</span>
                <span>Today: {fmtC(eodData.totalSales.grand_total, currency)}</span><span>·</span>
                <span className={`font-bold ${eodData.totalSales.grand_total >= eodData.yesterdaySales.total ? 'text-green-600' : 'text-red-600'}`}>
                  {eodData.totalSales.grand_total >= eodData.yesterdaySales.total ? '📈' : '📉'} {((eodData.totalSales.grand_total - eodData.yesterdaySales.total) / eodData.yesterdaySales.total * 100).toFixed(0)}%
                </span>
              </div>
            ) : <div className="text-sm text-gray-400">No data for yesterday</div>}
          </div>

          <div className="grid grid-cols-2 gap-5">
            {/* Payment Breakdown */}
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Payment Breakdown</h3>
              <div className="space-y-2">
                {eodData.paymentBreakdown.map((p, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <span className="capitalize text-gray-700">{p.payment_method}</span>
                    <span className="font-bold text-gray-900">{fmtC(p.total, currency)} ({p.count} bills)</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Top 10 Items */}
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Top 10 Items</h3>
              <div className="space-y-1.5">
                {eodData.topItems.map((item, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <span className="text-gray-700">{i + 1}. {item.item_name}</span>
                    <span className="text-gray-900">{item.qty} sold · {fmtC(item.revenue, currency)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Hourly Breakdown */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Hourly Breakdown</h3>
            <div className="space-y-2">
              {eodData.hourlyBreakdown.map((h, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-xs text-gray-500 w-12">{h.hour}:00</span>
                  <div className="flex-1 h-4 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-amber-400 rounded-full" style={{ width: `${(h.total / Math.max(...eodData.hourlyBreakdown.map(x => x.total), 1)) * 100}%` }} />
                  </div>
                  <span className="text-xs text-gray-600 w-16 text-right">{h.bill_count} bills</span>
                </div>
              ))}
            </div>
          </div>

          {/* Table Performance */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Table Performance</h3>
            <div className="space-y-1.5">
              {eodData.tablesSummary.map((t, i) => (
                <div key={i} className="flex items-center justify-between text-sm">
                  <span className="text-gray-700">T-{t.table_number}</span>
                  <span className="text-gray-900">{fmtC(t.total, currency)} ({t.bill_count} bills)</span>
                </div>
              ))}
            </div>
          </div>

          {/* Shift Summary */}
          {eodData.shiftInfo && eodData.shiftInfo.id && (
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
              <h3 className="text-sm font-bold text-gray-900 mb-3">Shift Summary</h3>
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-600">Opened:</span>
                  <span className="text-gray-900">{eodData.shiftInfo.opened_by_name} · {new Date(eodData.shiftInfo.opening_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                {eodData.shiftInfo.closing_time && (
                  <div className="flex justify-between">
                    <span className="text-gray-600">Closed:</span>
                    <span className="text-gray-900">{new Date(eodData.shiftInfo.closing_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-gray-600">Duration:</span>
                  <span className="text-gray-900">{Math.round((new Date(eodData.shiftInfo.closing_time || new Date()) - new Date(eodData.shiftInfo.opening_time)) / 3600000)} hours</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </ReportShell>
  )
}
