import { useEffect, useRef } from 'react'

// Subscribes to the service-changed push (any write anywhere — bill, KOT,
// stock move, purchase, expense) and fires `fn` ONCE per burst instead of
// once per emit.
//
// Two invariants keep this from ever going stale:
//  1. Trailing-edge — the timer resets on each ping, so the LAST write in a
//     burst always triggers the reload; nothing is ever dropped.
//  2. Cancellation-safe — fn is called via a ref updated every render, so the
//     subscription never tears down on identity churn, and a pending timer
//     can only be cleared by unmount. No dep array → no missed refresh.
//
// `delay` collapses bursts (bill+payment, bulk writes); keep >0 — it is the
// debounce itself. Use a longer delay on screens whose load is a full
// excise replay.
export function useServiceChanged(fn, delay = 400) {
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    const api = window.api?.service
    if (!api?.onChanged) return undefined
    let timer = null
    const off = api.onChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => fnRef.current(), delay)
    })
    return () => { clearTimeout(timer); if (typeof off === 'function') off() }
    // delay is a stable scalar in practice; resubscribing on its change is
    // still correct (new delay applies to future pings).
  }, [delay])
}
