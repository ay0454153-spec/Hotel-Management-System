import React, { useState, useEffect } from 'react'
import { Modal } from './Modal'
import { Button } from './shared/Button'
import { Input } from './shared/Input'
import { Lock } from 'lucide-react'

// Owner/Transaction-PIN gate for destructive actions — the backend
// re-verifies via requireTxnPin (throttled per scope); this modal is just
// the prompt. When the owner has configured the separate transaction PIN
// that is what the gate expects — the copy reflects it automatically.
// `error` is driven by the parent: a failed IPC attempt keeps the modal
// open and shows the server error without burning a second dialog open.
export function PinConfirmModal({
  isOpen,
  onClose,
  onSubmit,          // (pin) => Promise — parent runs the IPC, sets error
  title,             // omit → picked from hasTxnPin (transaction vs owner)
  message,
  confirmLabel = 'Confirm',
  busy = false,
  error = '',
  approval = null,   // { kind, payload } — remote owner-approval alternative to the PIN
}) {
  const [pin, setPin] = useState('')
  const [txn, setTxn] = useState(null)
  const [cloudOn, setCloudOn] = useState(false)
  const [sent, setSent] = useState(null)   // { request_id } once posted
  const [askBusy, setAskBusy] = useState(false)
  const [askErr, setAskErr] = useState('')

  useEffect(() => {
    if (isOpen) { setPin(''); setSent(null); setAskErr(''); setAskBusy(false) }
    if (isOpen && !title) {
      window.api?.settings?.hasTxnPin?.()
        .then(r => setTxn(!!r?.configured))
        .catch(() => setTxn(false))
    }
    if (isOpen && approval) {
      window.api?.cloud?.status?.()
        .then(s => setCloudOn(!!s && s.status === 'online'))
        .catch(() => setCloudOn(false))
    }
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  const askOwner = async () => {
    if (askBusy || !approval) return
    setAskBusy(true); setAskErr('')
    try {
      const r = await window.api.cloud.requestApproval(approval)
      if (r?.success) setSent({ request_id: r.request_id })
      else setAskErr(r?.error || 'Request failed — use the PIN instead')
    } catch (e) {
      setAskErr(e.message || 'Request failed — use the PIN instead')
    }
    setAskBusy(false)
  }

  const resolvedTitle = title ?? (txn
    ? 'Transaction PIN required'
    : 'Owner PIN required')
  const resolvedMessage = message ?? (txn
    ? 'This action needs the transaction PIN (set up in Settings — not the login PIN).'
    : 'This action needs the owner PIN.')

  const submit = () => {
    if (busy || !/^\d{4}$/.test(pin)) return
    onSubmit(pin)
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={resolvedTitle} size="sm" onEnter={submit}>
      <div className="space-y-3 py-1">
        {resolvedMessage && <p className="text-sm text-gray-600">{resolvedMessage}</p>}
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <Input
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            autoFocus
            placeholder="4-digit PIN"
            value={pin}
            onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="text-center tracking-[0.4em] font-mono text-lg"
          />
        </div>
        {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
        <div className="flex gap-2 pt-1">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" className="flex-1" onClick={submit} disabled={busy || !/^\d{4}$/.test(pin)}>
            {busy ? 'Checking…' : confirmLabel}
          </Button>
        </div>
        {approval && cloudOn && !sent && (
          <div className="pt-1 border-t border-gray-100">
            <Button variant="secondary" className="w-full text-sky-700" onClick={askOwner} disabled={askBusy}>
              {askBusy ? 'Sending…' : 'Ask owner remotely'}
            </Button>
            <p className="text-[11px] text-gray-400 text-center mt-1">Owner approves on the portal — runs the action for you.</p>
          </div>
        )}
        {sent && (
          <div className="pt-2 border-t border-gray-100 text-center">
            <p className="text-sm font-semibold text-emerald-700">Request sent to owner</p>
            <p className="text-[11px] text-gray-500 mt-0.5">It will run automatically when approved. You can close this.</p>
          </div>
        )}
        {askErr && <p className="text-xs font-semibold text-red-600">{askErr}</p>}
      </div>
    </Modal>
  )
}
