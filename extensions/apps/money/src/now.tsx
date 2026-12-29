import React, { useState } from 'react'
import { type AppRecord } from '@kami/apps'
import { Button, Buttons, Empty, Field, LineChart, List, Row, Select, Sheet } from '@kami/apps/ui'
import { choices, company, day, daysUntil, End, money, MoneyField, Note, Part, Pill, Plain, RecordSheet, Round, t, today, useCurrency, useDefinition, useLive, useRecords, Wait } from '@kami/apps/company'
import { accountIcon, reasonOf, whole, type Balances, type Change, type Commitment, type Forecast, type Week } from './types'

/** How much is there, and how it goes on. */
export function Now({ bring, questions, ask }: { bring: () => void; questions: number; ask: () => void }) {
  const live = useLive(() => company.run<Balances>('report', { name: 'balances' }), ['balances']), [account, setAccount] = useState<string | null>(), currency = useCurrency()
  return <Wait live={live}>{({ accounts, together }) => <>
    {!accounts.length ? <Empty title={t('No account yet')} action={<Buttons><Button kind="main" onPress={bring}>{t('Bring in bank lines')}</Button><Button onPress={() => setAccount(null)}>{t('Add an account')}</Button></Buttons>}>{t('Download a statement from your bank and choose the file here. Kami makes the account from it.')}</Empty> : <>
      <div className="sum"><span className="k-muted">{t('On all accounts')}</span>{Object.entries(together).map(([currency, amount]) => <strong key={currency}>{money({ amount, currency })}</strong>)}</div>
      {questions > 0 && <Note tone="warn" action={<Button className="b-small" onPress={ask}>{t('Answer')}</Button>}>{questions === 1 ? t('There is one question about a bank line.') : t('There are {count} questions about bank lines.', { count: questions })}</Note>}
      <List>{accounts.map(one => { const old = one.until ? -daysUntil(one.until) : 0, off = one.balance && one.balanceOn === one.until && one.balance.amount !== one.books.amount
        return <Row key={one.id} before={<Round icon={accountIcon(one.kind)} />} title={one.name} note={one.until ? t('until {day}', { day: day(one.until, 'within') }) : t('No lines yet')} after={<End amount={one.books}>{off ? <Pill tone="bad">{t('The bank says {amount}', { amount: money(one.balance) })}</Pill> : one.kind === 'bank' && old > 10 && <Pill tone="warn">{t('{days} days old', { days: old })}</Pill>}</End>} onPress={() => setAccount(one.id)} /> })}</List>
      <Cash />
      <Repeats />
    </>}
    <RecordSheet key={account ?? 'new'} collection="accounts" id={account ?? undefined} open={account !== undefined} title={account ? undefined : t('Add an account')} start={account ? undefined : { kind: 'bank', currency }} hide={['connection', 'balance', 'balanceOn']} onClose={() => setAccount(undefined)} />
    {!!accounts.length && <div><Plain onPress={() => setAccount(null)}>+ {t('Add an account')}</Plain></div>}
  </>}</Wait>
}

/** Thirteen weeks of cash, and what a decision would do to them. */
export function Cash({ start = [], still, weeks = 13 }: { start?: Change[]; still?: Forecast; weeks?: number }) {
  const [changes, setChanges] = useState<Change[]>(start), [asking, setAsking] = useState(false), [week, setWeek] = useState<Week>(), [all, setAll] = useState(false)
  const read = useLive(() => still ? Promise.resolve(still) : company.run<Forecast>('forecast', { weeks, changes }), ['forecast', weeks, changes])
  return <Part title={t('The next {weeks} weeks', { weeks })} action={<Plain onPress={() => setAsking(true)}>{t('What if …')}</Plain>}>
    <Wait live={read}>{live => {
      const show = whole(live.currency), changed = live.lowestChanged !== undefined, lowest = live.weeks[live.lowestChanged ?? live.lowest], least = changed ? lowest?.changed ?? 0 : lowest?.end ?? 0, below = changed ? live.belowChanged : live.below
      return <>
        {!!changes.length && <div className="changes">{changes.map((change, n) => <button key={n} type="button" className="b-pill" data-tone="accent" onClick={() => setChanges(changes.filter((_, at) => at !== n))} aria-label={t('Remove {name}', { name: change.name })}>{change.name} {money({ amount: change.flow === 'out' ? -change.amount : change.amount, currency: live.currency }, { sign: true, whole: true })} ×</button>)}</div>}
        <LineChart label={t('Cash at the end of each week')} labels={live.weeks.map(one => day(one.to, 'date'))} format={show}
          series={[{ name: changed ? t('As it is') : t('Cash'), values: live.weeks.map(one => one.end) }, ...(live.minimum ? [{ name: t('The least you want'), values: live.weeks.map(() => live.minimum!.amount) }] : []), ...(changed ? [{ name: t('With it'), values: live.weeks.map(one => one.changed ?? NaN) }] : [])]} />
        {lowest && <Note tone={below ? 'warn' : 'good'}>{below ? live.minimum ? t('In the week of {day} it falls below what you want to keep. The lowest point is {amount}.', { day: day(below, 'date'), amount: show(least) }) : t('In the week of {day} the money runs out. The lowest point is {amount}.', { day: day(below, 'date'), amount: show(least) }) : t('It is enough. The lowest point is {amount}, in the week of {day}.', { amount: show(least), day: day(lowest.from, 'date') })}</Note>}
        {!!live.unlikely?.length && <span className="k-muted">{t('Not counted, because it is more than 90 days late: {names}', { names: live.unlikely.map(one => `${one.name ?? one.number} (${money(one.open)})`).join(', ') })}</span>}
        {!!live.left?.length && <span className="k-muted">{t('Not counted, because it is in another currency: {names}', { names: live.left.map(one => one.replace(/^Open papers in \w+: /, '')).join(', ') })}</span>}
        <span className="k-muted">{t('From your balances, open invoices and bills, and what repeats. Other sales are not in it.')}</span>
        {all && <List>{live.weeks.map(one => <Row key={one.from} title={`${day(one.from, 'date')} – ${day(one.to, 'date')}`} note={[one.in && '+' + show(one.in), one.out && '−' + show(one.out)].filter(Boolean).join(' · ') || t('Nothing expected')} after={<End amount={{ amount: one.changed ?? one.end, currency: live.currency }} />} onPress={() => setWeek(one)} />)}</List>}
        <div><Plain onPress={() => setAll(!all)}>{all ? t('Hide the weeks') : t('Show each week')}</Plain></div>
        <Sheet open={!!week} title={week ? `${day(week.from, 'date')} – ${day(week.to, 'date')}` : ''} closeLabel={t('Close')} onClose={() => setWeek(undefined)}>{week && (week.items.length ? <List>{week.items.map((item, n) => <Row key={n} title={item.name} note={reasonOf(item, today())} after={<End amount={{ amount: item.amount, currency: live.currency }}>{item.guess && <Pill>{t('a guess')}</Pill>}</End>} />)}</List> : <Empty title={t('Nothing expected')} />)}</Sheet>
      </>
    }}</Wait>
    <Sheet open={asking} title={t('What if …')} closeLabel={t('Cancel')} onClose={() => setAsking(false)}><ChangeForm onDone={change => { setChanges([...changes, change]); setAsking(false) }} /></Sheet>
  </Part>
}
function ChangeForm({ onDone }: { onDone: (change: Change) => void }) {
  const [change, setChange] = useState<Change>({ name: '', flow: 'out', amount: 0, on: today(), every: 'once' }), set = (part: Partial<Change>) => setChange({ ...change, ...part }), every = choices(useDefinition('commitments'), 'every'), currency = useCurrency()
  return <form className="b-form" onSubmit={event => { event.preventDefault(); if (change.amount > 0) onDone({ ...change, name: change.name.trim() || t('What if') }) }}>
    <span className="k-muted">{t('Try out a purchase, a new person or a large order. Nothing in the books changes.')}</span>
    <Field label={t('What')} value={change.name} onChange={name => set({ name })} placeholder={t('A second printer')} />
    <div className="b-two"><Select label={t('Direction')} value={change.flow} onChange={flow => set({ flow: flow as 'in' | 'out' })} options={[{ value: 'out', label: t('It costs') }, { value: 'in', label: t('It brings') }]} /><MoneyField label={t('Amount')} value={change.amount ? { amount: change.amount, currency } : undefined} onChange={value => set({ amount: Math.abs(value?.amount ?? 0) })} /></div>
    <div className="b-two"><Field label={t('Starting on')} type="date" value={change.on} onChange={on => set({ on })} /><Select label={t('How often')} value={change.every} onChange={next => set({ every: next })} options={every.map(one => ({ value: one.id, label: t(one.title ?? one.id) }))} /></div>
    <Button type="submit" kind="main" disabled={!change.amount}>{t('Show it')}</Button>
  </form>
}

function Repeats() {
  const live = useRecords<Commitment>('commitments', { where: { ended: { ne: true } }, orderBy: 'next', limit: 200 }), every = choices(useDefinition('commitments'), 'every'), [editing, setEditing] = useState<AppRecord<Commitment> | null>()
  return <Part title={t('What repeats')} action={<Plain onPress={() => setEditing(null)}>+ {t('Add')}</Plain>}>
    <Wait live={live}>{({ records }) => records.length ? <List>{records.map(record => <Row key={record.id} before={<Round icon="repeat" />} title={record.value.name} note={[t(every.find(one => one.id === record.value.every)?.title ?? record.value.every), t('next {day}', { day: day(record.value.next, 'within') })].join(' · ')} after={<End amount={{ ...record.value.amount, amount: record.value.flow === 'out' ? -record.value.amount.amount : record.value.amount.amount }} />} onPress={() => setEditing(record)} />)}</List> : <span className="k-muted">{t('Rent, wages, subscriptions: enter them once, and the weeks ahead become right.')}</span>}</Wait>
    <RecordSheet key={editing?.id ?? 'new'} collection="commitments" id={editing?.id} open={editing !== undefined} title={editing ? undefined : t('What repeats')} start={editing ? undefined : { flow: 'out', every: 'month', next: today() }} hide={['template']} onClose={() => setEditing(undefined)} />
  </Part>
}
