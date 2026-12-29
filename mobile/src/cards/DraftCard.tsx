import { useState } from 'react'
import { Text, View } from 'react-native'
import { MailCheck, Pencil } from 'lucide-react-native'
import { canAlways, canSend, draftFields, draftProblem, draftText, editableFields, editedDraft, hasEdits, keepDraft, type DraftText, type SavedDraft } from '../../../frontend/src/chat/cards/draft'
import { messagesText, reviewText } from '../../../frontend/src/agents/review'
import type { Controller } from '../api'
import { useLocale } from '../locale'
import { accent, Button, Field, Hint, line, s } from '../ui'
import { CardFrame } from './CardView'

const labels = { to: 'To', cc: 'Cc', bcc: 'Bcc', subject: 'Subject', body: 'Message' } as const

/** A message the Host holds until the owner sends it. What the card shows is what goes out.
 *  The owner can edit it here, save it for later, or send it at once. */
export function DraftCard({ draft, api }: { draft: SavedDraft; api: Controller }) {
  const { t, language } = useLocale()
  return <CardFrame icon={MailCheck} title={reviewText(language, 'send')} note={[draft.account && t('From {account}', { account: draft.account }), draft.scheduled && reviewText(language, 'task', draft.scheduled)].filter(Boolean).join(' · ')}><DraftBody draft={draft} api={api} /></CardFrame>
}

/** The message, which the owner can edit here, and the buttons. `answered` hears that it was sent or refused. */
export function DraftBody({ draft, api, answered }: { draft: SavedDraft; api: Controller; answered?: () => void }) {
  const { t, language } = useLocale(), always = !!draft.always
  const [text, setText] = useState(() => editedDraft(draft)), [editing, setEditing] = useState(() => hasEdits(draft))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  function change(patch: Partial<DraftText>) {
    const next = { ...text, ...patch }
    setText(next); keepDraft(draft, next)
  }
  function edit(on: boolean) {
    setEditing(on); setError('')
    if (!on) { setText(draftText(draft)); keepDraft(draft, undefined) }
  }
  async function run(work: () => Promise<unknown>, then?: () => void) {
    if (busy) return
    setBusy(true); setError('')
    // The Host then sends the list again: without this card, or with the saved text.
    try { await work(); keepDraft(draft, undefined); setEditing(false); then?.() }
    catch (cause) { setError(draftProblem(cause)) }
    setBusy(false)
  }
  return <>
    {!!draft.reason && <Text style={s.body}>{draft.reason}</Text>}
    {editing ? editableFields(draft).map(field => <Field key={field} label={t(labels[field])} value={text[field] ?? ''} editable={!busy} multiline={field === 'body'}
      autoCapitalize={field === 'body' || field === 'subject' ? 'sentences' : 'none'} autoCorrect={field === 'body' || field === 'subject'} onChangeText={value => change({ [field]: value })} />)
      : <View style={{ gap: 4 }}>
        {draftFields.filter(field => field !== 'body' && text[field]).map(field => <View key={field} style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={[s.meta, { width: 62, lineHeight: 21 }]}>{t(labels[field])}</Text><Text selectable style={[s.body, { flex: 1 }]}>{text[field]}</Text></View>)}
        <View style={{ height: 1, backgroundColor: line, marginVertical: 6 }} />
        <Text selectable style={s.body}>{text.body}</Text>
      </View>}
    {draft.attachments?.map((name, index) => <Text key={index} style={s.meta}>📎 {name}</Text>)}
    <Hint>{always ? messagesText(language, 'coversMessages', draft.always) : t('Nothing is sent until you press Send.')}</Hint>
    {!!error && <Hint error>{t(error)}</Hint>}
    <View style={[s.row, { justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
      {editing
        ? <><Button label={t('Cancel')} disabled={busy} onPress={() => edit(false)} />
          <Button label={t('Save')} disabled={busy || !canSend(draft, text)} onPress={() => void run(() => api.saveDraft(draft, text))} /></>
        : <><Button label={t('Don’t send')} disabled={busy} onPress={() => void run(() => api.answerDraft(draft), answered)} />
          <Button label={t('Edit')} disabled={busy} onPress={() => edit(true)}><Pencil size={15} color={accent} /></Button></>}
      <Button primary label={t('Send')} busy={busy} disabled={!canSend(draft, text)} onPress={() => void run(() => api.answerDraft(draft, text), answered)} />
    </View>
    {always && <Button label={reviewText(language, 'always')} disabled={busy || !canSend(draft, text) || !canAlways(draft, text)} onPress={() => void run(() => api.answerDraft(draft, text, true), answered)} />}
  </>
}
