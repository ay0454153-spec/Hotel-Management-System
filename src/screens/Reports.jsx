import React, { useState, useEffect } from 'react'
import { BarChart2, Download, TrendingUp, IndianRupee, RefreshCw, Printer, Share2, ChevronLeft, ChevronRight } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend, AreaChart, Area } from 'recharts'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Card } from '../components/shared/Card'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { format, subDays, startOfMonth, endOfMonth } from 'date-fns'

const COLORS = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6','#F97316']
const fmtC = (v, sym='₹') => `${sym}${Number(v||0).toLocaleString('en-IN')}`

export function Reports() {
  const toast = useToast()
  const t = useT()
  const currency = useSettingsStore(s => s.currency())
  const today = format(new Date(), 'yyyy-MM-dd')
  const [activeTab, setActiveTab] = useState('sales')
  const [range, setRange] = useState({ start: format(startOfMonth(new Date()),'yyyy-MM-dd'), end: today })
  const [eodDate, setEodDate] = useState(today)
  const [eodData, setEodData] = useState(null)
  const [salesData, setSalesData] = useState([])
  const [paymentData, setPaymentData] = useState([])
  const [topProducts, setTopProducts] = useState([])
  const [categoryData, setCategoryData] = useState([])
  const [invValue, setInvValue] = useState({ items: [], totalValue: 0 })
  const [marginData, setMarginData] = useState([])
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    const [s, p, t, c, iv, lm] = await Promise.all([
      window.api.reports.salesByDate(range.start, range.end),
      window.api.reports.paymentMethods(range.start, range.end),
      window.api.reports.topProducts(range.start, range.end, 10),
      window.api.reports.categoryRevenue(range.start, range.end),
      window.api.reports.inventoryValue(),
      window.api.reports.liquorMargin(range.start, range.end),
    ])
    setSalesData(s); setPaymentData(p); setTopProducts(t); setCategoryData(c); setInvValue(iv)
    setMarginData(Array.isArray(lm) ? lm : [])
    setLoading(false)
  }

  const loadEodData = async () => {
    setLoading(true)
    try {
      const data = await window.api.reports.endOfDay(eodDate)
      setEodData(data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  useEffect(() => {
    if (activeTab === 'eod') {
      loadEodData()
    } else {
      load()
    }
  }, [activeTab, range, eodDate])

  const handleExport = async (type) => {
    const csv = await window.api.reports.exportCSV(type, range.start, range.end)
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `hotelbardost-${type}-${range.start}-${range.end}.csv`; a.click()
    URL.revokeObjectURL(url)
    toast.success('CSV exported')
  }

  const handlePrint = () => {
    window.print()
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

  const navigateEodDate = (days) => {
    const date = new Date(eodDate)
    date.setDate(date.getDate() + days)
    setEodDate(date.toISOString().split('T')[0])
  }

  const totalSales = salesData.reduce((s,r) => s + r.total, 0)
  const totalBills = salesData.reduce((s,r) => s + r.bill_count, 0)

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
      <TopBar title={t('reports.title')} subtitle={t('reports.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            {activeTab === 'eod' ? (
              <>
                <Button variant="secondary" size="sm" icon={Printer} onClick={handlePrint}>Print</Button>
                <Button variant="secondary" size="sm" icon={Share2} onClick={handleShareText}>Share as Text</Button>
              </>
            ) : (
              <>
                <input type="date" value={range.start} onChange={e=>setRange(r=>({...r,start:e.target.value}))} className="text-xs px-2.5 py-2 border border-gray-200 rounded-lg focus:border-amber-500 outline-none bg-white" />
                <span className="text-xs text-gray-400">to</span>
                <input type="date" value={range.end} onChange={e=>setRange(r=>({...r,end:e.target.value}))} className="text-xs px-2.5 py-2 border border-gray-200 rounded-lg focus:border-amber-500 outline-none bg-white" />
                <Button variant="secondary" size="sm" icon={Download} onClick={() => handleExport('sales')}>{t('reports.exportSales')}</Button>
              </>
            )}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={activeTab === 'eod' ? loadEodData : load}>{t('common.refresh')}</Button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2 no-print">
        <button onClick={() => setActiveTab('sales')} className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'sales' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>Sales</button>
        <button onClick={() => setActiveTab('analytics')} className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'analytics' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>Analytics</button>
        <button onClick={() => setActiveTab('eod')} className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'eod' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>End of Day</button>
        <button onClick={() => setActiveTab('margin')} className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'margin' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>Liquor Margin</button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {loading && <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>}

        {!loading && activeTab === 'eod' && eodData ? (
          <div className="space-y-6">
            {/* Date Selector */}
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm no-print">
              <div className="flex items-center justify-center gap-4">
                <button onClick={() => navigateEodDate(-1)} className="p-2 hover:bg-gray-100 rounded-lg">
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <input
                  type="date"
                  value={eodDate}
                  onChange={e => setEodDate(e.target.value)}
                  max={new Date().toISOString().split('T')[0]}
                  className="px-4 py-2 border border-gray-200 rounded-lg text-sm font-medium"
                />
                <button onClick={() => navigateEodDate(1)} className="p-2 hover:bg-gray-100 rounded-lg">
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Summary Cards */}
            <div className="grid grid-cols-5 gap-4">
              <div className="bg-white border border-gray-200 border-t-4 border-t-amber-500 rounded-xl p-5 shadow-sm">
                <div className="text-xs text-gray-500 font-medium mb-2">Total Bills</div>
                <div className="text-2xl font-extrabold text-gray-900">{eodData.totalSales.bill_count}</div>
              </div>
              <div className="bg-white border border-gray-200 border-t-4 border-t-blue-500 rounded-xl p-5 shadow-sm">
                <div className="text-xs text-gray-500 font-medium mb-2">Food Sales</div>
                <div className="text-2xl font-extrabold text-gray-900">{fmtC(eodData.totalSales.food_total, currency)}</div>
              </div>
              <div className="bg-white border border-gray-200 border-t-4 border-t-emerald-500 rounded-xl p-5 shadow-sm">
                <div className="text-xs text-gray-500 font-medium mb-2">Liquor Sales</div>
                <div className="text-2xl font-extrabold text-gray-900">{fmtC(eodData.totalSales.liquor_total, currency)}</div>
              </div>
              <div className="bg-white border border-gray-200 border-t-4 border-t-purple-500 rounded-xl p-5 shadow-sm">
                <div className="text-xs text-gray-500 font-medium mb-2">Grand Total</div>
                <div className="text-2xl font-extrabold text-gray-900">{fmtC(eodData.totalSales.grand_total, currency)}</div>
              </div>
              <div className="bg-white border border-gray-200 border-t-4 border-t-red-500 rounded-xl p-5 shadow-sm">
                <div className="text-xs text-gray-500 font-medium mb-2">Discount Given</div>
                <div className="text-2xl font-extrabold text-gray-900">{fmtC(eodData.totalSales.total_discount, currency)}</div>
              </div>
            </div>

            {/* VS Yesterday */}
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
              <div className="text-sm font-bold text-gray-900 mb-2">vs Yesterday</div>
              {eodData.yesterdaySales.total > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-600">Yesterday: {fmtC(eodData.yesterdaySales.total, currency)}</span>
                  <span className="text-sm text-gray-600">·</span>
                  <span className="text-sm text-gray-600">Today: {fmtC(eodData.totalSales.grand_total, currency)}</span>
                  <span className="text-sm text-gray-600">·</span>
                  <span className={`text-sm font-bold ${eodData.totalSales.grand_total >= eodData.yesterdaySales.total ? 'text-green-600' : 'text-red-600'}`}>
                    {eodData.totalSales.grand_total >= eodData.yesterdaySales.total ? '📈' : '📉'} {((eodData.totalSales.grand_total - eodData.yesterdaySales.total) / eodData.yesterdaySales.total * 100).toFixed(0)}%
                  </span>
                </div>
              ) : (
                <div className="text-sm text-gray-400">No data for yesterday</div>
              )}
            </div>

            {/* Payment Breakdown */}
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-4">Payment Breakdown</h3>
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
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-4">Top 10 Items Today</h3>
              <div className="space-y-2">
                {eodData.topItems.map((item, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <span className="text-gray-700">{i + 1}. {item.item_name}</span>
                    <span className="text-gray-900">{item.qty} sold · {fmtC(item.revenue, currency)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Hourly Breakdown */}
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-4">Hourly Breakdown</h3>
              <div className="space-y-2">
                {eodData.hourlyBreakdown.map((h, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-xs text-gray-500 w-12">{h.hour}:00</span>
                    <div className="flex-1 h-4 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-amber-400 rounded-full" style={{ width: `${(h.total / Math.max(...eodData.hourlyBreakdown.map(x => x.total))) * 100}%` }} />
                    </div>
                    <span className="text-xs text-gray-600 w-16 text-right">{h.bill_count} bills</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Table Performance */}
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-4">Table Performance</h3>
              <div className="space-y-2">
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
              <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
                <h3 className="text-sm font-bold text-gray-900 mb-4">Shift Summary</h3>
                <div className="space-y-2 text-sm">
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
        ) : !loading && activeTab === 'margin' ? (
          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <h3 className="text-sm font-bold text-gray-900 mb-1">Liquor Margin</h3>
            <p className="text-xs text-gray-500 mb-4">Per-item liquor revenue, cost and margin for {range.start} – {range.end}. Margin = revenue − estimated pour cost.</p>
            {marginData.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 border-b border-gray-200">
                      <th className="py-2 pr-3 font-semibold">Item</th>
                      <th className="py-2 pr-3 font-semibold">Brand</th>
                      <th className="py-2 pr-3 font-semibold text-right">Units Sold</th>
                      <th className="py-2 pr-3 font-semibold text-right">Revenue</th>
                      <th className="py-2 pr-3 font-semibold text-right">Cost</th>
                      <th className="py-2 font-semibold text-right">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {marginData.map((r, i) => (
                      <tr key={i} className="border-b border-gray-100 last:border-0">
                        <td className="py-2 pr-3 text-gray-800">{r.item_name}</td>
                        <td className="py-2 pr-3 text-gray-500">{r.brand_name || '—'}</td>
                        <td className="py-2 pr-3 text-right text-gray-700">{r.units_sold}</td>
                        <td className="py-2 pr-3 text-right text-gray-700">{fmtC(r.revenue, currency)}</td>
                        <td className="py-2 pr-3 text-right text-gray-700">{fmtC(r.total_cost, currency)}</td>
                        <td className={`py-2 text-right font-bold ${Number(r.total_margin) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{fmtC(r.total_margin, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-40 flex items-center justify-center text-xs text-gray-400">No liquor sales in this range</div>
            )}
          </div>
        ) : !loading && activeTab !== 'eod' && (
          <>
            {/* KPI Row */}
            <div className="grid grid-cols-4 gap-4">
              {[
                { label: t('reports.totalRevenue'), value: fmtC(totalSales, currency), sub: `${range.start} – ${range.end}`, color: 'border-t-amber-500' },
                { label: t('reports.totalBills'), value: totalBills, sub: t('reports.transactions'), color: 'border-t-blue-500' },
                { label: t('reports.avgBillValue'), value: fmtC(totalBills ? totalSales/totalBills : 0, currency), sub: t('reports.perTransaction'), color: 'border-t-emerald-500' },
                { label: t('reports.inventoryValue'), value: fmtC(invValue.totalValue, currency), sub: `${invValue.items?.length || 0} items`, color: 'border-t-purple-500' },
              ].map(k => (
                <div key={k.label} className={`bg-white border border-gray-200 border-t-4 ${k.color} rounded-xl p-5 shadow-sm`}>
                  <div className="text-xs text-gray-500 font-medium mb-2">{k.label}</div>
                  <div className="text-2xl font-extrabold text-gray-900">{k.value}</div>
                  <div className="text-xs text-gray-400 mt-1">{k.sub}</div>
                </div>
              ))}
            </div>

            {/* Sales Chart */}
            <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-4">{t('reports.dailyRevenue')}</h3>
              {salesData.length > 0 ? (
                <ResponsiveContainer width="100%" height={200}>
                  <AreaChart data={salesData}>
                    <defs>
                      <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.15}/>
                        <stop offset="95%" stopColor="#F59E0B" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6"/>
                    <XAxis dataKey="date" tick={{fontSize:11,fill:'#9CA3AF'}} axisLine={false} tickLine={false}/>
                    <YAxis tick={{fontSize:11,fill:'#9CA3AF'}} axisLine={false} tickLine={false} tickFormatter={v=>fmtC(v,currency)} width={60}/>
                    <Tooltip formatter={v=>[fmtC(v,currency),'Revenue']} />
                    <Area type="monotone" dataKey="total" stroke="#F59E0B" strokeWidth={2.5} fill="url(#areaGrad)"/>
                  </AreaChart>
                </ResponsiveContainer>
              ) : <div className="h-48 flex items-center justify-center text-sm text-gray-400">{t('reports.noSales')}</div>}
            </div>

            {/* Charts row */}
            <div className="grid grid-cols-3 gap-6">
              {/* Payment methods */}
              <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
                <h3 className="text-sm font-bold text-gray-900 mb-4">{t('reports.paymentMethods')}</h3>
                {paymentData.length > 0 ? (
                  <>
                    <ResponsiveContainer width="100%" height={160}>
                      <PieChart>
                        <Pie data={paymentData} dataKey="total" nameKey="payment_method" cx="50%" cy="50%" outerRadius={65} innerRadius={40}>
                          {paymentData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                        </Pie>
                        <Tooltip formatter={v=>[fmtC(v,currency)]} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="space-y-1.5 mt-2">
                      {paymentData.map((p,i) => (
                        <div key={i} className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-1.5"><div className="w-2.5 h-2.5 rounded-full" style={{background:COLORS[i%COLORS.length]}} /><span className="capitalize text-gray-700">{p.payment_method}</span></div>
                          <span className="font-bold text-gray-900">{fmtC(p.total,currency)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : <div className="h-40 flex items-center justify-center text-xs text-gray-400">{t('common.noData')}</div>}
              </div>

              {/* Category revenue */}
              <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
                <h3 className="text-sm font-bold text-gray-900 mb-4">{t('reports.revenueByCategory')}</h3>
                {categoryData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={200}>
                    <BarChart data={categoryData} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" horizontal={false}/>
                      <XAxis type="number" tick={{fontSize:10,fill:'#9CA3AF'}} axisLine={false} tickLine={false} tickFormatter={v=>fmtC(v,currency)}/>
                      <YAxis type="category" dataKey="category" tick={{fontSize:11,fill:'#374151'}} axisLine={false} tickLine={false} width={80}/>
                      <Tooltip formatter={v=>[fmtC(v,currency),'Revenue']}/>
                      <Bar dataKey="revenue" radius={4}>{categoryData.map((_,i)=><Cell key={i} fill={COLORS[i%COLORS.length]}/>)}</Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : <div className="h-40 flex items-center justify-center text-xs text-gray-400">{t('common.noData')}</div>}
              </div>

              {/* Top products */}
              <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-sm font-bold text-gray-900">{t('reports.topProducts')}</h3>
                  <button onClick={() => handleExport('sales')} className="text-xs text-amber-600 hover:text-amber-700 font-semibold">{t('reports.exportCsv')}</button>
                </div>
                {topProducts.length > 0 ? (
                  <div className="space-y-2.5">
                    {topProducts.slice(0,8).map((p,i) => {
                      const max = topProducts[0]?.revenue||1
                      return (
                        <div key={i}>
                          <div className="flex justify-between mb-1">
                            <span className="text-xs font-medium text-gray-700 truncate flex-1 pr-2">{p.item_name}</span>
                            <span className="text-xs font-bold text-amber-600">{fmtC(p.revenue,currency)}</span>
                          </div>
                          <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
                            <div className="h-full bg-amber-400 rounded-full" style={{width:`${(p.revenue/max)*100}%`}}/>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : <div className="h-40 flex items-center justify-center text-xs text-gray-400">{t('common.noData')}</div>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
