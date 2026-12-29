import React from 'react'
import { app, AppFile, AppImage, type Amount, type AppRecord, type RecordValue, type SharedDefinition, type SharedField, type SharedFile } from '../index.jsx'
import { Button, Empty, Field, List, Row, Select, Sheet, Toggle } from '../ui/index.jsx'
import { choiceTitle, company, titleOf, useAct, useCurrency, useDefinition, useNames, useRecord, useRecords, useSettled } from './data.ts'
import { day, money, number, problem, readMoney, time, writeMoney } from './format.ts'
import { Chips, Facts, Plain, Round, Search, Wrong } from './parts.tsx'
import { language, t } from './words.ts'
import type { ReactNode } from 'react'
const { useEffect, useMemo, useRef, useState } = React

type Change<T> = (value: T | undefined) => void
const long = new Set(['note', 'about', 'text', 'message', 'footer', 'intro', 'learned', 'draft', 'how', 'what', 'cause', 'outcome', 'does'])

/** A number as it is typed. It is told to the app only when it is one. */
export function NumberField({ label, note, value, onChange, ...props }: { label: ReactNode; note?: ReactNode; value?: number; onChange: Change<number>; placeholder?: string; disabled?: boolean }) {
  const [text, setText] = useState(''), typed = useRef<number | undefined>(undefined)
  useEffect(() => { if (value !== typed.current) { typed.current = value; setText(value == null ? '' : number(value, 6).replace(/[^\d.,-]/g, '')) } }, [value])
  return <Field {...props} label={label} note={note} inputMode="decimal" value={text} onChange={next => {
    setText(next)
    const found = next.trim() ? Number(next.replace(/\s/g, '').replace(',', '.')) : undefined
    if (found === undefined || Number.isFinite(found)) { typed.current = found; onChange(found) }
  }} />
}
/** An amount of money, in whole cents. */
export function MoneyField({ label, note, value, onChange, currency, disabled }: { label: ReactNode; note?: ReactNode; value?: Amount | null; onChange: Change<Amount>; currency?: string; disabled?: boolean }) {
  const usual = useCurrency(), unit = value?.currency ?? currency ?? usual
  const [text, setText] = useState(''), typed = useRef<number | undefined>(undefined)
  useEffect(() => { if (value?.amount !== typed.current) { typed.current = value?.amount; setText(value ? writeMoney(value) : '') } }, [value?.amount])
  return <label className="b-field"><span>{label}</span><span className="b-money"><input inputMode="decimal" value={text} disabled={disabled} onChange={event => {
    setText(event.target.value)
    const amount = readMoney(event.target.value, unit)
    typed.current = amount
    onChange(amount === undefined ? undefined : { amount, currency: unit })
  }} onBlur={() => { if (value) setText(writeMoney(value)) }} /><span>{unit}</span></span>{note && <small className="k-muted">{note}</small>}</label>
}

/** Finds a record of another collection, or makes one. */
export function Pick({ label, collection, value, onChange, create = true, where, empty }: { label: ReactNode; collection: string; value?: string; onChange: Change<string>; create?: boolean; where?: Record<string, unknown>; empty?: string }) {
  const [open, setOpen] = useState(false), name = useNames(collection, [value])
  return <div className="b-field"><span>{label}</span>
    <button type="button" className="b-pick" onClick={() => setOpen(true)}><span data-empty={!value || undefined}>{value ? name(value) || '…' : empty ?? t('Choose')}</span><span aria-hidden="true">›</span></button>
    <PickSheet open={open} title={label} collection={collection} where={where} create={create} chosen={value} onClose={() => setOpen(false)} onPick={id => { setOpen(false); onChange(id) }} />
  </div>
}
const makeable = ['parties', 'items', 'categories']
export function PickSheet({ open, title, collection, where, create, chosen, onClose, onPick }: { open: boolean; title: ReactNode; collection: string; where?: Record<string, unknown>; create?: boolean; chosen?: string; onClose: () => void; onPick: Change<string> }) {
  const [text, setText] = useState(''), { act, error, busy } = useAct()
  return <Sheet open={open} title={title} closeLabel={t('Close')} onClose={onClose}><div className="b-form">
    <Search value={text} onChange={setText} label={t('Search')} />
    <Wrong>{error}</Wrong>
    <Found text={text} collection={collection} where={where} onPick={onPick} />
    {create && makeable.includes(collection) && text.trim() && <Button disabled={busy} onPress={() => void act(async () => onPick((await company.collection(collection).put({ name: text.trim(), ...(collection === 'categories' && { kind: 'cost' }) })).id))}>{t('Add “{name}”', { name: text.trim() })}</Button>}
    {chosen && <Plain onPress={() => onPick(undefined)}>{t('Leave empty')}</Plain>}
  </div></Sheet>
}
function Found({ text, collection, where, onPick }: { text: string; collection: string; where?: Record<string, unknown>; onPick: Change<string> }) {
  const q = useSettled(text), order: Record<string, string> = { papers: '-issued', movements: '-day', cases: '-receivedAt' }
  const live = useRecords(collection, { q, where: { ...(['parties', 'items', 'categories', 'accounts'].includes(collection) && { archived: { ne: true } }), ...where }, limit: 40, orderBy: q.trim() ? undefined : order[collection] ?? '-updatedAt' })
  if (live.error && !live.value) return <Wrong>{problem(live.error)}</Wrong>
  if (!live.value?.records.length) return live.value ? <Empty title={q ? t('Nothing found') : t('Nothing here yet')} /> : null
  return <List>{live.value.records.map(record => <Row key={record.id} title={titleOf(record.value)} note={noteOf(collection, record.value)} before={collection === 'parties' ? <Round name={titleOf(record.value)} /> : undefined} onPress={() => onPick(record.id)} />)}</List>
}
export function noteOf(collection: string, value: RecordValue) {
  const one = value as { email?: string[]; address?: { city?: string }; price?: Amount; partyName?: string; gross?: Amount; amount?: Amount; day?: string; kind?: string }
  if (collection === 'parties') return [one.email?.[0], one.address?.city].filter(Boolean).join(' · ')
  if (collection === 'items') return one.price && money(one.price)
  if (collection === 'papers') return [one.partyName, one.gross && money(one.gross)].filter(Boolean).join(' · ')
  if (collection === 'movements') return [one.day && day(one.day), one.amount && money(one.amount)].filter(Boolean).join(' · ')
  return undefined
}

/** Takes a photo or a file of the owner into the business, where it stays without this app. */
export async function takeFile(kind: 'image' | 'file' = 'file') {
  const asset = await app.assets.pick({ kind })
  return asset ? company.keep(asset) : undefined
}
export const File = ({ file, label }: { file: SharedFile; label?: string }) => <AppFile asset={file}>{label ?? file.name}</AppFile>
function FileField({ label, value, onChange, image }: { label: ReactNode; value?: SharedFile; onChange: Change<SharedFile>; image?: boolean }) {
  const { act, busy, error } = useAct()
  return <div className="b-field"><span>{label}</span>
    {value && (value.mime?.startsWith('image/') ? <AppImage asset={value} alt={value.name} style={{ maxWidth: 200, maxHeight: 140, borderRadius: 10, objectFit: 'contain', alignSelf: 'flex-start' }} /> : <File file={value} />)}
    <div className="k-buttons"><Button className="b-small" disabled={busy} onPress={() => void act(async () => { const file = await takeFile(image ? 'image' : 'file'); if (file) onChange(file) })}>{value ? t('Take another') : t('Add a file')}</Button>{value && <Plain onPress={() => onChange(undefined)}>{t('Remove')}</Plain>}</div><Wrong>{error}</Wrong></div>
}
function Files({ label, value = [], onChange }: { label: ReactNode; value?: SharedFile[]; onChange: Change<SharedFile[]> }) {
  const { act, busy, error } = useAct()
  return <div className="b-field"><span>{label}</span>{value.map((file, n) => <div key={file.file + n} className="b-line"><File file={file} /><Plain onPress={() => onChange(value.filter((_, at) => at !== n))}>{t('Remove')}</Plain></div>)}
    <div className="k-buttons"><Button className="b-small" disabled={busy} onPress={() => void act(async () => { const file = await takeFile(); if (file) onChange([...value, file]) })}>{t('Add a file')}</Button></div><Wrong>{error}</Wrong></div>
}
/** Several texts, such as mail addresses: always one empty field at the end. */
function Texts({ label, value = [], onChange, type }: { label: ReactNode; value?: string[]; onChange: Change<string[]>; type?: string }) {
  const [rows, setRows] = useState([...value, '']), told = useRef(value.join('\n'))
  useEffect(() => { if (value.join('\n') !== told.current) { told.current = value.join('\n'); setRows([...value, '']) } }, [value.join('\n')])
  return <div className="b-field"><span>{label}</span>{rows.map((text, n) => <div key={n} className="k-field"><input type={type} value={text} aria-label={typeof label === 'string' ? label : undefined} onChange={event => {
    const next = rows.map((old, at) => at === n ? event.target.value : old)
    while (next.length > 1 && !next[next.length - 1] && !next[next.length - 2]) next.pop()
    if (next[next.length - 1]) next.push('')
    setRows(next)
    const filled = next.map(one => one.trim()).filter(Boolean)
    told.current = filled.join('\n'); onChange(filled.length ? filled : undefined)
  }} /></div>)}</div>
}

const local = (iso?: string) => { if (!iso) return ''; const at = new Date(iso); return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }

/** One field of a record, drawn as its definition says. */
export function FieldInput({ field, value, onChange }: { field: SharedField; value: unknown; onChange: Change<unknown> }) {
  const label = t(field.title ?? field.name), note = field.about ? t(field.about) : undefined
  if (field.kind === 'group') {
    if (!field.fields?.length) return null
    if (!field.many) return <div className="b-group"><strong>{label}</strong><Fields fields={field.fields} value={(value ?? {}) as RecordValue} onChange={next => onChange(Object.values(next).some(one => one !== undefined && one !== '') ? next : undefined)} /></div>
    const rows = (value ?? []) as RecordValue[]
    return <div className="b-form">{rows.map((row, n) => <div key={n} className="b-group"><div className="b-line"><strong>{label}</strong><Plain onPress={() => onChange(rows.filter((_, at) => at !== n))}>{t('Remove')}</Plain></div><Fields fields={field.fields!} value={row} onChange={next => onChange(rows.map((old, at) => at === n ? next : old))} /></div>)}
      <div><Plain onPress={() => onChange([...rows, {}])}>+ {label}</Plain></div></div>
  }
  if (field.kind === 'choice') {
    const options = (field.choices ?? []).map(one => ({ id: one.id, label: t(one.title ?? one.id) }))
    if (field.many) { const list = (value ?? []) as string[]; return <div className="b-field"><span>{label}</span><Chips wrap label={label} options={options} value={list} onChange={id => { const next = list.includes(id) ? list.filter(one => one !== id) : [...list, id]; onChange(next.length ? next : undefined) }} /></div> }
    return <Select label={label} note={note} value={(value as string) ?? ''} onChange={next => onChange(next || undefined)} options={[...(field.needed ? [] : [{ value: '', label: '–' }]), ...options.map(one => ({ value: one.id, label: one.label }))]} />
  }
  if (field.kind === 'link' && field.to) {
    if (!field.many) return <Pick label={label} collection={field.to} value={value as string} onChange={onChange} />
    return <Links label={label} collection={field.to} value={value as string[]} onChange={onChange as Change<string[]>} />
  }
  if (field.kind === 'file') return field.many ? <Files label={label} value={value as SharedFile[]} onChange={onChange as Change<SharedFile[]>} /> : <FileField label={label} value={value as SharedFile} onChange={onChange as Change<SharedFile>} image={['photo', 'logo'].includes(field.name)} />
  if (field.kind === 'amount') return <MoneyField label={label} note={note} value={value as Amount} onChange={onChange} />
  if (field.kind === 'number') return <NumberField label={label} note={note} value={value as number} onChange={onChange} />
  if (field.kind === 'yesno') return <Toggle label={label} note={note} checked={value === true} onChange={next => onChange(next || undefined)} />
  if (field.kind === 'date') return <Field label={label} note={note} type="date" value={(value as string) ?? ''} onChange={next => onChange(next || undefined)} />
  if (field.kind === 'time') return <Field label={label} note={note} type="datetime-local" value={local(value as string)} onChange={next => onChange(next ? new Date(next).toISOString() : undefined)} />
  const type = field.name === 'email' ? 'email' : field.name === 'phone' ? 'tel' : field.name === 'website' || field.name === 'link' ? 'url' : undefined
  if (field.many) return <Texts label={label} type={type} value={value as string[]} onChange={onChange as Change<string[]>} />
  return <Field label={label} note={note} type={type} multiline={long.has(field.name)} value={(value as string) ?? ''} onChange={next => onChange(next || undefined)} />
}
function Links({ label, collection, value = [], onChange }: { label: ReactNode; collection: string; value?: string[]; onChange: Change<string[]> }) {
  const [open, setOpen] = useState(false), name = useNames(collection, value)
  return <div className="b-field"><span>{label}</span>{value.map(id => <div key={id} className="b-line"><span>{name(id) || '…'}</span><Plain onPress={() => onChange(value.filter(one => one !== id))}>{t('Remove')}</Plain></div>)}
    <div><Plain onPress={() => setOpen(true)}>+ {t('Add')}</Plain></div>
    <PickSheet open={open} title={label} collection={collection} create onClose={() => setOpen(false)} onPick={id => { setOpen(false); if (id && !value.includes(id)) onChange([...value, id]) }} /></div>
}

/** The fields that somebody may write in. Those that only commands write are left out. */
export const writable = (definition: SharedDefinition) => definition.commands?.includes('*') ? [] : definition.fields.filter(field => !field.hidden && !definition.commands?.includes(field.name))
const short = (field: SharedField) => !field.many && ['number', 'amount', 'date', 'choice'].includes(field.kind) || ['postcode', 'city', 'region', 'country', 'taxId', 'companyNumber', 'language', 'currency'].includes(field.name)

export function Fields({ fields, value, onChange }: { fields: SharedField[]; value: RecordValue; onChange: (value: RecordValue) => void }) {
  // Short ones stand beside each other.
  const rows: SharedField[][] = []
  // `net` in a line is added up by Kami.
  for (const field of fields.filter(one => !one.hidden && one.name !== 'net')) { const last = rows[rows.length - 1]; if (short(field) && last?.length === 1 && short(last[0])) last.push(field); else rows.push([field]) }
  const draw = (field: SharedField) => <FieldInput key={field.name} field={field} value={value[field.name] ?? undefined} onChange={next => onChange({ ...value, [field.name]: next })} />
  return <div className="b-form">{rows.map(row => row.length === 1 ? draw(row[0]) : <div key={row[0].name} className="b-two">{row.map(draw)}</div>)}</div>
}

const filled = (value: unknown) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length)

/** Writes a new record or changes one. It draws every field of the definition, so those of the owner are there too. */
export function RecordSheet({ collection, id, start, title, open, onClose, onSaved, first = [], hide = [] }: {
  collection: string; id?: string; start?: RecordValue; title?: ReactNode; open: boolean; onClose: () => void; onSaved?: (record: AppRecord) => void
  /** Fields that come first, and those that this form leaves out. */
  first?: string[]; hide?: string[]
}) {
  return <Sheet open={open} title={title ?? t(id ? 'Change' : 'New')} closeLabel={t('Cancel')} onClose={onClose}>{(!id || open) && <RecordForm collection={collection} id={id} start={start} first={first} hide={hide} onSaved={record => { onClose(); onSaved?.(record) }} />}</Sheet>
}
export function RecordForm({ collection, id, as, start, first = [], hide = [], onSaved }: { collection: string; id?: string; /** The id of a new one, when it is known. */ as?: string; start?: RecordValue; first?: string[]; hide?: string[]; onSaved: (record: AppRecord) => void }) {
  const definition = useDefinition(collection), live = useRecord(collection, id), { act, busy, error } = useAct()
  const [draft, setDraft] = useState<RecordValue>(start ?? {}), [more, setMore] = useState(false), before = useRef<RecordValue | undefined>(id ? undefined : {})
  useEffect(() => { if (id && live.value && !before.current) { before.current = live.value.value; setDraft({ ...live.value.value, ...start }) } }, [id, live.value])
  const fields = useMemo(() => {
    const all = definition ? writable(definition).filter(field => !hide.includes(field.name)) : []
    return all.sort((a, b) => (first.indexOf(a.name) + 1 || 99) - (first.indexOf(b.name) + 1 || 99))
  }, [definition, hide.join(), first.join()])
  if (!definition || !before.current) return live.error ? <Wrong>{problem(live.error)}</Wrong> : null
  const late = (field: SharedField) => field.place === 'more' && !field.own && !filled(before.current?.[field.name]) && !first.includes(field.name)
  const missing = fields.find(field => field.needed && !filled(draft[field.name]))
  const save = () => act(async () => {
    const changed: RecordValue = {}
    for (const name of Object.keys(draft)) if (JSON.stringify(draft[name]) !== JSON.stringify(before.current?.[name])) changed[name] = draft[name] ?? null
    onSaved(id && !Object.keys(changed).length ? live.value! : id ? await company.collection(collection).patch(id, changed) : await company.collection(collection).put(Object.fromEntries(Object.entries(draft).filter(([, value]) => filled(value))), as))
  })
  return <form className="b-form" onSubmit={event => { event.preventDefault(); if (!missing) void save() }}>
    <Fields fields={fields.filter(field => more || !late(field))} value={draft} onChange={setDraft} />
    {!more && fields.some(late) && <div><Plain onPress={() => setMore(true)}>{t('More fields')}</Plain></div>}
    <Wrong>{error}</Wrong>
    <Button type="submit" kind="main" disabled={busy || !!missing}>{t('Save')}</Button>
  </form>
}

/** What a field says, in words. */
export function Shown({ field, value }: { field: SharedField; value: unknown }): ReactNode {
  const link = useNames(field.to ?? 'parties', field.kind === 'link' ? field.many ? value as string[] : [value as string] : [])
  if (field.many && field.kind !== 'group' && field.kind !== 'file') return (value as unknown[]).map(one => field.kind === 'link' ? link(one as string) : field.kind === 'choice' ? choiceTitle(field, one) : String(one)).join(field.name === 'email' || field.name === 'phone' ? '\n' : ', ')
  switch (field.kind) {
    case 'amount': return money(value as Amount)
    case 'number': return number(value as number)
    case 'date': return day(value as string, 'long')
    case 'time': return time(value as string)
    case 'yesno': return value ? t('Yes') : t('No')
    case 'choice': return choiceTitle(field, value)
    case 'link': return link(value as string) || '…'
    case 'file': return <>{(field.many ? value as SharedFile[] : [value as SharedFile]).map(file => <div key={file.file}><File file={file} /></div>)}</>
    case 'group': return (field.many ? value as RecordValue[] : [value as RecordValue]).map(row => field.name === 'address' || field.name === 'addresses' ? address(row) : (field.fields ?? []).filter(one => filled(row[one.name]) && !['group', 'file', 'link'].includes(one.kind)).map(one => one.kind === 'amount' ? money(row[one.name] as Amount) : String(row[one.name])).join(' · ')).join('\n')
    default: return String(value)
  }
}
const countryName = (code: unknown) => { try { return typeof code === 'string' && /^[A-Z]{2}$/i.test(code) ? new Intl.DisplayNames([language()], { type: 'region' }).of(code.toUpperCase()) : code } catch { return code } }
export const address = (value?: RecordValue) => !value ? '' : [value.label, value.street, value.more, [value.postcode, value.city].filter(Boolean).join(' '), value.region, countryName(value.country)].filter(Boolean).join('\n')

/** All that is filled in, except what the app shows itself. The owner's own fields appear here by themselves. */
export function RecordFacts({ collection, value, hide = [] }: { collection: string; value: RecordValue; hide?: string[] }) {
  const definition = useDefinition(collection)
  if (!definition) return null
  const rows = definition.fields.filter(field => !field.hidden && !hide.includes(field.name) && filled(value[field.name]) && !(field.kind === 'yesno' && !value[field.name]))
  return rows.length ? <Facts rows={rows.map(field => [t(field.title ?? field.name), <Shown field={field} value={value[field.name]} />])} /> : null
}
