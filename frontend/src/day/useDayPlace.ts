import { useEffect, useRef, useState } from 'react'
import { beginsHere, dayOf } from './day'

/** Where the day begins in a chat: after the message that was the last one when the owner came. It stays there while they write.
 *  Nothing if the owner wrote there today already, before it was opened. `ready` says that the chat can be seen, and `settled` that it comes from the server.
 *  What this device kept of it says where the day begins only until then. */
export function useDayPlace(ready: boolean, ownerAt: number | undefined, last: string | undefined, settled = true) {
  const [today, setToday] = useState(() => dayOf(Date.now())), place = useRef<{ day: number; after?: string }>(undefined)
  useEffect(() => {
    const look = () => { if (!document.hidden) setToday(dayOf(Date.now())) }, timer = setInterval(look, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [])
  // The messages come on the screen a moment after they are loaded.
  if (!ready || !last) return undefined
  if (!settled && place.current?.day !== today) return beginsHere(ownerAt, Date.now()) ? last : undefined
  if (place.current?.day !== today) place.current = { day: today, after: beginsHere(ownerAt, Date.now()) ? last : undefined }
  return place.current.after
}
