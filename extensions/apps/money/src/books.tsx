import React, { useState } from 'react'
import { app, type SharedFile } from '@kami/apps'
import { Button, Buttons, Empty, Field, List, Row, Section, Sheet, Stat, Stats } from '@kami/apps/ui'
import { Chips, company, day, End, month, money, Note, Part, run, t, today, useAct, useLive, useRecord, Wait, Wrong } from '@kami/apps/company'

type Sum = { id: string; number: string; name: string; amount: number }
type Item = { paper: string; number?: string; name?: string; day?: string; due?: string; amount: number }
type Lacking = { kind: 'paper' | 'movement' | 'account'; id: string; text: string; amount: { amount: number; currency: string } }
type Books = { currency: string; closedUntil?: string; lacking: Lacking[]; income?: Sum[]; costs?: Sum[]; sum?: { income: number; costs: number; profit: number }; has?: Sum[]; owes?: Sum[]; owns?: Sum[]; all?: { has: number; owes: number; owns: number }; fromCustomers?: Item[]; toPay?: Item[] }

const pages = () => [
  { id: 'result', title: t('Earned and spent'), note: t('By the date on the invoice or bill') },
  { id: 'balance', title: t('What the business has and owes'), note: t('The balance sheet') },
  { id: 'items', title: t('Still to be paid'), note: t('By customers, and by you') },
]

/** The way to the ledger, or to having one. */
export function Ledger({ open, chosen }: { open: (page: string) => void; chosen?: string }) {
  const { value } = useRecord<{ chart?: string }>('business', 'main'), [asking, setAsking] = useState(false), { act, busy, error } = useAct()
  if (value === undefined) return null
  if (value?.value.chart) return <Section title={t('Ledger')}><List>{pages().map(one => <Row key={one.id} className={one.id === chosen ? 'chosen' : undefined} title={one.title} note={one.note} onPress={() => open(one.id)} />)}</List></Section>
  return <>
    <List><Row title={t('Keep a full ledger')} note={t('With a balance sheet, for an accountant who wants one')} onPress={() => setAsking(true)} /></List>
    <Sheet open={asking} title={t('Keep a full ledger')} closeLabel={t('Cancel')} onClose={() => setAsking(false)}><div className="b-form">
      <span>{t('Kami makes the double entries from your invoices, bills and bank lines, also from those that are there already. You go on as before.')}</span>
      <span className="k-muted">{t('Let your accountant look at the numbers of the accounts before the first month is closed.')}</span>
      <Wrong>{error}</Wrong>
      <Button kind="main" disabled={busy} onPress={() => void act(async () => { await run('ledger.start', {}); setAsking(false); open('balance') })}>{t('Make the ledger')}</Button>
    </div></Sheet>
  </>
}

export function BooksPage({ id }: { id: string }) {
  const now = today(), years = [now.slice(0, 4), String(Number(now.slice(0, 4)) - 1)], [year, setYear] = useState(years[0]), { act, busy, error } = useAct(), [lacks, setLacks] = useState<Lacking>()
  const to = year === years[0] ? now : year + '-12-31', live = useLive(() => company.run<Books>('books', { name: id, to }), ['books', id, to]), page = pages().find(one => one.id === id)
  const save = () => act(async () => { const made = await run<{ file: SharedFile }>('ledger.export', { to }); await app.assets.open(made.file) })
  return <>
    <div className="b-head"><div><h1>{page?.title}</h1></div></div>
    <Chips label={t('Year')} value={year} onChange={setYear} options={years.map(one => ({ id: one, label: one }))} />
    <Wait live={live}>{books => {
      const show = (amount: number) => money({ amount, currency: books.currency }, { whole: true }), end = (amount: number) => <End amount={{ amount, currency: books.currency }} />
      const sums = (title: string, all: Sum[] = []) => all.length > 0 && <Section title={title}><List>{all.map(one => <Row key={one.id} title={one.name} note={one.number || undefined} after={end(one.amount)} />)}</List></Section>
      const items = (title: string, all: Item[] = []) => all.length > 0 && <Section title={title}><List>{all.map(one => <Row key={one.paper} title={one.name || one.number || t('No name on it')} note={[one.name && one.number, one.due && t('Due on {day}', { day: day(one.due, 'within') })].filter(Boolean).join(' · ') || undefined} after={end(one.amount)} />)}</List></Section>
      return <>
        {books.lacking.map(one => <Note key={one.kind + one.id} tone="warn" action={one.kind === 'account' ? undefined : <Button className="b-small" onPress={() => setLacks(one)}>{t('Say the rate')}</Button>}>{t('Not in it yet, because the exchange rate is missing: {name}, {amount}', { name: one.text, amount: money(one.amount) })}</Note>)}
        {id === 'result' && books.sum && <><Stats className="three"><Stat label={t('Earned')} value={show(books.sum.income)} /><Stat label={t('Spent')} value={show(books.sum.costs)} /><Stat label={t('Profit')} value={show(books.sum.profit)} /></Stats>{!books.income?.length && !books.costs?.length && <Empty title={t('Nothing in this year yet')} />}{sums(t('Earned'), books.income)}{sums(t('Spent'), books.costs)}</>}
        {id === 'balance' && books.all && <><Stats className="three"><Stat label={t('Has')} value={show(books.all.has)} /><Stat label={t('Owes')} value={show(books.all.owes)} /><Stat label={t('Belongs to you')} value={show(books.all.owns)} /></Stats>{sums(t('Has'), books.has)}{sums(t('Owes'), books.owes)}{sums(t('Belongs to you'), books.owns)}</>}
        {id === 'items' && (books.fromCustomers?.length || books.toPay?.length ? <>{items(t('From customers'), books.fromCustomers)}{items(t('To pay'), books.toPay)}</> : <Empty title={t('Nothing is open')} />)}
        <Wrong>{error}</Wrong>
        <Buttons><Button disabled={busy} onPress={() => void save()}>{t('Ledger as a file')}</Button></Buttons>
        <span className="k-muted">{books.closedUntil ? t('The months until {month} are closed. What changes there later becomes a correction in the month after.', { month: month(books.closedUntil) }) : t('Made by Kami from your books. No accountant has checked it.')}</span>
      </>
    }}</Wait>
    <Sheet open={!!lacks} title={t('Exchange rate')} closeLabel={t('Cancel')} onClose={() => setLacks(undefined)}>{lacks && <RateForm key={lacks.id} lacks={lacks} onDone={() => setLacks(undefined)} />}</Sheet>
  </>
}

function RateForm({ lacks, onDone }: { lacks: Lacking; onDone: () => void }) {
  const [text, setText] = useState(''), { act, busy, error } = useAct(), rate = Number(text.trim().replace(',', '.'))
  return <Part title={`${lacks.text}, ${money(lacks.amount)}`}><div className="b-form">
    <Field label={t('What one {currency} was worth on that day', { currency: lacks.amount.currency })} value={text} onChange={setText} />
    <Wrong>{error}</Wrong>
    <Button kind="main" disabled={busy || !(rate > 0)} onPress={() => void act(async () => {
      if (lacks.kind === 'paper') await run('ledger.rate', { paper: lacks.id, rate })
      else { const [line] = await company.collection<{ day: string; amount: { currency: string } }>('movements').list({ where: { id: lacks.id }, limit: 1 }); await run('movement.rate', { ids: [lacks.id], currency: line.value.amount.currency, rate, on: line.value.day }) }
      onDone()
    })}>{t('Save')}</Button>
  </div></Part>
}
