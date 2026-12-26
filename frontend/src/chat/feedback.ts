// What the owner says about a message with a button, shared by the web and mobile apps.
export type Verdict = 'good' | 'poor' | 'stop'
export type Feedback = {
  sessionId: string; messageId: string; verdict: Verdict; note?: string; at: string
  /** Missing when the message is gone. */
  text?: string
  /** Kami started the message. */
  unasked?: boolean
}

export const verdicts: readonly { verdict: Verdict; label: string }[] = [
  { verdict: 'stop', label: 'Stop messages like this' },
  { verdict: 'poor', label: 'Not useful' },
  { verdict: 'good', label: 'More like this' },
]
export const verdictLabel = (verdict: Verdict) => verdicts.find(item => item.verdict === verdict)?.label ?? verdict
export const maxFeedbackNote = 1000

type Request = <T>(path: string, init?: RequestInit) => Promise<T>
export function feedbackApi(request: Request) {
  const set = (chat: string, message: string, body: { verdict: Verdict | ''; note?: string }) =>
    request<void>('/v1/sessions/' + encodeURIComponent(chat) + '/messages/' + encodeURIComponent(message) + '/feedback',
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  /** Newest first. */
  const list = async () => (await request<{ feedback: Feedback[] }>('/v1/memory/feedback')).feedback.reverse()
  return {
    list,
    find: async (chat: string, message: string) => (await list()).find(item => item.sessionId === chat && item.messageId === message),
    save: (chat: string, message: string, verdict: Verdict, note: string) => set(chat, message, { verdict, note: note.trim() }),
    takeBack: (chat: string, message: string) => set(chat, message, { verdict: '' }),
  }
}
