import { AnswerSpeech, type Answer } from './answerSpeech.ts'
import { speechPath, speechProblem } from './voiceStream.ts'

/** The sound of a call: the microphone goes to ChatGPT, and its voice comes back. */
export type Peer = { offer: string; accept: (answer: string) => Promise<void>; mute: (muted: boolean) => void; close: () => void }
export type LiveState = {
  phase: 'connecting' | 'live' | 'ended'
  muted: boolean
  caption?: { role: 'user' | 'assistant'; text: string; final: boolean }
  /** From a request until its answer is finished. */
  working: boolean
  problem?: string
  /** The call was never up, so another way to talk can take its place. */
  neverUp?: boolean
}
/** The person's own words. What Kami says is in the chat, and does not belong where one writes. */
export const liveCaption = (state: LiveState) => state.caption?.role === 'user' ? state.caption.text : undefined
type Event = { seq: number; type: 'caption' | 'request' | 'ended'; role?: 'user' | 'assistant'; text?: string; final?: boolean; error?: string }
type Request = <T>(path: string, options?: RequestInit) => Promise<T>
export type About = { name: string; language: string; last: string }

export const callProblem = 'The call could not be connected. Try again.'
const pollFailures = 5
const send = (method: string, body?: unknown): RequestInit => ({ method, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })

/** One spoken conversation. The Host tells what was asked for, and gets the answer to read out. */
export class LiveCall {
  private state: LiveState = { phase: 'connecting', muted: false, working: false }
  private peer: Peer | undefined
  private id = ''
  private life = new AbortController()
  private request: Request
  private onState: (state: LiveState) => void
  private onRequest: (text: string) => void
  private retry: number
  private speech: AnswerSpeech
  private silent = false
  /** `rest` is what to say where a long answer is cut. */
  constructor(request: Request, onState: (state: LiveState) => void, onRequest: (text: string) => void, rest: () => string, retry = 1000) {
    this.request = request; this.onState = onState; this.onRequest = onRequest; this.retry = retry
    this.speech = new AnswerSpeech(text => this.speak(text), rest)
  }

  private set(change: Partial<LiveState>) { this.state = { ...this.state, ...change }; this.onState(this.state) }
  private get over() { return this.life.signal.aborted }
  private path(more = '') { return speechPath + '/calls/' + encodeURIComponent(this.id) + more }

  async start(about: About, open: (lost: () => void) => Promise<Peer>) {
    try {
      const peer = await open(() => this.end(callProblem))
      if (this.over) { peer.close(); return }
      this.peer = peer
      const { id, sdp } = await this.request<{ id: string; sdp: string }>(speechPath + '/calls', send('POST', { sdp: peer.offer, ...about }))
      this.id = id
      if (this.over) { this.tellHost(); return }
      await peer.accept(sdp)
      if (this.over) return
      this.set({ phase: 'live' })
      void this.follow()
    } catch (error) { if (!this.over) this.end(speechProblem(error, callProblem)) }
  }

  private async follow() {
    for (let after = 0, failures = 0; !this.over;) {
      try {
        const { events } = await this.request<{ events: Event[] }>(this.path('?after=' + after), { signal: this.life.signal })
        failures = 0
        for (const event of events) {
          if (this.over) return
          after = event.seq
          this.take(event)
        }
      } catch (error) {
        if (this.over) return
        if (++failures > pollFailures || (error as { status?: number }).status === 404) { this.end(callProblem); return }
        await new Promise(resolve => setTimeout(resolve, this.retry))
      }
    }
  }

  private take(event: Event) {
    // The last words of the person can come when the answer to them has begun.
    const late = event.role === 'user' && event.final && this.state.caption?.role === 'assistant' && !this.state.caption.final
    if (event.type === 'caption' && event.role === 'user') this.speech.listen(Boolean(event.final))
    if (event.type === 'caption' && event.role && !late) this.set({ caption: { role: event.role, text: (event.text ?? '').trim(), final: Boolean(event.final) } })
    if (event.type === 'request' && event.text) { this.speech.drop(); this.silent = true; this.set({ working: true }); this.onRequest(event.text) }
    if (event.type === 'ended') this.end(event.error ? speechProblem(event.error, callProblem) : undefined)
  }

  /** What the chat says already. Only what comes after it is read aloud. */
  begin(answers: Answer[]) { this.speech.begin(answers) }
  /** Reads the answers of the chat aloud while they are written. */
  answers(answers: Answer[]) { if (this.state.phase === 'live') this.speech.update(answers) }
  /** The chat has finished what was asked for. `unspoken` is said if there was nothing to read. */
  finished(unspoken: string) {
    if (!this.state.working) return
    this.set({ working: false })
    if (this.silent && !this.speech.waiting) void this.speak(unspoken)
  }
  /** Says something once. */
  async speak(text: string) {
    if (this.over || !this.id) return
    this.silent = false
    await this.request(this.path('/speech'), send('POST', { text })).catch(() => { /* The answer is in the chat. */ })
  }
  mute(muted: boolean) { this.peer?.mute(muted); this.set({ muted }) }
  hangUp() { this.end() }

  private tellHost() { if (this.id) void this.request(this.path(), send('DELETE')).catch(() => { /* It also ends calls that nobody follows. */ }) }
  private end(problem?: string) {
    if (this.over) return
    this.life.abort()
    this.speech.stop()
    this.peer?.close()
    this.tellHost()
    this.set({ phase: 'ended', working: false, problem, neverUp: this.state.phase === 'connecting' })
  }
}
