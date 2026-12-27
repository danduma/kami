import { useEffect, useState } from 'react'

/** Turns true only after the condition has held for a while, and false at once. */
export function useDelayed(condition: boolean, delay: number) {
  const [reached, setReached] = useState(false)
  useEffect(() => {
    if (!condition) return
    const timer = setTimeout(() => setReached(true), delay)
    return () => { clearTimeout(timer); setReached(false) }
  }, [condition, delay])
  return condition && reached
}

/** Stays true for a while after the condition ended, for what has to leave the screen first. */
export function useLingering(condition: boolean, time: number) {
  const [left, setLeft] = useState(!condition)
  useEffect(() => {
    if (condition) { setLeft(false); return }
    const timer = setTimeout(() => setLeft(true), time)
    return () => clearTimeout(timer)
  }, [condition, time])
  return condition || !left
}

// Opening the app always connects anew; that is not worth a notice.
export const reconnectNoticeDelay = 2000
