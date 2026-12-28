import { useState } from 'react'
import { useLocale } from '../locale'
import { ChangeFacts } from '../self/ChangeCard'
import { canSwitch, composing, factory, goodVersions, isOver, type SelfChange } from '../self/changes'
import { useSelf } from '../self/useSelf'
import { selfText, type SelfKey } from '../self/words'
import '../self/self.css'

export function YourChanges({ onChat }: { onChat: (chat: string) => void }) {
  const { language } = useLocale(), { store, self, error } = useSelf(), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [looked, setLooked] = useState(false)
  const say = (key: SelfKey, name?: string) => selfText(language, key, name)
  async function act(what: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setProblem('')
    try { await what() } catch (reason) { setProblem(say('problem', reason instanceof Error ? reason.message : '')) }
    finally { setBusy(false); void store?.refresh() }
  }
  const recovery = self?.recovery, calls = store?.calls, others = recovery ? goodVersions(recovery) : []
  const nameOf = (id: string) => recovery?.versions.find(version => version.id === id)?.title || (id === factory ? say('original') : id)
  return <section className="your-changes"><h2 className="settings-section-title">{say('page')}</h2>
    {error && !self && <p className="feedback" role="alert">{say('loadFailed')} <button type="button" className="text-button" onClick={() => void store?.refresh()}>{say('again')}</button></p>}
    {self && !self.available && <p className="model-muted">{say(self.problem ? 'silent' : 'missing')}</p>}
    {self?.resting && <p className="change-notice">{say('paused')} <button type="button" className="model-secondary" disabled={busy} onClick={() => void act(calls!.resume)}>{say('resume')}</button></p>}
    {self?.behind && !recovery?.newer && <p className="change-notice">{say('behind')} <button type="button" className="model-secondary" disabled={busy} onClick={() => void act(calls!.update)}>{say('bring')}</button></p>}
    {self && !self.changes.length && self.available && <p className="model-muted">{say('none')}</p>}
    {!!self?.changes.length && <ul className="change-list">{self.changes.map(change => <Row key={change.id} change={change} busy={busy} act={act} onChat={self.chat ? () => onChat(self.chat!) : undefined} />)}</ul>}
    {self?.changes.some(canSwitch) && <p className="model-muted">{say('switchHint')}</p>}
    {problem && <p className="feedback" role="alert">{problem}</p>}
    {recovery && <>
      <h3>{say('versions')}</h3>
      <dl className="change-versions"><dt>{say('now')}</dt><dd>{nameOf(recovery.running)}</dd></dl>
      {recovery.newer ? !composing(self!) && <div className="change-notice"><span>{say('newer')}<small>{say('updateHint')}</small></span><button type="button" className="primary-button" disabled={busy} onClick={() => void act(calls!.update)}>{say('update')}</button></div>
        : recovery.published && <div>{looked ? <p className="model-muted" role="status">{say('newest')}</p> : <button type="button" className="model-secondary" disabled={busy} onClick={() => void act(async () => { await calls!.look(); setLooked(true) })}>{say('look')}</button>}</div>}
      {!recovery.waiting && !recovery.phase && others.length > 0 && <details className="change-others"><summary>{say('others')}</summary>
        <ul>{others.map(version => <li key={version.id}><span>{nameOf(version.id)}{version.made && <small>{new Date(version.made).toLocaleDateString(language)}</small>}</span><Confirm label={say('back')} name={nameOf(version.id)} question={say('goBackAsk')} busy={busy} act={() => act(() => calls!.choose(version.id))} /></li>)}</ul></details>}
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

function Confirm({ label, name, question, busy, act }: { label: string; /** What it is about, for a screen reader. */ name: string; question: string; busy: boolean; act: () => Promise<void> }) {
  const { t } = useLocale(), [asked, setAsked] = useState(false)
  if (!asked) return <button type="button" className="model-secondary" aria-label={label + ': ' + name} disabled={busy} onClick={() => setAsked(true)}>{label}</button>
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
