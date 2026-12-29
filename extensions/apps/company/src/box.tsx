import React, { useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, List, Row, Section, Sheet } from '@kami/apps/ui'
import { company, day, Facts, Note, NumberField, Pill, Plain, RecordFacts, RecordSheet, run, t, tellKami, useAct, useArea, useLive, Wait, Wrong } from '@kami/apps/company'
import { childrenOf, stateIn, stateWords, tones, topOf, valueOf, type Flow, type Known, type Measured } from './types'

/** What goes in above, the box, and what comes out below. A tap goes further. */
export function BoxPage({ known, id, open, onGone }: { known: Known; id: string; open: (id: string) => void; onGone: () => void }) {
  const record = known.boxes.find(one => one.id === id), { act, busy, error } = useAct(), [changing, setChanging] = useState(false), [measure, setMeasure] = useState<Measured>(), home = useArea(record?.value.area ?? '')
  if (!record) return <Empty title={t('This box is not there any more')} />
  const box = record.value, state = stateIn(known, id), inside = childrenOf(known, id), measures = known.numbers.get(id)?.measures ?? [], name = (one?: string) => { const found = known.boxes.find(box => box.id === one); return found && t(found.value.name) }
  // What others say about this box counts too, so that one side is enough.
  const takes = flows(box.takes, known.boxes.flatMap(one => (one.value.gives ?? []).filter(flow => flow.to === id).map(flow => ({ what: flow.what, from: one.id }))), 'from'), gives = flows(box.gives, known.boxes.flatMap(one => (one.value.takes ?? []).filter(flow => flow.from === id).map(flow => ({ what: flow.what, to: one.id }))), 'to')
  const flow = (one: Flow, n: number) => { const other = one.from ?? one.to, title = name(other) ?? (one.outside && t(one.outside)); return other && name(other) ? <button key={n} type="button" onClick={() => open(other)}><strong>{t(one.what)}</strong><small>{title} ›</small></button> : <span key={n}><strong>{t(one.what)}</strong>{title && <small>{title}</small>}</span> }
  const words = stateWords()
  return <>
    {box.guess && <Note tone="accent" action={<Buttons><Button className="b-small" disabled={busy} onPress={() => void act(() => company.collection('boxes').patch(id, { guess: null }))}>{t('It is right')}</Button><Button className="b-small" onPress={() => setChanging(true)}>{t('Correct it')}</Button></Buttons>}>{t('Kami guessed this from what it saw.')}</Note>}
    <div className="flow">
      {takes.length > 0 && <><div className="ends" role="group" aria-label={t('Goes in')}>{takes.map(flow)}</div><Arrow /></>}
      <div className="center" data-state={state}><div className="b-line"><h1>{t(box.name)}</h1>{state && <Pill tone={tones[state]}>{words[state]}</Pill>}</div>{box.what && <span>{t(box.what)}</span>}</div>
      {gives.length > 0 && <><Arrow /><div className="ends" role="group" aria-label={t('Comes out')}>{gives.map(flow)}</div></>}
    </div>
    <Wrong>{error}</Wrong>
    {measures.length > 0 && <Section title={t('How it runs')}><List>{measures.map(one => <Row key={one.id} title={t(one.name)} note={one.error ? t('This number cannot be read now.') : undefined} after={<span className="b-end"><b>{valueOf(one)}</b>{one.state && one.state !== 'good' && <Pill tone={tones[one.state]}>{words[one.state]}</Pill>}</span>} onPress={() => setMeasure(one)} />)}</List></Section>}
    {inside.length > 0 && <Section title={t('Inside')}><Boxes known={known} ids={inside.map(one => one.id)} open={open} /></Section>}
    <Facts rows={[[t('Where it lives'), home ? home.home === 'outside' ? home.link ? <button type="button" className="b-link" onClick={() => void app.ui.open(home.link!)}>{home.connectionName}</button> : home.connectionName : 'Kami' : box.home]]} />
    <RecordFacts collection="boxes" value={box} hide={['name', 'what', 'takes', 'gives', 'measures', 'of', 'area', 'home', 'guess', 'rank']} />
    <Buttons><Button onPress={() => setChanging(true)}>{t('Change')}</Button><Button onPress={() => void act(() => tellKami(t('Add a measure to the box “{name}” (id {id}) of my company map: ', { name: t(box.name), id })))}>{t('Add a number')}</Button>
      {id !== 'company' && <Button kind="danger" disabled={busy} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Take this box off the map?'), text: t('Its records stay.'), confirm: t('Take it off'), danger: true })) { await company.collection('boxes').delete(id); onGone() } })}>{t('Take it off')}</Button>}</Buttons>
    <RecordSheet collection="boxes" id={id} open={changing} hide={['guess', 'area']} start={box.guess ? { guess: undefined } : undefined} onClose={() => setChanging(false)} />
    <Sheet open={!!measure} title={measure ? t(measure.name) : ''} closeLabel={t('Close')} onClose={() => setMeasure(undefined)}>{measure && <MeasureView box={id} measure={measure} onDone={() => setMeasure(undefined)} />}</Sheet>
  </>
}
const Arrow = () => <svg className="arrow" viewBox="0 0 12 26" aria-hidden="true"><path d="M6 1v22M1.500 18.500L6 24l4.500-5.500" /></svg>
function flows(own: Flow[] = [], others: Flow[], end: 'from' | 'to') {
  return [...own, ...others.filter(one => !own.some(mine => mine[end] === one[end]))]
}
export const Boxes = ({ known, ids, open, chosen }: { known: Known; ids: string[]; open: (id: string) => void; chosen?: string }) => <List>{ids.map(id => { const box = known.boxes.find(one => one.id === id), top = topOf(known.numbers.get(id)?.measures), state = stateIn(known, id); return box && <Row key={id} className={id === chosen ? 'chosen' : undefined} before={<span className="dot" data-state={state} role="img" aria-label={state && stateWords()[state]} />} title={t(box.value.name)} note={top ? `${valueOf(top)} · ${t(top.name)}` : box.value.what && t(box.value.what)} onPress={() => open(id)} /> })}</List>

type Behind = { id: string; collection: string; name: string | null; note: string | null }
/** The records behind a number, and from when on it is not good any more. */
export function MeasureView({ box, measure, onDone }: { box: string; measure: Measured; onDone: () => void }) {
  const live = useLive(() => measure.listed ? company.run<{ records: Behind[] }>('map.records', { box, measure: measure.id }) : Promise.resolve({ records: [] }), ['behind', box, measure.id]), [good, setGood] = useState(measure.good), [bad, setBad] = useState(measure.bad), [limits, setLimits] = useState(false), { act, busy, error } = useAct()
  return <div className="b-form">
    <div className="b-line"><strong className="large">{valueOf(measure)}</strong>{measure.state && <Pill tone={tones[measure.state]}>{stateWords()[measure.state]}</Pill>}</div>
    {measure.listed && <Wait live={live}>{({ records }) => records.length ? <List>{records.map(one => <Row key={one.id} title={one.name || '–'} note={one.note && /^\d{4}-\d\d-\d\d/.test(one.note) ? day(one.note.slice(0, 10)) : one.note ?? undefined} />)}</List> : <span className="k-muted">{t('Nothing here now.')}</span>}</Wait>}
    {!limits ? <div><Plain onPress={() => setLimits(true)}>{measure.good === undefined ? t('Say what is good') : t('Good is {good}, bad is {bad}', { good: valueOf({ ...measure, value: measure.good }), bad: valueOf({ ...measure, value: measure.bad ?? null }) })}</Plain></div>
      : <><div className="b-two"><NumberField label={t('Good')} value={good} onChange={setGood} /><NumberField label={t('Bad')} value={bad} onChange={setBad} /></div><Wrong>{error}</Wrong><Button kind="main" disabled={busy || good === undefined || bad === undefined || good === bad} onPress={() => void act(async () => { await run('box.measure', { box, measure: { id: measure.id, good, bad } }); onDone() })}>{t('Save')}</Button></>}
  </div>
}
