import React, { useState, useEffect } from 'react'
import { Modal } from './Modal'
import { Button } from './shared/Button'
import { Input } from './shared/Input'
import { Lock } from 'lucide-react'

// Owner-PIN gate for destructive actions — the backend re-verifies via
// requireOwnerPin (throttled per scope); this modal is just the prompt.
// `error` is driven by the parent: a failed IPC attempt keeps the modal
// open and shows the server error ("Incorrect owner PIN", "Too many
// attempts…") without burning a second dialog open.
export function PinConfirmModal({
  isOpen,
  onClose,
  onSubmit,          // (pin) => Promise — parent runs the IPC, sets error
  title = 'Owner PIN required',
  message,
  confirmLabel = 'Confirm',
  busy = false,
  error = '',
}) {
  const [pin, setPin] = useState('')

  useEffect(() => {
    if (isOpen) setPin('')
  }, [isOpen])

  const submit = () => {
    if (busy || !/^\d{4}$/.test(pin)) return
    onSubmit(pin)
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="sm" onEnter={submit}>
      <div className="space-y-3 py-1">
        {message && <p className="text-sm text-gray-600">{message}</p>}
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <Input
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            autoFocus
            placeholder="4-digit owner PIN"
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
