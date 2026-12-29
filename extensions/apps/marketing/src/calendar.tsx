import React, { useState } from 'react'
import { Button, Empty, List } from '@kami/apps/ui'
import { addDays, language, month, t, today, useRecords, Wait } from '@kami/apps/company'
import { CampaignRow } from './campaigns'
import { useChannels, type Campaign } from './types'

/** A month with everything that runs in it. */
export function Calendar({ open, chosen }: { open: (id: string) => void; chosen?: string }) {
  const [at, setAt] = useState(today().slice(0, 7)), [only, setOnly] = useState(''), live = useRecords<Campaign>('campaigns', { where: { state: { in: ['planned', 'running', 'done', 'idea'] } }, orderBy: 'starts', limit: 300 }), channels = useChannels()
  const move = (by: number) => { const next = new Date(at + '-15T12:00:00'); next.setMonth(next.getMonth() + by); setAt(next.toLocaleDateString('sv').slice(0, 7)); setOnly('') }
  // Weeks begin as they do where the owner lives.
  const first = (new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } }).getWeekInfo?.().firstDay ?? 1, start = new Date(at + '-01T12:00:00'), lead = (start.getDay() - first % 7 + 7) % 7, count = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()
  const days = Array.from({ length: count }, (_, n) => `${at}-${String(n + 1).padStart(2, '0')}`), names = Array.from({ length: 7 }, (_, n) => new Intl.DateTimeFormat(language(), { weekday: 'narrow' }).format(new Date(2026, 5, 7 + (first % 7) + n, 12)))
  const during = (value: Campaign, from: string, to: string) => !!value.starts && value.starts <= to && (value.ends ?? value.starts) >= from
  return <><div className="b-line"><Button className="b-small" aria-label={t('The month before')} onPress={() => move(-1)}>‹</Button><h2>{month(at)}</h2><Button className="b-small" aria-label={t('The next month')} onPress={() => move(1)}>›</Button></div>
    <Wait live={live}>{({ records }) => {
      const here = records.filter(one => during(one.value, days[0], days[count - 1])), shown = only ? here.filter(one => during(one.value, only, only)) : here
      return <><div className="month">{names.map((name, n) => <small key={n} aria-hidden="true">{name}</small>)}{Array.from({ length: lead }, (_, n) => <span key={'x' + n} />)}{days.map((one, n) => { const running = here.filter(record => during(record.value, one, one))
        return <button key={one} type="button" aria-pressed={only === one} aria-label={`${n + 1}. ${running.map(record => record.value.name).join(', ')}`} data-today={one === today() || undefined} onClick={() => setOnly(only === one ? '' : one)}><span>{n + 1}</span>{here.slice(0, 3).map(record => { const on = running.includes(record); return <i key={record.id} data-on={on || undefined} data-first={on && (record.value.starts === one || !during(record.value, addDays(one, -1), addDays(one, -1))) || undefined} data-last={on && ((record.value.ends ?? record.value.starts) === one) || undefined} data-n={here.indexOf(record)} /> })}</button> })}</div>
        {shown.length ? <List>{shown.map(({ id, value }) => <CampaignRow key={id} value={value} channels={channels(value)} chosen={id === chosen} onPress={() => open(id)} />)}</List> : <Empty title={only ? t('Nothing on this day') : t('Nothing in this month')} />}</>
    }}</Wait></>
}
