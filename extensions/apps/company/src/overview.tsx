import React, { useState } from 'react'
import { app } from '@kami/apps'
import { Button, Empty, List, Row, Section, Sheet, Stat, Stats } from '@kami/apps/ui'
import { company, money, Note, Pill, Plain, RecordSheet, Round, say, t, tellKami, time, today, useCurrency, useLive, useRecords, Wait, type Area, type Drawing } from '@kami/apps/company'
import { Boxes, MeasureView } from './box'
import { childrenOf, valueOf, type Known, type Measured } from './types'

type Balances = { together: Record<string, number>; accounts: unknown[] | null }
type Open = { fromCustomersByAge: { currency: string; notDue: number; all: number }[] | null }
type Profit = { currencies: Record<string, { profit: { amount: number; currency: string } }> }

/** How the business is doing, on one page: where it is stuck, the money, and each part. */
export function Overview({ known, open, chosen }: { known: Known; open: (id: string) => void; chosen?: string }) {
  const currency = useCurrency(), [looking, setLooking] = useState(false)
  const balances = useLive(() => company.run<Balances>('report', { name: 'balances' }), ['balances']).value, owed = useLive(() => company.run<Open>('report', { name: 'open' }), ['open']).value?.fromCustomersByAge?.find(one => one.currency === currency), month = useLive(() => company.run<Profit>('report', { name: 'profit', from: today().slice(0, 8) + '01', to: today() }), ['profit']).value?.currencies?.[currency]
  const stuck = known.stuck, box = stuck && known.boxes.find(one => one.id === stuck.box), measure = stuck && known.numbers.get(stuck.box)?.measures.find(one => one.id === stuck.measure), parts = top(known)
  if (!parts.length) return <Start />
  return <>
    {stuck && box && measure ? <Note tone="warn" action={<Button className="b-small" onPress={() => setLooking(true)}>{t('Show')}</Button>}>{t('It gets stuck here: {box}. {measure}: {value}.', { box: t(box.value.name), measure: t(stuck.name), value: valueOf(measure) })}</Note> : <Note tone="good">{t('Nothing is stuck.')}</Note>}
    <Stats className="three">{balances?.accounts?.length ? <Stat label={t('Cash')} value={money({ amount: balances.together[currency] ?? 0, currency }, { whole: true })} /> : null}{owed && <Stat label={t('Still to come in')} value={money({ amount: owed.all, currency }, { whole: true })} />}{month && <Stat label={t('Stayed this month')} value={money(month.profit, { whole: true })} />}</Stats>
    <Section title={t('Each part')}><Boxes known={known} ids={parts} open={open} chosen={chosen} /></Section>
    <Sheet open={looking} title={measure ? t(measure.name) : ''} closeLabel={t('Close')} onClose={() => setLooking(false)}>{looking && stuck && <MeasureView box={stuck.box} measure={measure as Measured} onDone={() => setLooking(false)} />}</Sheet>
  </>
}
/** The parts of the business itself, without what is inside them. */
export const top = (known: Known) => { const inside = childrenOf(known, 'company'); return (inside.length ? inside : known.boxes.filter(one => !one.value.of && one.id !== 'company')).map(one => one.id) }

export const Start = () => <Empty title={t('No map yet')} action={<Button kind="main" onPress={() => void tellKami(t('Let us set up my business.'))}>{t('Tell Kami about the business')}</Button>}>{t('Say in a few sentences what you sell, to whom and who works with you. Kami draws the parts, and each one gets its numbers.')}</Empty>

const known: [string, string, string, Drawing][] = [
  ['customers', say('Customers'), say('People, firms, open deals and what was said'), 'person'], ['invoices', say('Invoices'), say('Quotes, invoices, reminders and who still owes'), 'paper'], ['money', say('Money'), say('Bank lines, receipts, the end of the month and the cash ahead'), 'bank'], ['support', say('Support'), say('Questions and complaints, and until when they are due'), 'chat'], ['marketing', say('Marketing'), say('Campaigns, posts and who agreed to get news'), 'megaphone'],
  ['stock', say('Products and stock'), say('Products, prices and what is there'), 'box'], ['people', say('People'), say('The team, hours and absences'), 'person'], ['projects', say('Projects and bookings'), say('Jobs, projects and bookings'), 'check'],
]
/** Where each part has its data: in Kami, or in a program that Kami uses. */
export function Places() {
  const live = useRecords<Area>('areas', { limit: 50 }), [business, setBusiness] = useState(false)
  return <Wait live={live}>{({ records }) => <>
    <List>{known.map(([id, name, about, icon]) => { const area = records.find(one => one.id === id)?.value, on = area?.state === 'on'
      return <Row key={id} before={<Round icon={icon} />} title={on && area.name !== name ? area.name : t(name)} note={t(about)} after={<Pill tone={on ? area.home === 'outside' ? 'accent' : 'good' : 'plain'}>{on ? area.home === 'outside' ? area.connectionName : 'Kami' : t('Not set up')}</Pill>} onPress={() => on && area.home === 'outside' && area.link ? void app.ui.open(area.link) : void tellKami(on ? t('Move {area} of my business to another program.', { area: t(name) }) : t('Set up {area} for my business.', { area: t(name) }))} /> })}</List>
    <span className="k-muted">{t('Each part lives in one place. Kami can keep it itself or use the program you have, such as HubSpot or Stripe.')}</span>
    <Programs />
    <div><Plain onPress={() => setBusiness(true)}>{t('Name, address and numbers of the business')}</Plain></div>
    <RecordSheet collection="business" id="main" open={business} title={t('Your business')} onClose={() => setBusiness(false)} />
  </>}</Wait>
}

type Copy = { name: string; at?: string; how?: Record<string, string>; late?: number; problem?: string }
/** The programs whose records come in, and since when they are here. */
function Programs() {
  const records = useRecords<Copy>('copies', { limit: 50 }).value?.records.filter(one => Object.keys(one.value.how ?? {}).length)
  if (!records?.length) return null
  return <Section title={t('Programs that Kami reads')}><List>{records.map(({ id, value }) => <Row key={id} before={<Round icon="box" />} title={value.name}
    note={[value.problem, value.at && t('Last read {time}', { time: time(value.at) }), value.late && t('{count} bank lines came late for a month that is closed', { count: value.late })].filter(Boolean).join(' · ')}
    after={value.problem ? <Pill tone="warn">{t('Not read')}</Pill> : <Pill tone="good">{t('Up to date')}</Pill>} />)}</List></Section>
}
