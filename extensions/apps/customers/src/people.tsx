import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, Field, List, Row, Section, Sheet } from '@kami/apps/ui'
import { Chips, choices, company, day, Elsewhere, End, foreign, Line, Note, noteOf, Pill, Plain, RecordFacts, RecordSheet, Round, run, Search, t, time, useAct, useDefinition, useLive, useNames, useRecord, useRecords, useSettled, Wait, Wrong, type Tone } from '@kami/apps/company'
import { DealRow } from './deals'
import type { Case, Deal, Paper, Party, Touch } from './types'

type Twins = { twins: { keep: { id: string; name: string }; join: { id: string; name: string }; because: string }[] }

export function People({ open, chosen, onNew }: { open: (id: string) => void; chosen?: string; onNew: () => void }) {
  const [text, setText] = useState(''), [role, setRole] = useState(''), [limit, setLimit] = useState(60), q = useSettled(text)
  const definition = useDefinition('parties'), roles = choices(definition, 'roles')
  const live = useRecords<Party>('parties', { q, where: { archived: { ne: true }, ...(role && { roles: { has: role } }) }, orderBy: q.trim() ? undefined : 'name', limit })
  const firm = useNames('parties', live.value?.records.map(record => record.value.firm) ?? [])
  return <>
    <Elsewhere area="customers" />
    <div className="b-top"><Search value={text} onChange={value => { setText(value); setLimit(60) }} label={t('Search')} />
    <Chips label={t('Roles')} value={role} onChange={setRole} options={[{ id: '', label: t('All') }, ...roles.map(one => ({ id: one.id, label: t(one.title ?? one.id) }))]} /></div>
    {!q && !role && <Doubles />}
    <Wait live={live}>{({ records, total }) => !records.length
      ? q || role ? <Empty title={t('Nothing found')} /> : <Empty title={t('No customers yet')} action={<Button kind="main" onPress={onNew}>{t('Add somebody')}</Button>}>{t('Or tell Kami: “Take my customers from the mail” or “Here is a list”.')}</Empty>
      : <><List>{records.map(({ id, value }) => <Row key={id} before={<Round name={value.name} icon={value.kind === 'firm' ? 'firm' : undefined} />} title={value.name} note={[firm(value.firm), noteOf('parties', value)].filter(Boolean).join(' · ')} onPress={() => open(id)} className={id === chosen ? 'chosen' : undefined} />)}</List>
        {total > records.length && <Buttons><Button onPress={() => setLimit(limit + 100)}>{t('Show more ({count} in all)', { count: total })}</Button></Buttons>}</>}</Wait>
  </>
}

/** Offers to join what is probably the same customer. */
function Doubles() {
  const { value } = useLive(() => company.run<Twins>('party.twins', {}), ['twins']), { act, busy, error } = useAct(), [apart, setApart] = useState<string[]>()
  // What the owner said stays with this App.
  useEffect(() => app.records.collection('apart').watch({}, rows => setApart(rows.map(row => row.id)), () => setApart([])), [])
  const key = (one: Twins['twins'][number]) => (one.keep.id + '_' + one.join.id).slice(0, 100), pair = apart && value?.twins.find(one => !apart.includes(key(one)))
  if (!pair) return null
  return <><Note action={<Buttons>
    <Button className="b-small" disabled={busy} onPress={() => void act(() => run('party.join', { keep: pair.keep.id, join: pair.join.id }))}>{t('Join them')}</Button>
    <Plain onPress={() => void act(() => app.records.collection('apart').put({}, key(pair)))}>{t('Not the same')}</Plain></Buttons>}>{t('{one} and {two} look like the same customer.', { one: pair.keep.name, two: pair.join.name })}</Note><Wrong>{error}</Wrong></>
}

const paperName: Record<string, string> = { quote: 'Quote', order: 'Order', invoice: 'Invoice', credit: 'Credit note', bill: 'Bill', receipt: 'Receipt', contract: 'Contract' }
const paperState: Record<string, [string, Tone]> = { draft: ['Draft', 'plain'], open: ['Open', 'warn'], part: ['Partly paid', 'warn'], paid: ['Paid', 'good'], accepted: ['Accepted', 'good'], declined: ['Declined', 'plain'], done: ['Done', 'good'], cancelled: ['Cancelled', 'plain'] }

export function PartyPage({ id, openDeal, openParty, onDeal }: { id: string; openDeal: (id: string) => void; openParty: (id: string) => void; onDeal: (party: string) => void }) {
  const live = useRecord<Party>('parties', id), [editing, setEditing] = useState(false), [noting, setNoting] = useState(false), { act, error } = useAct(), [all, setAll] = useState(false)
  const deals = useRecords<Deal>('deals', { where: { party: id }, orderBy: '-updatedAt', limit: 20 }).value?.records ?? []
  const papers = useRecords<Paper>('papers', { where: { party: id, archived: { ne: true } }, orderBy: '-issued', limit: 12 }).value?.records ?? []
  const cases = useRecords<Case>('cases', { where: { party: id, state: { ne: 'solved' } }, limit: 10 }).value?.records ?? []
  const people = useRecords<Party>('parties', { where: { firm: id, archived: { ne: true } }, limit: 30 }).value?.records ?? []
  const touches = useRecords<Touch>('touches', { where: { party: id }, orderBy: '-at', limit: all ? 200 : 12 }).value
  const names = useNames('parties', [live.value?.value.firm, live.value?.value.joinedInto]), roles = choices(useDefinition('parties'), 'roles')
  return <Wait live={live}>{record => {
    if (!record) return <Empty title={t('This customer is not there any more')} />
    const who = record.value, other = foreign(record)
    return <>
      <div className="b-head"><Round large name={who.name} icon={who.kind === 'firm' ? 'firm' : undefined} /><div><h1>{who.name}</h1>
        <span className="k-muted">{[who.jobTitle, who.address?.city].filter(Boolean).join(' · ')}{who.firm && <> <button type="button" className="b-link" onClick={() => openParty(who.firm!)}>{names(who.firm)}</button></>}</span></div></div>
      {!!who.roles?.length && <div className="pills">{who.roles.map(role => <Pill key={role} tone="accent">{t(roles.find(one => one.id === role)?.title ?? role)}</Pill>)}</div>}
      {who.joinedInto && <Note action={<Button className="b-small" onPress={() => void act(() => run('party.split', { id }))}>{t('Separate again')}</Button>}>{t('Joined with {name}.', { name: names(who.joinedInto) })}</Note>}
      {other && <Note tone="accent" action={other.link ? <Button className="b-small" onPress={() => void app.ui.open(other.link!)}>{t('Open')}</Button> : undefined}>{t('This record lives in another program.')}</Note>}
      <Buttons><Button kind="main" onPress={() => setNoting(true)}>{t('Add a note')}</Button><Button onPress={() => onDeal(id)}>{t('New deal')}</Button>{!other && <Button onPress={() => setEditing(true)}>{t('Change')}</Button>}</Buttons>
      <Wrong>{error}</Wrong>
      {who.note && <Note>{who.note}</Note>}
      <RecordFacts collection="parties" value={who} hide={['name', 'kind', 'roles', 'firm', 'jobTitle', 'note', 'archived']} />
      {!!cases.length && <Section title={t('Open questions')}><List>{cases.map(one => <Row key={one.id} title={one.value.title} note={time(one.value.receivedAt)} before={<Round icon="question" />} />)}</List></Section>}
      {!!deals.length && <Section title={t('Deals')}><List>{deals.map(one => <DealRow key={one.id} record={one} name="" stage onPress={() => openDeal(one.id)} />)}</List></Section>}
      {!!papers.length && <Section title={t('Papers')}><List>{papers.map(({ id: paper, value }) => { const [text, tone] = value.state === 'open' && ['quote', 'order'].includes(value.kind) ? ['Open', 'plain' as Tone] : paperState[value.state ?? 'draft'] ?? ['', 'plain' as Tone]; return <Row key={paper} title={[t(paperName[value.kind] ?? value.kind), value.number].filter(Boolean).join(' ')} note={value.issued ? day(value.issued) : value.title} after={<End amount={value.gross}>{text && <Pill tone={tone}>{t(text)}</Pill>}</End>} /> })}</List></Section>}
      {!!people.length && <Section title={t('People there')}><List>{people.map(one => <Row key={one.id} title={one.value.name} note={[one.value.jobTitle, one.value.email?.[0]].filter(Boolean).join(' · ')} before={<Round name={one.value.name} />} onPress={() => openParty(one.id)} />)}</List></Section>}
      <Section><Line title={t('History')}><Plain onPress={() => setNoting(true)}>+ {t('Note')}</Plain></Line>
        {touches?.records.length ? <ol className="b-time">{touches.records.map(({ id: touch, value }) => <li key={touch}><span className="k-muted">{time(value.at)}{value.direction && ' · ' + t(value.direction === 'in' ? 'From them' : 'To them')}</span><p>{value.title}</p>{value.text && <p className={value.title ? 'k-muted' : undefined}>{value.text}</p>}</li>)}</ol> : <span className="k-muted">{t('Calls, mails and orders will stand here.')}</span>}
        {touches && touches.total > touches.records.length && <div><Plain onPress={() => setAll(true)}>{t('Show all')}</Plain></div>}</Section>
      {!who.joinedInto && !other && <Buttons><Button kind={who.archived ? undefined : 'danger'} onPress={() => void act(async () => { if (who.archived || await app.ui.confirm({ title: t('Put {name} away?', { name: who.name }), text: t('The papers and the history stay. You can take it back.'), confirm: t('Put away') })) await company.collection('parties').patch(id, { archived: who.archived ? null : true }) })}>{who.archived ? t('Take back') : t('Put away')}</Button></Buttons>}
      <RecordSheet collection="parties" id={id} open={editing} title={t('Change')} onClose={() => setEditing(false)} hide={['archived']} />
      <NoteSheet open={noting} party={id} onClose={() => setNoting(false)} />
    </>
  }}</Wait>
}

export function NoteSheet({ open, party, onClose }: { open: boolean; party: string; onClose: () => void }) {
  return <Sheet open={open} title={t('What happened?')} closeLabel={t('Cancel')} onClose={onClose}><NoteForm party={party} onSaved={onClose} /></Sheet>
}
function NoteForm({ party, onSaved }: { party: string; onSaved: () => void }) {
  const [kind, setKind] = useState('note'), [text, setText] = useState(''), { act, busy, error } = useAct()
  const kinds = [['note', 'Note'], ['call', 'Call'], ['meeting', 'Meeting'], ['visit', 'Visit'], ['mail', 'Mail']]
  return <div className="b-form">
    <Chips wrap label={t('Kind')} value={kind} onChange={setKind} options={kinds.map(([id, label]) => ({ id, label: t(label) }))} />
    <Field label={t('Note')} multiline value={text} onChange={setText} />
    <Wrong>{error}</Wrong>
    <Button kind="main" disabled={busy || !text.trim()} onPress={() => void act(async () => { const [first, ...rest] = text.trim().split('\n'); await company.collection('touches').put({ kind, at: new Date().toISOString(), party, title: first, ...(rest.join('\n').trim() && { text: rest.join('\n').trim() }) }); onSaved() })}>{t('Save')}</Button>
  </div>
}
