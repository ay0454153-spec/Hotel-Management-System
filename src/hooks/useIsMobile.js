import { useState, useEffect } from 'react'

// useIsMobile — true below 768px (matches Tailwind `md:` breakpoint used
// across the responsive retrofit). Reactive: rotates/resizes re-render.
export function useIsMobile(breakpoint = 768) {
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < breakpoint
  )
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`)
    const update = () => setMobile(mq.matches)
    update()
    mq.addEventListener?.('change', update)
    return () => mq.removeEventListener?.('change', update)
  }, [breakpoint])
  return mobile
}
