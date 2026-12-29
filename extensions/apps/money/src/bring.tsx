import React, { useState } from 'react'
import type { SharedFile } from '@kami/apps'
import { Button, List, Row, Select } from '@kami/apps/ui'
import { day, End, Note, Pick, Round, run, t, takeFile, useAct, Wrong } from '@kami/apps/company'

type Columns = { day?: string; dayForm?: string; amount?: string; in?: string; out?: string; name?: string; text?: string[]; iban?: string; reference?: string; balance?: string; currency?: string; [key: string]: unknown }
type Statement = { account: string; name: string; madeAccount: boolean; lines: number; new: number; known: number; balanceIsRight?: boolean; inClosedMonths?: number; clear?: number; questions?: number | unknown[] }
type Answer = { statements?: Statement[]; needs?: string; headings?: string[]; columns?: Columns; rows?: number; account?: string; lines?: { day: string; amount: number; name?: string; text?: string }[]; example?: string[][]; problem?: string; unsure?: string }

/** A statement of the bank as a file. Of a table Kami asks once which column is what, and keeps the answer. */
export function Bring({ onDone, onQuestions }: { onDone: () => void; onQuestions: () => void }) {
  const [file, setFile] = useState<SharedFile>(), [answer, setAnswer] = useState<Answer>(), { act, busy, error } = useAct()
  const read = async (from: SharedFile, more: { account?: string; columns?: Columns } = {}) => setAnswer(await run<Answer>('movement.file', { file: from.file, account: '', ...more }))
  if (answer?.statements) { const all = answer.statements, questions = all.reduce((sum, one) => sum + (Array.isArray(one.questions) ? one.questions.length : one.questions ?? 0), 0)
    return <div className="b-form">
      <List>{all.map(one => <Row key={one.account} before={<Round icon="bank" />} title={one.name} note={t('{new} new, {known} known already', { new: one.new, known: one.known })} />)}</List>
      {all.some(one => one.madeAccount) && <Note>{t('A new account was made of it. Open it to give it a name.')}</Note>}
      {all.some(one => one.balanceIsRight === false) && <Note tone="warn">{t('The books and the bank do not agree yet. A statement in between may be missing.')}</Note>}
      {all.some(one => one.inClosedMonths) && <Note tone="warn">{t('Some lines are of a month that is closed. Open it under Months and choose the file again.')}</Note>}
      {questions > 0 ? <Button kind="main" onPress={onQuestions}>{questions === 1 ? t('Answer one question') : t('Answer {count} questions', { count: questions })}</Button> : <Button kind="main" onPress={onDone}>{t('Done')}</Button>}
    </div> }
  if (answer?.needs === 'columns' && file) return <ColumnsForm answer={answer} busy={busy} error={error} onSave={more => void act(() => read(file, more))} />
  return <div className="b-form">
    <span>{t('Sign in at your bank, download the statement and choose the file here. CAMT, MT940, OFX, QIF and CSV are all fine. Lines that are there already are not added twice.')}</span>
    <Wrong>{error}</Wrong>
    <Button kind="main" disabled={busy} onPress={() => void act(async () => { const taken = await takeFile(); if (taken) { setFile(taken); await read(taken) } })}>{busy ? t('One moment …') : t('Choose a file')}</Button>
  </div>
}
function ColumnsForm({ answer, busy, error, onSave }: { answer: Answer; busy: boolean; error: string; onSave: (more: { account?: string; columns: Columns }) => void }) {
  const [columns, setColumns] = useState<Columns>(answer.columns ?? {}), [account, setAccount] = useState(answer.account || undefined), two = !!(columns.in || columns.out), [split, setSplit] = useState(two), headings = answer.headings ?? []
  const pick = (key: string, label: string, needed = false) => <Select label={label} value={(columns[key] as string) ?? ''} onChange={value => setColumns({ ...columns, [key]: value || undefined })} options={[...(needed ? [] : [{ value: '', label: '–' }]), ...headings.filter(Boolean).map(value => ({ value, label: value }))]} placeholder={t('Choose')} />
  return <div className="b-form">
    <span>{t('Is it right so? Kami keeps the answer for the next file of this account.')}</span>
    <Pick label={t('Account')} collection="accounts" create={false} value={account} onChange={setAccount} empty={t('A new one')} />
    <div className="b-two">{pick('day', t('Date'), true)}<Select label={t('A date looks like')} value={columns.dayForm ?? ''} onChange={dayForm => setColumns({ ...columns, dayForm: dayForm || undefined })} options={[{ value: '', label: t('As found') }, { value: '02/01/2006', label: '31/12/2026' }, { value: '01/02/2006', label: '12/31/2026' }]} /></div>
    {split ? <div className="b-two">{pick('in', t('Money in'), true)}{pick('out', t('Money out'), true)}</div> : pick('amount', t('Amount'), true)}
    <div><button type="button" className="b-plain" onClick={() => { setSplit(!split); setColumns({ ...columns, ...(split ? { in: undefined, out: undefined } : { amount: undefined }) }) }}>{split ? t('One column has the amount') : t('In and out have a column each')}</button></div>
    <div className="b-two">{pick('name', t('From or to'))}<Select label={t('Text')} value={columns.text?.[0] ?? ''} onChange={value => setColumns({ ...columns, text: value ? [value] : undefined })} options={[{ value: '', label: '–' }, ...headings.filter(Boolean).map(value => ({ value, label: value }))]} /></div>
    {pick('balance', t('Balance'))}
    {answer.unsure && !columns.dayForm && <Note tone="warn">{t('The day and the month could be the other way round. Say above how a date looks.')}</Note>}
    {!!answer.lines?.length && <><span className="k-muted">{t('Read so far:')}</span><List>{answer.lines.map((line, n) => <Row key={n} title={line.name || line.text || '–'} note={day(line.day, 'long')} after={<End amount={{ amount: line.amount, currency: columns.currency && /^[A-Z]{3}$/.test(columns.currency) ? columns.currency : 'EUR' }} />} />)}</List></>}
    <Wrong>{error || answer.problem}</Wrong>
    <Button kind="main" disabled={busy || !columns.day || !(columns.amount || columns.in || columns.out)} onPress={() => onSave({ account, columns })}>{t('Bring them in')}</Button>
  </div>
}
