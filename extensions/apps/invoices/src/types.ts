import type { Amount, SharedFile } from '@kami/apps'
import { daysUntil, t, type From, type Tone } from '@kami/apps/company'

export type LineOf = { item?: string; text: string; quantity?: number; unit?: string; price?: Amount; per?: number; discount?: number; tax?: number; taxKind?: string; net?: Amount }
export type Paper = {
  kind: string; number?: string; party?: string; partyName?: string; title?: string; state?: string; issued?: string; due?: string; delivered?: string; deliveredTo?: string; currency?: string; language?: string; intro?: string; footer?: string; reference?: string
  lines?: LineOf[]; discount?: number; net?: Amount; tax?: Amount; gross?: Amount; taxes?: { rate: number; amount: Amount }[]; paid?: Amount; open?: Amount; paidOn?: string; payments?: { on: string; amount: Amount }[]; file?: SharedFile; einvoice?: SharedFile
  of?: string; reminders?: { on: string; level: number; to?: string }[]; sentAt?: string; sentTo?: string; category?: string; unsure?: boolean; note?: string; from?: From; commitment?: string; [key: string]: unknown
}
export type Owed = { id: string; kind: string; number?: string; party?: string; name?: string; due?: string; open: Amount; late: number; reminders?: number; remindedOn?: string }
export type Ages = { currency: string; notDue: number; all: number }
export type OpenReport = { fromCustomers: Owed[] | null; fromCustomersByAge: Ages[] | null; toPay: Owed[] | null; toPayByAge: Ages[] | null }

export const kinds: Record<string, string> = { quote: 'Quote', order: 'Order', invoice: 'Invoice', credit: 'Credit note', bill: 'Bill', receipt: 'Receipt', contract: 'Contract' }
export const incoming = (paper: Paper) => ['bill', 'receipt', 'contract'].includes(paper.kind)

/** The state in one word, with how bad it is. */
export function stateOf(paper: Paper): [string, Tone] {
  const late = paper.due && ['open', 'part'].includes(paper.state ?? '') && ['invoice', 'bill'].includes(paper.kind) ? -daysUntil(paper.due) : 0
  if (paper.unsure) return [t('Please check'), 'warn']
  if (late > 0) return [t('{days} days late', { days: late }), 'bad']
  switch (paper.state) {
    case 'draft': case undefined: return [t('Draft'), 'accent']
    case 'open': return paper.kind === 'invoice' && !paper.sentAt ? [t('Not sent yet'), 'warn'] : [t('Open'), 'plain']
    case 'part': return [t('Partly paid'), 'warn']
    case 'paid': return [t('Paid'), 'good']
    case 'accepted': return [t('Accepted'), 'good']
    case 'declined': return [t('Declined'), 'plain']
    case 'done': return [t('Done'), 'good']
    default: return [t('Cancelled'), 'plain']
  }
}
