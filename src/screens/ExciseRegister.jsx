import React, { useState, useEffect, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { FileText, Printer, Download, ChevronLeft, ChevronRight, Calendar, FileSpreadsheet, Search } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { useServiceChanged } from '../hooks/useServiceChanged'

// Client register formatting — every grid cell prints 0 (brandwise/chatai PDFs).
const fmtCell = (v) => {
  const n = Number(v || 0)
  if (!Number.isFinite(n) || Math.abs(n) < 0.0005) return '0'
  const r = Math.round(n)
  if (Math.abs(n - r) < 0.001) return String(r)
  return n.toFixed(3).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1')
}
const sizeLabel = (s) => (s === 2000 ? '2 ltr' : s === 1000 ? '1 ltr' : String(s))
// Local calendar date — toISOString() is UTC and rolls back a day before 05:30 IST.
const localDateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const todayStr = () => localDateStr(new Date())
const CHATAI_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtChataiDate = (value) => {
  const d = new Date(`${value}T00:00:00`)
  if (Number.isNaN(d.getTime())) return value
  return `${d.getDate()}. ${CHATAI_MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

// Friendly section names — the words bar staff actually use, excise class in parens.
const SECTION_DISPLAY = {
  'spirits-im': 'WHISKY · RUM · VODKA · GIN — Spirits (Indian)',
  'spirits-imp': 'IMPORTED SPIRITS',
  'wine-im': 'WINE — Indian',
  'wine-imp': 'WINE — Imported',
  'fermented': 'BEER — Strong (Fermented)',
  'mild': 'BEER — Mild',
  'bitters': 'BITTERS',
  'unclassified': 'UNCLASSIFIED — excise class not set',
}
const sectionName = (sec) => SECTION_DISPLAY[sec.key] || sec.label

// Zero cells dim on screen — printed output renders real 0s via the PDF builder.
const zeroCls = (v) => (Math.abs(Number(v || 0)) < 0.0005 ? ' zc text-gray-300' : '')
const SEP = ' border-l-2 border-l-gray-300' // visual boundary between Opening/Receipt/Sale/Closing grids

// Big report picker card — the home view of this screen.
function ReportCard({ title, sub, desc, icon: Icon, onClick }) {
  return (
    <button onClick={onClick} className="bg-white border-2 border-gray-200 rounded-2xl p-4 sm:p-6 text-left hover:border-amber-400 hover:shadow-md transition-all group">
      <div className="w-12 h-12 rounded-xl bg-amber-50 flex items-center justify-center mb-4 group-hover:bg-amber-100">
        <Icon className="w-6 h-6 text-amber-600" />
      </div>
      <div className="text-lg font-bold text-gray-900">{title}</div>
      <div className="text-sm font-semibold text-amber-700">{sub}</div>
      <div className="text-xs text-gray-500 mt-2 leading-relaxed">{desc}</div>
    </button>
  )
}

export function ExciseRegister() {
  const t = useT()
  const toast = useToast()
  const { settings } = useSettingsStore()
  const location = useLocation()
  // Reports Centre excise cards deep-link here with { tab } in location.state
  const [activeTab, setActiveTab] = useState(location.state?.tab === 'flr4' ? 'monthly' : (location.state?.tab || 'home'))
  const [monthlyMode, setMonthlyMode] = useState('flr4')
  const [selectedDate, setSelectedDate] = useState(todayStr())
  // Statutory flow files the *completed* month — default to last month.
  const [selectedMonth, setSelectedMonth] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.getMonth() + 1 })
  const [selectedYear, setSelectedYear] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.getFullYear() })
  const [registerData, setRegisterData] = useState(null)
  const [search, setSearch] = useState('')
  // Category filter — 'all' or a section-group key (imfl/mml/wine/imported/beer/other).
  // Shared by the Daily Register and Chatai tabs; flows into data, print and PDF.
  const [catFilter, setCatFilter] = useState('all')
  const [monthlyData, setMonthlyData] = useState(null)
  const [litreData, setLitreData] = useState(null)
  const [chataiData, setChataiData] = useState(null)
  const [flr4Data, setFlr4Data] = useState(null)
  const [chataiFrom, setChataiFrom] = useState(() => {
    const d = new Date(); d.setDate(1); return localDateStr(d)
  })
  const [chataiTo, setChataiTo] = useState(todayStr())
  const [loading, setLoading] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [expandedBrands, setExpandedBrands] = useState({})
  const [showUnclassified, setShowUnclassified] = useState(false)
  const [scmPreview, setScmPreview] = useState(null)   // {rows, missing} for the SCM sales file
  const [scmBusy, setScmBusy] = useState(false)

  const restaurantName = settings?.restaurant_name || 'HotelBarDost Bar & Restaurant'
  const licenceNumber = settings?.excise_licence_number || ''
  const licenceType = settings?.excise_licence_type || ''
  const district = settings?.excise_district || ''
  // Licence line under each control strip — only shows details actually set.
  const licenceLine = [
    restaurantName,
    licenceNumber && `Licence ${licenceNumber}${licenceType ? ` (${licenceType})` : ''}`,
    district,
  ].filter(Boolean).join(' · ')

  const loadDailyRegister = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getDailyRegister(selectedDate, catFilter)
      if (data && data.success === false) { toast.error(data.error || 'Insufficient permission for this action'); setRegisterData(null) }
      else setRegisterData(data)
    } catch (e) {
      console.error(e)
      toast.error(e.message || 'Failed to load daily register')
    }
    setLoading(false)
  }, [selectedDate, catFilter])

  const loadMonthlyStatement = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getMonthlyStatement(selectedYear, selectedMonth)
      if (data && data.success === false) { toast.error(data.error || 'Insufficient permission for this action'); setMonthlyData(null) }
      else setMonthlyData(data)
    } catch (e) {
      console.error(e)
      toast.error(e.message || 'Failed to load monthly statement')
    }
    setLoading(false)
  }, [selectedYear, selectedMonth])

  const loadLitreStatement = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getLitreStatement(selectedYear, selectedMonth)
      if (data && data.success === false) { toast.error(data.error || 'Insufficient permission for this action'); setLitreData(null) }
      else setLitreData(data)
    } catch (e) {
      console.error(e)
      toast.error(e.message || 'Failed to load litre statement')
    }
    setLoading(false)
  }, [selectedYear, selectedMonth])

  const loadChatai = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getChatai(chataiFrom, chataiTo, catFilter)
      if (data && data.success === false) { toast.error(data.error || 'Insufficient permission for this action'); setChataiData(null) }
      else setChataiData(data)
    } catch (e) {
      console.error(e)
      toast.error(e.message || 'Failed to load chatai register')
    }
    setLoading(false)
  }, [chataiFrom, chataiTo, catFilter])

  const loadFLR4 = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getFLR4(selectedYear, selectedMonth)
      if (data && data.success === false) { toast.error(data.error || 'Insufficient permission for this action'); setFlr4Data(null) }
      else setFlr4Data(data)
    } catch (e) {
      console.error(e)
      toast.error(e.message || 'Failed to load FLR-4 return')
    }
    setLoading(false)
  }, [selectedYear, selectedMonth])

  useEffect(() => {
    if (activeTab === 'daily') loadDailyRegister()
    else if (activeTab === 'monthly') {
      if (monthlyMode === 'flr4') loadFLR4()
      else if (monthlyMode === 'litre') loadLitreStatement()
      else loadMonthlyStatement()
    }
    else if (activeTab === 'chatai') loadChatai()
  }, [activeTab, monthlyMode, loadDailyRegister, loadMonthlyStatement, loadLitreStatement, loadChatai, loadFLR4])

  // Every sale/receipt/void moves the register numbers and all of them
  // broadcast service-changed — reload the open tab on the push instead of
  // waiting for a date/tab switch.
  // Reloads the active report on the debounced push — 800ms because each
  // reload is a full excise dataset replay; the trailing edge still lands
  // after the last write in any burst.
  useServiceChanged(() => {
    if (activeTab === 'daily') loadDailyRegister()
    else if (activeTab === 'monthly') {
      if (monthlyMode === 'flr4') loadFLR4()
      else if (monthlyMode === 'litre') loadLitreStatement()
      else loadMonthlyStatement()
    }
    else if (activeTab === 'chatai') loadChatai()
  }, 800)

  const navigateDate = (days) => {
    const date = new Date(`${selectedDate}T00:00:00`)
    date.setDate(date.getDate() + days)
    setSelectedDate(localDateStr(date))
  }

  const goToToday = () => {
    setSelectedDate(todayStr())
  }

  // Chatai is filed fortnightly — 1–15 or 16–month-end. `to` caps at today.
  const setFortnight = (half) => {
    const now = new Date()
    const y = now.getFullYear(), m = now.getMonth()
    const lastDay = new Date(y, m + 1, 0).getDate()
    const today = todayStr()
    const f = (d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    setChataiFrom(f(half === 1 ? 1 : 16))
    const end = half === 1 ? f(15) : f(lastDay)
    setChataiTo(end > today ? today : end)
  }

  // Home card → report. Dates pre-picked so the report opens ready to print.
  const openReport = (tab, mode) => {
    if (tab === 'chatai') setFortnight(new Date().getDate() <= 15 ? 1 : 2)
    if (mode) setMonthlyMode(mode)
    setActiveTab(tab)
  }

  const toggleBrandExpansion = (brandId) => {
    setExpandedBrands(prev => ({
      ...prev,
      [brandId]: !prev[brandId]
    }))
  }

  // Print goes through the same document pipeline as PDF export — the OS
  // print dialog renders the formatted register (licence header, sections on
  // fresh pages), not a screenshot of the screen.
  const handlePrint = async () => {
    const jobs = {
      daily: () => registerData && ['daily', { date: selectedDate, filter: catFilter }],
      chatai: () => chataiData && ['chatai', { fromDate: chataiFrom, toDate: chataiTo, filter: catFilter }],
      monthly: () => {
        if (monthlyMode === 'flr4') return flr4Data && ['flr4', { year: selectedYear, month: selectedMonth }]
        if (monthlyMode === 'litre') return litreData && ['litre', { year: selectedYear, month: selectedMonth }]
        return monthlyData && ['monthly', { year: selectedYear, month: selectedMonth }]
      },
    }
    const job = jobs[activeTab]?.()
    if (!job) return
    setPrinting(true)
    try {
      const r = await window.api.excise.print(job[0], job[1])
      if (!r?.success) toast.error(r?.error || 'Print failed')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setPrinting(false)
    }
  }

  const exportDailyCSV = () => {
    if (!registerData) return
    const rows = [
      `Date: ${selectedDate}`,
      `Restaurant: ${restaurantName}`,
      `Licence: ${licenceNumber}`,
      '',
      'Brand,Bottle Size,Opening Stock,Purchased,Sold,Closing Stock,TP No,Remarks'
    ]
    registerData.register.forEach(row => {
      const tpNos = row.purchase_details
        .map(p => (p.tp_number || '').trim())
        .filter(Boolean)
      const tpNo = [...new Set(tpNos)].join('; ')
      const remarks = row.purchase_details.length > 0
        ? row.purchase_details.map(p => `Inv: ${p.invoice_number}`).join('; ')
        : ''
      rows.push(
        `"${row.brand_name}",${row.bottle_size_ml}ml,${fmtCell(row.opening_stock)},${fmtCell(row.purchased_today)},${fmtCell(row.sold_today)},${fmtCell(row.closing_stock)},"${tpNo}","${remarks}"`
      )
    })
    const csvContent = rows.join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `excise-register-${selectedDate}.csv`
    link.click()
  }

  // SCM portal "Multiple Sales Entry" — preview what the upload file will
  // contain (same excise-tracked sales as this register), then export xlsx.
  const openScmPreview = async () => {
    setScmBusy(true)
    try {
      const r = await window.api.excise.scmSalesPreview(selectedDate)
      if (!r?.success) { toast.error(r?.error || 'Failed to build SCM file data'); return }
      setScmPreview(r)
    } catch (e) { toast.error(e.message) }
    finally { setScmBusy(false) }
  }

  const downloadScmFile = async () => {
    setScmBusy(true)
    try {
      const r = await window.api.excise.exportScmSales(selectedDate)
      if (r?.success) {
        toast.success(`SCM file saved: ${r.rows_written} rows → ${r.path}`)
        setScmPreview(null)
      } else if (!r?.canceled) {
        toast.error(r?.error || 'Export failed')
      }
    } catch (e) { toast.error(e.message) }
    finally { setScmBusy(false) }
  }

  const exportMonthlyCSV = () => {
    if (!monthlyData) return
    const rows = [
      `Month: ${monthlyData.month_name}`,
      `Restaurant: ${restaurantName}`,
      '',
      'Brand,Bottle Size,Opening,Total Purchased,Total Sold,Closing'
    ]
    monthlyData.statement.forEach(row => {
      rows.push(
        `"${row.brand_name}",${row.bottle_size_ml}ml,${fmtCell(row.opening_stock)},${fmtCell(row.total_purchased)},${fmtCell(row.total_sold)},${fmtCell(row.closing_stock)}`
      )
    })
    const csvContent = rows.join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `excise-monthly-${selectedYear}-${String(selectedMonth).padStart(2, '0')}.csv`
    link.click()
  }

  const exportDailyPDF = async () => {
    if (!registerData) return
    const result = await window.api.excise.exportDailyPDF(selectedDate, catFilter)
    if (result?.success) {
      toast.success(`PDF exported: ${result.path}`)
    } else if (!result?.canceled) {
      toast.error(result?.error || 'Failed to export PDF')
    }
  }

  const exportMonthlyPDF = async () => {
    if (!monthlyData) return
    const result = await window.api.excise.exportMonthlyPDF(selectedYear, selectedMonth)
    if (result?.success) {
      toast.success(`PDF exported: ${result.path}`)
    } else if (!result?.canceled) {
      toast.error(result?.error || 'Failed to export PDF')
    }
  }

  const exportChataiPDF = async () => {
    if (!chataiData) return
    const result = await window.api.excise.exportChataiPDF(chataiFrom, chataiTo, catFilter)
    if (result?.success) {
      toast.success(`PDF exported: ${result.path}`)
    } else if (!result?.canceled) {
      toast.error(result?.error || 'Failed to export PDF')
    }
  }

  const exportFLR4PDF = async () => {
    if (!flr4Data) return
    const result = await window.api.excise.exportFLR4PDF(selectedYear, selectedMonth)
    if (result?.success) {
      toast.success(`PDF exported: ${result.path}`)
    } else if (!result?.canceled) {
      toast.error(result?.error || 'Failed to export PDF')
    }
  }

  const exportLitrePDF = async () => {
    if (!litreData) return
    const result = await window.api.excise.exportLitrePDF(selectedYear, selectedMonth)
    if (result?.success) {
      toast.success(`PDF exported: ${result.path}`)
    } else if (!result?.canceled) {
      toast.error(result?.error || 'Failed to export PDF')
    }
  }

  const exportPDF = () => {
    if (activeTab === 'daily') return exportDailyPDF()
    if (activeTab === 'monthly') {
      if (monthlyMode === 'flr4') return exportFLR4PDF()
      if (monthlyMode === 'litre') return exportLitrePDF()
      return exportMonthlyPDF()
    }
    if (activeTab === 'chatai') return exportChataiPDF()
  }

  // Same per-tab routing as exportPDF — the workbook holds one sheet per
  // excise section (see excise:exportXlsx).
  const exportXLSX = async () => {
    const call = async (kind, args, ready) => {
      if (!ready) return
      const result = await window.api.excise.exportXlsx(kind, ...args)
      if (result?.success) toast.success(`Excel exported: ${result.path || result.fileOut?.fileName || 'done'}`)
      else if (result && !result.canceled) toast.error(result.error || 'XLSX export failed')
    }
    if (activeTab === 'daily') return call('daily', [selectedDate, catFilter], registerData)
    if (activeTab === 'monthly') {
      if (monthlyMode === 'flr4') return call('flr4', [selectedYear, selectedMonth], flr4Data)
      if (monthlyMode === 'litre') return call('litre', [selectedYear, selectedMonth], litreData)
      return call('monthly', [selectedYear, selectedMonth], monthlyData)
    }
    if (activeTab === 'chatai') return call('chatai', [chataiFrom, chataiTo, catFilter], chataiData)
  }

  // Category chips — the populated groups the service reports (IMFL/MML first).
  // 'All' restores the full register; any other chip filters screen + print + PDF.
  const renderCatChips = (data) => {
    const opts = data?.section_options || []
    if (!opts.length) return null
    const chips = [{ key: 'all', label: t('excise.allCategories') || 'All' }, ...opts]
    return (
      <div className="flex items-center gap-2 flex-wrap mt-3 pt-3 border-t border-gray-100">
        {chips.map(c => (
          <button key={c.key} onClick={() => setCatFilter(c.key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all border-2 ${catFilter === c.key ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-400 hover:text-amber-700'}`}>
            {c.label}
          </button>
        ))}
      </div>
    )
  }

  // Data-quality warnings surfaced by the excise dataset (never silently fixed)
  const renderWarnings = (w) => {
    if (!w) return null
    const un = w.unclassified || []
    const notes = []
    if (w.adjustments > 0) notes.push(`${w.adjustments} stock adjustment(s) in ledger — adjustments are not counted as receipts or sales`)
    if (w.other_outs > 0) notes.push(`${w.other_outs} manual stock-out(s) — not counted as sales`)
    if ((w.size_mismatches || []).length > 0) notes.push(`${w.size_mismatches.length} item(s) with a bottle size not on the register grid — shown under the nearest size column`)
    if ((w.unmapped_sizes || []).length > 0) notes.push(`${w.unmapped_sizes.length} item(s) don't fit the FLR-4 size grid — excluded from that return`)
    if (un.length === 0 && notes.length === 0) return null
    // Group unclassified items by their inventory category for a scannable list
    const groups = {}
    un.forEach(i => { const c = i.category || 'Uncategorized'; (groups[c] = groups[c] || []).push(i.name) })
    const sortedGroups = Object.entries(groups).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
        <div className="font-bold">{t('excise.dataQualityNotes')}</div>
        {un.length > 0 && (
          <div className="mt-1">
            <button onClick={() => setShowUnclassified(v => !v)} className="font-semibold text-amber-700 hover:text-amber-900">
              {un.length} liquor item(s) missing Excise Class — {t('excise.unclassifiedNote')}&nbsp;
              <span className="underline underline-offset-2">{showUnclassified ? t('excise.hideList') : t('excise.showList')}</span>
            </button>
            {showUnclassified && (
              <div className="mt-2 max-h-56 overflow-y-auto space-y-2.5 pr-1">
                {sortedGroups.map(([cat, names]) => (
                  <div key={cat}>
                    <div className="text-[11px] font-bold uppercase tracking-wide text-amber-700">{cat} · {names.length}</div>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {[...names].sort().map(n => (
                        <span key={n} className="px-1.5 py-0.5 bg-white border border-amber-200 rounded text-[11px] text-amber-900">{n}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {notes.map((msg, i) => <div key={i} className="mt-1">• {msg}</div>)}
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title="Excise Register" subtitle={t('excise.subtitle')} />

      {/* Report toolbar — Back + bilingual title + actions (only inside a report) */}
      {activeTab !== 'home' && (() => {
        const titles = {
          daily: { title: t('excise.dailyTitle'), sub: t('excise.dailySub') },
          chatai: { title: t('excise.chataiTitle'), sub: t('excise.chataiSub') },
          flr4: { title: t('excise.flr4Title'), sub: t('excise.flr4Sub') },
          monthwise: { title: t('excise.monthwiseTitle'), sub: t('excise.monthwiseSub') },
          litre: { title: t('excise.litreTitle'), sub: t('excise.litreSub') },
        }
        const title = activeTab === 'monthly' ? titles[monthlyMode] : titles[activeTab]
        // FLR-4 is a fixed matrix with no brand rows — search has nothing to filter.
        const showSearch = activeTab === 'daily' || (activeTab === 'monthly' && monthlyMode !== 'flr4')
        // Export/print need the report data — disable until loaded.
        const hasData = activeTab === 'daily' ? !!registerData
          : activeTab === 'chatai' ? !!chataiData
          : monthlyMode === 'flr4' ? !!flr4Data
          : monthlyMode === 'litre' ? !!litreData
          : !!monthlyData
        return (
          <div className="px-3 sm:px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-3 no-print flex-wrap">
            <button onClick={() => setActiveTab('home')} className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-bold text-gray-600 bg-white border-2 border-gray-200 hover:border-amber-400 hover:text-amber-700 transition-all">
              <ChevronLeft className="w-4 h-4" /> {t('excise.back')}
            </button>
            <div>
              <div className="text-sm font-bold text-gray-900">{title.title}</div>
              <div className="text-[11px] text-gray-500">{title.sub}</div>
            </div>
            <div className="ml-auto flex items-center gap-2 flex-wrap">
              {showSearch && (
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                  <input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder={t('excise.searchBrand')}
                    className="pl-8 pr-3 py-2 text-xs font-semibold border-2 border-gray-200 rounded-lg focus:outline-none focus:border-amber-400 w-40"
                  />
                </div>
              )}
              <Button variant="secondary" size="sm" icon={FileText} onClick={exportPDF} disabled={!hasData}>PDF</Button>
              <Button variant="secondary" size="sm" icon={FileSpreadsheet} onClick={exportXLSX} disabled={!hasData}>XLSX</Button>
              {(activeTab === 'daily' || (activeTab === 'monthly' && monthlyMode === 'monthwise')) && (
                <Button variant="secondary" size="sm" icon={FileSpreadsheet} onClick={activeTab === 'daily' ? exportDailyCSV : exportMonthlyCSV} disabled={!hasData}>CSV</Button>
              )}
              {activeTab === 'daily' && (
                <Button variant="secondary" size="sm" icon={Download} loading={scmBusy} onClick={openScmPreview} disabled={!hasData}>SCM File</Button>
              )}
              <Button size="sm" icon={Printer} loading={printing} onClick={handlePrint} disabled={!hasData}>{t('excise.print')}</Button>
            </div>
          </div>
        )
      })()}

      <div className="flex-1 overflow-y-auto p-3 sm:p-6">
        {activeTab === 'home' ? (
          <div className="max-w-4xl mx-auto space-y-6 py-4">
            <div className="text-center">
              <div className="text-xl font-bold text-gray-900">{t('excise.homeTitle')}</div>
              <div className="text-sm text-gray-500 mt-1">{t('excise.homeSub')}</div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <ReportCard title={t('excise.dailyTitle')} sub={t('excise.dailySub')} icon={Calendar}
                desc={t('excise.dailyDesc')}
                onClick={() => openReport('daily')} />
              <ReportCard title={t('excise.chataiTitle')} sub={t('excise.chataiSub')} icon={FileText}
                desc={t('excise.chataiDesc')}
                onClick={() => openReport('chatai')} />
              <ReportCard title={t('excise.flr4Title')} sub={t('excise.flr4Sub')} icon={FileSpreadsheet}
                desc={t('excise.flr4Desc')}
                onClick={() => openReport('monthly', 'flr4')} />
            </div>
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">{t('excise.moreReports')}</div>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => openReport('monthly', 'monthwise')} className="px-4 py-2 rounded-lg text-xs font-bold text-gray-600 border-2 border-gray-200 hover:border-amber-400 hover:text-amber-700 transition-all">{t('excise.monthwiseTitle')}</button>
                <button onClick={() => openReport('monthly', 'litre')} className="px-4 py-2 rounded-lg text-xs font-bold text-gray-600 border-2 border-gray-200 hover:border-amber-400 hover:text-amber-700 transition-all">{t('excise.litreTitle')}</button>
              </div>
            </div>
            <div className="text-center text-[11px] text-gray-400">{licenceLine}</div>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
          </div>
        ) : activeTab === 'daily' ? (
          <div className="space-y-6">
            {/* Slim control strip — date nav + today's answer at a glance */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex items-center gap-3 flex-wrap">
                <button onClick={() => navigateDate(-1)} className="p-2 rounded-lg border-2 border-gray-200 bg-white hover:border-amber-400 hover:text-amber-700 transition-all">
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-gray-400" />
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={e => setSelectedDate(e.target.value)}
                    max={todayStr()}
                    className="px-3 py-2 border-2 border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-amber-400"
                  />
                  <button onClick={goToToday} className="px-4 py-2 bg-amber-500 text-white rounded-lg text-sm font-bold shadow-sm hover:bg-amber-600 transition-all">
                    {t('excise.today')}
                  </button>
                </div>
                <button onClick={() => navigateDate(1)} className="p-2 rounded-lg border-2 border-gray-200 bg-white hover:border-amber-400 hover:text-amber-700 transition-all">
                  <ChevronRight className="w-5 h-5" />
                </button>
                {registerData && (
                  <div className="ml-auto flex items-center gap-5 text-sm flex-wrap">
                    <div><span className="text-gray-500">{t('excise.sold')} </span><span className="font-bold text-gray-900">{Math.round(registerData.register.reduce((s, r) => s + r.sold_today, 0))} btl</span></div>
                    <div><span className="text-gray-500">{t('excise.stockIn')} </span><span className="font-bold text-gray-900">{fmtCell(registerData.register.reduce((s, r) => s + r.purchased_today, 0))} btl</span></div>
                    <div><span className="text-gray-500">{t('excise.closing')} </span><span className="font-bold text-gray-900">{fmtCell(registerData.register.reduce((s, r) => s + r.closing_stock, 0))} btl</span></div>
                    {registerData.register.some(r => r.pending_fraction > 0.0005) && (
                      <div title="Brands with an open bottle in progress — counts as sold when it reaches 100%">
                        <span className="text-amber-600">Open </span>
                        <span className="font-bold text-amber-700">{registerData.register.filter(r => r.pending_fraction > 0.0005).length} btl</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {renderCatChips(registerData)}
              <div className="mt-2 text-[11px] text-gray-400">{licenceLine}</div>
            </div>

            {renderWarnings(registerData?.warnings)}

            {/* FL-3A client format — per-section 4×size-grid matrix */}
            {registerData && (registerData.sections || []).map(sec => {
              const rows = registerData.register.filter(r => r.section_key === sec.key
                && (!search.trim() || (r.brand_name || '').toLowerCase().includes(search.trim().toLowerCase())))
              if (rows.length === 0) return null
              const grid = sec.grid
              const tot = { opening: {}, receipts: {}, sales: {}, closing: {} }
              grid.forEach(s => { tot.opening[s] = 0; tot.receipts[s] = 0; tot.sales[s] = 0; tot.closing[s] = 0 })
              rows.forEach(r => grid.forEach(s => {
                tot.opening[s] += r.buckets.opening[s] || 0
                tot.receipts[s] += r.buckets.receipts[s] || 0
                tot.sales[s] += r.buckets.sales[s] || 0
                tot.closing[s] += r.buckets.closing[s] || 0
              }))
              const span = 2 + grid.length * 4
              const thCls = 'px-1 py-1.5 text-[11px] font-bold text-gray-600 border border-gray-200 text-center'
              const tdCls = 'px-1 py-1 text-[11px] font-mono text-gray-800 border border-gray-100 text-right'
              return (
                <div key={sec.key} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-amber-50 border-b border-amber-100 text-xs font-bold text-amber-800 tracking-wide">
                    FL -3A REPORT OF:&nbsp;&nbsp;{sectionName(sec)}
                  </div>
                  <div className="overflow-auto max-h-[7]">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-gray-50">
                          <th rowSpan={2} className={`${thCls} text-left min-w-[140px] sticky left-0 top-0 z-40 bg-gray-50`}>Name</th>
                          <th rowSpan={2} className={`${thCls} min-w-[52px] sticky top-0 z-30`}>T.P.No.</th>
                          <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Opening Stock</th>
                          <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Receipt Stock</th>
                          <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Sale Stock</th>
                          <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Closing Stock</th>
                        </tr>
                        <tr className="bg-gray-50">
                          {[0, 1, 2, 3].map(g => grid.map((s, i) => <th key={`${g}-${s}`} className={thCls + ' sticky top-[27px] z-30' + (i === 0 ? SEP : '')}>{sizeLabel(s)}</th>))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(row => {
                          // The item's own size column — where its stock lives.
                          const sizeCol = grid.find(s => (row.buckets.opening[s] || 0) > 0
                            || (row.buckets.receipts[s] || 0) > 0 || (row.buckets.sales[s] || 0) > 0
                            || (row.buckets.closing[s] || 0) > 0)
                          return (
                          <React.Fragment key={row.brand_id}>
                            <tr className={row.closing_stock < 0 ? 'bg-red-50' : ''}>
                              <td className={`${tdCls} text-left font-sans font-medium sticky left-0 z-10 ${row.closing_stock < 0 ? 'bg-red-50' : 'bg-white'}`}>
                                {row.brand_name}
                                {row.pending_fraction > 0.0005 && (
                                  <span className="ml-2 inline-flex items-center gap-1 align-middle no-print" title={`Open bottle — ${(row.pending_fraction * 100).toFixed(0)}% poured; counts as sold when it reaches 100%`}>
                                    <span className="w-8 h-1.5 bg-gray-200 rounded-full overflow-hidden inline-block">
                                      <span className="block h-full bg-amber-500" style={{ width: `${Math.min(100, row.pending_fraction * 100)}%` }} />
                                    </span>
                                    <span className="text-[10px] font-bold text-amber-600">{(row.pending_fraction * 100).toFixed(0)}%</span>
                                  </span>
                                )}
                              </td>
                              <td className={`${tdCls} text-center font-sans text-[11px]`}>
                                {[...new Set(row.purchase_details.map(p => (p.tp_number || '').trim()).filter(Boolean))].join(' / ') || '---'}
                              </td>
                              {grid.map((s, i) => <td key={`o${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(row.buckets.opening[s])}>{fmtCell(row.buckets.opening[s])}</td>)}
                              {grid.map((s, i) => <td key={`r${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(row.buckets.receipts[s])}>{fmtCell(row.buckets.receipts[s])}</td>)}
                              {grid.map((s, i) => (
                                <td key={`s${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(row.buckets.sales[s])}>
                                  {fmtCell(row.buckets.sales[s])}
                                  {s === sizeCol && row.pending_fraction > 0.0005 && (
                                    <div className="text-[10px] leading-tight text-amber-600 font-sans font-bold no-print" title="Poured but bottle not finished — counts when it reaches 100%">
                                      +{fmtCell(row.pending_fraction)} open
                                    </div>
                                  )}
                                </td>
                              ))}
                              {grid.map((s, i) => (
                                <td key={`c${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(row.buckets.closing[s])}>
                                  {fmtCell(row.buckets.closing[s])}
                                  {s === sizeCol && row.pending_fraction > 0.0005 && (
                                    <div className="text-[10px] leading-tight text-gray-400 font-sans no-print" title="Physical bottles + open bottle counted as 1">
                                      {fmtCell(row.closing_stock - row.pending_fraction)}+{fmtCell(row.pending_fraction)}
                                    </div>
                                  )}
                                </td>
                              ))}
                            </tr>
                            {row.closing_stock < 0 && (
                              <tr className="bg-red-50"><td colSpan={span} className="px-3 py-1 text-[11px] font-bold text-red-700">⚠️ {t('excise.varianceWarning')}</td></tr>
                            )}
                            {row.sales_breakdown.length > 0 && (
                              <tr className="no-print">
                                <td colSpan={span} className="px-3 py-1.5 border border-gray-100">
                                  <button onClick={() => toggleBrandExpansion(row.brand_id)} className="text-[11px] text-amber-600 hover:text-amber-700 font-semibold">
                                    {expandedBrands[row.brand_id] ? t('excise.hideBreakdown') : t('excise.showBreakdown')}
                                  </button>
                                  {expandedBrands[row.brand_id] && (
                                    <span className="ml-3 text-[11px] text-gray-600">
                                      {row.sales_breakdown.map((b, i) => (
                                        <span key={i} className="mr-3">{b.peg_size_ml}ml × {b.total_pegs} pegs = {(b.total_ml / row.bottle_size_ml).toFixed(3)} bottles</span>
                                      ))}
                                      {row.pending_fraction > 0.0005 && (
                                        <span className="mr-3 text-amber-700 font-semibold">
                                          · open bottle {(row.pending_fraction * 100).toFixed(0)}% poured — {Math.round((1 - row.pending_fraction) * row.bottle_size_ml)}ml left
                                        </span>
                                      )}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                          )
                        })}
                        <tr className="bg-gray-100 font-bold">
                          <td className={`${tdCls} text-left font-sans sticky left-0 z-10 bg-gray-100`}>Total:-&nbsp;&nbsp;{sec.label}</td>
                          <td className={tdCls}></td>
                          {grid.map((s, i) => <td key={`to${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(tot.opening[s])}>{fmtCell(tot.opening[s])}</td>)}
                          {grid.map((s, i) => <td key={`tr${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(tot.receipts[s])}>{fmtCell(tot.receipts[s])}</td>)}
                          {grid.map((s, i) => <td key={`ts${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(tot.sales[s])}>{fmtCell(tot.sales[s])}</td>)}
                          {grid.map((s, i) => <td key={`tc${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(tot.closing[s])}>{fmtCell(tot.closing[s])}</td>)}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )
            })}

            {/* Empty state — quiet day or search filtered everything out */}
            {registerData && !(registerData.register || []).some(r => !search.trim() || (r.brand_name || '').toLowerCase().includes(search.trim().toLowerCase())) && (
              <div className="bg-white border border-gray-200 rounded-xl p-6 text-center text-sm text-gray-400">
                {(registerData.register || []).length === 0 ? t('excise.noMovement') : t('excise.noBrandMatch')}
              </div>
            )}
          </div>
        ) : activeTab === 'monthly' ? (
          <div className="space-y-6">
            {/* Slim control strip — month/year + report switcher */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-gray-500">{t('excise.month')}</label>
                  <select
                    value={selectedMonth}
                    onChange={e => setSelectedMonth(parseInt(e.target.value))}
                    className="px-3 py-2 border-2 border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-amber-400"
                  >
                    {[1,2,3,4,5,6,7,8,9,10,11,12].map(m => (
                      <option key={m} value={m}>{new Date(2024, m-1, 1).toLocaleString('en-IN', { month: 'long' })}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-gray-500">{t('excise.year')}</label>
                  <input
                    type="number"
                    key={selectedYear}
                    defaultValue={selectedYear}
                    onBlur={e => { const y = parseInt(e.target.value); if (!Number.isNaN(y) && y !== selectedYear) setSelectedYear(y) }}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                    min="2020"
                    max="2030"
                    className="px-3 py-2 border-2 border-gray-200 rounded-lg text-sm font-semibold w-24 focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div className="ml-auto flex items-center gap-1 bg-gray-100 rounded-xl p-1 border border-gray-200">
                  {[['flr4', 'FLR-4'], ['monthwise', 'Month-wise'], ['litre', 'Litre-wise']].map(([mode, label]) => (
                    <button
                      key={mode}
                      onClick={() => setMonthlyMode(mode)}
                      className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${monthlyMode === mode ? 'bg-amber-500 text-white shadow-sm' : 'text-gray-500 hover:text-gray-800 hover:bg-white'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-2 text-[11px] text-gray-400">{licenceLine}</div>
            </div>

            {renderWarnings(monthlyMode === 'flr4' ? flr4Data?.warnings : monthlyMode === 'litre' ? litreData?.warnings : monthlyData?.warnings)}

            {/* Month-wise table — grouped by excise classification */}
            {monthlyMode === 'monthwise' && monthlyData && (
              <div className="bg-white border border-gray-200 rounded-xl overflow-auto max-h-[7]">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Brand</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Bottle Size</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Opening Stock</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Total Purchased</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Total Sold</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Closing Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const rows = monthlyData.statement.filter(row => !search.trim() || (row.brand_name||'').toLowerCase().includes(search.trim().toLowerCase()))
                      let lastSection = null
                      return (<>
                        {rows.map((row) => (
                          <React.Fragment key={row.brand_id}>
                            {row.section_label !== lastSection && (lastSection = row.section_label) && (
                              <tr className="bg-amber-50">
                                <td colSpan={6} className="px-4 py-2 text-xs font-bold text-amber-800 uppercase tracking-wider">{row.section_label}</td>
                              </tr>
                            )}
                            <tr className={row.closing_stock < 0 ? 'bg-red-50' : ''}>
                              <td className="px-4 py-3 text-sm font-medium text-gray-900">{row.brand_name}</td>
                              <td className="px-4 py-3 text-sm text-gray-600">{row.bottle_size_ml}ml</td>
                              <td className="px-4 py-3 text-sm text-right font-mono">{row.opening_stock.toFixed(3)}</td>
                              <td className="px-4 py-3 text-sm text-right font-mono">{row.total_purchased.toFixed(3)}</td>
                              <td className="px-4 py-3 text-sm text-right font-mono">{row.total_sold.toFixed(3)}</td>
                              <td className="px-4 py-3 text-sm text-right font-mono font-bold">{Math.max(0, row.closing_stock).toFixed(3)}{row.closing_stock < 0 && (
                                <span className="block text-[11px] font-bold text-red-600 mt-0.5">⚠️ Variance</span>
                              )}</td>
                            </tr>
                          </React.Fragment>
                        ))}
                        <tr className="bg-gray-100 font-bold">
                          <td colSpan={2} className="px-4 py-3 text-sm text-gray-900">Grand Total</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{rows.reduce((sum, r) => sum + r.opening_stock, 0).toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{rows.reduce((sum, r) => sum + r.total_purchased, 0).toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{rows.reduce((sum, r) => sum + r.total_sold, 0).toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{rows.reduce((sum, r) => sum + r.closing_stock, 0).toFixed(3)}</td>
                        </tr>
                      </>)
                    })()}
                  </tbody>
                </table>
                <div className="px-4 py-3 text-xs text-gray-400 italic border-t border-gray-100">
                  Month: {monthlyData.month_name} — grouped by excise classification
                </div>
              </div>
            )}

            {/* Litre-wise — supplementary management report */}
            {monthlyMode === 'litre' && litreData && (
              <div className="space-y-4">
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800 font-semibold">
                  {t('excise.litreNote')}
                </div>
                {litreData.sections.length === 0 ? (
                  <div className="bg-white border border-gray-200 rounded-xl p-6 text-center text-sm text-gray-400">{t('excise.noLiquorItems')}</div>
                ) : litreData.sections.map(sec => (
                  <div key={sec.key} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2 bg-amber-50 text-xs font-bold text-amber-800 uppercase tracking-wider">{sec.label}</div>
                    <div className="overflow-auto max-h-[7]">
                    <table className="w-full">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-4 py-2 text-left text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Brand</th>
                          <th className="px-4 py-2 text-left text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Size</th>
                          <th className="px-4 py-2 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Opening (L)</th>
                          <th className="px-4 py-2 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Receipts (L)</th>
                          <th className="px-4 py-2 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Sales (L)</th>
                          <th className="px-4 py-2 text-right text-xs font-bold text-gray-600 uppercase sticky top-0 bg-gray-50 z-10">Closing (L)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sec.rows.filter(r => !search.trim() || (r.brand_name||'').toLowerCase().includes(search.trim().toLowerCase())).map(r => (
                          <tr key={r.brand_id}>
                            <td className="px-4 py-2 text-sm font-medium text-gray-900">{r.brand_name}</td>
                            <td className="px-4 py-2 text-sm text-gray-600">{r.bottle_size_ml}ml</td>
                            <td className="px-4 py-2 text-sm text-right font-mono">{r.opening_litres.toFixed(3)}</td>
                            <td className="px-4 py-2 text-sm text-right font-mono">{r.receipt_litres.toFixed(3)}</td>
                            <td className="px-4 py-2 text-sm text-right font-mono">{r.sale_litres.toFixed(3)}</td>
                            <td className="px-4 py-2 text-sm text-right font-mono font-bold">{r.closing_litres.toFixed(3)}</td>
                          </tr>
                        ))}
                        <tr className="bg-gray-100 font-bold">
                          <td colSpan={2} className="px-4 py-2 text-sm">Total</td>
                          <td className="px-4 py-2 text-sm text-right font-mono">{sec.totals.opening_litres.toFixed(3)}</td>
                          <td className="px-4 py-2 text-sm text-right font-mono">{sec.totals.receipt_litres.toFixed(3)}</td>
                          <td className="px-4 py-2 text-sm text-right font-mono">{sec.totals.sale_litres.toFixed(3)}</td>
                          <td className="px-4 py-2 text-sm text-right font-mono font-bold">{sec.totals.closing_litres.toFixed(3)}</td>
                        </tr>
                      </tbody>
                    </table>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* FLR-4 — monthly return matrix (client document layout) */}
            {monthlyMode === 'flr4' && flr4Data && (() => {
              const cols = flr4Data.columns
              const parents = []
              cols.forEach(c => {
                let p = parents.find(x => x.label === c.parent)
                if (!p) { p = { label: c.parent, span: 0, subs: [] }; parents.push(p) }
                p.span++
                let s = p.subs.find(x => x.label === c.sub)
                if (!s) { s = { label: c.sub, span: 0, sizes: [] }; p.subs.push(s) }
                s.span++
                if (c.size) s.sizes.push(c.size)
              })
              const thCls = 'px-1 py-1.5 text-[11px] font-bold text-gray-600 border border-gray-200 text-center'
              const tdCls = 'px-1 py-1.5 text-[11px] font-mono text-gray-800 border border-gray-100 text-right'
              return (
                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-gray-100">
                    <div className="text-sm font-bold text-gray-900">Form F.L.R. 4 (See Rule 15[II]) — {flr4Data.month_name}</div>
                    <div className="text-[11px] text-gray-500">Monthly Return of Transactions of Foreign Liquor effected by Vendors, Hotels, Club Licensee</div>
                  </div>
                  <div className="overflow-auto max-h-[7]">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-gray-50">
                          <th rowSpan={4} className={`${thCls} text-left min-w-[180px] sticky left-0 top-0 z-40 bg-gray-50`}>Particulars</th>
                          {parents.map(p => p.subs.length === 1 && !p.subs[0].label && p.subs[0].sizes.length === 0
                            ? <th key={p.label} rowSpan={4} className={thCls + ' sticky top-0 z-30'}>{p.label}</th>
                            : <th key={p.label} colSpan={p.span} className={thCls + ' sticky top-0 z-30'}>{p.label}</th>)}
                        </tr>
                        <tr className="bg-gray-50">
                          {parents.flatMap(p => p.subs.map((s, i) => {
                            if (s.sizes.length === 0) return null
                            return s.label
                              ? <th key={`${p.label}${i}`} colSpan={s.span} className={thCls + ' sticky top-[27px] z-30'}>{s.label}</th>
                              : <th key={`${p.label}${i}`} colSpan={s.span} rowSpan={2} className={thCls + ' sticky top-[27px] z-30'}>No.of Bottles</th>
                          }))}
                        </tr>
                        <tr className="bg-gray-50">
                          {parents.flatMap(p => p.subs.map((s, i) => s.label
                            ? <th key={`${p.label}${i}`} colSpan={s.span} className={thCls + ' sticky top-[54px] z-30'}>No.of Bottles</th>
                            : null))}
                        </tr>
                        <tr className="bg-gray-50">
                          {parents.flatMap(p => p.subs.flatMap(s => s.sizes.map(z => <th key={`${p.label}${z}`} className={thCls + ' sticky top-[81px] z-30'}>{z} ml.</th>)))}
                        </tr>
                      </thead>
                      <tbody>
                        {flr4Data.rows.map(r => (
                          <tr key={r.key} className={r.key === 'closing' ? 'bg-gray-100 font-bold' : ''}>
                            <td className={`${tdCls} text-left font-sans font-medium sticky left-0 z-10 ${r.key === 'closing' ? 'bg-gray-100' : 'bg-white'}`}>{r.label}</td>
                            {cols.map(c => (
                              <td key={c.key} className={tdCls + (r.showZero ? zeroCls(r.values?.[c.key]) : '')}>
                                {r.values ? (r.showZero ? fmtCell(r.values[c.key]) : (fmtCell(r.values[c.key]) === '0' ? '' : fmtCell(r.values[c.key]))) : ''}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 py-3 text-[11px] text-gray-500 border-t border-gray-100">
                    * Applicable to sale of Spirits, Wines and Fermented Liquors only&nbsp;&nbsp;·&nbsp;&nbsp;# Applicable to Sale of Mild Liquors Only
                  </div>
                </div>
              )
            })()}
          </div>
        ) : activeTab === 'chatai' ? (
          <div className="space-y-6">
            {/* FL-3 [Rule 15(1)] — fortnight presets first, manual dates secondary */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1 bg-gray-100 rounded-xl p-1 border border-gray-200">
                  <button onClick={() => setFortnight(1)} className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${chataiFrom.endsWith('-01') ? 'bg-amber-500 text-white shadow-sm' : 'text-gray-500 hover:text-gray-800 hover:bg-white'}`}>{t('excise.firstHalf')}</button>
                  <button onClick={() => setFortnight(2)} className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${chataiFrom.endsWith('-16') ? 'bg-amber-500 text-white shadow-sm' : 'text-gray-500 hover:text-gray-800 hover:bg-white'}`}>{t('excise.secondHalf')}</button>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-gray-500">{t('excise.from')}</label>
                  <input type="date" value={chataiFrom} onChange={e => setChataiFrom(e.target.value)} className="px-3 py-2 border-2 border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-amber-400" />
                  <label className="text-xs font-bold text-gray-500">{t('excise.to')}</label>
                  <input type="date" value={chataiTo} onChange={e => setChataiTo(e.target.value)} max={todayStr()} className="px-3 py-2 border-2 border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-amber-400" />
                </div>
              </div>
              {renderCatChips(chataiData)}
              <div className="mt-2 text-[11px] text-gray-400">{licenceLine}</div>
            </div>
            {renderWarnings(chataiData?.warnings)}
            {chataiData && (
              chataiData.sections.length === 0 ? (
                <div className="bg-white border border-gray-200 rounded-xl p-6 text-center text-sm text-gray-400">{t('excise.noLiquorItems')}</div>
              ) : chataiData.sections.map(sec => {
                const grid = sec.sizes
                const thCls = 'px-1 py-1.5 text-[11px] font-bold text-gray-600 border border-gray-200 text-center'
                const tdCls = 'px-1 py-1 text-[11px] font-mono text-gray-800 border border-gray-100 text-right'
                return (
                  <div key={sec.key} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2 bg-amber-50 border-b border-amber-100 text-xs font-bold text-amber-800 tracking-wide">
                      FL -3&nbsp;&nbsp;[ See Rule 15[1]] REPORT&nbsp;&nbsp;&nbsp;{sectionName(sec)}
                    </div>
                    <div className="overflow-auto max-h-[7]">
                      <table className="w-full border-collapse">
                        <thead>
                          <tr className="bg-gray-50">
                            <th rowSpan={2} className={`${thCls} text-left min-w-[90px] sticky left-0 top-0 z-40 bg-gray-50`}>Date</th>
                            <th rowSpan={2} className={`${thCls} min-w-[52px] sticky top-0 z-30`}>T.P.No.</th>
                            <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Opening Stock</th>
                            <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Receipt Stock</th>
                            <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Sale Stock</th>
                            <th colSpan={grid.length} className={thCls + ' sticky top-0 z-30' + SEP}>Closing Stock</th>
                          </tr>
                          <tr className="bg-gray-50">
                            {[0, 1, 2, 3].map(g => grid.map((s, i) => <th key={`${g}-${s}`} className={thCls + ' sticky top-[27px] z-30' + (i === 0 ? SEP : '')}>{sizeLabel(s)}</th>))}
                          </tr>
                        </thead>
                        <tbody>
                          {sec.days.map(d => (
                            <React.Fragment key={d.date}>
                              <tr>
                                <td className={`${tdCls} text-left font-sans font-medium sticky left-0 z-10 bg-white`}>{fmtChataiDate(d.date)}</td>
                                <td className={`${tdCls} text-center font-sans text-[11px]`}>{d.tp || '—'}</td>
                                {grid.map((s, i) => <td key={`o${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(d.opening[s])}>{fmtCell(d.opening[s])}</td>)}
                                {grid.map((s, i) => <td key={`r${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(d.receipts[s])}>{fmtCell(d.receipts[s])}</td>)}
                                {grid.map((s, i) => <td key={`s${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(d.sales[s])}>{fmtCell(d.sales[s])}</td>)}
                                {grid.map((s, i) => <td key={`c${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(d.closing[s])}>{fmtCell(d.closing[s])}</td>)}
                              </tr>
                              <tr>
                                <td className={`${tdCls} text-left font-sans text-[11px] text-gray-500 sticky left-0 z-10 bg-white`}>Bulk Litres</td>
                                <td className={tdCls}></td>
                                {grid.map((s, i) => <td key={`bo${s}`} className={tdCls + (i === 0 ? SEP : '')}></td>)}
                                {grid.map((s, i) => <td key={`br${s}`} className={tdCls + (i === 0 ? SEP : '')}></td>)}
                                {grid.map((s, i) => <td key={`bs${s}`} className={tdCls + (i === 0 ? SEP : '')}></td>)}
                                {grid.map((s, i) => <td key={`bc${s}`} className={tdCls + (i === 0 ? SEP : '')}></td>)}
                              </tr>
                            </React.Fragment>
                          ))}
                          <tr className="bg-gray-100 font-bold">
                            <td className={`${tdCls} text-left font-sans sticky left-0 z-10 bg-gray-100`}>Total:-</td>
                            <td className={tdCls}></td>
                            {grid.map((s, i) => <td key={`to${s}`} className={tdCls + (i === 0 ? SEP : '')}></td>)}
                            {grid.map((s, i) => <td key={`tr${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(sec.total_receipts[s])}>{fmtCell(sec.total_receipts[s])}</td>)}
                            {grid.map((s, i) => <td key={`ts${s}`} className={tdCls + (i === 0 ? SEP : '') + zeroCls(sec.total_sales[s])}>{fmtCell(sec.total_sales[s])}</td>)}
                            {grid.map((s, i) => <td key={`tc${s}`} className={tdCls + (i === 0 ? SEP : '')}></td>)}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        ) : null}
      </div>

      {/* SCM Multiple Sales Entry preview — exactly what the xlsx will contain */}
      <Modal isOpen={!!scmPreview} onClose={() => setScmPreview(null)} title={`SCM Sales File — ${selectedDate}`} size="3xl"
        footer={(
          <div className="flex items-center justify-between w-full">
            <div className="text-xs text-gray-500">
              {scmPreview?.rows?.length || 0} coded rows will be written
              {scmPreview?.missing?.length ? ` · ${scmPreview.missing.length} items skipped (no SCM code)` : ''}
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setScmPreview(null)}>Cancel</Button>
              <Button size="sm" icon={Download} loading={scmBusy} onClick={downloadScmFile} disabled={!scmPreview?.rows?.length}>Download xlsx</Button>
            </div>
          </div>
        )}>
        {scmPreview && (
          <div className="space-y-4">
            <p className="text-xs text-gray-500">Upload this file in the SCM portal → Transaction Entry → Multiple Sales Entry. Quantities are bottles (pegs converted), matching today's FL-3A sales column.</p>
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500 uppercase tracking-wide">
                  <tr>
                    <th className="px-3 py-2 text-left">Local Item Code</th>
                    <th className="px-3 py-2 text-left">Brand Name</th>
                    <th className="px-3 py-2 text-left">Size</th>
                    <th className="px-3 py-2 text-right">Qty (Bottles)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {scmPreview.rows.map(r => (
                    <tr key={r.code}>
                      <td className="px-3 py-2 font-mono">{r.code}</td>
                      <td className="px-3 py-2">{r.brand}{!r.label_verbatim && <span className="ml-1 text-[11px] text-amber-600 font-semibold">(our name)</span>}</td>
                      <td className="px-3 py-2">{r.size_label}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{r.sold_bottles}</td>
                    </tr>
                  ))}
                  {!scmPreview.rows.length && (
                    <tr><td colSpan={4} className="px-3 py-6 text-center text-gray-400">No coded sales for this date</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {!!scmPreview.missing?.length && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                <div className="text-xs font-bold text-amber-800 mb-1">Sold but no SCM code — skipped ({scmPreview.missing.length})</div>
                <div className="text-xs text-amber-700 space-y-0.5 max-h-32 overflow-y-auto">
                  {scmPreview.missing.map(m => (
                    <div key={m.id}>{m.display_name || m.name} {m.bottle_size_ml ? `· ${m.bottle_size_ml}ml` : ''} — {m.sold} bottles</div>
                  ))}
                </div>
                <div className="text-[11px] text-amber-600 mt-1.5">Add the code in Bar Stock → item → SCM Item Code, then re-export.</div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
