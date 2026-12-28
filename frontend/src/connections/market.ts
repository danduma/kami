import type { Connection, ConnectionService } from '../api/connectionCalls.ts'
import type { CatalogEntry } from '../api/extensions.ts'
import { localize } from '../extensions/catalog.ts'

/** Something the page Connectors offers: built into Kami, or a plugin that is installed first. */
export type Offer = { kind: 'service'; id: string; service: ConnectionService } | { kind: 'plugin'; id: string; plugin: CatalogEntry }

/** The most used first. Kami counts nobody's use, so this order is kept by hand. What is not in it follows by name. */
const popular = ['google', 'microsoft', 'imap', 'slack', 'notion', 'github', 'linkedin', 'x', 'instagram', 'facebook', 'dropbox', 'todoist', 'threads', 'bluesky', 'atlassian', 'spotify', 'mastodon', 'trello', 'agent-browser', 'officecli',
  'linear', 'figma', 'asana', 'airtable', 'hubspot', 'stripe', 'gitlab', 'calendly', 'clickup', 'monday', 'box', 'gemini-api', 'intercom', 'sentry', 'pop3']

/** The account plugin took the place of these. Whoever has the old one keeps it. */
const replaced = ['x']

/** What people call a service when it is not in its name or description. */
const known: Record<string, string> = {
  google: 'gmail mail email calendar drive docs sheets contacts workspace', microsoft: 'outlook hotmail office mail email calendar onedrive teams', imap: 'mail email icloud yahoo fastmail proton', pop3: 'mail email',
  x: 'twitter social tweet', linkedin: 'social', instagram: 'social insta meta', facebook: 'social meta pages', threads: 'social meta', bluesky: 'social atproto', mastodon: 'social fediverse', atlassian: 'jira confluence', 'agent-browser': 'web browser chrome websites', officecli: 'office word excel powerpoint documents', 'gemini-api': 'google images video',
}

const rank = (id: string) => popular.includes(id) ? popular.indexOf(id) : popular.length
export const offers = (services: ConnectionService[], plugins: CatalogEntry[]): Offer[] => [
  ...services.map(service => ({ kind: 'service' as const, id: service.id, service })),
  ...plugins.filter(plugin => !(replaced.includes(plugin.pluginId) && services.some(service => service.id === plugin.pluginId))).map(plugin => ({ kind: 'plugin' as const, id: plugin.pluginId, plugin })),
].sort((a, b) => rank(a.id) - rank(b.id) || nameOf(a).localeCompare(nameOf(b)))

/** Where a service comes from, for the word beside its name. */
export const origin = (service: ConnectionService | undefined, t: (text: string, values?: Record<string, string>) => string) =>
  service?.plugin?.own ? t('Your own plugin') : service?.plugin ? t('Plugin by {name}', { name: service.plugin.publisher }) : t('Built in')
/** Whether the service is there to do things. A new connection then asks before a change, instead of refusing it. */
export const acts = (service: ConnectionService) => !!service.posts || !!service.actions?.some(action => !action.reads)
/** What a plugin of the owner's own does with their account, as [what, detail]. The Host writes these lines in English. */
export const trusts = (lines: string[] = []) => lines.map(line => { const at = line.indexOf(': '); return [line.slice(0, at), line.slice(at + 2)] as const })
export const uninstallWarning = 'Uninstall this plugin? Kami then also forgets the accounts that are connected with it. Nothing changes in the accounts themselves.'

const nameOf = (offer: Offer) => offer.kind === 'service' ? offer.service.name : offer.plugin.name
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Whether each word of the query starts a word of the text. Chinese and Japanese have no spaces, so there it may stand anywhere. */
export function matches(query: string, ...texts: (string | undefined)[]) {
  const text = texts.filter(Boolean).join(' ').toLowerCase(), all = words(text)
  return words(query).every(word => all.some(item => item.startsWith(word)) || /[^\p{Script=Latin}\p{N}]/u.test(word) && text.includes(word))
}

/** The offers that fit the query, those with it in their name first. */
export function search(all: Offer[], query: string, language: string, t: (text: string) => string): Offer[] {
  if (!words(query).length) return all
  const named = (offer: Offer) => matches(query, nameOf(offer), t(nameOf(offer)))
  return all.filter(offer => matches(query, nameOf(offer), known[offer.id], ...(offer.kind === 'service'
    ? [t(offer.service.name), offer.service.about, t(offer.service.about), offer.service.category, t(offer.service.category)]
    : [offer.plugin.maintainer, firstLine(offer.plugin, 'en'), firstLine(offer.plugin, language)])))
    .sort((a, b) => Number(named(b)) - Number(named(a)))
}

/** A plugin's description starts with one line that says what it does. Its setup follows. */
export const firstLine = (plugin: CatalogEntry, language: string) => localize(plugin.description, language).split('\n')[0]
export const setup = (plugin: CatalogEntry, language: string) => localize(plugin.description, language).split('\n').slice(1).join('\n').trim()

/** The first sign-in with the owner's own app has not succeeded yet, so the setup steps are still needed. */
export const neverConnected = (connection: Connection) => connection.method === 'app' && connection.status !== 'connected' && !connection.account
