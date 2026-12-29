import { useState, type FormEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Info, KeyRound, Monitor } from 'lucide-react'
import type { AgentAccountInput } from '../../api/agentCalls'
import { SignInSteps } from '../../agents/SignInSteps'
import { useAccount, useAgents, useSignIn } from '../../agents/useAgents'
import { signInEnded } from '../../agents/AgentsManager'
import { Logo } from '../../brands/Logo'
import { AuthorizationDialog } from '../../extensions/Authorizations'
import { Select } from '../../layout/Select'
import { useLocale } from '../../locale'
import { modelName } from '../../settings/modelName'
import { accountFor, chatGPT, chatGPTOf, keyAccount, keyProviders, lookProblem, mainPlans, morePlans, openCodePlans, planAccount, type LocalProgram, type OfferedModel, type Plan } from '../ai'
import type { AI } from '../useAI'

/** The AIs that Kami can think with: the plans that people have first, then the rest. */
export function Ai({ ai, onNone }: { ai: AI; onNone: () => void }) {
  const { t } = useLocale(), [more, setMore] = useState(false)
  const chat = ai.settings && chatGPTOf(ai.settings)?.[1], connected = chat?.connectionStatus === 'connected' && chat.models.length > 0
  const others = Object.entries(ai.settings?.endpoints ?? {}).filter(([, endpoint]) => endpoint.authType !== 'oauth' && endpoint.hasApiKey)
  return <div className="intro-ais">
    <Row logo={<Logo id={chatGPT.logo} size={30} />} name={chatGPT.name} tag={ai.state.names.length ? undefined : t('Quickest')} done={connected}
      detail={connected ? chat.accountLabel?.split(' · ')[0] || t('Connected') : t(chatGPT.detail)}
      action={<button type="button" className="intro-small" disabled={ai.busy || !ai.settings} onClick={() => { void ai.signInToChatGPT() }}>{t('Sign in')}</button>} />
    {ai.agents && mainPlans.map(plan => <PlanRow key={plan.id} ai={ai} plan={plan} input={planAccount(plan)} />)}
    {others.map(([id, endpoint]) => <Row key={id} logo={<KeyRound size={24} />} name={endpoint.name} detail={modelName(endpoint.models[0])} done />)}
    <div className={'intro-plan' + (more ? ' is-open' : '')}>
      <button type="button" className="intro-plan-row" aria-expanded={more} onClick={() => setMore(!more)}>
        <span className="intro-plan-logo"><KeyRound size={24} /></span>
        <span className="intro-plan-name"><strong>{t('Something else')}</strong><small>{t('GitHub Copilot, SuperGrok, an API key, a model on your computer')}</small></span><ChevronDown size={20} />
      </button>
      {more && <More ai={ai} />}
    </div>
    {/* What OpenCode is signing in to stays in sight when the list is closed. */}
    {!more && openCodePlans(ai.accounts).map(plan => <PlanRow key={plan.id} ai={ai} plan={plan} input={planAccount(plan)} />)}
    {ai.problem && <p role="alert" className="intro-problem">{t(ai.problem)}{!ai.settings && <> <button type="button" className="intro-link" onClick={() => { void ai.refresh() }}>{t('Retry')}</button></>}</p>}
    {!ai.state.names.length && !ai.state.waiting && <button type="button" className="intro-link" onClick={onNone}>{t('I don’t have one yet')}</button>}
    {ai.oauth.attempt && <AuthorizationDialog state={ai.oauth} model />}
  </div>
}

function Row({ logo, name, tag, detail, done = false, action, children }: { logo: ReactNode; name: string; tag?: string; detail: string; done?: boolean; action?: ReactNode; children?: ReactNode }) {
  const { t } = useLocale()
  return <section className={'intro-plan' + (done ? ' is-done' : '')} aria-label={name}>
    <div className="intro-plan-row"><span className="intro-plan-logo">{logo}</span>
      <span className="intro-plan-name"><strong>{name}{tag && !done && <em>{tag}</em>}</strong><small>{detail}</small></span>
      {done ? <span className="intro-plan-check" role="img" aria-label={t('Ready')}><Check size={18} strokeWidth={3} /></span> : action}</div>
    {children}
  </section>
}

/** A plan that a program signs in to. The Host carries the sign-in on, so the row finds it again after a reload. */
function PlanRow({ ai, plan, input }: { ai: AI; plan: Pick<Plan, 'logo' | 'name' | 'detail' | 'note'>; input: AgentAccountInput }) {
  const { t } = useLocale(), manager = useAgents()!, found = accountFor(ai.accounts, input)
  const account = useAccount(found?.account.id ?? ''), attempt = useSignIn(account?.signIn?.id ?? '')
  const done = Boolean(account?.signedIn), open = attempt && !signInEnded(attempt), login = account?.account.login
  const begin = () => ai.signIn(input, account)
  return <Row logo={<Logo id={plan.logo} size={30} />} name={plan.name} done={done}
    detail={done ? [login?.plan, login?.name].filter(Boolean).join(' · ') || t('Connected') : t(plan.detail)}
    action={open ? <button type="button" className="intro-link" disabled={ai.busy} onClick={() => { void ai.run(() => manager.cancelSignIn(attempt.id), 'The sign-in could not be cancelled. Try again.') }}>{t('Cancel')}</button>
      : <button type="button" className="intro-small" disabled={ai.busy} onClick={() => { void begin() }}>{t('Sign in')}</button>}>
    {!done && attempt && attempt.state !== 'done' && attempt.reason !== 'cancelled' && <div className="intro-plan-more"><SignInSteps attempt={attempt} onAgain={begin} />
      {attempt.state === 'installing' && <p>{t('This takes a few minutes the first time. You can go on, and I tell you when the sign-in is ready.')}</p>}</div>}
    {!done && plan.note && <p className="intro-plan-note"><Info size={15} aria-hidden="true" /><span>{t(plan.note.text)} <a href={plan.note.url} target="_blank" rel="noopener noreferrer">{t('Read more')}</a></span></p>}
  </Row>
}

function More({ ai }: { ai: AI }) {
  const { t } = useLocale(), [way, setWay] = useState<'key' | 'local'>()
  return <div className="intro-plan-more">
    {ai.agents && morePlans.map(plan => <PlanRow key={plan.id} ai={ai} plan={plan} input={planAccount(plan)} />)}
    <div className="intro-plan-ways">
      <button type="button" className="intro-small" aria-pressed={way === 'key'} onClick={() => setWay('key')}><KeyRound size={17} />{t('API key')}</button>
      <button type="button" className="intro-small" aria-pressed={way === 'local'} onClick={() => setWay('local')}><Monitor size={17} />{t('A model on your computer')}</button>
    </div>
    {way === 'key' && <Key ai={ai} />}
    {way === 'local' && <Local ai={ai} />}
  </div>
}

const modelOptions = (models: readonly OfferedModel[]) => models.map(({ id, name }) => ({ value: id, label: name || modelName(id) }))

function Key({ ai }: { ai: AI }) {
  const { t } = useLocale(), providers = keyProviders.filter(provider => provider.baseUrl || ai.agents)
  const [id, setId] = useState(providers[0].id), [apiKey, setKey] = useState(''), [models, setModels] = useState<OfferedModel[]>(), [model, setModel] = useState('')
  const provider = providers.find(item => item.id === id)!, input = keyAccount(provider, apiKey.trim()), begun = !provider.baseUrl && accountFor(ai.accounts, input)
  const change = () => { setModels(undefined); setModel('') }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!provider.baseUrl) return void ai.signIn(input, begun || undefined).then(ok => { if (ok) setKey('') })
    if (!models) return void ai.run(async () => {
      const found = await ai.calls.look(provider.protocol!, provider.baseUrl!, apiKey.trim())
      setModels(found); if (found.length === 1) setModel(found[0].id)
    }, lookProblem)
    void ai.run(async () => { await ai.calls.add({ name: provider.name, protocol: provider.protocol!, baseUrl: provider.baseUrl!, apiKey: apiKey.trim(), model }); await ai.refresh(); setKey(''); change() }, 'Could not save this key. Try again.')
  }
  return <><form className="intro-plan-form" onSubmit={submit}><fieldset disabled={ai.busy}>
    <Select label={t('Provider')} value={id} options={providers.map(item => ({ value: item.id, label: item.name }))} onChange={next => { setId(next); change() }} />
    <label>{t('API key')}<input type="password" value={apiKey} autoComplete="off" spellCheck={false} maxLength={4096} onChange={event => { setKey(event.target.value); change() }} /></label>
    {models && <Select label={t('Model')} placeholder={t('Choose a model')} value={model} options={modelOptions(models)} onChange={setModel} />}
    <button type="submit" className="intro-small" disabled={!apiKey.trim() || Boolean(models && !model)}>{t(models ? 'Use this model' : 'Continue')}</button>
    <small>{t('Each use costs money at the provider.')}</small>
  </fieldset></form>
    {begun && <PlanRow ai={ai} plan={{ logo: provider.id, name: provider.name, detail: 'API key' }} input={input} />}</>
}

function Local({ ai }: { ai: AI }) {
  const { t } = useLocale(), [programs, setPrograms] = useState<LocalProgram[]>(), [choice, setChoice] = useState('')
  const look = () => ai.run(async () => { setPrograms(await ai.calls.local()) }, 'Could not look for models. Try again.')
  const options = programs?.flatMap((program, at) => program.models.map(model => ({ value: at + '/' + model.id, label: program.name + ' · ' + (model.name || model.id) }))) ?? []
  async function use() {
    const [at, ...rest] = choice.split('/'), program = programs![Number(at)]
    // These programs take any key.
    await ai.run(async () => { await ai.calls.add({ name: program.name, protocol: 'responses', baseUrl: program.baseUrl, apiKey: 'local', model: rest.join('/') }); await ai.refresh(); setPrograms(undefined); setChoice('') }, 'Could not save this model. Try again.')
  }
  return <div className="intro-plan-form">
    <p>{t('I can use Ollama and LM Studio on the computer where I run. Small models are too weak for much of what I do, so a plan works better.')}</p>
    {programs && !options.length && <p role="status">{t('I found none that is running.')}</p>}
    {options.length > 0 && <Select label={t('Model')} placeholder={t('Choose a model')} value={choice} disabled={ai.busy} options={options} onChange={setChoice} />}
    {options.length > 0 ? <button type="button" className="intro-small" disabled={ai.busy || !choice} onClick={() => { void use() }}>{t('Use this model')}</button>
      : <button type="button" className="intro-small" disabled={ai.busy} onClick={() => { void look() }}>{t(programs ? 'Look again' : 'Look for models')}</button>}
  </div>
}
