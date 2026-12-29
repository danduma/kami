import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { ChatQuestion, Route } from '../api/routeCalls'
import { chatRouteState, defaultModel, healthText, nativeRoute, optionFor, routeOf, waitingText } from '../agents/routes'
import { useRoutes } from '../agents/useRoutes'
import { Logo } from '../brands/Logo'
import { HarnessAvatar } from '../HarnessAvatar'
import { useLocale } from '../locale'
import { effortName } from '../settings/effort'
import { modelName, namedModels } from '../settings/modelName'
import { ModelList, PickerSegments, PickerSelect } from './PickerList'
import '../settings/routes.css'

/** Chooses the harness of one chat, in the model picker. */
export function ChatRouteChoice({ chat, busy, onSaving }: { chat: string; busy: boolean; onSaving: (value: boolean) => void }) {
  const { t, language } = useLocale(), { manager, view } = useRoutes(chat)
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  if (!manager || !view?.chat) return null
  const preferred = view.chat.preferred, chosen = optionFor(view.options, preferred)
  const clis = view.options.filter(option => option.engine === 'cli')
  const model = chosen?.models?.find(item => item.id === preferred.model)
  const usual = defaultModel(chosen)
  async function choose(route: Route) {
    setSaving(true); onSaving(true); setError('')
    try { await manager!.saveChat(chat, route) }
    catch { setError('Could not switch the harness. Try again.') }
    finally { setSaving(false); onSaving(false) }
  }
  const value = preferred.engine === 'auto' ? 'auto' : chosen?.engine === 'cli' ? chosen.id : 'native'
  return <div className="chat-route">
    <PickerSelect label={t('Harness')} value={value} disabled={busy || saving} onChange={next => {
      const option = clis.find(item => item.id === next)
      void choose(next === 'auto' ? { engine: 'auto' } : option ? routeOf(option) : nativeRoute)
    }} options={[
      { value: 'native', label: t('Kami, with the chat’s model'), icon: <HarnessAvatar className="" size={18} /> },
      { value: 'auto', label: t('Automatic'), icon: <Sparkles size={16} aria-hidden="true" /> },
      ...clis.map(option => ({
        value: option.id, label: option.label, icon: <Logo id={option.route.cli || option.vendor} size={17} />,
        note: option.health === 'ready' ? undefined : healthText(option, t, language), disabled: option.rank <= 0 && option.id !== value,
      })),
    ]} />
    {chosen?.engine === 'cli' && !!chosen.models?.length && <ModelList key={chosen.id} selected={preferred.model ?? ''} disabled={busy || saving} onChoose={row => { void choose(routeOf(chosen, row.key)) }} rows={[
      { key: '', title: t('Default ({name})', { name: modelName(usual?.name || usual?.id || '') }) },
      ...namedModels(chosen.models).map(item => ({ key: item.id, title: item.name, also: item.id })),
    ]} />}
    {chosen?.engine === 'cli' && !!model?.efforts?.length && <PickerSegments label={t('Effort')} value={preferred.effort ?? ''} disabled={busy || saving} onChange={effort => { void choose(routeOf(chosen, model.id, effort)) }}
      options={[{ value: '', label: t('Default') }, ...model.efforts.map(effort => ({ value: effort, label: effortName(effort, t) }))]} />}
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
