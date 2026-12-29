import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { Check, ChevronDown, ChevronUp, Info, KeyRound } from 'lucide-react-native'
import { signInEnded } from '../../../frontend/src/agents/AgentsManager'
import { useAccount, useAgents, useSignIn } from '../../../frontend/src/agents/useAgents'
import type { AgentAccountInput } from '../../../frontend/src/api/agentCalls'
import { accountFor, chatGPT, chatGPTOf, keyAccount, keyProviders, lookProblem, mainPlans, morePlans, openCodePlans, planAccount, type LocalProgram, type OfferedModel, type Plan } from '../../../frontend/src/onboarding/ai'
import { PAINT } from '../../../frontend/src/onboarding/steps'
import type { AI } from '../../../frontend/src/onboarding/useAI'
import { modelName } from '../../../frontend/src/settings/modelName'
import { SignInSteps } from '../agents/SignInSteps'
import { AuthorizationProgress } from '../extensions/Authorizations'
import { Choice } from '../extensions/Choice'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { Button, Field, Hint, ink, muted, Sheet, SheetScroll } from '../ui'

/** The sign-in for which the person had left for the browser when the system closed the app. */
const Left = createContext('')

/** The AIs that Kami can think with: the plans that people have first, then the rest. */
export function Ai({ ai, left, onNone }: { ai: AI; left: string; onNone: () => void }) {
  const { t } = useLocale(), [more, setMore] = useState(false)
  // A sign-in in the browser ends while this page is out of sight.
  const { reload } = ai.oauth
  useEffect(() => { const listener = AppState.addEventListener('change', value => { if (value === 'active') reload() }); return () => listener.remove() }, [reload])
  const chat = ai.settings && chatGPTOf(ai.settings)?.[1], connected = chat?.connectionStatus === 'connected' && chat.models.length > 0
  const others = Object.entries(ai.settings?.endpoints ?? {}).filter(([, endpoint]) => endpoint.authType !== 'oauth' && endpoint.hasApiKey)
  const Arrow = more ? ChevronUp : ChevronDown
  return <Left.Provider value={left}><View style={styles.list}>
    <Row logo={<Logo id={chatGPT.logo} size={28} />} name={chatGPT.name} tag={ai.state.names.length ? undefined : t('Quickest')} done={connected}
      detail={connected ? chat.accountLabel?.split(' · ')[0] || t('Connected') : t(chatGPT.detail)}
      action={<Small label={t('Sign in')} of={chatGPT.name} disabled={ai.busy || !ai.settings} onPress={() => { void ai.signInToChatGPT() }} />} />
    {ai.agents && mainPlans.map(plan => <PlanRow key={plan.id} ai={ai} plan={plan} input={planAccount(plan)} />)}
    {others.map(([id, endpoint]) => <Row key={id} logo={<KeyRound size={23} color={ink} />} name={endpoint.name} detail={modelName(endpoint.models[0])} done />)}
    <View style={styles.plan}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: more }} onPress={() => setMore(!more)} style={styles.row}>
        <View style={styles.logo}><KeyRound size={23} color={ink} /></View>
        <View style={styles.words}><Text style={styles.name}>{t('Something else')}</Text><Text style={styles.detail}>{t('GitHub Copilot, SuperGrok, an API key, a model on your computer')}</Text></View><Arrow size={20} color={muted} />
      </Pressable>
      {more && <More ai={ai} />}
    </View>
    {/* What OpenCode is signing in to stays in sight when the list is closed. */}
    {!more && openCodePlans(ai.accounts).map(plan => <PlanRow key={plan.id} ai={ai} plan={plan} input={planAccount(plan)} />)}
    {!!ai.problem && <><Hint error>{t(ai.problem)}</Hint>{!ai.settings && <Link label={t('Retry')} onPress={() => { void ai.refresh() }} />}</>}
    {!ai.state.names.length && !ai.state.waiting && <Link label={t('I don’t have one yet')} onPress={onNone} />}
    {ai.oauth.attempt && <Sheet title={t('Sign in')} onClose={ai.oauth.close}><SheetScroll><AuthorizationProgress state={ai.oauth} model /></SheetScroll></Sheet>}
  </View></Left.Provider>
}

function Small({ label, of, disabled, pressed: chosen, onPress }: { label: string; of?: string; disabled?: boolean; pressed?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={of && label + ', ' + of} accessibilityState={{ disabled, selected: chosen }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.small, chosen && { borderColor: PAINT.main, backgroundColor: PAINT.main + '1f' }, pressed && styles.down]}><Text style={[styles.smallText, disabled && { color: muted }]}>{label}</Text></Pressable>
}
function Link({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={styles.link}><Text style={styles.linkText}>{label}</Text></Pressable>
}

function Row({ logo, name, tag, detail, done = false, action, children }: { logo: ReactNode; name: string; tag?: string; detail: string; done?: boolean; action?: ReactNode; children?: ReactNode }) {
  const { t } = useLocale()
  return <View style={[styles.plan, done && styles.done]}>
    <View style={styles.row}><View style={styles.logo}>{logo}</View>
      <View style={styles.words}><View style={styles.title}><Text style={styles.name}>{name}</Text>{!!tag && !done && <Text style={styles.tag}>{tag}</Text>}</View><Text style={styles.detail}>{detail}</Text></View>
      {done ? <View accessible accessibilityRole="image" accessibilityLabel={t('Ready')} style={styles.check}><Check size={18} strokeWidth={3} color="#fff" /></View> : action}</View>
    {children}
  </View>
}

/** A plan that a program signs in to. The Host carries the sign-in on, so the row finds it again after the app was closed. */
function PlanRow({ ai, plan, input }: { ai: AI; plan: Pick<Plan, 'logo' | 'name' | 'detail' | 'note'>; input: AgentAccountInput }) {
  const { t } = useLocale(), manager = useAgents()!, found = accountFor(ai.accounts, input)
  const account = useAccount(found?.account.id ?? ''), attempt = useSignIn(account?.signIn?.id ?? '')
  const left = useContext(Left)
  const done = Boolean(account?.signedIn), open = attempt && !signInEnded(attempt), login = account?.account.login
  const begin = () => ai.signIn(input, account)
  return <Row logo={<Logo id={plan.logo} size={28} />} name={plan.name} done={done}
    detail={done ? [login?.plan, login?.name].filter(Boolean).join(' · ') || t('Connected') : t(plan.detail)}
    action={open ? <Link label={t('Cancel')} disabled={ai.busy} onPress={() => { void ai.run(() => manager.cancelSignIn(attempt.id), 'The sign-in could not be cancelled. Try again.') }} />
      : <Small label={t('Sign in')} of={plan.name} disabled={ai.busy} onPress={() => { void begin() }} />}>
    {!done && attempt && attempt.state !== 'done' && attempt.reason !== 'cancelled' && <View style={styles.more}><SignInSteps key={attempt.id} attempt={attempt} returned={attempt.id === left} onAgain={begin} />
      {attempt.state === 'installing' && <Text style={styles.detail}>{t('This takes a few minutes the first time. You can go on, and I tell you when the sign-in is ready.')}</Text>}</View>}
    {!done && plan.note && <View style={styles.note}><Info size={15} color={muted} style={{ marginTop: 2 }} /><Text style={[styles.detail, { flex: 1 }]}>{t(plan.note.text)} <Text accessibilityRole="link" style={styles.noteLink} onPress={() => { void Linking.openURL(plan.note!.url).catch(() => {}) }}>{t('Read more')}</Text></Text></View>}
  </Row>
}

function More({ ai }: { ai: AI }) {
  const { t } = useLocale(), [way, setWay] = useState<'key' | 'local'>()
  return <View style={styles.more}>
    {ai.agents && morePlans.map(plan => <PlanRow key={plan.id} ai={ai} plan={plan} input={planAccount(plan)} />)}
    <View style={styles.ways}>
      <Small label={t('API key')} pressed={way === 'key'} onPress={() => setWay('key')} />
      <Small label={t('A model on your computer')} pressed={way === 'local'} onPress={() => setWay('local')} />
    </View>
    {way === 'key' && <Key ai={ai} />}
    {way === 'local' && <Local ai={ai} />}
  </View>
}

const modelOptions = (models: readonly OfferedModel[]) => models.map(({ id, name }) => ({ value: id, label: name || modelName(id) }))
const nothing = { value: '', label: 'Choose a model' }

function Key({ ai }: { ai: AI }) {
  const { t } = useLocale(), providers = keyProviders.filter(provider => provider.baseUrl || ai.agents)
  const [id, setId] = useState(providers[0].id), [apiKey, setKey] = useState(''), [models, setModels] = useState<OfferedModel[]>(), [model, setModel] = useState('')
  const provider = providers.find(item => item.id === id)!, input = keyAccount(provider, apiKey.trim()), begun = !provider.baseUrl && accountFor(ai.accounts, input)
  const change = () => { setModels(undefined); setModel('') }
  function submit() {
    if (!provider.baseUrl) return void ai.signIn(input, begun || undefined).then(ok => { if (ok) setKey('') })
    if (!models) return void ai.run(async () => {
      const found = await ai.calls.look(provider.protocol!, provider.baseUrl!, apiKey.trim())
      setModels(found); if (found.length === 1) setModel(found[0].id)
    }, lookProblem)
    void ai.run(async () => { await ai.calls.add({ name: provider.name, protocol: provider.protocol!, baseUrl: provider.baseUrl!, apiKey: apiKey.trim(), model }); await ai.refresh(); setKey(''); change() }, 'Could not save this key. Try again.')
  }
  return <>
    <Choice label="Provider" value={id} disabled={ai.busy} options={providers.map(item => ({ value: item.id, label: item.name }))} onChange={next => { setId(next); change() }} />
    <Field label={t('API key')} value={apiKey} secureTextEntry autoComplete="off" autoCorrect={false} spellCheck={false} maxLength={4096} editable={!ai.busy} onChangeText={value => { setKey(value); change() }} />
    {models && <Choice label="Model" value={model} disabled={ai.busy} options={[...model ? [] : [nothing], ...modelOptions(models)]} onChange={setModel} />}
    <Button label={t(models ? 'Use this model' : 'Continue')} busy={ai.busy} disabled={!apiKey.trim() || Boolean(models && !model)} onPress={submit} />
    <Text style={styles.detail}>{t('Each use costs money at the provider.')}</Text>
    {begun && <PlanRow ai={ai} plan={{ logo: provider.id, name: provider.name, detail: 'API key' }} input={input} />}
  </>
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
  return <>
    <Text style={styles.detail}>{t('I can use Ollama and LM Studio on the computer where I run. Small models are too weak for much of what I do, so a plan works better.')}</Text>
    {programs && !options.length && <Hint>{t('I found none that is running.')}</Hint>}
    {options.length > 0 && <Choice label="Model" value={choice} disabled={ai.busy} options={[...choice ? [] : [nothing], ...options]} onChange={setChoice} />}
    {options.length > 0 ? <Button label={t('Use this model')} busy={ai.busy} disabled={!choice} onPress={() => { void use() }} />
      : <Button label={t(programs ? 'Look again' : 'Look for models')} busy={ai.busy} onPress={() => { void look() }} />}
  </>
}

/** Kami's purple as text, which gets lighter in the dark theme. */
const purple = '#6d33b3', line = '#dcdee1', green = '#2f8f4e'
const styles = StyleSheet.create({
  list: { width: '100%', gap: 10 },
  plan: { borderWidth: 2, borderBottomWidth: 4, borderColor: line, borderRadius: 16, backgroundColor: '#fff' },
  done: { borderColor: green },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 9, paddingHorizontal: 13 },
  logo: { width: 30, alignItems: 'center' },
  words: { flex: 1, gap: 2 },
  title: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 3 },
  name: { color: ink, fontSize: 16, fontWeight: '700' },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 9, overflow: 'hidden', backgroundColor: PAINT.main + '1f', color: purple, fontSize: 12, fontWeight: '700' },
  detail: { color: muted, fontSize: 14, lineHeight: 19 },
  check: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 15, backgroundColor: green },
  more: { gap: 12, paddingHorizontal: 13, paddingTop: 2, paddingBottom: 14 },
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { flexDirection: 'row', gap: 8, paddingHorizontal: 13, paddingBottom: 12 },
  noteLink: { textDecorationLine: 'underline' },
  small: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 15, borderWidth: 2, borderBottomWidth: 4, borderColor: line, borderRadius: 12, backgroundColor: '#fff' },
  smallText: { color: ink, fontSize: 15, fontWeight: '600' },
  link: { minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  linkText: { color: purple, fontSize: 15, textDecorationLine: 'underline' },
  down: { transform: [{ translateY: 2 }] },
})
