import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Empty, Page } from '@kami/apps/ui'
import { Pill, t, useRecord, Wait, type Live } from '@kami/apps/company'
import { OpenCases } from './lists'
import { Answer, Head, Messages } from './page'
import { stateOf, type Case } from './types'

type Input = { case?: string; example?: boolean }
const example: Case = { title: 'Menus came with a wrong colour', kind: 'complaint', state: 'new', urgency: 'high', sender: 'Nora, Bakery Korn', messages: [{ from: 'them', by: 'Nora', text: 'The red on the menus is much darker than on the sample. We open on Saturday!' }], draft: 'Dear Nora,\n\nyou are right. We print the 200 menus again and bring them on Friday.' }

/** One case: what they wrote, and the answer to read and send. Without an id it is all that waits. */
export function Widget() {
  const [input, setInput] = useState<Input | null>(app.input as Input | null)
  useEffect(() => app.watchInput<Input>(setInput), [])
  const found = useRecord<Case>('cases', input?.case), live: Live<{ id: string; value: Case } | null> = input?.example ? { value: { id: '', value: example }, again() {} } : found
  return <Page>{input?.case || input?.example ? <Wait live={live}>{record => record ? <One record={record} still={!!input.example} /> : <Empty title={t('This case is not there any more')} />}</Wait> : <OpenCases open={() => app.ui.expand()} onNew={() => app.ui.expand()} />}</Page>
}
function One({ record, still }: { record: { id: string; value: Case }; still: boolean }) {
  const party = useRecord<{ name: string; email?: string[] }>('parties', record.value.party).value?.value, [text, tone] = stateOf(record.value)
  return <><Head value={record.value} name={party?.name}><Pill tone={tone}>{text}</Pill></Head><Messages messages={record.value.messages ?? []} last={2} />{record.value.state !== 'solved' && <Answer record={record} emails={party?.email} still={still} />}</>
}
