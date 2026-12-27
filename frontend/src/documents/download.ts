import { APIError, fetchDocument } from '../api/controller'
import type { OpenedDocument } from './open'

/** The file of a document. */
export const documentFile = (userId: string, item: OpenedDocument, signal?: AbortSignal) => fetchDocument(userId, item.id, signal).catch(error => {
  if (item.file && error instanceof APIError && error.status === 404) return item.file()
  throw error
})
/** Saves a file as the browser does. */
export function saveFile(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = href; link.download = name; link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 1000)
}
