import React, { useEffect, useState } from 'react'

// LAN client status strip. Polls the host's /api/hello every 5s via
// window.api.lan.ping(), tracks the deferred-mutation queue via
// lan.queueCount()/lan.onQueue, and hard-warns when two host PCs are
// beaconing on the same network — on the host itself too, since the
// beacon listener runs in both modes (main.js). Two hosts = two databases.
export function LanBanner() {
  const isClient = !!window.api?.lan?.isClient
  const [offline, setOffline] = useState(false)
  const [maintenance, setMaintenance] = useState(false)
  const [queued, setQueued] = useState(0)
  const [dualHost, setDualHost] = useState(false)

  useEffect(() => {
    let alive = true
    // Own hostname lets a HOST exclude its own beacon — 'dual' must mean
    // "another host is live". getModeConfig is LOCAL_ONLY so it resolves
    // on either mode.
    let selfHost = null
    window.api?.lan?.getModeConfig?.().then(r => { if (r && r.success) selfHost = r.hostname }).catch(() => {})

    const unQ = isClient ? (window.api.lan.onQueue?.((n) => { if (alive) setQueued(n) })) : null

    const check = async () => {
      try {
        // Dual-host detection runs on BOTH modes — a second host means
        // split data for everyone, not just for clients.
        try {
          const peers = await window.api.lan.peers?.()
          if (alive && peers) {
            const others = (peers.hosts || []).filter(h => !selfHost || h.id !== selfHost)
            setDualHost(!!peers.dual || others.length > 0)
          }
        } catch { /* beacon listener optional */ }
        if (!isClient) return
        const p = await window.api.lan.ping()
        if (!alive) return
        setOffline(!p.ok)
        setQueued(window.api.lan.queueCount?.() ?? 0)
        if (p.ok) {
          try {
            const m = await window.api.lan.maintenanceStatus()
            if (alive) setMaintenance(!!m?.maintenance)
          } catch { /* status read is best-effort */ }
        }
      } catch {
        if (alive && isClient) setOffline(true)
      }
    }
    check()
    const t = setInterval(check, 5000)
    return () => { alive = false; clearInterval(t); unQ && unQ() }
  }, [isClient])

  if (!dualHost && !(isClient && (offline || maintenance || queued > 0))) return null

  return (
    <div className={`fixed top-0 left-0 right-0 z-[9999] text-white text-xs font-semibold text-center py-1.5 px-3 flex items-center justify-center gap-2 shadow-md ${dualHost ? 'bg-red-600' : 'bg-amber-500'}`}>
      {dualHost ? (
        <span>{isClient
          ? 'Two host PCs detected on this network — data calls are paused. Shut one down, then continue.'
          : 'Two host PCs detected on this network — each is keeping its own database. Switch one to client mode.'}</span>
      ) : offline ? (
        <>
          <span className="inline-block w-2 h-2 rounded-full bg-white animate-pulse" />
          <span>Host PC not reachable — retrying…{queued > 0 ? ` (${queued} change${queued === 1 ? '' : 's'} will send on reconnect)` : ''}</span>
        </>
      ) : maintenance ? (
        <span>Host is in maintenance mode — actions are temporarily disabled.</span>
      ) : (
        <span>Sending {queued} queued change{queued === 1 ? '' : 's'}…</span>
      )}
    </div>
  )
}
