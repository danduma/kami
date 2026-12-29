import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { feedbackApi, maxFeedbackNote, verdictLabel, verdicts } from '../../frontend/src/chat/feedback'
import { plainText } from '../../frontend/src/chat/plainText'
import { useFeedback, useFeedbackList } from '../../frontend/src/chat/useFeedback'
import type { Controller } from './api'
import { useLocale } from './locale'
import { Button, edge, Field, Hint, ink, Panel, s, Sheet, SheetScroll, glass } from './ui'

const useCalls = (api: Controller) => useMemo(() => feedbackApi((path, init) => api.request(path, init)), [api])

/** What the owner thinks of a message, so that later ones fit better. */
export function FeedbackSheet({ api, chat, message, close }: { api: Controller; chat: string; message: string; close: () => void }) {
  const { t } = useLocale(), form = useFeedback(useCalls(api), chat, message)
  return <Sheet title={t('Give feedback')} onClose={close}>{afterClose => <SheetScroll>
    <View accessibilityRole="radiogroup" style={{ gap: 8 }}>{verdicts.map(({ verdict, label }) => <Pressable key={verdict} accessibilityRole="radio" accessibilityState={{ checked: form.verdict === verdict }}
      onPress={() => form.choose(verdict)} style={({ pressed }) => [styles.choice, form.verdict === verdict && styles.chosen, pressed && s.pressed]}><Text style={s.body}>{t(label)}</Text></Pressable>)}</View>
    <Field label={t('Why? (optional)')} multiline maxLength={maxFeedbackNote} autoCapitalize="sentences" value={form.note} onChangeText={form.write} />
    <Hint error>{t(form.problem)}</Hint>
    <Button primary label={t('Save')} disabled={!form.verdict} busy={form.busy} onPress={() => form.save(() => afterClose(() => {}))} />
    {form.saved && <Button label={t('Take back')} disabled={form.busy} onPress={() => form.takeBack(() => afterClose(() => {}))} />}
  </SheetScroll>}</Sheet>
}

/** What the owner said about messages, which they can take back here. */
export function FeedbackList({ api }: { api: Controller }) {
  const { t, language } = useLocale(), { items, problem, retry, remove } = useFeedbackList(useCalls(api))
  if (!items?.length && !problem) return null
  return <Panel style={{ gap: 12 }}>
    <Text accessibilityRole="header" style={[s.body, { fontWeight: '600' }]}>{t('Your feedback')}</Text>
    <Hint>{t('What you said about messages. The rules learned from it are in Memory, where you can change them.')}</Hint>
    <Hint error>{t(problem)}</Hint>
    {!items && !!problem && <Button label={t('Retry')} onPress={retry} />}
    {items?.map(item => <View key={item.sessionId + item.messageId} style={styles.item}>
      <View style={{ flex: 1, gap: 2 }}><Text style={[s.body, { fontWeight: '600' }]}>{t(verdictLabel(item.verdict))}</Text>
        <Text numberOfLines={2} style={s.meta}>{item.text ? plainText(item.text) : t('This message is no longer available.')}</Text>
        {!!item.note && <Text style={s.caption}>{item.note}</Text>}
        <Text style={s.meta}>{new Date(item.at).toLocaleDateString(language, { dateStyle: 'medium' })}</Text></View>
      <Pressable accessibilityRole="button" onPress={() => void remove(item.sessionId, item.messageId)} style={({ pressed }) => [styles.remove, pressed && s.pressed]}><Text style={s.caption}>{t('Take back')}</Text></Pressable>
    </View>)}
  </Panel>
}

const styles = StyleSheet.create({
  choice: { minHeight: 50, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: edge, backgroundColor: glass },
  chosen: { borderColor: ink, borderWidth: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: edge },
  remove: { minHeight: 48, justifyContent: 'center' },
})
