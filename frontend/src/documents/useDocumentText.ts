import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { DocumentText, type TextRequest } from './text'

/** The text of an open document. `request` must stay the same between renders. */
export function useDocumentText(id: string, request: TextRequest, awake: () => boolean) {
  const document = useMemo(() => new DocumentText(id, request), [id, request])
  useEffect(() => {
    void document.read()
    // An agent may be writing in it right now.
    const timer = setInterval(() => { if (awake()) void document.read() }, 4000)
    return () => { clearInterval(timer); document.close() }
  }, [document, awake])
  return { document, state: useSyncExternalStore(document.subscribe, document.get) }
}
