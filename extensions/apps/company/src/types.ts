import type { AppRecord } from '@kami/apps'
import { company, money, number, t, useLive, useRecords, type Live, type Tone } from '@kami/apps/company'

export type Flow = { what: string; from?: string; to?: string; outside?: string }
export type Box = { name: string; of?: string; area?: string; what?: string; takes?: Flow[]; gives?: Flow[]; who?: string[]; every?: string; does?: string[]; risks?: string[]; home?: string; guess?: boolean; rank?: number; [key: string]: unknown }
export type Measured = { id: string; name: string; unit?: string; currency?: string; value: number | null; good?: number; bad?: number; state?: 'good' | 'warn' | 'bad'; listed?: boolean; error?: string }
export type Numbers = { boxes: { id: string; state?: Measured['state']; measures: Measured[] }[]; stuck?: { box: string; measure: string; name: string; value: number } }
export type Known = { boxes: AppRecord<Box>[]; numbers: Map<string, Numbers['boxes'][number]>; stuck?: Numbers['stuck'] }

export const tones: Record<string, Tone> = { good: 'good', warn: 'warn', bad: 'bad' }
export const stateWords = () => ({ good: t('All right'), warn: t('Watch it'), bad: t('Needs you') })

/** The number of a measure, with what it counts. */
export function valueOf(measure: Pick<Measured, 'value' | 'unit' | 'currency'>) {
  if (measure.value === null || measure.value === undefined) return '–'
  switch (measure.unit) {
    case 'money': return money({ amount: Math.round(measure.value), currency: measure.currency || 'EUR' })
    case 'days': return Math.round(measure.value) === 1 ? t('1 day') : t('{count} days', { count: number(measure.value, 0) })
    case 'hours': return t('{count} h', { count: number(measure.value, 0) })
    case 'percent': return number(measure.value, 0) + ' %'
    default: return [number(measure.value), measure.unit && t(measure.unit)].filter(Boolean).join(' ')
  }
}
/** The boxes and their numbers now. */
export function useMap(): Live<Known> {
  const boxes = useRecords<Box>('boxes', { orderBy: undefined, limit: 500 }), numbers = useLive(() => company.run<Numbers>('map', {}), ['map'])
  const value = boxes.value && { boxes: [...boxes.value.records].sort((a, b) => (a.value.rank ?? 99) - (b.value.rank ?? 99) || a.value.name.localeCompare(b.value.name)), numbers: new Map(numbers.value?.boxes.map(one => [one.id, one])), stuck: numbers.value?.stuck }
  return { value, error: boxes.error, again: () => { boxes.again(); numbers.again() } }
}
export const childrenOf = (known: Known, id: string) => known.boxes.filter(one => one.value.of === id && one.id !== id)
/** A box is as bad as the worst inside it. */
export function stateIn(known: Known, id: string, seen: string[] = []): Measured['state'] {
  const order = ['good', 'warn', 'bad'], all = [known.numbers.get(id)?.state, ...(seen.includes(id) ? [] : childrenOf(known, id).map(one => stateIn(known, one.id, [...seen, id])))].filter((one): one is NonNullable<Measured['state']> => !!one)
  return all.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0]
}
/** The worst measure, or the first one. */
export const topOf = (measures: Measured[] = []) => measures.find(one => one.state === 'bad') ?? measures.find(one => one.state === 'warn') ?? measures.find(one => one.value !== null)
