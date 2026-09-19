import React, { useState, useEffect, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { FileText, Printer, Download, ChevronLeft, ChevronRight, Calendar, FileSpreadsheet, Search } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'

export function ExciseRegister() {
  const t = useT()
  const toast = useToast()
  const { settings } = useSettingsStore()
  const location = useLocation()
  // Reports Centre excise cards deep-link here with { tab } in location.state
  const [activeTab, setActiveTab] = useState(location.state?.tab || 'daily')
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0])
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1)
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())
  const [registerData, setRegisterData] = useState(null)
  const [search, setSearch] = useState('')
  const [monthlyData, setMonthlyData] = useState(null)
  const [chataiData, setChataiData] = useState(null)
  const [flr4Data, setFlr4Data] = useState(null)
  const [chataiFrom, setChataiFrom] = useState(() => {
    const d = new Date(); d.setDate(1); return d.toISOString().split('T')[0]
  })
  const [chataiTo, setChataiTo] = useState(new Date().toISOString().split('T')[0])
  const [loading, setLoading] = useState(false)
  const [expandedBrands, setExpandedBrands] = useState({})

  const restaurantName = settings?.restaurant_name || 'HotelBarDost Bar & Restaurant'
  const licenceNumber = settings?.excise_licence_number || 'FL-III/JALNA/2024/001'
  const licenceType = settings?.excise_licence_type || 'FL-III'
  const district = settings?.excise_district || 'Jalna'
  const capacity = settings?.excise_capacity || '50 persons'

  const loadDailyRegister = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getDailyRegister(selectedDate)
      setRegisterData(data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [selectedDate])

  const loadMonthlyStatement = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getMonthlyStatement(selectedYear, selectedMonth)
      setMonthlyData(data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [selectedYear, selectedMonth])

  const loadChatai = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getChatai(chataiFrom, chataiTo)
      setChataiData(data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [chataiFrom, chataiTo])

  const loadFLR4 = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.excise.getFLR4(selectedYear, selectedMonth)
      setFlr4Data(data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [selectedYear, selectedMonth])

  useEffect(() => {
    if (activeTab === 'daily') loadDailyRegister()
    else if (activeTab === 'monthly') loadMonthlyStatement()
    else if (activeTab === 'chatai') loadChatai()
    else if (activeTab === 'flr4') loadFLR4()
  }, [activeTab, loadDailyRegister, loadMonthlyStatement, loadChatai, loadFLR4])

  const navigateDate = (days) => {
    const date = new Date(selectedDate)
    date.setDate(date.getDate() + days)
    setSelectedDate(date.toISOString().split('T')[0])
  }

  const goToToday = () => {
    setSelectedDate(new Date().toISOString().split('T')[0])
  }

  const toggleBrandExpansion = (brandId) => {
    setExpandedBrands(prev => ({
      ...prev,
      [brandId]: !prev[brandId]
    }))
  }

  const handlePrint = () => {
    window.print()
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
        `"${row.brand_name}",${row.bottle_size_ml}ml,${row.opening_stock.toFixed(3)},${row.purchased_today.toFixed(3)},${row.sold_today.toFixed(3)},${row.closing_stock.toFixed(3)},"${tpNo}","${remarks}"`
      )
    })
    const csvContent = rows.join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `excise-register-${selectedDate}.csv`
    link.click()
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
        `"${row.brand_name}",${row.bottle_size_ml}ml,${row.opening_stock.toFixed(3)},${row.total_purchased.toFixed(3)},${row.total_sold.toFixed(3)},${row.closing_stock.toFixed(3)}`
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
    const result = await window.api.excise.exportDailyPDF(selectedDate)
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
    const result = await window.api.excise.exportChataiPDF(chataiFrom, chataiTo)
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

  const exportPDF = () => {
    if (activeTab === 'daily') return exportDailyPDF()
    if (activeTab === 'monthly') return exportMonthlyPDF()
    if (activeTab === 'chatai') return exportChataiPDF()
    if (activeTab === 'flr4') return exportFLR4PDF()
  }

  const getRowClass = (row) => {
    if (row.closing_stock < 0) return 'bg-red-50'
    if (row.purchased_today > 0) return 'bg-blue-50'
    if (row.sold_today === 0 && row.purchased_today === 0) return 'text-gray-400'
    return ''
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <style>{`
        @media print {
          .sidebar, .topbar, .no-print { display: none !important; }
          .print-only { display: block !important; }
          body { font-size: 11px; }
          table { border-collapse: collapse; width: 100%; }
          th, td { border: 1px solid #000; padding: 4px 6px; }
          .page-break { page-break-before: always; }
        }
      `}</style>

      <TopBar
        title="Excise Register"
        subtitle="FLR 1/A & FLR-4 Compliance"
        actions={
          <div className="flex items-center gap-2 no-print">
            <Button variant="secondary" size="sm" icon={Printer} onClick={handlePrint}>Print</Button>
            <Button variant="secondary" size="sm" icon={FileText} onClick={exportPDF}>Export PDF</Button>
            {(activeTab === 'daily' || activeTab === 'monthly') && (
              <Button variant="secondary" size="sm" icon={FileSpreadsheet} onClick={activeTab === 'daily' ? exportDailyCSV : exportMonthlyCSV}>Export CSV</Button>
            )}
          </div>
        }
      />

      {/* Tabs */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2 no-print">
        <button
          onClick={() => setActiveTab('daily')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'daily' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >
          Daily Register
        </button>
        <button
          onClick={() => setActiveTab('monthly')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'monthly' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >
          Monthly Statement
        </button>
        <button
          onClick={() => setActiveTab('chatai')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'chatai' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >
          FL-3 Chatai
        </button>
        <button
          onClick={() => setActiveTab('flr4')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all border ${activeTab === 'flr4' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}
        >
          FLR-4 Matrix
        </button>
        <div className="relative ml-auto">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search brand…"
            className="pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 w-44"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
          </div>
        ) : activeTab === 'daily' ? (
          <div className="space-y-6">
            {/* Header */}
            <div className="bg-white border border-gray-200 rounded-xl p-6">
              <div className="grid grid-cols-2 gap-4 mb-4">
                <div>
                  <div className="text-xs text-gray-500 font-semibold uppercase">Restaurant</div>
                  <div className="text-sm font-bold text-gray-900">{restaurantName}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 font-semibold uppercase">FL Licence No</div>
                  <div className="text-sm font-bold text-gray-900">{licenceNumber}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 font-semibold uppercase">Licence Type</div>
                  <div className="text-sm font-bold text-gray-900">{licenceType}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 font-semibold uppercase">District</div>
                  <div className="text-sm font-bold text-gray-900">{district}</div>
                </div>
              </div>
              <div className="border-t border-gray-200 pt-4">
                <div className="text-lg font-bold text-gray-900 mb-4">Excise Stock Register — Form FLR 1/A</div>
                <div className="flex items-center gap-2">
                  <button onClick={() => navigateDate(-1)} className="p-2 hover:bg-gray-100 rounded-lg">
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <div className="flex items-center gap-2 flex-1">
                    <Calendar className="w-4 h-4 text-gray-400" />
                    <input
                      type="date"
                      value={selectedDate}
                      onChange={e => setSelectedDate(e.target.value)}
                      max={new Date().toISOString().split('T')[0]}
                      className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium"
                    />
                    <button onClick={goToToday} className="px-3 py-2 bg-amber-500 text-white rounded-lg text-sm font-semibold hover:bg-amber-600">
                      Today
                    </button>
                  </div>
                  <button onClick={() => navigateDate(1)} className="p-2 hover:bg-gray-100 rounded-lg">
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Table */}
            {registerData && (
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Brand Name</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Bottle Size</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Opening Stock</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Purchased</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Sold</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Closing Stock</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">TP No</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {registerData.register.filter(row => !search.trim() || (row.brand_name||'').toLowerCase().includes(search.trim().toLowerCase())).map((row, idx) => (
                      <React.Fragment key={row.brand_id}>
                        <tr className={getRowClass(row)}>
                          <td className="px-4 py-3 text-sm font-medium text-gray-900">{row.brand_name}</td>
                          <td className="px-4 py-3 text-sm text-gray-600">{row.bottle_size_ml}ml</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{row.opening_stock.toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{row.purchased_today.toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-right font-mono">{row.sold_today.toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-right font-mono font-bold">{Math.max(0, row.closing_stock).toFixed(3)}{row.closing_stock < 0 && (
  <span style={{
    display: 'block',
    fontSize: '10px',
    color: '#dc2626',
    fontWeight: '700',
    marginTop: '2px',
  }}>
    ⚠️ Stock variance detected
  </span>
)}</td>
                          <td className="px-4 py-3 text-xs text-gray-600 font-mono">
                            {[...new Set(row.purchase_details.map(p => (p.tp_number || '').trim()).filter(Boolean))].join(', ') || '—'}
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-500">
                            {row.purchase_details.length > 0 && row.purchase_details.map(p => `Inv: ${p.invoice_number}`).join(', ')}
                          </td>
                        </tr>
                        {row.sales_breakdown.length > 0 && expandedBrands[row.brand_id] && (
                          <tr className="bg-gray-50">
                            <td colSpan={8} className="px-4 py-3">
                              <div className="text-xs text-gray-600 space-y-1">
                                <div className="font-semibold">Sales Breakdown:</div>
                                {row.sales_breakdown.map((breakdown, bidx) => (
                                  <div key={bidx}>
                                    {breakdown.peg_size_ml}ml × {breakdown.total_pegs} pegs = {(breakdown.total_ml / row.bottle_size_ml).toFixed(3)} bottles
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                        {row.sales_breakdown.length > 0 && (
                          <tr className="no-print">
                            <td colSpan={8} className="px-4 py-2">
                              <button
                                onClick={() => toggleBrandExpansion(row.brand_id)}
                                className="text-xs text-amber-600 hover:text-amber-700 font-semibold"
                              >
                                {expandedBrands[row.brand_id] ? 'Hide' : 'Show'} sales breakdown
                              </button>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Footer */}
            {registerData && (
              <div className="bg-white border border-gray-200 rounded-xl p-6">
                <div className="grid grid-cols-2 gap-4 mb-4">
                  <div>
                    <div className="text-xs text-gray-500 font-semibold uppercase">Total Sold Today</div>
                    <div className="text-lg font-bold text-gray-900">
                      {registerData.register.reduce((sum, r) => sum + r.sold_today, 0).toFixed(3)} bottles
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500 font-semibold uppercase">Total Purchased Today</div>
                    <div className="text-lg font-bold text-gray-900">
                      {registerData.register.reduce((sum, r) => sum + r.purchased_today, 0).toFixed(3)} bottles
                    </div>
                  </div>
                </div>
                <div className="border-t border-gray-200 pt-4 space-y-2">
                  <div className="text-sm text-gray-600">Prepared by: _________________ Date: _________________</div>
                  <div className="text-xs text-gray-400 italic">This is a computer-generated stock register</div>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'monthly' ? (
          <div className="space-y-6">
            {/* Monthly Header */}
            <div className="bg-white border border-gray-200 rounded-xl p-6">
              <div className="grid grid-cols-2 gap-4 mb-4">
                <div>
                  <div className="text-xs text-gray-500 font-semibold uppercase">Restaurant</div>
                  <div className="text-sm font-bold text-gray-900">{restaurantName}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 font-semibold uppercase">FL Licence No</div>
                  <div className="text-sm font-bold text-gray-900">{licenceNumber}</div>
                </div>
              </div>
              <div className="border-t border-gray-200 pt-4">
                <div className="text-lg font-bold text-gray-900 mb-4">Monthly Statement of Excise — Form FLR-4</div>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <label className="text-sm font-medium text-gray-600">Month:</label>
                    <select
                      value={selectedMonth}
                      onChange={e => setSelectedMonth(parseInt(e.target.value))}
                      className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium"
                    >
                      {[1,2,3,4,5,6,7,8,9,10,11,12].map(m => (
                        <option key={m} value={m}>{new Date(2024, m-1, 1).toLocaleString('en-IN', { month: 'long' })}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-sm font-medium text-gray-600">Year:</label>
                    <input
                      type="number"
                      value={selectedYear}
                      onChange={e => setSelectedYear(parseInt(e.target.value))}
                      min="2020"
                      max="2030"
                      className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium w-24"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Monthly Table */}
            {monthlyData && (
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Brand</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Bottle Size</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Opening Stock</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Total Purchased</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Total Sold</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Closing Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyData.statement.filter(row => !search.trim() || (row.brand_name||'').toLowerCase().includes(search.trim().toLowerCase())).map((row, idx) => (
                      <tr key={row.brand_id} className={row.closing_stock < 0 ? 'bg-red-50' : ''}>
                        <td className="px-4 py-3 text-sm font-medium text-gray-900">{row.brand_name}</td>
                        <td className="px-4 py-3 text-sm text-gray-600">{row.bottle_size_ml}ml</td>
                        <td className="px-4 py-3 text-sm text-right font-mono">{row.opening_stock.toFixed(3)}</td>
                        <td className="px-4 py-3 text-sm text-right font-mono">{row.total_purchased.toFixed(3)}</td>
                        <td className="px-4 py-3 text-sm text-right font-mono">{row.total_sold.toFixed(3)}</td>
                        <td className="px-4 py-3 text-sm text-right font-mono font-bold">{Math.max(0, row.closing_stock).toFixed(3)}{row.closing_stock < 0 && (
  <span style={{
    display: 'block',
    fontSize: '10px',
    color: '#dc2626',
    fontWeight: '700',
    marginTop: '2px',
  }}>
    ⚠️ Variance
  </span>
)}</td>
                      </tr>
                    ))}
                    <tr className="bg-gray-100 font-bold">
                      <td colSpan={2} className="px-4 py-3 text-sm text-gray-900">Grand Total</td>
                      <td className="px-4 py-3 text-sm text-right font-mono">{monthlyData.statement.reduce((sum, r) => sum + r.opening_stock, 0).toFixed(3)}</td>
                      <td className="px-4 py-3 text-sm text-right font-mono">{monthlyData.statement.reduce((sum, r) => sum + r.total_purchased, 0).toFixed(3)}</td>
                      <td className="px-4 py-3 text-sm text-right font-mono">{monthlyData.statement.reduce((sum, r) => sum + r.total_sold, 0).toFixed(3)}</td>
                      <td className="px-4 py-3 text-sm text-right font-mono">{monthlyData.statement.reduce((sum, r) => sum + r.closing_stock, 0).toFixed(3)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {/* Monthly Footer */}
            {monthlyData && (
              <div className="bg-white border border-gray-200 rounded-xl p-6">
                <div className="text-sm text-gray-600 mb-2">Month: {monthlyData.month_name}</div>
                <div className="text-sm text-gray-600 mb-4">For submission to District Excise Superintendent</div>
                <div className="border-t border-gray-200 pt-4">
                  <div className="text-sm text-gray-600">Prepared by: _________________ Date: _________________</div>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'chatai' ? (
          <div className="space-y-6">
            {/* FL-3 Chatai — date-wise bulk liters of fermented liquor */}
            <div className="bg-white border border-gray-200 rounded-xl p-6">
              <div className="text-lg font-bold text-gray-900 mb-4">FORM F.L.-3 [Rule 15(1)] — Fermented Liquors (Chatai)</div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <label className="text-sm font-medium text-gray-600">From:</label>
                  <input type="date" value={chataiFrom} onChange={e => setChataiFrom(e.target.value)} className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium" />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-sm font-medium text-gray-600">To:</label>
                  <input type="date" value={chataiTo} onChange={e => setChataiTo(e.target.value)} max={new Date().toISOString().split('T')[0]} className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium" />
                </div>
              </div>
            </div>
            {chataiData && (
              <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Sr</th>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Date</th>
                      <th className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">Bulk Liters</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chataiData.rows.length === 0 ? (
                      <tr><td colSpan={3} className="px-4 py-6 text-center text-sm text-gray-400">No fermented liquor sales in this range</td></tr>
                    ) : chataiData.rows.filter(r => !search.trim() || (r.brand_name||'').toLowerCase().includes(search.trim().toLowerCase())).map((r, i) => (
                      <tr key={r.date}>
                        <td className="px-4 py-3 text-sm text-gray-600">{i + 1}</td>
                        <td className="px-4 py-3 text-sm font-medium text-gray-900">{r.date}</td>
                        <td className="px-4 py-3 text-sm text-right font-mono">{r.bulk_liters.toFixed(3)}</td>
                      </tr>
                    ))}
                    <tr className="bg-gray-100 font-bold">
                      <td colSpan={2} className="px-4 py-3 text-sm text-gray-900">Total</td>
                      <td className="px-4 py-3 text-sm text-right font-mono">{chataiData.total_bulk_liters.toFixed(3)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* FLR-4 — monthly matrix by excise class x origin (bulk liters) */}
            <div className="bg-white border border-gray-200 rounded-xl p-6">
              <div className="text-lg font-bold text-gray-900 mb-4">Monthly Statement of Excise — Form FLR-4 (Bulk Liters)</div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <label className="text-sm font-medium text-gray-600">Month:</label>
                  <select value={selectedMonth} onChange={e => setSelectedMonth(parseInt(e.target.value))} className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium">
                    {[1,2,3,4,5,6,7,8,9,10,11,12].map(m => (
                      <option key={m} value={m}>{new Date(2024, m-1, 1).toLocaleString('en-IN', { month: 'long' })}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-sm font-medium text-gray-600">Year:</label>
                  <input type="number" value={selectedYear} onChange={e => setSelectedYear(parseInt(e.target.value))} min="2020" max="2030" className="px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium w-24" />
                </div>
              </div>
            </div>
            {flr4Data && (
              <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">Particulars</th>
                      {flr4Data.columns.map(c => (
                        <th key={c.key} className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase">{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {flr4Data.rows.filter(r => !search.trim() || (r.brand_name||'').toLowerCase().includes(search.trim().toLowerCase())).map(r => (
                      <tr key={r.label} className={r.label === 'Closing Balance' ? 'bg-gray-100 font-bold' : ''}>
                        <td className="px-4 py-3 text-sm font-medium text-gray-900">{r.label}</td>
                        {flr4Data.columns.map(c => (
                          <td key={c.key} className="px-4 py-3 text-sm text-right font-mono">
                            {r.values[c.key] ? r.values[c.key].toFixed(3) : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="px-4 py-3 text-xs text-gray-400 italic border-t border-gray-100">
                  Permit sales show 0 until permit-holder tracking is configured. Set Excise Class + Origin on liquor items in Bar Stock for accurate columns.
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
