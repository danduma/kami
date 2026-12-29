// Which AI Kami may use, shared by the web and mobile apps. A plan signs in through its maker's own
// program, which the Host installs with the first account. Kami never sees the password.
import type { AgentAccount, AgentAccountInput, AgentCLIId, AgentLogin } from '../api/agentCalls.ts'
import type { ModelEndpoint, ModelSettings } from '../api/controller.ts'
import { signInEnded } from '../agents/AgentsManager.ts'
import { availableModels, chatGPTModelSelection, json, modelSettingsPath, saveChatGPT, type ModelRequest } from '../settings/modelOAuth.ts'
import type { ModelProtocol } from '../settings/modelProtocol.ts'

export type Plan = { id: string; logo: string; name: string; detail: string; cli: AgentCLIId; login?: AgentLogin; note?: { text: string; url: string } }

export const chatGPT = { id: 'chatgpt', logo: 'chatgpt', name: 'ChatGPT', detail: 'Plus or Pro plan' }
export const mainPlans: readonly Plan[] = [
  { id: 'claude', logo: 'claude-plan', name: 'Claude', detail: 'Pro or Max plan, through Claude Code', cli: 'claude' },
  { id: 'google', logo: 'google', name: 'Google', detail: 'AI Pro or Ultra plan, through Antigravity', cli: 'agy',
    note: { text: 'Google does not say clearly whether other apps may use this plan.', url: 'https://antigravity.google/docs/faq' } },
]
/** OpenCode signs in to these. The names are its own. */
export const morePlans: readonly Plan[] = [
  { id: 'github-copilot', logo: 'github-copilot', name: 'GitHub Copilot', detail: 'Through OpenCode', cli: 'opencode', login: { service: 'github-copilot', answer: { deploymentType: 'github.com' } } },
  { id: 'xai', logo: 'xai', name: 'SuperGrok', detail: 'Through OpenCode', cli: 'opencode', login: { service: 'xai' } },
  { id: 'opencode', logo: 'opencode', name: 'OpenCode', detail: 'With an OpenCode account', cli: 'opencode', login: { service: 'opencode' } },
]

/** Kami talks to the first two itself and lists their models. OpenCode takes the keys of the others, and chooses the model. */
export type KeyProvider = { id: string; name: string; protocol?: ModelProtocol; baseUrl?: string }
export const keyProviders: readonly KeyProvider[] = [
  { id: 'openai', name: 'OpenAI', protocol: 'responses', baseUrl: 'https://api.openai.com/v1' },
  { id: 'anthropic', name: 'Anthropic', protocol: 'anthropic_messages', baseUrl: 'https://api.anthropic.com/v1' },
  { id: 'google', name: 'Google Gemini' },
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'mistral', name: 'Mistral' },
  { id: 'xai', name: 'xAI' },
  { id: 'opencode-go', name: 'OpenCode Go' },
  { id: 'zai-coding-plan', name: 'Z.AI Coding Plan' },
  { id: 'minimax-coding-plan', name: 'MiniMax Coding Plan' },
  { id: 'kimi-code-plan-global', name: 'Kimi Code Plan' },
]

export type OfferedModel = { id: string; name?: string }
export type LocalProgram = { id: string; name: string; baseUrl: string; models: OfferedModel[] }
export const aiCalls = (send: ModelRequest) => ({
  settings: (signal?: AbortSignal) => send<ModelSettings>(modelSettingsPath, { signal }),
  /** The models of an address, which also checks the key. */
  look: async (protocol: ModelProtocol, baseUrl: string, apiKey: string) => (await send<{ models: OfferedModel[] }>(modelSettingsPath + '/look', json('POST', { protocol, baseUrl, apiKey }))).models,
  local: async () => (await send<{ programs: LocalProgram[] }>(modelSettingsPath + '/local')).programs,
  async add(endpoint: { name: string; protocol: ModelProtocol; baseUrl: string; apiKey: string; model: string }) {
    const { model, ...rest } = endpoint
    const { endpointId } = await send<{ endpointId: string }>(modelSettingsPath + '/endpoints', json('POST', { ...rest, models: [model] }))
    await this.useIfFirst(endpointId)
  },
  /** The Host does so itself, but not beside a ChatGPT sign-in that was begun and left. */
  async useIfFirst(id: string) {
    const settings = await this.settings()
    if (!usable(settings.endpoints[settings.defaultEndpointId])) await send(modelSettingsPath + '/default', json('PUT', { endpointId: id }))
  },
  /** Where ChatGPT is signed in to, new if there is none. */
  async chatGPT(settings: ModelSettings) { return chatGPTOf(settings)?.[0] ?? (await saveChatGPT(send, undefined, { name: 'ChatGPT' })).endpointId },
  /** A new ChatGPT sign-in has no model yet. The service names its own choice first. */
  async chooseModel(id: string) {
    const { models } = await availableModels(send, id)
    if (!models.length) throw Error('no_models')
    await saveChatGPT(send, id, { models: chatGPTModelSelection(models[0].slug, models), planUsageNoticeAcknowledged: true })
    await this.useIfFirst(id)
  },
})
export type AICalls = ReturnType<typeof aiCalls>

/** Why the models of a key or an address could not be listed. */
export function lookProblem(error: unknown) {
  switch ((error as { message?: string; code?: string } | null)?.code ?? (error as Error | null)?.message) {
    case 'model_key_refused': return 'The provider did not accept this key.'
    case 'model_address_unreachable': return 'The provider does not answer. Check the connection and try again.'
    default: return 'Could not check this key. Try again.'
  }
}

const connected = (endpoint?: ModelEndpoint) => endpoint?.authType === 'oauth' ? endpoint.connectionStatus === 'connected' : Boolean(endpoint?.hasApiKey)
const usable = (endpoint?: ModelEndpoint) => connected(endpoint) && endpoint!.models.length > 0
export const chatGPTOf = (settings: ModelSettings) => Object.entries(settings.endpoints).find(([, endpoint]) => endpoint.authType === 'oauth')

/** An account of the model settings or one for channels does not count: it was not added here. */
const own = (accounts: readonly AgentAccount[], cli: AgentCLIId) => accounts.filter(({ account }) => account.cli === cli && account.source === 'signed-in' && !account.forChannels)
/** The account that a row stands for: one that works, or else the one that was begun last. OpenCode has
 *  an account for each service, which the setup names after it. */
export function accountFor(accounts: readonly AgentAccount[], { cli, name }: Pick<AgentAccountInput, 'cli' | 'name'>) {
  const all = own(accounts, cli).filter(({ account }) => cli !== 'opencode' || account.name === name)
  return all.find(account => account.signedIn && account.account.enabled) ?? all.at(-1)
}
/** The services that OpenCode signed in to or is signing in to, also where Settings began it. */
export const openCodePlans = (accounts: readonly AgentAccount[]): Plan[] => own(accounts, 'opencode').filter(account => account.signedIn || signingIn(account)).map(({ account }) =>
  morePlans.find(plan => plan.name === account.name) ?? { id: account.id, logo: 'opencode', name: account.name, detail: 'Through OpenCode', cli: 'opencode' })
export const signingIn = ({ signIn }: AgentAccount) => Boolean(signIn && !signInEnded(signIn))

/** The names of what Kami can think with now, and whether something is still on its way. */
export function readyAI(settings: ModelSettings | undefined, accounts: readonly AgentAccount[]) {
  const names: string[] = [], chat = settings && chatGPTOf(settings)?.[1]
  if (usable(chat) || own(accounts, 'codex').some(account => account.signedIn)) names.push(chatGPT.name)
  for (const plan of mainPlans) if (own(accounts, plan.cli).some(account => account.signedIn)) names.push(plan.name)
  for (const { account, signedIn } of own(accounts, 'opencode')) if (signedIn) names.push(account.login?.name || account.name)
  for (const endpoint of Object.values(settings?.endpoints ?? {})) if (endpoint.authType !== 'oauth' && usable(endpoint)) names.push(endpoint.name)
  return { names, waiting: accounts.some(signingIn) }
}
export type AIState = ReturnType<typeof readyAI>

export const keyAccount = (provider: KeyProvider, apiKey: string): AgentAccountInput => ({ cli: 'opencode', service: provider.id, apiKey, name: provider.name })
export const planAccount = (plan: Plan): AgentAccountInput => ({ cli: plan.cli, ...plan.login, ...plan.cli === 'opencode' && { name: plan.name } })
