import type { Block, Message } from './transcript.ts'

/** `shown` is a length. A text is `done` when no more of it can come, and `stalled` when nothing came for a while. `take` counts how
 *  often other words took its place. */
type Text = { target: string; shown: number; done: boolean; stalled: boolean; grewAt: number; played: boolean; take: number }
export type PlaybackView = { messages: Message[]; pending: boolean; pendingTurn?: number }

// Text comes in phrases, on a calm beat, so that each movement of the chat can come to rest before the next one. After the last one the chat
// rests until most of that has been seen, before it shows what follows.
const beat = 340, rest = 600, patience = 1200
// Markdown that is never closed must not hold back a long line.
const longest = 400
const marks = [/!?\[[^\]]*$/, /!?\[[^\]]*\]\([^)]*$/, /(?<![*\w])\*(?![*\s])[^*]*$/]

/** How much of a text that is still arriving will look the same once the rest is there: whole words,
 *  and no Markdown that is only half written, which would change its shape in front of the reader. */
export function settled(text: string) {
  const start = text.lastIndexOf('\n') + 1, line = text.slice(start)
  if ((text.match(/^\s*(?:```|~~~)/gm)?.length ?? 0) % 2) return start // Code comes in whole lines.
  if (/^\s*\|/.test(line) || !line) {
    // The first row of a table is a paragraph until the next one is there.
    const before = text.slice(0, start).trimEnd().split('\n')
    return /^\s*\|/.test(before.at(-1) ?? '') && !/^\s*\|/.test(before.at(-2) ?? '') ? text.lastIndexOf(before.at(-1)!, start) : start
  }
  // A bullet or a rule with nothing after it can still become something else.
  if (/^[\s\-=*+#>|:_~`]*(?:\d+[.)]?)?\s*$/.test(line)) return start
  let end = 0
  for (const { index, 0: found } of line.matchAll(/\s+|[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef](?=.)/gu)) end = index + found.length
  if (line.length <= longest) {
    let words = line.slice(0, end)
    if (words.split('`').length % 2 === 0) words = words.slice(0, words.lastIndexOf('`'))
    if (words.split('**').length % 2 === 0) words = words.slice(0, words.lastIndexOf('**'))
    for (const mark of marks) { const open = words.search(mark); if (open >= 0) words = words.slice(0, open) }
    end = words.length
  }
  return start + end
}

// Draft IDs and committed message/block IDs differ. turn/step is the common
// identity already carried by both; file-only deliveries keep their own ID.
export function messageKey(message: Message) {
  return message.role === 'assistant' && message.turn !== undefined && message.step !== undefined
    ? `step/${message.turn}/${message.step}` : `message/${message.id}`
}
function textKeys(message: Message) {
  let index = 0
  return message.blocks.map(block => block.type === 'text' ? `${messageKey(message)}/text/${index++}` : '')
}

/** How much of `text` may show at once when it takes the place of another one. The bubble stands in the chat already,
 *  so it is never empty: it would go away, and come again as if it were new. */
function replaced({ target, shown }: Text, text: string, done: boolean): { shown: number; same: boolean } {
  let common = 0
  while (common < shown && target[common] === text[common]) common++
  if (common && !target.slice(common, shown).trim()) return { shown: common, same: true }
  // The end of what was said can be all of the answer. What stands there of it stays.
  const head = text.slice(0, 12)
  for (let start = head ? target.indexOf(head) : -1; start >= 0 && start < shown; start = target.indexOf(head, start + 1)) {
    if (text.startsWith(target.slice(start).trimEnd())) return { shown: Math.min(shown - start, text.length), same: true }
  }
  return { shown: done ? text.length : settled(text), same: false }
}

/** Presentation only. Received messages and stream cursors are never modified. */
export class TextPlayback {
  private source: Message[] = []
  private texts = new Map<string, Text>()
  private known = new Set<string>()
  private ordered: { key: string; turn?: number }[] = []
  private initialized = false
  private enabled = false
  private epoch = 0
  /** Until when nothing new comes, and the text it waits for. */
  private held?: { until: number; key: string }
  // A finished message keeps its identity between frames, so its row can skip rendering.
  private finished = new WeakMap<Message, Message>()

  sync(messages: Message[], enabled: boolean, epoch: number, now: number) {
    const snap = !this.initialized || !enabled || enabled !== this.enabled || epoch !== this.epoch
    if (!snap) {
      // A later step's live frame can outrun the 500ms journal projection.
      // Keep the previous step's provisional text until its commit arrives,
      // but only while a later live draft proves this is still the same turn.
      // Cancellation, a reset baseline and same-step retries do not retain it.
      const received = new Set(messages.map(messageKey))
      for (const previous of this.source) {
        if (!previous.streaming || received.has(messageKey(previous))) continue
        const later = messages.findIndex(message => message.streaming && message.turn === previous.turn &&
          message.step !== undefined && previous.step !== undefined && message.step > previous.step)
        if (later < 0) continue
        // It keeps its place: what was sent while it was written stays under it.
        const above = this.source.slice(0, this.source.indexOf(previous)).map(messageKey).reverse()
        const after = above.map(key => messages.findIndex(message => messageKey(message) === key)).find(index => index >= 0)
        const place = Math.min(later, after === undefined ? later : after + 1)
        messages = [...messages.slice(0, place), previous, ...messages.slice(place)]
      }
    }
    const lastKnown = messages.reduce((last, message, index) => this.known.has(messageKey(message)) ? index : last, -1)
    const next = new Map<string, Text>()
    const ordered: typeof this.ordered = []
    messages.forEach((message, position) => {
      if (message.role !== 'assistant') return
      const keys = textKeys(message)
      message.blocks.forEach((block, index) => {
        if (block.type !== 'text') return
        const key = keys[index]
        const previous = this.texts.get(key)
        const done = !message.streaming || index < message.blocks.length - 1 || messages.slice(position + 1).some(later => later.role === 'assistant')
        let shown = previous?.shown ?? 0, take = previous?.take ?? 0
        const known = snap || !previous && position < lastKnown
        if (known) shown = block.text.length
        else if (previous?.shown && !block.text.startsWith(previous.target)) {
          const now = replaced(previous, block.text, done)
          // The old words stay until there is something to put in their place.
          if (!now.shown && !done) { next.set(key, previous); ordered.push({ key, turn: message.turn }); return }
          shown = now.shown
          if (!now.same) take++
        }
        const same = previous?.target === block.text
        next.set(key, { target: block.text, shown, take, stalled: same && previous.stalled, grewAt: same ? previous.grewAt : now, played: !known && !!previous?.played, done })
        ordered.push({ key, turn: message.turn })
      })
    })
    this.source = messages
    this.texts = next
    this.ordered = ordered
    this.known = new Set(messages.map(messageKey))
    this.enabled = enabled
    this.epoch = epoch
    this.initialized = true
    if (snap || this.held && !next.has(this.held.key)) this.held = undefined
  }

  private waits(key: string) {
    const { target, shown, done, stalled } = this.texts.get(key)!
    return shown < target.length || this.enabled && !done && !stalled || this.held?.key === key
  }
  get pending() { return this.ordered.some(({ key }) => this.waits(key)) }

  /** Says whether there is something new to draw. */
  advance(now: number) {
    if (this.held && now < this.held.until) return false
    let changed = !!this.held
    this.held = undefined
    const waiting = this.ordered.filter(({ key }) => this.waits(key)), key = waiting[0]?.key
    if (key === undefined) return changed
    const text = this.texts.get(key)!
    if (!text.done && !text.stalled && now - text.grewAt >= patience) changed = text.stalled = true
    const end = text.done || text.stalled ? text.target.length : settled(text.target)
    if (end <= text.shown) return changed
    text.shown = end
    text.played = true
    // With more to come after it, a text gets its share of the rest.
    this.held = { key, until: now + (text.done ? rest / waiting.length : beat) }
    return true
  }

  view(): PlaybackView {
    let blocked = false
    let pendingTurn: number | undefined
    const messages: Message[] = []
    for (const message of this.source) {
      if (message.role !== 'assistant') { messages.push(message); continue }
      if (blocked) continue
      const done = this.finished.get(message)
      if (done) { messages.push(done); continue }
      const keys = textKeys(message)
      const blocks: Block[] = []
      for (let index = 0; index < message.blocks.length; index++) {
        const block = message.blocks[index]
        if (block.type !== 'text') { blocks.push(block); continue }
        const text = this.texts.get(keys[index])!
        const value = text.target.slice(0, text.shown)
        if (value) blocks.push({ ...block, id: keys[index], text: value, ...(text.played && { play: text.done || text.stalled ? 'whole' : 'part' }), ...(text.take && { take: text.take }) })
        if (this.waits(keys[index])) { blocked = true; pendingTurn = message.turn; break }
      }
      if (!blocks.length) continue
      const shown = { ...message, id: messageKey(message), blocks }
      if (!blocked) this.finished.set(message, shown)
      messages.push(shown)
    }
    return { messages, pending: this.pending, pendingTurn }
  }
}
