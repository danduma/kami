import { useEffect, useRef, useState, type ReactNode } from 'react'
import { TopicIcon } from './TopicIcon'
import { useLocale } from '../locale'
import type { Topic } from './topic'

function SmallDialog({ title, busy, close, children }: { title: string; busy: boolean; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="archive-dialog rename-dialog" aria-labelledby="small-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClick={event => {
      if (event.target !== event.currentTarget || busy) return
      const box = event.currentTarget.getBoundingClientRect()
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close()
    }}><h2 id="small-dialog-title">{title}</h2>{children}</dialog>
}

/** Asks for one name, and stays open with the reason when it cannot be saved. */
export function NameDialog({ title, label, initial = '', problem, save, close }: { title: string; label: string; initial?: string; problem: string | ((error: unknown) => string); save: (name: string) => Promise<unknown>; close: () => void }) {
  const { t } = useLocale(), input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(initial), [busy, setBusy] = useState(false), [failed, setFailed] = useState('')
  useEffect(() => { input.current?.focus(); input.current?.select() }, [])
  return <SmallDialog title={t(title)} busy={busy} close={close}><form onSubmit={event => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true); setFailed('')
    save(name.trim()).then(close, error => { setFailed(typeof problem === 'string' ? problem : problem(error)); setBusy(false) })
  }}>
    <label htmlFor="chat-title">{t(label)}</label>
    <input id="chat-title" ref={input} value={name} maxLength={160} disabled={busy} autoComplete="off" onChange={event => setName(event.target.value)} />
    {failed && <p role="alert">{t(failed)}</p>}
    <div className="dialog-actions"><button type="button" disabled={busy} onClick={close}>{t('Cancel')}</button><button type="submit" disabled={busy || !name.trim()}>{t(busy ? 'Saving…' : 'Save')}</button></div>
  </form></SmallDialog>
}

/** Lets the owner pick where a chat belongs. */
export function MoveDialog({ topics, move, close }: { topics: Topic[]; move: (topic: string) => Promise<unknown>; close: () => void }) {
  const { t } = useLocale(), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  return <SmallDialog title={t('Move to a topic')} busy={busy} close={close}>
    <ul className="topic-choices">{topics.map(topic => <li key={topic.slug}><button type="button" disabled={busy} onClick={() => {
      setBusy(true); setFailed(false)
      move(topic.slug).then(close, () => { setFailed(true); setBusy(false) })
    }}><TopicIcon size={16} aria-hidden="true" /><span>{topic.title}</span></button></li>)}</ul>
    {failed && <p role="alert">{t('Could not move the chat. Try again.')}</p>}
    <div className="dialog-actions"><button type="button" disabled={busy} onClick={close}>{t('Cancel')}</button></div>
  </SmallDialog>
}
