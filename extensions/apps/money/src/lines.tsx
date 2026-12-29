import React, { useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, Field, List, Row, Section, Sheet } from '@kami/apps/ui'
import { Chips, company, day, End, Facts, File, MoneyField, NumberField, Pick, Pill, Plain, RecordFacts, Round, run, Search, t, takeFile, today, useAct, useCurrency, useNames, useRecord, useRecords, useSettled, Wait, Wrong } from '@kami/apps/company'
import { Ask } from './questions'
import type { Category, Movement } from './types'

/** All bank lines, the newest first. */
export function Lines({ open, chosen, bring, where: also }: { open: (id: string) => void; chosen?: string; bring: () => void; where?: Record<string, unknown> }) {
  const [account, setAccount] = useState(''), [text, setText] = useState(''), [limit, setLimit] = useState(80), q = useSettled(text)
  const accounts = useRecords<{ name: string }>('accounts', { where: { archived: { ne: true } }, limit: 50 }).value?.records ?? []
  const live = useRecords<Movement>('movements', { q, where: { ...(account && { account }), ...also }, orderBy: q.trim() ? undefined : '-day', limit })
  const categories = useNames('categories', live.value?.records.map(one => one.value.category) ?? [])
  return <>
    <div className="b-top"><Search value={text} onChange={setText} label={t('Search')} />
      {accounts.length > 1 && <Chips label={t('Account')} value={account} onChange={setAccount} options={[{ id: '', label: t('All') }, ...accounts.map(one => ({ id: one.id, label: one.value.name }))]} />}</div>
    <Wait live={live}>{({ records, total }) => !records.length ? q.trim() ? <Empty title={t('Nothing found')} /> : <Empty title={t('No bank lines yet')} action={<Button kind="main" onPress={bring}>{t('Bring in bank lines')}</Button>}>{t('Download a statement from your bank and choose the file here.')}</Empty> : <>
      <List>{records.map(({ id, value }) => <LineRow key={id} line={value} category={categories(value.category)} chosen={id === chosen} onPress={() => open(id)} />)}</List>
      {total > records.length && limit < 500 && <div><Plain onPress={() => setLimit(Math.min(500, limit * 2))}>{t('Show more')}</Plain></div>}
    </>}</Wait>
  </>
}
export const LineRow = ({ line, category, chosen, onPress }: { line: Movement; category?: string; chosen?: boolean; onPress?: () => void }) => <Row className={chosen ? 'chosen' : undefined} title={line.name || line.text || t('No name on it')} note={[day(line.day), line.state === 'left-out' ? t('Not of the business') : line.transfer ? t('Transfer') : category].filter(Boolean).join(' · ')} after={<End amount={line.amount}>{line.state === 'question' && <Pill tone="warn">{t('Question')}</Pill>}</End>} onPress={onPress} />

export function LinePage({ id, onGone }: { id: string; onGone: () => void }) {
  const live = useRecord<Movement>('movements', id), line = live.value?.value, { act, busy, error } = useAct(), main = useCurrency()
  const papers = useNames('papers', line?.matches?.map(one => one.paper) ?? []), accounts = useNames('accounts', [line?.account]), parties = useNames('parties', [line?.party]), category = useRecord<Category>('categories', line?.category).value?.value, [rate, setRate] = useState<number>()
  return <Wait live={live}>{record => {
    if (!record) return <Empty title={t('This bank line is not there any more')} />
    const line = record.value, tied = !!line.matches?.length || !!line.transfer
    return <>
      <div className="b-head"><div><h1>{line.name || t('No name on it')}</h1><span className="k-muted">{day(line.day, 'long')}</span></div><End amount={line.amount} /></div>
      {line.state === 'question' ? <Ask bare question={{ id, day: line.day, amount: line.amount, name: line.name, text: line.text, question: line.question, suggestion: line.suggestion }} /> : !tied && <Pick label={t('Category')} collection="categories" value={line.category} empty={line.state === 'left-out' ? t('Not of the business') : undefined} onChange={category => { if (category) void act(() => run('movement.answer', { ids: [id], category, learn: false })) }} />}
      {tied && <Section title={line.transfer ? t('A transfer between your accounts') : t('It pays')}>{!!line.matches?.length && <List>{line.matches.map(one => <Row key={one.paper} before={<Round icon="paper" />} title={papers(one.paper) || t('A paper')} after={<End amount={one.amount} />} />)}</List>}<div><Plain disabled={busy} onPress={() => void act(() => run('movement.unmatch', { id }))}>{t('Take it apart')}</Plain></div></Section>}
      {line.amount.currency !== main && !line.rate && <div className="b-group"><strong>{t('What was one {from} in {to}?', { from: line.amount.currency, to: main })}</strong><NumberField label={t('Exchange rate')} value={rate} onChange={setRate} /><div><Button className="b-small" disabled={busy || !rate} onPress={() => void act(() => run('movement.rate', { currency: line.amount.currency, rate, on: line.day, ids: [id] }))}>{t('Save')}</Button></div></div>}
      <Section title={t('Receipt')}>
        {line.receipt && <File file={line.receipt} />}
        {!line.receipt && <span className="k-muted">{line.noReceipt ? t('It needs none.') : category?.receipt ? t('It is still missing.') : t('There is none.')}</span>}
        <Buttons><Button disabled={busy} onPress={() => void act(async () => { const file = await takeFile(); if (file) await company.collection('movements').patch(id, { receipt: file, noReceipt: null }) })}>{line.receipt ? t('Take another') : t('Add a receipt')}</Button>
          {!line.receipt && !line.noReceipt && category?.receipt && <Button disabled={busy} onPress={() => void act(() => run('movement.answer', { ids: [id], noReceipt: true }))}>{t('It needs none')}</Button>}</Buttons>
      </Section>
      <Wrong>{error}</Wrong>
      <Facts rows={[[t('Account'), accounts(line.account)], [t('Text'), line.text], [t('Party'), parties(line.party)], [t('IBAN'), line.iban], [t('Reference'), line.reference], [t('Exchange rate'), typeof line.rate === 'number' && String(line.rate)], [t('Sorted by'), line.by && t({ owner: 'You', rule: 'A rule', match: 'Its paper', kami: 'Kami' }[line.by] ?? line.by)]]} />
      <RecordFacts collection="movements" value={line} hide={['account', 'day', 'amount', 'name', 'text', 'iban', 'reference', 'category', 'party', 'matches', 'state', 'question', 'suggestion', 'transfer', 'rate', 'rateOn', 'receipt', 'noReceipt', 'commitment', 'by']} />
      {!line.bankId && !line.source && <Buttons><Button kind="danger" disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Delete this line?'), confirm: t('Delete'), danger: true })) { await run('movement.remove', { id }); onGone() } })}>{t('Delete')}</Button></Buttons>}
    </>
  }}</Wait>
}

/** Cash, or an account without statements. */
export function AddLine({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  return <Sheet open={open} title={t('Write a line')} closeLabel={t('Cancel')} onClose={onClose}>{open && <AddForm onSaved={onSaved} />}</Sheet>
}
function AddForm({ onSaved }: { onSaved: (id: string) => void }) {
  const cash = useRecords('accounts', { where: { kind: 'cash', archived: { ne: true } }, limit: 1 }).value?.records[0]?.id, [line, setLine] = useState<{ account?: string; day: string; amount?: number; name: string; text: string; category?: string; out: boolean }>({ day: today(), name: '', text: '', out: true }), { act, busy, error } = useAct(), set = (part: Partial<typeof line>) => setLine({ ...line, ...part }), currency = useCurrency(), account = line.account ?? cash
  return <form className="b-form" onSubmit={event => { event.preventDefault(); void act(async () => { const made = await run<string | { id: string }>('movement.add', { account, day: line.day, amount: line.out ? -line.amount! : line.amount, name: line.name, text: line.text, category: line.category ?? '' }); onSaved(typeof made === 'string' ? made : made.id) }) }}>
    <Chips wrap label={t('Direction')} value={line.out ? 'out' : 'in'} onChange={way => set({ out: way === 'out' })} options={[{ id: 'out', label: t('Money out') }, { id: 'in', label: t('Money in') }]} />
    <div className="b-two"><MoneyField label={t('Amount')} currency={currency} value={line.amount ? { amount: line.amount, currency } : undefined} onChange={value => set({ amount: Math.abs(value?.amount ?? 0) })} /><Field label={t('Date')} type="date" value={line.day} onChange={next => set({ day: next })} /></div>
    <Pick label={t('Account')} collection="accounts" create={false} value={account} onChange={next => set({ account: next })} />
    <Field label={t('From or to')} value={line.name} onChange={name => set({ name })} />
    <Pick label={t('Category')} collection="categories" value={line.category} onChange={category => set({ category })} />
    <Field label={t('Text')} value={line.text} onChange={text => set({ text })} />
    <Wrong>{error}</Wrong><Button type="submit" kind="main" disabled={busy || !line.amount || !account}>{t('Save')}</Button>
  </form>
}
