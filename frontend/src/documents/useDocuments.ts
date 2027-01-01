import { useCallback, useEffect, useRef, useState } from 'react'
import { documentsAt, withPage, type DocumentLocation, type DocumentsPage, type KamiDocument } from './documents'

type Request = (path: string, init?: RequestInit) => Promise<DocumentsPage>

/** Keeps the list current while it is open. `awake` is false while the app is hidden. `request` must stay the same between renders, and so must `last`, which gives an answer from before to begin with. */
export function useDocuments(request: Request, place: string, awake: () => boolean, active = true, last?: (path: string) => DocumentsPage | undefined) {
  const [first] = useState(() => last?.(documentsAt(place, 0)))
  const [documents, setDocuments] = useState<KamiDocument[] | undefined>(() => first && withPage([], first.documents))
  const [locations, setLocations] = useState<DocumentLocation[] | undefined>(first && (first.locations ?? []))
  const [next, setNext] = useState<number>()
  const [error, setError] = useState(''), [loadingMore, setLoadingMore] = useState(false)
  const pages = useRef(1), latest = useRef(0)

  const load = useCallback(async () => {
    const turn = ++latest.current
    try {
      let shown: KamiDocument[] = [], offset: number | undefined = 0, found: DocumentLocation[] = []
      for (let page = 0; page < pages.current && offset !== undefined; page++) {
        const answer: DocumentsPage = await request(documentsAt(place, offset))
        found = answer.locations ?? []
        shown = withPage(shown, answer.documents)
        offset = answer.nextOffset
      }
      if (turn !== latest.current) return
      setDocuments(shown); setLocations(found); setNext(offset); setError('')
    } catch {
      if (turn === latest.current) setError('Could not load documents. Try again.')
    }
  }, [request, place])
  const more = useCallback(async () => {
    pages.current++
    setLoadingMore(true)
    try { await load() } finally { setLoadingMore(false) }
  }, [load])

  // Another place starts from its first page.
  useEffect(() => { const copy = last?.(documentsAt(place, 0)); pages.current = 1; setDocuments(copy && withPage([], copy.documents)); setNext(undefined); setError('') }, [place, last])
  useEffect(() => {
    if (!active) return
    void load()
    const timer = setInterval(() => { if (awake()) void load() }, 20_000)
    return () => { clearInterval(timer); latest.current++ }
  }, [active, awake, load])
  return { documents, locations, error, load, more: next === undefined ? undefined : more, loadingMore }
}
