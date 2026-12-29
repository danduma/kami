import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, Page } from '@kami/apps/ui'
import { addDays, Pill, t, today, useRecord, Wait, type Live } from '@kami/apps/company'
import { Calendar } from './calendar'
import { Results, Spent } from './campaigns'
import { stateOf, useChannels, when, type Campaign } from './types'

type Input = { campaign?: string; example?: boolean }
const example = (): Campaign => ({ name: 'Menus for the spring', state: 'running', channels: ['posts', 'newsletter'], starts: addDays(today(), -6), ends: addDays(today(), 20), message: 'New menus in five days', budget: { amount: 15000, currency: 'EUR' }, spent: { amount: 4200, currency: 'EUR' }, answers: 3, reached: 840 })

/** One campaign, or the month with all of them. */
export function Widget() {
  const [input, setInput] = useState<Input | null>(app.input as Input | null)
  useEffect(() => app.watchInput<Input>(setInput), [])
  const found = useRecord<Campaign>('campaigns', input?.campaign), live: Live<{ value: Campaign } | null> = input?.example ? { value: { value: example() }, again() {} } : found
  return <Page>{input?.campaign || input?.example ? <Wait live={live}>{record => record ? <One value={record.value} still={!!input.example} /> : <Empty title={t('This campaign is not there any more')} />}</Wait> : <Calendar open={() => app.ui.expand()} />}</Page>
}
function One({ value, still }: { value: Campaign; still: boolean }) {
  const channels = useChannels(), [text, tone] = stateOf(value)
  return <><div className="b-head"><div><strong>{value.name}</strong><div className="k-muted">{[when(value), channels(value)].filter(Boolean).join(' · ')}</div></div><Pill tone={tone}>{text}</Pill></div>
    {value.message && <div>{value.message}</div>}<Spent value={value} /><Results value={value} />
    <Buttons><Button disabled={still} onPress={() => app.ui.expand()}>{t('Open')}</Button></Buttons></>
}
