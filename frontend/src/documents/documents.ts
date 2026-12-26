// The files Kami made for its user, shared by the web and mobile apps.
export type KamiDocument = { id: string; name: string; path: string; description?: string; size: number; updatedAt: number; chat?: string; chatTitle?: string; topic?: string }
export type DocumentsPage = { documents: KamiDocument[]; nextOffset?: number }

export const documentsPath = '/v1/documents'
export const documentsAt = (offset = 0) => documentsPath + (offset ? '?offset=' + offset : '')
export const documentContent = (id: string) => documentsPath + '/' + encodeURIComponent(id) + '/content'

/** Adds the next page. A file that moved while the pages were read is shown once. */
export function withPage(shown: KamiDocument[], next: KamiDocument[]) {
  const known = new Set(shown.map(item => item.id))
  return [...shown, ...next.filter(item => !known.has(item.id))]
}

const largestPreview = 2 * 1024 * 1024
/** What can be shown without another program. Everything else is downloaded. */
export function previewOf({ name, size }: Pick<KamiDocument, 'name' | 'size'>): 'image' | 'markdown' | 'text' | undefined {
  const extension = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : ''
  if (/^(png|jpe?g|gif|webp)$/.test(extension)) return size <= 20 * 1024 * 1024 ? 'image' : undefined
  if (size > largestPreview) return undefined
  if (/^(md|markdown)$/.test(extension)) return 'markdown'
  return /^(txt|csv|tsv|json|ya?ml|log|xml|html?|css|jsx?|tsx?|py|go|sh|sql)$/.test(extension) ? 'text' : undefined
}

/** The start of a message about a document. The path tells Kami which file is meant. */
export const documentMessage = (item: KamiDocument) => 'About “' + item.name + '” (' + item.path + '):\n\n'
