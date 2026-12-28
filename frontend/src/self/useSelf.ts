import { createContext, useContext, useSyncExternalStore } from 'react'
import type { SelfStore } from './changes.ts'

export const SelfContext = createContext<SelfStore | undefined>(undefined)
const nothing = { error: false }
const quiet = () => () => {}
/** The changes to Kami itself. Without a store, as in a preview, there are none. */
export function useSelf() {
  const store = useContext(SelfContext)
  const { self, error } = useSyncExternalStore(store?.subscribe ?? quiet, store?.get ?? (() => nothing)) as { self?: ReturnType<SelfStore['get']>['self']; error: boolean }
  return { store, self, error }
}
