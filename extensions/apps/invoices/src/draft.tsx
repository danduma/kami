import React, { useEffect, useRef, useState } from 'react'
import { app, type AppRecord } from '@kami/apps'
import { Button, Buttons, Field, Section, Select } from '@kami/apps/ui'
import { company, End, Facts, money, MoneyField, NumberField, Pick, PickSheet, Plain, run, t, useAct, useBusiness, useDefinition, useRecord, Wrong } from '@kami/apps/company'
import { Preview } from './preview'
import { kinds, type LineOf, type Paper } from './types'

const written = ['party', 'partyName', 'title', 'lines', 'due', 'delivered', 'deliveredTo', 'intro', 'footer', 'reference', 'discount', 'currency', 'language', 'note'] as const
type Written = { [P in typeof written[number]]?: Paper[P] }
const pickWritten = (paper: Paper): Written => Object.fromEntries(written.filter(key => paper[key] !== undefined).map(key => [key, key === 'lines' ? paper.lines!.map(({ net: _net, ...line }) => line) : paper[key]]))

/** A draft. It is saved by itself a moment after each change, and Kami adds it up. */
export function Draft({ id, record, onGone }: { id: string; record: AppRecord<Paper>; onGone: () => void }) {
  const paper = record.value, [draft, setDraft] = useState<Written>(() => pickWritten(paper)), [more, setMore] = useState(!!(paper.intro || paper.footer || paper.reference || paper.discount)), [preview, setPreview] = useState(false)
  const latest = useRef(draft), saved = useRef(JSON.stringify(draft)), going = useRef<Promise<unknown>>(Promise.resolve()), [problem, setProblem] = useState(''), { act, busy, error } = useAct()
  const business = useBusiness(), currency = draft.currency ?? paper.currency ?? business?.currency ?? 'EUR'
  latest.current = draft
  const save = () => going.current = going.current.catch(() => {}).then(async () => {
    const text = JSON.stringify(latest.current)
    if (text === saved.current) return
    const { lines, ...rest } = latest.current
    try {
      await run('paper.save', { id, kind: paper.kind, party: '', title: '', due: '', delivered: '', deliveredTo: '', intro: '', footer: '', reference: '', discount: 0, ...rest, lines: (lines ?? []).filter(line => line.text.trim() || line.item) })
      saved.current = text; setProblem('')
    } catch (failed) { setProblem((failed as Error).message); throw failed }
  })
  useEffect(() => { const timer = setTimeout(() => void save().catch(() => {}), 600); return () => clearTimeout(timer) }, [draft])
  // Leaving the page saves what was typed last.
  useEffect(() => () => { void save().catch(() => {}) }, [])
  // Kami may have changed it meanwhile, in a chat.
  useEffect(() => { if (JSON.stringify(latest.current) === saved.current) { const next = pickWritten(paper); if (JSON.stringify(next) !== saved.current) { saved.current = JSON.stringify(next); setDraft(next) } } }, [record.position])
  const set = (part: Written) => setDraft(old => ({ ...old, ...part }))
  const lines = draft.lines ?? [], setLine = (n: number, line: LineOf) => set({ lines: lines.map((old, at) => at === n ? line : old) })
  const buyer = useRecord<{ address?: { street?: string; city?: string } }>('parties', draft.party).value?.value
  const invoice = ['invoice', 'credit'].includes(paper.kind), ready = !!draft.party && lines.some(line => (line.text.trim() || line.item) && line.price)
  const issue = () => act(async () => {
    await save()
    if (!await app.ui.confirm({ title: t('Give it a number?'), text: t('After this it stays as it is. Something wrong is then taken back with a credit note.'), confirm: t('Give it a number') })) return
    await run('paper.issue', { id })
  })
  return <>
    <div className="b-head"><div><h1>{t(kinds[paper.kind])}</h1><span className="k-muted">{t('Draft')}</span></div><End amount={paper.gross} /></div>
    <div className="b-form">
      <Pick label={t('Customer')} collection="parties" value={draft.party} onChange={party => set({ party })} />
      {invoice && buyer && !buyer.address?.city && <Address party={draft.party!} />}
    </div>
    <Section title={t('What it is for')}>
      <div className="lines">{lines.map((line, n) => <LineForm key={n} line={line} net={paper.lines?.[n]?.net} currency={currency} usual={business?.smallBusiness ? 0 : business?.taxRate} onChange={next => setLine(n, next)} onRemove={() => set({ lines: lines.filter((_, at) => at !== n) })} />)}</div>
      <AddLine onAdd={line => set({ lines: [...lines, line] })} />
    </Section>
    <div className="b-two">
      {invoice && <Field label={t('Delivered on')} type="date" value={draft.delivered ?? ''} onChange={delivered => set({ delivered: delivered || undefined })} />}
      <Field label={paper.kind === 'quote' ? t('Valid until') : t('Due')} type="date" value={draft.due ?? ''} onChange={due => set({ due: due || undefined })} note={!draft.due && invoice && business?.paymentDays ? t('{days} days after the date, if empty', { days: business.paymentDays }) : undefined} />
    </div>
    {more ? <div className="b-form">
      <Field label={t('Title')} value={draft.title ?? ''} onChange={title => set({ title })} />
      <Field label={t('Their reference')} value={draft.reference ?? ''} onChange={reference => set({ reference })} />
      <Field label={t('Text above the lines')} multiline value={draft.intro ?? ''} onChange={intro => set({ intro })} />
      <Field label={t('Text below the lines')} multiline value={draft.footer ?? ''} onChange={footer => set({ footer })} />
      <div className="b-two"><NumberField label={t('Discount % on all')} value={draft.discount || undefined} onChange={discount => set({ discount })} />
        <Select label={t('Language')} value={draft.language ?? ''} onChange={language => set({ language: language || undefined })} options={languageNames()} placeholder={t('As usual')} /></div>
    </div> : <div><Plain onPress={() => setMore(true)}>{t('More fields')}</Plain></div>}
    {!!paper.lines?.length && <Facts rows={[[t('Total without tax'), money(paper.net)], ...(paper.taxes ?? []).map(tax => [t('Tax {rate} %', { rate: tax.rate }), money(tax.amount)] as [string, string]), [t('Total'), <strong>{money(paper.gross)}</strong>]]} />}
    <Wrong>{problem || error}</Wrong>
    <Buttons>
      <Button kind="main" disabled={busy || !ready} onPress={() => void issue()}>{t('Finish')}</Button>
      <Button disabled={busy || !lines.length} onPress={() => void act(async () => { await save(); setPreview(true) })}>{t('Look at it')}</Button>
      <Button kind="danger" disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Delete this draft?'), confirm: t('Delete'), danger: true })) { saved.current = JSON.stringify(latest.current); await run('paper.discard', { id }); onGone() } })}>{t('Delete')}</Button>
    </Buttons>
    <Preview id={id} open={preview} onClose={() => setPreview(false)} />
  </>
}
const languageNames = () => ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'zh-CN'].map(value => ({ value, label: new Intl.DisplayNames([value], { type: 'language' }).of(value) ?? value }))

/** An invoice needs the address of the customer. */
function Address({ party }: { party: string }) {
  const [value, setValue] = useState<Record<string, string>>({}), { act, busy, error } = useAct()
  const country = useBusiness()?.country
  const field = (name: string, label: string) => <Field label={t(label)} value={value[name] ?? ''} onChange={text => setValue({ ...value, [name]: text })} />
  return <div className="b-group"><strong>{t('An invoice needs the address')}</strong>{field('street', 'Street')}<div className="b-two">{field('postcode', 'Postcode')}{field('city', 'City')}</div>
    <Wrong>{error}</Wrong><div><Button className="b-small" disabled={busy || !value.city?.trim()} onPress={() => void act(() => company.collection('parties').patch(party, { address: { country, ...value } }))}>{t('Save')}</Button></div></div>
}

function LineForm({ line, net, currency, usual, onChange, onRemove }: { line: LineOf; net?: Paper['net']; currency: string; usual?: number; onChange: (line: LineOf) => void; onRemove: () => void }) {
  const [more, setMore] = useState(!!(line.discount || line.per || line.taxKind && line.taxKind !== 'standard')), set = (part: Partial<LineOf>) => onChange({ ...line, ...part }), taxKinds = useDefinition('items')?.fields.find(field => field.name === 'taxKind')?.choices ?? []
  return <div className="b-group">
    <Field label={t('Description')} value={line.text} onChange={text => set({ text })} />
    <div className="numbers"><NumberField label={t('Quantity')} value={line.quantity} placeholder="1" onChange={quantity => set({ quantity })} /><Field label={t('Unit')} value={line.unit ?? ''} onChange={unit => set({ unit: unit || undefined })} /><MoneyField label={t('Price')} currency={currency} value={line.price} onChange={price => set({ price })} /><NumberField label={t('Tax %')} value={line.tax ?? usual} onChange={tax => set({ tax })} /></div>
    {more && <div className="numbers"><NumberField label={t('Discount %')} value={line.discount || undefined} onChange={discount => set({ discount })} /><NumberField label={t('The price is for so many')} value={line.per || undefined} onChange={per => set({ per })} />
      <Select label={t('Tax kind')} value={line.taxKind ?? 'standard'} onChange={taxKind => set({ taxKind })} options={taxKinds.map(kind => ({ value: kind.id, label: t(kind.title ?? kind.id) }))} /></div>}
    <div className="b-line"><span>{!more && <Plain onPress={() => setMore(true)}>{t('More fields')}</Plain>} <Plain onPress={onRemove}>{t('Remove')}</Plain></span><strong>{net ? money(net) : ''}</strong></div>
  </div>
}
function AddLine({ onAdd }: { onAdd: (line: LineOf) => void }) {
  const [open, setOpen] = useState(false)
  return <Buttons><Button onPress={() => onAdd({ text: '' })}>+ {t('Line')}</Button><Button onPress={() => setOpen(true)}>+ {t('From my products')}</Button>
    <PickSheet open={open} title={t('Products and services')} collection="items" create={false} onClose={() => setOpen(false)} onPick={async id => {
      setOpen(false)
      const item = id && (await company.collection<{ name: string; unit?: string; price?: Paper['net']; tax?: number; taxKind?: string }>('items').list({ where: { id }, limit: 1 }))[0]?.value
      if (item) onAdd({ item: id, text: item.name, quantity: 1, unit: item.unit, price: item.price, tax: item.tax, taxKind: item.taxKind })
    }} /></Buttons>
}
