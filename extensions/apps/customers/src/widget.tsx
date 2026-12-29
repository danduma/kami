import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, Page } from '@kami/apps/ui'
import { away, Chips, End, Round, t, useAct, useNames, useRecord, useRecords, Wait, Wrong, type Live } from '@kami/apps/company'
import { DealRow, moveDeal, StepForm } from './deals'
import { stageName, type Deal, type Party } from './types'

type Input = { party?: string; deal?: string; example?: boolean }
const example: Deal = { title: 'Menus for the spring', stage: 'offer', worth: { amount: 48000, currency: 'EUR' }, nextStep: 'Call about the paper', party: 'x' }

export function Widget() {
  const [input, setInput] = useState<Input | null>(app.input as Input | null)
  useEffect(() => app.watchInput<Input>(setInput), [])
  return <Page>{input?.deal || input?.example ? <OneDeal id={input.deal} example={input.example} /> : input?.party ? <OneParty id={input.party} /> : <Empty title={t('Nothing to show')} />}</Page>
}
function OneDeal({ id = '', example: shown }: { id?: string; example?: boolean }) {
  const found = useRecord<Deal>('deals', id), live: Live<{ value: Deal } | null> = shown ? { value: { value: example }, again() {} } : found
  const name = useNames('parties', [live.value?.value.party]), { act, error } = useAct(), [step, setStep] = useState(false)
  return <Wait live={live}>{record => {
    if (!record) return <Empty title={t('This deal is not there any more')} />
    const deal = record.value
    return <><div className="b-head"><Round icon="box" /><div><strong>{deal.title}</strong><div className="k-muted">{shown ? 'Bakery Korn' : name(deal.party)}</div></div><End amount={deal.worth} /></div>
      <Chips wrap label={t('Stage')} value={deal.stage} onChange={stage => { if (!shown) void act(() => moveDeal(id, deal, stage)) }} options={Object.keys(stageName).map(stage => ({ id: stage, label: t(stageName[stage]) }))} />
      <Wrong>{error}</Wrong>
      {step ? <StepForm id={id} deal={deal} onSaved={() => setStep(false)} /> : <div className="b-line"><span>{deal.nextStep ? <>{deal.nextStep}{deal.nextOn && <span className="k-muted"> · {away(deal.nextOn)}</span>}</> : t('No next step')}</span><Button className="b-small" onPress={() => { if (!shown) setStep(true) }}>{t('Next step')}</Button></div>}</>
  }}</Wait>
}
function OneParty({ id }: { id: string }) {
  const live = useRecord<Party>('parties', id), deals = useRecords<Deal>('deals', { where: { party: id, stage: { in: ['new', 'talking', 'offer'] } }, limit: 3 }).value?.records ?? []
  return <Wait live={live}>{record => record ? <><div className="b-head"><Round name={record.value.name} icon={record.value.kind === 'firm' ? 'firm' : undefined} /><div><strong>{record.value.name}</strong><div className="k-muted">{[record.value.email?.[0], record.value.phone?.[0], record.value.address?.city].filter(Boolean).join(' · ')}</div></div></div>
    {record.value.note && <div>{record.value.note}</div>}
    {!!deals.length && <div className="k-list">{deals.map(deal => <DealRow key={deal.id} record={deal} name="" onPress={() => app.ui.expand()} />)}</div>}
    <Buttons><Button onPress={() => app.ui.expand()}>{t('Show all')}</Button></Buttons></> : <Empty title={t('This customer is not there any more')} />}</Wait>
}
