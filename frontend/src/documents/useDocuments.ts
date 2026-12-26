import { useCallback, useEffect, useRef, useState } from 'react'
import { documentsAt, withPage, type DocumentsPage, type KamiDocument } from './documents'

type Request = (path: string, init?: RequestInit) => Promise<DocumentsPage>

/** Keeps the list current while it is open. `awake` is false while the app is hidden. `request` must stay the same between renders. */
export function useDocuments(request: Request, awake: () => boolean, active = true) {
  const [documents, setDocuments] = useState<KamiDocument[]>()
  const [next, setNext] = useState<number>()
  const [error, setError] = useState(''), [loadingMore, setLoadingMore] = useState(false)
  const pages = useRef(1), latest = useRef(0)

  const load = useCallback(async () => {
    const turn = ++latest.current
    try {
      let shown: KamiDocument[] = [], offset: number | undefined = 0
      for (let page = 0; page < pages.current && offset !== undefined; page++) {
        const answer: DocumentsPage = await request(documentsAt(offset))
        shown = withPage(shown, answer.documents)
        offset = answer.nextOffset
      }
      if (turn !== latest.current) return
      setDocuments(shown); setNext(offset); setError('')
    } catch {
      if (turn === latest.current) setError('Could not load documents. Try again.')
    }
  }, [request])
  const more = useCallback(async () => {
    pages.current++
    setLoadingMore(true)
    try { await load() } finally { setLoadingMore(false) }
  }, [load])

  useEffect(() => {
    if (!active) return
    void load()
    const timer = setInterval(() => { if (awake()) void load() }, 20_000)
    return () => { clearInterval(timer); latest.current++ }
  }, [active, awake, load])
  return { documents, error, load, more: next === undefined ? undefined : more, loadingMore }
}
