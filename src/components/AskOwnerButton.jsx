import React, { useEffect, useState } from 'react'
import { CloudCog } from 'lucide-react'

// "Ask owner remotely" — the remote-approval path inside PIN dialogs.
// Posts cloud:requestApproval through the host's agent; the owner decides
// in the portal and the action executes server-side. Renders nothing when
// the agent isn't online — the PIN stays the fallback everywhere.
export function AskOwnerButton({ kind, payload, onSent, compact = false }) {
  const [online, setOnline] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    window.api?.cloud?.status?.()
      .then(s => { if (live) setOnline(!!s && s.status === 'online') })
      .catch(() => {})
    return () => { live = false }
  }, [])

  if (!online) return null
  if (sent) {
    return (
      <p className={`text-center font-semibold text-emerald-700 ${compact ? 'text-[11px]' : 'text-xs'}`}>
        Sent to owner — runs automatically when approved
      </p>
    )
  }

  const ask = async () => {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const r = await window.api.cloud.requestApproval({ kind, payload })
      if (r?.success) { setSent(true); onSent && onSent(r.request_id) }
      else setErr(r?.error || 'Request failed')
    } catch (e) {
      setErr(e.message || 'Request failed')
    }
    setBusy(false)
  }

  return (
    <div>
      <button
        type="button"
        onClick={ask}
        disabled={busy}
        className={`w-full flex items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-700 font-bold hover:bg-sky-100 disabled:opacity-50 transition-colors ${compact ? 'px-2 py-1.5 text-[11px]' : 'px-3 py-2 text-xs'}`}
      >
        <CloudCog className="w-3.5 h-3.5" />
        {busy ? 'Sending…' : 'Ask owner remotely'}
      </button>
      {err && <p className="text-[10px] font-semibold text-red-600 mt-1 text-center">{err}</p>}
    </div>
  )
}
