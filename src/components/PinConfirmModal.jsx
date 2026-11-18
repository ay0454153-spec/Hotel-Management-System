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
}) {
  const [pin, setPin] = useState('')
  const [txn, setTxn] = useState(null)

  useEffect(() => {
    if (isOpen) setPin('')
    if (isOpen && !title) {
      window.api?.settings?.hasTxnPin?.()
        .then(r => setTxn(!!r?.configured))
        .catch(() => setTxn(false))
    }
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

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
      </div>
    </Modal>
  )
}
