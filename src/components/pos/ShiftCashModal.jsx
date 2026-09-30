import React, { useState, useEffect } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { Input } from '../shared/Input'
import { useToast } from '../Toast'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { fmtPrice } from './posUtils'
import { AlertTriangle, CheckCircle, Banknote } from 'lucide-react'

// Note denominations for the cash counter (Indian tender, in use).
const DENOMS = [500, 200, 100, 50, 20, 10]

// Shift open + day-close cash settlement.
// OPEN: opening float prefilled from yesterday's carried cash.
// CLOSE: settlement ladder — opening + cash sales = expected; counted cash
// (manual or note-wise); cash taken home; remainder stays as next float.
export function ShiftCashModal({ isOpen, onClose, onChanged }) {
  const toast = useToast()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const fmt = (v) => fmtPrice(v, currency)

  const [loading, setLoading] = useState(true)
  const [shift, setShift] = useState(null)
  const [stats, setStats] = useState(null)
  const [busy, setBusy] = useState(false)

  // open-mode fields
  const [floatIn, setFloatIn] = useState('')
  // close-mode fields
  const [counted, setCounted] = useState('')
  const [countDirty, setCountDirty] = useState(false) // manual edit overrides denom total
  const [taken, setTaken] = useState('')
  const [notes, setNotes] = useState('')
  const [denoms, setDenoms] = useState({})
  const [showDenoms, setShowDenoms] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setLoading(true); setBusy(false)
    setFloatIn(''); setCounted(''); setCountDirty(false)
    setTaken(''); setNotes(''); setDenoms({}); setShowDenoms(false)
    setStats(null)
    ;(async () => {
      try {
        const cur = await window.api.shifts.getCurrent()
        setShift(cur?.id ? cur : null)
        if (cur?.id) {
          const st = await window.api.shifts.getStats(cur.id)
          setStats(st)
        } else {
          const lf = await window.api.shifts.lastFloat()
          setFloatIn(lf?.carried > 0 ? String(Math.round(lf.carried)) : '')
        }
      } catch (e) { console.error('shift modal load:', e) }
      setLoading(false)
    })()
  }, [isOpen])

  // Note counter → counted cash (until the user types over it).
  useEffect(() => {
    if (countDirty) return
    const total = DENOMS.reduce((s, d) => s + d * (Number(denoms[d]) || 0), 0)
    if (total > 0) setCounted(String(total))
    else if (showDenoms && !countDirty) setCounted('')
  }, [denoms, countDirty, showDenoms])

  const opening = Number(shift?.opening_cash || 0)
  const cashSales = Number(stats?.cash_sales || 0)
  const cashExpenses = Number(stats?.cash_expenses || 0)
  const expected = opening + cashSales - cashExpenses
  const countedN = parseFloat(counted) || 0
  const variance = countedN - expected
  const takenN = parseFloat(taken) || 0
  const carried = countedN - takenN
  const takenTooHigh = taken !== '' && takenN > countedN

  const doOpen = async () => {
    setBusy(true)
    try {
      const r = await window.api.shifts.open({
        opened_by: user?.id,
        shift_name: 'Day Shift',
        opening_cash: parseFloat(floatIn) || 0,
        notes: '',
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to open shift'); setBusy(false); return }
      toast.success('Shift opened')
      onChanged?.()
      onClose()
    } catch (e) { toast.error(e.message); setBusy(false) }
  }

  const doClose = async () => {
    if (!counted) { toast.error('Enter the counted cash'); return }
    if (takenTooHigh) { toast.error('Cash taken home is more than the counted cash'); return }
    setBusy(true)
    try {
      const r = await window.api.shifts.close(shift.id, {
        closed_by: user?.id,
        closing_cash: countedN,
        expected_closing_cash: expected,
        cash_variance: variance,
        cash_withdrawn: takenN,
        cash_carried: Math.max(0, carried),
        shift_notes: notes,
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to close shift'); setBusy(false); return }
      toast.success(`Shift closed · ₹${Math.max(0, carried).toFixed(0)} left in drawer`)
      onChanged?.()
      onClose()
    } catch (e) { toast.error(e.message); setBusy(false) }
  }

  const row = (label, value, cls = 'text-gray-900') => (
    <div className="flex justify-between text-sm">
      <span className="text-gray-600">{label}</span>
      <span className={`font-bold tabular-nums ${cls}`}>{value}</span>
    </div>
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={shift ? 'Close shift — cash settlement' : 'Open shift'}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          {shift ? (
            <Button onClick={doClose} disabled={busy || !counted || takenTooHigh || loading}
              className="bg-red-600 hover:bg-red-700">
              {busy ? 'Closing…' : 'Close shift'}
            </Button>
          ) : (
            <Button onClick={doOpen} disabled={busy || loading}>
              {busy ? 'Opening…' : 'Open shift'}
            </Button>
          )}
        </>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center h-32">
          <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        </div>
      ) : shift ? (
        <div className="space-y-3 py-1">
          {/* Settlement ladder */}
          <div className="bg-gray-50 rounded-lg p-3 space-y-1.5">
            {row('Shift started', shift.opening_time ? String(shift.opening_time).slice(11, 16) : '—')}
            {row('Bills', String(stats?.bill_count ?? 0))}
            {row('Total sales', fmt(stats?.total_sales || 0))}
            <div className="border-t border-gray-200 my-1" />
            {row('Opening float', fmt(opening))}
            {row('Cash sales', fmt(cashSales))}
            {cashExpenses > 0 && row('Cash expenses', `− ${fmt(cashExpenses)}`, 'text-rose-600')}
            {row('Expected in drawer', fmt(expected), 'text-amber-700')}
          </div>

          {/* Counted cash + optional note-wise counter */}
          <div className="border border-gray-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wide text-gray-500">Counted cash</span>
              <button
                onClick={() => setShowDenoms(v => !v)}
                className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 hover:bg-amber-100"
              >
                {showDenoms ? 'Hide notes' : 'Count by notes'}
              </button>
            </div>
            {showDenoms && (
              <div className="grid grid-cols-3 gap-1.5">
                {DENOMS.map(d => (
                  <div key={d} className="flex items-center gap-1 bg-white border border-gray-200 rounded px-1.5 py-1">
                    <Banknote className="w-3 h-3 text-gray-400 flex-shrink-0" />
                    <span className="text-[10px] font-bold text-gray-500 w-7">₹{d}</span>
                    <span className="text-[10px] text-gray-400">×</span>
                    <input
                      type="number" min="0" inputMode="numeric"
                      value={denoms[d] || ''}
                      onChange={e => { setCountDirty(false); setDenoms(prev => ({ ...prev, [d]: e.target.value })) }}
                      className="w-full min-w-0 text-xs font-bold text-center outline-none"
                      placeholder="0"
                    />
                  </div>
                ))}
              </div>
            )}
            <input
              type="number" min="0" autoFocus
              value={counted}
              onChange={e => { setCounted(e.target.value); setCountDirty(true) }}
              onKeyDown={e => { if (e.key === 'Enter' && counted && !taken) setTaken('') }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base font-extrabold text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Cash counted in drawer"
            />
            {counted && (
              <div className={`flex items-center justify-between text-sm font-bold ${variance < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                <span className="flex items-center gap-1">
                  {variance < 0 ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle className="w-3.5 h-3.5" />}
                  {variance < 0 ? 'Shortfall' : 'Excess'}
                </span>
                <span className="tabular-nums">{fmt(Math.abs(variance))}</span>
              </div>
            )}
          </div>

          {/* Cash home vs drawer carry-over */}
          <div className="border border-gray-200 rounded-lg p-3 space-y-2">
            <span className="text-xs font-extrabold uppercase tracking-wide text-gray-500">Take home / keep for tomorrow</span>
            <Input
              label="Cash taken home (₹)"
              type="number" min="0"
              value={taken}
              onChange={e => setTaken(e.target.value)}
              placeholder="0 = keep everything in drawer"
            />
            {takenTooHigh && (
              <div className="text-[11px] font-bold text-red-600">Can't take more than the counted cash.</div>
            )}
            {counted && !takenTooHigh && (
              <div className="flex items-center justify-between bg-violet-50 border border-violet-200 rounded-lg px-3 py-2">
                <span className="text-xs font-bold text-violet-700">Left in drawer — tomorrow's float</span>
                <span className="text-sm font-extrabold text-violet-700 tabular-nums">{fmt(Math.max(0, carried))}</span>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-gray-500">Notes (optional)</label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none resize-none"
              rows={2}
              placeholder="Shortfall reason, change owed, anything…"
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3 py-1">
          <p className="text-xs text-gray-600">
            No shift is open. Enter the cash float you'll start the day with — it's
            prefilled from the cash left in the drawer yesterday (editable).
          </p>
          <Input
            label="Opening float (₹)"
            type="number" min="0" autoFocus
            value={floatIn}
            onChange={e => setFloatIn(e.target.value)}
            onEnter={doOpen}
            placeholder="0"
          />
          {floatIn !== '' && parseFloat(floatIn) > 0 && (
            <div className="text-[11px] text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              This becomes part of tonight's expected cash: expected = float + cash sales.
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
