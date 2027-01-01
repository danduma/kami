import { APIError, fetchDocument } from '../api/controller'
import type { PictureSide } from '../chat/pictures'
import type { OpenedDocument } from './open'

/** The file of a document, or with `side` a small copy of a picture. */
export const documentFile = (userId: string, item: OpenedDocument, signal?: AbortSignal, side?: PictureSide) => fetchDocument(userId, item.id, signal, side).catch(error => {
  if (item.file && error instanceof APIError && error.status === 404) return item.file()
  throw error
})
/** Saves a file as the browser does. */
export function saveFile(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = href; link.download = name; link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 1000)
}
