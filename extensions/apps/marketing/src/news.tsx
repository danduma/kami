import React, { useState } from 'react'
import { app } from '@kami/apps'
import { BarChart, Button, Buttons, Empty, List, Row, Section, Stat, Stats } from '@kami/apps/ui'
import { Chips, day, End, money, Note, number, Plain, RecordSheet, Round, Search, t, useAct, useRecords, useSettled, Wait, Wrong } from '@kami/apps/company'
import type { Campaign } from './types'

type Party = { name: string; email?: string[]; news?: string; newsAt?: string; newsHow?: string; source?: string; roles?: string[] }

/** Who agreed to get news. Only they are ever written to. */
export function News() {
  const [show, setShow] = useState<'yes' | 'open' | 'no'>('yes'), [text, setText] = useState(''), q = useSettled(text), [limit, setLimit] = useState(100), [editing, setEditing] = useState<string>(), { act, busy, error } = useAct()
  const where = { archived: { ne: true }, ...(show === 'open' ? { news: null } : { news: show }) }, live = useRecords<Party>('parties', { q, where, orderBy: q.trim() ? undefined : 'name', limit }), agreed = useRecords<Party>('parties', { where: { news: 'yes', archived: { ne: true } }, limit: 500 }).value
  const copy = () => act(async () => { const all = (agreed?.records ?? []).flatMap(({ value }) => value.email?.[0] ? [`"${value.name.replace(/"/g, '""')}",${value.email[0]}`] : []); await navigator.clipboard.writeText(['name,email', ...all].join('\n')); app.ui.message(t('{count} addresses copied. Put them into your mail service.', { count: all.length })) })
  return <>
    <Note>{t('News go out through a service such as Mailchimp or listmonk, with a link to unsubscribe. A normal mailbox may be blocked for it.')}</Note>
    <div className="b-top"><Search value={text} onChange={setText} label={t('Search')} /><Chips label={t('News')} value={show} onChange={setShow} options={[{ id: 'yes', label: t('Agreed'), count: agreed?.total }, { id: 'open', label: t('Never asked') }, { id: 'no', label: t('Do not want any') }]} /></div>
    {show === 'yes' && !!agreed?.total && <Buttons><Button disabled={busy} onPress={() => void copy()}>{t('Copy the addresses')}</Button></Buttons>}<Wrong>{error}</Wrong>
    <Wait live={live}>{({ records, total }) => records.length ? <><List>{records.map(({ id, value }) => <Row key={id} before={<Round name={value.name} />} title={value.name} note={show === 'yes' ? [value.newsAt && day(value.newsAt), value.newsHow].filter(Boolean).join(' · ') || t('Write down when and how they agreed') : value.email?.[0]} onPress={() => setEditing(id)} />)}</List>{total > records.length && limit < 500 && <div><Plain onPress={() => setLimit(500)}>{t('Show more')}</Plain></div>}</> : <Empty title={q.trim() ? t('Nothing found') : show === 'yes' ? t('Nobody agreed yet') : t('Nobody here')}>{show === 'yes' && !q.trim() && t('Ask after a good job, or on your website. Write down when and how they said yes.')}</Empty>}</Wait>
    <RecordSheet key={editing} collection="parties" id={editing} open={!!editing} first={['news', 'newsAt', 'newsHow', 'name', 'email']} onClose={() => setEditing(undefined)} />
  </>
}

/** What brought customers, and what one cost. */
export function Outcome({ open }: { open: (id: string) => void }) {
  const live = useRecords<Campaign>('campaigns', { where: { state: 'done' }, orderBy: '-ends', limit: 100 }), parties = useRecords<Party>('parties', { where: { archived: { ne: true }, source: { ne: null } }, limit: 500 }).value?.records ?? [], sources = new Map<string, number>()
  for (const { value } of parties) if (value.source) sources.set(value.source, (sources.get(value.source) ?? 0) + 1)
  const from = [...sources].sort((a, b) => b[1] - a[1]).slice(0, 8)
  return <Wait live={live}>{({ records }) => {
    const paid = records.filter(one => one.value.customers && one.value.spent), sum = paid.reduce((all, one) => all + one.value.spent!.amount, 0), won = paid.reduce((all, one) => all + one.value.customers!, 0)
    if (!records.length && !from.length) return <Empty title={t('No results yet')}>{t('When a campaign is done, write down what came of it. Then you see here what is worth the money.')}</Empty>
    return <>
      {won > 0 && <Stats><Stat label={t('New customers')} value={won} /><Stat label={t('One cost')} value={money({ amount: Math.round(sum / won), currency: paid[0].value.spent!.currency })} /></Stats>}
      {from.length > 1 && <Section title={t('Where people come from')}><BarChart label={t('Where people come from')} data={from.map(([label, value]) => ({ label, value }))} /></Section>}
      {from.length === 1 && <span className="k-muted">{t('{count} came from {source}.', { count: from[0][1], source: from[0][0] })}</span>}
      {records.length > 0 && <Section title={t('Campaigns that are done')}><List>{records.map(({ id, value }) => <Row key={id} title={value.name} note={[value.reached !== undefined && t('{count} reached', { count: number(value.reached) }), value.answers !== undefined && t('{count} answers', { count: number(value.answers) }), value.customers !== undefined && t('{count} new customers', { count: number(value.customers) })].filter(Boolean).join(' · ') || t('No numbers yet')} after={<End amount={value.spent} />} onPress={() => open(id)} />)}</List></Section>}
    </>
  }}</Wait>
}
