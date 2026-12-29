import React, { useState } from 'react'
import { BarChart, Button, Empty, List, Row, Section, Stat, Stats } from '@kami/apps/ui'
import { addDays, Chips, choices, day, End, money, Pill, Plain, Round, Search, t, today, useCurrency, useDefinition, useNames, useRecords, useSettled, Wait } from '@kami/apps/company'
import { icons, stateOf, type Case } from './types'

/** What needs an answer first, then what they are to answer. */
export function OpenCases({ open, chosen, onNew }: { open: (id: string) => void; chosen?: string; onNew: () => void }) {
  const live = useRecords<Case>('cases', { where: { state: { in: ['new', 'working', 'waiting'] } }, orderBy: '-receivedAt', limit: 300 }), all = live.value?.records ?? [], names = useNames('parties', all.map(one => one.value.party))
  const rank = (one: Case) => [one.due ?? '9', { high: 0, normal: 1, low: 2 }[one.urgency ?? 'normal'] ?? 1].join()
  const sorted = [...all].sort((a, b) => rank(a.value) < rank(b.value) ? -1 : 1), ours = sorted.filter(one => one.value.state !== 'waiting'), theirs = sorted.filter(one => one.value.state === 'waiting')
  const list = (records: typeof all) => <List>{records.map(one => <CaseRow key={one.id} value={one.value} name={names(one.value.party)} chosen={one.id === chosen} onPress={() => open(one.id)} />)}</List>
  return <Wait live={live}>{() => !all.length ? <Empty title={t('Nobody is waiting for an answer')} action={<Button onPress={onNew}>{t('Write one down')}</Button>}>{t('When customers write to your mail or chats, Kami makes a case of it and drafts the answer.')}</Empty> : <>
    {ours.length > 0 ? <Section title={t('You are to answer')}>{list(ours)}</Section> : <span className="k-muted">{t('Everybody has an answer.')}</span>}
    {theirs.length > 0 && <Section title={t('Waiting for them')}>{list(theirs)}</Section>}
  </>}</Wait>
}
export function CaseRow({ value, name, chosen, onPress }: { value: Case; name?: string; chosen?: boolean; onPress?: () => void }) {
  const [text, tone] = stateOf(value)
  return <Row className={chosen ? 'chosen' : undefined} before={<Round icon={icons[value.kind ?? 'other'] ?? 'chat'} />} title={value.title} note={[name || value.sender, value.receivedAt && day(value.receivedAt)].filter(Boolean).join(' · ')} after={<End>{value.state !== 'waiting' && <Pill tone={tone}>{text}</Pill>}{value.draft && value.state !== 'solved' && <small className="k-muted">{t('Draft ready')}</small>}</End>} onPress={onPress} />
}
export function Solved({ open, chosen }: { open: (id: string) => void; chosen?: string }) {
  const [text, setText] = useState(''), q = useSettled(text), [kind, setKind] = useState(''), [limit, setLimit] = useState(60), kinds = choices(useDefinition('cases'), 'kind')
  const live = useRecords<Case>('cases', { q, where: { state: 'solved', ...(kind && { kind }) }, orderBy: q.trim() ? undefined : '-solvedAt', limit }), names = useNames('parties', live.value?.records.map(one => one.value.party) ?? [])
  return <>
    <div className="b-top"><Search value={text} onChange={setText} label={t('Search')} /><Chips label={t('Kind')} value={kind} onChange={setKind} options={[{ id: '', label: t('All') }, ...kinds.map(one => ({ id: one.id, label: t(one.title ?? one.id) }))]} /></div>
    <Wait live={live}>{({ records, total }) => records.length ? <><List>{records.map(({ id, value }) => <Row key={id} className={id === chosen ? 'chosen' : undefined} title={value.title} note={[names(value.party) || value.sender, value.solvedAt && day(value.solvedAt), value.outcome].filter(Boolean).join(' · ')} after={<End amount={value.cost} />} onPress={() => open(id)} />)}</List>{total > records.length && <div><Plain onPress={() => setLimit(Math.min(500, limit * 2))}>{t('Show more')}</Plain></div>}</> : <Empty title={q.trim() ? t('Nothing found') : t('Nothing solved yet')} />}</Wait>
  </>
}

/** What goes wrong again and again, and what it cost in a year. */
export function Causes({ open }: { open: (id: string) => void }) {
  const live = useRecords<Case>('cases', { where: { receivedAt: { gte: addDays(today(), -365) } }, orderBy: '-receivedAt', limit: 500 }), currency = useCurrency(), [cause, setCause] = useState('')
  return <Wait live={live}>{({ records }) => {
    const bad = records.filter(one => ['complaint', 'return'].includes(one.value.kind ?? '')), found = new Map<string, { count: number; cost: number }>()
    for (const { value } of bad) if (value.cause) { const one = found.get(value.cause) ?? { count: 0, cost: 0 }; one.count++; if (value.cost?.currency === currency) one.cost += value.cost.amount; found.set(value.cause, one) }
    const causes = [...found].sort((a, b) => b[1].count - a[1].count || b[1].cost - a[1].cost), hours = records.flatMap(({ value }) => value.receivedAt && value.answeredAt ? [(Date.parse(value.answeredAt) - Date.parse(value.receivedAt)) / 3600000] : []).filter(one => one >= 0).sort((a, b) => a - b), usual = hours[Math.floor(hours.length / 2)]
    if (!records.length) return <Empty title={t('Nothing to learn from yet')}>{t('Once a few cases are solved, you see here what goes wrong often and what it costs.')}</Empty>
    return <>
      <Stats><Stat label={t('Cases in a year')} value={records.length} /><Stat label={t('Complaints')} value={bad.length} />{usual !== undefined && <Stat label={t('Usual time to answer')} value={usual < 48 ? t('{count} h', { count: Math.max(1, Math.round(usual)) }) : t('{count} days', { count: Math.round(usual / 24) })} />}</Stats>
      {causes.length > 1 && <BarChart label={t('What caused complaints')} data={causes.slice(0, 6).map(([label, one]) => ({ label, value: one.count }))} />}
      {causes.length > 0 ? <Section title={t('What caused complaints')}><List>{causes.map(([name, one]) => <Row key={name} title={name} note={one.count === 1 ? t('once') : t('{count} times', { count: one.count })} after={one.cost ? <End amount={{ amount: one.cost, currency }} /> : undefined} onPress={() => setCause(cause === name ? '' : name)} />)}</List></Section> : <span className="k-muted">{t('Say what caused it when you close a complaint. Then the causes are counted here.')}</span>}
      {cause && <Section title={cause}><List>{bad.filter(one => one.value.cause === cause).map(({ id, value }) => <Row key={id} title={value.title} note={value.receivedAt && day(value.receivedAt)} after={value.cost && <span>{money(value.cost)}</span>} onPress={() => open(id)} />)}</List></Section>}
    </>
  }}</Wait>
}
