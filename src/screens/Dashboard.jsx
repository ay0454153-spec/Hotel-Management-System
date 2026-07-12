import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  IndianRupee, Receipt, Grid3X3, Package, ChefHat, Wine,
  TrendingUp, AlertTriangle, RefreshCw, BookOpen
} from 'lucide-react'
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  BarChart, Bar, ResponsiveContainer, Cell
} from 'recharts'
import { TopBar } from '../components/TopBar'
import { KPICard } from '../components/shared/Card'
import { StatusBadge } from '../components/shared/Badge'
import { Button } from '../components/shared/Button'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { format, parseISO, subDays } from 'date-fns'

function fmtCurrency(val, sym = '₹') {
  if (val >= 100000) return `${sym}${(val / 100000).toFixed(1)}L`
  if (val >= 1000) return `${sym}${(val / 1000).toFixed(1)}K`
  return `${sym}${Number(val).toFixed(0)}`
}

const CustomTooltip = ({ active, payload, label, currency }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-lg px-3 py-2">
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className="text-sm font-bold text-gray-900">{currency}{Number(payload[0]?.value || 0).toLocaleString('en-IN')}</p>
    </div>
  )
}

export function Dashboard() {
  const navigate = useNavigate()
  const currency = useSettingsStore(s => s.currency())
  const t = useT()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const refreshInFlightRef = useRef(false)

  const load = async ({ showSpinner = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true

    if (showSpinner) setLoading(true)

    try {
      const d = await window.api.reports.dashboard()
      setData(d)
    } catch (e) {
      console.error(e)
    } finally {
      if (showSpinner) setLoading(false)
      refreshInFlightRef.current = false
    }
  }

  useEffect(() => {
    load({ showSpinner: true })
    const interval = setInterval(() => load(), 30000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    const handleFocus = () => load()
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [])

  // Fill week with zeros for missing days
  const buildWeekChart = () => {
    if (!data?.weeklyRevenue) return []
    const map = {}
    data.weeklyRevenue.forEach(r => { map[r.date] = r.total })
    return Array.from({ length: 7 }, (_, i) => {
      const d = subDays(new Date(), 6 - i)
      const key = format(d, 'yyyy-MM-dd')
      return { name: format(d, 'EEE'), total: map[key] || 0 }
    })
  }

  const weekData = buildWeekChart()

  if (loading) return (
    <div className="flex-1 flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        <span className="text-sm text-gray-500">{t('common.loading')}</span>
      </div>
    </div>
  )

  const kpis = [
    { title: t('dashboard.todaySales'), value: fmtCurrency(data?.todaySales || 0, currency), icon: IndianRupee, iconBg: 'bg-amber-100', iconColor: 'text-amber-600', accentColor: 'border-t-amber-500', onClick: () => navigate('/reports'), subtitle: data?.khataPending > 0 ? `Cash: ${fmtCurrency(data?.todaySales - data?.khataPending, currency)}` : undefined },
    { title: t('dashboard.todayOrders'), value: data?.todayOrders || 0, icon: Receipt, iconBg: 'bg-blue-100', iconColor: 'text-blue-600', accentColor: 'border-t-blue-500', onClick: () => navigate('/pos') },
    { title: t('dashboard.activeTables'), value: data?.activeTables || 0, icon: Grid3X3, iconBg: 'bg-orange-100', iconColor: 'text-orange-600', accentColor: 'border-t-orange-500', onClick: () => navigate('/tables') },
    {
      title: t('dashboard.lowStock'),
      value: (
        <div className="flex items-center gap-2">
          <span
            className="cursor-pointer hover:underline"
            onClick={(e) => { e.stopPropagation(); navigate('/bar-stock') }}
          >🍶 {data?.barLowStock || 0}</span>
          <span className="text-gray-400">·</span>
          <span
            className="cursor-pointer hover:underline"
            onClick={(e) => { e.stopPropagation(); navigate('/kitchen-stock') }}
          >🥬 {data?.kitchenLowStock || 0}</span>
        </div>
      ),
      icon: Package,
      iconBg: 'bg-red-100',
      iconColor: 'text-red-600',
      accentColor: 'border-t-red-500',
      onClick: () => navigate('/bar-stock')
    },
    {
      title: 'Khata Pending',
      value: fmtCurrency(data?.khataPending || 0, currency),
      icon: BookOpen,
      iconBg: 'bg-yellow-100',
      iconColor: 'text-yellow-700',
      accentColor: 'border-t-yellow-500',
      onClick: () => navigate('/khata')
    },
  ]

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title={t('dashboard.title')}
        subtitle={`${format(new Date(), 'EEEE, d MMMM yyyy')}`}
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load()}>{t('common.refresh')}</Button>}
      />
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* KPI Grid */}
        <div className="grid grid-cols-6 gap-4">
          {kpis.map(k => <KPICard key={k.title} {...k} />)}
        </div>

        {/* Charts row */}
        <div className="grid grid-cols-2 gap-6">
          {/* Weekly Revenue */}
          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-gray-900">{t('dashboard.weeklyRevenue')}</h3>
                <p className="text-xs text-gray-500">Last 7 days</p>
              </div>
              <TrendingUp className="w-4 h-4 text-amber-500" />
            </div>
            {weekData.some(d => d.total > 0) ? (
              <ResponsiveContainer width="100%" height={160}>
                <AreaChart data={weekData}>
                  <defs>
                    <linearGradient id="amberGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.15} />
                      <stop offset="95%" stopColor="#F59E0B" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#9CA3AF' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#9CA3AF' }} axisLine={false} tickLine={false} tickFormatter={v => fmtCurrency(v, currency)} width={50} />
                  <Tooltip content={<CustomTooltip currency={currency} />} />
                  <Area type="monotone" dataKey="total" stroke="#F59E0B" strokeWidth={2.5} fill="url(#amberGrad)" dot={{ fill: '#F59E0B', r: 3 }} activeDot={{ r: 5 }} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-40 flex items-center justify-center text-sm text-gray-400">{t('dashboard.noData')}</div>
            )}
          </div>

          {/* Top Items */}
          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-gray-900">{t('dashboard.topItems')}</h3>
                <p className="text-xs text-gray-500">Last 30 days</p>
              </div>
            </div>
            {data?.topItems?.length > 0 ? (
              <div className="space-y-2.5">
                {data.topItems.slice(0, 5).map((item, i) => {
                  const max = data.topItems[0]?.revenue || 1
                  const pct = (item.revenue / max) * 100
                  return (
                    <div key={i}>
                      <div className="flex justify-between mb-1">
                        <span className="text-xs font-medium text-gray-700 truncate flex-1 pr-2">{item.item_name}</span>
                        <span className="text-xs font-bold text-amber-600 flex-shrink-0">{currency}{Number(item.revenue).toLocaleString('en-IN')}</span>
                      </div>
                      <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div className="h-full bg-amber-400 rounded-full transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="h-40 flex items-center justify-center text-sm text-gray-400">{t('dashboard.noData')}</div>
            )}
          </div>
        </div>

        {/* Bottom row */}
        <div className="grid grid-cols-2 gap-6">
          {/* Low Stock Alerts */}
          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-gray-900">{t('dashboard.lowStock')}</h3>
              <Button variant="secondary" size="xs" onClick={() => navigate('/bar-stock')}>{t('common.all')}</Button>
            </div>
            {data?.lowStockItems?.length > 0 ? (
              <div className="space-y-2">
                {data.lowStockItems.map((item, i) => (
                  <div key={i} className="flex items-center justify-between p-3 bg-red-50 border border-red-100 rounded-lg">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-red-500 flex-shrink-0" />
                      <span className="text-xs font-medium text-gray-900">{item.name}</span>
                    </div>
                    <span className="text-xs font-bold text-red-600">{item.current_stock} {item.unit}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-center h-20 text-xs text-gray-400">✓ All items well stocked</div>
            )}
          </div>

          {/* Recent Transactions */}
          <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-gray-100">
              <h3 className="text-sm font-bold text-gray-900">{t('dashboard.recentBills')}</h3>
              <Button variant="secondary" size="xs" onClick={() => navigate('/reports')}>{t('common.all')}</Button>
            </div>
            {data?.recentBills?.length > 0 ? (
              <div className="divide-y divide-gray-50">
                {data.recentBills.map((bill, i) => (
                  <div key={i} className="flex items-center justify-between px-5 py-3">
                    <div>
                      <div className="text-xs font-bold text-gray-900 font-mono">{bill.bill_number}</div>
                      <div className="text-xs text-gray-500">{bill.table_number || 'N/A'} · {bill.paid_at ? format(parseISO(bill.paid_at), 'h:mm a') : '—'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-gray-600 capitalize">{bill.payment_method || 'cash'}</span>
                      <span className="text-sm font-bold text-gray-900">{currency}{Number(bill.grand_total).toLocaleString('en-IN')}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-center h-24 text-xs text-gray-400">{t('dashboard.noData')}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
