import React, { useState, useEffect, useMemo } from 'react'
import { ReportShell, DateRangeBar, ReportTable, Td, fmtC, defaultRange, SortBar, useReportSort } from './ReportShell'
import { reportDoc, reportDocMulti } from '../../utils/reportDoc'
import { useSettingsStore } from '../../store/settingsStore'
import { format, parseISO } from 'date-fns'
import { foodGroupCatIds, barGroupCatIds, FOOD_GROUP_DEFS, BAR_GROUP_DEFS, brandRowsSort } from '../pos/posUtils'

// POS rail buckets — the report groups by the same virtual categories the
// POS screen's rail shows, not raw DB categories. Built once per load from
// the same classify* helpers posUtils exposes.
const GROUP_META = {
  ...Object.fromEntries([...FOOD_GROUP_DEFS, ...BAR_GROUP_DEFS].map(g => [g.key, g])),
  uncategorised: { key: 'uncategorised', label: 'Uncategorised', icon: '❓' },
}
const groupOfCat = (catToGrp, catName) =>
  catToGrp?.get(catName) || (catName === 'Uncategorised' ? 'uncategorised' : 'other')

const fmtDate = (v) => { try { return format(parseISO(v), 'd MMM yyyy') } catch { return v || '—' } }

// Category-wise Sales — the client's reference report.
// Summary:  categoryRevenue (category → qty → amount)
// Details:  topProducts (item → qty → revenue) grouped by category via
//           menu.getItems name→category map. Same 'paid orders' semantics
//           as the summary source. No new backend endpoints.
const CAT_SORTS = [
  { key: 'amount', label: 'Amount ↓' },
  { key: 'name', label: 'Name A–Z' },
]

export function CategorySalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('category', CAT_SORTS, 'amount')
  const [mode, setMode] = useState('summary')
  const [selected, setSelected] = useState(null) // null = all
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    let live = true
    setLoading(true); setError(false)
    Promise.all([
      window.api.reports.categoryRevenue(range.start, range.end),
      window.api.menu.getCategories(),
      window.api.menu.getItems(),
      window.api.reports.topProducts(range.start, range.end, 2000),
    ]).then(([cats, allCats, menuItems, items]) => {
      if (!live) return
      // item_name → category_name map for details mode
      const catOf = new Map()
      for (const m of menuItems || []) catOf.set(m.name, m.category_name || 'Uncategorised')
      // Category id → POS group key, same helpers the POS rail uses.
      const catList = Array.isArray(allCats) ? allCats : []
      const itemList = Array.isArray(menuItems) ? menuItems : []
      const liquorCatIds = new Set()
      catList.forEach(c => { if (c.item_type === 'bar' || c.name === 'Liquor') liquorCatIds.add(c.id) })
      const groupSets = {
        ...foodGroupCatIds(catList.filter(c => !liquorCatIds.has(c.id))),
        ...barGroupCatIds(catList, liquorCatIds, itemList),
      }
      const idToKey = new Map()
      for (const [key, ids] of Object.entries(groupSets)) for (const id of ids) idToKey.set(id, key)
      const catToGrp = new Map() // category name → POS group key
      for (const c of catList) catToGrp.set(c.name, idToKey.get(c.id) || 'other')
      setData({
        summary: Array.isArray(cats) ? cats : [],
        catToGrp,
        items: Array.isArray(items) ? items : [],
        catOf,
      })
      setLoading(false)
    }).catch(() => { if (live) { setError(true); setLoading(false) } })
    return () => { live = false }
  }, [range])

  // Picker = POS groups that appear in this range's sales, in rail order.
  const pickerGroups = useMemo(() => {
    if (!data) return []
    const seen = new Set(data.summary.map(r => groupOfCat(data.catToGrp, r.category)))
    const defs = [...FOOD_GROUP_DEFS, ...BAR_GROUP_DEFS].map(g => g.key)
    const keys = defs.filter(k => seen.has(k))
    for (const k of seen) if (!defs.includes(k)) keys.push(k) // 'other'/'uncategorised' stragglers
    return keys
  }, [data])

  const isSel = (key) => selected === null || selected.has(key)
  const toggle = (key) => {
    setSelected(prev => {
      const next = new Set(prev === null ? pickerGroups : prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }
  const allChecked = selected === null || selected.size === pickerGroups.length

  // Summary rows folded into POS groups, filtered by selection, then sorted
  const summaryRows = useMemo(() => {
    const byGrp = new Map()
    for (const r of (data?.summary || [])) {
      const key = groupOfCat(data?.catToGrp, r.category)
      if (!isSel(key)) continue
      const g = byGrp.get(key) || { key, qty: 0, revenue: 0 }
      g.qty += r.qty || 0
      g.revenue += r.revenue || 0
      byGrp.set(key, g)
    }
    const list = [...byGrp.values()].map(g => ({ ...g, icon: GROUP_META[g.key]?.icon || '', label: GROUP_META[g.key]?.label || g.key }))
    if (sort === 'name') list.sort((a, b) => a.label.localeCompare(b.label))
    else list.sort((a, b) => (b.revenue || 0) - (a.revenue || 0))
    return list
  }, [data, selected, sort]) // eslint-disable-line react-hooks/exhaustive-deps

  // Details: group sold items by mapped category
  const detailGroups = useMemo(() => {
    if (!data) return []
    const map = new Map()
    for (const it of data.items) {
      const key = groupOfCat(data.catToGrp, data.catOf.get(it.item_name) || 'Other')
      if (!isSel(key)) continue
      const g = map.get(key) || { category: GROUP_META[key]?.label || key, items: [], qty: 0, amount: 0 }
      g.items.push(it)
      g.qty += it.qty_sold || 0
      g.amount += it.revenue || 0
      map.set(key, g)
    }
    const list = [...map.values()]
    // Group order by chosen sort; items inside fold brand-adjacent ml-asc —
    // same-brand 30/60/90/180 rows stay together like the POS ladder.
    const cmp = sort === 'name'
      ? (a, b) => (a.item_name || '').localeCompare(b.item_name || '')
      : (a, b) => (b.revenue || 0) - (a.revenue || 0)
    if (sort === 'name') list.sort((a, b) => a.category.localeCompare(b.category))
    else list.sort((a, b) => b.amount - a.amount)
    list.forEach(g => { g.items = brandRowsSort(g.items, { cmp }) })
    return list
  }, [data, selected, sort]) // eslint-disable-line react-hooks/exhaustive-deps

  const grandQty = summaryRows.reduce((s, r) => s + (r.qty || 0), 0)
  const grandAmt = summaryRows.reduce((s, r) => s + (r.revenue || 0), 0)
  const detailQty = detailGroups.reduce((s, g) => s + g.qty, 0)
  const detailAmt = detailGroups.reduce((s, g) => s + g.amount, 0)

  const isEmpty = mode === 'summary' ? summaryRows.length === 0 : detailGroups.length === 0

  const meta = [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['Mode', mode === 'summary' ? 'Summary' : 'Details']]
  const doc = mode === 'summary'
    ? reportDoc({
        title: 'Category-wise Sales', subtitle: 'Sales grouped by POS category group',
        meta,
        head: [{ label: 'Category' }, { label: 'Qty', right: true }, { label: 'Amount', right: true }],
        rows: summaryRows.map((r) => [`${r.icon || ''} ${r.label}`.trim(), r.qty, fmtC(r.revenue, currency)]),
        foot: [['Grand Total', grandQty, fmtC(grandAmt, currency)]],
      })
    : reportDocMulti({
        title: 'Category-wise Sales — Details', subtitle: 'Item-level sales grouped by POS category group',
        meta,
        tables: detailGroups.map((g) => ({
          head: [{ label: g.category }, { label: 'Qty', right: true }, { label: 'Rate', right: true }, { label: 'Amount', right: true }],
          rows: g.items.map((it) => [it.item_name, it.qty_sold, fmtC(it.qty_sold ? it.revenue / it.qty_sold : 0, currency), fmtC(it.revenue, currency)]),
          foot: [[`${g.category} — Subtotal`, g.qty, '', fmtC(g.amount, currency)]],
        })).concat([{
          head: [{ label: 'Grand Total' }, { label: '', right: true }],
          rows: [[`${detailQty} items`, fmtC(detailAmt, currency)]],
        }]),
      })

  return (
    <ReportShell
      title="Category-wise Sales" description="Sales grouped by menu category — summary or item-level detail"
      onBack={onBack} loading={loading} error={error} isEmpty={isEmpty}
      emptyText="No sales for the selected categories in this range"
      filters={
        <div className="flex items-center gap-2 flex-wrap">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <SortBar options={CAT_SORTS} sort={sort} onSort={setSort} />
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>

      {/* Category picker */}
      <div className="mb-4 no-print">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setSelected(null)}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${allChecked ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
            ✓ Select All
          </button>
          {pickerGroups.map(key => {
            const g = GROUP_META[key] || { icon: '', label: key }
            return (
              <button key={key}
                onClick={() => toggle(key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${isSel(key) && !allChecked ? 'bg-amber-100 text-amber-800 border-amber-300' : isSel(key) ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}>
                {g.icon} {g.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Mode toggle */}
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
          head={[{ label: 'Category' }, { label: 'Qty', right: true }, { label: 'Amount', right: true }]}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Grand Total</Td>
                <Td right bold>{grandQty}</Td>
                <Td right bold>{fmtC(grandAmt, currency)}</Td>
              </tr>
            </tfoot>
          }>
          {summaryRows.map((r, i) => (
            <tr key={i} className="border-b border-gray-100 last:border-0">
              <Td>{r.icon} {r.label}</Td>
              <Td right>{r.qty}</Td>
              <Td right bold>{fmtC(r.revenue, currency)}</Td>
            </tr>
          ))}
        </ReportTable>
      ) : (
        <div className="space-y-5">
          {detailGroups.map(g => (
            <div key={g.category}>
              <div className="text-xs font-bold text-gray-700 uppercase tracking-wide mb-1.5">{g.category}</div>
              <ReportTable
                head={[{ label: 'Item' }, { label: 'Qty', right: true }, { label: 'Rate', right: true }, { label: 'Amount', right: true }]}
                footer={
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-gray-50">
                      <Td bold>{g.category} — Subtotal</Td>
                      <Td right bold>{g.qty}</Td>
                      <Td right />
                      <Td right bold>{fmtC(g.amount, currency)}</Td>
                    </tr>
                  </tfoot>
                }>
                {g.items.map((it, i) => (
                  <tr key={i} className="border-b border-gray-100 last:border-0">
                    <Td>{it.item_name}</Td>
                    <Td right>{it.qty_sold}</Td>
                    <Td right>{fmtC(it.qty_sold ? it.revenue / it.qty_sold : 0, currency)}</Td>
                    <Td right bold>{fmtC(it.revenue, currency)}</Td>
                  </tr>
                ))}
              </ReportTable>
            </div>
          ))}
          <div className="border-t-2 border-gray-300 pt-3 flex justify-between text-base font-extrabold text-gray-900">
            <span>Grand Total</span>
            <span>{detailQty} items · {fmtC(detailAmt, currency)}</span>
          </div>
        </div>
      )}
    </ReportShell>
  )
}
