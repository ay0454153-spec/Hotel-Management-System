import React, { useState, useEffect, useMemo } from 'react'
import { ReportShell, DateRangeBar, ReportTable, Td, fmtC, defaultRange, SortBar, useReportSort } from './ReportShell'
import { reportDoc, reportDocMulti } from '../../utils/reportDoc'
import { useSettingsStore } from '../../store/settingsStore'
import { format, parseISO } from 'date-fns'
import { BAR_EXTRA_CAT_NAMES, foldBrands, mlFromName } from '../pos/posUtils'
import { ChartCard, MixDonut, BarsChart, HBarChart, keyTotals } from './charts'

const NO_ML = Number.MAX_SAFE_INTEGER

// Category-wise Sales — groups by the DB's REAL categories (chips = the
// category registry, not the POS rail's virtual groups). Bar/Food splits on
// item_type; bar-counter extras (CIGARETTES/COLD DRINKS/BEVERAGES) are typed
// 'kitchen' in some client DBs but belong to the bar counter — same rule the
// POS rail uses.
const UNCAT = 'Uncategorised'
const catSide = (c) =>
  c === UNCAT ? 'food'
    : c?.item_type === 'bar' || BAR_EXTRA_CAT_NAMES[(c?.name || '').toUpperCase()] ? 'bar' : 'food'

const fmtDate = (v) => { try { return format(parseISO(v), 'd MMM yyyy') } catch { return v || '—' } }

const fmtMl = (ml) => ml >= 1000 ? `${(ml / 1000).toFixed(2)} L` : `${Math.round(ml)}ml`

// Brand volume in 'X btl + Y ml' fractions. Pours draining the SAME linked
// SKU accumulate across pour sizes first (30ml×5 + 60ml×4 reads '2 btl +
// 30ml' off the 180ml bottle — the register convention); sizes linked to
// DIFFERENT bottle sizes each fraction on their own bottle (500ml cans +
// 650ml bottles → '7 btl'). Sizes with no bottle basis land in the ml tail.
const volText = (b) => {
  if (!b.totalMl) return '—'
  const groups = new Map() // btlMl → ml
  let freeMl = 0
  for (const s of b.sizes) {
    if (s.ml === NO_ML) continue
    const v = s.ml * s.qty
    if (s.btlMl > 0) groups.set(s.btlMl, (groups.get(s.btlMl) || 0) + v)
    else freeMl += v
  }
  if (!groups.size) return fmtMl(b.totalMl)
  let whole = 0, rem = freeMl
  for (const [bs, v] of groups) {
    const w = Math.floor(v / bs + 1e-9)
    whole += w
    rem += Math.round(v - w * bs)
  }
  if (whole && rem) return `${whole} btl + ${rem}ml`
  if (whole) return `${whole} btl`
  return `${rem}ml`
}

// Bottle-equivalent Qty — each size's ml×qty ÷ its OWN linked bottle size
// (per-size keeps a 750-sealed + 30ml-peg brand honest; the register book
// reads bottles, not pours). Lines with no volume basis count at face
// value; brands with no volume at all keep the line count.
const fmtQ = (v) => Number.isInteger(v) ? String(v) : (Math.round(v * 100) / 100).toFixed(2)
const btlQty = (b) => {
  let eq = 0, mlQty = 0
  for (const sz of b.sizes || []) {
    if (sz.ml !== NO_ML && sz.btlMl > 0) { eq += (sz.ml * sz.qty) / sz.btlMl; mlQty += sz.qty }
  }
  return eq > 0 ? eq + (b.qty - mlQty) : b.qty
}
const btlText = (b) => {
  const v = btlQty(b)
  return v !== b.qty ? `${v.toFixed(2)} btl` : `${b.qty}`
}

// Size shown beside the brand name — only when the whole brand sold at
// ONE ml size ('Old Monk · 180ml'). Multi-size brands leave the ml rows
// to carry each size; a bottle-basis tag here just confuses the label.
const sizeTag = (b) => {
  const mls = [...new Set(b.sizes.filter(s => s.ml !== NO_ML).map(s => s.ml))]
  return mls.length === 1 ? `· ${mls[0]}ml` : ''
}

const CAT_SORTS = [
  { key: 'amount', label: 'Amount ↓' },
  { key: 'name', label: 'Name A–Z' },
]

export function CategorySalesPanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [sort, setSort] = useReportSort('category', CAT_SORTS, 'amount')
  const [mode, setMode] = useState('summary')
  const [side, setSide] = useState('all') // all | bar | food
  const [selected, setSelected] = useState(null) // null = all chips on
  const [openBrands, setOpenBrands] = useState(new Set()) // 'cat|brand' keys expanded for size rows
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
      // item_name → { cat, pegMl, btlMl } — real category + linked-bottle size
      // so Details can show volume in ml + bottle-equivalents.
      const info = new Map()
      for (const m of menuItems || []) {
        info.set(m.name, {
          cat: m.category_name || UNCAT,
          pegMl: Number(m.peg_size_ml) || null,
          btlMl: Number(m.bottle_size_ml) || null,
        })
      }
      const catList = Array.isArray(allCats) ? allCats : []
      setData({
        summary: Array.isArray(cats) ? cats : [],
        catList,
        info,
        items: Array.isArray(items) ? items : [],
      })
      setLoading(false)
    }).catch(() => { if (live) { setError(true); setLoading(false) } })
    return () => { live = false }
  }, [range])

  // Chips = real categories in registry order + 'Uncategorised' only when the
  // range actually sold unmapped rows (custom lines / renamed items).
  const pickerCats = useMemo(() => {
    if (!data) return []
    const hasUncat = data.summary.some(r => !r.category || r.category === UNCAT)
      || data.items.some(it => !(data.info.get(it.item_name)?.cat) || data.info.get(it.item_name)?.cat === UNCAT)
    const list = data.catList.map(c => ({ key: c.name, label: c.name, icon: c.icon || '', side: catSide(c) }))
    if (hasUncat) list.push({ key: UNCAT, label: UNCAT, icon: '❓', side: 'food' })
    return list.filter(c => side === 'all' || c.side === side)
  }, [data, side])

  const isSel = (name) => selected === null || selected.has(name)
  const toggle = (name) => {
    setSelected(prev => {
      const next = new Set(prev === null ? pickerCats.map(c => c.key) : prev)
      if (next.has(name)) next.delete(name); else next.add(name)
      return next
    })
  }
  const allChecked = selected === null || selected.size === pickerCats.length

  // Summary — one row per real category.
  const summaryRows = useMemo(() => {
    const byCat = new Map()
    for (const r of (data?.summary || [])) {
      const name = r.category || UNCAT
      const cat = data?.catList.find(c => c.name === name)
      if (side !== 'all' && catSide(cat || UNCAT) !== side) continue
      if (!isSel(name)) continue
      const g = byCat.get(name) || { name, icon: cat?.icon || '', qty: 0, revenue: 0 }
      g.revenue += r.revenue || 0
      byCat.set(name, g)
    }
    // Bottle-equivalent qty per category — peg ml and sealed ml each divided
    // by their linked SKU's bottle size; non-liquor rows keep the count.
    for (const g of byCat.values()) {
      let q = 0
      for (const it of data.items) {
        const itCat = it.category || data.info.get(it.item_name)?.cat || UNCAT
        if (itCat !== g.name) continue
        const bs = Number(it.bottle_size_ml) || 0
        q += bs > 0 && it.ml_sold > 0 ? it.ml_sold / bs : (it.qty_sold || 0)
      }
      g.qty = q
    }
    const list = [...byCat.values()]
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name))
    else list.sort((a, b) => (b.revenue || 0) - (a.revenue || 0))
    return list
  }, [data, selected, sort, side]) // eslint-disable-line react-hooks/exhaustive-deps

  // Details — sections per real category; brand rows alphabetical, sizes ml↑.
  const detailGroups = useMemo(() => {
    if (!data) return []
    const map = new Map()
    for (const it of data.items) {
      const name = it.category || data.info.get(it.item_name)?.cat || UNCAT
      const cat = data.catList.find(c => c.name === name)
      if (side !== 'all' && catSide(cat || UNCAT) !== side) continue
      if (!isSel(name)) continue
      const g = map.get(name) || { category: name, icon: cat?.icon || '', items: [], amount: 0 }
      g.items.push(it)
      g.amount += it.revenue || 0
      map.set(name, g)
    }
    const list = [...map.values()]
    if (sort === 'name') list.sort((a, b) => a.category.localeCompare(b.category))
    else list.sort((a, b) => b.amount - a.amount)
    list.forEach(g => {
      g.brands = foldBrands(g.items, {
        ml: r => data.info.get(r.item_name)?.pegMl || mlFromName(r.item_name),
        extra: (b, r) => {
          const s = b.sizes[b.sizes.length - 1]
          if (s) { s.btlMl = data.info.get(r.item_name)?.btlMl || null; s.name = r.item_name }
        },
      })
      g.brands.forEach(b => {
        // Merge same-ml size entries (differently-spelled names, same pour).
        const mm = new Map()
        for (const s of b.sizes) {
          const e = mm.get(s.ml) || { ml: s.ml, qty: 0, revenue: 0, name: s.name, btlMl: s.btlMl }
          e.qty += s.qty; e.revenue += s.revenue
          if (s.name && s.name.length < (e.name || '').length) e.name = s.name
          if (!e.btlMl && s.btlMl) e.btlMl = s.btlMl
          mm.set(s.ml, e)
        }
        b.sizes = [...mm.values()].sort((x, y) => x.ml - y.ml) // NO_ML sorts last
        // Dominant linked-bottle size (by qty sold) → the fraction base.
        const cnt = {}
        b.sizes.forEach(s => { if (s.btlMl && s.ml !== NO_ML) cnt[s.btlMl] = (cnt[s.btlMl] || 0) + s.qty })
        b.btlMl = Number(Object.entries(cnt).sort((x, y) => y[1] - x[1])[0]?.[0]) || null
        b.totalMl = b.sizes.reduce((x, s) => s.ml === NO_ML ? x : x + s.ml * s.qty, 0)
      })
      // Client rule: brands alphabetical; inside a brand, sizes ascend 30→90→bottle.
      g.brands.sort((a, b) => a.label.localeCompare(b.label))
      g.totalMl = g.brands.reduce((s, b) => s + b.totalMl, 0)
      g.btlQty = g.brands.reduce((s, b) => s + btlQty(b), 0)
      // Piece count — pours + bottles at face value; the export's subtotal
      // under the Qty column sums that column, like the classic report.
      g.pieceQty = g.brands.reduce((s, b) => s + b.sizes.reduce((x, sl) => x + (sl.qty || 0), 0), 0)
    })
    return list
  }, [data, selected, sort, side]) // eslint-disable-line react-hooks/exhaustive-deps

  const grandQty = summaryRows.reduce((s, r) => s + (r.qty || 0), 0)
  const grandAmt = summaryRows.reduce((s, r) => s + (r.revenue || 0), 0)
  const detailQty = detailGroups.reduce((s, g) => s + (g.btlQty || 0), 0)
  const detailAmt = detailGroups.reduce((s, g) => s + g.amount, 0)

  const isEmpty = mode === 'summary' ? summaryRows.length === 0 : detailGroups.length === 0

  // Every expandable brand key — drives 'Expand all / Collapse all'.
  const allBrandKeys = useMemo(() =>
    detailGroups.flatMap(g =>
      g.brands.filter(b => b.sizes.some(s => s.ml !== NO_ML)).map(b => `${g.category}|${b.label}`)),
    [detailGroups])
  const allOpen = allBrandKeys.length > 0 && openBrands.size >= allBrandKeys.length
  const toggleBrand = (key) => setOpenBrands(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })
  const toggleAllBrands = () => setOpenBrands(allOpen ? new Set() : new Set(allBrandKeys))

  const meta = [['From', fmtDate(range.start)], ['To', fmtDate(range.end)], ['Mode', mode === 'summary' ? 'Summary' : 'Details'], ['View', side === 'all' ? 'All' : side === 'bar' ? 'Bar' : 'Food']]
  const doc = mode === 'summary'
    ? reportDoc({
        title: 'Category-wise Sales', subtitle: 'Sales grouped by menu category',
        meta,
        head: [{ label: 'Category' }, { label: 'Qty', right: true }, { label: 'Amount', right: true }],
        rows: summaryRows.map((r) => [`${r.icon || ''} ${r.name}`.trim(), fmtQ(r.qty), fmtC(r.revenue, currency)]),
        foot: [['Grand Total', fmtQ(grandQty), fmtC(grandAmt, currency)]],
      })
    : reportDocMulti({
        title: 'Category-wise Sales — Details', subtitle: 'Item-level sales grouped by menu category',
        meta,
        tables: (() => {
          // Classic Category Wise Sale Report — plain 2-decimal numbers, no
          // currency glyphs; subtotal rows are bare (numbers under their
          // columns, no label); Grand Total sits as the final foot row.
          const dec2 = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          const tables = detailGroups.map((g) => ({
            head: [{ label: g.category }, { label: 'Qty', right: true }, { label: 'Rate', right: true }, { label: 'Amount', right: true }],
            rows: g.brands.flatMap((b) => {
              // Collapsed on screen → one brand line in print (same figures the
              // head row shows). Expanded → the classic per-size rows.
              const hasMl = b.sizes.some(s => s.ml !== NO_ML)
              if (hasMl && !openBrands.has(`${g.category}|${b.label}`)) {
                const eq = btlQty(b)
                return [[`${b.label}${sizeTag(b)}`, eq !== b.qty ? `${eq.toFixed(2)} btl` : `${b.qty}`, '', dec2(b.revenue)]]
              }
              return b.sizes.map((s) => {
                const name = s.ml !== NO_ML ? `${b.label} ${s.ml}ml` : (s.name || b.label)
                return [name, Number(s.qty || 0).toFixed(2), dec2(s.qty ? s.revenue / s.qty : 0), dec2(s.revenue)]
              })
            }),
            foot: [['', (g.pieceQty || 0).toFixed(2), '', dec2(g.amount)]],
          }))
          if (tables.length) {
            tables[tables.length - 1].foot.push([
              'Grand Total:',
              detailGroups.reduce((s, g) => s + (g.pieceQty || 0), 0).toFixed(2),
              '',
              dec2(detailAmt),
            ])
          }
          return tables
        })(),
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
      charts={(() => {
        const mix = mode === 'summary'
          ? summaryRows.map(r => ({ name: r.name, value: r.revenue }))
          : detailGroups.map(g => ({ name: g.category, value: g.amount }))
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <ChartCard title="Revenue Mix" desc="Share of sales by category">
                <MixDonut data={mix} money={currency} />
              </ChartCard>
              <ChartCard title="Revenue per Category" desc="Category totals in this range">
                <BarsChart data={mix.map(m => ({ x: m.name, y: m.value }))} money={currency} />
              </ChartCard>
            </div>
            {mode === 'details' && (
              <ChartCard title="Top Brands" desc="Highest revenue brands across selected categories">
                <HBarChart data={keyTotals(detailGroups.flatMap(g => g.brands || []), { key: b => b.label, value: b => b.revenue, top: 12 })} money={currency} />
              </ChartCard>
            )}
          </div>
        )
      })()}
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>

      {/* Side toggle — All / Bar / Food */}
      <div className="flex gap-1.5 mb-3 no-print">
        {[['all', 'All'], ['bar', 'Bar'], ['food', 'Food']].map(([k, label]) => (
          <button key={k} onClick={() => { setSide(k); setSelected(null) }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${side === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
            {label}
          </button>
        ))}
      </div>

      {/* Category picker — real categories */}
      <div className="mb-4 no-print">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setSelected(allChecked ? new Set() : null)}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${allChecked ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
            {allChecked ? '✓' : '☐'} Select All
          </button>
          {pickerCats.map(c => (
            <button key={c.key}
              onClick={() => toggle(c.key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${isSel(c.key) && !allChecked ? 'bg-amber-100 text-amber-800 border-amber-300' : isSel(c.key) ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}>
              {isSel(c.key) ? '✓' : '☐'} {c.icon} {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Mode toggle + expand-all for the size rows */}
      <div className="flex items-center gap-2 mb-4 no-print">
        {[['summary', 'Summary'], ['details', 'Details']].map(([k, label]) => (
          <button key={k} onClick={() => setMode(k)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${mode === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
            {label}
          </button>
        ))}
        {mode === 'details' && allBrandKeys.length > 0 && (
          <button onClick={toggleAllBrands}
            className="ml-auto px-3 py-1.5 rounded-lg text-xs font-bold border border-gray-200 bg-white text-gray-600 hover:border-gray-300 transition-colors">
            {allOpen ? '▴ Collapse all' : '▾ Expand all'}
          </button>
        )}
      </div>

      {mode === 'summary' ? (
        <ReportTable
          head={[{ label: 'Category' }, { label: 'Qty', right: true }, { label: 'Amount', right: true }]}
          footer={
            <tfoot>
              <tr className="border-t-2 border-gray-200">
                <Td bold>Grand Total</Td>
                <Td right bold>{fmtQ(grandQty)}</Td>
                <Td right bold>{fmtC(grandAmt, currency)}</Td>
              </tr>
            </tfoot>
          }>
          {summaryRows.map((r) => (
            <tr key={r.name} className="border-b border-gray-100 last:border-0">
              <Td>{r.icon} {r.name}</Td>
              <Td right>{fmtQ(r.qty)}</Td>
              <Td right bold>{fmtC(r.revenue, currency)}</Td>
            </tr>
          ))}
        </ReportTable>
      ) : (
        <div className="space-y-5">
          {detailGroups.map(g => (
            <div key={g.category}>
              <div className="text-xs font-bold text-gray-700 uppercase tracking-wide mb-1.5">
                {g.icon} {g.category}
                {g.totalMl > 0 && <span className="ml-2 font-normal normal-case text-gray-400">· {fmtMl(g.totalMl)} sold</span>}
              </div>
              <ReportTable
                head={[{ label: 'Brand' }, { label: 'Qty', right: true }, { label: 'Volume', right: true }, { label: 'Rate', right: true }, { label: 'Amount', right: true }]}
                footer={
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-gray-50">
                      <Td bold>{g.category} — Subtotal</Td>
                      <Td right bold>{fmtQ(g.btlQty || 0)}</Td>
                      <Td right />
                      <Td right />
                      <Td right bold>{fmtC(g.amount, currency)}</Td>
                    </tr>
                  </tfoot>
                }>
                {g.brands.flatMap((b, i) => {
                  const eq = btlQty(b)
                  const tag = sizeTag(b)
                  const brandKey = `${g.category}|${b.label}`
                  const hasMl = b.sizes.some(s => s.ml !== NO_ML)
                  const open = openBrands.has(brandKey)
                  const head = (
                    <tr key={`b${i}`}
                      onClick={hasMl ? () => toggleBrand(brandKey) : undefined}
                      className={`border-t-2 border-gray-200 bg-white ${hasMl ? 'cursor-pointer hover:bg-amber-50/50' : ''} ${open ? 'bg-amber-50/40' : ''}`}
                      title={hasMl ? 'Tap to see the size/peg rows' : undefined}>
                      <Td bold>
                        <span className="inline-flex items-center gap-1">
                          {hasMl && <span className="text-[9px] text-gray-400">{open ? '▼' : '▶'}</span>}
                          {b.label}{tag && <span className="text-xs font-semibold text-gray-400"> {tag}</span>}
                        </span>
                      </Td>
                      <Td right>
                        {eq !== b.qty
                          ? <span title={`${b.qty} pours/bottles sold`}>{eq.toFixed(2)} <span className="text-[9px] font-bold uppercase text-gray-400">btl</span></span>
                          : b.qty}
                      </Td>
                      <Td right><span className="text-sm font-semibold text-gray-700">{volText(b)}</span></Td>
                      <Td right />
                      <Td right bold>{fmtC(b.revenue, currency)}</Td>
                    </tr>
                  )
                  // Head row only until tapped — clicking a brand opens its
                  // ↳ size/peg rows (qty, volume, rate, amount each).
                  if (!hasMl || !open) return [head]
                  return [head, ...b.sizes.map((s, j) => (
                    <tr key={`b${i}s${j}`} className="border-b border-gray-100 bg-gray-50/40">
                      <Td><span className="pl-4 text-xs font-semibold text-gray-600">↳ {s.ml !== NO_ML ? `${s.ml} ml` : s.name || '—'}</span></Td>
                      <Td right><span className="text-xs font-medium text-gray-700">{s.qty}{s.btlMl && s.ml < s.btlMl ? <span className="text-[9px] font-bold uppercase text-amber-600"> pours</span> : ''}</span></Td>
                      <Td right><span className="text-xs font-medium text-gray-600">{s.ml !== NO_ML ? fmtMl(s.ml * s.qty) : '—'}</span></Td>
                      <Td right><span className="text-xs text-gray-600">{fmtC(s.qty ? s.revenue / s.qty : 0, currency)}</span></Td>
                      <Td right><span className="text-xs font-medium text-gray-700">{fmtC(s.revenue, currency)}</span></Td>
                    </tr>
                  ))]
                })}
              </ReportTable>
            </div>
          ))}
          <div className="border-t-2 border-gray-300 pt-3 flex justify-between text-base font-extrabold text-gray-900">
            <span>Grand Total</span>
            <span>{fmtQ(detailQty)} sold · {fmtC(detailAmt, currency)}</span>
          </div>
        </div>
      )}
    </ReportShell>
  )
}
