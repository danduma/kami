import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, Field, List, Row, Section, Sheet, Stat, Stats } from '@kami/apps/ui'
import { Chips, company, End, foreign, money, MoneyField, nothing, Note, number, NumberField, Pill, RecordFacts, RecordSheet, t, tellKami, useAct, useRecord, useRecords, Wait, Wrong } from '@kami/apps/company'
import { stateNames, stateOf, useChannels, when, type Campaign } from './types'

export function Campaigns({ open, chosen, onNew }: { open: (id: string) => void; chosen?: string; onNew: () => void }) {
  const live = useRecords<Campaign>('campaigns', { orderBy: '-starts', limit: 300 }), channels = useChannels()
  return <Wait live={live}>{({ records }) => {
    const part = (title: string, states: string[]) => { const some = records.filter(one => states.includes(one.value.state)); return some.length ? <Section title={title}><List>{some.map(({ id, value }) => <CampaignRow key={id} value={value} channels={channels(value)} chosen={id === chosen} onPress={() => open(id)} />)}</List></Section> : null }
    return <><Posts />{records.length ? <>{part(t('Running'), ['running'])}{part(t('Coming'), ['planned', 'idea'])}{part(t('Done'), ['done'])}</> : <Empty title={t('No campaign yet')} action={<Buttons><Button kind="main" onPress={() => void tellKami(t('What should we say this month? Look at what sells and make a small plan.'))}>{t('Let Kami plan the month')}</Button><Button onPress={onNew}>{t('Write one')}</Button></Buttons>}>{t('A campaign is one message to some people for some time, and what came of it.')}</Empty>}</>
  }}</Wait>
}
export function CampaignRow({ value, channels, chosen, onPress }: { value: Campaign; channels?: string; chosen?: boolean; onPress?: () => void }) {
  const [text, tone] = stateOf(value)
  return <Row className={chosen ? 'chosen' : undefined} title={value.name} note={[when(value), channels].filter(Boolean).join(' · ')} after={<End amount={value.spent ?? value.budget}>{value.state !== 'done' && <Pill tone={tone}>{text}</Pill>}</End>} onPress={onPress} />
}

type Post = { id: string; state: string; text: string; targets: { name: string; network: string; on: boolean }[] }
/** Posts that wait for the owner's button. They are made and sent in the chat and in the app Posts. */
function Posts() {
  const [posts, setPosts] = useState<Post[]>([])
  useEffect(() => { const read = () => void app.tools.call('post_read', {}).then(text => setPosts((JSON.parse(text).posts ?? []).filter((one: Post) => one.state === 'waiting')), () => {}); read(); addEventListener('focus', read); return () => removeEventListener('focus', read) }, [])
  if (!posts.length) return null
  return <Section title={t('Posts that wait for you')}><List>{posts.slice(0, 5).map(post => <Row key={post.id} title={post.text.split('\n')[0]} note={post.targets.filter(one => one.on).map(one => one.name || one.network).join(', ')} onPress={() => void tellKami(t('Show me the waiting post “{text}”.', { text: post.text.slice(0, 60) }))} />)}</List></Section>
}

export function CampaignPage({ id, onGone }: { id: string; onGone: () => void }) {
  const live = useRecord<Campaign>('campaigns', id), { act, busy, error } = useAct(), [changing, setChanging] = useState(false), [ending, setEnding] = useState(false)
  return <Wait live={live}>{record => {
    if (!record) return <Empty title={t('This campaign is not there any more')} />
    const { value } = record, other = foreign(record), campaigns = company.collection<Campaign>('campaigns')
    return <>
      <div className="b-head"><div><h1>{value.name}</h1><span className="k-muted">{when(value)}</span></div></div>
      {other ? <Note tone="accent" action={other.link ? <Button className="b-small" onPress={() => void app.ui.open(other.link!)}>{t('Open')}</Button> : undefined}>{t('This record lives in another program.')}</Note>
        : <Chips wrap label={t('State')} value={value.state} onChange={state => state === 'done' ? setEnding(true) : void act(() => campaigns.patch(id, { state }))} options={(['idea', 'planned', 'running', 'done'] as const).map(state => ({ id: state, label: t(stateNames[state]) }))} />}
      <Wrong>{error}</Wrong>
      <Spent value={value} />
      <Results value={value} />
      {value.learned && <Section title={t('What we learned')}><span>{value.learned}</span></Section>}
      <RecordFacts collection="campaigns" value={value} hide={['name', 'state', 'starts', 'ends', 'budget', 'spent', 'reached', 'answers', 'customers', 'learned']} />
      {!other && <Buttons><Button onPress={() => setChanging(true)}>{t('Change')}</Button>{value.state === 'done' ? <Button onPress={() => setEnding(true)}>{t('What came of it')}</Button> : <Button disabled={busy} onPress={() => void act(() => tellKami(t('Write the posts and mails for the campaign “{name}” (id {id}).', { name: value.name, id })))}>{t('Let Kami write it')}</Button>}
        <Button kind="danger" disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Delete this campaign?'), confirm: t('Delete'), danger: true })) { await campaigns.delete(id); onGone() } })}>{t('Delete')}</Button></Buttons>}
      <RecordSheet collection="campaigns" id={id} open={changing} hide={['state', 'reached', 'answers', 'customers', 'learned']} onClose={() => setChanging(false)} />
      <Sheet open={ending} title={t('What came of it')} closeLabel={t('Cancel')} onClose={() => setEnding(false)}><EndForm id={id} value={value} onDone={() => setEnding(false)} /></Sheet>
    </>
  }}</Wait>
}
export function Spent({ value }: { value: Campaign }) {
  if (!value.budget) return value.spent ? <span className="k-muted">{t('Spent {amount}', { amount: money(value.spent) })}</span> : null
  const spent = value.spent?.currency === value.budget.currency ? value.spent.amount : 0, over = spent > value.budget.amount
  return <div className="spent"><div className="b-line"><span>{t('Spent {amount}', { amount: money({ amount: spent, currency: value.budget.currency }) })}</span><span className="k-muted">{t('of {amount}', { amount: money(value.budget) })}</span></div><div className="bar" role="img" aria-label={`${Math.round(100 * spent / Math.max(1, value.budget.amount))} %`}><i data-over={over || undefined} style={{ width: Math.min(100, 100 * spent / Math.max(1, value.budget.amount)) + '%' }} /></div>{over && <Pill tone="bad">{t('More than planned')}</Pill>}</div>
}
export const Results = ({ value }: { value: Campaign }) => value.reached === undefined && value.answers === undefined && value.customers === undefined ? null : <Stats className="three">{value.reached !== undefined && <Stat label={t('Reached')} value={number(value.reached)} />}{value.answers !== undefined && <Stat label={t('Answers')} value={number(value.answers)} />}{value.customers !== undefined && <Stat label={t('New customers')} value={number(value.customers)} />}</Stats>

function EndForm({ id, value, onDone }: { id: string; value: Campaign; onDone: () => void }) {
  const [draft, setDraft] = useState<Partial<Campaign>>({ reached: value.reached, answers: value.answers, customers: value.customers, spent: value.spent, learned: value.learned }), set = (part: Partial<Campaign>) => setDraft({ ...draft, ...part }), { act, busy, error } = useAct()
  return <form className="b-form" onSubmit={event => { event.preventDefault(); void act(async () => { await company.collection<Campaign>('campaigns').patch(id, { state: 'done', ...Object.fromEntries(Object.entries(draft).map(([key, one]) => [key, one === undefined || one === '' ? nothing : one])) }); onDone() }) }}>
    <div className="b-two"><NumberField label={t('Reached')} value={draft.reached} onChange={reached => set({ reached })} /><NumberField label={t('Answers')} value={draft.answers} onChange={answers => set({ answers })} /></div>
    <div className="b-two"><NumberField label={t('New customers')} value={draft.customers} onChange={customers => set({ customers })} /><MoneyField label={t('Spent')} value={draft.spent} onChange={spent => set({ spent })} /></div>
    <Field label={t('What we learned')} multiline value={draft.learned ?? ''} onChange={learned => set({ learned })} note={t('One sentence on what to do again, and one on what to leave.')} />
    <Wrong>{error}</Wrong><Button type="submit" kind="main" disabled={busy}>{t('Save')}</Button>
  </form>
}
