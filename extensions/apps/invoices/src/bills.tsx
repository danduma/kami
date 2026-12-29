import React, { useState } from 'react'
import { AppImage, app, type SharedFile } from '@kami/apps'
import { Button, Empty, Field, List, Row } from '@kami/apps/ui'
import { Chips, File, MoneyField, Note, Pick, Round, run, t, takeFile, tellKami, today, useAct, useBusiness, useRecords, Wrong } from '@kami/apps/company'
import { Papers } from './sales'
import type { Receive } from './paper'

const shows = { open: { state: { in: ['open', 'part'] } }, check: { unsure: true }, all: {} } as const

/** What came in: what is still to pay, and what somebody has to look at. */
export function Bills({ open, chosen, onNew }: { open: (id: string) => void; chosen?: string; onNew: () => void }) {
  const [show, setShow] = useState<keyof typeof shows>('open'), unsure = useRecords('papers', { where: { kind: { in: ['bill', 'receipt', 'contract'] }, unsure: true }, limit: 100 }).value?.records.length
  return <>
    <Chips label={t('Show')} value={show} onChange={setShow} options={[{ id: 'open', label: t('To pay') }, ...(unsure || show === 'check' ? [{ id: 'check' as const, label: t('Please check'), count: unsure }] : []), { id: 'all', label: t('All') }]} />
    <Papers where={{ kind: { in: ['bill', 'receipt', 'contract'] }, ...shows[show] }} orderBy={show === 'open' ? 'due' : '-issued'} chosen={chosen} open={open}
      empty={show === 'open' ? <Empty title={t('Nothing to pay')} action={<Button kind="main" onPress={onNew}>{t('Add a bill')}</Button>}>{t('Take a photo of a bill or choose its PDF. You can also forward it to Kami.')}</Empty> : <Empty title={t('Nothing here yet')} />} />
  </>
}

/** A bill as a file, or typed in. An e-invoice is read exactly. Of a photo Kami makes a proposal in the chat. */
export function NewBill({ onSaved }: { onSaved: (id: string) => void }) {
  const [step, setStep] = useState<{ file?: SharedFile; read?: boolean } | undefined>(), { act, busy, error } = useAct()
  const take = (kind: 'image' | 'file') => act(async () => {
    const file = await takeFile(kind)
    if (!file) return
    const made = await run<{ bill?: string | { id: string }; needs?: string; warning?: string }>('paper.file', { file: file.file })
    if (made.warning) app.ui.message(made.warning)
    if (made.bill) onSaved(typeof made.bill === 'string' ? made.bill : made.bill.id)
    else setStep({ file, read: true })
  })
  if (!step) return <div className="b-form">
    <Wrong>{error}</Wrong>
    <List><Row before={<Round icon="paper" />} title={t('Choose a file')} note={t('A PDF or an e-invoice')} onPress={() => void take('file')} /><Row before={<Round icon="box" />} title={t('Take a photo')} onPress={() => void take('image')} /><Row before={<Round icon="note" />} title={t('Type it in')} onPress={() => setStep({})} /></List>
    {busy && <span className="k-muted">{t('One moment …')}</span>}
  </div>
  return <div className="b-form">
    {step.file && <>{step.file.mime?.startsWith('image/') ? <AppImage className="scan" asset={step.file} alt={step.file.name} /> : <File file={step.file} />}
      <Note action={<Button className="b-small" onPress={() => void tellKami(t('Read the bill {name} (file {file}) and enter it.', { name: step.file!.name, file: step.file!.file }))}>{t('Let Kami read it')}</Button>}>{t('Type in what stands on it, or let Kami do it.')}</Note></>}
    <BillForm start={{ kind: 'bill', ...(step.file && { file: step.file }) }} onSaved={onSaved} />
  </div>
}

export function BillForm({ start, onSaved }: { start: Receive; onSaved: (id: string) => void }) {
  const [bill, setBill] = useState<Receive>({ issued: today(), ...start }), { act, busy, error } = useAct(), usual = useBusiness()?.currency ?? 'EUR', currency = bill.currency || usual
  const set = (part: Partial<Receive>) => setBill(old => ({ ...old, ...part })), cents = (amount?: number) => amount === undefined ? undefined : { amount, currency }
  return <form className="b-form" onSubmit={event => { event.preventDefault(); void act(async () => onSaved((await run<{ id: string }>('paper.receive', { ...bill, currency, unsure: false })).id)) }}>
    {!bill.id && <Chips wrap label={t('Kind')} value={bill.kind} onChange={kind => set({ kind })} options={[{ id: 'bill', label: t('Bill') }, { id: 'receipt', label: t('Receipt, paid') }]} />}
    <Pick label={t('From whom')} collection="parties" value={bill.party} onChange={party => set({ party })} empty={bill.partyName || undefined} />
    <div className="b-two"><MoneyField label={t('Total')} value={cents(bill.gross)} currency={currency} onChange={value => set({ gross: value?.amount })} /><MoneyField label={t('Tax in it')} value={cents(bill.tax)} currency={currency} onChange={value => set({ tax: value?.amount })} /></div>
    <div className="b-two"><Field label={t('Date')} type="date" value={bill.issued ?? ''} onChange={issued => set({ issued })} />{bill.kind === 'bill' && <Field label={t('Due')} type="date" value={bill.due ?? ''} onChange={due => set({ due })} />}</div>
    <Field label={t('Its number')} value={bill.number ?? ''} onChange={number => set({ number })} />
    <Pick label={t('Category')} collection="categories" where={{ kind: 'cost' }} value={bill.category} onChange={category => set({ category })} />
    <Field label={t('Note')} multiline value={bill.note ?? ''} onChange={note => set({ note })} />
    <Wrong>{error}</Wrong>
    <Button type="submit" kind="main" disabled={busy || bill.gross === undefined || !bill.party && !bill.partyName}>{t('Save')}</Button>
  </form>
}
