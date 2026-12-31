import { withOwnCopies } from './sentFiles'
import type { Message } from './transcript'

/** The pictures of a message that waits for its turn, as far as they were sent from here. */
export function QueuedPictures({ message }: { message: Pick<Message, 'id' | 'blocks'> }) {
  const pictures = withOwnCopies(message).flatMap(block => block.type === 'image' && block.attachment.own ? [block.attachment.own] : [])
  return pictures.length ? <span className="queue-pictures" aria-hidden="true">{pictures.slice(0, 3).map(src => <img key={src} src={src} alt="" />)}</span> : null
}
