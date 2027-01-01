// The harness that runs a chat's turns: Kami's own (native), a signed-in CLI account, or
// Kami's automatic choice. Shared with the mobile app, which sends requests in its own way.
type Send = <T>(path: string, options?: RequestInit) => Promise<T>

export type RouteEngine = 'native' | 'cli' | 'auto'
/** Empty fields leave that part to Kami. `{ engine: 'native' }` is the chat's own model settings. */
export type Route = { engine: RouteEngine; endpoint?: string; cli?: string; account?: string; model?: string; effort?: string }
export type RouteCost = 'subscription' | 'lowest' | 'subscription_only'
export type RouteSpeed = 'balanced' | 'fast' | 'thorough'
export type RoutePreferences = { cost?: RouteCost; speed?: RouteSpeed; excluded?: string[]; tasks?: Record<string, Route> }
export type RouteSupport = 'yes' | 'no' | 'unknown'
export type RouteFeature = 'images' | 'files' | 'tools' | 'interaction' | 'resume' | 'effort'
export type RouteFeatures = Partial<Record<RouteFeature, RouteSupport>>
export type RouteHealth = 'ready' | 'used_up' | 'signed_out' | 'turned_off' | 'not_installed' | 'model_unavailable' | 'unconfigured'
/** `resolved` is the exact model that an alias such as "default" or "opus" means now. */
export type RouteModel = { id: string; name?: string; resolved?: string; efforts?: string[]; default?: boolean }
export type RouteOption = {
  id: string; route: Route; engine: 'native' | 'cli'; label: string
  /** Who receives the chat's context when this route runs a turn. */
  vendor: string
  /** False when the owner excluded the vendor or its billing. */
  allowed: boolean
  billing: 'subscription' | 'api' | 'unknown'; plan?: string
  /** A turn can cost money. */
  charges: boolean
  health: RouteHealth; why?: string; resetsAt?: string
  quota?: { name: string; usedPercent: number; resetsAt?: string }[]; quotaKnown?: boolean; observedAt?: string
  version?: string; models?: RouteModel[]
  capabilities?: { transport?: RouteFeatures; model?: RouteFeatures }
  /** Order of use from 1; 0 when it cannot be used now. */
  rank: number; reasons?: string[]
}
/** A question that a chat's harness asked the owner. */
export type ChatQuestion = { id: string; chat: string; title: string; options?: string[]; askedAt: string }
export type ChatRoute = {
  id: string; preferred: Route
  /** The key of the route of the last turn. */
  active: string
  /** Why the active route differs from the preferred one. */
  reason?: string
  /** The key of a route chosen during a running turn. It takes over at the next turn. */
  pending?: string
  questions?: ChatQuestion[]
}
export type RouteChoices = { default: Route; automatic: boolean; fixed: boolean; alternatives: Route[]; preferences: RoutePreferences }
export type RoutesView = RouteChoices & { chat?: ChatRoute; options: RouteOption[] }

const body = (method: string, value?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value ?? {}) })
const root = '/v1/agents/routes'
const chatPath = (chat: string) => `${root}/chats/${encodeURIComponent(chat)}`

export const routesPath = (chat = '') => root + (chat ? '?chat=' + encodeURIComponent(chat) : '')

export const routeCalls = (send: Send) => ({
  /** The ranked options, and with `chat` that chat's route and questions. */
  view: (chat = '', signal?: AbortSignal) => send<RoutesView>(routesPath(chat), { signal }),
  /** Replaces the account-wide choices. The overrides of chats stay. */
  save: (choices: RouteChoices) => send<RoutesView>(root, body('PUT', choices)),
  /** Overrides one chat. `{ engine: 'native' }` returns it to Kami. A running turn finishes first. */
  saveChat: (chat: string, route: Route) => send<RoutesView>(chatPath(chat), body('PUT', route)),
  answer: (chat: string, question: string, answer: string) => send<RoutesView>(chatPath(chat) + '/questions/' + encodeURIComponent(question), body('POST', { answer })),
})
export type RouteCalls = ReturnType<typeof routeCalls>
