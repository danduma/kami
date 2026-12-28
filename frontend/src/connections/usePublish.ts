import { useEffect, useState } from 'react'
import { refusal, type Publication } from '../api/connectionCalls.ts'
import { publishText, type PublishWord } from './publishText.ts'

type Calls = { publication: (service: string, publisher: string, signal?: AbortSignal) => Promise<Publication>; publish: (service: string, publisher: string, digest: string) => Promise<{ url: string }> }

/** What the panel to publish a plugin knows and does, for the web and the phone. */
export function usePublish(calls: Calls, id: string, language: string, detail: (error: unknown) => string | undefined) {
  const [publication, setPublication] = useState<Publication>(), [typed, setTyped] = useState<string>()
  const [seen, setSeen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [url, setURL] = useState('')
  const word = (name: PublishWord, values?: Record<string, string | number>) => publishText(language, name, values)
  const explain = (failure: unknown) => refusal(detail(failure), word('failed'))
  const publisher = typed ?? publication?.publisher ?? ''
  // The name stands in the files, so they are read again when it changes.
  useEffect(() => {
    const call = new AbortController()
    const timer = setTimeout(() => {
      calls.publication(id, typed ?? '', call.signal).then(next => { if (!call.signal.aborted) { setPublication(next); setError('') } },
        failure => { if (!call.signal.aborted) setError(explain(failure)) })
    }, typed === undefined ? 0 : 400)
    return () => { clearTimeout(timer); call.abort() }
  }, [calls, id, typed])
  // Something new that looks private is looked at again.
  const found = JSON.stringify(publication?.findings)
  useEffect(() => setSeen(false), [found])
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await work() } catch (failure) { setError(explain(failure)) } finally { setBusy(false) }
  }
  return {
    publication, publisher, setPublisher: setTyped, seen, setSeen, busy, error, url, word, run,
    ready: !!publication && !!publisher.trim() && (seen || !publication.findings.length) && !busy,
    send: () => run(async () => { setURL((await calls.publish(id, publisher.trim(), publication!.digest)).url) }),
  }
}
