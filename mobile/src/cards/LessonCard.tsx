import { useRef, useState, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Pencil } from 'lucide-react-native'
import type { SavedApproval } from '../../../frontend/src/chat/cards/approval'
import { canSave, lessonText, saidWhere, type Lesson, type LessonKey } from '../../../frontend/src/chat/cards/lesson'
import type { Controller } from '../api'
import { useLocale } from '../locale'
import { accent, Button, Field, Hint, muted, s, wash } from '../ui'

/** What Kami wants to learn, with the words of the owner that it comes from. It holds only once
 *  they have saved it, and in their own words if they edit it. */
export function LessonBody({ request, lesson, api, refresh }: { request: SavedApproval; lesson: Lesson; api: Controller; refresh: () => Promise<void> }) {
  const { t, language } = useLocale(), word = (key: LessonKey, name?: string) => lessonText(language, key, name)
  const [text, setText] = useState(lesson.text), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), held = useRef(false)
  async function decide(allow: boolean) {
    if (held.current) return
    held.current = true; setBusy(true); setError('')
    try { await api.answerApproval(request, allow, false, allow && text !== lesson.text ? text : undefined); await refresh() }
    catch { setError('The decision could not be sent. Try again.'); await refresh(); held.current = false; setBusy(false) }
  }
  const where = (lesson.old ? word('now') + ' · ' : '') + (lesson.topic ? word('topic', lesson.topic) : word('everywhere'))
  return <>
    {!!request.reason && <Text selectable style={s.body}>{request.reason}</Text>}
    {!!lesson.old && <Part title={word('before')}><Text selectable style={[s.body, styles.old]}>{lesson.old}</Text></Part>}
    {editing ? <Field label={where} value={text} editable={!busy} multiline autoFocus autoCapitalize="sentences" onChangeText={setText} />
      : <Part title={where}><View style={styles.text}><Text selectable style={s.body}>{text || word('gone')}</Text></View></Part>}
    {/* Not beside the keyboard: they would push the words being edited under the bar at the top. */}
    {!editing && !!lesson.said?.length && <Part title={word('said')}>{lesson.said.map((quote, index) => <View key={index} style={styles.quote}>
      <Text selectable style={s.body}>{quote.text}</Text><Text style={s.meta}>{saidWhere(quote, language)}</Text></View>)}</Part>}
    {!editing && <Hint>{word('hint')}</Hint>}
    {!!error && <Hint error>{t(error)}</Hint>}
    <View style={[s.row, { justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
      {editing ? <Button label={t('Cancel')} disabled={busy} onPress={() => { setText(lesson.text); setEditing(false) }} />
        : <><Button label={word('no')} disabled={busy} onPress={() => void decide(false)} />
          <Button label={t('Edit')} disabled={busy} onPress={() => setEditing(true)}><Pencil size={15} color={accent} /></Button></>}
      <Button primary label={t('Save')} busy={busy} disabled={busy || !canSave(lesson, text)} onPress={() => void decide(true)} />
    </View>
  </>
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <View style={{ gap: 5 }}><Text style={s.meta}>{title}</Text>{children}</View>

const styles = StyleSheet.create({
  text: { padding: 12, borderRadius: 12, backgroundColor: wash }, old: { color: muted, textDecorationLine: 'line-through' },
  quote: { paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: '#c3c7ce', gap: 1 },
})
