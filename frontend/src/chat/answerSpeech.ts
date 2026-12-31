import { spokenText } from './plainText.ts'
import { messageText, type Transcript } from './transcript.ts'

/** What Kami says, as it is written. `over` says that nothing more comes. */
export type Answer = { key: string; text: string; over: boolean }

/** After the first words, the sentences go in lumps, so that a fast answer is not a flood of requests. */
const lump = 1200
/** About a minute and a half is plenty to listen to. */
const longest = 1500
/** Less than this, while more is coming, is no sentence but something like “Dr.”. */
const shortest = 12
/** Somebody who talks is not interrupted. ChatGPT tells late when they are done, or not at all. */
const talking = 8000, pause = 700

/** The last answers of a chat. An answer keeps its key when it is finished and gets a place in the chat. */
export function answersOf(state: Pick<Transcript, 'messages' | 'draft'>): Answer[] {
  const key = (item: { turn?: number; step?: number; id: string }) => item.turn === undefined ? item.id : item.turn + '/' + item.step
  const answers = state.messages.filter(message => message.role === 'assistant').slice(-12).map(message => ({ key: key(message), text: messageText(message), over: true }))
  const { draft } = state, last = draft && key({ ...draft, id: draft.attemptId })
  if (draft && last && !answers.some(answer => answer.key === last)) answers.push({ key: last, text: Object.values(draft.texts).join('\n'), over: false })
  return answers
}

/** The part of a growing text that ends with a sentence. */
export function sentences(text: string) {
  let end = 0
  for (const mark of text.matchAll(/[.!?…]+["'”’)\]]*(?=\s)|[。！？]+[”’」』）]*|\n/gu)) {
    const until = mark.index + mark[0].length
    if (!/(^|\n)\s*\d+[.)]$/.test(text.slice(0, until))) end = until // The number of a list is no sentence.
  }
  return text.slice(0, end)
}

function shortened(text: string) {
  if (text.length <= longest) return text
  const head = text.slice(0, longest), whole = sentences(head)
  return whole.length > longest / 2 ? whole : head
}

/** Reads answers aloud while they are written: whole sentences, each of them once. */
export class AnswerSpeech {
  private readonly heard = new Map<string, { said: string; left: boolean }>()
  private readonly old = new Set<string>()
  private answers: Answer[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private next = 0
  private quiet = 0
  private busy = false
  private readonly say: (text: string) => Promise<void>
  private readonly rest: () => string
  /** `rest` is what to say where a long answer is cut. */
  constructor(say: (text: string) => Promise<void>, rest: () => string) { this.say = say; this.rest = rest }

  /** What is in the chat already is not read. */
  begin(answers: Answer[]) { for (const answer of answers) { this.old.add(answer.key); this.heard.set(answer.key, { said: spokenText(answer.text), left: answer.over }) } }
  update(answers: Answer[]) {
    const last = answers.map(answer => this.old.has(answer.key)).lastIndexOf(true)
    this.answers = answers.slice(Math.max(0, last)) // Earlier messages can be loaded during a call.
    this.flush()
  }
  /** The person says something. */
  listen(done: boolean) { this.quiet = Date.now() + (done ? pause : talking); this.flush() }
  /** They asked for something else, so what was being read stays in the chat. */
  drop() { for (const seen of this.heard.values()) if (seen.said) seen.left = true }
  stop() { this.answers = []; this.flush() }
  /** Something will still be said, once it is quiet. */
  get waiting() { return this.busy || this.timer !== undefined }

  private flush() {
    clearTimeout(this.timer); this.timer = undefined
    if (this.busy) return
    for (const answer of this.answers) {
      const seen = this.heard.get(answer.key) ?? { said: '', left: false }, now = Date.now()
      this.heard.set(answer.key, seen)
      if (seen.left) continue
      const wait = Math.max(this.quiet, answer.over ? 0 : this.next) - now
      if (wait > 0) { this.timer = setTimeout(() => this.flush(), wait); return }
      const full = spokenText(answer.text), short = shortened(full), cut = short.length < full.length, whole = answer.over || cut
      const ready = whole ? short : sentences(short)
      // What was said cannot be taken back. An answer that was written anew stays in the chat.
      const known = ready.startsWith(seen.said), piece = known ? ready.slice(seen.said.length).trim() : ''
      if (whole) seen.left = true
      if (piece && (whole || piece.length >= shortest)) {
        seen.said = ready
        this.next = now + lump; this.busy = true
        void this.say(cut ? piece + ' ' + this.rest() : piece).finally(() => { this.busy = false; this.flush() })
        return
      }
      if (!whole) return
    }
  }
}
