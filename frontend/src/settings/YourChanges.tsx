import { useState } from 'react'
import { useLocale } from '../locale'
import { ChangeFacts } from '../self/ChangeCard'
import { canSwitch, factory, isOver, type SelfChange } from '../self/changes'
import { useSelf } from '../self/useSelf'
import { selfText, type SelfKey } from '../self/words'
import '../self/self.css'

export function YourChanges({ onChat }: { onChat: (chat: string) => void }) {
  const { language } = useLocale(), { store, self, error } = useSelf(), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const say = (key: SelfKey, name?: string) => selfText(language, key, name)
  async function act(what: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setProblem('')
    try { await what() } catch (reason) { setProblem(say('problem', reason instanceof Error ? reason.message : '')) }
    finally { setBusy(false); void store?.refresh() }
  }
  const recovery = self?.recovery, calls = store?.calls
  const nameOf = (id: string) => id === factory ? say('original') : recovery?.versions.find(version => version.id === id)?.title || id
  return <section className="your-changes"><h2 className="settings-section-title">{say('page')}</h2>
    {error && !self && <p className="feedback" role="alert">{say('loadFailed')} <button type="button" className="text-button" onClick={() => void store?.refresh()}>{say('again')}</button></p>}
    {self && !self.available && <p className="model-muted">{say(self.problem ? 'silent' : 'missing')}</p>}
    {self?.resting && <p className="change-notice">{say('paused')} <button type="button" className="model-secondary" disabled={busy} onClick={() => void act(calls!.resume)}>{say('resume')}</button></p>}
    {self?.behind && <p className="change-notice">{say('behind')} <button type="button" className="model-secondary" disabled={busy} onClick={() => void act(calls!.update)}>{say('bring')}</button></p>}
    {self && !self.changes.length && self.available && <p className="model-muted">{say('none')}</p>}
    {!!self?.changes.length && <ul className="change-list">{self.changes.map(change => <Row key={change.id} change={change} busy={busy} act={act} onChat={self.chat ? () => onChat(self.chat!) : undefined} />)}</ul>}
    {self?.changes.some(canSwitch) && <p className="model-muted">{say('switchHint')}</p>}
    {problem && <p className="feedback" role="alert">{problem}</p>}
    {recovery && <>
      <h3>{say('versions')}</h3>
      <dl className="change-versions">
        <dt>{say('now')}</dt><dd>{nameOf(recovery.running)}</dd>
        {recovery.waiting && <><dt>{say('before')}</dt><dd>{nameOf(recovery.waiting.before)}</dd></>}
      </dl>
      {recovery.running !== factory && !recovery.phase && <Confirm label={say('back')} question={say('goBackAsk')} busy={busy} act={() => act(calls!.back)} />}
      <h3>{say('lost')}</h3>
      <p className="model-muted">{say('lostHint')}</p>
      {recovery.code && <Code code={recovery.code} />}
    </>}
  </section>
}

function Row({ change, busy, act, onChat }: { change: SelfChange; busy: boolean; act: (what: () => Promise<unknown>) => Promise<void>; onChat?: () => void }) {
  const { language } = useLocale(), { store } = useSelf(), title = change.title || change.request
  const words = change.said || change.plan
  return <li>
    <div className="change-head"><span><strong>{title}</strong><small>{selfText(language, change.state)}{change.reason ? ' · ' + change.reason : ''}</small></span>
      {canSwitch(change) && <label className="proactive-switch"><input type="checkbox" role="switch" aria-label={selfText(language, 'on') + ': ' + title} checked={!!change.on} disabled={busy} onChange={event => void act(() => store!.calls.edit(change.id, event.target.checked ? 'on' : 'off'))} /><span aria-hidden="true" /></label>}</div>
    {words && <details><summary>{selfText(language, 'details')}</summary><p>{words}</p><ChangeFacts change={change} /></details>}
    {!isOver(change) && <div className="change-actions">
      {onChat && <button type="button" className="text-button" onClick={onChat}>{selfText(language, 'open')}</button>}
      {change.state !== 'installing' && <button type="button" className="text-button" disabled={busy} onClick={() => void act(() => store!.calls.edit(change.id, 'stop'))}>{selfText(language, 'stop')}</button>}
    </div>}
  </li>
}

function Confirm({ label, question, busy, act }: { label: string; question: string; busy: boolean; act: () => Promise<void> }) {
  const { t } = useLocale(), [asked, setAsked] = useState(false)
  if (!asked) return <div><button type="button" className="model-secondary" disabled={busy} onClick={() => setAsked(true)}>{label}</button></div>
  return <div className="change-notice" role="alertdialog" aria-label={question}><span>{question}</span>
    <button type="button" className="model-secondary" onClick={() => setAsked(false)}>{t('Cancel')}</button>
    <button type="button" className="primary-button" disabled={busy} onClick={() => { setAsked(false); void act() }}>{label}</button></div>
}

function Code({ code }: { code: string }) {
  const { language } = useLocale(), [shown, setShown] = useState(false), [copied, setCopied] = useState(false)
  return <div className="change-code"><span>{selfText(language, 'code')}</span>{shown ? <><code>{code}</code>
    <button type="button" className="text-button" onClick={() => { void navigator.clipboard.writeText(code).then(() => setCopied(true), () => {}) }}>{selfText(language, copied ? 'copied' : 'copy')}</button></>
    : <button type="button" className="text-button" onClick={() => setShown(true)}>{selfText(language, 'show')}</button>}</div>
}
