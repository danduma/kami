import React, { useState } from 'react'
import { type SharedOptions } from '@kami/apps'
import { Button, Empty, List, Row, Stat, Stats } from '@kami/apps/ui'
import { Chips, company, day, End, money, Note, Pill, Plain, Search, t, useCurrency, useLive, useNames, useRecords, useSettled, Wait } from '@kami/apps/company'
import { kinds, stateOf, type OpenReport, type Paper } from './types'
import type { ReactNode } from 'react'

const step = 60
/** A list of papers, more of them when asked. */
export function Papers({ where, q = '', orderBy, chosen, open, empty }: { where: SharedOptions['where']; q?: string; orderBy?: string; chosen?: string; open: (id: string) => void; empty: ReactNode }) {
  const [limit, setLimit] = useState(step), live = useRecords<Paper>('papers', { where, q, orderBy: q.trim() ? undefined : orderBy, limit })
  const names = useNames('parties', live.value?.records.map(one => one.value.party) ?? [])
  return <Wait live={live}>{({ records, total }) => !records.length ? <>{q.trim() ? <Empty title={t('Nothing found')} /> : empty}</> : <>
    <List>{records.map(({ id, value }) => <PaperRow key={id} paper={value} name={names(value.party)} chosen={id === chosen} onPress={() => open(id)} />)}</List>
    {total > records.length && limit < 500 && <div><Plain onPress={() => setLimit(limit + step * 2)}>{t('Show more')}</Plain></div>}
  </>}</Wait>
}
export function PaperRow({ paper, name, chosen, onPress }: { paper: Paper; name?: string; chosen?: boolean; onPress?: () => void }) {
  const [text, tone] = stateOf(paper), dated = paper.state === 'open' || paper.state === 'part' ? paper.due : paper.issued
  return <Row className={chosen ? 'chosen' : undefined} title={name || paper.partyName || paper.title || t('No name yet')} note={[['quote', 'order', 'credit', 'receipt', 'contract'].includes(paper.kind) && t(kinds[paper.kind]), paper.number, dated && (dated === paper.due ? t(paper.kind === 'quote' ? 'until {day}' : 'due {day}', { day: day(dated, 'within') }) : day(dated))].filter(Boolean).join(' · ')}
    after={<End amount={paper.gross}><Pill tone={tone}>{text}</Pill></End>} onPress={onPress} />
}

type Show = 'all' | 'draft' | 'open' | 'late' | 'paid' | 'quote'
export function Sales({ open, chosen, onNew, settings }: { open: (id: string) => void; chosen?: string; onNew: () => void; settings: () => void }) {
  const [show, setShow] = useState<Show>('all'), [text, setText] = useState(''), q = useSettled(text), currency = useCurrency()
  const report = useLive(() => company.run<OpenReport>('report', { name: 'open' }), ['open']).value
  const land = useLive(() => company.run<{ country: string; known: boolean; counts: boolean }>('country', {}), ['country']).value
  const drafts = useRecords('papers', { where: { kind: { in: ['invoice', 'quote', 'order', 'credit'] }, state: 'draft' }, limit: 100 }).value?.records.length
  const ages = report?.fromCustomersByAge?.find(one => one.currency === currency) ?? report?.fromCustomersByAge?.[0], late = report?.fromCustomers?.filter(one => one.late > 0) ?? []
  const own = { in: ['invoice', 'credit', 'order'] }
  const where = show === 'quote' ? { kind: 'quote' } : show === 'draft' ? { kind: { in: ['invoice', 'quote', 'order', 'credit'] }, state: 'draft' } : show === 'open' ? { kind: 'invoice', state: { in: ['open', 'part'] } } : show === 'late' ? { id: { in: late.map(one => one.id) } } : show === 'paid' ? { kind: own, state: 'paid' } : { kind: { in: ['invoice', 'credit', 'order', 'quote'] } }
  return <>
    {ages && <Stats><Stat label={t('Still to come in')} value={money({ amount: ages.all, currency: ages.currency })} /><Stat label={t('Late')} value={money({ amount: ages.all - ages.notDue, currency: ages.currency })} /></Stats>}
    {land && !(land.known && land.counts) && <Note tone="warn" action={<Button className="b-small" onPress={settings}>{t('Your business')}</Button>}>{land.known ? t('In your country an invoice has to go through a program that the state approved. What Kami writes is good for quotes and drafts. Ask Kami which program fits.') : t('Kami does not know what your country asks of an invoice yet. Check the first one with somebody who does.')}</Note>}
    <div className="b-top"><Search value={text} onChange={setText} label={t('Search')} />
      <Chips label={t('Show')} value={show} onChange={setShow} options={[{ id: 'all', label: t('All') }, { id: 'draft', label: t('Drafts'), count: drafts }, { id: 'open', label: t('Open') }, { id: 'late', label: t('Late'), count: late.length }, { id: 'paid', label: t('Paid') }, { id: 'quote', label: t('Quotes') }]} /></div>
    <Papers key={show} where={where} q={q} orderBy={show === 'open' || show === 'late' ? 'due' : '-updatedAt'} chosen={chosen} open={open}
      empty={show === 'late' ? <Empty title={t('Nobody is late')} /> : show !== 'all' ? <Empty title={t('Nothing here yet')} /> : <Empty title={t('No invoices yet')} action={<Button kind="main" onPress={onNew}>{t('Write the first one')}</Button>}>{t('You can also ask Kami: “Write Leo an invoice for three hours.”')}</Empty>} />
  </>
}
