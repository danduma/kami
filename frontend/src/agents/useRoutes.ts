import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { RouteNotice, RoutesManager } from './RoutesManager'
import { useAgents } from './useAgents'

export const useRoutesManager = (): RoutesManager | undefined => useAgents()?.routes

const noNotices: RouteNotice[] = []

/** The choices of harness for one chat, or for the account without `chat`, kept current while shown.
 *  Without `enabled` nothing is read. */
export function useRoutes(chat = '', enabled = true) {
  const manager = useRoutesManager(), key = 'routes/' + chat
  useEffect(() => enabled ? manager?.watch(chat) : undefined, [manager, chat, enabled])
  const subscribe = useCallback((changed: () => void) => manager?.subscribe(key, changed) ?? (() => {}), [manager, key])
  const view = useSyncExternalStore(subscribe, () => manager?.view(chat))
  const problem = useSyncExternalStore(subscribe, () => manager?.problem(chat) ?? '')
  const waiting = useSyncExternalStore(subscribe, () => chat ? manager?.waiting(chat) : undefined)
  return { manager, view, problem, waiting }
}

export function useRouteNotices() {
  const manager = useRoutesManager()
  return useSyncExternalStore(useCallback((changed: () => void) => manager?.subscribe('notices', changed) ?? (() => {}), [manager]), () => manager?.notices ?? noNotices)
}
