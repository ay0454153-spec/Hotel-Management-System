import React, { useState, useEffect, useCallback } from 'react'
import { FileText, Printer, Download, ChevronLeft, ChevronRight, Calendar, FileSpreadsheet } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'

export function ExciseRegister() {
  const t = useT()
  const toast = useToast()
  const { settings } = useSettingsStore()
  const [activeTab, setActiveTab] = useState('daily')
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0])
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1)
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())
  const [registerData, setRegisterData] = useState(null)
  const [monthlyData, setMonthlyData] = useState(null)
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

  useEffect(() => {
    if (activeTab === 'daily') {
      loadDailyRegister()
    } else {
      loadMonthlyStatement()
    }
  }, [activeTab, loadDailyRegister, loadMonthlyStatement])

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
            <Button variant="secondary" size="sm" icon={FileText} onClick={activeTab === 'daily' ? exportDailyPDF : exportMonthlyPDF}>Export PDF</Button>
            <Button variant="secondary" size="sm" icon={FileSpreadsheet} onClick={activeTab === 'daily' ? exportDailyCSV : exportMonthlyCSV}>Export CSV</Button>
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
                    {registerData.register.map((row, idx) => (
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
                                    {breakdown.peg_size} × {breakdown.total_pegs} pegs = {(breakdown.total_ml / row.bottle_size_ml).toFixed(3)} bottles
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
        ) : (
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
                    {monthlyData.statement.map((row, idx) => (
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
        )}
      </div>
    </div>
  )
}
