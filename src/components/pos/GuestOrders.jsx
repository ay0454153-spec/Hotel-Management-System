import React, { useCallback, useEffect, useState } from 'react'
import { Bell, QrCode, Check, X, RefreshCw, Printer } from 'lucide-react'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { useAuthStore } from '../../store/authStore'

// GuestOrders — table-QR ordering inbox for the staff.
//
// Guests order from their phones (public/guest PWA on the LAN); each order
// lands as a pending `guest_orders` row. Staff sees a badge on the bell,
// opens the inbox, and Approve/Declines:
//
//   Approve → mint the REAL order via the existing pipeline — same channels
//   the POS uses (orders.create | orders.addItems → kot.create / bar.create
//   split by each line's stored station route) — with `guest-<id>-*`
//   idempotency keys so a double-click or second approver replays instead
//   of duplicating. Then guest:setStatus('accepted') so the guest's status
//   page flips to confirmed.
//
//   Decline → guest:setStatus('rejected'); nothing hits orders/KOT.
//
// The bell also hosts the "Table QRs" sheet — prints the per-table scan
// codes (URL minted server-side; the secret never reaches the renderer).

const stripRoute = ({ route, ...line }) => line

export function GuestOrders({ currency = '₹' }) {
  const toast = useToast()
  const user = useAuthStore(s => s.user)
  const [requests, setRequests] = useState([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(0)          // request id currently being decided
  const [showQr, setShowQr] = useState(false)
  const [qrData, setQrData] = useState(null)   // {base, tables:[{table_number,url,qr}]}

  const load = useCallback(async () => {
    try {
      const r = await window.api.guest.listPending()
      if (r?.success) setRequests(r.requests || [])
    } catch (_) { /* transient — next ping retries */ }
  }, [])

  useEffect(() => {
    load()
    // Live: guest:order emits service-changed + guest-order; the 15s poll is
    // the belt for any missed push.
    const offSvc = window.api.service?.onChanged?.(load)
    const offGuest = window.api.guest?.onGuestOrder?.((p) => {
      load()
      toast?.info?.(`Guest order — Table ${p?.table_id ?? ''}: ${p?.count ?? ''} items`)
    })
    const iv = setInterval(load, 15000)
    return () => {
      clearInterval(iv)
      if (typeof offSvc === 'function') offSvc()
      if (typeof offGuest === 'function') offGuest()
    }
  }, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------- decide
  const approve = async (req) => {
    if (busy) return
    setBusy(req.id)
    try {
      const items = (req.items || []).map(stripRoute)
      const key = `guest-${req.id}`

      // Order: append to the table's live order, or create a fresh one.
      let orderId = null
      const live = await window.api.orders.getActiveByTable(req.table_id)
      if (live?.id) {
        orderId = live.id
        const r = await window.api.orders.addItems(orderId, items, `${key}-items`)
        if (!r?.success) throw new Error(r?.error || 'Could not add items')
      } else {
        const r = await window.api.orders.create({
          table_id: req.table_id,
          user_id: user?.id,           // orders.create binds user_id raw — undefined breaks sql.js
          order_type: 'dine_in',
          items,
          notes: req.notes ? `[guest] ${req.notes}` : 'guest QR order',
          idempotency_key: `${key}-order`,
        })
        if (!r?.success) throw new Error(r?.error || 'Could not create order')
        orderId = r.orderId
      }

      // Station tickets — route was resolved server-side when the guest
      // ordered (category print_kot/print_bar, liquor fallback).
      const forTicket = (route) => items
        .filter(i => i.route === route || i.route === 'both')
        .map(stripRoute)
      const kotItems = forTicket('kot')
      const barItems = forTicket('bar')
      if (kotItems.length) {
        const r = await window.api.kot.create({
          order_id: orderId, table_id: req.table_id, items: kotItems,
          idempotency_key: `${key}-kot`,
        })
        if (!r?.success) throw new Error(r?.error || 'KOT failed')
      }
      if (barItems.length) {
        const r = await window.api.bar.create({
          order_id: orderId, table_id: req.table_id, bartender_id: null,
          items: barItems, idempotency_key: `${key}-bar`,
        })
        if (!r?.success) throw new Error(r?.error || 'BOT failed')
      }

      await window.api.guest.setStatus(req.id, 'accepted', orderId)
      toast?.success?.(`Table ${req.table_number} — sent to ${kotItems.length && barItems.length ? 'kitchen & bar' : barItems.length ? 'bar' : 'kitchen'}`)
      setRequests(rs => rs.filter(r => r.id !== req.id))
    } catch (e) {
      toast?.error?.(e.message || 'Approve failed')
    } finally {
      setBusy(0)
    }
  }

  const reject = async (req) => {
    if (busy) return
    setBusy(req.id)
    try {
      await window.api.guest.setStatus(req.id, 'rejected')
      setRequests(rs => rs.filter(r => r.id !== req.id))
      toast?.info?.(`Table ${req.table_number} — request declined`)
    } finally {
      setBusy(0)
    }
  }

  // ------------------------------------------------------------- QR sheet
  const openQr = async () => {
    setQrData(null)
    setShowQr(true)
    const r = await window.api.guest.tableQrData()
    if (r?.success) setQrData(r)
    else { setShowQr(false); toast?.error?.(r?.error || 'QR data failed') }
  }

  const printQr = () => {
    document.body.classList.add('guest-qr-printing')
    window.print()
    // print fires beforeafterprint unreliably in Electron — drop the flag on
    // a short delay; leaving it would blank the app visually.
    setTimeout(() => document.body.classList.remove('guest-qr-printing'), 800)
  }

  const ago = (ts) => {
    const m = Math.max(0, Math.round((Date.now() - new Date(String(ts).replace(' ', 'T'))) / 60000))
    return m <= 0 ? 'just now' : `${m}m ago`
  }

  return (
    <>
      <button
        onClick={() => { load(); setOpen(true) }}
        title={requests.length ? `${requests.length} guest order request(s)` : 'Guest QR orders'}
        className={`relative px-2.5 py-1.5 border text-[11px] font-bold rounded-lg flex items-center gap-1 transition-colors flex-shrink-0 ${
          requests.length
            ? 'bg-amber-500 border-amber-500 text-white animate-pulse'
            : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300 hover:text-amber-700'
        }`}
      >
        <Bell className="w-3.5 h-3.5" /> Guests
        {requests.length > 0 && (
          <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[9px] font-extrabold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">
            {requests.length}
          </span>
        )}
      </button>

      {/* Print-scope CSS — with .guest-qr-printing on <body>, only the QR sheet renders. */}
      <style>{`
        @media print {
          body.guest-qr-printing * { visibility: hidden !important; }
          body.guest-qr-printing .guest-qr-sheet, body.guest-qr-printing .guest-qr-sheet * { visibility: visible !important; }
          body.guest-qr-printing .guest-qr-sheet { position: fixed !important; inset: 0 !important; background: white !important; }
          body.guest-qr-printing .guest-qr-noprint { display: none !important; }
        }
      `}</style>

      <Modal isOpen={open} onClose={() => setOpen(false)} title="Guest order requests" size="lg">
        <div className="flex flex-col gap-3 -mx-1">
          {requests.length === 0 ? (
            <div className="text-center py-8 text-gray-400 text-sm">
              No pending requests — table QRs let guests order from their own phone.
            </div>
          ) : requests.map(req => (
            <div key={req.id} className="border border-gray-200 rounded-xl p-3 bg-gray-50/60">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-gray-900">Table {req.table_number}</span>
                  {req.floor_name && <span className="text-[10px] font-bold text-gray-400 uppercase">{req.floor_name}</span>}
                </div>
                <span className="text-[10px] font-semibold text-gray-400">{ago(req.created_at)}</span>
              </div>
              <div className="flex flex-col gap-0.5 mb-2">
                {req.items.map((l, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span className="text-gray-700"><b className="tabular-nums">{l.quantity}×</b> {l.name}</span>
                    <span className="text-gray-500 tabular-nums">{currency}{(l.quantity * l.unit_price).toFixed(0)}</span>
                  </div>
                ))}
              </div>
              {req.notes && <div className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2 py-1 mb-2">📝 {req.notes}</div>}
              <div className="flex items-center justify-between">
                <span className="text-sm font-extrabold text-gray-900 tabular-nums">{currency}{req.total.toFixed(0)}</span>
                <div className="flex gap-2">
                  <button
                    onClick={() => reject(req)} disabled={busy === req.id}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-white border border-gray-300 text-gray-600 hover:bg-gray-100 disabled:opacity-40"
                  >
                    <X className="w-3 h-3 inline -mt-0.5" /> Decline
                  </button>
                  <button
                    onClick={() => approve(req)} disabled={busy === req.id}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {busy === req.id ? 'Sending…' : <><Check className="w-3 h-3 inline -mt-0.5" /> Approve & send</>}
                  </button>
                </div>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between pt-1 border-t border-gray-100">
            <span className="text-[10px] text-gray-400">Approved items go straight to KOT/BOT on the table's bill.</span>
            <button
              onClick={openQr}
              className="px-2.5 py-1.5 bg-white border border-gray-200 text-gray-600 text-[11px] font-bold rounded-lg flex items-center gap-1 hover:border-amber-300 hover:text-amber-700"
            >
              <QrCode className="w-3.5 h-3.5" /> Table QRs
            </button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={showQr} onClose={() => setShowQr(false)} title="Table QR codes — print & place" size="2xl">
        <div className="guest-qr-sheet">
          <div className="flex items-center justify-between mb-3 guest-qr-noprint">
            <p className="text-xs text-gray-500">Guests scan → menu opens → they order → you approve here. WiFi required.</p>
            <button
              onClick={printQr}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold rounded-lg flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
          </div>
          {!qrData ? (
            <div className="text-center py-10 text-gray-400 text-sm flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin" /> Generating…
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3">
              {qrData.tables.map(t => (
                <div key={t.table_id} className="border border-gray-200 rounded-xl p-2.5 text-center break-inside-avoid">
                  <div className="text-sm font-extrabold text-gray-900 mb-1.5">Table {t.table_number}</div>
                  {t.qr
                    ? <img src={t.qr} alt={`QR table ${t.table_number}`} className="w-full aspect-square object-contain" />
                    : <div className="w-full aspect-square grid place-items-center text-[10px] text-gray-400 border border-dashed rounded">QR unavailable</div>}
                  <div className="text-[8px] text-gray-400 mt-1 break-all">{t.url}</div>
                  {t.floor_name && <div className="text-[9px] font-bold text-gray-500 uppercase">{t.floor_name}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </>
  )
}
