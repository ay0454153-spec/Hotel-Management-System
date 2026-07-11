import React, { useState, useEffect, useRef } from 'react'
import { Bell, Search, Play, Square, X, AlertTriangle, CheckCircle, Calculator, ArrowLeftRight, GlassWater, TrendingUp } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useLangStore } from '../store/langStore'
import { useToast } from '../components/Toast'

export function TopBar({ title, subtitle, actions }) {
  const { user } = useAuthStore()
  const { lang, toggleLang } = useLangStore()
  const toast = useToast()
  const [time, setTime] = useState(new Date())
  const [currentShift, setCurrentShift] = useState(null)
  const [showCloseModal, setShowCloseModal] = useState(false)
  const [shiftStats, setShiftStats] = useState(null)
  const [actualClosingCash, setActualClosingCash] = useState('')
  const [shiftNotes, setShiftNotes] = useState('')
  const [loadingStats, setLoadingStats] = useState(false)

  // Utility tools state
  const [activeUtil, setActiveUtil] = useState(null)
  const utilRef = useRef(null)

  // Calculator state
  const [calcDisplay, setCalcDisplay] = useState('0')
  const [calcPrev, setCalcPrev] = useState(null)
  const [calcOp, setCalcOp] = useState(null)
  const [calcNewNum, setCalcNewNum] = useState(true)

  // Change calculator state
  const [billAmt, setBillAmt] = useState('')
  const [givenAmt, setGivenAmt] = useState('')

  // Pegs calculator state
  const [bottleSize, setBottleSize] = useState('750')
  const [pegSize, setPegSize] = useState('90')
  const [bottleCount, setBottleCount] = useState('1')

  // Quick stats state
  const [quickStats, setQuickStats] = useState(null)
  const [statsLoading, setStatsLoading] = useState(false)

  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 60000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    const loadCurrentShift = async () => {
      try {
        const shift = await window.api.shifts.getCurrent()
        setCurrentShift(shift)
      } catch (e) {
        // Silent fail - shift loading is not critical
      }
    }
    loadCurrentShift()
  }, [])

  // Click outside handler for utility panels
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (utilRef.current && !utilRef.current.contains(e.target)) {
        setActiveUtil(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Reset calculator when panel closes
  useEffect(() => {
    if (activeUtil === null) {
      setCalcDisplay('0')
      setCalcPrev(null)
      setCalcOp(null)
      setCalcNewNum(true)
    }
  }, [activeUtil])

  // Reset change calculator when panel closes
  useEffect(() => {
    if (activeUtil === null) {
      setBillAmt('')
      setGivenAmt('')
    }
  }, [activeUtil])

  // Fetch quick stats when stats panel opens
  useEffect(() => {
    if (activeUtil === 'stats') {
      setStatsLoading(true)
      Promise.all([
        window.api.billing.getTodayStats(),
        window.api.reports.dashboard(),
      ]).then(([todayStats, dashData]) => {
        setQuickStats({ todayStats, dashData })
        setStatsLoading(false)
      }).catch(() => setStatsLoading(false))
    }
  }, [activeUtil])

  const fmt = time.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  const date = time.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })

  const handleOpenShift = async () => {
    try {
      const result = await window.api.shifts.open({
        opened_by: user?.id,
        shift_name: 'Day Shift',
        opening_cash: 0,
        notes: ''
      })
      if (result.success) {
        const shift = await window.api.shifts.getCurrent()
        setCurrentShift(shift)
      }
    } catch (e) {
      toast.error('Failed to open shift. Please try again.')
    }
  }

  const handleCloseShiftClick = async () => {
    if (!currentShift || !currentShift.id) return
    setLoadingStats(true)
    setShowCloseModal(true)
    try {
      const stats = await window.api.shifts.getStats(currentShift.id)
      setShiftStats(stats)
    } catch (e) {
      toast.error('Failed to load shift stats. Please try again.')
    }
    setLoadingStats(false)
  }

  const handleCloseShift = async () => {
    if (!currentShift) return
    const actualCash = parseFloat(actualClosingCash) || 0
    const expectedCash = (currentShift.opening_cash || 0) + (shiftStats?.cash_sales || 0)
    const variance = actualCash - expectedCash

    try {
      const result = await window.api.shifts.close(currentShift.id, {
        closed_by: user?.id,
        closing_cash: actualCash,
        expected_closing_cash: expectedCash,
        cash_variance: variance,
        shift_notes: shiftNotes
      })
      if (result.success) {
        setCurrentShift(null)
        setShowCloseModal(false)
        setActualClosingCash('')
        setShiftNotes('')
        setShiftStats(null)
      }
    } catch (e) {
      toast.error('Failed to close shift. Please try again.')
    }
  }

  const expectedClosingCash = (currentShift?.opening_cash || 0) + (shiftStats?.cash_sales || 0)
  const actualCash = parseFloat(actualClosingCash) || 0
  const variance = actualCash - expectedClosingCash
  const isShortfall = variance < 0
  const isLargeShortfall = isShortfall && Math.abs(variance) > 100

  // Calculator logic
  const calcInput = (val) => {
    if (calcNewNum) {
      setCalcDisplay(String(val))
      setCalcNewNum(false)
    } else {
      setCalcDisplay(prev => prev === '0' ? String(val) : prev + val)
    }
  }

  const calcDecimal = () => {
    if (calcNewNum) {
      setCalcDisplay('0.')
      setCalcNewNum(false)
      return
    }
    if (!calcDisplay.includes('.')) {
      setCalcDisplay(prev => prev + '.')
    }
  }

  const calcOperation = (op) => {
    setCalcPrev(parseFloat(calcDisplay))
    setCalcOp(op)
    setCalcNewNum(true)
  }

  const calcEquals = () => {
    if (calcOp === null || calcPrev === null) return
    const curr = parseFloat(calcDisplay)
    let result
    switch (calcOp) {
      case '+': result = calcPrev + curr; break
      case '-': result = calcPrev - curr; break
      case '×': result = calcPrev * curr; break
      case '÷': result = curr !== 0 ? calcPrev / curr : 'Error'; break
      default: return
    }
    const resultStr = typeof result === 'number' ? parseFloat(result.toFixed(6)).toString() : result
    setCalcDisplay(resultStr)
    setCalcPrev(null)
    setCalcOp(null)
    setCalcNewNum(true)
  }

  const calcClear = () => {
    setCalcDisplay('0')
    setCalcPrev(null)
    setCalcOp(null)
    setCalcNewNum(true)
  }

  const calcBackspace = () => {
    if (calcDisplay.length === 1 || calcDisplay === 'Error') {
      setCalcDisplay('0')
      setCalcNewNum(true)
    } else {
      setCalcDisplay(prev => prev.slice(0, -1))
    }
  }

  // Change calculator logic
  const changeAmt = (() => {
    const bill = parseFloat(billAmt)
    const given = parseFloat(givenAmt)
    if (!isNaN(bill) && !isNaN(given) && given >= bill) {
      return given - bill
    }
    return null
  })()

  // Pegs calculator logic
  const pegsPerBottle = bottleSize && pegSize ? (parseFloat(bottleSize) / parseFloat(pegSize)) : 0
  const totalPegs = pegsPerBottle && bottleCount ? pegsPerBottle * parseFloat(bottleCount) : 0
  const mlRemaining = totalPegs && pegSize ? totalPegs * parseFloat(pegSize) : 0

  return (
    <header className="h-14 bg-white border-b border-gray-200 flex items-center px-6 gap-4 flex-shrink-0 shadow-sm">
      <div className="flex-1 min-w-0">
        <h1 className="text-base font-extrabold text-gray-900 leading-tight">{title}</h1>
        {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-3">
        {actions && <div className="flex items-center gap-2">{actions}</div>}

        {/* Shift Management */}
        {currentShift ? (
          <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-lg px-3 py-1.5">
            <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            <span className="text-xs font-semibold text-green-700">Shift Open</span>
            <button onClick={handleCloseShiftClick} className="p-1 hover:bg-green-100 rounded" title="Close Shift">
              <Square className="w-3.5 h-3.5 text-green-600" />
            </button>
          </div>
        ) : (
          <button
            onClick={handleOpenShift}
            className="flex items-center gap-1.5 text-xs font-semibold bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 hover:bg-amber-100 transition-colors"
          >
            <Play className="w-3.5 h-3.5 text-amber-600" />
            <span className="text-amber-700">Open Shift</span>
          </button>
        )}

        {/* Language Toggle */}
        <button
          onClick={toggleLang}
          className="flex items-center gap-1 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-lg overflow-hidden hover:bg-gray-100 transition-colors"
        >
          <span className={`px-2.5 py-1.5 transition-colors ${lang === 'en' ? 'bg-amber-500 text-white' : 'text-gray-600'}`}>EN</span>
          <span className={`px-2.5 py-1.5 transition-colors ${lang === 'mr' ? 'bg-amber-500 text-white' : 'text-gray-600'}`}>मर</span>
        </button>

        {/* Utility Tools */}
        <div ref={utilRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '4px' }}>
          {/* Calculator */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'calculator' ? null : 'calculator')}
            title="Calculator"
            style={{
              width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid',
              borderColor: activeUtil === 'calculator' ? '#f59e0b' : '#e5e7eb',
              background: activeUtil === 'calculator' ? '#fef3c7' : '#fff',
              color: activeUtil === 'calculator' ? '#92400e' : '#6b7280',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
          >
            <Calculator size={15} />
          </button>
          {activeUtil === 'calculator' && (
            <div style={{
              position: 'absolute', top: '40px', right: '0', width: '280px',
              background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
            }}>
              <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Calculator</div>
              <div style={{ background: '#111827', borderRadius: '8px', padding: '10px 14px', textAlign: 'right', marginBottom: '10px', minHeight: '52px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {calcOp && <div style={{ fontSize: '11px', color: '#6b7280' }}>{calcPrev} {calcOp}</div>}
                <div style={{ fontSize: calcDisplay.length > 10 ? '16px' : '22px', fontWeight: '700', color: '#fff', fontFamily: 'monospace', wordBreak: 'break-all' }}>{calcDisplay}</div>
              </div>
              {[
                ['C', '⌫', '%', '÷'],
                ['7', '8', '9', '×'],
                ['4', '5', '6', '-'],
                ['1', '2', '3', '+'],
                ['00', '0', '.', '='],
              ].map((row, ri) => (
                <div key={ri} style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '6px', marginBottom: '6px' }}>
                  {row.map(btn => {
                    const isOp = ['÷','×','-','+'].includes(btn)
                    const isEq = btn === '='
                    const isClear = btn === 'C'
                    const isBack = btn === '⌫'
                    return (
                      <button
                        key={btn}
                        onClick={() => {
                          if (btn === 'C') calcClear()
                          else if (btn === '⌫') calcBackspace()
                          else if (btn === '=') calcEquals()
                          else if (isOp) calcOperation(btn)
                          else if (btn === '.') calcDecimal()
                          else if (btn === '%') setCalcDisplay(prev => String(parseFloat(prev) / 100))
                          else calcInput(btn)
                        }}
                        style={{
                          padding: '10px 0', borderRadius: '8px', border: 'none', fontSize: '14px', fontWeight: '600', cursor: 'pointer',
                          background: isEq ? '#f59e0b' : isClear ? '#fee2e2' : isBack ? '#f3f4f6' : isOp ? '#fef3c7' : '#f9fafb',
                          color: isEq ? '#000' : isClear ? '#dc2626' : '#111827',
                        }}
                      >{btn}</button>
                    )
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Change Calculator */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'change' ? null : 'change')}
            title="Change Calculator"
            style={{
              width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid',
              borderColor: activeUtil === 'change' ? '#f59e0b' : '#e5e7eb',
              background: activeUtil === 'change' ? '#fef3c7' : '#fff',
              color: activeUtil === 'change' ? '#92400e' : '#6b7280',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
          >
            <ArrowLeftRight size={15} />
          </button>
          {activeUtil === 'change' && (
            <div style={{
              position: 'absolute', top: '40px', right: '0', width: '280px',
              background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
            }}>
              <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Change Calculator</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Bill Amount (₹)</label>
                  <input
                    type="number" placeholder="0" value={billAmt}
                    onChange={e => setBillAmt(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '16px', fontWeight: '700', fontFamily: 'monospace', outline: 'none', boxSizing: 'border-box' }}
                    autoFocus
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Customer Gave (₹)</label>
                  <input
                    type="number" placeholder="0" value={givenAmt}
                    onChange={e => setGivenAmt(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '16px', fontWeight: '700', fontFamily: 'monospace', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
                <div style={{
                  background: changeAmt === null ? '#f9fafb' : changeAmt < 0 ? '#fee2e2' : '#f0fdf4',
                  border: '1.5px solid', borderColor: changeAmt === null ? '#e5e7eb' : changeAmt < 0 ? '#dc2626' : '#16a34a',
                  borderRadius: '10px', padding: '14px', textAlign: 'center', marginTop: '4px',
                }}>
                  <div style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', marginBottom: '4px' }}>
                    {changeAmt === null ? 'Enter amounts above' : changeAmt < 0 ? 'Short by' : 'Return Change'}
                  </div>
                  <div style={{ fontSize: '28px', fontWeight: '700', fontFamily: 'monospace', color: changeAmt === null ? '#9ca3af' : changeAmt < 0 ? '#dc2626' : '#15803d' }}>
                    {changeAmt === null ? '₹ —' : `₹ ${Math.abs(changeAmt).toFixed(2)}`}
                  </div>
                </div>
                <button
                  onClick={() => { setBillAmt(''); setGivenAmt('') }}
                  style={{ padding: '7px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', color: '#6b7280', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}
                >Clear</button>
              </div>
            </div>
          )}

          {/* Pegs Calculator */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'pegs' ? null : 'pegs')}
            title="Pegs Calculator"
            style={{
              width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid',
              borderColor: activeUtil === 'pegs' ? '#f59e0b' : '#e5e7eb',
              background: activeUtil === 'pegs' ? '#fef3c7' : '#fff',
              color: activeUtil === 'pegs' ? '#92400e' : '#6b7280',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
          >
            <GlassWater size={15} />
          </button>
          {activeUtil === 'pegs' && (
            <div style={{
              position: 'absolute', top: '40px', right: '0', width: '280px',
              background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
            }}>
              <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pegs Calculator</div>
              <div style={{ marginBottom: '10px' }}>
                <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Bottle Size (ml)</label>
                <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                  {['180','375','750','1000'].map(size => (
                    <button
                      key={size}
                      onClick={() => setBottleSize(size)}
                      style={{
                        flex: '1', padding: '6px 0', borderRadius: '7px', border: '1.5px solid',
                        borderColor: bottleSize === size ? '#f59e0b' : '#e5e7eb',
                        background: bottleSize === size ? '#fef3c7' : '#f9fafb',
                        color: bottleSize === size ? '#92400e' : '#6b7280',
                        fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                      }}
                    >{size}</button>
                  ))}
                </div>
              </div>
              <div style={{ marginBottom: '10px' }}>
                <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Peg Size (ml)</label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {['30','60','90','180'].map(size => (
                    <button
                      key={size}
                      onClick={() => setPegSize(size)}
                      style={{
                        flex: '1', padding: '6px 0', borderRadius: '7px', border: '1.5px solid',
                        borderColor: pegSize === size ? '#f59e0b' : '#e5e7eb',
                        background: pegSize === size ? '#fef3c7' : '#f9fafb',
                        color: pegSize === size ? '#92400e' : '#6b7280',
                        fontSize: '11px', fontWeight: '700', cursor: 'pointer',
                      }}
                    >{size}</button>
                  ))}
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ fontSize: '11px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '5px' }}>Number of Bottles</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    onClick={() => setBottleCount(prev => String(Math.max(1, parseInt(prev) - 1)))}
                    style={{ width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', fontSize: '18px', fontWeight: '700', cursor: 'pointer', color: '#374151', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >−</button>
                  <input
                    type="number" min="1" value={bottleCount}
                    onChange={e => setBottleCount(e.target.value)}
                    style={{ flex: '1', padding: '7px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '16px', fontWeight: '700', fontFamily: 'monospace', textAlign: 'center', outline: 'none' }}
                  />
                  <button
                    onClick={() => setBottleCount(prev => String(parseInt(prev) + 1))}
                    style={{ width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid #e5e7eb', background: '#f9fafb', fontSize: '18px', fontWeight: '700', cursor: 'pointer', color: '#374151', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >+</button>
                </div>
              </div>
              <div style={{ background: '#111827', borderRadius: '10px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span style={{ fontSize: '11px', color: '#9ca3af' }}>Pegs per bottle</span>
                  <span style={{ fontSize: '13px', fontWeight: '700', color: '#fff', fontFamily: 'monospace' }}>{pegsPerBottle.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px solid #374151' }}>
                  <span style={{ fontSize: '12px', color: '#d1d5db', fontWeight: '600' }}>Total pegs ({bottleCount} bottle{parseInt(bottleCount) > 1 ? 's' : ''})</span>
                  <span style={{ fontSize: '20px', fontWeight: '700', color: '#f59e0b', fontFamily: 'monospace' }}>{totalPegs.toFixed(1)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Quick Stats */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'stats' ? null : 'stats')}
            title="Quick Stats"
            style={{
              width: '32px', height: '32px', borderRadius: '8px', border: '1.5px solid',
              borderColor: activeUtil === 'stats' ? '#f59e0b' : '#e5e7eb',
              background: activeUtil === 'stats' ? '#fef3c7' : '#fff',
              color: activeUtil === 'stats' ? '#92400e' : '#6b7280',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
          >
            <TrendingUp size={15} />
          </button>
          {activeUtil === 'stats' && (
            <div style={{
              position: 'absolute', top: '40px', right: '0', width: '280px',
              background: '#fff', border: '1.5px solid #e5e7eb', borderRadius: '12px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: '16px', zIndex: 999,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <div style={{ fontSize: '11px', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Today's Summary</div>
                <button
                  onClick={() => {
                    setStatsLoading(true)
                    Promise.all([
                      window.api.billing.getTodayStats(),
                      window.api.reports.dashboard(),
                    ]).then(([todayStats, dashData]) => {
                      setQuickStats({ todayStats, dashData })
                      setStatsLoading(false)
                    }).catch(() => setStatsLoading(false))
                  }}
                  style={{ padding: '3px 8px', borderRadius: '6px', border: '1.5px solid #e5e7eb', background: '#f9fafb', fontSize: '10px', fontWeight: '600', color: '#6b7280', cursor: 'pointer' }}
                >↻ Refresh</button>
              </div>
              {statsLoading ? (
                <div style={{ textAlign: 'center', padding: '20px', color: '#9ca3af', fontSize: '12px' }}>Loading...</div>
              ) : quickStats ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ background: '#f0fdf4', border: '1.5px solid #bbf7d0', borderRadius: '10px', padding: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>Total Sales</div>
                      <div style={{ fontSize: '20px', fontWeight: '700', color: '#15803d', fontFamily: 'monospace' }}>₹{Number(quickStats.todayStats?.total_amount || 0).toLocaleString('en-IN')}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>Bills</div>
                      <div style={{ fontSize: '20px', fontWeight: '700', color: '#15803d' }}>{quickStats.todayStats?.bill_count || 0}</div>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                    <div style={{ background: '#eff6ff', border: '1.5px solid #bfdbfe', borderRadius: '8px', padding: '10px' }}>
                      <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600', marginBottom: '3px' }}>Cash Received</div>
                      <div style={{ fontSize: '14px', fontWeight: '700', color: '#1d4ed8', fontFamily: 'monospace' }}>₹{Number(quickStats.todayStats?.cash_amount || 0).toLocaleString('en-IN')}</div>
                    </div>
                    <div style={{ background: '#fef9c3', border: '1.5px solid #fde047', borderRadius: '8px', padding: '10px' }}>
                      <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600', marginBottom: '3px' }}>Khata Pending</div>
                      <div style={{ fontSize: '14px', fontWeight: '700', color: '#ca8a04', fontFamily: 'monospace' }}>₹{Number(quickStats.todayStats?.khata_amount || 0).toLocaleString('en-IN')}</div>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                    {[
                      { label: 'Active Tables', value: quickStats.dashData?.activeTables || 0, color: '#dc2626', bg: '#fee2e2', border: '#fca5a5' },
                      { label: 'KOT Pending', value: quickStats.dashData?.pendingKot || 0, color: '#d97706', bg: '#fef3c7', border: '#fde68a' },
                      { label: 'Bar Pending', value: quickStats.dashData?.pendingBar || 0, color: '#7c3aed', bg: '#ede9fe', border: '#c4b5fd' },
                    ].map(stat => (
                      <div key={stat.label} style={{ background: stat.bg, border: `1.5px solid ${stat.border}`, borderRadius: '8px', padding: '8px', textAlign: 'center' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600', marginBottom: '2px' }}>{stat.label}</div>
                        <div style={{ fontSize: '18px', fontWeight: '700', color: stat.color }}>{stat.value}</div>
                      </div>
                    ))}
                  </div>
                  {quickStats.dashData?.khataPending > 0 && (
                    <div style={{ background: '#fff7ed', border: '1.5px solid #fed7aa', borderRadius: '8px', padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '11px', fontWeight: '600', color: '#9a3412' }}>Total Khata Outstanding</span>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: '#c2410c', fontFamily: 'monospace' }}>₹{Number(quickStats.dashData.khataPending).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div style={{ fontSize: '10px', color: '#9ca3af', textAlign: 'center', marginTop: '2px' }}>Live data — click refresh to update</div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '20px', color: '#9ca3af', fontSize: '12px' }}>Click refresh to load stats</div>
              )}
            </div>
          )}
        </div>

        {/* Clock */}
        <div className="text-xs text-gray-500 bg-gray-50 border border-gray-200 px-3 py-1.5 rounded-lg font-medium">
          {date} · {fmt}
        </div>

        {/* User avatar */}
        <div className="w-8 h-8 bg-amber-500 rounded-full flex items-center justify-center text-xs font-bold text-white cursor-default select-none">
          {user?.name?.slice(0, 2).toUpperCase() || 'US'}
        </div>
      </div>

      {/* Close Shift Modal */}
      {showCloseModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onKeyDown={(e) => { if (e.key === 'Escape') setShowCloseModal(false) }}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col" role="dialog" aria-modal="true">
            <div className="p-6 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">Close Shift</h2>
              <button onClick={() => setShowCloseModal(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            <div className="p-6 space-y-6 flex-1 overflow-y-auto">
              {loadingStats ? (
                <div className="flex items-center justify-center py-8">
                  <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
                </div>
              ) : shiftStats ? (
                <>
                  {/* Shift Summary */}
                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Shift Started:</span>
                      <span className="text-gray-900 font-medium">{new Date(currentShift.opening_time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Total Bills:</span>
                      <span className="text-gray-900 font-medium">{shiftStats.bill_count}</span>
                    </div>
                  </div>

                  {/* Sales Summary */}
                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Total Sales:</span>
                      <span className="text-gray-900 font-bold">₹{Number(shiftStats.total_sales).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Food Sales:</span>
                      <span className="text-gray-900">₹{Number(shiftStats.food_sales).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Liquor Sales:</span>
                      <span className="text-gray-900">₹{Number(shiftStats.liquor_sales).toLocaleString('en-IN')}</span>
                    </div>
                  </div>

                  {/* Payment Breakdown */}
                  <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                    <div className="text-sm font-semibold text-gray-900 mb-2">Payment Breakdown</div>
                    {shiftStats.payment_breakdown?.map((p, i) => (
                      <div key={i} className="flex justify-between text-sm">
                        <span className="text-gray-600 capitalize">{p.payment_method}:</span>
                        <span className="text-gray-900">₹{Number(p.total).toLocaleString('en-IN')} ({p.count})</span>
                      </div>
                    ))}
                  </div>

                  {/* Cash Reconciliation */}
                  <div className="border border-gray-200 rounded-lg p-4 space-y-3">
                    <div className="text-sm font-semibold text-gray-900">Cash Reconciliation</div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Opening Cash:</span>
                      <span className="text-gray-900 font-medium">₹{Number(shiftStats.opening_cash).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Cash Sales Today:</span>
                      <span className="text-gray-900 font-medium">₹{Number(shiftStats.cash_sales).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="border-t border-gray-200 pt-2 flex justify-between text-sm">
                      <span className="text-gray-600 font-semibold">Expected Closing Cash:</span>
                      <span className="text-gray-900 font-bold">₹{Number(expectedClosingCash).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="space-y-1">
                      <label className="text-sm text-gray-600">Actual Closing Cash:</label>
                      <input
                        type="number"
                        value={actualClosingCash}
                        onChange={e => setActualClosingCash(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium focus:border-amber-500 outline-none"
                        placeholder="Enter actual cash amount"
                      />
                    </div>
                    {actualClosingCash && (
                      <div className={`flex items-center justify-between text-sm font-semibold ${isShortfall ? 'text-red-600' : 'text-green-600'}`}>
                        <span>{isShortfall ? 'Shortfall:' : 'Excess:'}</span>
                        <span className="flex items-center gap-1">
                          {isShortfall ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
                          ₹{Math.abs(variance).toLocaleString('en-IN')}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Notes */}
                  <div className="space-y-1">
                    <label className="text-sm text-gray-600">Notes (optional):</label>
                    <textarea
                      value={shiftNotes}
                      onChange={e => setShiftNotes(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none resize-none"
                      rows={2}
                      placeholder="Any notes about this shift..."
                    />
                  </div>

                  {isLargeShortfall && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2">
                      <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                      <p className="text-sm text-red-700">Large shortfall detected. Please verify cash count before closing.</p>
                    </div>
                  )}
                </>
              ) : null}
            </div>

            <div className="p-6 border-t border-gray-200 flex justify-end gap-3">
              <button
                onClick={() => setShowCloseModal(false)}
                className="px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleCloseShift}
                disabled={!actualClosingCash}
                className={`px-4 py-2 text-sm font-semibold rounded-lg transition-colors ${
                  !actualClosingCash
                    ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                    : 'bg-amber-500 text-white hover:bg-amber-600'
                }`}
              >
                Confirm Close Shift
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}
