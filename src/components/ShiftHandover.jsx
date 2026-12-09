import React, { useState, useEffect, useRef } from 'react'
import { Clock, ArrowRightLeft, AlertTriangle } from 'lucide-react'
import { Modal } from './Modal'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from './Toast'

// INR note denominations for the drawer count — same grid as EOD settle.
const DENOMS = [500, 200, 100, 50, 20, 10, 5]
// Only drawer-owners get the handover prompt — cashiers/kitchen just bill.
const TAKEOVER_ROLES = ['owner', 'manager']
// Mirrors autoShiftLabel() in electron/ipc/shifts.js — 3pm splits the crews.
const autoLabel = () => (new Date().getHours() < 15 ? 'Morning' : 'Evening')

/**
 * Shift follows the login. When an owner/manager logs in:
 *  - an open shift owned by someone else → takeover prompt (count & settle,
 *    or skip and let the previous manager's shift keep running)
 *  - no shift at all → one-tap start with the carried float prefilled
 * Cashier/kitchen logins never see this — decided.current keys each
 * (user, shift) pair so a skipped prompt stays skipped for that login.
 */
export function ShiftHandover() {
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  // Clients with shift tracking off never see start/takeover prompts.
  const shiftsOn = useSettingsStore(s => s.shiftsEnabled())
  const toast = useToast()

  const [mode, setMode] = useState(null)   // 'takeover' | 'start' | null
  const [shift, setShift] = useState(null)
  const [stats, setStats] = useState(null)
  const [denoms, setDenoms] = useState({})
  const [taken, setTaken] = useState('')
  const [notes, setNotes] = useState('')
  const [floatIn, setFloatIn] = useState('')
  const [busy, setBusy] = useState(false)
  const decided = useRef(null)

  useEffect(() => {
    if (!user) { decided.current = null; setMode(null); return }
    if (!TAKEOVER_ROLES.includes(user.role)) return
    if (!shiftsOn) return
    let cancelled = false
    const run = async () => {
      try {
        const cur = await window.api.shifts.getCurrent()
        if (cancelled) return
        const key = `${user.id}:${cur?.id || 'none'}`
        if (decided.current === key) return
        if (cur?.id && cur.opened_by === user.id) { decided.current = key; return }
        decided.current = key
        if (cur?.id) {
          setShift(cur)
          setDenoms({}); setTaken(''); setNotes('')
          try { setStats(await window.api.shifts.getStats(cur.id)) } catch { setStats(null) }
          setMode('takeover')
        } else {
          try {
            const lf = await window.api.shifts.lastFloat()
            setFloatIn(lf?.carried > 0 ? String(Math.round(lf.carried)) : '')
          } catch { setFloatIn('') }
          setMode('start')
        }
      } catch (_) { /* shifts API unavailable — never block a login */ }
    }
    run()
    // Manual re-entry — EOD's "Take over" button replays the same check for a
    // manager who skipped the login prompt (or never got one mid-session).
    const reopen = () => { decided.current = null; run() }
    window.addEventListener('shift-handover-open', reopen)
    return () => { cancelled = true; window.removeEventListener('shift-handover-open', reopen) }
  }, [user, shiftsOn])

  // ---------- takeover settle math (same ledger as EOD) ----------
  const opening = Number(shift?.opening_cash || 0)
  const expected = opening + Number(stats?.cash_sales || 0) - Number(stats?.cash_expenses || 0)
  // Typing any value — even 0 — asserts a real count, so a genuinely
  // empty drawer is recordable instead of silently matching expected.
  // Negatives clamp to 0 at read time (number inputs still accept '-').
  const anyCounted = Object.values(denoms).some(v => String(v).trim() !== '')
  const denomTotal = DENOMS.reduce((s, d) => s + d * Math.max(0, parseInt(denoms[d], 10) || 0), 0)
  const counted = anyCounted ? denomTotal : expected
  const variance = counted - expected
  const takenN = Math.max(0, parseFloat(taken) || 0)
  const carried = Math.max(0, counted - takenN)
  const takenTooHigh = taken !== '' && takenN > counted
  const hoursOpen = shift?.opening_time
    ? Math.max(0, (Date.now() - new Date(String(shift.opening_time).replace(' ', 'T'))) / 3600000)
    : 0

  const doTakeover = async () => {
    if (!shift?.id) return
    setBusy(true)
    // Re-fetch at confirm — the takeover prompt may have sat open while
    // billing continued; the carry freezes into the next shift's float.
    let fresh = stats
    try { fresh = await window.api.shifts.getStats(shift.id) } catch (_) {}
    const freshExpected = opening + Number(fresh?.cash_sales || 0) - Number(fresh?.cash_expenses || 0)
    const freshCounted = anyCounted ? denomTotal : freshExpected
    const freshVariance = freshCounted - freshExpected
    const freshCarried = Math.max(0, freshCounted - takenN)
    if (taken !== '' && takenN > freshCounted) { toast.error('Take-home is more than the counted cash'); setBusy(false); return }
    const r = await window.api.shifts.close(shift.id, {
      closed_by: user.id,
      closing_cash: freshCounted,
      expected_closing_cash: freshExpected,
      cash_variance: freshVariance,
      cash_withdrawn: takenN,
      cash_carried: freshCarried,
      shift_notes: notes.trim() || `Handover to ${user.name}`,
      cash_denoms: DENOMS.map(d => ({ d, n: parseInt(denoms[d], 10) || 0 })).filter(x => x.n > 0),
      // The incoming manager owns the successor shift from this second.
      next_opened_by: user.id,
      next_shift_name: autoLabel(),
      next_opening_cash: freshCarried,
    })
    setBusy(false)
    if (!r?.success) { toast.error(r?.error || 'Handover failed'); return }
    toast.success(`${autoLabel()} shift is yours — ${currency}${freshCarried.toFixed(0)} float in drawer`)
    setMode(null); setShift(null)
    window.dispatchEvent(new Event('shift-changed'))
  }

  const doStart = async () => {
    setBusy(true)
    const r = await window.api.shifts.open({
      opened_by: user.id,
      shift_name: autoLabel(),
      opening_cash: Math.max(0, parseFloat(floatIn) || 0),
      notes: '',
    })
    setBusy(false)
    if (!r?.success) { toast.error(r?.error || 'Could not open the shift'); return }
    toast.success(`${autoLabel()} shift started — ${currency}${Math.max(0, parseFloat(floatIn) || 0).toFixed(0)} float`)
    setMode(null)
    window.dispatchEvent(new Event('shift-changed'))
  }

  const skip = () => { setMode(null); setShift(null) }

  if (!shiftsOn) return null

  // ---------- start prompt ----------
  if (mode === 'start') {
    return (
      <Modal isOpen onClose={skip} title="Start your shift" size="sm"
        footer={<>
          <button onClick={skip} className="px-4 py-2 rounded-lg text-sm font-bold text-gray-500 hover:bg-gray-100 transition-colors">Not now</button>
          <button onClick={doStart} disabled={busy}
            className="px-6 py-2 rounded-lg bg-amber-500 text-white text-sm font-extrabold hover:bg-amber-600 disabled:opacity-50 transition-colors">
            {busy ? 'Starting…' : `Start ${autoLabel()} shift`}
          </button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600">No shift is running. Opening cash in the drawer:</p>
          <div className="flex items-stretch border-2 border-gray-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-amber-400">
            <span className="px-3 flex items-center text-lg font-extrabold text-gray-400 bg-gray-50 border-r border-gray-200">{currency}</span>
            <input value={floatIn} onChange={e => setFloatIn(e.target.value)} inputMode="decimal" autoFocus
              onKeyDown={e => { if (e.key === 'Enter') doStart() }}
              placeholder="0" className="flex-1 px-3 py-2.5 text-xl font-extrabold tabular-nums focus:outline-none" />
          </div>
          <p className="text-[11px] text-gray-400">Pre-filled from the last carry — adjust if the drawer differs.</p>
        </div>
      </Modal>
    )
  }

  // ---------- takeover prompt ----------
  if (mode === 'takeover' && shift) {
    return (
      <Modal isOpen onClose={skip} onEnter={doTakeover} size="lg"
        title={<span className="flex items-center gap-2"><ArrowRightLeft className="w-4 h-4 text-amber-500" />Take over the drawer</span>}
        footer={<>
          <button onClick={skip} className="px-4 py-2 rounded-lg text-sm font-bold text-gray-500 hover:bg-gray-100 transition-colors">
            Skip — keep {shift.opened_by_name || 'their'} shift
          </button>
          <button onClick={doTakeover} disabled={busy || takenTooHigh}
            className="px-6 py-2 rounded-lg bg-amber-500 text-white text-sm font-extrabold hover:bg-amber-600 disabled:opacity-50 transition-colors">
            {busy ? 'Settling…' : `Count & take over`}
          </button>
        </>}>
        <div className="space-y-3">
          {/* Outgoing shift card */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 px-4 py-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-extrabold text-gray-800">
                {shift.opened_by_name || 'Someone'}'s {shift.shift_name || 'shift'}
              </span>
              <span className="flex items-center gap-1 text-[11px] font-bold text-gray-500">
                <Clock className="w-3 h-3" />{hoursOpen.toFixed(1)}h running
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <div className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-100">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">Sales</div>
                <div className="text-sm font-extrabold tabular-nums text-gray-800">{currency}{Number(stats?.total_sales || 0).toFixed(0)}</div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-100">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">Bills</div>
                <div className="text-sm font-extrabold tabular-nums text-gray-800">{stats?.bill_count ?? '—'}</div>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-100">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">Expected drawer</div>
                <div className="text-sm font-extrabold tabular-nums text-emerald-700">{currency}{expected.toFixed(0)}</div>
              </div>
              {(stats?.open_orders || 0) > 0 && (
                <div className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-100">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-600">Open tables</div>
                  <div className="text-sm font-extrabold tabular-nums text-amber-700">{stats.open_orders}</div>
                </div>
              )}
              {(stats?.pending_khata_count || 0) > 0 && (
                <div className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-100">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-600">Khata pending</div>
                  <div className="text-sm font-extrabold tabular-nums text-amber-700">{currency}{Number(stats.pending_khata_total || 0).toFixed(0)}</div>
                </div>
              )}
            </div>
            {(stats?.pours || []).length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {stats.pours.slice(0, 5).map(p => (
                  <span key={p.item_name} className="px-2 py-0.5 rounded bg-white border border-amber-100 text-[10px] font-bold text-gray-600">
                    {p.item_name} ×{Number(p.qty).toFixed(p.qty % 1 ? 1 : 0)}
                  </span>
                ))}
                {stats.pours.length > 5 && <span className="text-[10px] font-bold text-gray-400">+{stats.pours.length - 5} more</span>}
              </div>
            )}
          </div>

          {/* Drawer count */}
          <div>
            <div className="text-xs font-extrabold text-gray-600 mb-1.5">Count the drawer — leave blank if it matches expected</div>
            <div className="grid grid-cols-7 gap-1.5">
              {DENOMS.map(d => (
                <div key={d} className="text-center">
                  <div className="text-[10px] font-extrabold text-gray-500 mb-0.5">{currency}{d}</div>
                  <input type="number" min="0" value={denoms[d] ?? ''} inputMode="numeric"
                    onChange={e => setDenoms(p => ({ ...p, [d]: e.target.value }))}
                    className="w-full px-1 py-1.5 text-center text-sm font-bold border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-xs">
              <span className="font-bold text-gray-500">Counted: <span className="text-gray-800 tabular-nums">{currency}{counted.toFixed(0)}</span></span>
              <span className={`font-extrabold tabular-nums ${variance === 0 ? 'text-emerald-600' : variance > 0 ? 'text-sky-600' : 'text-red-600'}`}>
                {variance === 0 ? 'matches' : `${variance > 0 ? '+' : ''}${currency}${variance.toFixed(0)}`}
              </span>
            </div>
          </div>

          {/* Take-home + notes */}
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <div className="text-xs font-extrabold text-gray-600 mb-1">Take-home (cash removed)</div>
              <div className="flex items-stretch border border-gray-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-amber-400">
                <span className="px-2.5 flex items-center text-sm font-extrabold text-gray-400 bg-gray-50 border-r border-gray-200">{currency}</span>
                <input value={taken} onChange={e => setTaken(e.target.value)} inputMode="decimal" placeholder="0"
                  className="flex-1 px-2.5 py-1.5 text-sm font-bold tabular-nums focus:outline-none" />
              </div>
              {takenTooHigh && <div className="mt-1 text-[11px] font-bold text-red-600 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />More than the drawer holds</div>}
            </div>
            <div className="w-40">
              <div className="text-xs font-extrabold text-gray-600 mb-1">You carry</div>
              <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-sm font-extrabold text-emerald-700 tabular-nums">{currency}{carried.toFixed(0)}</div>
            </div>
          </div>
          <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Handover note (optional)"
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
        </div>
      </Modal>
    )
  }

  return null
}
