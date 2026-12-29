import React, { useState } from 'react'
import { Button, Buttons, Empty, List, Row, Toggle } from '@kami/apps/ui'
import { company, day, End, Note, PickSheet, Plain, Round, run, t, useAct, useLive, useNames, useRecords, Wait, Wrong } from '@kami/apps/company'
import { questionOf, type Category, type Movement, type Question } from './types'

export const useQuestions = () => useLive(async () => (await company.collection<Movement>('movements').list({ where: { state: 'question' }, orderBy: '-day', limit: 100 })).map(({ id, value }): Question => ({ id, day: value.day, amount: value.amount, name: value.name, text: value.text, question: value.question, suggestion: value.suggestion })), ['questions'])

/** One question after the other. An answer is learned, unless the owner says it was only this once. */
export function Questions({ only }: { only?: number }) {
  const live = useQuestions(), [later, setLater] = useState<string[]>([]), [others, setOthers] = useState<{ ids: string[]; category: string; name: string }>(), { act, busy, error } = useAct()
  return <>
    {others && <Note tone="accent" action={<Buttons><Button className="b-small" disabled={busy} onPress={() => void act(async () => { await run('movement.answer', { ids: others.ids, category: others.category, learn: false }); setOthers(undefined) })}>{t('Put them there too')}</Button><Plain onPress={() => setOthers(undefined)}>{t('Leave them')}</Plain></Buttons>}>{t('There are {count} more lines of {name}.', { count: others.ids.length, name: others.name })}</Note>}
    <Wrong>{error}</Wrong>
    <Wait live={live}>{all => {
      const sorted = [...all.filter(one => !later.includes(one.id)), ...all.filter(one => later.includes(one.id))], now = sorted[0]
      if (!now) return <Empty title={t('No questions')}>{t('Every bank line has its place.')}</Empty>
      return <><Ask key={now.id} question={now} onDone={found => setOthers(found)} />
        {sorted.length > 1 && <div className="b-line"><span className="k-muted">{t('{count} more', { count: sorted.length - 1 })}</span>{!only && <Plain onPress={() => setLater([...later.filter(id => id !== now.id), now.id])}>{t('Later')}</Plain>}</div>}</>
    }}</Wait>
  </>
}

const usual: Record<string, string[]> = { in: ['income', 'own', 'loan', 'tax'], out: ['cost', 'wages', 'tax', 'loan', 'own'] }
export function Ask({ question, onDone, still, bare }: { question: Question; onDone?: (others?: { ids: string[]; category: string; name: string }) => void; still?: boolean; /** The name and the amount stand above it already. */ bare?: boolean }) {
  const [learn, setLearn] = useState(true), [paper, setPaper] = useState(false), [more, setMore] = useState(false), { act, busy, error } = useAct()
  const coming = question.amount.amount > 0, currency = question.amount.currency
  const categories = useRecords<Category>('categories', { where: { archived: { ne: true } }, limit: 200 }).value?.records ?? [], counts = useLive(async () => { const found = new Map<string, number>(); for (const one of await company.collection<Movement>('movements').list({ where: { state: 'clear' }, orderBy: '-day', limit: 300 })) if (one.value.category && one.value.amount.amount > 0 === coming) found.set(one.value.category, (found.get(one.value.category) ?? 0) + 1); return [...found] }, ['often', coming]).value
  const often = new Map(counts), sorted = categories.filter(one => usual[coming ? 'in' : 'out'].includes(one.value.kind) || often.has(one.id)).sort((a, b) => (often.get(b.id) ?? 0) - (often.get(a.id) ?? 0) || usual[coming ? 'in' : 'out'].indexOf(a.value.kind) - usual[coming ? 'in' : 'out'].indexOf(b.value.kind)), first = question.suggestion?.category, shown = [...sorted.filter(one => one.id === first), ...sorted.filter(one => one.id !== first)]
  const papers = useRecords<{ kind: string; number?: string; partyName?: string; open?: { amount: number; currency: string }; due?: string }>('papers', { where: { kind: { in: coming ? ['invoice'] : ['bill', 'credit'] }, state: { in: ['open', 'part'] } }, orderBy: 'due', limit: 100 }).value?.records ?? []
  const suggested = question.suggestion?.matches ?? [], near = papers.filter(one => one.value.open?.currency === currency).sort((a, b) => Number(suggested.some(m => m.paper === b.id)) - Number(suggested.some(m => m.paper === a.id)) || Math.abs(a.value.open!.amount - Math.abs(question.amount.amount)) - Math.abs(b.value.open!.amount - Math.abs(question.amount.amount)))
  const transfers = useRecords<Movement>('movements', { where: { day: { gte: shift(question.day, -7), lte: shift(question.day, 7) }, transfer: null }, limit: 200 }).value?.records.filter(one => one.value.amount.amount === -question.amount.amount && one.value.amount.currency === currency) ?? [], accounts = useNames('accounts', transfers.map(one => one.value.account))
  const answer = (category: string) => act(async () => { if (still) return; const made = await run<{ others?: (string | { id: string })[] }>('movement.answer', { ids: [question.id], category, learn }); const ids = (made.others ?? []).map(one => typeof one === 'string' ? one : one.id); onDone?.(ids.length ? { ids, category, name: question.name ?? '' } : undefined) })
  const match = (id: string) => act(async () => { if (still) return; await run('movement.match', { id: question.id, matches: [{ paper: id }] }); setPaper(false); onDone?.() })
  return <div className="ask">
    {!bare && <div className="b-head"><div><strong>{question.name || t('No name on it')}</strong><div className="k-muted">{[day(question.day), question.text].filter(Boolean).join(' · ')}</div></div><End amount={question.amount} /></div>}
    <strong>{questionOf(question.question)}</strong>
    {near.slice(0, suggested.length ? 2 : 1).filter(one => suggested.some(m => m.paper === one.id) || one.value.open!.amount === Math.abs(question.amount.amount)).map(one => <List key={one.id}><Row before={<Round icon="paper" />} title={t(coming ? 'It pays invoice {number}' : 'It pays bill {number}', { number: one.value.number ?? '' })} note={one.value.partyName} after={<End amount={one.value.open} />} onPress={() => void match(one.id)} /></List>)}
    {transfers.slice(0, 1).map(one => <List key={one.id}><Row before={<Round icon="bank" />} title={t('It is a transfer between your accounts')} note={accounts(one.value.account)} onPress={() => void act(async () => { await run('movement.transfer', { id: question.id, other: one.id }); onDone?.() })} /></List>)}
    <div className="b-chips" data-wrap role="group" aria-label={t('Category')}>{shown.slice(0, 8).map(one => <button key={one.id} type="button" disabled={busy} data-first={one.id === first || undefined} onClick={() => void answer(one.id)}>{one.value.name}</button>)}<button type="button" onClick={() => setMore(true)}>{t('Another …')}</button></div>
    {question.name && <Toggle label={t('Always so for {name}', { name: question.name })} checked={learn} onChange={setLearn} />}
    <Wrong>{error}</Wrong>
    <div className="b-line"><Plain onPress={() => setPaper(true)}>{t(coming ? 'It pays an invoice' : 'It pays a bill')}</Plain><Plain disabled={busy} onPress={() => void act(async () => { if (still) return; await run('movement.answer', { ids: [question.id], leaveOut: true }); onDone?.() })}>{t('Not of the business')}</Plain></div>
    <PickSheet open={more} title={t('Category')} collection="categories" onClose={() => setMore(false)} onPick={id => { setMore(false); if (id) void answer(id) }} />
    <PickSheet open={paper} title={t(coming ? 'Which invoice?' : 'Which bill?')} collection="papers" where={{ kind: { in: coming ? ['invoice'] : ['bill', 'credit'] }, state: { in: ['open', 'part'] } }} create={false} onClose={() => setPaper(false)} onPick={id => { if (id) void match(id) }} />
  </div>
}
const shift = (on: string, days: number) => { const at = new Date(on + 'T12:00:00'); at.setDate(at.getDate() + days); return at.toLocaleDateString('sv') }
