import type { AppPresentation } from '../apps/bridge'
import type { PermissionMode, SessionPermission } from './permissions'
import type { SessionEvent } from '../api/controller.ts'
import { addSign, type Sign } from './sign.ts'
import { readCard, type ChatCard } from './cards/card.ts'
import type { SavedDraft } from './cards/draft.ts'
import type { SavedPost } from './cards/post.ts'
import { splitReplies } from './replies.ts'
import { mergeMarks, type ChatMarks, type MessageQuote } from './marks.ts'
import { sentBlocks, withOwnCopies } from './sentFiles.ts'

export type AttachmentRef = { attachmentId: string; name?: string; mediaType?: string; width?: number; height?: number; /** The copy on this device, if it was sent from here. */ own?: string }
export type FileRef = { source: 'attachment'; attachmentId: string } | { source: 'presented'; path: string; document?: string }
type ImageBlock = { id: string; type: 'image'; attachment: AttachmentRef }
export type Play = 'part' | 'whole'
export type Block =
  | { id: string; type: 'text'; text: string; /** Comes in while the chat is open, and whether all of it is there. Only `TextPlayback` sets it. */ play?: Play; /** Changes when other words took the place of those that stood here. */ take?: number }
  | ImageBlock
  | { id: string; type: 'file'; name?: string; description?: string; file: FileRef; /** The copy on this device, if it was sent from here. */ own?: string }
  | { id: string; type: 'tool'; name: string; callId: string; /** What it was used on. Older Hosts do not say. */ uses?: { source?: string; url?: string; method?: string } }

export type ToolBlock = Extract<Block, { type: 'tool' }>
export type ChatImage = { id: string; file: FileRef; name?: string; mediaType?: string; width?: number; height?: number; own?: string }
type ImageRow = { id: string; type: 'image-row'; images: ChatImage[] }
type ImageTools = { id: string; type: 'image-tools'; name: string; tools: ToolBlock[]; images: ChatImage[] }
type VideoBlock = Omit<Extract<Block, { type: 'file' }>, 'type'> & { type: 'video' }
export type DisplayBlock = Exclude<Block, ImageBlock | ToolBlock> | ImageRow | ImageTools | VideoBlock | { id: string; type: 'app'; app: AppPresentation }
  | { id: string; type: 'card'; callId: string; card: ChatCard }

function attachmentImage(block: ImageBlock): ChatImage {
  const { attachmentId, ...metadata } = block.attachment
  return { id: block.id, file: { source: 'attachment', attachmentId }, ...metadata }
}

// Only explicit presented raster files become previews. Markdown links and uploaded
// file blocks keep their existing semantics. A failed preview falls back to a file.
export function isPresentedImage(file: FileRef) {
  return file.source === 'presented' && /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.path)
}

export function isPresentedVideo(file: FileRef) {
  return file.source === 'presented' && /\.(mp4|webm|mov|m4v)$/i.test(file.path)
}

/** What a message shows. The steps behind it are not shown: the sign of typing covers the wait, and the answer the rest. */
export function groupDisplayBlocks(blocks: Block[], toolResults: Transcript['toolResults']): DisplayBlock[] {
  const groups: DisplayBlock[] = []
  const image = (item: ChatImage) => {
    const previous = groups.at(-1)
    if (previous?.type === 'image-row') previous.images.push(item)
    else groups.push({ id: item.id, type: 'image-row', images: [item] })
  }
  for (const block of blocks) {
    const previous = groups.at(-1)
    if (block.type === 'tool' && (block.name === 'show_app' || block.name === 'show_map' || block.name === 'app')) {
      // A new App has its card from the moment it is created.
      const result = toolResults[block.callId]
      if (result?.app) groups.push({ id: block.id + '/app', type: 'app', app: result.app })
    } else if (block.type === 'tool' && (block.name === 'show_card' || block.name === 'publish')) {
      const result = toolResults[block.callId]
      if (result?.card && (block.name === 'show_card' || result.card.component === 'Post')) groups.push({ id: block.id + '/card', type: 'card', callId: block.callId, card: result.card })
    } else if (block.type === 'tool' && (block.name === 'readimage' || block.name === 'generateimage')) {
      const images = (toolResults[block.callId]?.images ?? []).map(attachmentImage)
      if (previous?.type === 'image-tools' && previous.name === block.name) {
        previous.tools.push(block)
        previous.images.push(...images)
      } else groups.push({ id: block.id, type: 'image-tools', name: block.name, tools: [block], images })
    } else if (block.type === 'image') image(attachmentImage(block))
    else if (block.type === 'file' && isPresentedImage(block.file)) {
      image({ id: block.id, file: block.file, name: block.name })
    } else if (block.type === 'file' && isPresentedVideo(block.file)) {
      groups.push({ ...block, type: 'video' })
    } else if (block.type === 'tool') {
      for (const result of toolResults[block.callId]?.images ?? []) image(attachmentImage(result))
    } else groups.push(block)
  }
  return groups
}

// User attachments precede the instruction visually, including older histories.
// Assistant blocks always retain their original interleaving.
export function messageBlocksForDisplay(message: Message): Block[] {
  if (message.role !== 'user') return message.blocks
  const blocks = withOwnCopies(message)
  return [...blocks.filter(block => block.type === 'image' || block.type === 'file'),
    ...blocks.filter(block => block.type !== 'image' && block.type !== 'file')]
}

type MessageData = { id: string; blocks: Block[]; replyTo?: MessageQuote; /** It put an emoji on the owner's message, which can be all of the answer. */ reacted?: boolean }
export type Message = MessageData & { role: 'user' | 'assistant' | 'notice'; turn?: number; step?: number; streaming?: boolean }
/** What the Host holds for a later step. Kami reads what is `steering` at the next step of the turn that runs. It is `read` once that step
 *  has begun, a moment before it is in the history. */
export type QueueItem = MessageData & { placement: 'queued' | 'steering'; read?: boolean }
export type Question = {
  id: string
  question: string
  header?: string
  detail?: string
  multiSelect?: boolean
  options?: { label: string; description?: string }[]
}
export type PendingQuestion = { callId: string; turn: number; step: number; state?: string; questions: Question[]; approval?: { tool: string; reason: string; detail: string; target?: PermissionMode; toolCallId: string } }
export type Answer = { id: string; selected: string[]; custom?: string }
type ToolStatus = 'succeeded' | 'failed' | 'cancelled'
type ToolProgress = { startedAt?: number; endedAt?: number; status?: ToolStatus; code?: string; images?: ImageBlock[]; app?: AppPresentation; card?: ChatCard }
type ToolResult = Pick<ToolProgress, 'code' | 'images' | 'app'> & { callId: string; status: ToolStatus; card?: unknown }

type Attempt = {
  attemptId: string
  revision: number
  turn: number
  step: number
  startedAfterSeq: number
  nextIndex: number
  texts: Record<number, string>
  /** The server has no such answer any more. */
  over?: boolean
}

// Execution errors are transient live feedback, not transcript messages.
export function turnEndNotice(event: SessionEvent): string {
  if (event.type !== 'turn/end') return ''
  const { reason } = event.data as { reason?: { kind?: string; error?: { code?: string } } }
  if (!reason?.kind || reason.kind === 'completed') return ''
  if (reason.kind === 'aborted' || reason.kind === 'interrupted') return 'The reply was interrupted.'
  return reason.kind === 'error' && reason.error?.code === 'AI_BILLING_OR_QUOTA_EXHAUSTED'
    ? 'Insufficient model service balance.' : 'The agent could not finish its reply.'
}

export type Transcript = {
  messages: Message[]
  seenThrough: number
  activeTurn: number | null
  /** When the owner last wrote here, as far as the chat is loaded. */
  ownerAt?: number
  /** The latest turns that ended as they should, not by an error or an interruption. */
  completedTurns?: number[]
  // Announce an empty final model step only after the turn completes normally.
  emptyReplyTurn?: number
  draft: Attempt | null
  queue: QueueItem[]
  questions: PendingQuestion[]
  /** Messages the Host holds until the owner sends them. They can wait for days, so they do not count as a question. */
  waitingDrafts?: SavedDraft[]
  openPosts?: SavedPost[]
  permission?: SessionPermission
  toolResults: Record<string, ToolProgress>
  /** Reactions and chosen answers, by message. Their messages do not have to be loaded. */
  marks?: ChatMarks
  /** Emojis for the typing bubble. Live only: they are in no history. */
  signs?: Sign[]
  // Client-only reset boundary for a restored stream snapshot, not a log fact.
  streamEpoch?: number
}

type Chunk = { type: string; index?: number; blockType?: string; text?: string; block?: { type: string; text?: string } }
type Frame = Omit<Attempt, 'nextIndex' | 'texts'> & {
  type: 'start' | 'chunk' | 'end'
  index?: number
  chunk?: Chunk
}

export function emptyTranscript(): Transcript {
  return { messages: [], seenThrough: -1, activeTurn: null, draft: null, queue: [], questions: [], toolResults: {} }
}

/** A message from this device that the history does not have yet, with the files that `keepSent` knows. `during` is the turn that ran
 *  when it was sent, as long as Kami has not read it there. */
export type Unsent = Message & { during?: number }
export function unsentMessage(id: string, text: string, replyTo?: MessageQuote, during?: number | null): Unsent {
  return { id, role: 'user', blocks: [...sentBlocks(id), ...text ? textMessage(id + '/text', text).blocks : []], ...(replyTo && { replyTo }), ...(during != null && { during }) }
}

/** What becomes of an unsent message as the chat goes on: nothing once the history or the queue shows it. */
export function settleUnsent(message: Unsent, state: Transcript): Unsent | undefined {
  if (state.messages.some(item => item.id === message.id) || visibleQueue(state, [message]).some(item => item.id === message.id)) return
  if (message.during !== undefined && state.queue.some(item => item.id === message.id && item.read)) { const { during: _, ...read } = message; return read }
  return message
}

const joining = new WeakMap<QueueItem, Message>()
function joiningMessage(item: QueueItem): Message {
  const known = joining.get(item)
  if (known) return known
  const { placement: _, read: _read, ...data } = item, message: Message = { ...data, role: 'user' }
  joining.set(item, message)
  return message
}

/** The chat as it stands: the history, what was sent and is not in it yet, and the answer that is being written. What was sent while Kami
 *  worked stands below that answer, until Kami has read it and goes on under it. */
export function chatMessages(state: Transcript, unsent: Unsent[] = []): Message[] {
  const known = new Set([...state.messages, ...visibleQueue(state, unsent)].map(item => item.id)), before: Message[] = [], after: Message[] = []
  for (const item of state.queue) if (!known.has(item.id)) {
    known.add(item.id)
    const later = item.placement === 'steering' && !item.read
    const sent = unsent.find(message => message.id === item.id)
    ;(later ? after : before).push(sent ?? joiningMessage(item))
  }
  for (const message of unsent) if (!known.has(message.id)) (message.during !== undefined && (!state.draft || state.draft.turn === message.during) ? after : before).push(message)
  return [...state.messages, ...before, ...(state.draft ? [attemptMessage(state.draft)] : []), ...after]
}

export function textMessage(id: string, text: string, role: Message['role'] = 'user'): Message {
  return { id, role, blocks: [{ id: id + '/0', type: 'text', text }] }
}

export function messageText(message: MessageData) {
  return message.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n')
}

/** What waits for a turn of its own while another one runs. Everything else that was sent stands in the chat, also a message that found no
 *  turn: the one that runs now is its own. */
export function visibleQueue(state: Transcript, unsent: Unsent[] = []) {
  if (state.activeTurn === null) return []
  return state.queue.filter(item => item.placement === 'queued' && !state.messages.some(message => message.id === item.id)
    && !unsent.some(message => message.id === item.id && message.during === undefined))
}

const replyGroups = new WeakMap<Message, { parts: Message[]; reply: Message }>()

/** Joins the steps of one turn. Unchanged steps give back the same reply object. */
export function groupAssistantReplies(messages: Message[]): Message[] {
  const groups: Message[][] = []
  for (const message of messages) {
    const previous = groups.at(-1)
    if (message.role === 'assistant' && previous?.[0].role === 'assistant' && message.turn === previous[0].turn) previous.push(message)
    else groups.push([message])
  }
  return groups.map(parts => {
    const [first] = parts
    if (parts.length === 1) return first
    const known = replyGroups.get(first)
    if (known && known.parts.length === parts.length && known.parts.every((part, index) => part === parts[index])) return known.reply
    const reply = { ...first, blocks: parts.flatMap(part => part.blocks) }
    replyGroups.set(first, { parts, reply })
    return reply
  })
}

/** Until 31 December 2026 a coding agent that had nothing to say left these words in the chat. */
const filler = /^(Completed the turn\.|Tools completed:\n- [\s\S]*)$/

/** A step that only used tools has nothing to show, and leaves no gap in the chat. `anchors` have something after them. */
export function showsNothing(message: Message, results: Transcript['toolResults'], anchors?: ReadonlySet<string>) {
  return message.role === 'assistant' && !message.replyTo && !message.blocks.some(block => anchors?.has(block.id))
    && groupDisplayBlocks(message.blocks, results).every(block => block.type === 'text' && !splitReplies(block.text).text.trim().replace(filler, ''))
}

const noResults: Transcript['toolResults'] = {}
const ownResults = new WeakMap<Message, { all: Transcript['toolResults']; own: Transcript['toolResults'] }>()

/** The tool results one message shows. The object changes only when one of them
 *  does, so that a running tool does not render every other message again. */
export function messageResults(message: Message, all: Transcript['toolResults']): Transcript['toolResults'] {
  const known = ownResults.get(message)
  if (known?.all === all) return known.own
  const calls = message.blocks.flatMap(block => block.type === 'tool' && all[block.callId] ? [block.callId] : [])
  const same = known && Object.keys(known.own).length === new Set(calls).size && calls.every(call => known.own[call] === all[call])
  const own = same ? known.own : calls.length ? Object.fromEntries(calls.map(call => [call, all[call]])) : noResults
  ownResults.set(message, { all, own })
  return own
}

// Split display grouping only, keeping one Assistant message and identity.
export function groupDisplaySections(blocks: Block[], results: Transcript['toolResults'], anchors: ReadonlySet<string> = new Set()) {
  const sections: { key: string; after: string; blocks: DisplayBlock[] }[] = []
  let pending: Block[] = []
  const flush = () => {
    if (pending.length) sections.push({ key: pending[0].id, after: pending.at(-1)!.id, blocks: groupDisplayBlocks(pending, results) })
    pending = []
  }
  for (const block of blocks) { pending.push(block); if (anchors.has(block.id)) flush() }
  flush()
  return sections
}

function appendMessage(state: Transcript, role: Message['role'], message: MessageData, turn?: number, step?: number): Transcript {
  if (!message.blocks?.length || state.messages.some(item => item.id === message.id)) return state
  return { ...state, messages: [...state.messages, { ...message, role, turn, ...(step === undefined ? {} : { step }) }] }
}

export function applySessionEvent(previous: Transcript, event: SessionEvent): Transcript {
  if (event.seq <= previous.seenThrough) return previous
  let state = { ...previous, seenThrough: event.seq }
  switch (event.type) {
    case 'user/message': {
      const message = event.data as MessageData & { source?: string }
      if (message.source === 'schedule' || message.source === 'background') {
        return appendMessage(state, 'notice', textMessage(message.id, message.source === 'schedule' ? 'Scheduled task' : 'Background task', 'notice'))
      }
      return appendMessage({ ...state, ownerAt: event.time }, 'user', message, state.activeTurn ?? undefined)
    }
    case 'assistant/message': {
      const { message, turn, step, delivery } = event.data as { message: MessageData; turn: number; step?: number; delivery?: boolean }
      if (delivery) {
        const files = new Map(message.blocks.map(block => [block.id, block]))
        const messages = state.messages.map(existing => {
          if (existing.role !== 'assistant' || existing.turn !== turn) return existing
          const blocks = existing.blocks.map(block => {
            const update = files.get(block.id)
            if (!update) return block
            files.delete(block.id)
            return update
          })
          return { ...existing, blocks }
        })
        return appendMessage({ ...state, messages }, 'assistant', { ...message, blocks: [...files.values()] }, turn)
      }
      if (state.draft && state.draft.turn === turn && state.draft.step === step && event.seq > state.draft.startedAfterSeq) {
        state = { ...state, draft: null }
      }
      state = { ...state, emptyReplyTurn: !message.reacted && message.blocks.every(block => block.type === 'text' && !block.text.trim()) ? turn : undefined }
      return appendMessage(state, 'assistant', message, turn, step)
    }
    case 'tool/call': {
      const { callId } = event.data as { callId: string }
      return { ...state, toolResults: { ...state.toolResults, [callId]: { startedAt: event.time } } }
    }
    case 'tool/result': {
      const { callId, status, code, images, app, card: raw } = event.data as ToolResult
      const card = status === 'succeeded' ? readCard(raw) : undefined
      return { ...state, toolResults: { ...state.toolResults,
        [callId]: { ...state.toolResults[callId], status, code, images, app, ...(card && { card }), endedAt: event.time } } }
    }
    case 'turn/start':
      return { ...state, activeTurn: (event.data as { turn: number }).turn }
    case 'turn/end': {
      const { turn, reason } = event.data as { turn: number; reason?: { kind?: string; error?: { code?: string } } }
      const emptyReply = state.emptyReplyTurn === turn
      state = {
        ...state,
        activeTurn: state.activeTurn === turn ? null : state.activeTurn,
        ...(reason?.kind === 'completed' && { completedTurns: [...state.completedTurns ?? [], turn].slice(-20) }),
        emptyReplyTurn: emptyReply ? undefined : state.emptyReplyTurn,
        draft: state.draft && state.draft.turn === turn && event.seq > state.draft.startedAfterSeq ? null : state.draft,
      }

      // Kami often ends without a word: after it said what it started, or when an agent reported and
      // there is nothing to add. Only a message of the owner that got no answer at all is worth a line.
      const mine = state.messages.filter(message => message.turn === turn)
      const answered = () => mine.some(message => message.role === 'assistant' && message.blocks.some(block =>
        block.type === 'text' ? !!block.text.trim() : block.type === 'tool' ? !!(state.toolResults[block.callId]?.card || state.toolResults[block.callId]?.app) : true))
      if (reason?.kind === 'completed' && emptyReply && mine.some(message => message.role === 'user') && !answered()) {
        return appendMessage(state, 'notice', textMessage('turn-end/' + event.seq, 'Kami finished without an answer.', 'notice'))
      }
      return state
    }
    default:
      return state
  }
}

type AttemptSnapshot = Omit<Attempt, 'texts' | 'revision'> & {
  stream: { type: string; index?: number; texts?: string[]; chunk?: Chunk }[]
}

function applyChunk(texts: Record<number, string>, chunk: Chunk) {
  const index = chunk.index ?? 0
  if (chunk.type === 'text-delta') texts[index] = (texts[index] ?? '') + (chunk.text ?? '')
  if (chunk.type === 'block-end' && chunk.block?.type === 'text') texts[index] = chunk.block.text ?? ''
}

export function attemptMessage(attempt: Attempt): Message {
  const blocks = Object.entries(attempt.texts).map(([index, text]) => ({
    id: attempt.attemptId + '/' + index, type: 'text' as const, text,
  }))
  return { id: attempt.attemptId, role: 'assistant', turn: attempt.turn, step: attempt.step, streaming: true, blocks }
}

/** A step begins with everything that waited for it. */
function readBy({ queue, draft }: Transcript, next: { turn: number; step: number }): QueueItem[] {
  if (draft && draft.turn === next.turn && draft.step === next.step || !queue.some(item => item.placement === 'steering' && !item.read)) return queue
  return queue.map(item => item.placement === 'steering' ? { ...item, read: true } : item)
}

export function applyStreamEvent(state: Transcript, kind: string, data: unknown): Transcript {
  if (kind === 'session') return applySessionEvent(state, data as SessionEvent)
  const through = (data as { throughSeq?: number | null })?.throughSeq
  if (through !== undefined && through !== null && through < state.seenThrough) return state
  if (kind === 'session.state') {
    const { activeTurn } = data as { activeTurn: number | null }
    return { ...state, activeTurn, draft: activeTurn === null || state.draft?.over ? null : state.draft }
  }
  if (kind === 'chat.idle') return { ...state, draft: null, activeTurn: null }
  if (kind === 'chat.sign') return { ...state, signs: addSign(state.signs, data as Sign) }
  if (kind === 'chat.marks') return { ...state, marks: mergeMarks(state.marks, (data as { marks: ChatMarks }).marks) }
  if (kind === 'queue.state') {
    const read = new Set(state.queue.filter(item => item.read).map(item => item.id))
    return { ...state, queue: (data as { queue: QueueItem[] }).queue.map(item => read.has(item.id) ? { ...item, read: true } : item) }
  }
  if (kind === 'permissions.state') return { ...state, permission: data as SessionPermission }
  if (kind === 'drafts.state') {
    const { drafts, posts } = data as { drafts?: SavedDraft[]; posts?: SavedPost[] }
    return { ...state, waitingDrafts: drafts ?? [], openPosts: posts ?? [] }
  }
  if (kind === 'questions.state') return { ...state, questions: (data as { questions?: PendingQuestion[] }).questions ?? [] }
  if (kind === 'assistant-stream-baseline') {
    state = { ...state, streamEpoch: (state.streamEpoch ?? 0) + 1 }
    const { baseline } = data as { baseline: { revision: number; activeAttempt?: AttemptSnapshot } }
    const current = baseline.activeAttempt
    // The answer was finished or dropped while the connection was away. A saved one is among the events that follow now, so
    // what stands in the chat stays until they are all here.
    if (!current) return { ...state, draft: state.draft && { ...state.draft, over: true } }
    const { stream, ...attempt } = current
    const texts: Record<number, string> = {}
    for (const record of stream) {
      if (record.type === 'text-chunks') {
        applyChunk(texts, { type: 'text-delta', index: record.index, text: record.texts?.join('') })
      } else if (record.type === 'chunk' && record.chunk) {
        applyChunk(texts, record.chunk)
      }
    }
    return { ...state, queue: readBy(state, attempt), draft: { ...attempt, revision: baseline.revision, texts } }
  }
  if (kind !== 'assistant-stream') return state
  const { frame } = data as { frame: Frame }
  if (frame.type === 'start') {
    if (state.draft && frame.revision < state.draft.revision) return state
    if (state.draft?.attemptId === frame.attemptId) return state
    return { ...state, queue: readBy(state, frame), draft: { ...frame, nextIndex: 0, texts: {} } }
  }
  const draft = state.draft
  if (!draft || frame.attemptId !== draft.attemptId || frame.revision < draft.revision) return state
  if (frame.index !== undefined && frame.index < draft.nextIndex) return state
  if (frame.index !== draft.nextIndex) return { ...state, draft: null }
  if (frame.type === 'end') return state
  const texts = { ...draft.texts }
  if (frame.chunk) applyChunk(texts, frame.chunk)
  return { ...state, draft: { ...draft, revision: frame.revision, texts, nextIndex: draft.nextIndex + 1 } }
}
