import type { Amount } from '../index.jsx'
import { language, t } from './words.ts'

/** How many digits a currency has after the point. */
export const digits = (currency: string) => {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2 } catch { return 2 }
}
/** An amount in words. `whole` leaves the cents out, for large sums in little room. */
export function money(amount?: Amount | null, options: { whole?: boolean; sign?: boolean } = {}) {
  if (!amount) return '–'
  const { currency } = amount, places = digits(currency)
  try {
    return new Intl.NumberFormat(language(), { style: 'currency', currency, ...(options.whole && { maximumFractionDigits: 0, minimumFractionDigits: 0 }), ...(options.sign && { signDisplay: 'exceptZero' }) }).format(amount.amount / 10 ** places).replace('-', '−')
  } catch { return `${(amount.amount / 100).toFixed(2)} ${currency}` }
}
/** What somebody typed, in cents. Both 1.234,56 and 1,234.56 are understood. */
export function readMoney(text: string, currency: string) {
  const places = digits(currency), clean = text.replace(/[^\d.,-]/g, '')
  if (!/\d/.test(clean)) return undefined
  const at = Math.max(clean.lastIndexOf('.'), clean.lastIndexOf(',')), after = at < 0 ? '' : clean.slice(at + 1)
  const parts = at < 0 || !places || after.length > 2 && new Set(clean.match(/[.,]/g)).size < 2 ? [clean, ''] : [clean.slice(0, at), after]
  const whole = parts[0].replace(/[^\d]/g, '') || '0', rest = (parts[1].replace(/\D/g, '') + '0000').slice(0, places)
  const value = Number(whole) * 10 ** places + Number(rest || 0)
  return clean.startsWith('-') ? -value : value
}
/** For a field in which an amount is typed. */
export const writeMoney = (amount: Amount) => new Intl.NumberFormat(language(), { minimumFractionDigits: digits(amount.currency), maximumFractionDigits: digits(amount.currency), useGrouping: false }).format(amount.amount / 10 ** digits(amount.currency))

export const number = (value?: number | null, places = 2) => value == null ? '–' : new Intl.NumberFormat(language(), { maximumFractionDigits: places }).format(value)

const pad = (value: number) => String(value).padStart(2, '0')
export const dayOf = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
export const today = () => dayOf(new Date())
export const addDays = (day: string, count: number) => { const at = dateOf(day); at.setDate(at.getDate() + count); return dayOf(at) }
const dateOf = (day: string) => new Date(day.length > 10 ? day : day + 'T12:00:00')
export const daysUntil = (day: string) => Math.round((dateOf(day.slice(0, 10)).getTime() - dateOf(today()).getTime()) / 86400000)

/** A day in words: today, tomorrow, or its date. `within` is for the middle of a sentence, and `date` is always the date.
 *  The year stands there only when it is far away. */
export function day(value?: string | null, style: 'short' | 'within' | 'date' | 'long' = 'short') {
  if (!value) return '–'
  const at = dateOf(value)
  if (Number.isNaN(at.getTime())) return value
  const away = daysUntil(value.length > 10 ? dayOf(at) : value)
  if ((style === 'short' || style === 'within') && Math.abs(away) <= 1) { const text = new Intl.RelativeTimeFormat(language(), { numeric: 'auto' }).format(away, 'day'); return style === 'within' ? text : text[0].toUpperCase() + text.slice(1) }
  return new Intl.DateTimeFormat(language(), style === 'long' ? { dateStyle: 'long' } : { day: 'numeric', month: 'short', ...(at.getFullYear() !== new Date().getFullYear() && Math.abs(away) > 180 && { year: 'numeric' }) }).format(at)
}
export const time = (value?: string | null) => !value ? '–' : new Intl.DateTimeFormat(language(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
export const month = (value: string, style: 'long' | 'short' = 'long') => new Intl.DateTimeFormat(language(), { month: style, ...(style === 'long' && { year: 'numeric' }) }).format(new Date(value.slice(0, 7) + '-15T12:00:00'))
/** How far away a day is, such as "in 3 days". */
export const away = (value: string) => new Intl.RelativeTimeFormat(language(), { numeric: 'auto' }).format(daysUntil(value), 'day')

/** A problem as a sentence. */
export function problem(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string }
  if (code === 'offline' || code === 'unavailable') return t('There is no connection to Kami. Try it again later.')
  const text = message || t('This did not work.')
  return text[0].toUpperCase() + text.slice(1)
}
