import React from 'react'
import { Empty, List, Row, Section } from '@kami/apps/ui'
import { addDays, day, End, today, t, useNames, useRecords, Wait } from '@kami/apps/company'
import { DealRow } from './deals'
import { stages, type Deal, type Paper } from './types'

/** Whom to get in touch with today, and why. */
export function Next({ openDeal, openParty }: { openDeal: (id: string) => void; openParty: (id: string) => void }) {
  const live = useRecords<Deal>('deals', { where: { stage: { in: [...stages] } }, orderBy: 'nextOn', limit: 300 })
  const quotes = useRecords<Paper>('papers', { where: { kind: 'quote', state: 'open', issued: { lte: addDays(today(), -7) } }, orderBy: 'issued', limit: 20 }).value?.records ?? []
  const all = live.value?.records ?? [], name = useNames('parties', [...all.map(one => one.value.party), ...quotes.map(one => one.value.party)])
  return <Wait live={live}>{() => {
    const due = all.filter(one => one.value.nextOn && one.value.nextOn <= today()), soon = all.filter(one => one.value.nextOn && one.value.nextOn > today() && one.value.nextOn <= addDays(today(), 7)), asleep = all.filter(one => !one.value.nextOn)
    const part = (title: string, records: typeof all) => records.length ? <Section title={title}><List>{records.map(one => <DealRow key={one.id} record={one} name={name(one.value.party)} onPress={() => openDeal(one.id)} />)}</List></Section> : null
    if (!due.length && !soon.length && !asleep.length && !quotes.length) return <Empty title={t('Nobody is waiting')}>{t('Next steps of your deals and offers without an answer appear here.')}</Empty>
    return <>{part(t('Today'), due)}
      {!!quotes.length && <Section title={t('No answer to the offer')}><List>{quotes.map(({ id, value }) => <Row key={id} title={name(value.party) || value.partyName} note={[value.number, day(value.issued)].filter(Boolean).join(' · ')} after={<End amount={value.gross} />} onPress={value.party ? () => openParty(value.party!) : undefined} />)}</List></Section>}
      {part(t('This week'), soon)}{part(t('Without a next step'), asleep)}</>
  }}</Wait>
}
