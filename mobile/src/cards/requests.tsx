import { createContext, useContext, useEffect, useState, type ComponentRef, type RefObject } from 'react'
import type { LayoutChangeEvent, ScrollView } from 'react-native'
import { useStable } from '../../../frontend/src/useStable'
import { RequestFinder } from './requestFinder'

const Requests = createContext<RequestFinder | undefined>(undefined)
export const RequestPlaces = Requests.Provider

/** Tells the chat where the card of this request is. The card must stand directly in the thread.
 *  A message also stands for the `inner` requests in it, given with spaces between them. */
export function useRequestPlace(id?: string, inner = '') {
  const finder = useContext(Requests), all = [id, ...inner.split(' ')].filter(Boolean).join(' ')
  useEffect(() => all ? () => all.split(' ').forEach(id => finder?.gone(id)) : undefined, [finder, all])
  return all && finder ? (event: LayoutChangeEvent) => { const { y } = event.nativeEvent.layout; all.split(' ').forEach(id => finder.placed(id, y)) } : undefined
}

/** `above` is the height of what floats over the top of the chat. `jumped` hears where the chat was moved to. */
export function useReveal(scroll: RefObject<ComponentRef<typeof ScrollView> | null>, wanted: string | undefined, above: number, found: () => void, jumped?: (y: number) => void) {
  const show = useStable((y: number) => { requestAnimationFrame(() => { const top = Math.max(0, y - above); scroll.current?.scrollTo({ y: top, animated: false }); jumped?.(top) }) })
  const done = useStable(found), [finder] = useState(() => new RequestFinder(show, done))
  useEffect(() => { finder.want(wanted) }, [finder, wanted])
  return finder
}
