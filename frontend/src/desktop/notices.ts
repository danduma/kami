import type { Answer } from '../chat/transcript.ts'

/** What the server announces. It writes the text, so that a notification says the same as the chat. */
export type Notice = { seq: number; sessionId: string; text: string; /** The message it is about. */ messageId?: string; /** It answers the owner. */ reply?: boolean; /** The answers that Kami offers. */ replies?: string[]
  /** What the text asks. Without an `id` it can only be answered in the chat. */ question?: { callId: string; id?: string }; signIn?: { kind: string; id: string } }
export type NoticePage = { notices: Notice[]; latest: number; name?: string }
/** What was written or chosen on a notification. */
export type NoticeAnswer = { chat: string; account: string; text: string; chosen?: boolean; question?: { callId: string; id: string }; about?: string }

const patience = 8 // Seconds. A notice is saved a moment after its turn has ended.

/** Looks up what is new in each account when something happened there. */
export class NoticeReader {
  private readonly seen = new Map<string, number>()
  private readonly looking = new Set<string>()
  private readonly again = new Set<string>()
  private readonly read: (account: string, query: string) => Promise<NoticePage>
  private readonly tell: (account: string, notice: Notice, name?: string) => void
  constructor(read: (account: string, query: string) => Promise<NoticePage>, tell: (account: string, notice: Notice, name?: string) => void) { this.read = read; this.tell = tell }

  /** What is there already is no news. */
  begin(account: string) { return this.seen.has(account) ? Promise.resolve() : this.look(account) }
  async look(account: string): Promise<void> {
    if (this.looking.has(account)) { this.again.add(account); return }
    this.looking.add(account)
    try {
      do {
        this.again.delete(account)
        const after = this.seen.get(account)
        const page = await this.read(account, '?replies=1' + (after === undefined ? '' : '&after=' + after + '&wait=' + patience))
        this.seen.set(account, page.latest)
        if (after !== undefined) for (const notice of page.notices) this.tell(account, notice, page.name)
      } while (this.again.has(account))
    } catch { /* Its Host is stopped or out of reach. The next look goes on from the same place. */ } finally { this.looking.delete(account) }
  }
}

type Calls = { send(account: string, chat: string, text: string, chosen: boolean, about?: string): Promise<unknown>; answer(account: string, chat: string, callId: string, answers: Answer[]): Promise<unknown> }
/** Sends it to where the notice came from, or into the chat if that was answered or is gone. */
export async function answerNotice({ chat, account, text, chosen = false, question, about }: NoticeAnswer, calls: Calls) {
  if (question || about) {
    try {
      await (question ? calls.answer(account, chat, question.callId, [{ id: question.id, selected: chosen ? [text] : [], ...(!chosen && { custom: text }) }]) : calls.send(account, chat, text, chosen, about))
      return
    } catch (error) {
      const { status } = error as { status?: number }
      if (!status || status >= 500) throw error
    }
  }
  await calls.send(account, chat, text, chosen)
}
