import React, { useState } from 'react'
import { app, type SharedFile } from '@kami/apps'
import { BarChart, Button, Buttons, Empty, Field, List, Row, Section, Sheet, Stat, Stats } from '@kami/apps/ui'
import { Chips, company, day, End, Facts, money, MoneyField, month, Note, Pill, run, t, takeFile, today, useAct, useCurrency, useLive, useRecords, Wait, Wrong } from '@kami/apps/company'
import { Ledger } from './books'
import { whole, type Profit, type Question } from './types'

type Checked = { month: string; closed: boolean; balances: { account: string; name: string; books: { amount: number; currency: string }; bank?: { amount: number; currency: string }; difference?: { amount: number; currency: string } }[]; questions: number; missingReceipts?: Question[] | null; unsureBills?: string[]; drafts?: number; stops?: string[] }
type Tax = { rates: { rate: number; sales: Amounts; collected: Amounts; paid: Amounts; left: Amounts }[] | null }
type Amounts = { amount: number; currency: string }

const last = (on: string) => { const at = new Date(on.slice(0, 7) + '-15T12:00:00'); at.setMonth(at.getMonth() + 1, 0); return at.toLocaleDateString('sv') }

/** What stayed of the money, by month. Each month can be opened. */
export function Months({ open, chosen, books, page }: { open: (month: string) => void; chosen?: string; books: (page: string) => void; page?: string }) {
  const now = today(), years = [now.slice(0, 4), String(Number(now.slice(0, 4)) - 1)], [year, setYear] = useState(years[0]), currency = useCurrency()
  const live = useLive(() => company.run<Profit>('report', { name: 'months', from: year + '-01-01', to: year === years[0] ? last(now) : year + '-12-31' }), ['months', year]), closed = new Set(useRecords<{ month: string; state: string }>('periods', { where: { state: 'closed' }, limit: 200 }).value?.records.map(one => one.value.month))
  return <>
    <Chips label={t('Year')} value={year} onChange={setYear} options={years.map(one => ({ id: one, label: one }))} />
    <Wait live={live}>{report => {
      const all = report.currencies?.[currency], months = (all?.months ?? []).filter(one => one.month <= now.slice(0, 7)), first = months.findIndex(one => one.income || one.costs), shown = first < 0 ? [] : months.slice(first)
      if (!shown.length) return <Empty title={t('Nothing in this year yet')} />
      return <>
        <Stats className="three"><Stat label={t('Came in')} value={money(all.income, { whole: true })} /><Stat label={t('Went out')} value={money(all.costs, { whole: true })} /><Stat label={t('Stayed')} value={money(all.profit, { whole: true })} /></Stats>
        {shown.length > 1 && <BarChart label={t('What stayed, by month')} format={whole(currency)} data={shown.map(one => ({ label: month(one.month, 'short'), value: one.profit }))} />}
        <List>{[...shown].reverse().map(one => <Row key={one.month} className={one.month === chosen ? 'chosen' : undefined} title={month(one.month)} note={closed.has(one.month) ? t('Closed') : one.month === now.slice(0, 7) ? t('Still running') : t('Open')} after={<End amount={{ amount: one.profit, currency }} />} onPress={() => open(one.month)} />)}</List>
      </>
    }}</Wait>
    <Ledger open={books} chosen={page} />
  </>
}

export function MonthPage({ id }: { id: string }) {
  const from = id + '-01', to = last(from), currency = useCurrency(), { act, busy, error } = useAct(), [closing, setClosing] = useState(false), [asking, setAsking] = useState<Question>(), [opening, setOpening] = useState(false), [why, setWhy] = useState('')
  const live = useLive(() => company.run<Checked>('period.check', { month: id }), ['check', id]), profit = useLive(() => company.run<Profit>('report', { name: 'profit', from, to }), ['profit', id]), tax = useLive(() => company.run<Tax>('report', { name: 'tax', from, to }), ['tax', id])
  const all = profit.value?.currencies?.[currency], rates = tax.value?.rates?.filter(one => one.collected.amount || one.paid.amount) ?? [], over = to < today()
  const folder = () => act(async () => { const made = await run<SharedFile | { file: SharedFile }>('period.folder', { month: id }); await app.assets.open(typeof made.file === 'string' ? made as SharedFile : made.file) })
  return <Wait live={live}>{check => {
    const missing = check.missingReceipts ?? [], open = [
      !over && t('The month is not over yet.'),
      check.questions > 0 && (check.questions === 1 ? t('One bank line still has a question.') : t('{count} bank lines still have a question.', { count: check.questions })),
      !!check.unsureBills?.length && (check.unsureBills.length === 1 ? t('One bill has to be checked.') : t('{count} bills have to be checked.', { count: check.unsureBills.length })),
      !!check.drafts && (check.drafts === 1 ? t('One invoice is still a draft.') : t('{count} invoices are still drafts.', { count: check.drafts })),
      ...check.balances.map(one => one.difference?.amount ? t('{account}: the bank has {bank}, the books have {books}.', { account: one.name, bank: money(one.bank), books: money(one.books) }) : !one.bank && t('{account}: say how much it had at the end of the month.', { account: one.name })),
      missing.length > 0 && (missing.length === 1 ? t('One receipt is missing.') : t('{count} receipts are missing.', { count: missing.length })),
    ].filter((one): one is string => !!one)
    return <>
      <div className="b-head"><div><h1>{month(id)}</h1></div><Pill tone={check.closed ? 'good' : 'plain'}>{check.closed ? t('Closed') : over ? t('Open') : t('Still running')}</Pill></div>
      {all && <Stats className="three"><Stat label={t('Came in')} value={money(all.income, { whole: true })} /><Stat label={t('Went out')} value={money(all.costs, { whole: true })} /><Stat label={t('Stayed')} value={money(all.profit, { whole: true })} /></Stats>}
      {!check.closed && <Section title={t('Before it can be closed')}>{open.length ? <ul className="open">{open.map(one => <li key={one}>{one}</li>)}</ul> : <Note tone="good">{t('Everything is there. The books equal the bank.')}</Note>}</Section>}
      <Wrong>{error}</Wrong>
      <Buttons>{check.closed ? <Button onPress={() => setOpening(true)}>{t('Open it again')}</Button> : over && <Button kind={open.length ? undefined : 'main'} disabled={busy} onPress={() => setClosing(true)}>{t('Close the month')}</Button>}<Button disabled={busy} onPress={() => void folder()}>{t('Folder for the accountant')}</Button></Buttons>
      {missing.length > 0 && <Section title={t('Receipts that are missing')}><List>{missing.map(one => <Row key={one.id} title={one.name || one.text || t('No name on it')} note={day(one.day)} after={<End amount={one.amount} />} onPress={() => setAsking(one)} />)}</List></Section>}
      {!!all?.categories.length && <Section title={t('What it was for')}><List>{all.categories.map(one => <Row key={one.category + one.name} title={one.name || t('Without a category')} after={<End amount={one.net} />} />)}</List></Section>}
      {rates.length > 0 && <Section title={t('Tax')}><Facts rows={rates.flatMap(one => [[t('Collected at {rate} %', { rate: one.rate }), money(one.collected)], [t('Paid at {rate} %', { rate: one.rate }), money(one.paid)]] as [string, string][])} /><span className="k-muted">{t('Added up from the books. What of it can be claimed, and when, is for the accountant.')}</span></Section>}
      <Sheet open={!!asking} title={asking?.name ?? t('Receipt')} closeLabel={t('Close')} onClose={() => setAsking(undefined)}>{asking && <div className="b-form"><Facts rows={[[t('Date'), day(asking.day, 'long')], [t('Amount'), money(asking.amount)], [t('Text'), asking.text]]} /><Wrong>{error}</Wrong>
        <Button kind="main" disabled={busy} onPress={() => void act(async () => { const file = await takeFile(); if (file) { await company.collection('movements').patch(asking.id, { receipt: file }); setAsking(undefined) } })}>{t('Add the receipt')}</Button>
        <Button disabled={busy} onPress={() => void act(async () => { await run('movement.answer', { ids: [asking.id], noReceipt: true }); setAsking(undefined) })}>{t('It needs none')}</Button></div>}</Sheet>
      <Sheet open={closing} title={t('Close the month')} closeLabel={t('Cancel')} onClose={() => setClosing(false)}>{closing && <CloseForm check={check} stops={open} onDone={() => setClosing(false)} />}</Sheet>
      <Sheet open={opening} title={t('Open it again')} closeLabel={t('Cancel')} onClose={() => setOpening(false)}><div className="b-form"><span>{t('This month and those after it can be changed again. Tell your accountant if they have the folder already.')}</span><Field label={t('Reason')} value={why} onChange={setWhy} /><Wrong>{error}</Wrong><Button kind="main" disabled={busy || !why.trim()} onPress={() => void act(async () => { await run('period.open', { month: id, reason: why }); setOpening(false) })}>{t('Open it again')}</Button></div></Sheet>
    </>
  }}</Wait>
}
function CloseForm({ check, stops, onDone }: { check: Checked; stops: string[]; onDone: () => void }) {
  const [amounts, setAmounts] = useState<Record<string, Amounts | undefined>>({}), [reason, setReason] = useState(''), { act, busy, error } = useAct()
  const unknown = check.balances.filter(one => !one.bank), left = stops.filter(one => !unknown.some(account => one.startsWith(account.name + ':'))), wrong = unknown.some(one => amounts[one.account] && amounts[one.account]!.amount !== one.books.amount)
  return <div className="b-form">
    <span>{t('A closed month does not change any more, and neither do those before it.')}</span>
    {unknown.map(one => <MoneyField key={one.account} label={t('{account} at the end of the month', { account: one.name })} note={t('The books have {amount}', { amount: money(one.books) })} currency={one.books.currency} value={amounts[one.account]} onChange={value => setAmounts({ ...amounts, [one.account]: value })} />)}
    {(left.length > 0 || wrong) && <><Note tone="warn">{left.length ? left.join(' ') : t('The books and the bank do not agree.')}</Note><Field label={t('Close it all the same, because')} value={reason} onChange={setReason} /></>}
    <Wrong>{error}</Wrong>
    <Button kind="main" disabled={busy || (left.length > 0 || wrong) && !reason.trim() || !reason.trim() && unknown.some(one => !amounts[one.account])} onPress={() => void act(async () => { await run('period.close', { month: check.month, reason, balances: Object.entries(amounts).flatMap(([account, value]) => value ? [{ account, amount: value.amount }] : []) }); onDone() })}>{t('Close the month')}</Button>
  </div>
}
