import type { ModelEndpoint, ModelSelection, ModelSettings } from '../api/controller'
import type { RouteOption } from '../api/routeCalls'
import { defaultModel } from '../agents/routes.ts'

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh'
export const efforts: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh']
export const effortNames: Record<ReasoningEffort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high' }
/** The effort of any harness, which may have levels of its own. */
export const effortName = (effort: string, t: (text: string) => string) => effort in effortNames ? t(effortNames[effort as ReasoningEffort]) : effort.charAt(0).toUpperCase() + effort.slice(1)

// Anthropic Messages endpoints have no effort parameter.
export const supportsEffort = (endpoint?: ModelEndpoint) => !!endpoint && (endpoint.protocol ?? 'responses') === 'responses'

// The chat's own choice wins, then the endpoint default, then the deployment default.
export function activeEffort(settings?: ModelSettings, selection?: Partial<ModelSelection> | null): ReasoningEffort | undefined {
  const endpoint = settings?.endpoints[selection?.endpointId ?? '']
  if (!supportsEffort(endpoint)) return undefined
  return selection?.reasoningEffort || endpoint?.reasoningEffort || settings?.defaultReasoningEffort
}

/** The levels that a harness offers for a model, or its usual one when no model is chosen.
 * A harness that names none still takes the common levels, and ignores what it cannot use. */
export function routeEfforts(option?: RouteOption, model = ''): string[] {
  const models = option?.models ?? []
  const chosen = model ? models.find(item => item.id === model) : defaultModel(option)
  if (chosen?.efforts?.length) return chosen.efforts
  const named = [...new Set(models.flatMap(item => item.efforts ?? []))]
  return named.length ? named : efforts
}

/** The effort to keep when the model changes: the same level if the new model has it. */
export const keptEffort = (effort: string | undefined, option: RouteOption | undefined, model: string) => effort && routeEfforts(option, model).includes(effort) ? effort : ''
