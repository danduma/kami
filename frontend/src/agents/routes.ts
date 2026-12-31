import type { ChatQuestion, Route, RouteCost, RouteFeature, RouteOption, RoutePreferences, RouteSpeed, RoutesView, RouteSupport } from '../api/routeCalls.ts'
import type { RouteNotice } from './RoutesManager.ts'
import { modelName, namedModels } from '../settings/modelName.ts'
import { effortName } from '../settings/effort.ts'
import { cliNames, resetTime } from './text.ts'

type T = (text: string, values?: Record<string, string | number>) => string

/** Kami's own harness, with the chat's model settings. */
export const nativeRoute: Route = { engine: 'native' }
const isNative = (route: Route) => !route.engine || route.engine === 'native'

/** The same key as the Host's, so that `chat.active` and `chat.pending` can be compared with routes. */
export function routeKey(route: Route) {
  if (isNative(route)) return ('native:' + (route.endpoint ?? '') + '/' + (route.model ?? '')).replace(/\/$/, '')
  if (route.engine === 'auto') return 'auto'
  return ['cli:' + (route.cli ?? ''), route.account, route.model].filter(Boolean).join('/')
}
export const sameRoute = (a: Route, b: Route) => routeKey(a) === routeKey(b) && (a.effort ?? '') === (b.effort ?? '')

/** The option that runs a route. None for Kami with the chat's models and for the automatic choice. */
export function optionFor(options: readonly RouteOption[], route: Route) {
  if (route.engine === 'auto') return undefined
  if (isNative(route)) return route.endpoint ? options.find(option => option.engine === 'native' && option.route.endpoint === route.endpoint) : undefined
  return options.find(option => option.engine === 'cli' && (route.account ? option.route.account === route.account : option.route.cli === route.cli))
}
/** Reads a key of the Host back into a route. */
export function routeOfKey(key: string): Route {
  if (key === 'auto') return { engine: 'auto' }
  const [kind, rest = ''] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
  const [first = '', second = '', ...more] = rest.split('/')
  if (kind === 'cli') return clean({ engine: 'cli', cli: first, account: second, model: more.join('/') })
  return clean({ engine: 'native', endpoint: first, model: [second, ...more].filter(Boolean).join('/') })
}
function clean(route: Route): Route {
  return Object.fromEntries(Object.entries(route).filter(([, value]) => value)) as Route
}

/** The route of an option, with a model and effort if chosen. */
export const routeOf = (option: RouteOption, model = '', effort = ''): Route => clean({ ...option.route, model, effort })

/** What the owner reads for a route or a key of the Host. */
export function routeName(options: readonly RouteOption[], route: Route | string, t: T) {
  const value = typeof route === 'string' ? routeOfKey(route) : route
  if (value.engine === 'auto') return t('Automatic')
  const option = optionFor(options, value)
  const name = option?.label ?? (isNative(value) ? value.endpoint ? 'Kami (' + value.endpoint + ')' : 'Kami' : cliNames[value.cli ?? ''] ?? value.cli ?? '')
  // A coding agent without a chosen model runs its usual one, which the owner wants to see.
  const picked = chosenModel(value), model = picked ? option?.models?.find(item => item.id === picked) : undefined
  const named = picked ? modelName(model?.name || picked) : value.engine === 'cli' ? usualModel(option) : ''
  return [name, named, value.effort && effortName(value.effort, t)].filter(Boolean).join(' · ')
}

/** The harness of a chat, when it is not Kami's own. */
export function chatHarness(view?: RoutesView) {
  const route = view?.chat?.preferred
  return route && !isNative(route) ? route : undefined
}

/** What a chat shows next to its harness. */
export function chatRouteState(view: RoutesView | undefined, t: T) {
  const chat = view?.chat
  if (!view || !chat) return undefined
  const preferred = routeName(view.options, chat.preferred, t)
  const active = chat.active ? routeName(view.options, chat.active, t) : preferred
  // The Host gives a reason only when the chat moved away from its preferred route.
  return {
    preferred, active, moved: Boolean(chat.reason),
    pending: chat.pending ? routeName(view.options, chat.pending, t) : '',
    reason: chat.reason ?? '',
  }
}

/** Usable options first in the order of use, then the others as the Host listed them. */
export function rankedOptions(options: readonly RouteOption[]) {
  return [...options.filter(option => option.rank > 0).sort((a, b) => a.rank - b.rank), ...options.filter(option => option.rank <= 0)]
}

export function healthText(option: RouteOption, t: T, language: string, now = new Date()) {
  switch (option.health) {
    case 'ready': return t('Ready')
    case 'used_up': return option.resetsAt ? t('Used up until {time}', { time: resetTime(option.resetsAt, language, now) }) : t('Used up')
    case 'signed_out': return t('Sign-in needed')
    case 'turned_off': return t('Turned off')
    case 'not_installed': return t('Not installed yet')
    case 'model_unavailable': return t('Model unavailable')
    default: return t('Not set up')
  }
}

export function billingText(option: RouteOption, t: T) {
  if (option.billing === 'subscription') return option.plan ? t('{plan} subscription', { plan: option.plan }) : t('Subscription')
  if (option.billing === 'api') return option.charges ? t('API charges') : t('API')
  return t(option.charges ? 'May incur API charges' : 'Billing not known')
}

export const vendorNames: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google', opencode: 'OpenCode' }
export const vendorText = (vendor: string, t: T) => t('Chats go to {vendor}', { vendor: vendorNames[vendor] ?? (vendor === 'other' || !vendor ? t('Another provider') : vendor) })

export const featureNames: Record<RouteFeature, string> = { images: 'Images', files: 'Files', tools: 'Tools', interaction: 'Questions', resume: 'Resumes', effort: 'Effort' }
/** What an option can do: its harness and its model must both allow it. */
export function capabilities(option: RouteOption): { feature: RouteFeature; support: RouteSupport }[] {
  const { transport = {}, model = {} } = option.capabilities ?? {}
  return (Object.keys(featureNames) as RouteFeature[]).map(feature => {
    const both = [transport[feature] ?? 'unknown', model[feature] ?? transport[feature] ?? 'unknown']
    return { feature, support: both.includes('no') ? 'no' : both.every(value => value === 'yes') ? 'yes' : 'unknown' }
  })
}

/** Moves the fallback at `index` up or down. */
export function moveRoute(routes: readonly Route[], index: number, by: 1 | -1) {
  const next = [...routes], to = index + by
  if (!next[index] || !next[to]) return next
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

/** What excluding an option names: its account or endpoint. */
export const excludedId = (option: RouteOption) => option.route.account || option.route.endpoint || option.id
export function toggleExcluded(preferences: RoutePreferences, id: string): RoutePreferences {
  const excluded = preferences.excluded ?? []
  return { ...preferences, excluded: excluded.includes(id) ? excluded.filter(item => item !== id) : [...excluded, id] }
}

/** The model that an option uses when none is chosen. */
export const defaultModel = (option?: RouteOption) => option?.models?.find(model => model.default) ?? option?.models?.[0]

// Claude Code lists "no choice" as a model of its own, called "Default (recommended)".
const noChoice = 'default'
/** The model that a route names. Empty for the usual one. */
export const chosenModel = (route: Route) => !route.model || route.engine === 'cli' && route.model === noChoice ? '' : route.model
/** What people call the usual model. Empty when the Host does not say which one it is. */
export function usualModel(option?: RouteOption) {
  const model = defaultModel(option)
  return model?.resolved ? modelName(model.resolved) : !model || model.id === noChoice ? '' : modelName(model.name || model.id)
}
/** The models of an option to choose from, with the usual one first and only once as "Default". */
export function modelChoices(option: RouteOption, t: T) {
  const name = usualModel(option)
  return [{ id: '', name: name ? t('Default ({name})', { name }) : t('Default') }, ...namedModels((option.models ?? []).filter(model => model.id !== noChoice))]
}

/** Applies a chat.question.* event to the questions that a chat shows. */
export function questionsAfter(questions: readonly ChatQuestion[], type: string, question: ChatQuestion) {
  const rest = questions.filter(item => item.id !== question.id)
  return type === 'chat.question.asked' ? [...rest, question].sort((a, b) => a.askedAt.localeCompare(b.askedAt)) : rest
}

export const costNames: Record<RouteCost, string> = { subscription: 'Subscriptions first', lowest: 'Lowest cost', subscription_only: 'Never use API charges' }
export const speedNames: Record<RouteSpeed, string> = { balanced: 'Balanced', fast: 'Fast', thorough: 'Thorough' }

/** A quota warning, or an update that Kami took back. */
export function noticeText(notice: RouteNotice, t: T, language: string) {
  if (notice.kind === 'warning') return [notice.text, notice.resetsAt && t('resets {time}', { time: resetTime(notice.resetsAt, language) })].filter(Boolean).join(' · ')
  const name = cliNames[notice.cli] ?? notice.cli
  return notice.previous ? t('{name} {version} did not work, so Kami went back to {previous}.', { name, version: notice.version ?? '', previous: notice.previous })
    : t('{name} {version} did not work and there is no earlier version to go back to.', { name, version: notice.version ?? '' })
}

/** Why a chat waits for a harness, and until when. */
export function waitingText(waiting: { reasons: string[]; resetsAt?: string }, t: T, language: string) {
  return [t('No harness can answer now.'), waiting.reasons.join('; '), waiting.resetsAt && t('Kami tries again at {time}.', { time: resetTime(waiting.resetsAt, language) })].filter(Boolean).join(' ')
}
