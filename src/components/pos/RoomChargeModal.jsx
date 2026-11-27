import React, { useEffect, useState } from 'react'
import { BedDouble, Search, Check } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { fmtPrice } from './posUtils'

/**
 * Charge-to-room stay picker — the POS half of the ?pos= LAN lane.
 * Lists in-house stays from the lodging PC; on confirm the main process
 * posts the bill to the stay's folio FIRST (idempotent 'bills:<id>' key),
 * then settles it locally as method='room'. See electron/ipc/lodging.js.
 */
export function RoomChargeModal({ isOpen, onClose, billId, amount, currency = '₹', onCharged }) {
  const [stays, setStays] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setPicked(null); setQuery(''); setError(null)
    setLoading(true)
    window.api.lodging.chargeableStays('')
      .then(r => {
        if (r?.success) setStays(r.stays || [])
        else setError(r?.error || 'Could not load rooms')
      })
      .catch(() => setError('Lodging PC unreachable'))
      .finally(() => setLoading(false))
  }, [isOpen])

  const q = query.trim().toLowerCase()
  const shown = q
    ? stays.filter(s => String(s.room).toLowerCase().includes(q) || (s.guest_name || '').toLowerCase().includes(q) || (s.code || '').toLowerCase().includes(q))
    : stays

  const confirm = async () => {
    if (!picked || busy) return
    setBusy(true); setError(null)
    try {
      const res = await window.api.lodging.chargeBillToRoom({ billId, stayId: picked.id, guestConfirmed: true })
      if (res?.success) { onCharged?.(res); return }
      setError(res?.error || 'Charge failed')
    } catch (e) {
      setError(e.message || 'Charge failed')
    } finally { setBusy(false) }
  }

  return (
    <Modal
      isOpen={isOpen} onClose={onClose}
      title={`Charge to Room — ${fmtPrice(amount, currency)}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{'Cancel'}</Button>
          <Button onClick={confirm} loading={busy} disabled={!picked}>
            {picked ? `Charge ${fmtPrice(amount, currency)} to room ${picked.room}` : 'Pick a room'}
          </Button>
        </>
      }
    >
      <div className="relative mb-2">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="Search room or guest…" autoFocus
          className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
        />
      </div>

      {error && <p className="text-[12px] text-red-600 font-semibold mb-2">{error}</p>}
      {loading && <p className="text-[12px] text-gray-500 py-6 text-center">Loading in-house rooms…</p>}
      {!loading && !error && shown.length === 0 && (
        <p className="text-[12px] text-gray-500 py-6 text-center">
          {stays.length === 0 ? 'No in-house stays on the lodging PC.' : 'No match.'}
        </p>
      )}

      <div className="max-h-[260px] overflow-y-auto -mx-1">
        {shown.map(s => (
          <button
            key={s.id}
            onClick={() => setPicked(s)}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border-2 mb-1.5 text-left transition-colors ${
              picked?.id === s.id ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200 hover:border-emerald-300 bg-white'
            }`}
          >
            <span className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
              picked?.id === s.id ? 'bg-emerald-500 text-white' : 'bg-gray-100 text-gray-500'
            }`}>
              <BedDouble className="w-4.5 h-4.5" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-extrabold text-gray-900">Room {s.room}</span>
              <span className="block text-[11px] text-gray-500 truncate">{s.guest_name || s.code}</span>
            </span>
            {Number(s.balance_paise) > 0 && (
              <span className="text-[11px] font-bold text-amber-600">₹{(s.balance_paise / 100).toFixed(0)} due</span>
            )}
            {picked?.id === s.id && <Check className="w-4 h-4 text-emerald-600 flex-shrink-0" />}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-gray-400 mt-2">The guest pays this on the room folio at checkout — no money in this drawer.</p>
    </Modal>
  )
}
