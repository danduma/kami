import React, { useEffect, useRef, useState } from 'react'
import { app, type AppRecord } from '@kami/apps'
import { Button, Buttons, Empty, Field, Row, List, Section, Sheet } from '@kami/apps/ui'
import { Chips, company, day, foreign, money, MoneyField, nothing, Note, Pill, Plain, RecordFacts, RecordSheet, Round, run, t, tellKami, time, useAct, useRecord, useRecords, Wait, Wrong } from '@kami/apps/company'
import { mailOf, now, stateOf, type Case, type Message } from './types'

type Party = { name: string; email?: string[]; phone?: string[]; note?: string }

export function CasePage({ id, onGone, open }: { id: string; onGone: () => void; open: (id: string) => void }) {
  const live = useRecord<Case>('cases', id)
  return <Wait live={live}>{record => record ? <Open record={record} onGone={onGone} open={open} /> : <Empty title={t('This case is not there any more')} />}</Wait>
}
function Open({ record, onGone, open }: { record: AppRecord<Case>; onGone: () => void; open: (id: string) => void }) {
  const { id, value } = record, cases = company.collection<Case>('cases'), { act, busy, error } = useAct(), [solving, setSolving] = useState(false), [changing, setChanging] = useState(false), [noting, setNoting] = useState(false)
  const party = useRecord<Party>('parties', value.party).value?.value, paper = useRecord<{ number?: string; gross?: { amount: number; currency: string } }>('papers', value.paper).value?.value, [text, tone] = stateOf(value), other = foreign(record)
  const earlier = useRecords<Case>('cases', { where: { party: value.party ?? '-', id: { ne: id } }, orderBy: '-receivedAt', limit: 5 }).value?.records ?? []
  return <>
    <Head value={value} name={party?.name}><Pill tone={tone}>{text}</Pill></Head>
    {other && <Note tone="accent" action={other.link ? <Button className="b-small" onPress={() => void app.ui.open(other.link!)}>{t('Open')}</Button> : undefined}>{t('This record lives in another program.')}</Note>}
    {party?.note && <Note>{party.name}: {party.note}</Note>}
    <Messages messages={value.messages ?? []} />
    {value.state === 'solved' ? <Buttons><Button disabled={busy} onPress={() => void act(() => cases.patch(id, { state: 'working', solvedAt: nothing }))}>{t('Open it again')}</Button></Buttons> : !other && <Answer record={record} emails={party?.email} />}
    <Wrong>{error}</Wrong>
    {!other && <Buttons>{value.state !== 'solved' && <Button onPress={() => setSolving(true)}>{t('Solved')}</Button>}<Button onPress={() => setNoting(true)}>{t('Add what was said')}</Button><Button onPress={() => setChanging(true)}>{t('Change')}</Button>{value.link && <Button onPress={() => void app.ui.open(value.link!)}>{t('Open the conversation')}</Button>}</Buttons>}
    <RecordFacts collection="cases" value={{ ...value, party: undefined, link: undefined }} hide={['title', 'state', 'messages', 'draft', 'answeredAt', 'paper', 'solvedAt']} />
    {paper && <List><Row before={<Round icon="paper" />} title={paper.number ?? t('A paper')} note={money(paper.gross)} /></List>}
    {!!value.party && earlier.length > 0 && <Section title={t('Earlier')}><List>{earlier.map(one => <Row key={one.id} title={one.value.title} note={[one.value.receivedAt && day(one.value.receivedAt), one.value.outcome].filter(Boolean).join(' · ')} onPress={() => open(one.id)} />)}</List></Section>}
    {!other && <div><Plain disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Delete this case?'), confirm: t('Delete'), danger: true })) { await cases.delete(id); onGone() } })}>{t('Delete')}</Plain></div>}
    <Sheet open={solving} title={t('Solved')} closeLabel={t('Cancel')} onClose={() => setSolving(false)}><SolveForm id={id} value={value} onDone={() => setSolving(false)} /></Sheet>
    <Sheet open={noting} title={t('Add what was said')} closeLabel={t('Cancel')} onClose={() => setNoting(false)}><SaidForm id={id} value={value} onDone={() => setNoting(false)} /></Sheet>
    <RecordSheet collection="cases" id={id} open={changing} hide={['messages', 'draft', 'answeredAt', 'solvedAt', 'state']} onClose={() => setChanging(false)} />
  </>
}
export function Head({ value, name, children }: { value: Case; name?: string; children?: React.ReactNode }) {
  return <div className="b-head"><div><h1>{value.title}</h1><span className="k-muted">{[name || value.sender || t('Unknown sender'), value.receivedAt && day(value.receivedAt)].filter(Boolean).join(' · ')}</span></div>{children}</div>
}
export function Messages({ messages, last }: { messages: Message[]; last?: number }) {
  return <ol className="messages">{(last ? messages.slice(-last) : messages).map((one, n) => <li key={n} data-from={one.from}><p>{one.text}</p><small>{[one.from === 'note' ? t('Note') : one.by || (one.from === 'us' ? t('Us') : ''), one.at && time(one.at)].filter(Boolean).join(' · ')}</small></li>)}</ol>
}

/** The answer. It is kept while it is written, and goes out with Kami's own button. */
export function Answer({ record: { id, value }, emails, still }: { record: { id: string; value: Case }; emails?: string[]; still?: boolean }) {
  const [text, setText] = useState(value.draft ?? ''), kept = useRef(value.draft ?? ''), latest = useRef(text), { act, busy, error } = useAct(), to = mailOf(value, emails), cases = company.collection<Case>('cases')
  latest.current = text
  const keep = async () => { if (!still && latest.current !== kept.current) { const next = latest.current; await cases.patch(id, { draft: next || nothing }); kept.current = next } }
  useEffect(() => { const timer = setTimeout(() => void keep().catch(() => {}), 700); return () => clearTimeout(timer) }, [text])
  useEffect(() => () => { void keep().catch(() => {}) }, [])
  // Kami may have written one meanwhile. What the owner typed stays.
  useEffect(() => { const next = value.draft ?? ''; if (next !== kept.current && latest.current === kept.current) { kept.current = next; setText(next) } }, [value.draft])
  const answered = () => act(async () => { await cases.patch(id, { messages: [...(value.messages ?? []), { at: now(), from: 'us', text: text.trim() }], state: 'waiting', answeredAt: now(), draft: nothing }); kept.current = ''; setText('') })
  const send = (solve: boolean) => act(async () => { await keep(); await run('case.send', { id, text: text.trim(), to, solve }); app.ui.message(t('The mail waits for you in the main chat.')) })
  return <div className="b-form">
    <Field label={t('Answer')} multiline value={text} onChange={setText} disabled={still} style={{ minHeight: 150 }} placeholder={t('Write it, or let Kami do it')} />
    <Wrong>{error}</Wrong>
    <Buttons>
      {to ? <Button kind="main" disabled={busy || still || !text.trim()} onPress={() => void send(false)}>{t('Send by mail')}</Button> : <Button kind="main" disabled={busy || still || !text.trim()} onPress={() => void act(async () => { await navigator.clipboard?.writeText(text).catch(() => {}); app.ui.message(t('Copied. Send it where they wrote to you.')) })}>{t('Copy it')}</Button>}
      {!!text.trim() && <Button disabled={busy || still} onPress={() => void answered()}>{t('I sent it myself')}</Button>}
      {!text.trim() && <Button disabled={busy || still} onPress={() => void act(() => tellKami(t('Write an answer for the case “{title}” (id {id}).', { title: value.title, id })))}>{t('Let Kami write it')}</Button>}
    </Buttons>
  </div>
}
function SolveForm({ id, value, onDone }: { id: string; value: Case; onDone: () => void }) {
  const [cause, setCause] = useState(value.cause ?? ''), [outcome, setOutcome] = useState(value.outcome ?? ''), [cost, setCost] = useState(value.cost), { act, busy, error } = useAct()
  const known = [...new Set((useRecords<Case>('cases', { where: { state: 'solved' }, orderBy: '-solvedAt', limit: 200 }).value?.records ?? []).map(one => one.value.cause).filter((one): one is string => !!one))].slice(0, 6)
  return <form className="b-form" onSubmit={event => { event.preventDefault(); void act(async () => { await company.collection<Case>('cases').patch(id, { state: 'solved', solvedAt: now(), cause: cause.trim() || nothing, outcome: outcome.trim() || nothing, cost: cost ?? nothing }); onDone() }) }}>
    <Field label={t('What caused it')} value={cause} onChange={setCause} note={t('In one or two words. The same words again show what goes wrong often.')} />
    {known.length > 0 && <Chips wrap label={t('What caused it')} value={cause} onChange={setCause} options={known.map(one => ({ id: one, label: one }))} />}
    <Field label={t('How it ended')} value={outcome} onChange={setOutcome} />
    <MoneyField label={t('What it cost')} value={cost} onChange={setCost} />
    <Wrong>{error}</Wrong><Button type="submit" kind="main" disabled={busy}>{t('Solved')}</Button>
  </form>
}
function SaidForm({ id, value, onDone }: { id: string; value: Case; onDone: () => void }) {
  const [from, setFrom] = useState<Message['from']>('them'), [text, setText] = useState(''), { act, busy, error } = useAct()
  return <form className="b-form" onSubmit={event => { event.preventDefault(); void act(async () => { await company.collection<Case>('cases').patch(id, { messages: [...(value.messages ?? []), { at: now(), from, text: text.trim() }], ...(from === 'them' && value.state === 'waiting' && { state: 'working' }), ...(from === 'us' && { state: 'waiting', answeredAt: now() }) }); onDone() }) }}>
    <Chips wrap label={t('From')} value={from} onChange={setFrom} options={[{ id: 'them', label: t('Them') }, { id: 'us', label: t('Us') }, { id: 'note', label: t('Note for us') }]} />
    <Field label={t('Text')} multiline value={text} onChange={setText} />
    <Wrong>{error}</Wrong><Button type="submit" kind="main" disabled={busy || !text.trim()}>{t('Save')}</Button>
  </form>
}
