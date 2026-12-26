// The user's documents, shared by the web and mobile apps: what Kami made, and the files of connected accounts.
export type KamiDocument = {
  id: string; name: string; description?: string; updatedAt: number
  /** Of a file that Kami made. */
  path?: string; size?: number; chat?: string; chatTitle?: string; topic?: string
  /** Of a file in a connected account, which opens at its service. */
  location?: string; url?: string; author?: string
}
export type DocumentLocation = { id: string; name: string; account?: string; updating?: boolean; problem?: boolean }
export type DocumentsPage = { documents: KamiDocument[]; locations?: DocumentLocation[]; nextOffset?: number }

export const documentsPath = '/v1/documents'
/** `place` is empty for what Kami made, `all`, or the id of a location. */
export function documentsAt(place = '', offset = 0) {
  const query = new URLSearchParams({ ...(place && { in: place }), ...(offset && { offset: String(offset) }) }).toString()
  return documentsPath + (query && '?' + query)
}
export const documentContent = (id: string) => documentsPath + '/' + encodeURIComponent(id) + '/content'

/** Adds the next page. A file that moved while the pages were read is shown once. */
export function withPage(shown: KamiDocument[], next: KamiDocument[]) {
  const known = new Set(shown.map(item => item.id))
  return [...shown, ...next.filter(item => !known.has(item.id))]
}

/** The names of the locations. Two accounts of one service are told apart by who signed in. */
export function locationNames(locations: DocumentLocation[]) {
  return new Map(locations.map(row => [row.id, row.account && locations.some(other => other.id !== row.id && other.name === row.name) ? row.name + ' · ' + row.account : row.name]))
}

/** The address of a connected file, if it is safe to open. */
export const documentLink = (item: KamiDocument) => item.url && /^https:\/\//i.test(item.url) ? item.url : undefined

const largestPreview = 2 * 1024 * 1024
/** What can be shown without another program. Everything else is downloaded. */
export function previewOf({ name, size = 0 }: Pick<KamiDocument, 'name' | 'size'>): 'image' | 'markdown' | 'text' | undefined {
  const extension = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : ''
  if (/^(png|jpe?g|gif|webp)$/.test(extension)) return size <= 20 * 1024 * 1024 ? 'image' : undefined
  if (size > largestPreview) return undefined
  if (/^(md|markdown)$/.test(extension)) return 'markdown'
  return /^(txt|csv|tsv|json|ya?ml|log|xml|html?|css|jsx?|tsx?|py|go|sh|sql)$/.test(extension) ? 'text' : undefined
}

/** The start of a message about a document. Its path or address tells Kami which file is meant. */
export function documentMessage(item: KamiDocument, location?: string) {
  const where = item.location ? [location, item.url].filter(Boolean).join(', ') : item.path
  return 'About “' + item.name + '”' + (where ? ' (' + where + ')' : '') + ':\n\n'
}
