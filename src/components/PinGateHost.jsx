import React from 'react'
import { PinConfirmModal } from './PinConfirmModal'
import { usePinGateStore } from '../store/pinGateStore'

// Global owner-PIN modal — mounted once in AppShell. Any permGate'd IPC call
// answered with code 'PIN_REQUIRED' lands here via permPin(); the entered
// PIN retries the pending call. Server re-verifies every attempt (throttled).
export function PinGateHost() {
  const pending = usePinGateStore(s => s.pending)
  const error = usePinGateStore(s => s.error)
  const busy = usePinGateStore(s => s.busy)
  const submit = usePinGateStore(s => s.submit)
  const cancel = usePinGateStore(s => s.cancel)

  return (
    <PinConfirmModal
      isOpen={!!pending}
      onClose={cancel}
      onSubmit={submit}
      title="Owner approval required"
      message="This action needs the owner PIN."
      error={error}
      busy={busy}
    />
  )
}
