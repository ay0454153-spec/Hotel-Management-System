import React, { useEffect } from 'react'
import { useToast } from './Toast'

// Global listener for remote-approval outcomes. The agent executes the
// approved action server-side and emits cloud:approvalEvent — without this
// the requesting staff member would never learn what happened. Kind labels
// are business words, never internal channel names.
const KIND_LABEL = {
  bill_void: 'Bill void',
  bill_unvoid: 'Bill un-void',
  sales_return: 'Sales return',
  bill_regenerate: 'Bill reprint/cancel',
}

export function ApprovalToasts() {
  const toast = useToast()

  useEffect(() => {
    const off = window.api?.cloud?.onApprovalEvent?.((e) => {
      if (!e) return
      const label = KIND_LABEL[e.kind] || 'Request'
      const who = e.decided_by_name ? ` by ${e.decided_by_name}` : ''
      if (e.decision === 'rejected') {
        toast.warning(`${label} rejected${who}`, 5000)
      } else if (e.decision === 'approved' && e.ok) {
        toast.success(`${label} approved${who} — done`, 5000)
      } else if (e.decision === 'approved' && !e.ok) {
        toast.error(`${label} approved${who} but failed: ${e.error || 'unknown error'}`, 6000)
      }
    })
    return () => { if (typeof off === 'function') off() }
  }, [])

  return null
}
