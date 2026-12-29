import React, { useState } from 'react'
import { app, type AppRecord } from '@kami/apps'
import { Button, Buttons, Empty, Field, List, Row, Section, Sheet } from '@kami/apps/ui'
import { away, Chips, company, day, daysUntil, Elsewhere, End, Facts, foreign, Line, money, Note, Pill, RecordFacts, RecordSheet, run, t, today, useAct, useLive, useNames, useRecord, useRecords, useWide, Wait, Wrong, nothing } from '@kami/apps/company'
import { stageName, stages, stageTone, type Deal, type Paper, type Party } from './types'

const deals = () => company.collection<Deal>('deals')

/** Moves a deal, with all that belongs to the end of one. */
export async function moveDeal(id: string, deal: Deal, stage: string) {
  if (stage === deal.stage) return
  if (stage === 'lost') {
    const why = await app.ui.prompt({ title: t('Why was it lost?'), text: t('One or two words are enough. They help later.'), confirm: t('Save') })
    if (why === null) return
    await deals().patch(id, { stage, closedOn: today(), lostWhy: why || nothing })
    return
  }
  await deals().patch(id, { stage, closedOn: (stage === 'won' ? today() : null) as string })
  if (stage === 'won' && deal.party) {
    const who = (await company.collection<Party>('parties').list({ where: { id: deal.party }, limit: 1 }))[0]
    if (who && !who.value.roles?.includes('customer')) await company.collection<Party>('parties').patch(who.id, { roles: [...(who.value.roles ?? []).filter(role => role !== 'lead'), 'customer'] })
  }
}

export function NextStep({ deal }: { deal: Deal }) {
  if (!deal.nextStep && !deal.nextOn) return ['won', 'lost'].includes(deal.stage) ? null : <Pill tone="warn">{t('No next step')}</Pill>
  const late = deal.nextOn ? daysUntil(deal.nextOn) : 1
  return <Pill tone={late < 0 ? 'bad' : late === 0 ? 'warn' : 'plain'}>{deal.nextOn ? day(deal.nextOn) : deal.nextStep}</Pill>
}

export function DealRow({ record, name, onPress, stage }: { record: AppRecord<Deal>; name: string; onPress: () => void; stage?: boolean }) {
  const deal = record.value
  return <Row title={deal.title} note={[name, deal.nextStep].filter(Boolean).join(' · ')} onPress={onPress} after={<End amount={deal.worth}>{stage ? <Pill tone={stageTone[deal.stage]}>{t(stageName[deal.stage] ?? deal.stage)}</Pill> : <NextStep deal={deal} />}</End>} />
}

export function Deals({ open, onNew }: { open: (id: string) => void; onNew: () => void }) {
  const wide = useWide(1000), [stage, setStage] = useState('open')
  const live = useRecords<Deal>('deals', { where: stage === 'open' ? { stage: { in: [...stages] } } : { stage }, orderBy: stage === 'open' ? 'nextOn' : '-closedOn', limit: 200 })
  const sums = useLive(() => deals().sum('worth', { by: 'stage' }), ['worth']).value ?? []
  const name = useNames('parties', live.value?.records.map(record => record.value.party) ?? [])
  const count = (id: string) => sums.filter(row => row.by?.stage === id).reduce((all, row) => all + row.count, 0)
  return <>
    <Elsewhere area="customers" />
    <Chips label={t('Stage')} value={stage} onChange={setStage} options={[{ id: 'open', label: t('Open') }, { id: 'won', label: t('Won'), count: count('won') }, { id: 'lost', label: t('Lost'), count: count('lost') }]} />
    <Wait live={live}>{({ records }) => !records.length
      ? <Empty title={stage === 'open' ? t('No open deals') : t('Nothing here yet')} action={stage === 'open' ? <Button kind="main" onPress={onNew}>{t('New deal')}</Button> : undefined}>{stage === 'open' ? t('A deal is a chance to sell: who, what, how much, and what comes next.') : undefined}</Empty>
      : stage !== 'open' ? <List>{records.map(record => <DealRow key={record.id} record={record} name={name(record.value.party)} onPress={() => open(record.id)} />)}</List>
        : <div className={wide ? 'board' : 'stack'}>{stages.map(id => {
          const inside = records.filter(record => record.value.stage === id), sum = sums.filter(row => row.by?.stage === id && row.currency)
          return !wide && !inside.length ? null : <Section key={id}><Line title={<>{t(stageName[id])} <span className="k-muted">{inside.length}</span></>}><span className="k-muted">{sum.map(row => money({ amount: row.sum, currency: row.currency! }, { whole: true })).join(' + ')}</span></Line>
            {inside.length ? <List>{inside.map(record => <DealRow key={record.id} record={record} name={name(record.value.party)} onPress={() => open(record.id)} />)}</List> : <div className="nothing">{t('None')}</div>}
          </Section>
        })}</div>}</Wait>
  </>
}

export function DealPage({ id, openParty, onGone }: { id: string; openParty?: (id: string) => void; onGone?: () => void }) {
  const live = useRecord<Deal>('deals', id), [editing, setEditing] = useState(false), [step, setStep] = useState(false), { act, busy, error } = useAct()
  const name = useNames('parties', [live.value?.value.party]), quote = useRecord<Paper>('papers', live.value?.value.quote).value?.value
  return <Wait live={live}>{record => {
    if (!record) return <Empty title={t('This deal is not there any more')} />
    const deal = record.value, closed = ['won', 'lost'].includes(deal.stage), other = foreign(record)
    const offer = () => act(async () => {
      const made = await run<{ id: string }>('paper.save', { kind: 'quote', party: deal.party, title: deal.title, lines: deal.lines?.length ? deal.lines.map(({ net: _net, ...line }) => line) : [{ text: deal.title, quantity: 1, ...(deal.worth && { price: deal.worth }) }] })
      await deals().patch(id, { quote: made.id })
      app.ui.message(t('The quote is a draft in Invoices.'))
    })
    return <>
      <div className="b-head"><div><h1>{deal.title}</h1>{deal.party && (openParty ? <button type="button" className="b-link" onClick={() => openParty(deal.party!)}>{name(deal.party)}</button> : <span className="k-muted">{name(deal.party)}</span>)}</div><End amount={deal.worth}>{closed && <span className="k-muted">{day(deal.closedOn)}</span>}</End></div>
      {other ? <Note tone="accent" action={other.link ? <Button className="b-small" onPress={() => void app.ui.open(other.link!)}>{t('Open')}</Button> : undefined}>{t('This record lives in another program.')}</Note>
        : <Chips wrap label={t('Stage')} value={deal.stage} onChange={stage => void act(() => moveDeal(id, deal, stage))} options={Object.keys(stageName).map(stage => ({ id: stage, label: t(stageName[stage]) }))} />}
      <Wrong>{error}</Wrong>
      {!closed && <Note tone={!deal.nextStep || deal.nextOn && daysUntil(deal.nextOn) < 0 ? 'warn' : undefined} action={!other && <Buttons><Button className="b-small" onPress={() => setStep(true)}>{t(deal.nextStep ? 'Done, what now?' : 'Decide')}</Button></Buttons>}>{deal.nextStep ? <><strong>{deal.nextStep}</strong>{deal.nextOn && <> · {away(deal.nextOn)}</>}</> : t('What is the next step, and when?')}</Note>}
      {deal.stage === 'lost' && deal.lostWhy && <Facts rows={[[t('Why it was lost'), deal.lostWhy]]} />}
      <RecordFacts collection="deals" value={deal} hide={['title', 'party', 'stage', 'worth', 'nextStep', 'nextOn', 'quote', 'closedOn', 'lostWhy']} />
      {quote && <Section title={t('Quote')}><List><Row title={quote.number || t('Draft')} note={quote.issued ? day(quote.issued) : undefined} after={<End amount={quote.gross} />} /></List></Section>}
      {!other && <Buttons>
        <Button onPress={() => setEditing(true)}>{t('Change')}</Button>
        {!quote && !closed && deal.party && <Button disabled={busy} onPress={() => void offer()}>{t('Write a quote')}</Button>}
        <Button kind="danger" disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Delete this deal?'), confirm: t('Delete'), danger: true })) { await deals().delete(id); onGone?.() } })}>{t('Delete')}</Button>
      </Buttons>}
      <RecordSheet collection="deals" id={id} title={t('Change')} open={editing} onClose={() => setEditing(false)} hide={['stage', 'quote', 'closedOn', 'lostWhy']} />
      <StepSheet open={step} id={id} deal={deal} onClose={() => setStep(false)} />
    </>
  }}</Wait>
}

/** What was done goes into the history, and the deal gets its next step. */
export function StepSheet({ open, id, deal, onClose }: { open: boolean; id: string; deal: Deal; onClose: () => void }) {
  return <Sheet open={open} title={t('Next step')} closeLabel={t('Cancel')} onClose={onClose}><StepForm id={id} deal={deal} onSaved={onClose} /></Sheet>
}
export function StepForm({ id, deal, onSaved }: { id: string; deal: Deal; onSaved: () => void }) {
  const [done, setDone] = useState(''), [next, setNext] = useState(''), [on, setOn] = useState(''), { act, busy, error } = useAct()
  const later = (days: number) => { const at = new Date(); at.setDate(at.getDate() + days); if (at.getDay() % 6 === 0) at.setDate(at.getDate() + (at.getDay() === 6 ? 2 : 1)); return at.toLocaleDateString('sv') }
  const save = () => act(async () => {
    if (deal.nextStep || done) await company.collection('touches').put({ kind: 'note', at: new Date().toISOString(), title: deal.nextStep || done, ...(deal.nextStep && done && { text: done }), ...(deal.party && { party: deal.party }), deal: id })
    await deals().patch(id, { nextStep: (next || null) as string, nextOn: (on || null) as string })
    onSaved()
  })
  return <div className="b-form">
    {deal.nextStep && <Field label={t('How did it go? {step}', { step: deal.nextStep })} multiline value={done} onChange={setDone} />}
    <Field label={t('What comes next')} value={next} onChange={setNext} placeholder={t('Call, send the offer, visit …')} />
    <Field label={t('When')} type="date" value={on} onChange={setOn} />
    <Chips wrap label={t('When')} value={on} onChange={setOn} options={[{ id: later(1), label: t('Tomorrow') }, { id: later(3), label: t('In 3 days') }, { id: later(7), label: t('In a week') }, { id: later(30), label: t('In a month') }]} />
    <Wrong>{error}</Wrong>
    <Button kind="main" disabled={busy || !next.trim() && !done.trim()} onPress={() => void save()}>{t('Save')}</Button>
  </div>
}
