import { useEffect, useState } from 'react'
import { useLocale } from '../locale'
import { seenIn, timeLeft, triedIn } from './changes'
import { usePages } from './usePages'
import { useSelf } from './useSelf'
import { selfText } from './words'
import './self.css'

/** A changed Kami goes away again unless the owner keeps it, so this is on every page. */
export function KeepBar() {
  const { language } = useLocale(), { store, self, error } = useSelf()
  const [left, setLeft] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const pages = usePages(self?.recovery?.running)
  const recovery = self?.recovery, waiting = recovery?.waiting, until = waiting?.until
  useEffect(() => {
    if (!until) return
    const look = () => setLeft(timeLeft(until, Date.now(), count => selfText(language, 'minutes', count)))
    look()
    const timer = setInterval(look, 1000)
    return () => clearInterval(timer)
  }, [until, language])
  useEffect(() => { if (!waiting) { setBusy(false); setProblem('') } }, [waiting])
  if (!store || !waiting && !recovery?.phase) return null
  async function act(what: () => Promise<unknown>) {
    setBusy(true); setProblem('')
    try { await what(); await store!.refresh() } catch (reason) { setProblem(reason instanceof Error ? reason.message : ''); setBusy(false) }
  }
  const change = self && triedIn(self), seen = change && seenIn(change, 'web'), app = seen?.app && selfText(language, seen.app)
  return <div className="keep-bar" role="status">
    <span>{recovery?.phase || error ? selfText(language, 'restarting') : selfText(language, 'trying', left)}</span>
    {waiting && !recovery?.phase && !error && seen && <p><strong>{change.title}</strong> {seen.at === 'nowhere' ? selfText(language, 'sameAll') : seen.at === 'elsewhere' ? selfText(language, 'seeThere', app + (seen.where ? ' – ' + seen.where : ''))
      : pages.off ? selfText(language, 'pagesOff') : pages.old ? selfText(language, 'oldPage') : seen.where && selfText(language, 'lookHere', seen.where)}
      {seen.at === 'here' && (pages.off || pages.old) && <> <button type="button" className="text-button" onClick={pages.show}>{selfText(language, pages.off ? 'showHere' : 'loadAgain')}</button></>}</p>}
    {waiting && !recovery?.phase && !error && <div>
      <button type="button" className="model-secondary" disabled={busy} onClick={() => void act(store.calls.back)}>{selfText(language, 'back')}</button>
      <button type="button" className="primary-button" disabled={busy} onClick={() => void act(() => store.calls.keep(recovery!.running))}>{selfText(language, 'keep')}</button>
    </div>}
    {problem && <p className="feedback" role="alert">{selfText(language, 'problem', problem)}</p>}
  </div>
}
