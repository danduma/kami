import type { Amount, SharedFile } from '@kami/apps'
import { day, money, t, type Drawing } from '@kami/apps/company'

export type Match = { paper: string; amount: Amount }
export type Movement = { account: string; day: string; amount: Amount; name?: string; text?: string; iban?: string; reference?: string; category?: string; party?: string; matches?: Match[]; state: 'question' | 'clear' | 'left-out'; question?: string; suggestion?: Suggestion; transfer?: string; receipt?: SharedFile; noReceipt?: boolean; by?: string; note?: string; bankId?: string; source?: string; commitment?: string; [key: string]: unknown }
export type Suggestion = { category?: string; party?: string; matches?: Match[]; transfer?: string }
export type Question = { id: string; day: string; amount: Amount; name?: string; text?: string; question?: string; suggestion?: Suggestion; before?: { day: string; amount: Amount; category: string; party?: string }[] }
export type Category = { name: string; kind: string; number?: string; receipt?: boolean; archived?: boolean }
export type Commitment = { name: string; kind: string; flow: 'in' | 'out'; amount: Amount; every: string; next: string; ended?: boolean; template?: string }
export type Expected = { on: string; name: string; amount: number; kind: string; id?: string; due?: string; paysAfter?: number; guess?: boolean }
export type Week = { from: string; to: string; start: number; in: number; out: number; end: number; items: Expected[]; changed?: number }
export type Forecast = { currency: string; weeks: Week[]; lowest: number; lowestChanged?: number; minimum?: Amount; below?: string; belowChanged?: string; unlikely?: { id: string; name?: string; number?: string; open: Amount; late: number }[]; left?: string[]; balancesUntil?: string }
export type Balances = { accounts: { id: string; name: string; kind: string; currency: string; books: Amount; balance?: Amount; balanceOn?: string; until?: string }[]; together: Record<string, number> }
export type MonthSums = { month: string; income: number; costs: number; profit: number }
export type Profit = { from: string; to: string; currencies: Record<string, { income: Amount; costs: Amount; profit: Amount; categories: { category: string; name: string; kind: string; net: Amount }[]; months: MonthSums[] }>; unsorted: number }
export type Change = { name: string; flow: 'in' | 'out'; amount: number; on: string; every: string; until?: string }

export const accountIcon = (kind: string): Drawing => kind === 'bank' || kind === 'loan' ? 'bank' : kind === 'cash' ? 'coin' : 'paper'
/** What Kami wants to know about a line. Its two own questions are said in the owner's language. */
export function questionOf(question?: string) {
  const other = question?.match(/^What are the other (.+)\?$/)
  return !question || question === 'What was it for?' ? t('What was it for?') : other ? t('What are the other {amount}?', { amount: other[1] }) : question
}
/** Why something stands in a week. */
export function reasonOf(item: Expected, today: string) {
  if (item.kind === 'repeats') return t('Repeats')
  if (item.kind === 'change') return t('Your what-if')
  if (!item.due) return ''
  if (item.due < today) return t('Late since {day}', { day: day(item.due, 'within') })
  return [t('Due on {day}', { day: day(item.due, 'within') }), item.paysAfter && (item.paysAfter > 0 ? t('usually pays {days} days late', { days: item.paysAfter }) : t('usually pays {days} days early', { days: -item.paysAfter }))].filter(Boolean).join(' · ')
}
/** Amounts for the edge of a chart, without cents. */
export const whole = (currency: string) => (value: number) => money({ amount: value, currency }, { whole: true })
