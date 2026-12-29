import React, { useState } from 'react'
import { app, type AppRecord } from '@kami/apps'
import { Button, Buttons, Empty, Field, List, Row, Section, Sheet, Tabs } from '@kami/apps/ui'
import { company, day, daysUntil, End, Facts, File, foreign, money, MoneyField, Note, Pick, Pill, RecordFacts, run, t, time, today, useAct, useLive, useNames, useRecord, useRecords, Wait, Wrong } from '@kami/apps/company'
import { BillForm } from './bills'
import { Draft } from './draft'
import { Preview } from './preview'
import { incoming, kinds, stateOf, type LineOf, type Paper } from './types'

export function PaperPage({ id, onGone, open }: { id: string; onGone: () => void; open: (id: string) => void }) {
  const live = useRecord<Paper>('papers', id)
  return <Wait live={live}>{record => !record ? <Empty title={t('This paper is not there any more')} /> : record.value.state === 'draft' && !foreign(record) ? <Draft id={id} record={record} onGone={onGone} /> : incoming(record.value) ? <Bill id={id} record={record} onGone={onGone} /> : <Issued id={id} record={record} open={open} />}</Wait>
}

export function Head({ paper, name }: { paper: Paper; name?: string }) {
  const [text, tone] = stateOf(paper)
  return <div className="b-head"><div><h1>{t(kinds[paper.kind] ?? paper.kind)} {paper.number}</h1><span className="k-muted">{name || paper.partyName || t('Unknown sender')}</span></div><End amount={paper.gross}><Pill tone={tone}>{text}</Pill></End></div>
}

function Issued({ id, record, open }: { id: string; record: AppRecord<Paper>; open: (id: string) => void }) {
  const paper = record.value, { act, busy, error } = useAct(), [sending, setSending] = useState<'send' | 'remind'>(), [paying, setPaying] = useState(false), [undoing, setUndoing] = useState(false), [preview, setPreview] = useState(false)
  const other = foreign(record), owed = paper.kind === 'invoice' && ['open', 'part'].includes(paper.state ?? ''), late = owed && paper.due ? -daysUntil(paper.due) : 0
  const linked = useRecords<Paper>('papers', { where: { of: id }, limit: 10 }).value?.records ?? [], origin = useRecord<Paper>('papers', paper.of).value
  const turn = (into: string) => act(async () => { const made = await run<{ id: string }>('paper.turn', { id, into }); open(made.id) })
  const pdf = () => act(async () => { const files = await run<{ file?: Paper['file']; einvoice?: Paper['file']; missing?: string[] }>('paper.files', { id }); if (files.file) await app.assets.open(files.file) })
  return <>
    <Head paper={paper} />
    {other && <Note tone="accent" action={other.link ? <Button className="b-small" onPress={() => void app.ui.open(other.link!)}>{t('Open')}</Button> : undefined}>{t('This record lives in another program.')}</Note>}
    {late > 0 && !other && <Note tone="warn" action={<Button className="b-small" onPress={() => setSending('remind')}>{t('Remind them')}</Button>}>{paper.reminders?.length ? t('Reminded {count} times, last on {day}.', { count: paper.reminders.length, day: day(paper.reminders[paper.reminders.length - 1].on, 'within') }) : t('Due {days} days ago. No reminder has been sent.', { days: late })}</Note>}
    {!other && <Buttons>
      {paper.state !== 'cancelled' && <Button kind={paper.sentAt ? undefined : 'main'} onPress={() => setSending('send')}>{paper.sentAt ? t('Send again') : t('Send')}</Button>}
      {owed && <Button onPress={() => setPaying(true)}>{t('It is paid')}</Button>}
      {paper.kind === 'quote' && paper.state === 'open' && <><Button kind="main" disabled={busy} onPress={() => void act(() => run('paper.answer', { id, state: 'accepted' }))}>{t('Accepted')}</Button><Button disabled={busy} onPress={() => void act(() => run('paper.answer', { id, state: 'declined' }))}>{t('Declined')}</Button></>}
      {(paper.kind === 'quote' && paper.state === 'accepted' || paper.kind === 'order' && paper.state !== 'cancelled') && !linked.some(one => one.value.kind === 'invoice') && <Button kind="main" disabled={busy} onPress={() => void turn('invoice')}>{t('Make the invoice')}</Button>}
      <Button onPress={() => setPreview(true)}>{t('Look at it')}</Button>
      <Button disabled={busy} onPress={() => void pdf()}>{t('PDF')}</Button>
    </Buttons>}
    <Wrong>{error}</Wrong>
    <Facts rows={[[t('Date'), day(paper.issued, 'long')], [paper.kind === 'quote' ? t('Valid until') : t('Due'), paper.due && day(paper.due, 'long')], [t('Delivered on'), paper.delivered && day(paper.delivered, 'long')], [t('Sent'), paper.sentAt && [time(paper.sentAt), paper.sentTo].filter(Boolean).join(' · ')], [t('Still open'), owed && paper.open?.amount !== paper.gross?.amount && money(paper.open)], [t('Note'), paper.note]]} />
    <Lines paper={paper} />
    <Payments paper={paper} />
    {(linked.length > 0 || origin) && <Section title={t('Belongs together')}><List>{[...(origin ? [origin] : []), ...linked].map(one => <Row key={one.id} title={[t(kinds[one.value.kind]), one.value.number].filter(Boolean).join(' ')} note={one.value.issued ? day(one.value.issued) : t('Draft')} after={<End amount={one.value.gross} />} onPress={() => open(one.id)} />)}</List></Section>}
    {!other && paper.kind === 'invoice' && paper.state !== 'cancelled' && <Buttons><Button onPress={() => void act(async () => {
      const every = await app.ui.sheet({ title: t('Write this invoice again by itself'), items: [['month', 'Every month'], ['quarter', 'Every quarter'], ['year', 'Every year']].map(([key, label]) => ({ id: key, label: t(label) })) })
      if (!every) return
      const next = new Date(paper.issued + 'T12:00:00'); next.setMonth(next.getMonth() + { month: 1, quarter: 3, year: 12 }[every]!)
      await company.collection('commitments').put({ name: [paper.partyName, paper.title || paper.lines?.[0]?.text].filter(Boolean).join(': '), kind: 'invoice', flow: 'in', amount: paper.gross, every, next: next.toLocaleDateString('sv'), party: paper.party, template: id })
      app.ui.message(t('It is under Repeating now.'))
    })}>{t('Repeat')}</Button><Button kind="danger" onPress={() => setUndoing(true)}>{t('Take it back')}</Button></Buttons>}
    <Preview id={id} open={preview} onClose={() => setPreview(false)} />
    <Sheet open={!!sending} title={sending === 'remind' ? t('Remind them') : t('Send')} closeLabel={t('Cancel')} onClose={() => setSending(undefined)}>{sending && <LetterForm id={id} reminder={sending === 'remind'} onDone={() => setSending(undefined)} />}</Sheet>
    <Sheet open={paying} title={t('It is paid')} closeLabel={t('Cancel')} onClose={() => setPaying(false)}><PayForm id={id} paper={paper} onDone={() => setPaying(false)} /></Sheet>
    <Sheet open={undoing} title={t('Take it back')} closeLabel={t('Cancel')} onClose={() => setUndoing(false)}><UndoForm id={id} paper={paper} onDone={credit => { setUndoing(false); open(credit) }} /></Sheet>
  </>
}

export function Lines({ paper }: { paper: Paper }) {
  if (!paper.lines?.length) return null
  return <Section title={t('What it is for')}><List>{paper.lines.map((line, n) => <Row key={n} title={line.text} note={[line.quantity !== undefined && `${line.quantity} ${line.unit ?? ''}`.trim(), line.price && money(line.price) + (line.per ? ' / ' + line.per : ''), line.discount && `−${line.discount} %`].filter(Boolean).join(' · ')} after={<End amount={line.net} />} />)}</List>
    <Facts rows={[[t('Total without tax'), money(paper.net)], ...(paper.taxes ?? []).map(tax => [t('Tax {rate} %', { rate: tax.rate }), money(tax.amount)] as [string, string]), [t('Total'), <strong>{money(paper.gross)}</strong>]]} /></Section>
}
const Payments = ({ paper }: { paper: Paper }) => paper.payments?.length ? <Section title={t('Payments')}><List>{paper.payments.map((payment, n) => <Row key={n} title={day(payment.on, 'long')} after={<End amount={payment.amount} />} />)}</List></Section> : null

/** The mail as Kami would write it. The owner reads it here, and sends it with Kami's own button. */
export function LetterForm({ id, reminder, onDone }: { id: string; reminder: boolean; onDone: () => void }) {
  const live = useLive(() => company.run<{ to: string; subject: string; text: string }>('paper.letter', { id, reminder }), ['letter', id, reminder]), [edited, setEdited] = useState<Record<string, string>>({}), { act, busy, error } = useAct()
  return <Wait live={live}>{letter => {
    const now = { to: letter.to, subject: letter.subject, text: letter.text, ...edited }
    return <div className="b-form">
      <Field label={t('To')} type="email" value={now.to ?? ''} onChange={to => setEdited({ ...edited, to })} />
      <Field label={t('Subject')} value={now.subject} onChange={subject => setEdited({ ...edited, subject })} />
      <Field label={t('Text')} multiline value={now.text} onChange={text => setEdited({ ...edited, text })} style={{ minHeight: 240 }} />
      <span className="k-muted">{t('The PDF is attached. The mail then waits in your main chat, and goes out when you press Send there.')}</span>
      <Wrong>{error}</Wrong>
      <Button kind="main" disabled={busy || !now.to?.includes('@')} onPress={() => void act(async () => { await run('paper.send', { id, reminder, ...now }); app.ui.message(t('The mail waits for you in the main chat.')); onDone() })}>{t('Put it before me')}</Button>
    </div>
  }}</Wait>
}
export function PayForm({ id, paper, onDone }: { id: string; paper: Paper; onDone: () => void }) {
  const [on, setOn] = useState(today()), [amount, setAmount] = useState(paper.open), [account, setAccount] = useState<string>(), { act, busy, error } = useAct()
  return <div className="b-form">
    <Note>{t('Payments to the bank are found by themselves once you bring in the bank lines. This is for cash and all the rest.')}</Note>
    <div className="b-two"><MoneyField label={t('Amount')} value={amount} currency={paper.currency} onChange={setAmount} /><Field label={t('Paid on')} type="date" value={on} onChange={setOn} /></div>
    <Pick label={t('Cash account, if it was cash')} collection="accounts" where={{ kind: 'cash' }} create={false} value={account} onChange={setAccount} />
    <Wrong>{error}</Wrong>
    <Button kind="main" disabled={busy || !amount} onPress={() => void act(async () => { await run('paper.pay', { id, on, amount: amount!.amount, account: account ?? '' }); onDone() })}>{t('Save')}</Button>
  </div>
}
function UndoForm({ id, paper, onDone }: { id: string; paper: Paper; onDone: (credit: string) => void }) {
  const [reason, setReason] = useState(''), [part, setPart] = useState('all'), [chosen, setChosen] = useState<number[]>([]), { act, busy, error } = useAct()
  const lines = part === 'all' ? [] : chosen.map(n => { const { net: _net, ...line } = paper.lines![n]; return line as LineOf })
  return <div className="b-form">
    <span>{t('A number that was given is never deleted. Kami writes a credit note over it, which you send to the customer.')}</span>
    {(paper.lines?.length ?? 0) > 1 && <Tabs label={t('How much')} value={part} onChange={setPart} tabs={[{ id: 'all', label: t('All of it') }, { id: 'part', label: t('Some lines') }]} />}
    {part === 'part' && <List>{paper.lines!.map((line, n) => <Row key={n} title={line.text} after={<End amount={line.net}>{chosen.includes(n) && <Pill tone="accent">{t('Back')}</Pill>}</End>} onPress={() => setChosen(chosen.includes(n) ? chosen.filter(one => one !== n) : [...chosen, n])} />)}</List>}
    <Field label={t('Reason')} value={reason} onChange={setReason} />
    <Wrong>{error}</Wrong>
    <Button kind="danger" disabled={busy || part === 'part' && !lines.length} onPress={() => void act(async () => { onDone((await run<{ id: string }>('paper.cancel', { id, reason, lines })).id) })}>{t('Write the credit note')}</Button>
  </div>
}

/** What came in: a bill to pay, a receipt, a contract. */
function Bill({ id, record, onGone }: { id: string; record: AppRecord<Paper>; onGone: () => void }) {
  const paper = record.value, { act, busy, error } = useAct(), [paying, setPaying] = useState(false), [editing, setEditing] = useState(false), other = foreign(record), names = useNames('categories', [paper.category])
  const iban = useRecord<{ iban?: string }>('parties', paper.party).value?.value.iban, owed = ['open', 'part'].includes(paper.state ?? '')
  return <>
    <Head paper={paper} />
    {paper.unsure && <Note tone="warn" action={<Buttons><Button className="b-small" disabled={busy} onPress={() => void act(() => run('paper.receive', { ...receiveOf(id, paper), unsure: false }))}>{t('It is right')}</Button><Button className="b-small" onPress={() => setEditing(true)}>{t('Correct it')}</Button></Buttons>}>{t('Kami read this from the page. Compare it once.')}</Note>}
    {paper.note && <Note tone={/account|IBAN/i.test(paper.note) ? 'warn' : undefined}>{paper.note}</Note>}
    <Wrong>{error}</Wrong>
    <Facts rows={[[t('Date'), paper.issued && day(paper.issued, 'long')], [t('Due'), paper.due && day(paper.due, 'long')], [t('Tax'), paper.tax && money(paper.tax)], [t('Still open'), owed && money(paper.open)], [t('Paid on'), paper.paidOn && day(paper.paidOn, 'long')], [t('IBAN'), iban && <span className="copy">{iban}</span>], [t('Category'), names(paper.category)], [t('PDF'), paper.file && <File file={paper.file} />]]} />
    {paper.file?.mime?.startsWith('image/') && <img className="scan" alt={t('The bill')} src={app.assets.url(paper.file)} />}
    <Lines paper={{ ...paper, taxes: paper.lines?.length ? paper.taxes : [] }} />
    <Payments paper={paper} />
    {owed && !other && <span className="k-muted">{t('Pay it in your bank. Kami finds the payment in the bank lines and ticks it off.')}</span>}
    {!other && <Buttons>{owed && <Button onPress={() => setPaying(true)}>{t('It is paid')}</Button>}<Button onPress={() => setEditing(true)}>{t('Change')}</Button>
      {!paper.payments?.length && <Button kind="danger" disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Delete this bill?'), confirm: t('Delete'), danger: true })) { await run('paper.discard', { id }); onGone() } })}>{t('Delete')}</Button>}</Buttons>}
    <RecordFacts collection="papers" value={own(paper)} />
    <Sheet open={paying} title={t('It is paid')} closeLabel={t('Cancel')} onClose={() => setPaying(false)}><PayForm id={id} paper={paper} onDone={() => setPaying(false)} /></Sheet>
    <Sheet open={editing} title={t('Change')} closeLabel={t('Cancel')} onClose={() => setEditing(false)}><BillForm start={receiveOf(id, paper)} onSaved={() => setEditing(false)} /></Sheet>
  </>
}
/** Only what no other part of the page shows: the owner's own fields. */
const shown = new Set(['kind', 'number', 'party', 'partyName', 'title', 'state', 'issued', 'due', 'delivered', 'currency', 'lines', 'discount', 'net', 'tax', 'gross', 'taxes', 'paid', 'open', 'paidOn', 'payments', 'file', 'category', 'unsure', 'note', 'language', 'archived', 'commitment'])
const own = (paper: Paper) => Object.fromEntries(Object.entries(paper).filter(([key]) => !shown.has(key)))
export type Receive = { id?: string; kind: string; party?: string; partyName?: string; number?: string; issued?: string; due?: string; currency?: string; gross?: number; tax?: number; category?: string; file?: Paper['file']; title?: string; unsure?: boolean; paid?: string; note?: string }
const receiveOf = (id: string, paper: Paper): Receive => ({ id, kind: paper.kind, party: paper.party ?? '', partyName: paper.partyName ?? '', number: paper.number ?? '', issued: paper.issued ?? '', due: paper.due ?? '', currency: paper.currency ?? '', gross: paper.gross?.amount, tax: paper.tax?.amount, category: paper.category ?? '', title: paper.title ?? '', note: paper.note ?? '', ...(paper.file && { file: paper.file }) })
