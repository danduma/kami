import React from 'react'
import { app, type AppRecord, type RecordValue, type SharedDefinition, type SharedField, type SharedOptions, type SharedPage } from '../index.jsx'
import { problem } from './format.ts'
import { t } from './words.ts'
const { useCallback, useEffect, useMemo, useRef, useState } = React

/** The database of the business. Kami and all its Apps use the same one. */
export const company = app.shared('company')

export type Live<T> = { value?: T; error?: unknown; again: () => void }
/** Reads now and whenever anything in the business changes. While it reads for other keys, the old value stays. */
export function useLive<T>(read: () => Promise<T>, keys: unknown[]): Live<T> {
  const [state, setState] = useState<{ value?: T; error?: unknown }>({}), [turn, setTurn] = useState(0), latest = useRef(read)
  latest.current = read
  useEffect(() => company.watch(() => latest.current(), value => setState({ value }), error => setState(old => ({ ...old, error }))), [JSON.stringify(keys), turn])
  return { ...state, again: useCallback(() => setTurn(n => n + 1), []) }
}
export const useRecords = <T extends RecordValue = RecordValue>(collection: string, options: SharedOptions = {}): Live<SharedPage<T>> =>
  useLive(() => company.collection<T>(collection).page(options.q?.trim() ? options : { ...options, q: undefined }), [collection, options])
/** One record, or null when there is none. */
export const useRecord = <T extends RecordValue = RecordValue>(collection: string, id?: string | null): Live<AppRecord<T> | null> =>
  useLive(async () => id ? (await company.collection<T>(collection).list({ where: { id }, limit: 1 }))[0] ?? null : null, [collection, id])

let known: Promise<SharedDefinition[]> | undefined
const definitions = () => known ??= company.definitions().then(all => all.collections).catch(error => { known = undefined; throw error })
export function useDefinition(collection: string) {
  const [found, setFound] = useState<SharedDefinition>()
  useEffect(() => {
    let live = true
    void definitions().then(all => { if (live) setFound(all.find(one => one.collection === collection)) }).catch(() => {})
    // The owner may have asked Kami for a new field meanwhile.
    return company.watch(async () => { const { collections } = await company.definitions(); known = Promise.resolve(collections); return collections.find(one => one.collection === collection) }, next => { if (live) setFound(old => JSON.stringify(old) === JSON.stringify(next) ? old : next) }, () => {})
  }, [collection])
  return found
}
export const choices = (definition: SharedDefinition | undefined, field: string) => definition?.fields.find(one => one.name === field)?.choices ?? []
export const choiceTitle = (field: SharedField | undefined, value: unknown) => t(field?.choices?.find(one => one.id === value)?.title ?? String(value ?? ''))

/** The name of a record, whatever it is. */
export const titleOf = (value: RecordValue | undefined) => {
  for (const key of ['name', 'number', 'title', 'text', 'partyName', 'month']) if (typeof value?.[key] === 'string' && value[key]) return value[key] as string
  return ''
}
/** Names of linked records, read together. */
export function useNames(collection: string, ids: (string | undefined | null)[]) {
  const wanted = useMemo(() => [...new Set(ids.filter((id): id is string => !!id))].sort(), [ids.join()])
  const { value } = useLive(async () => wanted.length ? company.collection(collection).list({ where: { id: { in: wanted.slice(0, 500) } } }) : [], [collection, wanted])
  const names = useMemo(() => new Map(value?.map(record => [record.id, titleOf(record.value)])), [value])
  return (id?: string | null) => id ? names.get(id) ?? '' : ''
}

/** What a button does: it waits, and says what went wrong. */
export function useAct() {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), running = useRef(false)
  const act = useCallback(async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined
    running.current = true; setBusy(true); setError('')
    try { return await work() } catch (failed) { setError(problem(failed)); return undefined } finally { running.current = false; setBusy(false) }
  }, [])
  return { act, busy, error, clear: useCallback(() => setError(''), []) }
}
/** Runs a command of the business. */
export const run = <T = unknown>(command: string, input: unknown = {}) => company.run<T>(command, input)

/** Empties a field in a patch. A field that is only undefined stays as it is. */
export const nothing = null as unknown as undefined

export type Business = { name?: string; country?: string; currency?: string; language?: string; taxRate?: number; smallBusiness?: boolean; paymentDays?: number; [key: string]: unknown }
export const useBusiness = () => useRecord<Business>('business', 'main').value?.value
export const useCurrency = () => useBusiness()?.currency || 'EUR'

export type Area = { name: string; state: string; home: 'kami' | 'outside'; connectionName?: string; link?: string }
export const useArea = (id: string) => useRecord<Area>('areas', id).value?.value

/** Screens on top of each other, with Kami's own button to go back. */
export function useScreens<T>(first: T) {
  const [stack, setStack] = useState([first])
  const back = useCallback(() => setStack(all => all.length > 1 ? all.slice(0, -1) : all), [])
  useEffect(() => stack.length > 1 ? app.ui.onBack(() => { back(); return true }) : undefined, [stack.length > 1, back])
  return { screen: stack[stack.length - 1], deep: stack.length > 1, open: useCallback((next: T) => setStack(all => [...all, next]), []), only: useCallback((next: T) => setStack([first, next]), []), home: useCallback(() => setStack(all => all.slice(0, 1)), []), back }
}
/** Whether there is room for a list and what is chosen in it beside each other. */
export function useWide(width = 860) {
  const [wide, setWide] = useState(() => innerWidth >= width)
  useEffect(() => { const look = () => setWide(innerWidth >= width); addEventListener('resize', look); return () => removeEventListener('resize', look) }, [width])
  return wide
}
/** A value that waits until somebody stops typing. */
export function useSettled<T>(value: T, wait = 200) {
  const [settled, setSettled] = useState(value)
  useEffect(() => { const timer = setTimeout(() => setSettled(value), wait); return () => clearTimeout(timer) }, [value, wait])
  return settled
}
