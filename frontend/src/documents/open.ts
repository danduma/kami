import { useSyncExternalStore } from 'react'
import { previewOf, type KamiDocument } from './documents.ts'

/** What it takes to open a document: from the list, or from the card in a chat. */
export type OpenedDocument = Pick<KamiDocument, 'id' | 'name' | 'path' | 'size'> & {
  /** Reads it through its chat. Those of a group chat are not among the owner's documents. */
  file?: () => Promise<Blob>
}
let opened: OpenedDocument | undefined
const listeners = new Set<() => void>()
/** Shows a document over whatever is on the screen, in the one viewer of the app. */
export function openDocument(document?: OpenedDocument) { opened = document; listeners.forEach(tell => tell()) }
export const useOpenedDocument = () => useSyncExternalStore(tell => { listeners.add(tell); return () => { listeners.delete(tell) } }, () => opened)
/** Whether Kami itself can show it. */
export const opensHere = (document: OpenedDocument) => previewOf(document) !== undefined
