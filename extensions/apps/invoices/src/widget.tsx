import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Button, Buttons, Empty, Page, Sheet } from '@kami/apps/ui'
import { day, run, t, useAct, useRecord, Wait, Wrong, type Live } from '@kami/apps/company'
import { Head, LetterForm } from './paper'
import { Preview } from './preview'
import { incoming, type Paper } from './types'

type Input = { paper?: string; example?: boolean }
const example: Paper = { kind: 'invoice', state: 'draft', partyName: 'Bakery Korn', gross: { amount: 57120, currency: 'EUR' }, currency: 'EUR', lines: [{ text: 'Menus, folded', quantity: 200, net: { amount: 48000, currency: 'EUR' } }] }

/** One paper in a chat: read it, finish it, send it. */
export function Widget() {
  const [input, setInput] = useState<Input | null>(app.input as Input | null)
  useEffect(() => app.watchInput<Input>(setInput), [])
  const found = useRecord<Paper>('papers', input?.paper), live: Live<{ value: Paper } | null> = input?.example ? { value: { value: example }, again() {} } : found
  return <Page>{input?.paper || input?.example ? <Wait live={live}>{record => record ? <One id={input.paper ?? ''} paper={record.value} still={!!input.example} /> : <Empty title={t('This paper is not there any more')} />}</Wait> : <Empty title={t('Nothing to show')} />}</Page>
}
function One({ id, paper, still }: { id: string; paper: Paper; still: boolean }) {
  const { act, busy, error } = useAct(), [preview, setPreview] = useState(false), [sending, setSending] = useState(false), lines = paper.lines ?? [], draft = paper.state === 'draft'
  return <>
    <Head paper={paper} />
    {!!lines.length && <div className="k-muted">{lines.slice(0, 3).map((line, n) => <div key={n}>{[line.quantity, line.unit, line.text].filter(Boolean).join(' ')}</div>)}{lines.length > 3 && t('and {count} more', { count: lines.length - 3 })}</div>}
    {paper.due && !draft && <div className="k-muted">{t('due {day}', { day: day(paper.due, 'within') })}</div>}
    <Wrong>{error}</Wrong>
    <Buttons>
      {!incoming(paper) && draft && <Button kind="main" disabled={busy || still || !lines.length} onPress={() => void act(async () => { if (await app.ui.confirm({ title: t('Give it a number?'), text: t('After this it stays as it is. Something wrong is then taken back with a credit note.'), confirm: t('Give it a number') })) await run('paper.issue', { id }) })}>{t('Finish')}</Button>}
      {!incoming(paper) && !draft && paper.state !== 'cancelled' && <Button kind="main" onPress={() => setSending(true)}>{paper.sentAt ? t('Send again') : t('Send')}</Button>}
      {!incoming(paper) && <Button disabled={still} onPress={() => setPreview(true)}>{t('Look at it')}</Button>}
      <Button disabled={still} onPress={() => app.ui.expand()}>{t(draft ? 'Change' : 'Open')}</Button>
    </Buttons>
    <Preview id={id} open={preview} onClose={() => setPreview(false)} />
    <Sheet open={sending} title={t('Send')} closeLabel={t('Cancel')} onClose={() => setSending(false)}>{sending && <LetterForm id={id} reminder={false} onDone={() => setSending(false)} />}</Sheet>
  </>
}
