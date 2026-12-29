import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, List, Page, Row } from '@kami/apps/ui'
import { addDays, company, End, money, Round, t, today, useLive, Wait } from '@kami/apps/company'
import { MonthPage } from './months'
import { Cash } from './now'
import { Questions } from './questions'
import { accountIcon, type Balances, type Change, type Forecast } from './types'

type Input = { show?: 'cash' | 'questions' | 'balances' | 'month'; month?: string; weeks?: number; changes?: Partial<Change>[]; example?: boolean }
const ends = [1022020, 931420, 774449, 968000, 1162000, 1040000, 830000, 1098000, 1240000]
const example = (): Forecast => ({ currency: 'EUR', lowest: 2, minimum: { amount: 300000, currency: 'EUR' }, weeks: ends.map((end, n) => ({ from: addDays(today(), 7 * n), to: addDays(today(), 7 * n + 6), start: 0, in: 0, out: 0, end, items: [] })) })

/** The cash ahead, also with a what-if, one question after the other, the balances, or a month. */
export function Widget() {
  const [input, setInput] = useState<Input | null>(app.input as Input | null)
  useEffect(() => app.watchInput<Input>(setInput), [])
  const changes = (input?.changes ?? []).filter(one => one.amount).map(one => ({ name: one.name ?? t('What if'), flow: one.flow ?? 'out', amount: one.amount!, on: one.on ?? today(), every: one.every ?? 'once', ...(one.until && { until: one.until }) }))
  return <Page>{input?.show === 'questions' ? <Questions only={1} /> : input?.show === 'balances' ? <Accounts /> : input?.show === 'month' && input.month ? <MonthPage id={input.month} /> : input ? <Cash key={JSON.stringify(input)} start={changes} still={input.example ? example() : undefined} weeks={input.weeks} /> : <Empty title={t('Nothing to show')} />}</Page>
}
function Accounts() {
  const live = useLive(() => company.run<Balances>('report', { name: 'balances' }), ['balances'])
  return <Wait live={live}>{({ accounts, together }) => <><div className="sum"><span className="k-muted">{t('On all accounts')}</span>{Object.entries(together).map(([currency, amount]) => <strong key={currency}>{money({ amount, currency })}</strong>)}</div>
    <List>{accounts.map(one => <Row key={one.id} before={<Round icon={accountIcon(one.kind)} />} title={one.name} after={<End amount={one.books} />} />)}</List>
    <Buttons><Button onPress={() => app.ui.expand()}>{t('Show all')}</Button></Buttons></>}</Wait>
}
