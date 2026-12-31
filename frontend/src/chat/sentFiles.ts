import type { Block, Message } from './transcript'

/** A file of a message as it lies on this device. `uri` is what the client can show. */
export type SentFile = { uri: string; name: string; image: boolean }
/** Where the phone keeps the list when the app closes. */
export type SentStore = { read(): [string, SentFile[]][]; write(messages: [string, readonly SentFile[]][]): void }

const kept = 200
let sent = new Map<string, readonly SentFile[]>(), store: SentStore | undefined

/** From now on the list outlives the app. */
export function keepSentIn(place: SentStore) {
  store = place
  try { sent = new Map([...place.read(), ...sent]) } catch { /* The pictures then come from the server. */ }
}

/** Remembers the files of a message that leaves this device, so that it shows its own copy at once and
 *  never waits for what it sent itself. */
export function keepSent(id: string, files: readonly SentFile[]) {
  if (!files.length) return
  sent.delete(id)
  sent.set(id, files)
  if (!store) return
  while (sent.size > kept) sent.delete(sent.keys().next().value!)
  try { store.write([...sent]) } catch { /* It lasts until the app closes. */ }
}

/** A message with files as it stands in the chat before the server has it. */
export function sentBlocks(id: string): Block[] {
  return (sent.get(id) ?? []).map(({ name, image }, index) => image
    ? { id: id + '/' + index, type: 'image', attachment: { attachmentId: '', name } }
    : { id: id + '/' + index, type: 'file', name, file: { source: 'attachment', attachmentId: '' } })
}

/** The blocks of a message with the copies of this device. Their IDs stay the same when the server has
 *  taken the message, so that no picture is loaded again. */
export function withOwnCopies({ id, blocks }: Pick<Message, 'id' | 'blocks'>): Block[] {
  const files = sent.get(id)
  if (!files) return blocks
  const images = files.filter(file => file.image), others = files.filter(file => !file.image)
  const uploaded = (block: Block) => block.type === 'file' && block.file.source === 'attachment'
  // With another number of files, nobody knows which is which.
  if (blocks.filter(block => block.type === 'image').length !== images.length || blocks.filter(uploaded).length !== others.length) return blocks
  let image = 0, other = 0
  return blocks.map(block => {
    if (block.type === 'image') return { ...block, id: id + '/own-image/' + image, attachment: { ...block.attachment, own: images[image++].uri } }
    if (block.type === 'file' && uploaded(block)) return { ...block, id: id + '/own-file/' + other, own: others[other++].uri }
    return block
  })
}
