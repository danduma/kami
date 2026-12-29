import type { Amount } from '@kami/apps'
import { day, t, type Drawing, type From, type Tone } from '@kami/apps/company'

export type Message = { at?: string; from: 'them' | 'us' | 'note'; by?: string; text: string }
export type Case = { title: string; kind?: string; state: 'new' | 'working' | 'waiting' | 'solved'; urgency?: string; party?: string; sender?: string; channel?: string; receivedAt?: string; due?: string; answeredAt?: string; solvedAt?: string; messages?: Message[]; draft?: string; paper?: string; cause?: string; outcome?: string; cost?: Amount; link?: string; note?: string; from?: From; [key: string]: unknown }
export const icons: Record<string, Drawing> = { question: 'question', complaint: 'megaphone', return: 'box', request: 'note', other: 'chat' }

/** What matters about a case now: that it is late, until when it needs an answer, or that they are to answer. */
export function stateOf(value: Case): [string, Tone] {
  if (value.state === 'solved') return [t('Solved'), 'good']
  if (value.state === 'waiting') return [t('Waiting for them'), 'plain']
  if (value.due) return Date.parse(value.due) < Date.now() ? [t('Late'), 'bad'] : [t('until {day}', { day: day(value.due, 'within') }), value.urgency === 'high' ? 'warn' : 'plain']
  return value.urgency === 'high' ? [t('Urgent'), 'warn'] : [t(value.state === 'new' ? 'New' : 'Working'), 'accent']
}
export const now = () => new Date().toISOString()
/** A mail address to answer to. */
export const mailOf = (value: Case, emails?: string[]) => value.sender?.includes('@') ? value.sender : emails?.[0]
