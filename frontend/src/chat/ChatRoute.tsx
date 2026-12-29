import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { ChatQuestion, Route, RouteOption } from '../api/routeCalls'
import { chatRouteState, defaultModel, healthText, nativeRoute, optionFor, routeOf, waitingText } from '../agents/routes'
import { useRoutes } from '../agents/useRoutes'
import { Logo } from '../brands/Logo'
import { HarnessAvatar } from '../HarnessAvatar'
import { useLocale } from '../locale'
import { effortName, keptEffort, routeEfforts } from '../settings/effort'
import { EffortSlider } from '../layout/EffortSlider'
import { modelName, namedModels } from '../settings/modelName'
import { ModelList, PickerSelect } from './PickerList'
import '../settings/routes.css'

/** Chooses the harness of one chat, its model and effort, in the model picker. Nothing is saved until the picker applies it. */
export function ChatRouteChoice({ options, value, disabled, onChange }: { options: readonly RouteOption[]; value: Route; disabled?: boolean; onChange: (route: Route) => void }) {
  const { t, language } = useLocale()
  const chosen = optionFor(options, value), cli = chosen?.engine === 'cli' ? chosen : undefined
  const clis = options.filter(option => option.engine === 'cli')
  const usual = defaultModel(cli)
  const picked = value.engine === 'auto' ? 'auto' : cli ? cli.id : 'native'
  return <div className="chat-route">
    <PickerSelect label={t('Harness')} value={picked} disabled={disabled} onChange={next => {
      const option = clis.find(item => item.id === next)
      onChange(next === 'auto' ? { engine: 'auto' } : option ? routeOf(option) : nativeRoute)
    }} options={[
      { value: 'native', label: t('Kami, with the chat’s model'), icon: <HarnessAvatar className="" size={18} /> },
      { value: 'auto', label: t('Automatic'), icon: <Sparkles size={16} aria-hidden="true" /> },
      ...clis.map(option => ({
        value: option.id, label: option.label, icon: <Logo id={option.route.cli || option.vendor} size={17} />,
        note: option.health === 'ready' ? undefined : healthText(option, t, language), disabled: option.rank <= 0 && option.id !== picked,
      })),
    ]} />
    {cli && !!cli.models?.length && <ModelList key={cli.id} selected={value.model ?? ''} disabled={disabled} onChoose={row => onChange(routeOf(cli, row.key, keptEffort(value.effort, cli, row.key)))} rows={[
      { key: '', title: t('Default ({name})', { name: modelName(usual?.name || usual?.id || '') }) },
      ...namedModels(cli.models).map(item => ({ key: item.id, title: item.name, also: item.id })),
    ]} />}
    {cli && <EffortSlider label={t('Effort')} value={value.effort ?? ''} disabled={disabled} onChange={effort => onChange(routeOf(cli, value.model, effort))}
      options={[{ value: '', label: t('Default') }, ...routeEfforts(cli, value.model).map(effort => ({ value: effort, label: effortName(effort, t) }))]} />}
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
