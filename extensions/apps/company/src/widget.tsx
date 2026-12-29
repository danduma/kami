import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Empty, Page } from '@kami/apps/ui'
import { t, Wait } from '@kami/apps/company'
import { BoxPage, Boxes } from './box'
import { Overview } from './overview'
import { useMap, type Known } from './types'

type Input = { box?: string; example?: boolean }
const at = { collection: 'boxes', deleted: false, position: 0, updatedAt: '' }
const example: Known = { boxes: [{ ...at, id: 'customers', value: { name: 'Customers' } }, { ...at, id: 'invoices', value: { name: 'Invoices' } }, { ...at, id: 'money', value: { name: 'Money' } }, { ...at, id: 'support', value: { name: 'Support' } }], numbers: new Map([
  ['customers', { id: 'customers', state: 'good' as const, measures: [{ id: 'a', name: 'Next steps that are overdue', value: 0, state: 'good' as const }] }], ['invoices', { id: 'invoices', state: 'warn' as const, measures: [{ id: 'a', name: 'Invoices that are late', value: 2, state: 'warn' as const }] }], ['money', { id: 'money', state: 'good' as const, measures: [{ id: 'a', name: 'Questions about bank lines', value: 0, state: 'good' as const }] }], ['support', { id: 'support', state: 'bad' as const, measures: [{ id: 'a', name: 'Answers that are late', value: 3, state: 'bad' as const }] }]]) }

/** How the business is doing, or one box of its map. */
export function Widget() {
  const [input, setInput] = useState<Input | null>(app.input as Input | null), live = useMap()
  useEffect(() => app.watchInput<Input>(setInput), [])
  const [box, setBox] = useState<string>()
  useEffect(() => setBox(input?.box), [input])
  if (input?.example) return <Page><Boxes known={example} ids={example.boxes.map(one => one.id)} open={() => {}} /></Page>
  return <Page><Wait live={live}>{known => known.boxes.length ? box ? <BoxPage key={box} known={known} id={box} open={setBox} onGone={() => setBox(undefined)} /> : <Overview known={known} open={setBox} /> : <Empty title={t('No map yet')} />}</Wait></Page>
}
