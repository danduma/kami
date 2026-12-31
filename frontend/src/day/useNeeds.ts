import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppRow } from '../apps/bridge'
import { knownNeeds, needsPath, needsRequest, type Need } from './needs.ts'

type Answer = { output?: { needs?: Need[] } }
/** What waits for the owner in their business, with the app that shows each. `now` changes when it is looked at again;
 *  false means that nobody looks. Without a business the Host has no such list. */
export function useNeeds(request: (path: string, init: { method: string; body: string }) => Promise<unknown>, apps: readonly AppRow[], now: number | boolean = true, /** What it was the last time. */ first?: Need[], onRead?: (needs: Need[]) => void) {
  const [needs, setNeeds] = useState<Need[]>(first ?? []), ask = useRef(request), told = useRef(onRead)
  ask.current = request; told.current = onRead
  // With a minute as `now` it is read every ten of them.
  const turn = typeof now === 'number' ? Math.floor(now / 600_000) : now
  useEffect(() => {
    let left = false
    if (turn !== false) ask.current(needsPath, needsRequest).then(answer => { if (left) return; const next = knownNeeds(answer as Answer); setNeeds(next); told.current?.(next) }, () => { if (!left) told.current?.([]) })
    return () => { left = true }
  }, [turn])
  return useMemo(() => needs.flatMap(need => { const app = apps.find(row => row.shipped === need.app && row.published); return app ? [{ need, app }] : [] }), [needs, apps])
}
