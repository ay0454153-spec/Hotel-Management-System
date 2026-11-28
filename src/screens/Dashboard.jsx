import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  IndianRupee, Receipt, Grid3X3, Package, ChefHat, Wine,
  TrendingUp, AlertTriangle, RefreshCw, BookOpen, History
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
  const [waiting, setWaiting] = useState({ kitchen: 0, bar: 0 })
  // Owner activity feed — gated destructive actions from audit_events (v91+).
  const [auditRows, setAuditRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [cycleDue, setCycleDue] = useState(false)
  const refreshInFlightRef = useRef(false)

  const load = async ({ showSpinner = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true

    if (showSpinner) setLoading(true)

    try {
      const d = await window.api.reports.dashboard()
      // Deny envelope ({success:false}) is not dashboard data — keep null so
      // the loading/empty path renders instead of crashing on .slice/.map.
      setData(d && d.success === false ? null : d)
    } catch (e) {
      console.error(e)
    } finally {
      // Active kitchen/bar queue counts — existing IPC, best-effort
      try {
        const [kots, bars] = await Promise.all([
          window.api.kot.getAll(),
          window.api.bar.getAll(),
        ])
        const active = (list) => (Array.isArray(list) ? list : []).filter(x => !['delivered', 'served'].includes(x.status)).length
        setWaiting({ kitchen: active(kots), bar: active(bars) })
      } catch { /* non-fatal */ }
      // Audit feed — [] on pre-v91 schemas; panel hides itself then.
      try {
        const ar = await window.api.audit?.getRecent?.(25)
        setAuditRows(Array.isArray(ar) ? ar : [])
      } catch { /* non-fatal */ }
      if (showSpinner) setLoading(false)
      refreshInFlightRef.current = false
    }
  }

  useEffect(() => {
    load({ showSpinner: true })
    const interval = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000)
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  useEffect(() => {
    const handleFocus = () => load()
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [])

  // Data-cycle due banner — host pings 'cycle-due' hourly; we also check on
  // mount so a due cycle surfaces immediately after a missed window.
  useEffect(() => {
    const check = async () => {
      try { const c = await window.api.cycle?.status?.(); setCycleDue(!!(c?.enabled && c?.due)) } catch {}
    }
    check()
    const off1 = window.api.cycle?.onDue?.(() => setCycleDue(true))
    const off2 = window.api.cycle?.onChanged?.((cfg) => setCycleDue(!!(cfg?.enabled && cfg?.due)))
    return () => { if (typeof off1 === 'function') off1(); if (typeof off2 === 'function') off2() }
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
    { title: t('dashboard.todaySales'), value: fmtCurrency(data?.todaySales || 0, currency), icon: IndianRupee, iconBg: 'bg-amber-100', iconColor: 'text-amber-600', accentColor: 'border-t-amber-500', onClick: () => navigate('/reports'), subtitle: data?.khataPending > 0 ? `Excl. khata: ${fmtCurrency(data?.todaySales - data?.khataPending, currency)}` : undefined },
    { title: t('dashboard.todayOrders'), value: data?.todayOrders || 0, icon: Receipt, iconBg: 'bg-blue-100', iconColor: 'text-blue-600', accentColor: 'border-t-blue-500', onClick: () => navigate('/tables') },
    { title: t('dashboard.activeTables'), value: data?.activeTables || 0, icon: Grid3X3, iconBg: 'bg-orange-100', iconColor: 'text-orange-600', accentColor: 'border-t-orange-500', onClick: () => navigate('/tables') },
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

  // Needs-attention items — only rendered when non-zero (exception-first)
  const attention = [
    (data?.barLowStock > 0) && { label: 'Bar stock low', value: `${data.barLowStock} item${data.barLowStock > 1 ? 's' : ''}`, icon: Wine, to: '/bar-stock', tone: 'red' },
    (data?.kitchenLowStock > 0) && { label: 'Kitchen stock low', value: `${data.kitchenLowStock} item${data.kitchenLowStock > 1 ? 's' : ''}`, icon: Package, to: '/kitchen-stock', tone: 'red' },
    (data?.khataPending > 0) && { label: 'Khata pending', value: fmtCurrency(data.khataPending, currency), icon: BookOpen, to: '/khata', tone: 'amber' },
    (data?.unpaidBilledCount > 0) && { label: 'Unpaid billed', value: `${data.unpaidBilledCount} · ${fmtCurrency(data.unpaidBilledAmount || 0, currency)}`, icon: Receipt, to: '/reports', tone: 'red' },
    (waiting.kitchen > 0) && { label: 'Kitchen waiting', value: `${waiting.kitchen} ticket${waiting.kitchen > 1 ? 's' : ''}`, icon: ChefHat, to: '/kitchen', tone: 'blue' },
    (waiting.bar > 0) && { label: 'Bar waiting', value: `${waiting.bar} order${waiting.bar > 1 ? 's' : ''}`, icon: Wine, to: '/bar', tone: 'blue' },
  ].filter(Boolean)

  const toneCls = {
    red: 'bg-red-50 border-red-200 text-red-700 hover:border-red-300',
    amber: 'bg-amber-50 border-amber-200 text-amber-700 hover:border-amber-300',
    blue: 'bg-blue-50 border-blue-200 text-blue-700 hover:border-blue-300',
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title={t('dashboard.title')}
        subtitle={`${format(new Date(), 'EEEE, d MMMM yyyy')}`}
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load()}>{t('common.refresh')}</Button>}
      />
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* DATA CYCLE DUE — a backup runs first, then the owner's checked
            groups are cleared. Any signed-in user can see this; the run
            itself needs the owner PIN on /backup. */}
        {cycleDue && (
          <button onClick={() => navigate('/backup')}
            className="w-full flex items-center gap-3 bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 text-left hover:border-amber-400 transition-colors">
            <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <div className="flex-1">
              <span className="text-xs font-bold text-amber-800">Data cycle is due — </span>
              <span className="text-xs text-amber-700">a backup will be taken, then the selected data is cleared. Open Backup & Reset to run it.</span>
            </div>
            <span className="text-xs font-bold text-amber-700 whitespace-nowrap">Open Backup →</span>
          </button>
        )}

        {/* TODAY SUMMARY */}
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">Today</div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {kpis.map(k => <KPICard key={k.title} {...k} />)}
          </div>
        </div>

        {/* NEEDS ATTENTION — exception-first, only shown when something needs action */}
        {attention.length > 0 && (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">Needs Attention</div>
            <div className="flex flex-wrap gap-2">
              {attention.map(a => (
                <button
                  key={a.label}
                  onClick={() => navigate(a.to)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${toneCls[a.tone]}`}
                >
                  <a.icon className="w-3.5 h-3.5" />
                  <span>{a.label}</span>
                  <span className="font-extrabold">{a.value}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* WHAT CHANGED TODAY — owner-visible feed of gated destructive actions */}
        {(() => {
          const todayKey = format(new Date(), 'yyyy-MM-dd')
          const rows = auditRows.filter(r => String(r.created_at || '').startsWith(todayKey))
          if (!rows.length) return null
          const ACTION_LABELS = {
            bill_void: 'voided bill',
            bill_unvoid: 'restored voided bill',
            order_reopen: 'reopened billed order',
            sales_return: 'processed a sales return on',
            sale_shift: 'shifted a sale on',
            stock_zero: 'zeroed stock',
            stock_correction: 'made a stock correction for',
            item_delete: 'deleted item',
            table_delete: 'deleted table',
            table_reset: 'force-reset table',
            expense_delete: 'deleted expense',
            reset_data: 'reset data —',
            pin_use: 'used owner PIN for',
            pin_fail: 'failed a PIN attempt on',
            price_override: 'overrode a price on',
            menu_price_change: 'changed menu price of',
            supplier_merge: 'merged suppliers',
          }
          return (
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">What changed today</div>
              <div className="bg-white border border-gray-200 rounded-xl shadow-sm divide-y divide-gray-100">
                {rows.slice(0, 8).map(r => (
                  <div key={r.id} className="flex items-center gap-2.5 px-4 py-2.5">
                    <History className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                    <span className="text-[11px] font-semibold text-gray-400 tabular-nums w-12 flex-shrink-0">
                      {String(r.created_at || '').slice(11, 16)}
                    </span>
                    <span className="text-xs text-gray-700">
                      <span className="font-semibold">{r.actor_name || 'Owner'}</span>
                      {' '}{ACTION_LABELS[r.action] || String(r.action || '').replace(/_/g, ' ')}
                      {r.entity_label ? <span className="font-semibold"> {r.entity_label}</span> : null}
                      {r.detail ? <span className="text-gray-400"> · {r.detail}</span> : null}
                    </span>
                    {r.amount != null && (
                      <span className="ml-auto text-xs font-bold text-gray-500 tabular-nums">{fmtCurrency(r.amount, currency)}</span>
                    )}
                  </div>
                ))}
                {rows.length > 8 && (
                  <div className="px-4 py-2 text-[11px] text-gray-400">+{rows.length - 8} more today</div>
                )}
              </div>
            </div>
          )
        })()}

        {/* QUICK ACTIONS */}
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">Quick Actions</div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={Receipt} onClick={() => navigate('/tables')}>New Bill</Button>
            <Button size="sm" variant="secondary" icon={Grid3X3} onClick={() => navigate('/tables')}>Tables / POS</Button>
            <Button size="sm" variant="secondary" icon={Package} onClick={() => navigate('/purchases')}>Purchase</Button>
            <Button size="sm" variant="secondary" icon={BookOpen} onClick={() => navigate('/khata')}>Khata</Button>
            <Button size="sm" variant="secondary" icon={TrendingUp} onClick={() => navigate('/reports')}>Reports</Button>
          </div>
        </div>

        {/* ANALYTICS */}
        <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 -mb-2">Analytics</div>

        {/* Charts row */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
                      <div className="text-xs font-semibold text-gray-600">{bill.table_number || 'N/A'} · {bill.paid_at ? format(parseISO(bill.paid_at), 'd MMM, h:mm a') : '—'}</div>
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
