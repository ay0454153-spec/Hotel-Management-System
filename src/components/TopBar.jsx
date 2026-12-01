import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Play, Square, Calculator, ArrowLeftRight, GlassWater, TrendingUp } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useLangStore } from '../store/langStore'
import { useSettingsStore } from '../store/settingsStore'

export function TopBar({ title, subtitle, actions }) {
  const { user } = useAuthStore()
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())
  const { lang, toggleLang } = useLangStore()
  const navigate = useNavigate()
  const [time, setTime] = useState(new Date())
  const [currentShift, setCurrentShift] = useState(null)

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

  const loadCurrentShift = async () => {
    try {
      const shift = await window.api.shifts.getCurrent()
      setCurrentShift(shift?.id ? shift : null)
    } catch (e) {
      // Silent fail - shift loading is not critical
    }
  }

  useEffect(() => {
    loadCurrentShift()
    window.addEventListener('shift-changed', loadCurrentShift)
    return () => window.removeEventListener('shift-changed', loadCurrentShift)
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
    if (!isNaN(bill) && !isNaN(given)) return given - bill
    return null
  })()

  // Pegs calculator logic — NaN-guarded: a cleared bottle-count input must
  // not poison the totals.
  const pegsPerBottle = bottleSize && pegSize ? (parseFloat(bottleSize) / parseFloat(pegSize)) : 0
  const bottleCountNum = Number.isFinite(parseFloat(bottleCount)) ? parseFloat(bottleCount) : 0
  const totalPegs = pegsPerBottle * bottleCountNum
  const mlRemaining = totalPegs && pegSize ? totalPegs * parseFloat(pegSize) : 0

  return (
    <header className="min-h-14 py-1.5 bg-white border-b border-gray-200 flex items-center px-3 sm:px-6 gap-x-4 gap-y-1.5 flex-wrap flex-shrink-0 shadow-sm">
      <div className="flex-1 min-w-0">
        <h1 className="text-base font-extrabold text-gray-900 leading-tight">{title}</h1>
        {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}

        {/* Shift Management — jumps to the End of Day screen (Daily Collection)
            where the full cash ritual lives: float, drawer position, settle. */}
        {shiftsOn && (currentShift ? (
          <button
            onClick={() => navigate('/reports', { state: { report: 'eod' } })}
            title="End of Day — collections & settle cash"
            className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-lg px-3 py-1.5 hover:bg-green-100 transition-colors"
          >
            <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            <span className="text-xs font-semibold text-green-700">Shift Open</span>
            <Square className="w-3.5 h-3.5 text-green-600" />
          </button>
        ) : (
          <button
            onClick={() => navigate('/reports', { state: { report: 'eod' } })}
            title="End of Day — start a shift"
            className="flex items-center gap-1.5 text-xs font-semibold bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 hover:bg-amber-100 transition-colors"
          >
            <Play className="w-3.5 h-3.5 text-amber-600" />
            <span className="text-amber-700">Open Shift</span>
          </button>
        ))}

        {/* Language Toggle */}
        <button
          onClick={toggleLang}
          className="flex items-center gap-1 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-lg overflow-hidden hover:bg-gray-100 transition-colors"
        >
          <span className={`px-2.5 py-1.5 transition-colors ${lang === 'en' ? 'bg-amber-500 text-white' : 'text-gray-600'}`}>EN</span>
          <span className={`px-2.5 py-1.5 transition-colors ${lang === 'mr' ? 'bg-amber-500 text-white' : 'text-gray-600'}`}>मर</span>
        </button>

        {/* Utility Tools */}
        <div ref={utilRef} className="relative flex items-center gap-1">
          {/* Calculator */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'calculator' ? null : 'calculator')}
            title="Calculator"
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all ${
              activeUtil === 'calculator' ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
            }`}
          >
            <Calculator size={15} />
          </button>
          {activeUtil === 'calculator' && (
            <div className="absolute top-10 right-0 w-[280px] bg-white border border-gray-200 rounded-xl shadow-xl p-4 z-[999]">
              <div className="text-[11px] font-bold text-gray-500 mb-2.5 uppercase tracking-wider">Calculator</div>
              <div className="bg-gray-900 rounded-lg px-3.5 py-2.5 text-right mb-2.5 min-h-[52px] flex flex-col justify-center">
                {calcOp && <div className="text-[11px] text-gray-500">{calcPrev} {calcOp}</div>}
                <div className={`${calcDisplay.length > 10 ? 'text-base' : 'text-[22px]'} font-bold text-white font-mono break-all`}>{calcDisplay}</div>
              </div>
              {[
                ['C', '⌫', '%', '÷'],
                ['7', '8', '9', '×'],
                ['4', '5', '6', '-'],
                ['1', '2', '3', '+'],
                ['00', '0', '.', '='],
              ].map((row, ri) => (
                <div key={ri} className="grid grid-cols-4 gap-1.5 mb-1.5">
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
                        className={`py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                          isEq ? 'bg-amber-500 text-black hover:bg-amber-600'
                          : isClear ? 'bg-red-100 text-red-600 hover:bg-red-200'
                          : isBack ? 'bg-gray-100 text-gray-900 hover:bg-gray-200'
                          : isOp ? 'bg-amber-100 text-gray-900 hover:bg-amber-200'
                          : 'bg-gray-50 text-gray-900 hover:bg-gray-100'
                        }`}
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
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all ${
              activeUtil === 'change' ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
            }`}
          >
            <ArrowLeftRight size={15} />
          </button>
          {activeUtil === 'change' && (
            <div className="absolute top-10 right-0 w-[280px] bg-white border border-gray-200 rounded-xl shadow-xl p-4 z-[999]">
              <div className="text-[11px] font-bold text-gray-500 mb-3 uppercase tracking-wider">Change Calculator</div>
              <div className="flex flex-col gap-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-gray-700 block mb-1">Bill Amount (₹)</label>
                  <input
                    type="number" placeholder="0" value={billAmt}
                    onChange={e => setBillAmt(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-base font-bold font-mono outline-none focus:border-amber-400"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-gray-700 block mb-1">Customer Gave (₹)</label>
                  <input
                    type="number" placeholder="0" value={givenAmt}
                    onChange={e => setGivenAmt(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-base font-bold font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className={`border rounded-xl p-3.5 text-center mt-1 ${
                  changeAmt === null ? 'bg-gray-50 border-gray-200' : changeAmt < 0 ? 'bg-red-100 border-red-600' : 'bg-green-50 border-green-600'
                }`}>
                  <div className="text-[11px] font-semibold text-gray-500 mb-1">
                    {changeAmt === null ? 'Enter amounts above' : changeAmt < 0 ? 'Short by' : 'Return Change'}
                  </div>
                  <div className={`text-[28px] font-bold font-mono ${
                    changeAmt === null ? 'text-gray-400' : changeAmt < 0 ? 'text-red-600' : 'text-green-700'
                  }`}>
                    {changeAmt === null ? '₹ —' : `₹ ${Math.abs(changeAmt).toFixed(2)}`}
                  </div>
                </div>
                <button
                  onClick={() => { setBillAmt(''); setGivenAmt('') }}
                  className="py-1.5 rounded-lg border border-gray-200 bg-gray-50 text-gray-500 text-xs font-semibold hover:bg-gray-100 transition-colors"
                >Clear</button>
              </div>
            </div>
          )}

          {/* Pegs Calculator */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'pegs' ? null : 'pegs')}
            title="Pegs Calculator"
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all ${
              activeUtil === 'pegs' ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
            }`}
          >
            <GlassWater size={15} />
          </button>
          {activeUtil === 'pegs' && (
            <div className="absolute top-10 right-0 w-[280px] bg-white border border-gray-200 rounded-xl shadow-xl p-4 z-[999]">
              <div className="text-[11px] font-bold text-gray-500 mb-3 uppercase tracking-wider">Pegs Calculator</div>
              <div className="mb-2.5">
                <label className="text-[11px] font-semibold text-gray-700 block mb-1">Bottle Size (ml)</label>
                <div className="flex gap-1.5 mb-1.5">
                  {['180','375','750','1000'].map(size => (
                    <button
                      key={size}
                      onClick={() => setBottleSize(size)}
                      className={`flex-1 py-1.5 rounded-lg border text-[11px] font-bold transition-colors ${
                        bottleSize === size ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 bg-gray-50 text-gray-500 hover:border-gray-300'
                      }`}
                    >{size}</button>
                  ))}
                </div>
              </div>
              <div className="mb-2.5">
                <label className="text-[11px] font-semibold text-gray-700 block mb-1">Peg Size (ml)</label>
                <div className="flex gap-1.5">
                  {['30','60','90','180'].map(size => (
                    <button
                      key={size}
                      onClick={() => setPegSize(size)}
                      className={`flex-1 py-1.5 rounded-lg border text-[11px] font-bold transition-colors ${
                        pegSize === size ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 bg-gray-50 text-gray-500 hover:border-gray-300'
                      }`}
                    >{size}</button>
                  ))}
                </div>
              </div>
              <div className="mb-3">
                <label className="text-[11px] font-semibold text-gray-700 block mb-1">Number of Bottles</label>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setBottleCount(prev => String(Math.max(1, (parseInt(prev) || 0) - 1)))}
                    className="w-8 h-8 rounded-lg border border-gray-200 bg-gray-50 text-lg font-bold text-gray-700 flex items-center justify-center hover:bg-gray-100 transition-colors"
                  >−</button>
                  <input
                    type="number" min="1" value={bottleCount}
                    onChange={e => setBottleCount(e.target.value)}
                    className="flex-1 py-1.5 border border-gray-200 rounded-lg text-base font-bold font-mono text-center outline-none focus:border-amber-400"
                  />
                  <button
                    onClick={() => setBottleCount(prev => String((parseInt(prev) || 0) + 1))}
                    className="w-8 h-8 rounded-lg border border-gray-200 bg-gray-50 text-lg font-bold text-gray-700 flex items-center justify-center hover:bg-gray-100 transition-colors"
                  >+</button>
                </div>
              </div>
              <div className="bg-gray-900 rounded-xl p-3.5">
                <div className="flex justify-between mb-2">
                  <span className="text-[11px] text-gray-400">Pegs per bottle</span>
                  <span className="text-[13px] font-bold text-white font-mono">{pegsPerBottle.toFixed(2)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-gray-700">
                  <span className="text-xs text-gray-300 font-semibold">Total pegs ({bottleCount} bottle{parseInt(bottleCount) > 1 ? 's' : ''})</span>
                  <span className="text-xl font-bold text-amber-500 font-mono">{totalPegs.toFixed(1)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Quick Stats */}
          <button
            onClick={() => setActiveUtil(activeUtil === 'stats' ? null : 'stats')}
            title="Quick Stats"
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all ${
              activeUtil === 'stats' ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
            }`}
          >
            <TrendingUp size={15} />
          </button>
          {activeUtil === 'stats' && (
            <div className="absolute top-10 right-0 w-[280px] bg-white border border-gray-200 rounded-xl shadow-xl p-4 z-[999]">
              <div className="flex justify-between items-center mb-3">
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Today's Summary</div>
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
                  className="px-2 py-0.5 rounded-lg border border-gray-200 bg-gray-50 text-[11px] font-semibold text-gray-500 hover:bg-gray-100 transition-colors"
                >↻ Refresh</button>
              </div>
              {statsLoading ? (
                <div className="text-center py-5 text-gray-400 text-xs">Loading...</div>
              ) : quickStats ? (
                <div className="flex flex-col gap-2">
                  <div className="bg-green-50 border border-green-200 rounded-xl p-3 flex justify-between items-center">
                    <div>
                      <div className="text-[11px] text-gray-500 font-semibold">Total Sales</div>
                      <div className="text-xl font-bold text-green-700 font-mono tabular-nums">₹{Number(quickStats.todayStats?.total_amount || 0).toLocaleString('en-IN')}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-gray-500 font-semibold">Bills</div>
                      <div className="text-xl font-bold text-green-700 tabular-nums">{quickStats.todayStats?.bill_count || 0}</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-2.5">
                      <div className="text-[11px] text-gray-500 font-semibold mb-0.5">Cash Received</div>
                      <div className="text-sm font-bold text-blue-700 font-mono tabular-nums">₹{Number(quickStats.todayStats?.cash_amount || 0).toLocaleString('en-IN')}</div>
                    </div>
                    <div className="bg-yellow-100 border border-yellow-300 rounded-lg p-2.5">
                      <div className="text-[11px] text-gray-500 font-semibold mb-0.5">Khata Pending</div>
                      <div className="text-sm font-bold text-yellow-600 font-mono tabular-nums">₹{Number(quickStats.todayStats?.khata_amount || 0).toLocaleString('en-IN')}</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { label: 'Active Tables', value: quickStats.dashData?.activeTables || 0, cls: 'bg-red-100 border-red-300 text-red-600' },
                      { label: 'KOT Pending', value: quickStats.dashData?.pendingKot || 0, cls: 'bg-amber-100 border-amber-200 text-amber-600' },
                      { label: 'Bar Pending', value: quickStats.dashData?.pendingBar || 0, cls: 'bg-violet-100 border-violet-300 text-violet-600' },
                    ].map(stat => (
                      <div key={stat.label} className={`border rounded-lg p-2 text-center ${stat.cls}`}>
                        <div className="text-[11px] text-gray-500 font-semibold mb-0.5">{stat.label}</div>
                        <div className="text-lg font-bold tabular-nums">{stat.value}</div>
                      </div>
                    ))}
                  </div>
                  {quickStats.dashData?.khataPending > 0 && (
                    <div className="bg-orange-50 border border-orange-200 rounded-lg px-2.5 py-2 flex justify-between items-center">
                      <span className="text-[11px] font-semibold text-orange-800">Total Khata Outstanding</span>
                      <span className="text-[13px] font-bold text-orange-700 font-mono tabular-nums">₹{Number(quickStats.dashData.khataPending).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="text-[11px] text-gray-400 text-center mt-0.5">Live data — click refresh to update</div>
                </div>
              ) : (
                <div className="text-center py-5 text-gray-400 text-xs">Click refresh to load stats</div>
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

    </header>
  )
}
