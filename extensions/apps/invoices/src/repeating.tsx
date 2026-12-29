import React, { useState } from 'react'
import type { Amount, AppRecord } from '@kami/apps'
import { Button, Buttons, Empty, List, Row, Sheet } from '@kami/apps/ui'
import { choiceTitle, company, day, End, RecordForm, Round, run, t, useAct, useDefinition, useRecords, Wait, Wrong } from '@kami/apps/company'

type Commitment = { name: string; kind: string; flow: string; amount: Amount; every: string; next: string; template?: string; ended?: boolean }
export function Repeating({ open }: { open: (id: string) => void }) {
  const live = useRecords<Commitment>('commitments', { where: { flow: 'in', kind: 'invoice', ended: { ne: true } }, orderBy: 'next', limit: 200 }), every = useDefinition('commitments')?.fields.find(field => field.name === 'every'), [editing, setEditing] = useState<AppRecord<Commitment>>(), { act, busy, error } = useAct()
  return <Wait live={live}>{({ records }) => !records.length ? <Empty title={t('No invoice repeats')}>{t('Open an invoice and press Repeat. Kami then writes the next draft when its day comes, and you send it.')}</Empty> : <>
    <List>{records.map(record => <Row key={record.id} before={<Round icon="repeat" />} title={record.value.name} note={[choiceTitle(every, record.value.every), t('next {day}', { day: day(record.value.next, 'within') })].join(' · ')} after={<End amount={record.value.amount} />} onPress={() => setEditing(record)} />)}</List>
    <Sheet open={!!editing} title={editing?.value.name ?? ''} closeLabel={t('Close')} onClose={() => setEditing(undefined)}>{editing && <div className="b-form">
      <Buttons><Button disabled={busy || !editing.value.template} onPress={() => void act(async () => { const made = await run<{ id: string }>('paper.repeat', { commitment: editing.id }); setEditing(undefined); open(made.id) })}>{t('Write the next one now')}</Button><Button disabled={busy} onPress={() => void act(async () => { await company.collection('commitments').patch(editing.id, { ended: true }); setEditing(undefined) })}>{t('Stop it')}</Button></Buttons>
      <Wrong>{error}</Wrong>
      <RecordForm collection="commitments" id={editing.id} hide={['flow', 'kind', 'account', 'category', 'estimate', 'template', 'ended']} onSaved={() => setEditing(undefined)} />
    </div>}</Sheet>
  </>}</Wait>
}
