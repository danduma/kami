import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppRow } from '../apps/bridge'
import { knownNeeds, needsPath, needsRequest, type Need } from './needs.ts'

type Answer = { output?: { needs?: Need[] } }
/** What waits for the owner in their business, with the app that shows each. `now` changes when it is looked at again;
 *  false means that nobody looks. Without a business the Host has no such list. */
export function useNeeds(request: (path: string, init: { method: string; body: string }) => Promise<unknown>, apps: readonly AppRow[], now: number | boolean = true) {
  const [needs, setNeeds] = useState<Need[]>([]), ask = useRef(request)
  ask.current = request
  // With a minute as `now` it is read every ten of them.
  const turn = typeof now === 'number' ? Math.floor(now / 600_000) : now
  useEffect(() => {
    let left = false
    if (turn !== false) ask.current(needsPath, needsRequest).then(answer => { if (!left) setNeeds(knownNeeds(answer as Answer)) }, () => {})
    return () => { left = true }
  }, [turn])
  return useMemo(() => needs.flatMap(need => { const app = apps.find(row => row.shipped === need.app && row.published); return app ? [{ need, app }] : [] }), [needs, apps])
}
