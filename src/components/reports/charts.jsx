import React from 'react'
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import { format, parseISO, addDays, addMonths, startOfWeek, startOfMonth, differenceInCalendarDays } from 'date-fns'
import { fmtC } from './ReportShell'

// ---------- Time bucketing ----------
// One rule for every time chart: ≤31 days → day, ≤120 → week, else month.
// Charts never see raw rows — always the same aggregated arrays the table uses.
export const granularityOf = (start, end) => {
  try {
    const days = Math.abs(differenceInCalendarDays(parseISO(end || start), parseISO(start || end)))
    if (days <= 31) return 'day'
    if (days <= 120) return 'week'
    return 'month'
  } catch { return 'day' }
}

const bucketKey = (d, gran) => {
  if (gran === 'month') return format(startOfMonth(d), 'yyyy-MM')
  if (gran === 'week') return format(startOfWeek(d, { weekStartsOn: 1 }), 'yyyy-MM-dd')
  return format(d, 'yyyy-MM-dd')
}
const bucketStart = (d, gran) => {
  if (gran === 'month') return startOfMonth(d)
  if (gran === 'week') return startOfWeek(d, { weekStartsOn: 1 })
  return d
}
const bucketLabel = (d, gran) => (gran === 'month' ? format(d, 'MMM yy') : format(d, 'd MMM'))
const bucketStep = (d, gran) => (gran === 'month' ? addMonths(d, 1) : gran === 'week' ? addDays(d, 7) : addDays(d, 1))

const safeDay = (v) => {
  try { const d = parseISO(String(v || '').slice(0, 10)); return isNaN(d) ? null : d } catch { return null }
}

// rows → [{ x: label, y: number }] — one point per bucket across start..end,
// gaps filled with 0 so trends don't hide zero days.
export const timeSeries = (rows, { date = r => r.date, value = r => r.total, start, end } = {}) => {
  const gran = granularityOf(start, end)
  const sum = new Map()
  for (const r of rows) {
    const d = safeDay(date(r))
    if (!d) continue
    const k = bucketKey(d, gran)
    sum.set(k, (sum.get(k) || 0) + (Number(value(r)) || 0))
  }
  const out = []
  const s = safeDay(start); const e = safeDay(end || start)
  if (!s || !e) return out
  let cur = bucketStart(s, gran)
  while (cur <= e) {
    const k = bucketKey(cur, gran)
    out.push({ x: bucketLabel(cur, gran), y: sum.get(k) || 0 })
    cur = bucketStep(cur, gran)
  }
  return out
}

// rows → { data: [{ x, <key>: count… }], keys: [...] } — stacked day×type counts.
export const timeStack = (rows, { date = r => r.date, key = r => 'All', start, end } = {}) => {
  const gran = granularityOf(start, end)
  const keys = []
  const sum = new Map()
  for (const r of rows) {
    const d = safeDay(date(r))
    if (!d) continue
    const bk = bucketKey(d, gran)
    const rk = String(key(r) || '—')
    if (!keys.includes(rk)) keys.push(rk)
    const cell = sum.get(bk) || {}
    cell[rk] = (cell[rk] || 0) + 1
    sum.set(bk, cell)
  }
  const out = []
  const s = safeDay(start); const e = safeDay(end || start)
  if (!s || !e) return { data: out, keys }
  let cur = bucketStart(s, gran)
  while (cur <= e) {
    const cell = sum.get(bucketKey(cur, gran)) || {}
    const point = { x: bucketLabel(cur, gran) }
    for (const k of keys) point[k] = cell[k] || 0
    out.push(point)
    cur = bucketStep(cur, gran)
  }
  return { data: out, keys }
}

// rows → [{ name, value }] desc — `top` folds the tail into 'Other'.
export const keyTotals = (rows, { key = r => r.category, value = r => r.amount, top = null } = {}) => {
  const m = new Map()
  for (const r of rows) {
    const k = String(key(r) || '—')
    m.set(k, (m.get(k) || 0) + (Number(value(r)) || 0))
  }
  let list = [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  if (top && list.length > top) {
    const head = list.slice(0, top)
    head.push({ name: 'Other', value: list.slice(top).reduce((s, x) => s + x.value, 0) })
    list = head
  }
  return list
}

// ---------- Visual language (matches Dashboard's amber + gray ticks) ----------
export const PALETTE = ['#F59E0B', '#0EA5E9', '#8B5CF6', '#10B981', '#F43F5E', '#F97316', '#6366F1', '#84CC16']

const AXIS_TICK = { fontSize: 11, fill: '#9CA3AF' }
const GRID = <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F3F4F6" />

export const MoneyTip = ({ active, payload, label, money }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-lg px-3 py-2 text-xs">
      <div className="font-bold text-gray-900 mb-0.5">{label}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: p.color || p.fill || p.stroke }} />
          <span className="text-gray-500">{p.name}:</span>
          <span className="font-bold tabular-nums">{money ? fmtC(p.value, money) : p.value}</span>
        </div>
      ))}
    </div>
  )
}

export const ChartCard = ({ title, desc, h = 220, children }) => (
  <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
    <div className="mb-2">
      <div className="text-sm font-bold text-gray-900">{title}</div>
      {desc && <div className="text-[11px] text-gray-400">{desc}</div>}
    </div>
    <div style={{ height: h }}>{children}</div>
  </div>
)

export const ChartEmpty = ({ text = 'No chart data for this selection' }) => (
  <div className="h-full flex items-center justify-center text-sm text-gray-400">{text}</div>
)

// ---------- Chart primitives ----------
// data conventions: Trend/Bars take [{x, y}]; HBar/Donut take [{name, value}];
// Stacked takes [{x, <key>: n…}] + series [{key, label, color}].

export const TrendChart = ({ data, money, color = '#F59E0B' }) => (
  <ResponsiveContainer width="100%" height="100%">
    <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      <defs>
        <linearGradient id="chartAmber" x1="0" y1="0" x2="0" y2="1">
          <stop offset="5%" stopColor={color} stopOpacity={0.18} />
          <stop offset="95%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      {GRID}
      <XAxis dataKey="x" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={14} />
      <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={56}
        tickFormatter={v => money ? fmtC(v, money) : v} />
      <Tooltip content={<MoneyTip money={money} />} cursor={{ stroke: color, strokeOpacity: 0.3 }} />
      <Area type="monotone" dataKey="y" name="Total" stroke={color} strokeWidth={2.5}
        fill="url(#chartAmber)" dot={{ fill: color, r: 2.5 }} activeDot={{ r: 4.5 }} />
    </AreaChart>
  </ResponsiveContainer>
)

export const BarsChart = ({ data, money, color = '#F59E0B' }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      {GRID}
      <XAxis dataKey="x" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={8} />
      <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={56}
        tickFormatter={v => money ? fmtC(v, money) : v} />
      <Tooltip content={<MoneyTip money={money} />} cursor={{ fill: '#F9FAFB' }} />
      <Bar dataKey="y" name="Total" fill={color} radius={[4, 4, 0, 0]} maxBarSize={42} />
    </BarChart>
  </ResponsiveContainer>
)

export const HBarChart = ({ data, money, color = '#F59E0B', nameW = 130 }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 0 }}>
      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F3F4F6" />
      <XAxis type="number" hide />
      <YAxis type="category" dataKey="name" width={nameW} tick={{ fontSize: 11, fill: '#6B7280' }}
        axisLine={false} tickLine={false} />
      <Tooltip content={<MoneyTip money={money} />} cursor={{ fill: '#F9FAFB' }} />
      <Bar dataKey="value" name="Total" fill={color} radius={[0, 4, 4, 0]} maxBarSize={16} />
    </BarChart>
  </ResponsiveContainer>
)

export const MixDonut = ({ data, money }) => (
  <ResponsiveContainer width="100%" height="100%">
    <PieChart>
      <Tooltip content={<MoneyTip money={money} />} />
      <Legend verticalAlign="bottom" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
      <Pie data={data} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="85%"
        paddingAngle={2} strokeWidth={2}>
        {data.map((d, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
      </Pie>
    </PieChart>
  </ResponsiveContainer>
)

export const StackedBars = ({ data, series, money }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      {GRID}
      <XAxis dataKey="x" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={14} />
      <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={40}
        tickFormatter={v => money ? fmtC(v, money) : v} />
      <Tooltip content={<MoneyTip money={money} />} cursor={{ fill: '#F9FAFB' }} />
      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
      {series.map(s => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="s" fill={s.color} />)}
    </BarChart>
  </ResponsiveContainer>
)
