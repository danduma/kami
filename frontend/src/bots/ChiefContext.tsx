import { useEffect, useState, type ReactNode } from 'react'
import { ChiefStoreContext } from './chief'
import { ChiefStore } from './chiefStore'
import { chiefCopy, firstChief, isChiefKey, keepChief } from './chiefCopies'
export { useChief } from './chief'

export function ChiefProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new ChiefStore(firstChief(), keepChief, chiefCopy))
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (isChiefKey(event.key)) store.receive(event.newValue) }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [store])
  return <ChiefStoreContext.Provider value={store}>{children}</ChiefStoreContext.Provider>
}
/** Reports each time this page is shown again. */
export function onPageShown(listener: () => void) {
  const shown = () => { if (!document.hidden) listener() }
  document.addEventListener('visibilitychange', shown)
  return () => document.removeEventListener('visibilitychange', shown)
}
