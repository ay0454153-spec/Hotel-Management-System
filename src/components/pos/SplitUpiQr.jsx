import { useEffect, useRef, useState } from 'react'
import { fmtPrice } from './posUtils'

// Per-split-row UPI QR — each UPI row fetches a QR encoding ITS amount so the
// customer can scan and pay exactly that split. Display-only; the payment is
// recorded on confirm via billing:completePayment.
export function SplitUpiQr({ billId, amount, currency }) {
  const [qr, setQr] = useState(null)
  const timer = useRef(null)

  useEffect(() => {
    const amt = Number(amount)
    if (!billId || !Number.isFinite(amt) || amt <= 0) {
      setQr(null)
      return
    }
    // Debounce — the amount input changes per keystroke.
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      window.api.billing.getUpiQr(billId, amt)
        .then(r => setQr(r && r.success ? r : { error: r?.error || 'QR unavailable', code: r?.code }))
        .catch(e => setQr({ error: e.message }))
    }, 350)
    return () => clearTimeout(timer.current)
  }, [billId, amount])

  if (!(Number(amount) > 0)) return null

  const notConfigured = qr?.code === 'UPI_NOT_CONFIGURED' || /not configured/i.test(qr?.error || '')

  return (
    <div className="mt-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-2">
      <div className="flex items-center gap-3">
        {qr?.dataUrl ? (
          <img src={qr.dataUrl} alt="UPI QR" className="w-40 h-40 rounded bg-white p-1 border border-gray-200 shrink-0" />
        ) : (
          <div className="w-40 h-40 rounded bg-white border border-gray-200 shrink-0 flex items-center justify-center text-[10px] text-gray-400 text-center px-1.5">
            {qr?.error ? 'QR unavailable' : 'Generating QR…'}
          </div>
        )}
        <div className="min-w-0">
          <div className="text-[12px] font-bold text-indigo-800">Scan to pay {fmtPrice(Number(amount), currency)}</div>
          {qr?.dataUrl ? (
            <>
              <div className="text-[10px] text-gray-500 mt-0.5">Verify in the UPI app before confirming</div>
              {qr.upiId && <div className="text-[10px] text-gray-400 mt-0.5 truncate">{qr.upiId}</div>}
            </>
          ) : notConfigured ? (
            <div className="text-[10px] font-semibold text-amber-700 mt-0.5">
              UPI ID not configured — set it in Settings → UPI &amp; eBill
            </div>
          ) : qr?.error ? (
            <div className="text-[10px] font-semibold text-red-600 mt-0.5">{qr.error}</div>
          ) : (
            <div className="text-[10px] text-gray-500 mt-0.5">Verify in the UPI app before confirming</div>
          )}
        </div>
      </div>
    </div>
  )
}
