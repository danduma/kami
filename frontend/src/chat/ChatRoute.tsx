import { useId, useState } from 'react'
import type { ChatQuestion, Route } from '../api/routeCalls'
import { chatRouteState, defaultModel, healthText, nativeRoute, optionFor, routeOf, waitingText } from '../agents/routes'
import { useRoutes } from '../agents/useRoutes'
import { useLocale } from '../locale'
import '../settings/routes.css'

/** Chooses the harness of one chat, in the model picker. */
export function ChatRouteChoice({ chat, busy, onSaving }: { chat: string; busy: boolean; onSaving: (value: boolean) => void }) {
  const { t, language } = useLocale(), { manager, view } = useRoutes(chat), field = useId()
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  if (!manager || !view?.chat) return null
  const preferred = view.chat.preferred, chosen = optionFor(view.options, preferred)
  const clis = view.options.filter(option => option.engine === 'cli')
  const model = chosen?.models?.find(item => item.id === preferred.model)
  async function choose(route: Route) {
    setSaving(true); onSaving(true); setError('')
    try { await manager!.saveChat(chat, route) }
    catch { setError('Could not switch the harness. Try again.') }
    finally { setSaving(false); onSaving(false) }
  }
  const value = preferred.engine === 'auto' ? 'auto' : chosen?.engine === 'cli' ? chosen.id : 'native'
  return <div className="chat-route">
    <label htmlFor={field}>{t('Harness')}
      <select id={field} value={value} disabled={busy || saving} onChange={event => {
        const option = clis.find(item => item.id === event.target.value)
        void choose(event.target.value === 'auto' ? { engine: 'auto' } : option ? routeOf(option) : nativeRoute)
      }}>
        <option value="native">{t('Kami, with the chat’s model')}</option>
        <option value="auto">{t('Automatic')}</option>
        {clis.map(option => <option key={option.id} value={option.id} disabled={option.rank <= 0 && option.id !== value}>
          {option.label}{option.health !== 'ready' ? ' · ' + healthText(option, t, language) : ''}</option>)}
      </select>
    </label>
    {chosen?.engine === 'cli' && !!chosen.models?.length && <label htmlFor={field + 'model'}>{t('Model')}
      <select id={field + 'model'} value={preferred.model ?? ''} disabled={busy || saving} onChange={event => { void choose(routeOf(chosen, event.target.value)) }}>
        <option value="">{t('Default ({name})', { name: defaultModel(chosen)?.name || defaultModel(chosen)?.id || '' })}</option>
        {chosen.models.map(item => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
      </select>
    </label>}
    {chosen?.engine === 'cli' && !!model?.efforts?.length && <label htmlFor={field + 'effort'}>{t('Effort')}
      <select id={field + 'effort'} value={preferred.effort ?? ''} disabled={busy || saving} onChange={event => { void choose(routeOf(chosen, model.id, event.target.value)) }}>
        <option value="">{t('Default')}</option>
        {model.efforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
      </select>
    </label>}
    {error && <small role="alert">{t(error)}</small>}
  </div>
}

/** What runs the chat now, a switch that waits for the running turn, and why the chat moved. */
export function ChatRouteState({ chat }: { chat: string }) {
  const { t, language } = useLocale(), { view, waiting } = useRoutes(chat)
  const state = chatRouteState(view, t)
  if (!state || !state.pending && !state.moved && !waiting) return null
  return <div className="chat-route-state" role="status">
    {state.moved && <span>{t('Answered by {name}', { name: state.active })}<strong> · {state.reason}</strong></span>}
    {state.pending && <span>{t('Switches to {name} after this turn', { name: state.pending })}</span>}
    {waiting && <span>{waitingText(waiting, t, language)}</span>}
  </div>
}

/** Questions that a chat's harness asks the owner. */
export function RouteQuestions({ chat }: { chat: string }) {
  const { view } = useRoutes(chat), questions = view?.chat?.questions ?? []
  if (!questions.length) return null
  return <div className="question-dock">{questions.map(question => <RouteQuestion key={question.id} chat={chat} question={question} />)}</div>
}

function RouteQuestion({ chat, question }: { chat: string; question: ChatQuestion }) {
  const { t } = useLocale(), { manager } = useRoutes(chat)
  const [text, setText] = useState(''), [sending, setSending] = useState(false), [error, setError] = useState('')
  async function answer(value: string) {
    if (!value.trim() || sending || !manager) return
    setSending(true); setError('')
    try { await manager.answer(chat, question.id, value.trim()) }
    catch { setError('The answer could not be sent. Try again.'); setSending(false) }
  }
  return <div className="question-panel route-question" role="group" aria-label={t('The agent has a question')}>
    <strong>{question.title}</strong>
    {!!question.options?.length && <div className="route-question-options">{question.options.map(option =>
      <button type="button" key={option} className="model-secondary" disabled={sending} onClick={() => { void answer(option) }}>{option}</button>)}</div>}
    <form onSubmit={event => { event.preventDefault(); void answer(text) }}>
      <input aria-label={t('Your answer')} placeholder={t('Your answer')} value={text} maxLength={2000} disabled={sending} onChange={event => setText(event.target.value)} />
      <button type="submit" className="model-secondary" disabled={sending || !text.trim()}>{t('Send')}</button>
    </form>
    {error && <small role="alert">{t(error)}</small>}
  </div>
}
