import { useCallback, useMemo, useSyncExternalStore } from 'react'

/** Below this width Kami has a tab bar and shows one thing at a time. Above it there is a sidebar, and work can stand beside the chat. */
const small = typeof matchMedia === 'undefined' ? undefined : matchMedia('(max-width: 760px)')
const watch = (changed: () => void) => { small?.addEventListener('change', changed); return () => small?.removeEventListener('change', changed) }

/** Whether the window is at least this wide. */
export function useAtLeast(width: number) {
  const media = useMemo(() => matchMedia('(min-width: ' + width + 'px)'), [width])
  return useSyncExternalStore(useCallback(changed => { media.addEventListener('change', changed); return () => media.removeEventListener('change', changed) }, [media]), () => media.matches)
}

export const isWide = () => !small?.matches
export const useWide = () => useSyncExternalStore(watch, isWide)
